import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { seed, edit, mail, clean, calls } from "./sandbox.mjs";
import { openBoard, language } from "../board.mjs";
import activate, { deactivate, serve } from "../worker.mjs";

after(clean);
test("列表创建时间仅取原值，更新取 Run 与可读邮件的最晚有效时间，未知排最后", async (t) => {
  t.after(() =>
    edit((data) => {
      data.runs = [];
      data.mail = {};
    }),
  );
  const b = openBoard("zh");
  const start = "2026-12-31 23:59:59";
  const next = "2027-01-01T08:00:00+08:00";
  const before = Date.UTC(2026, 11, 31, 23, 59, 59);
  const after = before + 1000;
  edit((data) => {
    function add(n, created_at, updated_at, dates = []) {
      const id = "run-" + n;
      data.runs.push({ id, objective: "[orca-swarm] 同名", created_at, updated_at });
      data.mail[id] = dates.map((date, i) => ({
        ...mail(id, i + 1, "term_api", "run:" + id, "消息"),
        created_at: date,
      }));
    }
    add(1, start, undefined);
    add(2, start, next);
    add(3, start, next, [start]);
    add(4, start, start, [next, "2027-01-01 00:00:01", "bad"]);
    add(5, "2026-02-29 12:00:00", 0, [null, "", "invalid"]);
    add(6, null, next);
    add(7, next, start, [start]);
    add(8, "1970-01-01 00:00:00", null);
    add(9, null, undefined, ["1969-12-31 23:59:59"]);
  });
  assert.deepEqual(
    (await b.list()).map((r) => [r.id, r.created, r.last]),
    [
      ["run-4", before, after + 1000],
      ["run-2", before, after],
      ["run-3", before, after],
      ["run-6", null, after],
      ["run-7", after, after],
      ["run-1", before, before],
      ["run-8", 0, 0],
      ["run-9", null, -1000],
      ["run-5", null, null],
    ],
  );
  const view = await b.view("run-4");
  assert.equal(view.created, before);
  for (const rows of [view.posts, view.replay])
    assert.deepEqual(
      rows.map((m) => m.created),
      [after, after + 1000, null],
    );
});

test("最晚邮件移出最近 200 封后保留，重读 Run 更新时间且清空历史后不残留", async (t) => {
  t.after(() =>
    edit((data) => {
      data.runs = [];
      data.mail = {};
    }),
  );
  const b = openBoard("en");
  const id = seed();
  edit((data) => {
    data.mail[id] = Array.from({ length: 201 }, (_, i) =>
      mail(id, i + 1, "term_api", "run:" + id, "进度"),
    );
    data.mail[id][0].created_at = "2027-01-01 00:00:00";
  });
  const last = async () => (await b.list())[0].last;
  assert.equal(await last(), Date.UTC(2027, 0, 1));
  edit((data) => data.mail[id].push(mail(id, 202, "term_api", "run:" + id, "进度")));
  assert.equal(await last(), Date.UTC(2027, 0, 1));
  edit((data) => {
    data.runs[0].updated_at = "2027-01-02T00:00:00.123Z";
  });
  assert.equal(await last(), Date.UTC(2027, 0, 2) + 123);
  edit((data) => {
    data.mail[id] = [];
    delete data.runs[0].updated_at;
  });
  assert.equal(await last(), Date.parse("2026-12-30T11:58:00Z"));
});

