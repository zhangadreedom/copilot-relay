import type { Attachment, Conversation, Group, Message } from "./types";

/**
 * Local history. IndexedDB rather than localStorage because screenshots are
 * Blobs and a few of them blow past the 5MB string quota immediately.
 *
 * Everything here is best-effort: if storage is unavailable the app still runs,
 * it just forgets on reload. Nothing in the UI blocks on a write.
 */

const DB_NAME = "copilot-relay";
const VERSION = 1;
const CONVS = "conversations";
const BLOBS = "blobs";
const KV = "kv";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (!("indexedDB" in window)) return resolve(null);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CONVS)) db.createObjectStore(CONVS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(store, mode);
          const req = fn(t.objectStore(store));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      })
  );
}

/** What actually goes on disk: the object URL is a per-session handle. */
type StoredAttachment = Omit<Attachment, "blob" | "url">;
type StoredMessage = Omit<Message, "attachments"> & { attachments: StoredAttachment[] };
type StoredConversation = Omit<Conversation, "messages"> & { messages: StoredMessage[] };

function strip(c: Conversation): StoredConversation {
  return {
    ...c,
    messages: c.messages.map((m) => ({
      ...m,
      attachments: m.attachments.map(({ blob: _blob, url: _url, ...rest }) => rest)
    }))
  };
}

export interface Snapshot {
  conversations: Conversation[];
  groups: Group[];
  activeId: string | null;
}

export async function loadSnapshot(): Promise<Snapshot> {
  const rows = ((await tx<StoredConversation[]>(CONVS, "readonly", (s) => s.getAll())) ??
    []) as StoredConversation[];
  const groups = ((await tx<Group[]>(KV, "readonly", (s) => s.get("groups"))) ?? []) as Group[];
  const activeId = (await tx<string>(KV, "readonly", (s) => s.get("activeId"))) ?? null;

  const conversations: Conversation[] = [];
  for (const row of rows) {
    const messages: Message[] = [];
    for (const m of row.messages) {
      const attachments: Attachment[] = [];
      for (const a of m.attachments) {
        const blob = await tx<Blob>(BLOBS, "readonly", (s) => s.get(a.id));
        // an attachment whose bytes are gone is dropped rather than rendered broken
        if (blob) {
          storedBlobs.add(a.id);
          attachments.push({ ...a, blob, url: URL.createObjectURL(blob) });
        }
      }
      messages.push({ ...m, attachments });
    }
    conversations.push({ ...row, messages });
  }
  conversations.sort((a, b) => b.updatedAt - a.updatedAt);
  return { conversations, groups, activeId };
}

/** Attachment bytes never change once compressed, so write each one once. */
const storedBlobs = new Set<string>();

export async function putConversation(c: Conversation): Promise<void> {
  for (const m of c.messages) {
    for (const a of m.attachments) {
      if (storedBlobs.has(a.id)) continue;
      await tx(BLOBS, "readwrite", (s) => s.put(a.blob, a.id));
      storedBlobs.add(a.id);
    }
  }
  await tx(CONVS, "readwrite", (s) => s.put(strip(c)));
}

export async function removeConversation(c: Conversation): Promise<void> {
  for (const m of c.messages) {
    for (const a of m.attachments) {
      await tx(BLOBS, "readwrite", (s) => s.delete(a.id));
      storedBlobs.delete(a.id);
    }
  }
  await tx(CONVS, "readwrite", (s) => s.delete(c.id));
}

export function getFlag(key: string): Promise<unknown> {
  return tx<unknown>(KV, "readonly", (s) => s.get(key));
}

export async function setFlag(key: string, value: unknown): Promise<void> {
  await tx(KV, "readwrite", (s) => s.put(value, key));
}

export async function putGroups(groups: Group[]): Promise<void> {
  await tx(KV, "readwrite", (s) => s.put(groups, "groups"));
}

export async function putActiveId(id: string | null): Promise<void> {
  await tx(KV, "readwrite", (s) => s.put(id, "activeId"));
}

/** Wipe everything. Used by 设置 → 清空本地历史. */
export async function clearAll(): Promise<void> {
  for (const store of [CONVS, BLOBS, KV]) {
    await tx(store, "readwrite", (s) => s.clear());
  }
  storedBlobs.clear();
  // the sample-history flag lived in KV, so mark it again: clearing history is
  // a deliberate act and should not be undone by the next reload
  await setFlag("seeded", true);
}

export async function usage(): Promise<string | null> {
  if (!navigator.storage?.estimate) return null;
  const { usage: used } = await navigator.storage.estimate();
  if (used === undefined) return null;
  return used > 1024 * 1024 ? `${(used / 1024 / 1024).toFixed(1)} MB` : `${Math.round(used / 1024)} KB`;
}
