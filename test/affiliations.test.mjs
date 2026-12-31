import { after, test } from "node:test";
import assert from "node:assert/strict";
import { seed, mail, edit, clean, calls } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";

after(clean);

function setup(t) {
  const store = new Map();
  const host = {
    async call(method) {
      if (method === "project.list") return { projects: [
        { id: "a", name: "Mobile", path: "/code/mobile" },
        { id: "b", name: "Server", path: "/code/server" },
        { id: "unused", name: "Empty", path: "/code/empty" },
      ] };
      if (method === "workspace.list") return { workspaces: [
        { projectId: "a", project: "Mobile", id: "identity:feature", path: "/work/feature" },
      ] };
      if (method === "workspace.readContext") return { workspaceId: "identity:feature" };
    },
  };
  const storage = {
    get: async key => structuredClone(store.get(key)), keys: async () => [...store.keys()],
    set: async (key, value) => store.set(key, structuredClone(value)), delete: async key => store.delete(key),
  };
  function start() {
    let request;
    activate({ host, storage, panels: { handle: (_, fn) => { request = fn; } } });
    return request;
  }
  edit(d => {
    d.runs = []; d.mail = {}; d.live = { agents: [], terminals: [] };
    d.repos = []; d.worktrees = [];
  });
  t.after(deactivate);
  return { host, storage, store, start };
}

function offline(n, objective, brief) {
  const id = seed(n);
  edit(d => {
    Object.assign(d.runs.at(-1), { coordinator_handle: null, consumer_generation: 2, objective: "[orca-swarm] " + objective });
    d.mail[id] = brief ? [mail(id, 1, "term_original", "term_api", brief, "api")] : [];
  });
  return id;
}

test("没有 Run 也能选择项目；主机焦点缺失只采用唯一活动工作区", async t => {
  const { host, start } = setup(t);
  const request = start();
  const blank = await request({ action: "list" });
  assert.deepEqual(blank.projects.map(p => p.name), ["Mobile", "Server", "Empty"]);
  assert.equal(blank.defaultScope, "project");
  assert.deepEqual(blank.rows, []);
  offline(11, "Detached [projects:b]");
  host.call = async () => null;
  edit(d => {
    d.repos = [{ id: "a", displayName: "Mobile" }];
    d.worktrees = [{ worktreeId: "b::/code/server", repoId: "b", repo: "Server", isActive: true }];
  });
  const active = await request({ action: "list" });
  assert.equal(active.defaultScope, "project");
  assert.equal(active.rows[0].affinity, "project");
  assert.deepEqual(active.projects.map(p => p.name).sort(), ["Mobile", "Server"]);
  edit(d => { d.truncatedWorktrees = true; });
  assert.equal((await request({ action: "list" })).defaultScope, "all");
});

test("手动指定项目跨重启生效，撤销恢复自动，拒绝伪造项目、过期 Run 和未确认写入", async t => {
  const { start, storage, store } = setup(t);
  const id = offline(12, "Mobile #123"), second = offline(13, "New [projects:a,b]");
  let request = start();
  const list = () => request({ action: "list" });
  const initial = await list();
  const { created } = initial.rows.find(r => r.id === id);
  assert.deepEqual(initial.rows.find(r => r.id === id).projects, []);
  const auto = initial.rows.find(r => r.id === second);
  assert.equal(auto.title, "New");
  assert.deepEqual(auto.projects.map(p => p.name).sort(), ["Mobile", "Server"]);
  const [mobile, server] = initial.projects.map(p => p.key);
  const assign = (id, projectKey, time = created) => request({ action: "associate", id, created: time, projectKey });
  await assert.rejects(assign(id, "forged"));
  await assert.rejects(assign(id, mobile, created + 1));
  await Promise.all([assign(id, mobile), assign(second, server)]);
  request = start();
  const restored = await list();
  assert.equal(restored.rows.find(r => r.id === id).affinity, "project");
  assert.equal(restored.rows.find(r => r.id === second).affinity, "other");
  assert.deepEqual(restored.rows.find(r => r.id === second).projects.map(p => p.name), ["Server"]);
  await assign(second, null);
  assert.deepEqual((await list()).rows.find(r => r.id === second).projects, auto.projects);
  storage.set = async () => { throw Error("private diagnostic"); };
  await assert.rejects(assign(id, server), /storage/i);
  assert.equal((await list()).rows.find(r => r.id === id).manualProject, mobile);
  assert.ok(!JSON.stringify([...store]).includes("/code/"));
  assert.ok(!calls().some(args => args.includes("send")));
});

test("已解绑旧登记按精确工作目录匹配，不用标题或相似路径猜测", async t => {
  const { start } = setup(t);
  const task = 'agent-swarm:task {"role":"dev","stage":"develop","read":[],"write":[],"dependsOn":[]}\n';
  const id = offline(14, "Server #1", task + "cwd=/work/feature\nreview");
  const unknown = offline(15, "Mobile #2", task + "cwd=/work/feature-copy\nreview");
  const snapshot = await start()({ action: "list" });
  assert.deepEqual(snapshot.rows.find(r => r.id === id).projects.map(p => p.name), ["Mobile"]);
  assert.deepEqual(snapshot.rows.find(r => r.id === unknown).projects, []);
  assert.ok(!JSON.stringify(snapshot).includes("/work/feature"));
});