test("只列出原生蜂巢，按实际收发地址聚合，跨 Run 同名成员隔离", async () => {
  const b = openBoard("zh-CN");
  assert.deepEqual(await b.list(), []);
  const id = seed(),
    second = seed(2);
  edit((data) => {
    data.pageSize = 1;
    data.runs.unshift(
      { ...data.runs[0], id: "run_unrelated", objective: "原有任务" },
      { ...data.runs[0], id: "run_legacy", legacy: 1 },
    );
  });
  const rows = await b.list();
  assert.deepEqual(
    rows.map((r) => [r.id, r.size, r.count]),
    [
      [second, 2, 1],
      [id, 3, 4],
    ],
  );
  assert.ok(calls().some((args) => args.includes("opaque:1")));
  await assert.rejects(b.view("run_unrelated"), /蜂巢/);
  await assert.rejects(b.view("run_legacy"), /蜂巢/);
  await assert.rejects(b.view(undefined), /Run ID/);
  const v = await b.view(id);
  assert.equal(v.title, "梳理跨端会话同步");
  assert.deepEqual(v.directives, []);
  assert.equal(v.posts[0].subject, "orca-swarm:member");
  assert.equal(v.members[1].name, "api");
  assert.equal(v.members[2].state, "waiting");
  assert.equal(v.members[1].session, "session-api");
  assert.equal(v.created, Date.parse("2026-12-30T11:58:00Z"));
  assert.equal(v.historyComplete, true);
  assert.equal(v.size, 3);
  assert.deepEqual(v.progress, { total: 2, done: 0, blocked: 0, pending: 2 });
  assert.deepEqual(rows[1].progress, v.progress);
  assert.deepEqual(
    v.members.map((m) => [m.agent, m.sent, m.received, m.report]),
    [
      ["codex", 2, 1, null],
      ["codex", 1, 1, "pending"],
      ["codex", 1, 2, "pending"],
    ],
  );
  assert.deepEqual(
    v.posts.map((p) => p.deliveries[0].state),
    ["queued", "queued", "read", "queued"],
  );
  assert.deepEqual(
    v.edges.map((e) => [e.author, e.target]),
    [
      ["coordinator", "api"],
      ["coordinator", "review"],
      ["api", "review"],
      ["review", "coordinator"],
    ],
  );
  assert.ok(!calls().some((args) => args.includes("check")));
  assert.ok(
    calls()
      .filter((args) => args[1] === "inbox")
      .every((args) => args.includes("--run") && args.includes("--full")),
  );
  for (const target of ["api", "term_api", "run:" + id, "@all", undefined]) {
    await assert.rejects(b.post(second, target, "@api 开始"), /收件人/);
  }
  assert.ok(!calls().some((args) => args[1] === "send"));
  const result = await b.post(second, "term_other", "@review @all 请检查");
  assert.ok(result.messageId);
  const sent = calls().filter((args) => args[1] === "send");
  assert.equal(sent.length, 1);
  for (const [key, value] of Object.entries({
    "--run": second,
    "--to": "term_other",
    "--from": "plugin:local.agent-swarm",
    "--type": "handoff",
    "--body": "@review @all 请检查",
  }))
    assert.equal(sent[0][sent[0].indexOf(key) + 1], value);
  const last = (await b.view(second)).posts.at(-1);
  assert.equal(last.author, "you");
  assert.equal(last.subject, "Agent Swarm · 用户发言");
  assert.equal(last.deliveries[0].target, "api");
  assert.equal((await b.view(id)).count, 4);
});

