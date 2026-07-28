import { useState } from "react";
import { EFFORTS, MODELS, type ContextTier, type Group, type ReasoningEffort } from "../lib/types";

export interface NewConversationInput {
  title: string;
  sessionKey: string;
  model: string;
  effort: ReasoningEffort;
  contextTier: ContextTier;
  groupId?: string;
}

export function NewConversation({
  groups,
  defaultGroupId,
  onCreate,
  onClose
}: {
  groups: Group[];
  /** the group the user is currently working in, pre-selected as a convenience */
  defaultGroupId?: string;
  onCreate: (input: NewConversationInput) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [model, setModel] = useState<string>(MODELS[0]);
  const [effort, setEffort] = useState<ReasoningEffort>("high");
  const [tier, setTier] = useState<ContextTier>("default");
  const [groupId, setGroupId] = useState<string>(defaultGroupId ?? "");

  const create = () => {
    const t = title.trim() || "未命名对话";
    onCreate({
      title: t,
      // affinity key: the remote keeps one Copilot session per key
      sessionKey: `relay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      model,
      effort,
      contextTier: tier,
      groupId: groupId || undefined
    });
  };

  return (
    <div className="modal-veil" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="新建对话">
        <h3>新建对话</h3>
        <p className="modal-sub">
          上下文档位只有现在能选。对话一旦开始，远端会话就固定在这个档位上，之后改不了。
        </p>

        <label className="field">
          <span className="field-label">名称</span>
          <input
            className="text-input"
            placeholder="例如：构建报错排查"
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
        </label>

        <div className="field-row">
          <label className="field">
            <span className="field-label">模型</span>
            <select className="text-input" value={model} onChange={(e) => setModel(e.target.value)}>
              {MODELS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">思考深度</span>
            <select
              className="text-input"
              value={effort}
              onChange={(e) => setEffort(e.target.value as ReasoningEffort)}
            >
              {EFFORTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          {groups.length > 0 && (
            <label className="field">
              <span className="field-label">分组</span>
              <select
                className="text-input"
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
              >
                <option value="">其他对话</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="field">
          <span className="field-label">上下文档位 · 之后锁定</span>
          <div className="tier-picker">
            <button
              className={`tier${tier === "default" ? " on" : ""}`}
              onClick={() => setTier("default")}
            >
              <b>标准</b>
              <span>够用且启动快，走热备会话约 5 秒</span>
            </button>
            <button
              className={`tier${tier === "long_context" ? " on" : ""}`}
              onClick={() => setTier("long_context")}
            >
              <b>长上下文</b>
              <span>能塞更多内容，但每次都要冷启动，首次约 15 秒</span>
            </button>
          </div>
        </div>

        <div className="modal-acts">
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" onClick={create}>
            开始对话
          </button>
        </div>
      </div>
    </div>
  );
}
