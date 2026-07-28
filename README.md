# Copilot Relay

网页客户端：粘贴截图、提问，消息经 Azure Service Bus 送到跑着 Copilot CLI 的机器，再把回复取回来。

前端是完整的，历史存在本地 IndexedDB，刷新不丢。**后端（BFF）还没写**，所以默认跑在内置模拟器上——界面上会明写「演示模式 · 未联网」。

## 跑起来

```bash
npm install
npm run dev
```

打开 http://localhost:5180

## 接后端

`public/config.js` 是运行时配置，**不进打包产物的 hash**，容器里替换掉即可，不用重新构建：

```js
window.__RELAY__ = { apiBase: "/api" };   // 改这一行
```

也可以在界面左下角齿轮 →「设置」里临时改地址（只存在这台机器的浏览器里，用于本地调试）。填 `mock` 回到模拟器。

### BFF 需要实现的接口

浏览器不能直连 Service Bus：AMQP 不是浏览器协议，REST API 没有 CORS 而且要在前端暴露 SAS 密钥。所以必须有一个后端持有队列。

**它必须是回复队列的唯一消费者**——多个消费者会互相抢消息——然后按 correlationId 把回复分发给各个浏览器。

```
POST {base}/send
  → { correlationId, sessionKey, model, reasoningEffort, contextTier,
      text, images: [{ name, mimeType, data }] }      // data 是 base64
  ← 202 { queuedAt }

POST {base}/cancel   → { correlationId }   ← 200
  只是停止往这个浏览器投递。远端那次运行照跑，队列没有撤回。

GET  {base}/events?since=<epoch-ms>        ← text/event-stream
  event: stage   data: { correlationId, stage: "queued" | "accepted" }
  event: reply   data: { correlationId, text, elapsedMs,
                         model, reasoningEffort, contextTier }
  event: failed  data: { correlationId, message }

GET  {base}/health   ← 200 { ok: true }
```

`since` 用来补发「这个浏览器不在的时候完成的」回复——后端需要把完成的结果留够覆盖一次刷新的时间。这条不是可选的：一次往返要几分钟，用户几乎一定会在中途刷新或关标签页。

前端只认 `src/lib/transport.ts` 这一个文件，换后端不动别的代码。

## 几条实测约束决定了大部分设计

| 约束 | 实测值 | 界面上的体现 |
| --- | --- | --- |
| 单条消息上限 | 262144 字节（200KB 通过，256KB 被拒） | 图片按 150KB 预算压缩，附件条明写压缩前后体积 |
| 没有流式输出 | 队列是请求-应答，回复整块到达 | 三段式行程追踪 + 秒表，而不是假进度条 |
| 上下文档位不可变 | ACP 无对应 RPC，只能在进程启动时定 | 顶部 chip 虚线加锁，只有新建对话时能选 |

行程追踪的三段里，**「远端已接收」需要 worker 在取件时回一条 ack**（对应 `event: stage / accepted`）——这是还没做的后端改动。做不了就退化成两段，不假装。

## 侧栏分组

一层，不嵌套；一个对话只属于一个组。**纯粹是整理方式**——移动对话不改 sessionKey、模型、上下文档位，也不影响正在等待的请求。

| | |
| --- | --- |
| 组内排序 | 按最近更新自动倒序。拖拽只决定「进哪个组」，不决定位置 |
| 组的顺序 | 手动。拖组头，或用 ⋯ 菜单的上移/下移 |
| 折叠 | 折叠不会藏住状态：组头聚合显示「组内还有几条在等回复」和未读数 |
| 删除分组 | 对话一条都不删，全部落回「其他对话」 |
| 键盘 / 触摸 | 每行的 ⋯ 菜单是完整的非拖拽路径，拖拽只对鼠标启用 |

拖拽是 Pointer Events 手写的（`src/lib/useRailDrag.ts`），没有引 dnd-kit —— 弹簧式展开和边缘自动滚动恰好是这类库最难改的两处，而公司环境的构建能少一个依赖是一个。

## 本地历史

对话、消息、截图都存在浏览器的 IndexedDB 里，**不上传，换台机器看不到**。设置里可以看占用和一键清空。

正在等待回复的请求也会落盘：刷新后行程追踪会带着原始计时恢复，并注明「这条在刷新之前就已经发出去了」。模拟器同样模拟了这一点，所以这条路径在没有后端时也能验。

## 结构

```
src/
  lib/
    transport.ts      ← 唯一的对外接口 + BFF 契约。换后端只改这个文件
    mockTransport.ts  ← 内置模拟器（含刷新后补发）
    db.ts             ← IndexedDB：对话、消息、截图 Blob
    config.ts         ← 运行时配置解析
    images.ts         ← 真实的客户端压缩（按宽度缩放，不是最长边）
    useRailDrag.ts    ← 侧栏拖拽：阈值、弹簧展开、边缘滚动、Esc 取消
    types.ts  markdown.tsx  seed.ts
  components/
    Rail  RailMenu  Thread  Composer  TransitTracker
    NewConversation  Settings  DemoPanel
```

`DemoPanel` 只在 `apiBase === "mock"` 时挂载；示例对话只在 `npm run dev` 且首次运行时生成，清空过就不会再回来。

## 还没做

- BFF 本身
- Dockerfile（取决于公司环境能不能访问 npm registry，还没确认）
- 后端 worker 支持图片和 ack 回执
