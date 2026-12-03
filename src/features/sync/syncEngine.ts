// Keeps the synced localStorage keys in step with /api/sync.
// Every synced key carries the time it was last edited on this device; the server keeps the newest
// copy per key, and this device adopts whatever the server holds when it is at least as new.
import { applyExternal, loadJson, onLocalWrite, saveJson } from "../../lib/storage";
import { generateCode, isValidCode, normalizeCode, SYNCED_KEYS, type SyncEntries } from "./protocol";

const META_KEY = "sync-v1";
const ENDPOINT = "/api/sync";
const PUSH_DELAY_MS = 1500;
const POLL_MS = 60_000;

type Meta = { code: string | null; stamps: Record<string, number> };

export type SyncState = "off" | "syncing" | "ok" | "error";
export type SyncStatus = { code: string | null; state: SyncState; lastSyncedAt: number | null; error: string | null };

const syncedKeys: readonly string[] = SYNCED_KEYS;

/** Sync needs the deployed site; a copy opened from disk (file://) has no API to talk to. */
export const syncAvailable = (): boolean => window.location.protocol.startsWith("http");

const readMeta = (): Meta => {
  const meta = loadJson<Partial<Meta>>(META_KEY, {});
  return { code: meta.code ?? null, stamps: meta.stamps ?? {} };
};
const writeMeta = (meta: Meta) => saveJson(META_KEY, meta);

/* ---------- status, readable from React via useSyncExternalStore ---------- */

let status: SyncStatus = { code: readMeta().code, state: readMeta().code ? "ok" : "off", lastSyncedAt: null, error: null };
const statusListeners = new Set<() => void>();

const setStatus = (patch: Partial<SyncStatus>) => {
  status = { ...status, ...patch };
  statusListeners.forEach((listener) => listener());
};

export const getSyncStatus = (): SyncStatus => status;
export const subscribeSyncStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
};

/* ---------- talking to the API ---------- */

const errorText = (httpStatus: number, apiError: string | undefined): string => {
  if (httpStatus === 503 || apiError === "sync-not-configured") return "Máy chủ chưa được cấu hình lưu trữ đồng bộ.";
  if (httpStatus === 404) return "Không tìm thấy mã này. Kiểm tra lại các ký tự.";
  if (httpStatus === 400) return "Mã không hợp lệ.";
  if (httpStatus === 413) return "Dữ liệu quá lớn để đồng bộ.";
  return "Máy chủ đồng bộ đang lỗi, sẽ thử lại sau.";
};

const request = async (code: string, init: RequestInit = {}): Promise<SyncEntries> => {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      ...init,
      headers: { "content-type": "application/json", "x-sync-code": code },
      cache: "no-store",
    });
  } catch {
    throw new Error("Không kết nối được, sẽ thử lại khi có mạng.");
  }
  const body = (await res.json().catch(() => ({}))) as { entries?: SyncEntries; error?: string };
  if (!res.ok || !body.entries) throw new Error(errorText(res.status, body.error));
  return body.entries;
};

const localEntries = (meta: Meta): SyncEntries => {
  const entries: SyncEntries = {};
  for (const key of syncedKeys) {
    const value = loadJson<unknown>(key, null);
    const updatedAt = meta.stamps[key] ?? 0;
    // A key this device never touched has nothing to offer.
    if (value !== null || updatedAt > 0) entries[key] = { value, updatedAt };
  }
  return entries;
};

const adopt = (remote: SyncEntries) => {
  const meta = readMeta(); // re-read: the learner may have answered while the request was in flight
  for (const key of syncedKeys) {
    const entry = remote[key];
    if (!entry || entry.updatedAt < (meta.stamps[key] ?? 0)) continue;
    meta.stamps[key] = entry.updatedAt;
    if (JSON.stringify(entry.value) !== JSON.stringify(loadJson<unknown>(key, null))) applyExternal(key, entry.value);
  }
  writeMeta(meta);
};

/* ---------- sync loop ---------- */

let inFlight: Promise<void> | null = null;
let rerun = false;

const runOnce = async () => {
  const meta = readMeta();
  if (!meta.code || !syncAvailable()) return;
  setStatus({ state: "syncing" });
  try {
    const merged = await request(meta.code, { method: "POST", body: JSON.stringify({ entries: localEntries(meta) }) });
    if (readMeta().code !== meta.code) return; // unlinked or relinked meanwhile
    adopt(merged);
    setStatus({ state: "ok", lastSyncedAt: Date.now(), error: null });
  } catch (error) {
    setStatus({ state: "error", error: error instanceof Error ? error.message : String(error) });
  }
};

/** Pushes local edits and pulls newer ones. Calls made while a sync runs collapse into one follow-up. */
export const syncNow = (): Promise<void> => {
  if (inFlight) {
    rerun = true;
    return inFlight;
  }
  inFlight = runOnce().finally(() => {
    inFlight = null;
    if (rerun) {
      rerun = false;
      void syncNow();
    }
  });
  return inFlight;
};

let pushTimer: number | undefined;
const schedulePush = () => {
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void syncNow(), PUSH_DELAY_MS);
};

/* ---------- linking ---------- */

/** Starts syncing this device's progress under a brand-new code. */
export const createSyncCode = async (): Promise<void> => {
  const code = generateCode();
  writeMeta({ ...readMeta(), code });
  setStatus({ code, state: "syncing", error: null, lastSyncedAt: null });
  await syncNow();
};

/** Links to an existing code; the progress saved under it replaces this device's own. */
export const joinSyncCode = async (input: string): Promise<void> => {
  const code = normalizeCode(input);
  if (!isValidCode(code)) throw new Error("Mã gồm 10 ký tự (chữ và số), ví dụ ABCDE-23456.");
  await request(code); // throws when the code has never been used
  // Zeroed stamps make every copy on the server win over what is on this device.
  writeMeta({ code, stamps: {} });
  setStatus({ code, state: "syncing", error: null, lastSyncedAt: null });
  await syncNow();
};

/** Stops syncing on this device; progress here and on the server stays as it is. */
export const leaveSync = () => {
  writeMeta({ ...readMeta(), code: null });
  setStatus({ code: null, state: "off", error: null, lastSyncedAt: null });
};

let started = false;

/** Call once at startup. */
export const startSync = () => {
  if (started) return;
  started = true;

  onLocalWrite((key) => {
    if (!syncedKeys.includes(key)) return;
    const meta = readMeta();
    writeMeta({ ...meta, stamps: { ...meta.stamps, [key]: Date.now() } });
    if (meta.code) schedulePush();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  window.addEventListener("online", () => void syncNow());
  window.setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, POLL_MS);

  void syncNow();
};
