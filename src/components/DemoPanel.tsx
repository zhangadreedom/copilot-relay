import { useState } from "react";
import { mockConfig } from "../lib/mockTransport";
import type { LinkState } from "../lib/types";

/**
 * Only mounted in mock mode. A shelf for driving the simulator into every
 * state worth reviewing, so failure paths can be seen without waiting for one.
 */
export function DemoPanel({ onLinkChange }: { onLinkChange: (s: LinkState) => void }) {
  const [open, setOpen] = useState(true);
  const [, force] = useState(0);
  const redraw = () => force((n) => n + 1);

  const setFailure = (f: typeof mockConfig.failure) => {
    mockConfig.failure = f;
    if (f === "offline") {
      mockConfig.linkOnline = false;
      onLinkChange("offline");
    } else {
      mockConfig.linkOnline = true;
      onLinkChange("online");
    }
    redraw();
  };

  if (!open) {
    return (
      <button className="demo-tab" onClick={() => setOpen(true)}>
        演示控制
      </button>
    );
  }

  return (
    <div className="demo-panel">
      <div className="demo-head">
        <b>演示控制</b>
        <button className="demo-x" onClick={() => setOpen(false)} aria-label="收起">
          ×
        </button>
      </div>
      <p className="demo-hint">这块不属于产品，只是为了让每种状态都能立刻看到。</p>

      <div className="demo-group">
        <span className="demo-label">下一次发送的结果</span>
        <div className="demo-btns">
          {(
            [
              ["none", "正常回复"],
              ["no-worker", "远端没运行"],
              ["error", "处理失败"],
              ["offline", "队列断开"]
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              className={`demo-btn${mockConfig.failure === v ? " on" : ""}`}
              onClick={() => setFailure(v)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="demo-group">
        <span className="demo-label">等待速度</span>
        <div className="demo-btns">
          {(
            [
              [0.25, "快进 4×"],
              [1, "真实节奏"],
              [3, "慢 3×"]
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              className={`demo-btn${mockConfig.speed === v ? " on" : ""}`}
              onClick={() => {
                mockConfig.speed = v;
                redraw();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <p className="demo-foot">
        图片压缩是真实现，不是模拟。粘贴一张自己的截图，可以直接看出 150KB 预算下的清晰度。
      </p>
    </div>
  );
}
