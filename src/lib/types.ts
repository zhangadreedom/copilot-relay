export type ContextTier = "default" | "long_context";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export const MODELS = [
  "gpt-5.6-luna",
  "claude-sonnet-5",
  "gpt-5.6-terra",
  "gpt-5.6-sol",
  "claude-opus-4.8"
] as const;

export const EFFORTS: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];

export interface Attachment {
  id: string;
  name: string;
  /** the compressed bytes themselves — persisted separately, re-attached on load */
  blob: Blob;
  /** object URL for preview; runtime only, recreated every session */
  url: string;
  mimeType: string;
  /** bytes after compression — what actually goes on the wire */
  bytes: number;
  originalBytes: number;
  width: number;
  height: number;
  /** true when even max compression could not reach the budget */
  overBudget: boolean;
  note: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  attachments: Attachment[];
  at: number;
  /** wall time of the round trip, assistant messages only */
  elapsedMs?: number;
  /** what the remote actually ran with, when it differs from what was asked */
  ranWith?: string;
}

/**
 * "sending" is the in-flight write to the queue; the other three are the
 * milestones we can actually observe on the round trip.
 */
export type TransitStage = "sending" | "queued" | "accepted" | "delivered";

export interface Transit {
  correlationId: string;
  stage: TransitStage;
  startedAt: number;
  /** set when the run ends badly */
  error?: string;
  /** survived a reload — we are re-attaching to a round trip already in flight */
  resumed?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  sessionKey: string;
  model: string;
  effort: ReasoningEffort;
  /** fixed when the conversation is created — cannot change afterwards */
  contextTier: ContextTier;
  messages: Message[];
  updatedAt: number;
  transit?: Transit;
  unread?: boolean;
  /** undefined = sits in 其他对话. A conversation is in at most one group. */
  groupId?: string;
}

/**
 * A rail folder. Purely an organising device: membership never touches
 * sessionKey, model, effort, contextTier or queue routing.
 * Group order is the array order — there is no `order` field to keep in sync.
 */
export interface Group {
  id: string;
  name: string;
  collapsed: boolean;
}

export type LinkState = "online" | "connecting" | "offline";
