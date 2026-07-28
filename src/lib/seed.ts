import type { Conversation, Group } from "./types";

const MIN = 60_000;

/**
 * Stub history so the shell has something to review. IDs are fixed so saved
 * group membership can re-attach after a reload.
 *
 * Two groups on purpose: one open, one folded with an unread reply inside, so
 * the aggregate badge on a collapsed group is visible without waiting for a
 * round trip.
 */
export function seedRail(): { conversations: Conversation[]; groups: Group[] } {
  const now = Date.now();

  const groups: Group[] = [
    { id: "grp-backend", name: "后端重构", collapsed: false },
    { id: "grp-oncall", name: "线上事故", collapsed: true }
  ];

  const conversations: Conversation[] = [
    {
      id: "seed-build",
      title: "构建报错排查",
      sessionKey: "relay-mfk2p1",
      model: "gpt-5.6-luna",
      effort: "high",
      contextTier: "default",
      groupId: "grp-backend",
      updatedAt: now - 4 * MIN,
      messages: [
        {
          id: "seed-build-1",
          role: "user",
          text: "这个构建报错是什么原因？CI 上跑挂了，本地是好的。",
          attachments: [],
          at: now - 6 * MIN
        },
        {
          id: "seed-build-2",
          role: "assistant",
          text: `截图里的关键行是 \`Module not found: 'better-sqlite3'\`，但它发生在 \`npm ci\` **之后**的构建阶段——依赖是装上了的，问题出在原生模块没有为 CI 的架构重新编译。

在多阶段构建里补一步：

\`\`\`dockerfile
RUN apk add --no-cache python3 make g++
RUN npm rebuild better-sqlite3 --build-from-source
\`\`\`

另外 \`node:20-alpine\` 用的是 musl，预编译包基本都是 glibc 的，所以换成 \`node:20-slim\` 通常更省事，代价是镜像大 40MB 左右。`,
          attachments: [],
          at: now - 4 * MIN,
          elapsedMs: 134_000
        }
      ]
    },
    {
      id: "seed-docker",
      title: "Dockerfile 多阶段优化",
      sessionKey: "relay-mfk1x8",
      model: "claude-sonnet-5",
      effort: "medium",
      contextTier: "default",
      groupId: "grp-backend",
      updatedAt: now - 14 * MIN,
      messages: []
    },
    {
      id: "seed-sql",
      title: "SQL 慢查询分析",
      sessionKey: "relay-mfjz03",
      model: "gpt-5.6-luna",
      effort: "high",
      contextTier: "long_context",
      groupId: "grp-oncall",
      updatedAt: now - 96 * MIN,
      unread: true,
      messages: []
    },
    {
      id: "seed-regex",
      title: "正则表达式改写",
      sessionKey: "relay-mfjqa7",
      model: "gpt-5.6-luna",
      effort: "low",
      contextTier: "default",
      updatedAt: now - 26 * 60 * MIN,
      messages: []
    }
  ];

  return { conversations, groups };
}
