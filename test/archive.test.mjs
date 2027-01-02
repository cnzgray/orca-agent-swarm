import { after, test } from "node:test";
import assert from "node:assert/strict";
import { seed, edit, mail, clean } from "./sandbox.mjs";
import { openBoard } from "../board.mjs";
import activate, { alertRow, deactivate } from "../worker.mjs";
import {
  compactMessage,
  createHistoryArchive,
  decodeHistoryIndex,
  HISTORY_CHUNK_PREFIX,
  HISTORY_INDEX_KEY,
} from "../archive-store.mjs";

after(clean);

function memoryStorage() {
  const map = new Map();
  const sets = [];
  return {
    map,
    sets,
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      sets.push(key);
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

function noise(seedValue, length) {
  let x = seedValue >>> 0;
  let text = "";
  for (let i = 0; i < length; i++) {
    x = (x * 1664525 + 1013904223) >>> 0;
    text += String.fromCharCode(33 + (x % 90));
  }
  return text;
}

async function eventually(check, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

test("本地历史快照压缩分块、跳过未变化内容并清理旧块", async () => {
  const storage = memoryStorage();
  const archive = createHistoryArchive(storage);
  const run = {
    id: "run-a",
    objective: "[orca-swarm] 大历史",
    created_at: "2026-12-30T00:00:00Z",
    updated_at: "2026-12-30T01:00:00Z",
    consumer_generation: 1,
    legacy: 0,
  };
  const messages = Array.from({ length: 100 }, (_, i) =>
    mail("run-a", i + 1, "term_lead", "term_api", noise(i + 1, 3000), "api"),
  );
  assert.equal(await archive.sync(run, messages), true);
  assert.equal(await archive.has("run-a"), true);
  const index = decodeHistoryIndex(storage.map.get(HISTORY_INDEX_KEY));
  assert.ok(index.runs["run-a"].chunks >= 2);
  const firstChunks = [...storage.map.keys()].filter((key) =>
    key.startsWith(HISTORY_CHUNK_PREFIX),
  );
  assert.equal(firstChunks.length, index.runs["run-a"].chunks);
  const recovered = await archive.get("run-a");
  assert.equal(recovered.run.id, "run-a");
  assert.equal(recovered.messages.length, 100);
  assert.deepEqual(recovered.messages[0], compactMessage(messages[0]));

  const beforeWrites = storage.sets.length;
  assert.equal(await archive.sync(run, messages), false);
  assert.equal(storage.sets.length, beforeWrites);

  messages.push(mail("run-a", 101, "term_api", "run:run-a", "追加汇报"));
  assert.equal(await archive.sync(run, messages), true);
  const after = await archive.get("run-a");
  assert.equal(after.messages.length, 101);
  for (const key of firstChunks) assert.equal(storage.map.has(key), false);
  const activeChunks = [...storage.map.keys()].filter((key) =>
    key.startsWith(HISTORY_CHUNK_PREFIX),
  );
  assert.equal(
    activeChunks.length,
    decodeHistoryIndex(storage.map.get(HISTORY_INDEX_KEY)).runs["run-a"].chunks,
  );
});

test("原生 Run 消失后侧栏列表、详情和历史分页仍可只读查看", async () => {
  const storage = memoryStorage();
  const archive = createHistoryArchive(storage);
  const id = seed();
  const board = openBoard("en", archive);
  const pending = [];
  const capture = (snapshot) => {
    pending.push(archive.sync(snapshot.run, snapshot.messages));
  };
  const before = await board.list({ attention: true, capture });
  assert.ok(before.find((row) => row.id === id));
  await Promise.all(pending);

  edit((data) => data.mail[id].push(mail(id, 5, "term_api", "run:" + id, "最终汇报")));
  pending.length = 0;
  await board.list({ attention: true, capture });
  await Promise.all(pending);

  edit((data) => {
    data.runs = data.runs.filter((run) => run.id !== id);
    data.mail[id] = [];
  });

  const rows = await board.list({ attention: true });
  const row = rows.find((entry) => entry.id === id);
  assert.ok(row);
  assert.equal(row.count, 5);
  assert.equal(row.attention.archived, true);
  assert.equal(row.attention.local, true);
  assert.deepEqual(row.attention.items, []);
  assert.deepEqual(alertRow(row).alerts, []);
  assert.equal(alertRow(row).coordinatorUnbound, false);

  const view = await board.view(id);
  assert.equal(view.title, "梳理跨端会话同步");
  assert.equal(view.historyComplete, true);
  assert.equal(view.localHistory, true);
  assert.equal(view.count, 5);
  assert.equal(view.members.every((member) => member.presence === "offline"), true);
  assert.equal(view.members.every((member) => !member.binding), true);
  assert.equal(view.posts.at(-1).body, "最终汇报");

  const older = await board.older(id, 5);
  assert.equal(older.posts.length, 4);
  const tasks = await board.tasks(id, 999);
  assert.equal(tasks.tasks.length, 2);
  const attention = await board.attention(id);
  assert.equal(attention.local, true);
  assert.equal(attention.members.every((member) => member.presence === "offline"), true);

  await assert.rejects(board.recipient(id, "run:" + id, "stale"), /offline/);
  await assert.rejects(board.post(id, "term_api", "尝试发送", "stale"), /offline/);
});

test("Worker 自动保存活跃蜂巢，原生清理后仍可查看和归档", async (t) => {
  const storage = memoryStorage();
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) }, storage });
  t.after(deactivate);
  const id = seed(2);
  const first = await request({ action: "list", locale: "en" });
  assert.ok(first.rows.some((row) => row.id === id));
  assert.equal(
    await eventually(async () => {
      const index = decodeHistoryIndex(storage.map.get(HISTORY_INDEX_KEY));
      return !!index?.runs?.[id];
    }),
    true,
  );

  edit((data) => {
    data.runs = data.runs.filter((run) => run.id !== id);
    data.mail[id] = [];
  });

  const list = await request({ action: "list", locale: "en" });
  const row = list.rows.find((entry) => entry.id === id);
  assert.ok(row);
  assert.deepEqual(row.alerts, []);
  assert.equal(row.coordinatorUnbound, false);

  const view = await request({ action: "view", id, locale: "en" });
  assert.equal(view.localHistory, true);
  assert.equal(view.count, 1);
  assert.equal(view.members.every((member) => member.presence === "offline"), true);
  await assert.rejects(
    request({ action: "post", id, target: "run:" + id, body: "尝试发送", binding: "stale", locale: "en" }),
    /offline/,
  );
  assert.deepEqual(await request({ action: "archive", id, archived: true, locale: "en" }), {
    id,
    archived: true,
  });
  assert.deepEqual(await request({ action: "archive", id, archived: false, locale: "en" }), {
    id,
    archived: false,
  });
  await assert.rejects(
    request({ action: "patrol", id, enabled: true, binding: "stale", locale: "en" }),
    /Invalid request/,
  );
});
