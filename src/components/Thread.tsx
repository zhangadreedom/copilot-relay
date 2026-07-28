import { useEffect, useRef } from "react";
import type { Conversation, Message } from "../lib/types";
import { Markdown } from "../lib/markdown";
import { formatBytes } from "../lib/images";
import { TransitTracker } from "./TransitTracker";

function Bubble({ msg }: { msg: Message }) {
  return (
    <div className="msg">
      <div className={`who ${msg.role === "user" ? "me" : "ai"}`}>{msg.role === "user" ? "我" : "C"}</div>
      <div className="msg-body">
        {msg.text && (
          <div className="msg-text">
            {msg.role === "assistant" ? <Markdown text={msg.text} /> : <p>{msg.text}</p>}
          </div>
        )}
        {msg.attachments.length > 0 && (
          <div className="shots">
            {msg.attachments.map((a) => (
              <a className="shot" key={a.id} href={a.url} target="_blank" rel="noreferrer">
                <img src={a.url} alt={a.name} />
                <b>{formatBytes(a.bytes)}</b>
              </a>
            ))}
          </div>
        )}
        {msg.elapsedMs !== undefined && (
          <div className="msg-foot">
            用时 {(msg.elapsedMs / 1000).toFixed(1)} 秒
            {msg.ranWith && <span className="msg-ran"> · {msg.ranWith}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export function Thread({
  conversation,
  onCancelTransit,
  onRetry
}: {
  conversation: Conversation;
  onCancelTransit: () => void;
  onRetry: () => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conversation.messages.length, conversation.transit?.stage]);

  const empty = conversation.messages.length === 0 && !conversation.transit;

  return (
    <div className="thread">
      {empty && (
        <div className="thread-empty">
          <span className="empty-glyph" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M3 6.5h14M3 10h9M3 13.5h11" />
            </svg>
          </span>
          <b>开始一个新对话</b>
          <span className="empty-sub">
            粘贴截图或直接提问。这个会话的上下文档位是
            <code> {conversation.contextTier} </code>
            ，已经固定，不能再改。
          </span>
        </div>
      )}

      {conversation.messages.map((m) => (
        <Bubble msg={m} key={m.id} />
      ))}

      {conversation.transit && (
        <TransitTracker
          transit={conversation.transit}
          onCancel={onCancelTransit}
          onRetry={onRetry}
        />
      )}

      <div ref={endRef} />
    </div>
  );
}