test("归档按真实 Run 保存，重启与并发恢复不改原生数据，分屏禁止写入", async (t) => {
  const first = seed(11),
    second = seed(12);
  edit((data) => {
    data.mail[first] = [];
  });
  t.after(() => {
    deactivate();
    edit((data) => {
      data.runs = data.runs.filter((r) => r.id !== first && r.id !== second);
      delete data.mail[first];
      delete data.mail[second];
    });
  });
  const store = join(process.env.SWARM_FIXTURE_DIR, "storage.json");
  const read = () => JSON.parse(readFileSync(store, "utf8"));
  const write = (data) => writeFileSync(store, JSON.stringify(data));
  write({ unrelated: true });
  const start = () => {
    let request;
    activate({
      panels: { handle: (_, fn) => (request = fn) },
      storage: {
        keys: async () => Object.keys(read()),
        set: async (k, v) => write({ ...read(), [k]: v }),
        delete: async (k) => {
          const data = read();
          delete data[k];
          write(data);
        },
      },
    });
    return request;
  };
  let request = start();
  const flags = async () =>
    Object.fromEntries((await request({ action: "list" })).map((r) => [r.id, r.archived]));
  const archive = (id, archived) => request({ action: "archive", id, archived });
  const before = calls().length;
  const initial = await flags();
  assert.equal(initial[first], false);
  assert.equal(initial[second], false);
  assert.deepEqual(await archive(first, true), { id: first, archived: true });
  assert.deepEqual(await flags(), { ...initial, [first]: true });
  assert.equal((await request({ action: "view", id: first })).count, 0);
  await Promise.all([archive(second, true), archive(first, false), archive(first, true)]);
  assert.deepEqual(read(), {
    unrelated: true,
    ["archived:" + first]: true,
    ["archived:" + second]: true,
  });
  deactivate();
  request = start();
  assert.deepEqual(await flags(), { ...initial, [first]: true, [second]: true });
  const map = await serve(first, request);
  t.after(() => map.server.close());
  const { origin, hash } = new URL(map.url);
  for (const archived of [false, true]) {
    const response = await fetch(origin + "/board", {
      method: "POST",
      headers: { origin, authorization: "Bearer " + hash.slice(1) },
      body: JSON.stringify({ action: "archive", id: second, archived }),
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /unavailable/);
  }
  assert.deepEqual(await archive(first, false), { id: first, archived: false });
  assert.deepEqual(await flags(), { ...initial, [second]: true });
  await archive(second, false);
  assert.deepEqual(read(), { unrelated: true });
  assert.ok(
    calls()
      .slice(before)
      .every(
        ([group, cmd]) =>
          (group === "orchestration" && ["run-show", "run-list", "inbox"].includes(cmd)) ||
          (["terminal", "agent"].includes(group) && cmd === "list"),
      ),
  );
});

test("归档拒绝伪造地址与非蜂巢，存储失败不确认成功且能重试", async (t) => {
  const valid = seed(13);
  let request;
  const storage = {
    keys: async () => [],
    set: async () => {
      throw Error("private host diagnostic");
    },
    delete: async () => {},
  };
  activate({ panels: { handle: (_, fn) => (request = fn) }, storage });
  t.after(deactivate);
  const archive = (id, archived = true, locale = "en") =>
    request({ action: "archive", id, archived, locale });
  const before = calls().length;
  for (const id of ["run_../other", "run-a/b", "run_a\\b", "run_".padEnd(256, "x"), [valid], null])
    await assert.rejects(archive(id), /Run ID/);
  await assert.rejects(archive(valid, "false"), /Invalid request/);
  assert.equal(calls().length, before);
  for (const id of ["run_unrelated", "run_legacy", "run_missing"])
    await assert.rejects(archive(id), /not found/);
  await assert.rejects(archive(valid, true, "zh"), /插件存储/);
  storage.set = async () => {};
  await assert.rejects(archive(valid), /storage permissions/);
  storage.keys = async () => ["archived:" + valid];
  await assert.rejects(archive(valid, false), /storage permissions/);
  assert.deepEqual(await archive(valid), { id: valid, archived: true });
  storage.keys = async () => {
    throw Error("private host diagnostic");
  };
  await assert.rejects(request({ action: "list", locale: "zh" }), /插件存储/);
});

test("仅主控能登记，别名和地址双向首绑，错误邮件不产生额外投递", async () => {
  const b = openBoard("zh-CN"),
    id = seed(3);
  edit((data) => {
    const lead = "term_original";
    data.mail[id].push(
      mail(id, 6, "term_other", "term_bad", "伪造", "fake"),
      mail(id, 7, lead, "term_bad", "抢占", "api"),
      mail(id, 8, lead, "term_other", "改名", "review"),
      mail(id, 9, lead, "term_bad", "保留名", "you"),
      { ...mail(id, 10, lead, "term_bad", "JSON", "fake"), payload: "{" },
      {
        ...mail(id, 11, lead, "term_bad", "额外字段", "fake"),
        payload: '{"name":"fake","to":"term_bad"}',
      },
      { ...mail(id, 12, lead, "term_bad", "错类型", "fake"), type: "status" },
      mail(id, 13, "run:" + id, "term_review", "复核", "review"),
    );
  });
  const v = await b.view(id);
  assert.deepEqual(
    v.members.map((m) => [m.name, m.address]),
    [
      ["coordinator", "run:" + id],
      ["api", "term_other"],
      ["review", "term_review"],
    ],
  );
  await assert.rejects(b.post(id, "term_bad", "正文"), /收件人/);
  edit((data) => data.mail[id].push(mail("run_else", 14, "term_other", "term_review", "外部")));
  await assert.rejects(b.view(id), /其他 Run/);
});

test("按登记地址和方向认定最新回报，重派后仅等待该成员的新报告", async () => {
  const b = openBoard("zh-CN"),
    id = seed(10);
  const lead = "term_original",
    run = "run:" + id,
    api = "term_other",
    review = "term_offline";
  const report = (seq, from, to, subject = "[done] api") => ({
    ...mail(id, seq, from, to, "正文 [blocked]"),
    subject,
  });
  edit((data) => {
    data.mail[id].push(
      report(6, review, run, "[done] review"),
      mail(id, 7, run, review, "复核", "review"),
      report(8, api, review),
      report(9, "plugin:local.agent-swarm", run),
      report(10, "api", lead),
      { ...mail(id, 11, api, run, "[done] api"), read: 1 },
    );
  });
  const pending = await b.view(id);
  assert.equal(pending.members[1].state, "blocked");
  assert.equal(pending.members[2].agent, null);
  assert.equal(pending.members[2].sent, 1);
  assert.deepEqual(pending.progress, { total: 2, done: 0, blocked: 0, pending: 2 });
  edit((data) =>
    data.mail[id].push(
      report(12, api, run),
      report(13, api, lead, "api [blocked]"),
      report(14, review, run, "[done] review"),
      report(15, api, run, "[blocked] or [done]"),
      { ...mail(id, 16, lead, api, "仅同步"), type: "status" },
      mail(id, 17, "plugin:local.agent-swarm", review, "用户留言"),
      mail(id, 18, lead, api, "冲突登记", "other"),
    ),
  );
  const mixed = await b.view(id);
  assert.deepEqual(mixed.progress, { total: 2, done: 1, blocked: 1, pending: 0 });
  assert.deepEqual(
    mixed.members.map((m) => [m.report, m.reportSeq, m.assignedSeq]),
    [
      [null, null, null],
      ["blocked", 13, 5],
      ["done", 14, 7],
    ],
  );
  edit((data) =>
    data.mail[id].push({ ...mail(id, 19, run, review, "再次检查"), type: "dispatch" }),
  );
  const again = await b.view(id);
  assert.deepEqual(again.progress, { total: 2, done: 0, blocked: 1, pending: 1 });
  assert.equal(again.members[2].reportSeq, null);
  assert.equal(again.members[2].assignedSeq, 19);
  assert.equal(again.members[2].brief, "再次检查");
});

test("第 201 封仍能找回登记，近期缓存增量合并，重置和扩读失败不沿用旧名单", async () => {
  const b = openBoard("zh-CN"),
    id = seed(4);
  const expand = (data) => {
    data.mail[id] = [
      mail(id, 1, "term_original", "term_api", "接口", "api"),
      ...Array.from({ length: 200 }, (_, i) => mail(id, i + 2, "term_api", "run:" + id, "进度")),
    ];
    data.mail[id][1].subject = "[done] api";
  };
  edit(expand);
  const first = await b.view(id);
  assert.equal(first.posts.length, 40);
  assert.equal(first.count, 201);
  assert.equal(first.progress.done, 1);
  assert.equal(first.members[1].sent, 200);
  assert.deepEqual(
    first.replay,
    Array.from({ length: 200 }, (_, i) => ({
      seq: i + 2,
      author: "api",
      target: "coordinator",
      created: Date.UTC(2026, 11, 30, 12, 0, i + 2),
    })),
  );
  assert.deepEqual(first.edges, [
    { author: "api", target: "coordinator", weight: 200, latest: 201 },
  ]);
  const expansions = () => calls().filter((a) => a.includes("800")).length;
  const n = expansions();
  edit((data) =>
    data.mail[id].push(mail(id, 202, "term_original", "term_review", "复核", "review")),
  );
  const next = await b.view(id);
  assert.equal(next.members.length, 3);
  assert.equal(next.replay[0].seq, 3);
  assert.equal(next.members[1].reportSeq, 2);
  assert.equal(next.members[0].sent, 2);
  assert.deepEqual(next.progress, { total: 2, done: 1, blocked: 0, pending: 1 });
  edit((data) => data.mail[id].push(mail(id, 203, "term_original", "term_api", "补充")));
  const reassigned = await b.view(id);
  assert.equal(reassigned.members[1].report, "pending");
  assert.equal(reassigned.members[1].received, 2);
  assert.equal((await b.view(id)).members[1].received, 2);
  assert.equal(expansions(), n);
  edit((data) => (data.mail[id] = []));
  assert.equal((await b.view(id)).members.length, 1);
  edit((data) => {
    expand(data);
    data.failAbove = 200;
  });
  const partial = await b.view(id);
  assert.deepEqual(partial.directives, []);
  assert.match(partial.errors[0], /不完整/);
  assert.equal(partial.members.length, 1);
  assert.equal(partial.historyComplete, false);
  assert.equal(partial.progress, null);
  assert.equal(partial.members[0].sent, null);
  assert.equal(partial.members[0].received, null);
  assert.match((await openBoard("fr-FR").view(id)).errors[0], /Mail history is incomplete/);
  await assert.rejects(b.post(id, "term_api", "正文"), /收件人/);
  edit((data) => {
    delete data.failAbove;
  });
});

test("达到读取上限时拒绝按片段登记，避免每次刷新反复扩读", async () => {
  const id = seed(6);
  const b = openBoard("zh-CN");
  edit((data) => {
    data.mail[id] = Array.from({ length: 12799 }, (_, i) =>
      mail(id, i + 1, "term_api", "run:" + id, "进度"),
    );
    data.mail[id].push(mail(id, 12800, "term_original", "term_api", "不可确认", "api"));
  });
  try {
    const first = await b.view(id);
    assert.equal(first.count, 12800);
    assert.equal(first.progress, null);
    assert.match(first.errors[0], /不完整/);
    const before = calls().length;
    await assert.rejects(b.post(id, "term_api", "核对"), /收件人/);
    const reads = calls()
      .slice(before)
      .filter((a) => a[1] === "inbox");
    assert.deepEqual(
      reads.map((a) => a[a.indexOf("--limit") + 1]),
      ["200"],
    );
  } finally {
    edit((data) => (data.mail[id] = []));
  }
  assert.equal((await b.view(id)).errors.length, 0);
});

test("Worker 定位和分屏锁定 Run，拒绝无令牌、未登记地址和公开帖", async (t) => {
  const id = seed(5);
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) } });
  t.after(deactivate);
  await assert.rejects(
    request({ action: "focus", id, target: "term_api", locale: "zh" }),
    /收件人/,
  );
  assert.equal(await request({ action: "focus", id, target: "term_other" }), true);
  assert.ok(calls().at(-1).includes("term_other"));
  const map = await serve(id, request);
  t.after(() => map.server.close());
  const { origin, hash } = new URL(map.url);
  const call = (action, target, token = hash.slice(1)) =>
    fetch(origin + "/board", {
      method: "POST",
      headers: { origin, authorization: "Bearer " + token },
      body: JSON.stringify({ action, id: "run-1", target, body: "@api 用户意见" }),
    });
  assert.equal((await call("view", null, "bad")).status, 403);
  assert.equal((await call("list")).status, 400);
  assert.equal((await call("skillSource")).status, 400);
  assert.equal((await (await call("view")).json()).id, id);
  assert.equal((await call("post")).status, 400);
  assert.equal((await call("post", "term_api")).status, 400);
  const receipt = await (await call("post", "run:" + id)).json();
  assert.equal(receipt.deliveries[0].state, "queued");
  assert.ok(
    calls()
      .at(-1)
      .includes("run:" + id),
  );
  edit((data) => (data.refuse = true));
  t.after(() => edit((data) => (data.refuse = false)));
  await assert.rejects(
    request({ action: "post", id, target: "term_other", body: "消息" }),
    /terminal_not_found/,
  );
});

