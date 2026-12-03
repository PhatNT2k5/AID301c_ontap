// Vercel Function: stores study progress under a sync code so several devices can share it.
// Storage is Upstash Redis, reached through its REST API (no SDK). Connect "Upstash for Redis"
// from the Vercel Marketplace, or set UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN yourself.
//
// GET  /api/sync   header x-sync-code      -> 200 { entries } | 404 when the code has no data yet
// POST /api/sync   header x-sync-code, body { entries }  -> 200 { entries } (merged, newest per key wins)
//
// Kept self-contained (no relative imports) so the function bundles without extra config.
// The client counterpart lives in src/features/sync/protocol.ts; keep the two in step.

type Entry = { value: unknown; updatedAt: number };
type Entries = Record<string, Entry>;

const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{10}$/;
const SYNCED_KEYS = new Set(["progress-v1", "notebook-v1"]);
const MAX_BODY_BYTES = 512 * 1024;
const TTL_SECONDS = 180 * 24 * 60 * 60; // refreshed on every write

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const redisConfig = (): { url: string; token: string } | null => {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
};

const redis = async (command: (string | number)[]): Promise<unknown> => {
  const config = redisConfig();
  if (!config) throw new Error("redis-not-configured");
  const res = await fetch(config.url, {
    method: "POST",
    headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (!res.ok || body.error) throw new Error(`redis-error: ${body.error ?? res.status}`);
  return body.result;
};

const storageKey = (code: string) => `aid301c:sync:${code}`;

const readCode = (request: Request): string | null => {
  const code = request.headers.get("x-sync-code")?.trim().toUpperCase() ?? "";
  return CODE_PATTERN.test(code) ? code : null;
};

const isEntry = (value: unknown): value is Entry =>
  typeof value === "object" &&
  value !== null &&
  "updatedAt" in value &&
  "value" in value &&
  typeof value.updatedAt === "number" &&
  Number.isFinite(value.updatedAt);

/** Keeps only known keys with a well-formed entry; anything else is dropped. */
const parseEntries = (raw: unknown): Entries | null => {
  if (typeof raw !== "object" || raw === null || !("entries" in raw)) return null;
  const { entries } = raw;
  if (typeof entries !== "object" || entries === null) return null;
  const clean: Entries = {};
  for (const [key, entry] of Object.entries(entries)) {
    if (SYNCED_KEYS.has(key) && isEntry(entry)) clean[key] = { value: entry.value, updatedAt: entry.updatedAt };
  }
  return clean;
};

/** Per key, the entry edited last wins; on a tie the stored one stays. */
const merge = (stored: Entries, incoming: Entries): Entries => {
  const merged: Entries = { ...stored };
  for (const [key, entry] of Object.entries(incoming)) {
    const current = merged[key];
    if (!current || entry.updatedAt > current.updatedAt) merged[key] = entry;
  }
  return merged;
};

const loadStored = async (code: string): Promise<Entries | null> => {
  const raw = await redis(["GET", storageKey(code)]);
  if (typeof raw !== "string") return null;
  return parseEntries(JSON.parse(raw)) ?? {};
};

const failure = (error: unknown): Response => {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "redis-not-configured") return json(503, { error: "sync-not-configured" });
  console.error("[sync]", message);
  return json(502, { error: "storage-unavailable" });
};

export async function GET(request: Request): Promise<Response> {
  const code = readCode(request);
  if (!code) return json(400, { error: "invalid-code" });
  try {
    const stored = await loadStored(code);
    return stored ? json(200, { entries: stored }) : json(404, { error: "unknown-code" });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const code = readCode(request);
  if (!code) return json(400, { error: "invalid-code" });

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json(413, { error: "too-large" });

  let incoming: Entries | null;
  try {
    incoming = parseEntries(JSON.parse(text));
  } catch {
    incoming = null;
  }
  if (!incoming) return json(400, { error: "invalid-body" });

  try {
    const merged = merge((await loadStored(code)) ?? {}, incoming);
    await redis(["SET", storageKey(code), JSON.stringify({ entries: merged }), "EX", TTL_SECONDS]);
    return json(200, { entries: merged });
  } catch (error) {
    return failure(error);
  }
}
