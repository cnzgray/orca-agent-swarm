import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

// Orca retires settled Runs a day after their last activity. Keep a compressed,
// read-only snapshot of swarm Runs in plugin-private storage so history outlives
// the native run. Each snapshot is gzip + base64 and split into value-sized chunks.
export const HISTORY_INDEX_KEY = "history:index";
export const HISTORY_CHUNK_PREFIX = "history:chunk:";
export const HISTORY_BUDGET_BYTES = 4 * 1024 * 1024;
const CHUNK_CHARS = 180 * 1024;
const MAX_ENTRIES = 200;
const MAX_DECODED = 32;
const VERSION = 1;

const pick = (value, keys) => {
  const out = {};
  for (const key of keys) if (value?.[key] !== undefined) out[key] = value[key];
  return out;
};
const RUN_KEYS = [
  "id",
  "objective",
  "created_at",
  "updated_at",
  "coordinator_handle",
  "coordinator_pane_key",
  "consumer_generation",
  "legacy",
];
const MESSAGE_KEYS = [
  "id",
  "run_id",
  "sequence",
  "from_handle",
  "to_handle",
  "subject",
  "body",
  "payload",
  "type",
  "created_at",
  "read",
  "thread_id",
];
export const compactRun = (run) => pick(run, RUN_KEYS);
export const compactMessage = (message) => pick(message, MESSAGE_KEYS);

const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);

export function historySignature(run, messages) {
  const last = messages.at(-1);
  return digest([
    run?.id,
    run?.objective,
    run?.created_at,
    run?.updated_at,
    run?.coordinator_handle,
    run?.consumer_generation,
    run?.legacy,
    messages.length,
    last?.id,
    last?.sequence,
    last?.created_at,
  ]);
}

function validIndex(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value.version === VERSION &&
    value.runs &&
    typeof value.runs === "object" &&
    !Array.isArray(value.runs)
  );
}

// The index carries Run titles and handles, so persist it compressed as well.
export function encodeHistoryIndex(value) {
  return {
    v: VERSION,
    d: gzipSync(Buffer.from(JSON.stringify(value), "utf8")).toString("base64"),
  };
}

