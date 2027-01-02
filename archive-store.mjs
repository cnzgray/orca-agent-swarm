import { createHash } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { gunzipSync } from "node:zlib";

// Orca retires settled Runs a day after their last activity. Keep a real,
// append-only JSONL archive of swarm Runs in plugin data so history is
// readable with jq/rg and outlives native cleanup. Compaction bounds the file.
export const HISTORY_FILE_NAME = "history.jsonl";
export const HISTORY_FILE_MAX_BYTES = 32 * 1024 * 1024;

const LEGACY_INDEX_KEY = "history:index";
const LEGACY_CHUNK_PREFIX = "history:chunk:";
const LEGACY_VERSION = 1;
const MAX_LINE_BYTES = 1024 * 1024;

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

const timestamp = (value) => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

function lastActivity(entry) {
  let last = timestamp(entry.run?.updated_at) ?? timestamp(entry.run?.created_at) ?? 0;
  for (const message of entry.messages.values()) {
    const created = timestamp(message.created_at);
    if (created !== null && created > last) last = created;
  }
  return last;
}

function sortedMessages(entry) {
  if (!entry.sorted) {
    entry.sorted = [...entry.messages.values()].sort(
      (a, b) =>
        (Number(a.sequence) || 0) - (Number(b.sequence) || 0) ||
        (timestamp(a.created_at) ?? 0) - (timestamp(b.created_at) ?? 0) ||
        String(a.id).localeCompare(String(b.id)),
    );
  }
  return entry.sorted;
}

const runLine = (run, savedAt) => JSON.stringify({ kind: "run", savedAt, run });
const messageLine = (runId, message, savedAt) =>
  JSON.stringify({ kind: "message", savedAt, runId, message });

function newEntry() {
  return { run: null, messages: new Map(), savedAt: 0, signature: null, sorted: null };
}

function parseJsonl(text) {
  const state = { runs: new Map() };
  for (const line of text.split("\n")) {
    if (!line.trim() || Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.kind === "run" && row.run && typeof row.run.id === "string" && row.run.id) {
      const entry = state.runs.get(row.run.id) ?? newEntry();
      entry.run = compactRun(row.run);
      entry.savedAt = Math.max(entry.savedAt, Number(row.savedAt) || 0);
      state.runs.set(row.run.id, entry);
    } else if (
      row?.kind === "message" &&
      typeof row.runId === "string" &&
      row.runId &&
      row.message &&
      typeof row.message.id === "string"
    ) {
      const entry = state.runs.get(row.runId) ?? newEntry();
      if (!entry.messages.has(row.message.id)) {
        entry.messages.set(row.message.id, compactMessage(row.message));
        entry.sorted = null;
      }
      entry.savedAt = Math.max(entry.savedAt, Number(row.savedAt) || 0);
      state.runs.set(row.runId, entry);
    }
  }
  return state;
}

function ensureDirectory(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
}

function appendLines(file, lines) {
  if (!lines.length) return;
  ensureDirectory(file);
  appendFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
}

function writeAtomically(file, text) {
  ensureDirectory(file);
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(temp, text, { mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Best effort cleanup; the original file remains untouched on failure.
    }
    throw error;
  }
}

