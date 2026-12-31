import test from "node:test";
import assert from "node:assert/strict";
import { calls, clean, seed } from "./sandbox.mjs";
import activate, { alertMonitor, alertRow, deactivate, serve } from "../worker.mjs";

const member = { name: "api", address: "term_api", presence: "online", binding: "proof", state: "waiting" };
function sample(id, m = member, items = [], historyComplete = true) {
  return alertRow({ id, title: "private title", attention: { members: [m], items, historyComplete } });
}

test("明确邮件优先，waiting 不推断为审批，失联与未知分开", () => {
  const items = ["approval", "decision", "blocked"].map((kind, seq) =>
    ({ name: "api", seq: seq + 1, kind, reason: "private body" }));
  const row = sample("run-a", member, items);
  assert.deepEqual(row.alerts.map(a => a.kind), ["approval", "decision", "blocked"]);
  assert.equal(row.alerts[0].binding, "proof");
  assert.ok(!JSON.stringify(row).includes("private body"));
  assert.equal(sample("run-a").alerts[0].kind, "waiting");
  assert.equal(sample("run-a", { ...member, state: "blocked" }).alerts[0].kind, "blocked");
  assert.equal(sample("run-a", { ...member, state: "future" }).alerts[0].kind, "unknown");
  assert.deepEqual(sample("run-a", { ...member, presence: "offline", retired: true }).alerts, []);
  for (const presence of ["unknown", "offline"]) {
    const row = sample("run-a", { ...member, presence }, items, false);
    assert.deepEqual(row.alerts.map(a => a.kind), ["unknown", presence]);
    assert.ok(row.alerts.every(a => !a.binding && !a.target));
  }
});

test("首次静默，跨 Run 汇总，新事项合并，重启、查询失败和重复刷新不重报，恢复后可再次触发", async () => {
  let stored = null;
  const notices = [], statuses = [];
  const api = {
    storage: { get: async () => stored, set: async (_, ids) => { stored = ids; } },
    host: { async call(method, params) {
      if (method === "notifications.show") notices.push(params);
      if (method === "statusBar.update") statuses.push(params);
    } },
  };
  const a = sample("run-a"), b = sample("run-b"), c = sample("run-c");
  const partial = sample("run-a", { ...member, presence: "unknown" });
  let monitor = alertMonitor(api);
  await monitor.publish([a], "zh-CN");
  assert.equal(notices.length, 0);
  await monitor.publish([a, b, c], "zh-CN");
  assert.equal(statuses.at(-1).text, "Swarm 3");
  assert.match(notices[0].body, /新增 2/);
  assert.doesNotMatch(JSON.stringify([stored, notices]), /private|proof|api|run-/);
  monitor.stop();
  monitor = alertMonitor(api);
  await monitor.publish(null, "en");
  assert.equal(statuses.at(-1).text, "Swarm ?");
  await monitor.publish([partial, b, c], "en");
  assert.equal(statuses.at(-1).text, "Swarm 2 + ?");
  await monitor.publish([a, b, c], "en");
  assert.equal(notices.length, 1);
  await monitor.publish([partial, c], "en");
  await monitor.publish([a, b, c], "en");
  assert.equal(notices.length, 2);
  await monitor.publish([], "en");
  assert.deepEqual(stored, []);
  assert.equal(statuses.at(-1).text, "Swarm 0");
  api.storage.set = async () => { throw Error("quota"); };
  await monitor.publish([a], "en");
  assert.equal(notices.length, 2);
});

test("分屏布局仅限当前 Run，限制输入，不开放全局、技能及文件操作", async t => {
  t.after(clean);
  const id = seed(), second = seed(2);
  const values = new Map();
  let request;
  activate({
    panels: { handle: (_, handler) => { request = handler; } },
    storage: {
      keys: async () => [...values.keys()],
      get: async k => values.get(k),
      set: async (k, v) => values.set(k, v),
    },
  });
  t.after(deactivate);
  const { rows } = await request({ action: "list" });
  assert.equal(rows.length, 2);
  assert.ok(calls().every(args => ["run-list", "inbox", "list"].includes(args[1])));
  const map = await serve(id, request);
  t.after(() => map.server.close());
  const { origin, hash } = new URL(map.url);
  const call = (action, layout) => fetch(origin + "/board", {
    method: "POST", headers: { origin, authorization: "Bearer " + hash.slice(1) },
    body: JSON.stringify({ id: second, action, layout }),
  });
  const layout = [["api", 0.5, 0.1]];
  assert.equal((await call("layoutSet", layout)).status, 200);
  assert.deepEqual(await (await call("layoutGet")).json(), { layout });
  assert.deepEqual(await request({ action: "layoutGet", id: second }), { layout: [] });
  for (const invalid of [null, [["api", null, 1]], [["api", 0, 1.5]], Array(257).fill(layout[0])])
    assert.equal((await call("layoutSet", invalid)).status, 400);
  for (const action of ["list", "associate", "skillRemove", "gifSave", "archive", "patrol"])
    assert.equal((await call(action)).status, 400);
});