export function decodeHistoryIndex(value) {
  if (!value || typeof value !== "object" || value.v !== VERSION || typeof value.d !== "string")
    return null;
  try {
    const parsed = JSON.parse(gunzipSync(Buffer.from(value.d, "base64")).toString("utf8"));
    return validIndex(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function createHistoryArchive(storage) {
  let index = null;
  let loading = null;
  let unavailable = false;
  const decoded = new Map();
  let queue = Promise.resolve();

  async function readIndex() {
    if (index) return index;
    if (loading) return loading;
    loading = (async () => {
      try {
        const value = await storage.get(HISTORY_INDEX_KEY);
        const decodedIndex = value === undefined || value === null ? null : decodeHistoryIndex(value);
        if (value === undefined || value === null) {
          index = { version: VERSION, runs: {} };
        } else if (decodedIndex) {
          index = decodedIndex;
        } else {
          // Treat an unreadable or foreign index as unavailable instead of
          // overwriting snapshots we cannot prove are gone.
          unavailable = true;
          index = { version: VERSION, runs: {} };
        }
      } catch {
        unavailable = true;
        index = { version: VERSION, runs: {} };
      }
      return index;
    })();
    try {
      return await loading;
    } finally {
      loading = null;
    }
  }

  function trimDecoded() {
    while (decoded.size > MAX_DECODED) decoded.delete(decoded.keys().next().value);
  }

  async function get(id) {
    const held = await readIndex();
    const entry = held.runs[id];
    if (!entry || typeof entry.hash !== "string" || !Number.isInteger(entry.chunks)) return null;
    const cached = decoded.get(id);
    if (cached && cached.savedAt === entry.savedAt && cached.hash === entry.hash) {
      decoded.delete(id);
      decoded.set(id, cached);
      return cached.data;
    }
    let encoded = "";
    try {
      for (let i = 0; i < entry.chunks; i++) {
        const chunk = await storage.get(HISTORY_CHUNK_PREFIX + entry.hash + ":" + i);
        if (typeof chunk !== "string") return null;
        encoded += chunk;
      }
      const raw = gunzipSync(Buffer.from(encoded, "base64")).toString("utf8");
      const data = JSON.parse(raw);
      if (
        data?.v !== VERSION ||
        !data.run ||
        data.run.id !== id ||
        !Array.isArray(data.messages)
      )
        return null;
      decoded.set(id, { savedAt: entry.savedAt, hash: entry.hash, data });
      trimDecoded();
      return data;
    } catch {
      return null;
    }
  }

  async function list() {
    const held = await readIndex();
    const rows = [];
    for (const [id, entry] of Object.entries(held.runs)) {
      if (!entry?.run || entry.run.id !== id) continue;
      rows.push({ run: { ...entry.run }, savedAt: entry.savedAt });
    }
    return rows;
  }

  async function has(id) {
    const held = await readIndex();
    return Object.hasOwn(held.runs, id);
  }

  function enqueue(operation) {
    const next = queue.then(operation, operation).catch(() => false);
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  function chunkKey(hash, i) {
    return HISTORY_CHUNK_PREFIX + hash + ":" + i;
  }

  async function deleteChunks(hash, chunks) {
    for (let i = 0; i < chunks; i++) {
      try {
        await storage.delete?.(chunkKey(hash, i));
      } catch {
        // Best effort; an orphan chunk only consumes space until the next sweep.
      }
    }
  }

  async function save(run, messages, signature) {
    const held = await readIndex();
    if (unavailable) return false;
    const id = run.id;
    const old = held.runs[id];
    if (old?.signature === signature) return false;
    const compact = {
      v: VERSION,
      run: compactRun(run),
      messages: messages.map(compactMessage),
    };
    let encoded;
    try {
      encoded = gzipSync(Buffer.from(JSON.stringify(compact), "utf8")).toString("base64");
    } catch {
      return false;
    }
    if (encoded.length > HISTORY_BUDGET_BYTES) return false;
    const chunks = Math.ceil(encoded.length / CHUNK_CHARS);
    const bytes = encoded.length + 96;
    const others = Object.entries(held.runs).filter(([rid]) => rid !== id);
    let used = others.reduce((sum, [, entry]) => sum + (Number(entry?.bytes) || 0), 0);
    const nextRuns = { ...held.runs };
    delete nextRuns[id];
    if (used + bytes > HISTORY_BUDGET_BYTES) {
      const victims = others
        .slice()
        .sort((a, b) => (Number(a[1]?.savedAt) || 0) - (Number(b[1]?.savedAt) || 0));
      for (const [rid, entry] of victims) {
        if (used + bytes <= HISTORY_BUDGET_BYTES) break;
        used -= Number(entry?.bytes) || 0;
        delete nextRuns[rid];
      }
    }
    if (used + bytes > HISTORY_BUDGET_BYTES) return false;
    while (Object.keys(nextRuns).length >= MAX_ENTRIES) {
      const oldest = Object.entries(nextRuns).sort(
        (a, b) => (Number(a[1]?.savedAt) || 0) - (Number(b[1]?.savedAt) || 0),
      )[0];
      if (!oldest) break;
      delete nextRuns[oldest[0]];
    }
    const hash = signature;
    const savedAt = Date.now();
    const nextRunsWithEntry = {
      ...nextRuns,
      [id]: {
        run: compact.run,
        count: compact.messages.length,
        savedAt,
        signature,
        hash,
        chunks,
        bytes,
      },
    };
    const nextIndex = { version: VERSION, runs: nextRunsWithEntry };
    const storedIndex = encodeHistoryIndex(nextIndex);
    if (Buffer.byteLength(JSON.stringify(storedIndex), "utf8") > 256 * 1024) return false;
    const written = [];
    try {
      for (let i = 0; i < chunks; i++) {
        const key = chunkKey(hash, i);
        await storage.set(key, encoded.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS));
        written.push(key);
      }
      await storage.set(HISTORY_INDEX_KEY, storedIndex);
      index = nextIndex;
      const removed = Object.keys(held.runs).filter((rid) => !Object.hasOwn(nextRunsWithEntry, rid));
      const evictedOld = old && old.hash !== hash ? old : null;
      // Cache the just-written snapshot so the next list does not re-read it.
      decoded.set(id, {
        savedAt: nextRunsWithEntry[id].savedAt,
        hash,
        data: compact,
      });
      trimDecoded();
      if (evictedOld) await deleteChunks(evictedOld.hash, evictedOld.chunks);
      for (const rid of removed) {
        const entry = held.runs[rid];
        decoded.delete(rid);
        if (entry?.hash) await deleteChunks(entry.hash, entry.chunks);
      }
      return true;
    } catch {
      for (const key of written) {
        try {
          await storage.delete?.(key);
        } catch {
          // Ignore cleanup failure; the old index still points at old chunks.
        }
      }
      return false;
    }
  }

  function sync(run, messages) {
    if (!run?.id || !Array.isArray(messages)) return Promise.resolve(false);
    const signature = historySignature(run, messages);
    // Capture the current array; callers may reuse their cache objects.
    const held = { run: { ...run }, messages: messages.slice() };
    return enqueue(() => save(held.run, held.messages, signature));
  }

  return {
    get,
    list,
    has,
    sync,
    idle: () => queue.then(() => undefined, () => undefined),
  };
}