test("中文变体使用简中，其余语言回退英文，错误和原文按请求隔离", async (t) => {
  for (const tag of ["zh", "zh-TW", "ZH_hant_HK", "zh-Hans-CN"])
    assert.equal(language(tag), "zh-CN");
  for (const tag of ["en", "de", "zhx", "ja-JP", null, undefined])
    assert.equal(language(tag), "en");
  const id = seed(7);
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) } });
  t.after(deactivate);
  const payload = { action: "post", id, target: "term_missing", body: "unchanged 原样" };
  await Promise.all([
    assert.rejects(request({ ...payload, locale: "zh-HK" }), /收件人/),
    assert.rejects(request({ ...payload, locale: "fr" }), /recipient/),
    assert.rejects(request({ ...payload, body: "" }), /1 to 4,000/),
    assert.rejects(request({ ...payload, locale: "zh", body: "" }), /4000 个字符/),
    assert.rejects(request({ action: "unknown", locale: "zh" }), /不可用/),
    assert.rejects(request({ action: "unknown" }), /unavailable/),
  ]);
  const body = "协作 · Check this ⟨用户发言⟩ @coordinator";
  for (const locale of ["en", "zh-TW"])
    await request({ action: "post", id, target: "term_other", body, locale });
  const zh = await request({ action: "view", id, locale: "zh" });
  const en = await request({ action: "view", id, locale: "ko" });
  assert.deepEqual(en.posts, zh.posts);
  assert.deepEqual(en.members, zh.members);
  assert.equal(en.title, "第二组");
  assert.equal(en.members[1].brief, "独立检查");
  assert.deepEqual(
    en.posts.slice(-2).map((p) => [p.subject, p.body, p.deliveries[0].state]),
    [
      ["Agent Swarm · User message", body, "queued"],
      ["Agent Swarm · 用户发言", body, "queued"],
    ],
  );
  edit((data) => (data.refuse = true));
  t.after(() => edit((data) => (data.refuse = false)));
  for (const [locale, expected] of [
    ["zh", "Orca 找不到该终端"],
    ["fr", "Orca could not find this terminal"],
  ]) {
    await assert.rejects(
      request({ action: "post", id, target: "term_other", body, locale }),
      (e) => e.message.startsWith(expected) && e.message.includes("terminal_not_found"),
    );
  }
});

