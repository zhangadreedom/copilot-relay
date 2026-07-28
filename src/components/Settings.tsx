import { useEffect, useState } from "react";
import { apiBase, configuredDefault, hasOverride, setApiBase } from "../lib/config";
import { clearAll, usage } from "../lib/db";

type Probe =
  | { state: "idle" }
  | { state: "running" }
  | { state: "ok"; ms: number }
  | { state: "bad"; message: string };

export function Settings({
  onClose,
  onChanged,
  onCleared
}: {
  onClose: () => void;
  onChanged: () => void;
  onCleared: () => void;
}) {
  const [value, setValue] = useState(apiBase());
  const [probe, setProbe] = useState<Probe>({ state: "idle" });
  const [used, setUsed] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    void usage().then(setUsed);
  }, []);

  const test = async () => {
    const base = value.trim();
    if (base === "mock") return setProbe({ state: "ok", ms: 0 });
    setProbe({ state: "running" });
    const t0 = performance.now();
    try {
      const res = await fetch(`${base.replace(/\/+$/, "")}/health`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setProbe({ state: "ok", ms: Math.round(performance.now() - t0) });
    } catch (e) {
      // fetch hides the reason for CORS and DNS failures alike; say so plainly
      setProbe({
        state: "bad",
        message: `连不上。${e instanceof Error ? e.message : String(e)}（也可能是跨域被拦，浏览器不会说得更细）`
      });
    }
  };

  const save = () => {
    const next = value.trim();
    setApiBase(next === configuredDefault() ? null : next);
    onChanged();
    onClose();
  };

  return (
    <div className="modal-veil" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="设置">
        <h3>设置</h3>

        <label className="field">
          <span className="field-label">后端地址</span>
          <input
            className="text-input"
            value={value}
            spellCheck={false}
            onChange={(e) => {
              setValue(e.target.value);
              setProbe({ state: "idle" });
            }}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <span className="field-note">
            浏览器不能直连 Service Bus（AMQP 不是浏览器协议，REST 没有 CORS 且要在前端暴露密钥），
            所以消息统一走这个后端。填 <code>mock</code> 则完全不联网，用内置模拟器跑。
          </span>
        </label>

        <div className="settings-row">
          <button className="btn-ghost" onClick={test} disabled={probe.state === "running"}>
            {probe.state === "running" ? "测试中…" : "测试连接"}
          </button>
          {probe.state === "ok" && (
            <span className="probe ok">
              {value.trim() === "mock" ? "模拟器可用" : `通了 · ${probe.ms}ms`}
            </span>
          )}
          {probe.state === "bad" && <span className="probe bad">{probe.message}</span>}
        </div>

        <div className="field">
          <span className="field-label">本地历史</span>
          <span className="field-note">
            对话、消息和截图都存在这台机器的浏览器里（IndexedDB），不会上传，换台机器就看不到。
            {used && ` 目前占用约 ${used}。`}
          </span>
          {confirmClear ? (
            <div className="settings-row">
              <span className="probe bad">全部对话和截图会被删掉，无法恢复。</span>
              <button className="btn-ghost" onClick={() => setConfirmClear(false)}>
                返回
              </button>
              <button
                className="btn-ghost danger"
                onClick={async () => {
                  await clearAll();
                  onCleared();
                  onClose();
                }}
              >
                确认清空
              </button>
            </div>
          ) : (
            <div className="settings-row">
              <button className="btn-ghost danger" onClick={() => setConfirmClear(true)}>
                清空本地历史
              </button>
            </div>
          )}
        </div>

        <div className="modal-acts">
          {hasOverride() && (
            <button
              className="btn-ghost"
              onClick={() => {
                setApiBase(null);
                setValue(configuredDefault());
                onChanged();
              }}
              title={`回到 config.js 里配置的 ${configuredDefault()}`}
            >
              恢复默认
            </button>
          )}
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
