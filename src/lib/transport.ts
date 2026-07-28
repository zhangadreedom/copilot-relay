import { apiBase, isMock } from "./config";
import { createMockTransport } from "./mockTransport";
import type { Attachment, LinkState, TransitStage } from "./types";

/**
 * The seam between the UI and the wire.
 *
 * Replies come back minutes later and often after a reload, so this is an
 * event stream keyed by correlationId rather than per-send callbacks: one
 * subscription carries every conversation, and re-attaching after a refresh is
 * just a matter of asking for events since a timestamp.
 *
 * ── BFF contract ────────────────────────────────────────────────────────────
 * The browser cannot speak AMQP and must not hold the SAS key, so a small
 * backend owns the queues. It must be the *only* consumer of the reply queue —
 * competing consumers would steal each other's messages — and route replies to
 * browsers by correlationId.
 *
 *   POST {base}/send
 *     → { correlationId, sessionKey, model, reasoningEffort, contextTier,
 *         text, images: [{ name, mimeType, data }] }   // data is base64
 *     ← 202 { queuedAt }
 *
 *   POST {base}/cancel   → { correlationId }   ← 200
 *     Stops delivery to this browser. The remote run itself keeps going —
 *     the queue has no recall.
 *
 *   GET  {base}/events?since=<epoch-ms>        ← text/event-stream
 *     event: stage  data: { correlationId, stage: "queued"|"accepted" }
 *     event: reply  data: { correlationId, text, elapsedMs,
 *                           model, reasoningEffort, contextTier }
 *     event: failed data: { correlationId, message }
 *     `since` replays anything completed while this browser was away; the BFF
 *     needs to retain finished results long enough to cover a reload.
 *
 *   GET  {base}/health   ← 200 { ok: true }
 *     Also used to measure the latency shown in the rail.
 */

export interface SendRequest {
  correlationId: string;
  sessionKey: string;
  model: string;
  effort: string;
  contextTier: string;
  text: string;
  attachments: Attachment[];
}

/** What actually ran remotely, which may differ from what was asked for. */
export interface RanWith {
  model?: string;
  effort?: string;
  contextTier?: string;
}

export type RelayEvent =
  | { type: "stage"; correlationId: string; stage: TransitStage }
  | { type: "reply"; correlationId: string; text: string; elapsedMs: number; ran?: RanWith }
  | { type: "failed"; correlationId: string; message: string }
  | { type: "link"; state: LinkState; latencyMs?: number };

export interface Transport {
  send(req: SendRequest): Promise<void>;
  cancel(correlationId: string): Promise<void>;
  /** returns an unsubscribe function */
  subscribe(onEvent: (e: RelayEvent) => void, since: number): () => void;
}

const HEALTH_EVERY_MS = 30_000;

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("读取图片失败"));
    r.readAsDataURL(blob);
  });
}

function createHttpTransport(base: string): Transport {
  // stage transitions always arrive through the stream, whichever transport is
  // in play — the accepted 202 is simply the earliest one we can observe
  const listeners = new Set<(e: RelayEvent) => void>();
  const emit = (e: RelayEvent) => listeners.forEach((fn) => fn(e));

  return {
    async send(req) {
      const images = await Promise.all(
        req.attachments.map(async (a) => ({
          name: a.name,
          mimeType: a.mimeType,
          data: await toBase64(a.blob)
        }))
      );
      const res = await fetch(`${base}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          correlationId: req.correlationId,
          sessionKey: req.sessionKey,
          model: req.model,
          reasoningEffort: req.effort,
          contextTier: req.contextTier,
          text: req.text,
          images
        })
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`发送失败（HTTP ${res.status}）${detail ? `：${detail.slice(0, 200)}` : ""}`);
      }
      emit({ type: "stage", correlationId: req.correlationId, stage: "queued" });
    },

    async cancel(correlationId) {
      await fetch(`${base}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ correlationId })
      }).catch(() => undefined);
    },

    subscribe(onEvent, since) {
      listeners.add(onEvent);
      const es = new EventSource(`${base}/events?since=${since}`);
      let healthTimer = 0;

      const ping = async () => {
        const t0 = performance.now();
        try {
          const res = await fetch(`${base}/health`, { cache: "no-store" });
          if (res.ok) {
            onEvent({ type: "link", state: "online", latencyMs: Math.round(performance.now() - t0) });
          }
        } catch {
          // the EventSource state below is the authority on the link
        }
      };

      const relay = (type: "stage" | "reply" | "failed") => (ev: MessageEvent) => {
        try {
          const d = JSON.parse(ev.data);
          if (type === "stage") onEvent({ type, correlationId: d.correlationId, stage: d.stage });
          else if (type === "reply")
            onEvent({
              type,
              correlationId: d.correlationId,
              text: d.text ?? "",
              elapsedMs: Number(d.elapsedMs) || 0,
              ran: { model: d.model, effort: d.reasoningEffort, contextTier: d.contextTier }
            });
          else
            onEvent({
              type: "failed",
              correlationId: d.correlationId,
              message: d.message || "远端处理失败，没有给出原因。"
            });
        } catch {
          // a malformed frame is not worth tearing the stream down for
        }
      };

      es.addEventListener("stage", relay("stage"));
      es.addEventListener("reply", relay("reply"));
      es.addEventListener("failed", relay("failed"));
      es.onopen = () => {
        onEvent({ type: "link", state: "online" });
        void ping();
        healthTimer = window.setInterval(ping, HEALTH_EVERY_MS);
      };
      es.onerror = () => {
        window.clearInterval(healthTimer);
        // EventSource retries on its own; CLOSED means it gave up
        onEvent({ type: "link", state: es.readyState === EventSource.CLOSED ? "offline" : "connecting" });
      };

      return () => {
        listeners.delete(onEvent);
        window.clearInterval(healthTimer);
        es.close();
      };
    }
  };
}

let cached: { base: string; transport: Transport } | null = null;

/** Rebuilds when 设置 changes the address, so no reload is needed. */
export function getTransport(): Transport {
  const base = apiBase();
  if (cached?.base === base) return cached.transport;
  cached = { base, transport: isMock() ? createMockTransport() : createHttpTransport(base) };
  return cached.transport;
}

export { isMock };
