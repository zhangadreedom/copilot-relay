import { useEffect, useRef, useState } from "react";
import { EFFORTS, MODELS, type Attachment, type Conversation, type ReasoningEffort } from "../lib/types";
import { IMAGE_BUDGET_BYTES, formatBytes, prepareImage } from "../lib/images";

export function Composer({
  conversation,
  busy,
  onSend,
  onParamChange
}: {
  conversation: Conversation;
  busy: boolean;
  onSend: (text: string, attachments: Attachment[]) => void;
  onParamChange: (patch: Partial<Pick<Conversation, "model" | "effort">>) => void;
}) {
  const [text, setText] = useState("");
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [working, setWorking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // auto-grow
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
  }, [text]);

  const addFiles = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    setWorking(true);
    setErr(null);
    try {
      const prepared = await Promise.all(images.map(prepareImage));
      setAtts((prev) => [...prev, ...prepared]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  };

  // paste is the primary path for screenshots
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.some((f) => f.type.startsWith("image/"))) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const submit = () => {
    if (busy || working) return;
    if (!text.trim() && atts.length === 0) return;
    onSend(text.trim(), atts);
    setText("");
    setAtts([]);
  };

  const remove = (id: string) => {
    setAtts((prev) => {
      const gone = prev.find((a) => a.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return prev.filter((a) => a.id !== id);
    });
  };

  const oversize = atts.find((a) => a.overBudget);

  return (
    <div
      className={`composer${dragging ? " dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="drop-veil">
          <b>松手即添加</b>
          <span>PNG · JPG · WebP，会自动压到 {formatBytes(IMAGE_BUDGET_BYTES)} 以内</span>
        </div>
      )}

      {err && <div className="composer-err">{err}</div>}

      {oversize && (
        <div className="banner warn composer-banner">
          <span className="banner-ico">!</span>
          <span>
            <b>「{oversize.name}」压到预算内会看不清文字。</b> {oversize.note}。
            超过 {formatBytes(IMAGE_BUDGET_BYTES)} 就装不进一条队列消息，
            建议裁成两张分别发送。
          </span>
        </div>
      )}

      {atts.length > 0 && (
        <div className="tray">
          {atts.map((a) => (
            <div className={`att${a.overBudget ? " att-over" : ""}`} key={a.id}>
              <img className="att-thumb" src={a.url} alt="" />
              <span className="att-meta">
                <b>{a.name}</b>
                <span className="att-size">
                  {formatBytes(a.originalBytes)} → <em>{formatBytes(a.bytes)}</em>
                  <span className="att-note"> · {a.note}</span>
                </span>
              </span>
              <button className="att-x" onClick={() => remove(a.id)} aria-label="移除">
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="inputbox">
        <textarea
          ref={taRef}
          className="input"
          rows={1}
          placeholder={busy ? "等待回复中，仍可以先写下一条…" : "问点什么，或直接 Ctrl+V 粘贴截图…"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="input-row">
          <select
            className="ctrl"
            value={conversation.model}
            onChange={(e) => onParamChange({ model: e.target.value })}
            title="模型"
          >
            {MODELS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            className="ctrl"
            value={conversation.effort}
            onChange={(e) => onParamChange({ effort: e.target.value as ReasoningEffort })}
            title="思考深度"
          >
            {EFFORTS.map((f) => (
              <option key={f} value={f}>
                思考 {f}
              </option>
            ))}
          </select>
          <button className="ctrl" onClick={() => fileRef.current?.click()}>
            ＋ 图片
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />

          <span className="hint">
            {working ? (
              "正在压缩…"
            ) : (
              <>
                <kbd>Ctrl</kbd>+<kbd>V</kbd> 粘贴截图 · <kbd>Ctrl</kbd>+<kbd>↵</kbd> 发送
              </>
            )}
          </span>
          <button className="btn-send" onClick={submit} disabled={working || (!text.trim() && !atts.length)}>
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
