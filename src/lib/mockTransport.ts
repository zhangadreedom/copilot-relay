import type { RelayEvent, SendRequest, Transport } from "./transport";

/**
 * In-browser stand-in for the whole round trip, used when apiBase is "mock".
 * Timings are drawn from what the real path actually measured, so the waiting
 * experience under review is the one people will get.
 */

/** Knobs the dev shelf drives so every state can be seen on demand. */
export const mockConfig = {
  /** multiplies every simulated delay */
  speed: 1,
  /** force the next send to fail this way */
  failure: "none" as "none" | "offline" | "no-worker" | "error",
  linkOnline: true
};

const REPLIES: string[] = [
  `截图里的关键行是 \`Module not found: 'better-sqlite3'\`，但它发生在 \`npm ci\` **之后**的构建阶段——依赖是装上了的，问题出在原生模块没有为 CI 的架构重新编译。

在多阶段构建里补一步：

\`\`\`dockerfile
RUN apk add --no-cache python3 make g++
RUN npm rebuild better-sqlite3 --build-from-source
\`\`\`

另外 \`node:20-alpine\` 用的是 musl，预编译包基本都是 glibc 的，所以换成 \`node:20-slim\` 通常更省事，代价是镜像大 40MB 左右。`,

  `这段 compose 有三个地方会在公司网络里出问题：

1. **没固定镜像 tag** —— \`image: node:20\` 会随上游漂移，构建结果不可复现。锁到 \`node:20.11.1-slim\`。
2. **healthcheck 缺失** —— 容器起来了不代表服务通了，编排层无从判断。
3. \`network_mode: host\` 在 Windows 上不生效，端口映射要显式写。

改完大致是这样：

\`\`\`yaml
services:
  relay:
    image: copilot-relay:0.1.0
    ports: ["8080:8080"]
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:8080/healthz"]
      interval: 30s
\`\`\``,

  `这个正则的问题在于 \`.*\` 是贪婪的，会一路吃到最后一个引号。

把它改成惰性匹配，或者更稳妥地用否定字符集：

\`\`\`js
// 原来的：会跨过多个属性
/href="(.*)"/

// 改成：只吃到最近的引号
/href="([^"]*)"/
\`\`\`

否定字符集比惰性量词快，因为不需要回溯。`,

  `慢在第 3 行的子查询上——它对外层每一行都执行了一次，1.2 万行就是 1.2 万次全表扫描。

改写成一次 JOIN：

\`\`\`sql
SELECT o.id, o.total, c.name
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.created_at >= NOW() - INTERVAL '30 days';
\`\`\`

另外 \`orders.created_at\` 上没有索引，加上之后这个查询能从 4.2s 降到 30ms 以内。`
];

let replyCursor = 0;

/**
 * A send is planned up front as timestamped steps and written to localStorage,
 * so a reload replays it the way the real BFF replays from the reply queue.
 * Without this, the durability the whole architecture rests on would be the one
 * thing the simulator could not show.
 */
interface Step {
  at: number;
  ev: RelayEvent;
}

const PENDING_KEY = "relay.mock.pending";

function readPending(): Record<string, Step[]> {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function writePending(all: Record<string, Step[]>): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(all));
  } catch {
    /* storage full or disabled — the run just will not survive a reload */
  }
}

function dropPending(correlationId: string): void {
  const all = readPending();
  delete all[correlationId];
  writePending(all);
}

function plan(req: SendRequest): Step[] {
  const now = Date.now();
  const k = mockConfig.speed;
  const cid = req.correlationId;

  if (!mockConfig.linkOnline || mockConfig.failure === "offline") {
    return [
      {
        at: now + 600 * k,
        ev: {
          type: "failed",
          correlationId: cid,
          message: "连不上消息队列。消息没有发出去，恢复连接后需要重发。"
        }
      }
    ];
  }

  // 1) landed in the request queue — known the moment the send returns
  const steps: Step[] = [
    { at: now + 500 * k, ev: { type: "stage", correlationId: cid, stage: "queued" } }
  ];
  if (mockConfig.failure === "no-worker") return steps; // nothing ever picks it up

  // 2) the worker acknowledged pickup
  steps.push({ at: now + 2200 * k, ev: { type: "stage", correlationId: cid, stage: "accepted" } });

  if (mockConfig.failure === "error") {
    steps.push({
      at: now + 5200 * k,
      ev: {
        type: "failed",
        correlationId: cid,
        message: "远端处理失败：acp session process died while queued"
      }
    });
    return steps;
  }

  // 3) the reply arrives whole — the queue has no streaming
  const think = 6500 + Math.random() * 4000 + req.attachments.length * 1500;
  const text = REPLIES[replyCursor % REPLIES.length];
  replyCursor += 1;
  steps.push({
    at: now + (2200 + think) * k,
    ev: {
      type: "reply",
      correlationId: cid,
      text,
      elapsedMs: Math.round((2200 + think) * k),
      ran: { model: req.model, effort: req.effort, contextTier: req.contextTier }
    }
  });
  return steps;
}

export function createMockTransport(): Transport {
  const listeners = new Set<(e: RelayEvent) => void>();
  const timers = new Map<string, number[]>();
  const emit = (e: RelayEvent) => listeners.forEach((fn) => fn(e));

  const arm = (correlationId: string, steps: Step[]) => {
    const ids: number[] = [];
    const terminal = steps.filter((s) => s.ev.type !== "stage").length;
    let fired = 0;
    for (const step of steps) {
      const delay = Math.max(0, step.at - Date.now());
      ids.push(
        window.setTimeout(() => {
          emit(step.ev);
          if (step.ev.type !== "stage" && ++fired >= terminal) dropPending(correlationId);
        }, delay)
      );
    }
    // a plan with no terminal step (no-worker) stays pending forever, as it should
    timers.set(correlationId, ids);
  };

  return {
    async send(req: SendRequest) {
      const steps = plan(req);
      writePending({ ...readPending(), [req.correlationId]: steps });
      arm(req.correlationId, steps);
    },

    async cancel(correlationId: string) {
      timers.get(correlationId)?.forEach(clearTimeout);
      timers.delete(correlationId);
      dropPending(correlationId);
    },

    subscribe(onEvent, since) {
      listeners.add(onEvent);
      const hello = window.setTimeout(
        () => onEvent({ type: "link", state: mockConfig.linkOnline ? "online" : "offline" }),
        150
      );
      // replay whatever was in flight when this page went away
      const resumed = window.setTimeout(() => {
        for (const [cid, steps] of Object.entries(readPending())) {
          if (steps.every((s) => s.at < since)) {
            dropPending(cid); // older than the caller cares about
            continue;
          }
          if (!timers.has(cid)) arm(cid, steps);
        }
      }, 200);
      return () => {
        clearTimeout(hello);
        clearTimeout(resumed);
        listeners.delete(onEvent);
      };
    }
  };
}
