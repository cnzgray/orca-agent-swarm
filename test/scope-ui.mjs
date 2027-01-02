// Run with the same disposable Playwright setup as ui.mjs.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clean, edit, mail, seed } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const root = process.env.ORCA_USER_DATA_PATH = process.env.SWARM_FIXTURE_DIR;
  const profile = join(root, "profiles", "test");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(root, "orca-profile-index.json"), JSON.stringify({ activeProfileId: "test" }));
  const db = new DatabaseSync(join(profile, "profile-state.db"));
  db.exec("CREATE TABLE profile_state_documents(domain TEXT PRIMARY KEY, payload TEXT)");
  const save = (key, rows) => db.prepare("INSERT OR REPLACE INTO profile_state_documents VALUES (?, ?)").run(key, JSON.stringify(rows));
  save("bots", [
    { folderWorkspaceId: "bot", projectId: "team", skillProjects: ["skills"] },
    { folderWorkspaceId: "solo" },
    { folderWorkspaceId: "another", projectId: "single" },
  ]);
  save("projects", [{ id: "team", sourceRepoIds: ["repo"], members: [{ repoId: "other" }] }, { id: "single" }]);
  save("projectHostSetups", [{ projectId: "single", repoId: "skills" }]);
  db.close();
  const shared = seed(), second = seed(2);
  const target = { worktreeId: "repo::/branch" };
  edit(d => {
    d.identities = { "identity:main": "repo::/main", "identity:branch": target.worktreeId };
    d.mail[shared] = [mail(shared, 1, "term_original", "term_api", [
      'agent-swarm:task {"role":"API","stage":"develop","read":[],"write":[],"dependsOn":[]}',
      'agent-swarm:workspace ' + JSON.stringify(target), 'implement',
    ].join("\n"), "api")];
    d.runs[1].coordinator_handle = "term_review";
    d.mail[second] = [];
    const routes = { api: target, review: { worktreeId: "other::/main" } };
    d.live = { terminal: routes, agent: routes };
  });
  const store = new Map();
  let request, workspaceId = "identity:main";
  function start() {
    activate({
      panels: { handle: (_, fn) => { request = fn; } },
      host: { call: async method => {
        if (method === "workspace.readContext") return { workspaceId };
        if (method === "project.list") return { projects: [
          { id: "repo", name: "会话服务" }, { id: "other", name: "移动端" },
          { id: "empty", name: "暂无任务的空项目" },
        ] };
        if (method === "workspace.list") return { workspaces: [
          { id: "identity:main", projectId: "repo", project: "会话服务", kind: "worktree" },
          { id: "identity:branch", projectId: "repo", project: "会话服务", kind: "worktree" },
          { id: "identity:other", projectId: "other", project: "移动端", kind: "worktree" },
          { id: "folder:fixture", name: "协调中心", kind: "folder" },
        ] };
      } },
      storage: { keys: async () => [...store.keys()], get: async k => structuredClone(store.get(k)),
        set: async (k,v) => store.set(k, structuredClone(v)), delete: async k => store.delete(k) },
    });
  }
  start();
  const page = await browser.newPage({ viewport: { width: 300, height: 650 } });
  page.setDefaultTimeout(4000);
  await page.exposeFunction("bridge", (_, params) => request(params));
  await page.addInitScript(() => {
    window.orca = { locale: "zh-CN", plugin: { request: window.bridge },
      on: (event, fn) => { if (event === "workspace.changed") window.changed = fn; } };
  });
  await page.goto(new URL("../panel.html", import.meta.url).href);
  const scope = page.locator("#runScope");
  const switchTo = async id => {
    workspaceId = id;
    await page.evaluate(() => window.changed());
  };
  const show = async title => page.locator("#results .runRow").filter({ hasText: title }).waitFor();
  await show("跨端");
  assert.equal(await scope.inputValue(), "project");
  assert.equal(await page.locator("#currentCount").innerText(), "1");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 300);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/scope.png" });
  assert.equal(await page.locator(".runProject").innerText(), "项目：协调中心 · 会话服务");
  await scope.selectOption({ label: "暂无任务的空项目" });
  await page.locator("#emptyGroup").waitFor();
  assert.equal(await page.locator("#currentCount").innerText(), "0");
  await scope.selectOption("unknown");
  assert.equal(await page.locator("#results .runRow").count(), 0);
  assert.equal(await scope.isEnabled(), true);
  await scope.selectOption({ label: "移动端" });
  await show("第二组");
  assert.equal(await page.locator(".runProject").innerText(), "项目：移动端");
  await scope.selectOption({ label: "会话服务" });
  await show("跨端");
  await scope.selectOption({ label: "协调中心" });
  await show("跨端");
  await scope.selectOption("workspace");
  await page.locator("#emptyGroup").waitFor();
  await switchTo("identity:branch");
  await show("跨端");
  await scope.selectOption("all");
  await show("第二组");
  await scope.selectOption("project");
  await switchTo("other::/main");
  await show("第二组");
  assert.equal(await page.locator("#currentCount").innerText(), "1");
  await page.locator(".runRow .archive").click();
  await page.waitForFunction(() => document.querySelector("#archiveCount").textContent === "1");
  await switchTo("folder:fixture");
  await show("跨端");
  assert.equal(await page.locator("#archiveCount").innerText(), "0");
  await switchTo(null);
  await page.waitForFunction(() => document.querySelector("#runScope").value === "all");
  assert.equal(await page.locator("#archiveCount").innerText(), "1");
  await scope.selectOption({ label: "移动端" });
  await page.locator("#archived").click();
  await show("第二组");
  assert.equal(await page.locator("#currentCount").innerText(), "0");
  await page.locator("#current").click();
  const third = seed(3);
  edit(d => {
    d.runs[2].coordinator_handle = "term_other";
    d.runs[2].objective = "[orca-swarm] 共享技能";
    d.mail[third] = [];
    d.live.agent.other = d.live.terminal.other = { worktreeId: "skills::/main" };
  });
  await switchTo("folder:bot");
  await page.waitForFunction(() => document.querySelector("#runScope").value === "linked");
  assert.equal(await scope.locator("option:checked").innerText(), "关联项目");
  await show("跨端");
  assert.equal(await page.locator("#currentCount").innerText(), "1");
  assert.equal(await page.locator("#archiveCount").innerText(), "1");
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/bot.png" });
  await scope.selectOption("workspace");
  await page.locator("#emptyGroup").waitFor();
  await scope.selectOption("all");
  await show("共享技能");
  await scope.selectOption("unknown");
  assert.equal(await page.locator(".runProject").innerText(), "项目：归属未知");
  await scope.selectOption("linked");
  await switchTo("folder:another");
  await show("共享技能");
  assert.equal(await page.locator("#archiveCount").innerText(), "0");
  await switchTo("folder:solo");
  await page.waitForFunction(() => document.querySelector("#runScope").value === "workspace");
  await page.locator("#emptyGroup").waitFor();
  await switchTo("identity:main");
  await show("跨端");
  assert.equal(await scope.inputValue(), "project");
  let prior;
  edit(d => {
    prior = { runs: d.runs, mail: d.mail };
    d.runs = Array.from({ length: 16 }, (_, i) => ({
      id: "run-old-" + i, created_at: "2026-12-20T00:00:00Z", legacy: 0,
      coordinator_handle: null, consumer_generation: 2, objective: "[orca-swarm] 旧任务 " + i,
    }));
    d.mail = Object.fromEntries(d.runs.map(r => [r.id, []]));
    d.live = { terminals: [], agents: [] };
  });
  for (const key of [...store.keys()]) if (key.startsWith("history:")) store.delete(key);
  start();
  await page.reload();
  await page.locator("#emptyGroup").waitFor();
  assert.equal(await scope.inputValue(), "project");
  await scope.selectOption("unknown");
  assert.equal(await page.locator(".runRow").count(), 16);
  await scope.selectOption({ label: "暂无任务的空项目" });
  assert.equal(await page.locator(".runRow").count(), 0);
  await scope.selectOption("all");
  assert.equal(await page.locator(".runRow").count(), 16);
  const old = page.locator('.runRow[data-row="run-old-0"]');
  const assign = old.locator("select.associate");
  await assign.focus();
  await assign.selectOption({ label: "移动端" });
  await old.locator(".runProject").filter({ hasText: "移动端" }).waitFor();
  await scope.selectOption({ label: "移动端" });
  assert.equal(await page.locator(".runRow").count(), 1);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/manual.png" });
  await assign.focus();
  await assign.selectOption({ label: "会话服务" });
  await old.waitFor({ state: "detached" });
  await scope.selectOption("project");
  await old.locator(".runProject").filter({ hasText: "会话服务" }).waitFor();
  await assign.focus();
  await assign.selectOption("");
  await page.locator("#emptyGroup").waitFor();
  await scope.selectOption("unknown");
  assert.equal(await page.locator(".runRow").count(), 16);
  edit(d => { d.runs = []; d.mail = {}; });
  await page.reload();
  await scope.waitFor();
  await scope.selectOption({ label: "移动端" });
  assert.equal(await scope.isEnabled(), true);
  await scope.selectOption("unknown");
  await scope.selectOption("all");
  await page.close();
  edit(d => Object.assign(d, prior));
  start();
  workspaceId = "other::/main";
  const { rows } = await request({ action: "list" });
  assert.equal(rows.find(r => r.id === second).affinity, "workspace");
  assert.deepEqual(rows.find(r => r.id === second).projects.map(p => p.name), ["移动端"]);
  assert.equal(rows.find(r => r.id === shared).affinity, "other");
  assert.ok(!JSON.stringify([...store]).includes("::/"));
  console.log("Scope, focus changes, shared projects, archives, offline restart and fallback passed");
} finally {
  deactivate();
  await browser.close();
  clean();
}
