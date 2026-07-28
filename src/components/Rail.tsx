import { useEffect, useMemo, useRef, useState } from "react";
import type { Conversation, Group, LinkState } from "../lib/types";
import { UNGROUPED, useRailDrag } from "../lib/useRailDrag";
import { RailMenu, type MenuItem } from "./RailMenu";

function ago(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

function elapsed(from: number): string {
  const s = Math.floor((Date.now() - from) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const LINK_TEXT: Record<LinkState, string> = {
  online: "队列已连接",
  connecting: "正在重连…",
  offline: "队列已断开"
};

const byRecent = (a: Conversation, b: Conversation) => b.updatedAt - a.updatedAt;

type MenuState =
  | { kind: "conv"; id: string; rect: DOMRect; confirm?: boolean }
  | { kind: "group"; id: string; rect: DOMRect; confirm?: boolean }
  | null;

export interface RailProps {
  conversations: Conversation[];
  groups: Group[];
  activeId: string | null;
  link: LinkState;
  latencyMs: number | null;
  mock: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onOpenSettings: () => void;
  /** returns the new group's id so the rail can drop straight into rename */
  onCreateGroup: () => string;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
  onSetCollapsed: (id: string, collapsed: boolean) => void;
  onCollapseAll: (collapsed: boolean) => void;
  onMoveConv: (convId: string, groupId: string | null) => void;
  onReorderGroups: (id: string, beforeId: string | null) => void;
  onRenameConv: (id: string, title: string) => void;
  onDeleteConv: (id: string) => void;
}

export function Rail(p: RailProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamingConv, setRenamingConv] = useState<string | null>(null);

  // the rail shows live timers; nothing else would re-render it every second
  const ticking = p.conversations.some((c) => c.transit && !c.transit.error);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  const { drag, startDrag, swallowClick } = useRailDrag({
    scrollRef,
    onDropConv: p.onMoveConv,
    onDropGroup: p.onReorderGroups,
    isCollapsed: (id) => !!p.groups.find((g) => g.id === id)?.collapsed,
    setCollapsed: p.onSetCollapsed
  });

  const buckets = useMemo(() => {
    const map = new Map<string, Conversation[]>(p.groups.map((g) => [g.id, []]));
    const loose: Conversation[] = [];
    for (const c of p.conversations) {
      const list = c.groupId ? map.get(c.groupId) : undefined;
      (list ?? loose).push(c);
    }
    for (const list of map.values()) list.sort(byRecent);
    loose.sort(byRecent);
    return { map, loose };
  }, [p.conversations, p.groups]);

  const dragged = drag?.kind === "conv" ? p.conversations.find((c) => c.id === drag.id) : undefined;
  /** highlight a zone only when dropping there would actually change something */
  const litZone =
    drag?.kind === "conv" && drag.active && drag.over
      ? drag.over === (dragged?.groupId ?? UNGROUPED)
        ? null
        : drag.over
      : null;
  const insertBefore = drag?.kind === "group" && drag.active ? drag.before : undefined;

  const startRename = (id: string) => {
    p.onSetCollapsed(id, false);
    setRenaming(id);
    setMenu(null);
  };

  /** Enter commits outright rather than leaning on the blur that follows. */
  const commitRename = (id: string, value: string) => {
    p.onRenameGroup(id, value);
    setRenaming(null);
  };

  const row = (c: Conversation) => (
    <div
      className={`conv-row${drag?.kind === "conv" && drag.active && drag.id === c.id ? " lifted" : ""}`}
      key={c.id}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest(".row-more, .conv-rename")) return;
        startDrag(e, "conv", c.id, c.title);
      }}
    >
      {renamingConv === c.id ? (
        <input
          className="conv-rename"
          defaultValue={c.title}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            p.onRenameConv(c.id, e.currentTarget.value);
            setRenamingConv(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              p.onRenameConv(c.id, e.currentTarget.value);
              setRenamingConv(null);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setRenamingConv(null);
            }
          }}
        />
      ) : (
        <button
          className={`conv${c.id === p.activeId ? " on" : ""}`}
          onClick={() => {
            if (swallowClick()) return;
            p.onSelect(c.id);
          }}
          onDoubleClick={() => setRenamingConv(c.id)}
        >
          <span className="conv-title">{c.title}</span>
          <span className="conv-sub">
            {c.transit && !c.transit.error ? (
              <>
                <span className="live-dot" /> 等待回复 · {elapsed(c.transit.startedAt)}
              </>
            ) : c.transit?.error ? (
              <>
                <span className="bad-dot" /> 发送失败
              </>
            ) : (
              <>
                {c.unread && <span className="unread-dot" />}
                {ago(c.updatedAt)}
              </>
            )}
          </span>
        </button>
      )}
      <button
        className={`row-more${menu?.kind === "conv" && menu.id === c.id ? " on" : ""}`}
        aria-label={`「${c.title}」的操作`}
        aria-haspopup="menu"
        onClick={(e) =>
          setMenu({ kind: "conv", id: c.id, rect: e.currentTarget.getBoundingClientRect() })
        }
      >
        ⋯
      </button>
    </div>
  );

  const groupItems = (g: Group): MenuItem[] => {
    const i = p.groups.findIndex((x) => x.id === g.id);
    return [
      { key: "rename", label: "重命名", onSelect: () => startRename(g.id) },
      {
        key: "up",
        label: "上移",
        disabled: i === 0,
        onSelect: () => {
          p.onReorderGroups(g.id, p.groups[i - 1].id);
          setMenu(null);
        }
      },
      {
        key: "down",
        label: "下移",
        disabled: i === p.groups.length - 1,
        onSelect: () => {
          p.onReorderGroups(g.id, p.groups[i + 2]?.id ?? null);
          setMenu(null);
        }
      },
      { key: "s", label: "", separator: true },
      {
        key: "del",
        label: "删除分组",
        danger: true,
        onSelect: () => {
          if ((buckets.map.get(g.id) ?? []).length === 0) {
            p.onDeleteGroup(g.id);
            setMenu(null);
          } else {
            setMenu({ kind: "group", id: g.id, rect: menu!.rect, confirm: true });
          }
        }
      }
    ];
  };

  const convItems = (c: Conversation): MenuItem[] => [
    {
      key: "rename",
      label: "重命名",
      onSelect: () => {
        setRenamingConv(c.id);
        setMenu(null);
      }
    },
    {
      key: "delete",
      label: "删除对话",
      danger: true,
      onSelect: () =>
        c.messages.length === 0
          ? (p.onDeleteConv(c.id), setMenu(null))
          : setMenu({ kind: "conv", id: c.id, rect: menu!.rect, confirm: true })
    },
    { key: "s0", label: "", separator: true },
    { key: "h", label: "移动到", heading: true },
    ...p.groups.map((g) => ({
      key: g.id,
      label: g.name,
      checked: c.groupId === g.id,
      onSelect: () => {
        p.onMoveConv(c.id, g.id);
        p.onSetCollapsed(g.id, false);
        setMenu(null);
      }
    })),
    {
      key: "none",
      label: "移出分组",
      disabled: !c.groupId,
      onSelect: () => {
        p.onMoveConv(c.id, null);
        setMenu(null);
      }
    },
    { key: "s", label: "", separator: true },
    {
      key: "newgrp",
      label: "新建分组并移入",
      onSelect: () => {
        const id = p.onCreateGroup();
        p.onMoveConv(c.id, id);
        setRenaming(id);
        setMenu(null);
      }
    }
  ];

  const menuConv = menu?.kind === "conv" ? p.conversations.find((c) => c.id === menu.id) : undefined;
  const menuGroup = menu?.kind === "group" ? p.groups.find((g) => g.id === menu.id) : undefined;
  const allCollapsed = p.groups.length > 0 && p.groups.every((g) => g.collapsed);

  return (
    <aside className="rail">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <b>Copilot Relay</b>
      </div>

      <div className="rail-act">
        <button className="btn-new" onClick={p.onNew}>
          <span className="plus">＋</span> 新建对话
        </button>
      </div>

      <div className="rail-label">
        分组
        <span className="lbl-acts">
          <button
            className="icon-btn"
            title={allCollapsed ? "全部展开" : "全部折叠"}
            aria-label={allCollapsed ? "全部展开" : "全部折叠"}
            onClick={() => p.onCollapseAll(!allCollapsed)}
            disabled={p.groups.length === 0}
          >
            {allCollapsed ? "⌄" : "⌃"}
          </button>
          <button
            className="icon-btn"
            title="新建分组"
            aria-label="新建分组"
            onClick={() => setRenaming(p.onCreateGroup())}
          >
            ＋
          </button>
        </span>
      </div>

      <div className="convs" ref={scrollRef}>
        {p.groups.length === 0 && (
          <div className="grp-empty flat">还没有分组。按 ＋ 建一个，然后把对话拖进去。</div>
        )}

        {p.groups.map((g) => {
          const members = buckets.map.get(g.id) ?? [];
          const waiting = members.filter((m) => m.transit && !m.transit.error);
          const unread = members.filter((m) => m.unread).length;
          return (
            <div key={g.id}>
              {insertBefore === g.id && <div className="ins-line" />}
              <section
                className={`grp${litZone === g.id ? " over" : ""}${
                  drag?.kind === "group" && drag.active && drag.id === g.id ? " lifted" : ""
                }`}
                data-drop={g.id}
                data-group-section={g.id}
              >
                <div
                  className="grp-head-row"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest(".row-more, .grp-rename")) return;
                    startDrag(e, "group", g.id, g.name);
                  }}
                >
                  {renaming === g.id ? (
                    <input
                      className="grp-rename"
                      defaultValue={g.name}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => commitRename(g.id, e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRename(g.id, e.currentTarget.value);
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      className="grp-head"
                      aria-expanded={!g.collapsed}
                      onClick={() => {
                        if (swallowClick()) return;
                        p.onSetCollapsed(g.id, !g.collapsed);
                      }}
                      onDoubleClick={() => startRename(g.id)}
                    >
                      <svg
                        className={`caret${g.collapsed ? "" : " open"}`}
                        viewBox="0 0 10 10"
                        aria-hidden="true"
                      >
                        <path
                          d="M3.4 1.6 L6.8 5 L3.4 8.4"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span className="grp-name">{g.name}</span>
                      <span className="grp-count">{members.length}</span>
                      <span className="grp-badges">
                        {waiting.length > 0 && (
                          <span className="grp-live" title={`${waiting.length} 条正在等待回复`}>
                            <span className="live-dot" />
                            {elapsed(Math.min(...waiting.map((m) => m.transit!.startedAt)))}
                          </span>
                        )}
                        {unread > 0 && (
                          <span className="grp-unread" title={`${unread} 条未读回复`}>
                            {unread}
                          </span>
                        )}
                      </span>
                    </button>
                  )}
                  <button
                    className={`row-more${menu?.kind === "group" && menu.id === g.id ? " on" : ""}`}
                    aria-label={`分组「${g.name}」的操作`}
                    aria-haspopup="menu"
                    onClick={(e) =>
                      setMenu({
                        kind: "group",
                        id: g.id,
                        rect: e.currentTarget.getBoundingClientRect()
                      })
                    }
                  >
                    ⋯
                  </button>
                </div>

                {!g.collapsed && (
                  <div className="grp-body">
                    {members.length > 0 ? (
                      members.map(row)
                    ) : (
                      <div className="grp-empty">拖对话到这里</div>
                    )}
                  </div>
                )}
              </section>
            </div>
          );
        })}
        {insertBefore === null && <div className="ins-line" />}

        <div className="rail-label sub">其他对话</div>
        <div className={`loose${litZone === UNGROUPED ? " over" : ""}`} data-drop={UNGROUPED}>
          {buckets.loose.length > 0 ? (
            buckets.loose.map(row)
          ) : (
            <div className="grp-empty">
              {p.conversations.length === 0 ? "还没有对话" : "所有对话都已分组"}
            </div>
          )}
        </div>
      </div>

      <div className={`link link-${p.link}`}>
        <span className="link-pip" />
        {p.mock ? "演示模式 · 未联网" : LINK_TEXT[p.link]}
        {!p.mock && p.link === "online" && p.latencyMs !== null && (
          <span className="link-ms">{p.latencyMs}ms</span>
        )}
        <button
          className="icon-btn link-gear"
          title="设置"
          aria-label="设置"
          onClick={p.onOpenSettings}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.3">
            <circle cx="8" cy="8" r="2.4" />
            <path d="M8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7 3.4 3.4" />
          </svg>
        </button>
      </div>

      {menu?.kind === "conv" && menuConv && (
        <RailMenu
          anchor={menu.rect}
          items={menu.confirm ? undefined : convItems(menuConv)}
          onClose={() => setMenu(null)}
        >
          {menu.confirm && (
            <div className="menu-confirm">
              <span>
                删除「{menuConv.title}」？<b>{menuConv.messages.length}</b> 条消息和里面的截图会一起
                从这台机器上删掉，无法恢复。远端的会话不受影响。
              </span>
              <div className="menu-confirm-acts">
                <button className="mini-btn" onClick={() => setMenu(null)}>
                  取消
                </button>
                <button
                  className="mini-btn danger"
                  onClick={() => {
                    p.onDeleteConv(menuConv.id);
                    setMenu(null);
                  }}
                >
                  删除对话
                </button>
              </div>
            </div>
          )}
        </RailMenu>
      )}
      {menu?.kind === "group" && menuGroup && (
        <RailMenu
          anchor={menu.rect}
          items={menu.confirm ? undefined : groupItems(menuGroup)}
          onClose={() => setMenu(null)}
        >
          {menu.confirm && (
            <div className="menu-confirm">
              <span>
                删除「{menuGroup.name}」？里面的{" "}
                <b>{(buckets.map.get(menuGroup.id) ?? []).length}</b>{" "}
                条对话会移到「其他对话」，不会被删除。
              </span>
              <div className="menu-confirm-acts">
                <button className="mini-btn" onClick={() => setMenu(null)}>
                  取消
                </button>
                <button
                  className="mini-btn danger"
                  onClick={() => {
                    p.onDeleteGroup(menuGroup.id);
                    setMenu(null);
                  }}
                >
                  删除分组
                </button>
              </div>
            </div>
          )}
        </RailMenu>
      )}

      {drag?.active && (
        <div className="drag-ghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
          {drag.kind === "group" && <span className="ghost-kind">分组</span>}
          {drag.label}
        </div>
      )}
    </aside>
  );
}