test("已打开的右分屏同步侧栏语言，忽略 HTTP 传入的语言，错误头与正文一致", async (t) => {
  const id = seed(8);
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) } });
  t.after(deactivate);
  await request({ action: "split", id, locale: "zh-Hant", theme: { mode: "dark" } });
  const args = calls().at(-1);
  const { origin, hash } = new URL(args[args.indexOf("--url") + 1]);
  const http = (payload) =>
    fetch(origin + "/board", {
      method: "POST",
      headers: { origin, authorization: "Bearer " + hash.slice(1) },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
  for (const [tag, locale] of [
    [null, "zh-CN"],
    ["de", "en"],
    ["zh", "zh-CN"],
  ]) {
    if (tag) await request({ action: "locale", locale: tag });
    const inverse = locale === "en" ? "zh" : "en";
    const result = await http({ action: "view", locale: inverse });
    assert.equal(result.headers.get("content-language"), locale);
    const view = await result.json();
    assert.equal(view.locale, locale);
    assert.equal(view.theme.mode, "dark");
    assert.equal(view.title, "第二组");
    const invalid = await http({ action: "post", body: "hello", locale: inverse });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers.get("content-language"), locale);
    assert.match(await invalid.text(), locale === "en" ? /recipient/ : /收件人/);
    assert.match(await (await http("{")).text(), locale === "en" ? /Invalid request/ : /请求无效/);
    assert.match(
      await (await http({ action: "locale", locale: inverse })).text(),
      locale === "en" ? /unavailable/ : /不可用/,
    );
  }
});