function decodeLegacyIndex(value) {
  if (!value || typeof value !== "object" || value.v !== LEGACY_VERSION || typeof value.d !== "string")
    return null;
  try {
    const parsed = JSON.parse(gunzipSync(Buffer.from(value.d, "base64")).toString("utf8"));
    if (
      parsed?.version !== LEGACY_VERSION ||
      !parsed.runs ||
      typeof parsed.runs !== "object" ||
      Array.isArray(parsed.runs)
    )
      return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createHistoryArchive(options = {}) {
  const file = typeof options.file === "string" && options.file ? options.file : null;
  const storage = options.storage ?? null;
  const maxBytes =
    Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? Math.floor(options.maxBytes)
      : HISTORY_FILE_MAX_BYTES;
  let state = null;
  let loading = null;
  let queue = Promise.resolve();

  function mergeSnapshot(active, run, messages, savedAt, signature) {
    const cleanRun = compactRun(run);
    if (!cleanRun.id) return false;
    let entry = active.runs.get(cleanRun.id);
    const known = entry?.messages ?? new Map();
    const seen = new Set();
    const fresh = [];
    for (const raw of messages) {
      const message = compactMessage(raw);
      if (typeof message.id !== "string" || !message.id) continue;
      if (known.has(message.id) || seen.has(message.id)) continue;
      seen.add(message.id);
      fresh.push(message);
    }
    const runChanged = !entry?.run || JSON.stringify(entry.run) !== JSON.stringify(cleanRun);
    if (!runChanged && !fresh.length) {
      if (entry) {
        entry.signature = signature ?? historySignature(cleanRun, sortedMessages(entry));
        entry.savedAt = Math.max(entry.savedAt, savedAt);
      }
      return false;
    }
    const lines = [];
    if (runChanged) lines.push(runLine(cleanRun, savedAt));
    for (const message of fresh) lines.push(messageLine(cleanRun.id, message, savedAt));
    if (file) appendLines(file, lines);
    if (!entry) {
      entry = newEntry();
      active.runs.set(cleanRun.id, entry);
    }
    entry.run = cleanRun;
    for (const message of fresh) entry.messages.set(message.id, message);
    entry.sorted = null;
    entry.savedAt = savedAt;
    entry.signature = signature ?? historySignature(cleanRun, sortedMessages(entry));
    return true;
  }

  function compact(active) {
    if (!file) return;
    const entries = [...active.runs.values()]
      .filter((entry) => entry.run && entry.run.id)
      .sort((a, b) => lastActivity(b) - lastActivity(a));
    if (!entries.length) return;
    const kept = [];
    let bytes = 0;
    for (const entry of entries) {
      const lines = [
        runLine(entry.run, entry.savedAt || Date.now()),
        ...sortedMessages(entry).map((message) =>
          messageLine(entry.run.id, message, entry.savedAt || Date.now()),
        ),
      ];
      const block = lines.join("\n") + "\n";
      const size = Buffer.byteLength(block, "utf8");
      if (kept.length > 0 && bytes + size > maxBytes) break;
      kept.push({ entry, block, size });
      bytes += size;
    }
    const ordered = kept.slice().sort((a, b) => lastActivity(a.entry) - lastActivity(b.entry));
    writeAtomically(
      file,
      ordered.map((item) => item.block).join(""),
    );
    const next = new Map();
    for (const item of kept) next.set(item.entry.run.id, item.entry);
    active.runs = next;
  }

  function maybeCompact(active) {
    if (!file) return;
    try {
      if (statSync(file).size <= maxBytes) return;
    } catch {
      return;
    }
    try {
      compact(active);
    } catch {
      // Keep the appended archive valid; compaction retries on a later sync.
    }
  }

  async function migrateLegacy(active) {
    if (!storage || !file) return;
    let rawIndex;
    try {
      rawIndex = await storage.get(LEGACY_INDEX_KEY);
    } catch {
      return;
    }
    if (rawIndex === undefined || rawIndex === null) return;
    const index = decodeLegacyIndex(rawIndex);
    if (!index) return;
    let storageKeys = [];
    try {
      storageKeys = (await storage.keys()).filter(
        (key) => key === LEGACY_INDEX_KEY || key.startsWith(LEGACY_CHUNK_PREFIX),
      );
    } catch {
      storageKeys = [];
    }
    const snapshots = [];
    let complete = true;
    for (const [id, entry] of Object.entries(index.runs)) {
      if (!entry?.run || typeof entry.hash !== "string" || !Number.isInteger(entry.chunks)) {
        complete = false;
        break;
      }
      try {
        let encoded = "";
        for (let i = 0; i < entry.chunks; i++) {
          const chunk = await storage.get(`${LEGACY_CHUNK_PREFIX}${entry.hash}:${i}`);
          if (typeof chunk !== "string") throw Error();
          encoded += chunk;
        }
        const data = JSON.parse(gunzipSync(Buffer.from(encoded, "base64")).toString("utf8"));
        if (
          data?.v !== LEGACY_VERSION ||
          data.run?.id !== id ||
          !Array.isArray(data.messages)
        )
          throw Error();
        snapshots.push(data);
      } catch {
        complete = false;
        break;
      }
    }
    if (!complete) return;
    const savedAt = Date.now();
    try {
      for (const snapshot of snapshots) {
        const messages = snapshot.messages.slice().sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
        mergeSnapshot(active, snapshot.run, messages, savedAt, undefined);
      }
    } catch {
      // Keep legacy keys so the next activation can retry the migration.
      return;
    }
    for (const key of storageKeys) {
      try {
        await storage.delete?.(key);
      } catch {
        // A leftover key is harmless; the next activation deduplicates it.
      }
    }
  }

  async function loadState() {
    if (state) return state;
    if (loading) return loading;
    loading = (async () => {
     const active = parseJsonl(file ? readFileSyncSafe(file) : "");
     await migrateLegacy(active);
     if (file) {
       try {
         if (statSync(file).size > maxBytes) compact(active);
       } catch {
         // No file yet or unreadable; sync will report write failures.
       }
     }
     state = active;
     return active;
    })();
    try {
      return await loading;
    } finally {
      loading = null;
    }
  }

  async function get(id) {
    if (!file) return null;
    const active = await loadState();
    const entry = active.runs.get(id);
    if (!entry?.run) return null;
    return { run: { ...entry.run }, messages: sortedMessages(entry) };
  }

  async function list() {
    if (!file) return [];
    const active = await loadState();
    const rows = [];
    for (const entry of active.runs.values()) {
      if (!entry.run) continue;
      rows.push({ run: { ...entry.run }, savedAt: entry.savedAt });
    }
    return rows;
  }

  async function has(id) {
    if (!file) return false;
    const active = await loadState();
    return !!active.runs.get(id)?.run;
  }

  function enqueue(operation) {
    const next = queue.then(operation, operation).catch(() => false);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function sync(run, messages) {
    if (!file || !run?.id || !Array.isArray(messages)) return Promise.resolve(false);
    const heldRun = compactRun(run);
    const heldMessages = messages.slice();
    const signature = historySignature(heldRun, heldMessages);
    return enqueue(async () => {
      const active = await loadState();
      const entry = active.runs.get(run.id);
      if (entry?.signature === signature) return false;
      const changed = mergeSnapshot(active, heldRun, heldMessages, Date.now(), signature);
      if (changed) maybeCompact(active);
      return changed;
    });
  }

  return {
    get,
    list,
    has,
    sync,
    idle: () => queue.then(
      () => undefined,
      () => undefined,
    ),
  };
}

function readFileSyncSafe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
