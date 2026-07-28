import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Rail } from "./components/Rail";
import { Thread } from "./components/Thread";
import { Composer } from "./components/Composer";
import { DemoPanel } from "./components/DemoPanel";
import { Settings } from "./components/Settings";
import { NewConversation, type NewConversationInput } from "./components/NewConversation";
import { getTransport, isMock, type RelayEvent } from "./lib/transport";
import type { Attachment, Conversation, Group, LinkState, Message } from "./lib/types";
import { seedRail } from "./lib/seed";
import {
  getFlag,
  loadSnapshot,
  putActiveId,
  putConversation,
  putGroups,
  removeConversation,
  setFlag
} from "./lib/db";

export default function App() {
  const [ready, setReady] = useState(false);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [link, setLink] = useState<LinkState>("connecting");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ convId: string; text: string } | null>(null);
  /** bumped when 设置 changes the backend address, to rebuild the subscription */
  const [apiRev, setApiRev] = useState(0);

  const convsRef = useRef(convs);
  convsRef.current = convs;
  /**
   * Replies land minutes after the send, by which time the user has usually
   * moved on. Reading activeId out of a send closure would compare against
   * whatever was selected when the message left, so a background reply would
   * never be marked unread and never raise a toast.
   */
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  /** conversations whose record has changed and not yet been written back */
  const dirty = useRef(new Set<string>());

  // ── boot ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    void (async () => {
      const snap = await loadSnapshot();
      if (!alive) return;

      let conversations = snap.conversations;
      let loadedGroups = snap.groups;
      // first ever dev run gets sample history; clearing it does not bring it back
      if (conversations.length === 0 && import.meta.env.DEV && !(await getFlag("seeded"))) {
        const seeded = seedRail();
        conversations = seeded.conversations;
        loadedGroups = seeded.groups;
        await setFlag("seeded", true);
        await Promise.all(conversations.map(putConversation));
        await putGroups(loadedGroups);
      }
      if (!alive) return;

      setConvs(
        // anything still in transit came back from disk: we are re-attaching to
        // a round trip that is already in flight somewhere else
        conversations.map((c) =>
          c.transit && !c.transit.error ? { ...c, transit: { ...c.transit, resumed: true } } : c
        )
      );
      setGroups(loadedGroups);
      setActiveId(
        snap.activeId && conversations.some((c) => c.id === snap.activeId)
          ? snap.activeId
          : (conversations[0]?.id ?? null)
      );
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ── persistence ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!ready || dirty.current.size === 0) return;
    const ids = [...dirty.current];
    dirty.current.clear();
    for (const id of ids) {
      const c = convs.find((x) => x.id === id);
      if (c) void putConversation(c);
    }
  }, [convs, ready]);

  useEffect(() => {
    if (ready) void putGroups(groups);
  }, [groups, ready]);

  useEffect(() => {
    if (ready) void putActiveId(activeId);
  }, [activeId, ready]);

  const patch = useCallback((id: string, fn: (c: Conversation) => Conversation) => {
    dirty.current.add(id);
    setConvs((prev) => prev.map((c) => (c.id === id ? fn(c) : c)));
  }, []);

  const flash = useCallback((convId: string, text: string) => {
    setToast({ convId, text });
    window.setTimeout(() => setToast((t) => (t?.convId === convId ? null : t)), 8000);
  }, []);

  // ── incoming events ───────────────────────────────────────────────────────
  const onEvent = useCallback(
    (e: RelayEvent) => {
      if (e.type === "link") {
        setLink(e.state);
        if (e.latencyMs !== undefined) setLatencyMs(e.latencyMs);
        return;
      }
      // one stream carries every conversation; correlationId says whose it is
      const conv = convsRef.current.find((c) => c.transit?.correlationId === e.correlationId);
      if (!conv) return;

      if (e.type === "stage") {
        if (e.stage === "delivered") return; // the reply itself is the milestone
        patch(conv.id, (c) =>
          c.transit ? { ...c, transit: { ...c.transit, stage: e.stage } } : c
        );
        return;
      }

      if (e.type === "failed") {
        patch(conv.id, (c) => (c.transit ? { ...c, transit: { ...c.transit, error: e.message } } : c));
        return;
      }

      const away = conv.id !== activeIdRef.current;
      const elapsed = e.elapsedMs > 0 ? e.elapsedMs : Date.now() - conv.transit!.startedAt;
      patch(conv.id, (c) => ({
        ...c,
        transit: undefined,
        updatedAt: Date.now(),
        unread: away,
        messages: [
          ...c.messages,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: e.text,
            attachments: [],
            at: Date.now(),
            elapsedMs: elapsed,
            ranWith: e.ran?.model ? `${e.ran.model} · ${e.ran.effort ?? ""}`.trim() : undefined
          }
        ]
      }));
      if (away) flash(conv.id, `「${conv.title}」已回复 · 用时 ${(elapsed / 1000).toFixed(1)} 秒`);
    },
    [patch, flash]
  );

  useEffect(() => {
    if (!ready) return;
    // ask the backend to replay anything that completed while we were away
    const waiting = convsRef.current.filter((c) => c.transit && !c.transit.error);
    const since = waiting.length
      ? Math.min(...waiting.map((c) => c.transit!.startedAt))
      : Date.now();
    return getTransport().subscribe(onEvent, since);
  }, [ready, apiRev, onEvent]);

  const active = useMemo(
    () => convs.find((c) => c.id === activeId) ?? null,
    [convs, activeId]
  );

  // ── sending ───────────────────────────────────────────────────────────────
  const dispatch = useCallback(
    async (conv: Conversation, text: string, attachments: Attachment[]) => {
      const correlationId = crypto.randomUUID();
      patch(conv.id, (c) => ({
        ...c,
        updatedAt: Date.now(),
        // the write to the queue has not been confirmed yet
        transit: { correlationId, stage: "sending", startedAt: Date.now() }
      }));
      try {
        await getTransport().send({
          correlationId,
          sessionKey: conv.sessionKey,
          model: conv.model,
          effort: conv.effort,
          contextTier: conv.contextTier,
          text,
          attachments
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        patch(conv.id, (c) =>
          c.transit?.correlationId === correlationId
            ? { ...c, transit: { ...c.transit, error: message } }
            : c
        );
      }
    },
    [patch]
  );

  const handleSend = (text: string, attachments: Attachment[]) => {
    const conv = active;
    if (!conv) return;
    const userMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      attachments,
      at: Date.now()
    };
    patch(conv.id, (c) => ({ ...c, messages: [...c.messages, userMsg] }));
    void dispatch({ ...conv, messages: [...conv.messages, userMsg] }, text, attachments);
  };

  /** Resend the last thing we tried to send, under a fresh correlationId. */
  const retry = () => {
    const conv = active;
    if (!conv) return;
    const last = [...conv.messages].reverse().find((m) => m.role === "user");
    if (!last) return;
    void dispatch(conv, last.text, last.attachments);
  };

  const stopWaiting = () => {
    if (!active) return;
    const id = active.transit?.correlationId;
    if (id) void getTransport().cancel(id);
    patch(active.id, (c) => ({ ...c, transit: undefined }));
  };

  // ── conversations ─────────────────────────────────────────────────────────
  const create = (input: NewConversationInput) => {
    const conv: Conversation = {
      id: crypto.randomUUID(),
      title: input.title,
      sessionKey: input.sessionKey,
      model: input.model,
      effort: input.effort,
      contextTier: input.contextTier,
      messages: [],
      updatedAt: Date.now(),
      groupId: input.groupId
    };
    dirty.current.add(conv.id);
    setConvs((prev) => [conv, ...prev]);
    setActiveId(conv.id);
    setCreating(false);
  };

  /** Selecting a conversation must never leave it hidden inside a folded group. */
  const select = useCallback(
    (id: string) => {
      setActiveId(id);
      patch(id, (c) => ({ ...c, unread: false }));
      const gid = convsRef.current.find((c) => c.id === id)?.groupId;
      if (gid) setGroups((prev) => prev.map((g) => (g.id === gid ? { ...g, collapsed: false } : g)));
    },
    [patch]
  );

  const renameConv = useCallback(
    (id: string, title: string) => patch(id, (c) => ({ ...c, title: title.trim() || "未命名对话" })),
    [patch]
  );

  const deleteConv = useCallback((id: string) => {
    const gone = convsRef.current.find((c) => c.id === id);
    if (gone) {
      gone.messages.forEach((m) => m.attachments.forEach((a) => URL.revokeObjectURL(a.url)));
      void removeConversation(gone);
    }
    setConvs((prev) => {
      const next = prev.filter((c) => c.id !== id);
      setActiveId((cur) => (cur === id ? (next[0]?.id ?? null) : cur));
      return next;
    });
  }, []);

  // ── groups ────────────────────────────────────────────────────────────────
  const createGroup = useCallback((): string => {
    const g: Group = { id: crypto.randomUUID(), name: "新分组", collapsed: false };
    setGroups((prev) => [g, ...prev]);
    return g.id;
  }, []);

  const renameGroup = useCallback((id: string, name: string) => {
    const clean = name.trim() || "未命名分组";
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, name: clean } : g)));
  }, []);

  /** Deleting a group never deletes conversations — they fall back to 其他对话. */
  const deleteGroup = useCallback((id: string) => {
    setConvs((prev) =>
      prev.map((c) => {
        if (c.groupId !== id) return c;
        dirty.current.add(c.id);
        return { ...c, groupId: undefined };
      })
    );
    setGroups((prev) => prev.filter((g) => g.id !== id));
  }, []);

  const setCollapsed = useCallback((id: string, collapsed: boolean) => {
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, collapsed } : g)));
  }, []);

  const collapseAll = useCallback((collapsed: boolean) => {
    setGroups((prev) => prev.map((g) => ({ ...g, collapsed })));
  }, []);

  const moveConv = useCallback(
    (convId: string, groupId: string | null) =>
      patch(convId, (c) => ({ ...c, groupId: groupId ?? undefined })),
    [patch]
  );

  const reorderGroups = useCallback((id: string, beforeId: string | null) => {
    setGroups((prev) => {
      const moved = prev.find((g) => g.id === id);
      if (!moved) return prev;
      const rest = prev.filter((g) => g.id !== id);
      const at = beforeId ? rest.findIndex((g) => g.id === beforeId) : -1;
      rest.splice(at < 0 ? rest.length : at, 0, moved);
      return rest;
    });
  }, []);

  if (!ready) {
    return (
      <div className="boot">
        <span className="boot-mark" aria-hidden="true" />
        正在读取本地历史…
      </div>
    );
  }

  return (
    <div className="app">
      <Rail
        conversations={convs}
        groups={groups}
        activeId={activeId}
        link={link}
        latencyMs={latencyMs}
        mock={isMock()}
        onSelect={select}
        onNew={() => setCreating(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onCreateGroup={createGroup}
        onRenameGroup={renameGroup}
        onDeleteGroup={deleteGroup}
        onSetCollapsed={setCollapsed}
        onCollapseAll={collapseAll}
        onMoveConv={moveConv}
        onReorderGroups={reorderGroups}
        onRenameConv={renameConv}
        onDeleteConv={deleteConv}
      />

      <main className="main">
        {active ? (
          <>
            <header className="thread-head">
              <h1>{active.title}</h1>
              <div className="chips">
                <span className="chip">
                  <span className="chip-k">会话</span>
                  <span className="mono">{active.sessionKey}</span>
                </span>
                <span className="chip">
                  <span className="chip-k">模型</span>
                  {active.model}
                </span>
                <span className="chip">
                  <span className="chip-k">思考</span>
                  {active.effort}
                </span>
                <span className="chip locked" title="上下文档位在会话创建时固定，之后不可更改">
                  <svg className="lock" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                    <path d="M2 3.4V2.6a2 2 0 1 1 4 0v.8h.4v4H1.6v-4H2zm1 0h2v-.8a1 1 0 1 0-2 0v.8z" />
                  </svg>
                  <span className="chip-k">上下文</span>
                  {active.contextTier}
                </span>
              </div>
            </header>

            <Thread conversation={active} onCancelTransit={stopWaiting} onRetry={retry} />

            <Composer
              conversation={active}
              busy={!!active.transit && !active.transit.error}
              onSend={handleSend}
              onParamChange={(p) => patch(active.id, (c) => ({ ...c, ...p }))}
            />
          </>
        ) : (
          <div className="blank">
            <span className="empty-glyph" aria-hidden="true">
              <svg
                width="22"
                height="22"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <path d="M3 6.5h14M3 10h9M3 13.5h11" />
              </svg>
            </span>
            <b>还没有对话</b>
            <span className="empty-sub">
              新建一个对话开始。上下文档位只有创建时能选，之后就固定在远端会话上了。
            </span>
            <button className="btn-primary" onClick={() => setCreating(true)}>
              新建对话
            </button>
          </div>
        )}
      </main>

      {creating && (
        <NewConversation
          groups={groups}
          defaultGroupId={active?.groupId}
          onCreate={create}
          onClose={() => setCreating(false)}
        />
      )}
      {settingsOpen && (
        <Settings
          onClose={() => setSettingsOpen(false)}
          onChanged={() => {
            setLink("connecting");
            setLatencyMs(null);
            setApiRev((n) => n + 1);
          }}
          onCleared={() => {
            convs.forEach((c) =>
              c.messages.forEach((m) => m.attachments.forEach((a) => URL.revokeObjectURL(a.url)))
            );
            setConvs([]);
            setGroups([]);
            setActiveId(null);
          }}
        />
      )}
      {toast && (
        <button
          className="toast"
          onClick={() => {
            select(toast.convId);
            setToast(null);
          }}
        >
          {toast.text}
        </button>
      )}
      {isMock() && <DemoPanel onLinkChange={setLink} />}
    </div>
  );
}