test("并存安装按实际运行目录确定署名，旧键和其他来源只显示原始地址", async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "Swarm user's test-")));
  const saved = process.env.ORCA_USER_DATA_PATH;
  process.env.ORCA_USER_DATA_PATH = home;
  t.after(() => {
    if (saved === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = saved;
    rmSync(home, { recursive: true, force: true });
  });
  const manifest = JSON.parse(
    readFileSync(new URL("../orca-plugin.json", import.meta.url), "utf8"),
  );
  const id = seed(9);
  const hash = "b".repeat(64);
  const load = async (key) => {
    // Two publishers may ship identical bytes. Neither hash nor version is an identity.
    const root = join(home, "plugins", key, hash);
    const file = join(root, "skills", "agent-swarm", "SKILL.md");
    mkdirSync(join(root, "skills", "agent-swarm"), { recursive: true });
    for (const name of [
      "board.mjs",
      "worker.mjs",
      "orca-plugin.json",
      "skills/agent-swarm/SKILL.md",
    ])
      copyFileSync(new URL("../" + name, import.meta.url), join(root, name));
    const worker = await import(pathToFileURL(join(root, "worker.mjs")).href);
    let request;
    worker.default({ panels: { handle: (_, fn) => (request = fn) } });
    t.after(worker.deactivate);
    return { root, file, request };
  };
  const localKey = "local." + manifest.id;
  const remoteKey = "cnzgray." + manifest.id;
  const local = await load(localKey);
  const remote = await load(remoteKey);
  edit((data) =>
    data.mail[id].push(mail(id, 6, "plugin:local.orca-swarm", "run:" + id, "早期版本")),
  );
  for (const [instance, pluginKey] of [
    [local, localKey],
    [remote, remoteKey],
  ]) {
    const forged = { root: "/not-this-plugin", pluginKey: "fake." + manifest.id };
    const source = await instance.request({ action: "skillSource", ...forged });
    assert.deepEqual(source, { root: instance.root, pluginKey, version: manifest.version });
    await instance.request({
      action: "post",
      id,
      target: "run:" + id,
      body: "来自 " + pluginKey,
      ...forged,
    });
    const args = calls().at(-1);
    assert.equal(args[args.indexOf("--from") + 1], "plugin:" + pluginKey);
  }
  for (const [instance, names] of [
    [local, ["you", "plugin:" + remoteKey]],
    [remote, ["plugin:" + localKey, "you"]],
  ]) {
    const view = await instance.request({ action: "view", id });
    const senders = ["plugin:local.orca-swarm", ...names];
    assert.deepEqual(
      view.posts.slice(-3).map((m) => m.author),
      senders,
    );
    assert.deepEqual(
      view.edges.filter((e) => e.target === "coordinator").map((e) => e.author),
      senders,
    );
    assert.ok(!JSON.stringify(view).includes(home));
    await assert.rejects(
      instance.request({ action: "post", id, target: "plugin:" + localKey, body: "test" }),
      /recipient/,
    );
  }
  rmSync(remote.file);
  await assert.rejects(remote.request({ action: "skillSource" }), /skill/);
  symlinkSync(local.file, remote.file);
  await assert.rejects(remote.request({ action: "skillSource" }), /skill/);
  writeFileSync(local.file, "---\nname: another\ndescription: unrelated\n---\nText");
  await assert.rejects(local.request({ action: "skillSource", locale: "zh" }), /技能/);
  const mismatch = await load("example-owner.unrelated");
  await assert.rejects(mismatch.request({ action: "skillSource" }), /installation/);
  await assert.rejects(
    mismatch.request({ action: "post", id, target: "run:" + id, body: "test" }),
    /installation/,
  );
});

