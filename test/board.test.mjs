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
  assert.equal(v.posts[0].subject, "orca-swarm:member");
  assert.equal(v.members[1].name, "api");
  assert.equal(v.members[2].state, "waiting");
  assert.equal(v.members[1].session, "session-api");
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

test("第 201 封仍能找回登记，近期缓存增量合并，重置和扩读失败不沿用旧名单", async () => {
  const b = openBoard("zh-CN"),
    id = seed(4);
  const expand = (data) => {
    data.mail[id] = [
      mail(id, 1, "term_original", "term_api", "接口", "api"),
      ...Array.from({ length: 200 }, (_, i) => mail(id, i + 2, "term_api", "run:" + id, "进度")),
    ];
  };
  edit(expand);
  const first = await b.view(id);
  assert.equal(first.posts.length, 40);
  assert.equal(first.count, 201);
  assert.deepEqual(first.edges, [
    { author: "api", target: "coordinator", weight: 200, latest: 201 },
  ]);
  const expansions = () => calls().filter((a) => a.includes("800")).length;
  const n = expansions();
  edit((data) =>
    data.mail[id].push(mail(id, 202, "term_original", "term_review", "复核", "review")),
  );
  assert.equal((await b.view(id)).members.length, 3);
  assert.equal(expansions(), n);
  edit((data) => (data.mail[id] = []));
  assert.equal((await b.view(id)).members.length, 1);
  edit((data) => {
    expand(data);
    data.failAbove = 200;
  });
  const partial = await b.view(id);
  assert.match(partial.errors[0], /不完整/);
  assert.equal(partial.members.length, 1);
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
