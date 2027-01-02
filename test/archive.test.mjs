import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { seed, edit, mail, clean } from "./sandbox.mjs";
import { openBoard } from "../board.mjs";
import activate, { alertRow, deactivate } from "../worker.mjs";
import { compactMessage, compactRun, createHistoryArchive } from "../archive-store.mjs";

after(clean);

function tempDirectory(t) {
  const dir = mkdtempSync(join(tmpdir(), "agent-swarm-archive-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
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

async function eventually(check, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

const sampleRun = (id, stamp) => ({
  id,
  objective: "[orca-swarm] " + id,
  created_at: stamp,
  updated_at: stamp,
  consumer_generation: 1,
  legacy: 0,
});

test("JSONL 归档追加写、跳过未变化内容并可直接读取", async (t) => {
  const file = join(tempDirectory(t), "history.jsonl");
  const archive = createHistoryArchive({ file });
  const run = sampleRun("run-a", "2026-12-30T00:00:00Z");
  const messages = Array.from({ length: 5 }, (_, i) =>
    mail("run-a", i + 1, "term_lead", "term_api", i === 0 ? "可读正文" : "正文" + i, "api"),
  );
  assert.equal(await archive.sync(run, messages), true);
  const text = readFileSync(file, "utf8");
  const lines = text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines[0].kind, "run");
  assert.equal(lines[0].run.id, "run-a");
  assert.equal(lines.filter((line) => line.kind === "message").length, 5);
  assert.ok(text.includes("可读正文"));

  const sizeBefore = statSync(file).size;
  assert.equal(await archive.sync(run, messages), false);
  assert.equal(statSync(file).size, sizeBefore);

  messages.push(mail("run-a", 6, "term_api", "run:run-a", "新消息"));
  assert.equal(await archive.sync(run, messages), true);
  const afterMessage = readFileSync(file, "utf8").trimEnd().split("\n");
  assert.equal(afterMessage.length, lines.length + 1);
  assert.equal(JSON.parse(afterMessage.at(-1)).message.body, "新消息");

  const updated = { ...run, updated_at: "2026-12-30T02:00:00Z", coordinator_handle: "term_lead" };
  assert.equal(await archive.sync(updated, messages), true);
  const afterRun = readFileSync(file, "utf8").trimEnd().split("\n");
  assert.equal(afterRun.length, afterMessage.length + 1);
  assert.equal(JSON.parse(afterRun.at(-1)).kind, "run");

  const got = await archive.get("run-a");
  assert.equal(got.run.updated_at, "2026-12-30T02:00:00Z");
  assert.equal(got.messages.length, 6);
  assert.equal(await archive.has("run-a"), true);
  assert.equal((await archive.list()).length, 1);

  const reloaded = createHistoryArchive({ file });
  assert.equal((await reloaded.get("run-a")).messages.length, 6);
});

test("JSONL 归档超过上限时压缩文件并淘汰最旧蜂巢", async (t) => {
  const file = join(tempDirectory(t), "history.jsonl");
  const archive = createHistoryArchive({ file, maxBytes: 1600 });
  const olderRun = sampleRun("run-old", "2026-12-30T00:00:00Z");
  const olderMessages = [1, 2].map((seq) =>
    mail("run-old", seq, "term_lead", "term_api", "x".repeat(150) + seq, "api"),
  );
  assert.equal(await archive.sync(olderRun, olderMessages), true);
  assert.equal(await archive.has("run-old"), true);

  const newerRun = sampleRun("run-new", "2026-12-31T00:00:00Z");
  const newerMessages = [1, 2].map((seq) =>
    mail("run-new", seq, "term_lead", "term_api", "y".repeat(150) + seq, "api"),
  );
  assert.equal(await archive.sync(newerRun, newerMessages), true);
  assert.equal(await archive.has("run-new"), true);
  assert.equal(await archive.has("run-old"), false);
  assert.ok(statSync(file).size <= 1600);
  const lines = readFileSync(file, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(
    lines.every((line) => (line.kind === "run" ? line.run.id : line.runId) === "run-new"),
    true,
  );
  const fresh = createHistoryArchive({ file });
  assert.deepEqual(
    (await fresh.list()).map((row) => row.run.id),
    ["run-new"],
  );
});

test("旧版压缩存储的历史快照自动迁移为 JSONL 并清理旧键", async (t) => {
  const file = join(tempDirectory(t), "history.jsonl");
  const storage = memoryStorage();
  const run = sampleRun("run-legacy", "2026-12-30T00:00:00Z");
  const messages = [
    mail("run-legacy", 1, "term_lead", "term_api", "迁移正文", "api"),
    mail("run-legacy", 2, "term_api", "run:run-legacy", "完成", "api"),
  ];
  const snapshot = {
    v: 1,
    run: compactRun(run),
    messages: messages.map(compactMessage),
  };
  const encoded = gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8")).toString("base64");
  const hash = "a".repeat(32);
  const legacyIndex = {
    version: 1,
    runs: {
      [run.id]: {
        run: compactRun(run),
        count: messages.length,
        savedAt: 1,
        signature: hash,
        hash,
        chunks: 1,
        bytes: encoded.length,
      },
    },
  };
  storage.map.set("history:index", {
    v: 1,
    d: gzipSync(Buffer.from(JSON.stringify(legacyIndex), "utf8")).toString("base64"),
  });
  storage.map.set(`history:chunk:${hash}:0`, encoded);
  storage.map.set("archived:" + run.id, true);

  const archive = createHistoryArchive({ file, storage });
  assert.deepEqual(
    (await archive.list()).map((row) => row.run.id),
    [run.id],
  );
  assert.equal(
    [...storage.map.keys()].some((key) => key.startsWith("history:")),
    false,
  );
  assert.equal(storage.map.get("archived:" + run.id), true);
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes('"kind":"run"'));
  assert.ok(text.includes("迁移正文"));
  assert.equal((await archive.get(run.id)).messages.length, 2);
});

test("原生 Run 消失后从 JSONL 读取列表、详情和历史分页", async (t) => {
  const file = join(tempDirectory(t), "history.jsonl");
  const archive = createHistoryArchive({ file });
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

  const reloaded = createHistoryArchive({ file });
  const boardAfterRestart = openBoard("en", reloaded);
  const persisted = await boardAfterRestart.list({ attention: true });
  assert.equal(persisted.find((entry) => entry.id === id)?.count, 5);
});

test("Worker 直接写入插件数据目录 JSONL，原生清理后仍可查看和归档", async (t) => {
  const root = tempDirectory(t);
  const previous = process.env.ORCA_USER_DATA_PATH;
  process.env.ORCA_USER_DATA_PATH = root;
  t.after(() => {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = previous;
  });
  const storage = memoryStorage();
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) }, storage });
  t.after(deactivate);
  const id = seed(2);
  const file = join(root, "plugins-data", "local.agent-swarm", "history.jsonl");
  const first = await request({ action: "list", locale: "en" });
  assert.ok(first.rows.some((row) => row.id === id));
  assert.equal(
    await eventually(async () => {
      const archive = createHistoryArchive({ file });
      return (await archive.list()).some((row) => row.run.id === id);
    }),
    true,
  );
  assert.ok(readFileSync(file, "utf8").includes('"kind":"run"'));
  assert.equal(
    [...storage.map.keys()].some((key) => key.startsWith("history:")),
    false,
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