const directiveId = "d-001";
const declaration = (summary, id = directiveId) =>
  "agent-swarm:directive " + JSON.stringify({ id, summary }) + "\n";

test("主控转述单独展示，不增加邮件、收发、派工、回放或唤醒", async () => {
  const b = openBoard("zh"),
    id = seed(21);
  const summary = "复核移动端 <b>布局</b>";
  const before = calls().length;
  edit((data) => {
    data.mail[id].push(
      mail(id, 6, "term_original", "term_review", "复核", "review"),
      mail(id, 7, "term_original", "term_other", "接口分工"),
      mail(id, 8, "term_original", "term_review", "复核分工"),
      mail(id, 9, "plugin:local.agent-swarm", "run:" + id, "来自面板"),
    );
  });
  const raw = await b.view(id);
  edit((data) => {
    data.mail[id][2].body = declaration(summary) + "接口分工";
    data.mail[id][3].body = declaration("重试不应覆盖第一次") + "复核分工";
  });
  const { directives, ...rest } = await b.view(id);
  assert.deepEqual({ ...rest, directives: [] }, raw);
  assert.deepEqual(directives, [
    {
      id: directiveId,
      seq: 7,
      author: "you",
      target: "coordinator",
      created: raw.posts[2].created,
      summary,
    },
  ]);
  assert.deepEqual((await openBoard("en").view(id)).directives, directives);
  assert.ok(
    calls()
      .slice(before)
      .every(
        ([group, cmd]) =>
          (group === "orchestration" && ["run-show", "inbox"].includes(cmd)) ||
          (["terminal", "agent"].includes(group) && cmd === "list"),
      ),
  );
});

test("首封转述移出 200 封后不重放，缓存重建、历史不完整和同名跨组隔离", async () => {
  const b = openBoard("zh"),
    id = seed(22),
    other = seed(23);
  const assignment = (run, seq) => ({
    ...mail(run, seq, "term_original", "term_other", "分工"),
    body: declaration("仅属于 " + run) + "分工",
  });
  edit((data) => {
    data.mail[id].push(
      assignment(id, 6),
      ...Array.from({ length: 199 }, (_, i) => mail(id, i + 7, "term_other", "run:" + id, "进度")),
    );
    data.mail[other].push(assignment(other, 6));
  });
  const initial = await b.view(id);
  assert.deepEqual(
    initial.directives.map((d) => d.seq),
    [6],
  );
  assert.equal(initial.posts.length, 40);
  assert.equal(initial.replay.length, 200);
  edit((data) => data.mail[id].push(assignment(id, 206)));
  assert.deepEqual((await b.view(id)).directives, []);
  assert.deepEqual((await openBoard("zh").view(id)).directives, []);
  assert.deepEqual(
    (await b.view(other)).directives.map((d) => d.summary),
    ["仅属于 " + other],
  );
  edit((data) => {
    data.failAbove = 200;
  });
  try {
    const partial = await openBoard("zh").view(id);
    assert.equal(partial.historyComplete, false);
    assert.deepEqual(partial.directives, []);
  } finally {
    edit((data) => {
      delete data.failAbove;
    });
  }
});

