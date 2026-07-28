import { useEffect, useState } from "react";
import type { Transit, TransitStage } from "../lib/types";

/** The milestones, in order. "sending" is not one — it is the run-up to the first. */
const STAGES: { id: TransitStage; label: string }[] = [
  { id: "queued", label: "已入队" },
  { id: "accepted", label: "远端已接收" },
  { id: "delivered", label: "回复送达" }
];

const STATE_TEXT: Record<TransitStage, string> = {
  sending: "正在投递",
  queued: "等待远端取件",
  accepted: "远端正在处理",
  delivered: "已完成"
};

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Reassurance that changes as the wait grows, instead of one frozen string. */
function note(
  elapsedMs: number,
  stage: TransitStage,
  stalled: boolean,
  resumed: boolean
): string {
  if (stalled) return "消息还在队列里没被取走，通常是远端的 Copilot 服务没有运行。";
  if (resumed) return "这条在刷新之前就已经发出去了，正在等它回来。";
  if (stage === "sending") return "消息正在写入请求队列。";
  if (stage === "queued") return "已经躺在队列里，等待远端取件。";
  if (elapsedMs < 45_000) return "远端已取走消息，模型正在生成。";
  if (elapsedMs < 150_000) return "还在生成中。可以切到别的对话，完成后会通知你。";
  return "这次比平常久。复杂问题最长可能要几分钟，仍在等待中。";
}

export function TransitTracker({
  transit,
  onCancel,
  onRetry
}: {
  transit: Transit;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const elapsed = now - transit.startedAt;
  /** Index of the last milestone reached; -1 while the send is still in flight. */
  const reached = STAGES.findIndex((s) => s.id === transit.stage);
  // sitting in the queue unclaimed: the far end is probably not running
  const stalled = transit.stage === "queued" && elapsed > 20_000;

  if (transit.error) {
    return (
      <div className="transit transit-bad">
        <div className="transit-top">
          <span className="transit-state">送达失败</span>
          <span className="transit-elapsed">{fmt(elapsed)}</span>
        </div>
        <p className="transit-note">{transit.error}</p>
        <div className="transit-acts">
          <button className="mini-btn accent" onClick={onRetry}>
            重发
          </button>
          <button className="mini-btn" onClick={onCancel}>
            知道了
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`transit${stalled ? " transit-stalled" : ""}`}>
      <div className="transit-top">
        <span className="transit-state">
          {stalled ? "还没有被取走" : STATE_TEXT[transit.stage]}
        </span>
        <span className="transit-elapsed">{fmt(elapsed)}</span>
        <button className="mini-btn" onClick={onCancel}>
          停止等待
        </button>
      </div>

      <div
        className="rungs"
        role="progressbar"
        aria-valuenow={reached + 1}
        aria-valuemin={0}
        aria-valuemax={STAGES.length}
      >
        {STAGES.map((s, n) => (
          <div
            key={s.id}
            className={`rung${
              n <= reached ? " done" : n === reached + 1 ? (stalled ? " stalled" : " now") : ""
            }`}
          >
            <span className="node" />
            {n < STAGES.length - 1 && <span className="bar" />}
          </div>
        ))}
      </div>
      <div className="rung-labels">
        {STAGES.map((s, n) => (
          <span
            key={s.id}
            className={n <= reached ? "ok" : n === reached + 1 ? (stalled ? "warn" : "on") : ""}
          >
            {s.label}
          </span>
        ))}
      </div>

      <p className="transit-note">{note(elapsed, transit.stage, stalled, !!transit.resumed)}</p>
    </div>
  );
}