test("有效登记与独立指令同文不同 ID，保留真实分工、登记和顺序", async () => {
  const id = seed(25),
    b = openBoard("zh");
  const summary = "🚀".repeat(160);
  edit((data) => {
    data.mail[id] = [
      mail(
        id,
        1,
        "run:" + id,
        "term_api",
        declaration(summary).replace("\n", "\r\n") + "第一行\n第二行",
        "api",
      ),
      mail(id, 2, "term_original", "term_review", declaration(summary, "d-002") + "复核", "review"),
      mail(
        id,
        3,
        "term_original",
        "term_extra",
        declaration('查 "a:b"', "_".repeat(64)) + "排查",
        "extra",
      ),
    ];
  });
  const d = await b.view(id);
  assert.deepEqual(
    d.directives.map((e) => [e.seq, e.id, e.summary]),
    [
      [1, directiveId, summary],
      [2, "d-002", summary],
      [3, "_".repeat(64), '查 "a:b"'],
    ],
  );
  assert.deepEqual(
    d.members.slice(1).map((m) => m.brief),
    ["第一行\n第二行", "复核", "排查"],
  );
  assert.deepEqual(
    d.posts.map((p) => p.body),
    d.members.slice(1).map((m) => m.brief),
  );
  assert.equal(d.count, 3);
  assert.equal(d.members[0].sent, 3);
  assert.equal(d.members[0].received, 0);
});

test("转述拒绝伪造来源、非法登记、非首行及畸形指令，不占用 ID", async () => {
  const b = openBoard("en"),
    id = seed(24);
  const valid = declaration("可分享摘要") + "普通邮件";
  const invalid = [
    { from_handle: "term_other", to_handle: "term_original" },
    { from_handle: "term_unknown" },
    { from_handle: "plugin:local.agent-swarm" },
    { from_handle: "coordinator" },
    { from_handle: "run:run-else" },
    { to_handle: "term_unbound" },
    { to_handle: "run:" + id },
    { to_handle: "api" },
    { type: "dispatch" },
    { type: "status" },
    { subject: "orca-swarm:member", payload: '{"name":"bad"}' },
    { subject: "orca-swarm:member", to_handle: "term_duplicate", payload: '{"name":"api"}' },
    { subject: "orca-swarm:member", to_handle: "term_new", payload: '{"name":"new","extra":1}' },
    { payload: valid, body: "没有指令" },
    { body: "前言\n" + valid },
    { body: valid.trimEnd().split("\n")[0] },
    { body: declaration("摘要") + "  " },
    { body: "agent-swarm:directive {\n普通邮件" },
    { body: 'agent-swarm:directive {"id":"a","id":"b","summary":"x"}\n实际' },
    { body: 'agent-swarm:directive {"id":"a","extra":1,"summary":"x"}\n实际' },
    ...["", null, 1, {}, ["a"], "\t", "a\nb", "a\u007fb", "a\u2028b", "🚀".repeat(161)].map(
      (s) => ({ body: declaration(s) + "实际" }),
    ),
    ...["", 1, "bad/id", "汉", "a".repeat(65)].map((key) => ({
      body: declaration("摘要", key) + "实际",
    })),
  ];
  edit((data) => {
    const make = (i, patch) => ({ ...mail(id, i, "term_original", "term_other", valid), ...patch });
    data.mail[id].unshift(make(1, {}));
    data.mail[id].push(...invalid.map((patch, i) => make(i + 6, patch)));
  });
  const raw = await b.view(id);
  assert.deepEqual(raw.directives, []);
  assert.equal(raw.posts.length, invalid.length + 2);
  assert.equal(raw.posts[0].body, valid);
  assert.equal(raw.members.length, 2);
  edit((data) => data.mail[id].push(mail(id, 99, "term_original", "term_other", valid)));
  assert.deepEqual(
    (await b.view(id)).directives.map((d) => d.seq),
    [99],
  );
  edit((data) => {
    data.runs.find((r) => r.id === id).coordinator_handle = "term_rebound";
  });
  assert.deepEqual((await b.view(id)).directives, []);
});
