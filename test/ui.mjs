// Optional browser smoke test. Use an existing Playwright and a disposable Chromium profile.
import { createRequire } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { seed, calls, clean, edit, mail } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
// Skill operations in the panel must never touch an actual client installation.
process.env.HOME = process.env.USERPROFILE = realpathSync(process.env.SWARM_FIXTURE_DIR);
try {
  let request, rejectStorage = false, holdList;
  const preferences = new Map();
  function startWorker() {
    activate({
      panels: { handle: (_, fn) => (request = fn) },
      storage: {
        keys: async () => [...preferences.keys()],
        async set(key, value) {
          if (rejectStorage) throw Error("write rejected");
          preferences.set(key, value);
        },
        async delete(key) {
          if (rejectStorage) throw Error("delete rejected");
          preferences.delete(key);
        },
      },
    });
  }
  startWorker();
  edit(data => { data.paths = { "folder:fixture": process.env.SWARM_FIXTURE_DIR }; });
  const page = await browser.newPage({ viewport: { width: 340, height: 880 } });
  page.setDefaultTimeout(5000);
  const errors = [], editorPages = [];
  let editorFail = false;
  page.on("pageerror", (e) => errors.push(e.message));
  async function capture(target, name) {
    const { width } = target.viewportSize();
    assert.equal(await target.evaluate(() => document.documentElement.scrollWidth), width);
    if (target === page && name.startsWith("dates-")) {
      const metrics = await target.locator(".dates").evaluateAll(groups => groups.map(group => {
        const [a, b] = group.children;
        return [a.offsetTop === b.offsetTop, ...[a, b].map(stamp =>
          stamp.scrollWidth <= stamp.clientWidth &&
          stamp.getBoundingClientRect().right <= group.getBoundingClientRect().right + 1)];
      }));
      assert.equal(metrics.length, 4);
      assert.ok(await page.locator(".suffix").evaluateAll(tags =>
        tags.length === 2 && tags.every(tag => tag.offsetHeight <= 20)));
      for (const result of metrics) assert.deepEqual(result, [width === 461, true, true]);
    }
    if (process.env.SHOTS)
      await target.screenshot({ path: resolve(process.env.SHOTS, name + ".png"), fullPage: true });
  }
  async function sidebarViews(name) {
    for (const width of [320, 461]) {
      await page.setViewportSize({ width, height: 760 });
      for (const mode of ["light", "dark"]) {
        await setTheme(mode);
        await capture(page, name + "-" + mode + "-" + width);
      }
    }
    await page.setViewportSize({ width: 340, height: 880 });
  }
  let directory;
  const sent = [];
  const local = { root: "/Demo/Agent Swarm", version: "0.1.0", pluginKey: "local.agent-swarm" };
  let skillSource = local;
  const command = "npx skills add '/Demo/Agent Swarm/skills/agent-swarm' --skill agent-swarm -g --copy";
  let resumePost, mockPost, failView = false, longNames = false, holdView;
  const pendingPost = new Promise(resolve => { resumePost = resolve; });
  let failure = false,
    release,
    failPost,
    late = false;
  const latePost = new Promise((resolve) => {
    failPost = resolve;
  });
  const stale = new Promise((resolve) => {
    release = resolve;
  });
  await page.exposeFunction("panelRequest", async (_, params) => {
    if (params.action === "list" && holdList) {
      const wait = holdList;
      holdList = null;
      const snapshot = await request(params);
      await wait();
      return snapshot;
    }
    if (params.action === "list" && directory) return directory;
    if (params.action === "skillSource") {
      if (!skillSource) throw Error("unavailable");
      return skillSource;
    }
    if (params.action === "view" && failView) throw Error("加载失败");
    if (params.action === "view" && holdView) {
      const wait = holdView;
      holdView = null;
      const snapshot = await request(params);
      await wait();
      return snapshot;
    }
    if (params.action === "view" && longNames) {
      const result = await request(params);
      return { ...result, posts: [], edges: [], members: result.members.map((m, i) =>
        i ? { ...m, name: "same-prefix-member-0000" + i } : m) };
    }
    if (params.action === "post") sent.push(params);
    if (params.action === "post" && mockPost) return mockPost();
    if (late && params.action === "post") {
      await latePost;
      throw Error("stale post failure");
    }
    if (params.action === "view" && params.id === "run-2") {
      if (failure) throw Error("view failed");
      await stale;
    }
    return request(params);
  });
  await page.addInitScript(() => {
    window.orca = {
      locale: "zh-Hans",
      plugin: { request: window.panelRequest },
      on: (event, fn) => { window[event] = fn; },
    };
  });
  const panelUrl = pathToFileURL(resolve("panel.html")).href;
  async function openEditor(run) {
    const target = await browser.newPage({ viewport: { width: 980, height: 740 } });
    target.on("pageerror", (e) => errors.push(e.message));
    await target.exposeFunction("editorBridge", async (params) => {
      if (editorFail && params.action === "view") throw Error("加载失败");
      return request(params, { panel: { id: "tab", surface: "editor", contributionId: "swarm" } });
    });
    await target.addInitScript(({ run }) => {
      window.orca = {
        locale: "zh-Hans",
        document: { get: async () => ({ version: 1, readOnly: false,
          content: { kind: "text", text: JSON.stringify({ run }) } }) },
        plugin: { request: (_, params) => window.editorBridge(params) },
        on: (event, fn) => { window[event] = fn; },
        host: { call: async () => ({ status: "saved" }) },
      };
    }, { run });
    await target.goto(panelUrl);
    await target.locator("#title").waitFor();
    editorPages.push(target);
    return target;
  }
  for (const [locale, expected] of [["zh-TW", "zh-CN"], ["fr-FR", "en"]]) {
    const fallback = await browser.newPage({locale});
    fallback.on("pageerror", e => errors.push(e.message));
    await fallback.goto(panelUrl);
    assert.equal(await fallback.locator("html").getAttribute("lang"), expected);
    assert.equal(await fallback.locator("#help").getAttribute("title"), expected === "en" ? "Help" : "帮助");
    await fallback.close();
  }
  async function switchLocale(locale) {
    await page.evaluate(value => {
      window.orca.locale = value;
      return window.theme();
    }, locale);
    for (const target of editorPages) {
      if (target.isClosed()) continue;
      await target.evaluate(value => {
        window.orca.locale = value;
        return window.theme();
      }, locale);
      await target.waitForFunction(() => loading === -1);
    }
    await page.waitForFunction(() => loading === -1);
  }
  await page.goto(panelUrl);
  await page.locator("#home h2").waitFor();
  assert.equal(await page.title(), "Agent Swarm · 关系网");
  assert.equal(await page.locator("#heading").innerText(), "Swarm");
  assert.doesNotMatch(await page.locator("#home").innerText(), /0 个蜂巢/);
  assert.equal(await page.locator("#home h2").innerText(), "还没有蜂巢");
  assert.match(await page.locator("#home p").innerText(), /右上角.*帮助/);
  assert.equal(await page.locator("#home button:visible, #home a:visible, #home code:visible, #home [role=status]:visible").count(), 0);
  const copy = page.getByRole("button", { name: "复制启动示例" });
  const help = page.getByRole("button", { name: "帮助", exact: true });
  const refresh = page.getByRole("button", { name: "刷新", exact: true });
  const refreshIcon = refresh.locator('svg[aria-hidden="true"]');
  const animation = () => refreshIcon.evaluate(svg => getComputedStyle(svg).animationName);
  assert.equal(await refresh.getAttribute("title"), "刷新");
  assert.equal(await refresh.innerText(), "");
  assert.deepEqual(await refresh.evaluate(b => [b.offsetWidth, b.offsetHeight]), [30, 30]);
  assert.equal(await animation(), "none");
  assert.equal(await help.count(), 1);
  assert.equal(await help.getAttribute("title"), "帮助");
  assert.equal(await help.locator('svg[aria-hidden="true"]').count(), 1);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText(text) {
        if (window.denyCopy) throw Error("denied");
        window.copied = text;
      },
    } });
  });
  const sample = "/agent-swarm 按刚才的方案并行实施";
  function checkSourcePrompt(prompt) {
    assert.ok(prompt.includes("Agent Swarm"));
    for (const phrase of ["orca plugin list --json", "pluginKey", "source.kind", "local-path",
      "source.reference", "git", "resolvedCommit", "marketplace", "skills/agent-swarm/SKILL.md"])
      assert.ok(prompt.includes(phrase), phrase);
    assert.doesNotMatch(prompt, /local\.agent-swarm|\/Users\/|github\.com/);
  }
  for (const width of [320, 461]) {
    await page.setViewportSize({ width, height: 760 });
    for (const mode of ["light", "dark"]) {
      await setTheme(mode);
      await checkTheme(page, mode);
      async function checkLayout(view) {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        if (process.env.SHOTS)
          await page.screenshot({
            path: resolve(process.env.SHOTS, `${view}-${mode}-${width}.png`), fullPage: true,
          });
      }
      assert.equal(await copy.count(), 0);
      assert.equal(await page.getByText(sample).isVisible(), false);
      await checkLayout("empty");
      await help.click();
      assert.equal(await help.count(), 0);
      const statuses = page.locator("#guide [role=status]");
      assert.deepEqual(await statuses.allTextContents(), ["", "", ""]);
      assert.equal(await page.locator("#setup code").first().isVisible(), false);
      assert.equal(await page.locator("#sample").innerText(), sample);
      assert.equal(await page.locator("#guide ol code").first().innerText(), "$agent-swarm");
      await page.getByRole("heading", { name: "安装 Skill" }).waitFor();
      assert.ok(await page.locator("#installCommand").isHidden());
      assert.ok(await page.locator("#installPrompt").isHidden());
      await checkLayout("help");
      await page.locator("#npxInstall summary").click();
      await page.locator("#aiInstall summary").click();
      await page.locator("#installCommand").waitFor();
      assert.equal(await page.locator("#installCommand").innerText(), command);
      const prompt = await page.locator("#installPrompt").innerText();
      checkSourcePrompt(prompt);
      for (const phrase of ["当前客户端", "作者仓库", "版本标签", "目录镜像", "多份", "问我", "不猜",
        "同名冲突", "不覆盖", "核验", "不要启动蜂巢"]) assert.ok(prompt.includes(phrase), phrase);
      assert.match(await page.locator("#sourceHint").innerText(), /local\.agent-swarm v0\.1\.0/);
      await checkLayout("install-options");
      await page.locator("#setup summary").click();
      await page.locator("#setup code").first().waitFor();
      assert.ok((await page.locator("#setup").innerText()).includes("~/.agents/skills"));
      assert.match(await page.locator("#setup").innerText(), /skills\/agent-swarm\/SKILL\.md/);
      await checkLayout("setup");
      const controls = [copy, page.getByRole("button", {name:"复制安装命令"}),
        page.getByRole("button", {name:"复制安装提示词"})];
      for (const [i, expected] of [sample, command, prompt].entries()) {
        await page.evaluate(() => { window.denyCopy = true; });
        await controls[i].click();
        await statuses.nth(i).getByText(/已选中/).waitFor();
        assert.equal(await page.evaluate(() => getSelection().toString()), expected);
        if (i === 2) await checkLayout("copy-denied");
        await page.evaluate(() => { window.denyCopy = false; window.copied = null; });
        await controls[i].click();
        await statuses.nth(i).getByText("已复制", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.copied), expected);
        assert.deepEqual(await statuses.allTextContents(), controls.map((_, j) => j <= i ? "已复制" : ""));
      }
      await page.locator("#back").click();
      await page.locator("#home h2").waitFor();
    }
  }
  for (const invalid of [null, ".", "https://example.invalid/repo", "/tmp/a\nb",
    "/tmp/../other", "/tmp/\u202Etxt", "C:\\Tools\\a’bad"]) {
    skillSource = invalid && { ...local, root: invalid };
    await help.click();
    await page.getByText(/无法确认安全的安装路径/).waitFor();
    assert.equal(await page.locator("#installCommand").textContent(), "");
    assert.equal(await page.locator('[data-copy="installCommand"]').isVisible(), false);
    await page.locator("#back").click();
  }
  for (const [root, folder] of [
    ["/插件/$(whoami) & demo", "/插件/$(whoami) & demo/skills/agent-swarm"],
    ["/Demo/It's here", "/Demo/It'\"'\"'s here/skills/agent-swarm"],
    ["C:\\Orca Plugins\\It's here", "C:\\Orca Plugins\\It''s here\\skills\\agent-swarm"],
  ]) {
    skillSource = { ...local, root, pluginKey: "demo.agent-swarm" };
    await help.click();
    await page.locator("#npxInstall summary").click();
    await page.locator("#installCommand").waitFor();
    assert.equal(await page.locator("#installCommand").textContent(),
      "npx skills add '" + folder + "' --skill agent-swarm -g --copy");
    assert.match(await page.locator("#sourceHint").innerText(), /demo\.agent-swarm/);
    await page.locator("#back").click();
  }
  // Exercise the real worker without putting the local path in screenshots.
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const ompDir = resolve(process.env.HOME, ".omp/agent/skills/agent-swarm");
  mkdirSync(ompDir, { recursive: true });
  writeFileSync(resolve(ompDir, "SKILL.md"), "native");
  skillSource = await request({ action: "skillSource" });
  await help.click();
  await page.locator("#npxInstall summary").click();
  await page.locator("#installCommand").waitFor();
  const installed = await page.locator("#installCommand").textContent();
  assert.ok(installed.includes(resolve("skills/agent-swarm").replaceAll("'",
    process.platform === "win32" ? "''" : "'\"'\"'")));
  assert.ok(installed.endsWith(" --skill agent-swarm -g --copy"));
  const skillViewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 760 });
  const install = page.locator('[data-skill-action="skillInstall"][data-destination="agents"]');
  await install.click();
  assert.match(await page.locator("#skillTargets").innerText(), /共享目录/);
  assert.match(await page.locator("#skillTargets").innerText(), /OMP 默认优先使用原生副本/);
  assert.match(await page.locator("#skillTargets").innerText(), /omp skill list --json/);
  await page.locator("#skillCancel").click();
  assert.equal((await request({ action: "skillCheck" })).targets[0].state, "missing");
  await install.click();
  await page.locator("#skillConfirm").click();
  await page.locator('.skillTarget[data-destination="agents"][data-state="current"]').waitFor();
  if (process.env.SHOTS)
    await page.locator("#skillManager").screenshot({ path: resolve(process.env.SHOTS, "skill-manager.png") });
  assert.equal(readFileSync(resolve(process.env.HOME, ".agents/skills/agent-swarm/SKILL.md"), "utf8"),
    readFileSync("skills/agent-swarm/SKILL.md", "utf8"));
  assert.equal(await install.count(), 0);
  assert.match(await page.locator("#skillNote").innerText(), /已安装到/);
  await page.locator('[data-skill-action="skillRemove"][data-destination="agents"]').click();
  await page.locator("#skillConfirm").click();
  await install.waitFor();
  assert.match(await page.locator("#skillNote").innerText(), /已移除/);

  // Simulate two copies from the previous four-field receipt format.
  for (const { id, token } of (await request({ action: "skillCheck" })).targets) {
    await request({ action: "skillInstall", destination: id, token });
    const file = resolve(process.env.HOME, "." + id, "skills/agent-swarm/.agent-swarm.json");
    const { plugin, pluginKey, digest } = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ plugin, pluginKey, version: "0.0.1", digest }) + "\n");
  }
  await page.locator("#back").click();
  await help.click();
  await page.locator("#skillUpdateAll").click();
  const review = await page.locator("#skillTargets").innerText();
  for (const folder of [".agents", ".claude"]) assert.ok(review.includes(folder));
  const changed = resolve(process.env.HOME, ".claude/skills/agent-swarm/SKILL.md");
  writeFileSync(changed, "keep edits");
  await page.locator("#skillConfirm").click();
  await page.locator('.skillTarget[data-destination="claude"][data-state="conflict"]').waitFor();
  const report = await page.locator("#skillNote").innerText();
  assert.match(report, /已更新.*agents.*0\.0\.1 →/);
  assert.match(report, /claude.*过期/);
  assert.equal(readFileSync(changed, "utf8"), "keep edits");
  assert.equal(await page.locator("#skillUpdateAll").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.equal(readFileSync(resolve(ompDir, "SKILL.md"), "utf8"), "native");
  await page.setViewportSize(skillViewport);
  await page.locator("#back").click();
  skillSource = local;
  await switchLocale("ja-JP");
  assert.equal(await page.title(), "Agent Swarm · Mail graph");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await page.getByRole("button", {name:"Refresh"}).waitFor();
  await page.getByText("No swarms yet").waitFor();
  await sidebarViews("empty-en");
  await page.getByRole("button", {name:"Help"}).click();
  await sidebarViews("help-en");
  await page.locator("#aiInstall summary").click();
  await page.locator("#npxInstall summary").click();
  await page.locator("#setup summary").click();
  await sidebarViews("setup-en");
  assert.doesNotMatch(await page.locator("#guide").innerText(), /[一-龥]/);
  assert.equal(await page.locator("#installCommand").textContent(), command);
  const englishPrompt = await page.locator("#installPrompt").innerText();
  checkSourcePrompt(englishPrompt);
  for (const phrase of ["multiple matches", "version tag", "catalog mirror", "never overwrite", "Do not start a swarm"])
    assert.ok(englishPrompt.includes(phrase));
  await page.evaluate(() => { window.denyCopy = false; });
  await page.getByRole("button", {name:"Copy example"}).click();
  await page.getByText("Copied", {exact:true}).waitFor();
  assert.match(await page.evaluate(() => window.copied), /^\/agent-swarm Implement/);
  await page.evaluate(() => { window.denyCopy = true; });
  await page.getByRole("button", {name:"Copy install prompt"}).click();
  await page.getByText(/Selected. Press/).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), await page.locator("#installPrompt").innerText());
  await switchLocale("zh-Hant");
  assert.equal(await page.locator("#setup").evaluate(e => e.open), true);
  await page.setViewportSize({ width: 340, height: 880 });
  await seed();
  await page.locator("#back").click();
  await page.locator(".run").waitFor();
  await sidebarViews("list");
  await switchLocale("en-US");
  await page.getByRole("searchbox", { name: "Search title or Run ID" }).waitFor();
  await sidebarViews("list-en");
  await switchLocale("zh");
  const search = page.locator("#query"), sort = page.locator("#order");
  const runIds = () => page.locator(".run").evaluateAll(rows => rows.map(r => r.dataset.run));
  const reload = async () => {
    await page.waitForFunction(() => loading === -1);
    await page.evaluate(() => refresh());
  };
  // Two identically named Runs. One has no mail and no registered workers.
  seed(3);
  edit(data => {
    data.runs[1].objective = data.runs[0].objective;
    data.mail["run-3"] = [];
  });
  await reload();
  const archive = page.locator('[data-archive="run-3"]');
  const archived = page.locator("#archived"), current = page.locator("#current");
  const counts = page.locator("#groups .count");
  assert.deepEqual(await counts.allTextContents(), ["2", "0"]);
  assert.equal(await page.locator("#resultCount").textContent(), "");
  assert.match(await archive.getAttribute("title"), /归档.*仅整理列表.*复用/);
  assert.equal(await page.locator(".run .archive").count(), 0);
  await sort.selectOption("size");
  await search.fill("会话");
  rejectStorage = true;
  await archive.press("Enter");
  await page.locator("#actionError").waitFor();
  assert.equal(await archive.evaluate(e => e === document.activeElement), true);
  assert.deepEqual(await runIds(), ["run-1","run-3"]);
  assert.equal(preferences.size, 0);
  rejectStorage = false;
  let releaseList, snapshotReady;
  const snapshot = new Promise(resolve => { snapshotReady = resolve; });
  holdList = () => new Promise(resolve => { releaseList = resolve; snapshotReady(); });
  const staleList = reload();
  await snapshot;
  await archive.press("Space");
  await archive.waitFor({state:"detached"});
  releaseList();
  await staleList;
  assert.deepEqual(await counts.allTextContents(), ["1", "1"]);
  assert.deepEqual(await runIds(), ["run-1"]);
  assert.equal(await page.locator(".run:focus").count(), 1);
  assert.equal(await page.locator(".suffix").innerText(), "un-1");
  await archived.click();
  assert.deepEqual(await runIds(), ["run-3"]);
  assert.equal(await search.inputValue(), "会话");
  assert.equal(await sort.inputValue(), "size");
  await page.locator(".run").click();
  await page.locator("#title").waitFor();
  assert.equal(await page.locator("#run").textContent(), "run-3");
  assert.equal(await page.locator("#posts article").count(), 0);
  await page.locator("#back").click();
  await archive.waitFor();
  assert.equal(await archived.getAttribute("aria-pressed"), "true");
  await current.click();
  await search.fill("");
  await page.locator('[data-archive="run-1"]').click();
  await page.locator("#noMatches").waitFor();
  assert.equal(await archived.evaluate(e => e === document.activeElement), true);
  assert.equal(preferences.size, 2);
  assert.deepEqual(await counts.allTextContents(), ["0", "2"]);
  await sidebarViews("all-archived");
  deactivate();
  startWorker();
  await page.reload();
  await page.locator("#emptyGroup").waitFor();
  assert.match(await page.locator("#emptyGroup").innerText(), /已归档.*恢复/);
  assert.deepEqual(await runIds(), []);
  await archived.click();
  const emptyDates = page.locator('[data-run="run-3"] time');
  assert.equal(await emptyDates.count(), 2);
  assert.equal(await emptyDates.first().getAttribute("datetime"), await emptyDates.last().getAttribute("datetime"));
  assert.equal(await emptyDates.locator("svg").count(), 2);
  assert.deepEqual(await emptyDates.locator(".dateLabel").allTextContents(), ["创建", "更新"]);
  await sidebarViews("archived");
  await switchLocale("en");
  await sidebarViews("archived-en");
  assert.match(await archive.getAttribute("aria-label"), /^Restore .*run-3$/);
  assert.match(await page.locator("#archiveHint").innerText(), /can be reused/);
  rejectStorage = true;
  await archive.click();
  await page.locator("#actionError").waitFor();
  assert.equal(preferences.size, 2);
  assert.equal((await runIds()).length, 2);
  rejectStorage = false;
  await archive.press("Enter");
  await archive.waitFor({state:"detached"});
  await page.locator('[data-archive="run-1"]').click();
  await page.locator("#noMatches").waitFor();
  assert.equal(preferences.size, 0);
  assert.equal(await current.evaluate(e => e === document.activeElement), true);
  assert.deepEqual(await counts.allTextContents(), ["2", "0"]);
  await current.click();
  await reload();
  assert.deepEqual(await runIds(), ["run-1","run-3"]);
  await switchLocale("zh");
  edit(data => {
    data.runs = data.runs.filter(r => r.id !== "run-3");
    delete data.mail["run-3"];
  });
  const row = (id, title, size, activity, created) => ({
    id, title, size, count: size * 3, historyComplete: true,
    projects: [], manualProject: null,
    last: Date.UTC(2026, 10, 10, activity), created: Date.UTC(2026, 10, 9, created),
  });
  const createdAt = Date.UTC(2025, 11, 17, 9, 14, 12), updatedAt = Date.UTC(2026, 0, 3, 6, 28, 47);
  const duplicate = "Offline maps · Navigation and route planning for multilingual city guides";
  directory = { rows: Array.from({ length: 135 }, (_, i) => ({
    ...row("group-" + i, "Design review " + i, 3, 9, 4), archived: i >= 123,
  })), projects: [], defaultScope: "all" };
  await reload();
  await search.fill("group-120");
  assert.equal(await page.locator("#resultCount").textContent(), "1 / 123");
  await archived.press("Space");
  assert.equal(await page.locator("#resultCount").textContent(), "0 / 12");
  assert.deepEqual(await counts.allTextContents(), ["123", "12"]);
  assert.ok(await archived.evaluate(e => e.matches(":focus-visible") && getComputedStyle(e).outlineStyle !== "none"));
  await search.fill("");
  await current.press("Enter");
  for (const lang of ["zh", "en"]) {
    await switchLocale(lang);
    await page.setViewportSize({width:280,height:650});
    const names = lang === "zh" ? ["当前 123", "已归档 12"] : ["Current 123", "Archived 12"];
    for (const name of names) await page.getByRole("button", {name,exact:true}).waitFor();
    for (const mode of ["dark","light"]) {
      await setTheme(mode);
      await capture(page, "groups-" + lang + "-" + mode);
      assert.ok(await page.locator("#groups").evaluate(group => {
        const [a,b] = group.children;
        return a.offsetWidth === b.offsetWidth && [a,b].every(e => e.scrollWidth <= e.clientWidth);
      }));
    }
  }
  for (const lang of ["zh", "en"]) {
    await switchLocale(lang);
    const zh = lang === "zh";
    const name = zh ? "离线地图 · 城市导航、路线规划与多语言搜索体验优化" : duplicate;
    directory = { rows: [
      { ...row("run-a0123", name, 5, 9, 4), created:createdAt, last:updatedAt },
      { ...row("run-b0123", name, 3, 11, 3), created:updatedAt, last:updatedAt },
      row("run-design", zh ? "设计系统 · 夜间模式" : "Design system · Dark mode", 4, 13, 8),
      { ...row("run-guide", zh ? "城市指南 · 内容校对" : "City guide · Editorial review", 1, 8, 8),
        count:0, created:createdAt, last:createdAt },
    ], projects: [], defaultScope: "all" };
    await reload();
    await sidebarViews("dates-" + lang);
    const dates = page.locator('[data-run="run-a0123"] time');
    assert.deepEqual(await dates.locator(".dateLabel").allTextContents(), zh ? ["创建","更新"] : ["Created","Updated"]);
    for (const [i, ms] of [createdAt, updatedAt].entries()) {
      const stamp = dates.nth(i);
      assert.equal(await stamp.getAttribute("datetime"), new Date(ms).toISOString());
      assert.match(await stamp.innerText(), i ? /2026-01-\d\d \d\d:\d\d/ : /2025-12-\d\d \d\d:\d\d/);
      const title = await stamp.getAttribute("title");
      assert.equal(await stamp.getAttribute("aria-label"), title);
      assert.match(title, i ? /:47/ : /:12/);
      const rowButton = page.locator('[data-run="run-a0123"]');
      assert.ok((await rowButton.ariaSnapshot()).includes(title));
    }
    directory.rows[0].created = null;
    directory.rows[0].last = null;
    directory.rows[1].created = -1;
    await reload();
    assert.deepEqual(await dates.locator("span:last-child").allTextContents(), Array(2).fill(zh ? "未知" : "Unknown"));
    assert.equal((await runIds()).at(-1), "run-a0123");
    await sort.selectOption("created");
    assert.equal((await runIds()).at(-1), "run-a0123");
    await sort.selectOption("recent");
  }
  await switchLocale("zh");
  const longTitle = "Design review · " + "Offline map rendering and navigation ".repeat(5);
  directory = {
    rows: [
      row("run-1", "地图同步", 4, 8, 6),
      row("demo-a0001", "Release notes", 2, 11, 9),
      row("demo-b0001", "Release notes", 6, 11, 2),
      { ...row("demo-archive", longTitle, 20, 9, 11), historyComplete: false },
    ],
    projects: [], defaultScope: "all",
  };
  await reload();
  assert.deepEqual(await runIds(), ["demo-a0001", "demo-b0001", "demo-archive", "run-1"]);
  assert.deepEqual(await page.locator(".suffix").allTextContents(), ["a0001", "b0001"]);
  assert.equal(await page.locator('[data-run="demo-archive"]').getAttribute("title"), longTitle + "\ndemo-archive");
  assert.equal(await sort.locator("option:checked").innerText(), "最近动态");
  await sidebarViews("directory");
  await switchLocale("en");
  assert.equal(await sort.locator("option:checked").innerText(), "Recent activity");
  await sidebarViews("directory-en");
  await sort.selectOption("created");
  assert.deepEqual(await runIds(), ["demo-archive", "demo-a0001", "run-1", "demo-b0001"]);
  await sort.selectOption("name");
  assert.equal((await runIds())[0], "demo-archive");
  await sort.selectOption("size");
  assert.deepEqual(await runIds(), ["demo-b0001", "run-1", "demo-a0001", "demo-archive"]);
  await search.fill("MO-A0001");
  assert.deepEqual(await runIds(), ["demo-a0001"]);
  assert.equal(await page.locator(".suffix").innerText(), "a0001");
  await search.fill("ReLeAse");
  await search.evaluate(e => e.setSelectionRange(1, 4));
  directory.rows[1].count++;
  await reload();
  assert.deepEqual(await search.evaluate(e => [e === document.activeElement, e.selectionStart, e.selectionEnd]), [true,1,4]);
  assert.deepEqual(await runIds(), ["demo-b0001", "demo-a0001"]);
  await switchLocale("zh");
  await search.evaluate(e => {
    e.dispatchEvent(new CompositionEvent("compositionstart"));
    e.value = "ditu";
    e.dispatchEvent(new InputEvent("input", {isComposing:true}));
  });
  directory.rows[1].count++;
  await reload();
  assert.equal((await runIds()).length, 2);
  await search.evaluate(e => {
    e.value = "地图";
    e.dispatchEvent(new CompositionEvent("compositionend"));
  });
  assert.deepEqual(await runIds(), ["run-1"]);
  await page.locator(".run").click();
  await page.locator("#title").waitFor();
  await page.locator("#back").click();
  await page.locator(".run").waitFor();
  assert.equal(await page.locator(".run:focus").count(), 1);
  assert.equal(await search.inputValue(), "地图");
  await search.fill("不存在");
  await sidebarViews("no-matches");
  await page.locator("#clearQuery").click();
  assert.equal(await search.evaluate(e => e === document.activeElement), true);
  assert.equal(await sort.inputValue(), "size");
  assert.equal((await runIds()).length, 4);
  await sort.selectOption("recent");
  directory.rows.push(...Array.from({length: 20}, (_, i) => row("more-" + i, "地图 " + i, 2, 10, 2)));
  await reload();
  await search.fill("地图");
  const originalRun = page.locator('[data-run="run-1"]');
  await originalRun.scrollIntoViewIfNeeded();
  const scrollTop = () => page.locator("#results").evaluate(e => e.scrollTop);
  const position = await scrollTop();
  assert.ok(position > 0);
  await originalRun.click();
  await page.locator("#title").waitFor();
  await page.locator("#back").click();
  await originalRun.waitFor();
  assert.equal(await scrollTop(), position);
  assert.equal(await originalRun.evaluate(e => e === document.activeElement), true);
  await originalRun.click();
  await page.locator("#title").waitFor();
  directory.rows.shift();
  await page.locator("#back").click();
  await search.waitFor();
  assert.equal(await search.evaluate(e => e === document.activeElement), true);
  await search.fill("");
  directory = null;
  await reload();
  await page.locator(".run").click();
  async function tab(target, name) {
    const control = target.locator("#tab-" + name);
    await control.click();
    assert.equal(await control.getAttribute("aria-selected"), "true");
    await target.locator("#" + name).waitFor();
  }
  const views = ["overview", "board", "members", "network"];
  async function inspectViews(target, prefix) {
    for (const view of views) {
      await tab(target, view);
      await capture(target, prefix + "-" + view);
      assert.ok(await target.locator("#bar").evaluate(e => e.scrollWidth <= e.clientWidth));
    }
  }
  await page.locator("#tasks .assignment").first().waitFor();
  assert.equal(await page.locator("#tasks .assignment.pending").count(), 2);
  assert.match(await page.locator("#attention").innerText(), /@review.*等待用户/s);
  assert.match(await page.locator("#summary").innerText(),/0\/2/);
  assert.match(await page.locator("#meta").innerText(), /^3 位参与者 · 已读取 4 封邮件/);
  for (const lang of ["zh", "en"]) {
    await switchLocale(lang);
    for (const width of [320,461]) {
      await page.setViewportSize({width,height:760});
      for (const mode of ["light","dark"]) {
        await setTheme(mode);
        await inspectViews(page,[lang,width,mode].join("-"));
      }
    }
  }
  await switchLocale("zh");
  await page.setViewportSize({width:340,height:880});
  await page.click("#advancedToggle");
  await page.selectOption("#rate", "1");
  await page.locator("#replay").click();
  assert.match(await page.locator("#event").innerText(),/#1 .*@coordinator → @api/);
  await page.locator("#event").getByText(/#2 /).waitFor();
  await page.locator("#goLive").click();
  assert.equal(await page.locator("#event").innerText(),"");
  await page.locator("#replay").click();
  await tab(page,"members");
  assert.equal(await page.locator("#event").textContent(),"");
  await page.locator("#tab-members").press("ArrowRight");
  const api = page.locator('#graph g[aria-label="@api"]');
  await api.press("Space");
  assert.equal(await api.getAttribute("aria-pressed"), "true");
  assert.equal(await api.evaluate(node => document.activeElement === node), true);
  await page.locator("#graph g").first().press("Enter");
  assert.equal(await page.locator("#graph g").first().evaluate(node => document.activeElement === node), true);
  assert.equal(await page.locator("#who").getByText("梳理跨端会话同步").count(), 0);
  await page.locator("#viewToggle").click();
  await page.locator("#tools").getByText(/最近 200 封/).waitFor();
  await page.locator("#viewToggle").click();
  await tab(page,"board");
  await page.getByRole("textbox", { name: "邮件正文" }).waitFor();
  const recipient = page.getByRole("combobox", { name: "收件人" });
  const body = page.locator("#body");
  const send = page.locator("#send");
  assert.equal(await recipient.inputValue(), "");
  assert.equal(await page.locator("#posts article").count(), 4);
  assert.match(await page.locator("#meta").innerText(), /已读取 4 封邮件/);
  assert.equal(await page.locator("#count").innerText(), "");
  assert.deepEqual(await page.locator("#posts article").evaluateAll(rows => rows.map(e=>e.dataset.seq)),["1","2","3","4"]);
  await body.fill("@api @all 无收件人");
  assert.equal(await send.isDisabled(), true);
  await page.locator("#form").evaluate(form => form.dispatchEvent(new Event("submit", {cancelable:true})));
  assert.equal(sent.length, 0);
  await body.fill("");
  await sidebarViews("detail");
  const apiAddress = await recipient.locator("option").filter({ hasText: "@api" }).getAttribute("value");
  assert.match(apiAddress, /^term_/);
  await recipient.selectOption(apiAddress);
  assert.equal(await send.isDisabled(), true);
  await body.fill("切换语言时保留草稿");
  const initialTime = await page.locator("article time").last().innerText();
  await switchLocale("de-DE");
  assert.equal(await page.locator("#recipient").inputValue(), apiAddress);
  assert.equal(await body.inputValue(), "切换语言时保留草稿");
  assert.equal(await page.locator("#title").innerText(), "梳理跨端会话同步");
  assert.match(await page.locator("article").last().innerText(), /需要确认会话迁移范围/);
  assert.match(await page.locator("article time").last().innerText(), /Queued/);
  assert.notEqual((await page.locator("article time").last().innerText()).split(" · ")[0], initialTime.split(" · ")[0]);
  await page.getByRole("textbox", {name:"Message body"}).waitFor();
  await sidebarViews("detail-en");
  await switchLocale("zh-CN");
  assert.equal(await recipient.inputValue(), apiAddress);
  assert.equal(await body.inputValue(), "切换语言时保留草稿");
  await body.fill("");
  longNames = true;
  await page.locator("#refresh").click();
  await page.getByText(/还没有邮件/).waitFor();
  assert.equal(await page.locator("#count").innerText(), "");
  assert.equal(await recipient.inputValue(), "");
  await tab(page,"network");
  for (const i of [1, 2]) {
    assert.match(await page.locator("#graph g").nth(i).textContent(), new RegExp("…000" + i));
    assert.ok((await page.locator("#roster .member").nth(i).textContent()).includes("same-prefix-member-0000" + i));
  }
  await page.setViewportSize({ width: 320, height: 520 });
  await capture(page, "long-names-empty-feed");
  await tab(page,"board");
  longNames = false;
  await page.locator("#refresh").click();
  await page.locator("article").first().waitFor();
  await recipient.selectOption("run:run-1");
  mockPost = () => { throw Error("收件人不可用"); };
  await body.fill("测试失败保留草稿");
  await send.click();
  await page.locator("#postStatus.warn").waitFor();
  assert.equal(await body.inputValue(), "测试失败保留草稿");
  assert.equal(sent.at(-1).target, "run:run-1");
  await capture(page, "send-error");
  await page.locator("#body").fill("");
  mockPost = () => pendingPost;
  await page.locator("#body").fill("帮助页往返");
  await page.locator("#send").click();
  await page.getByText(/正在发送给/).waitFor();
  await switchLocale("en");
  await page.getByText("Sending to @coordinator…").waitFor();
  assert.equal(await send.isDisabled(), true);
  await switchLocale("zh-CN");
  await help.click();
  await page.locator("#back").click();
  assert.equal(await page.locator("#send").isDisabled(), true);
  await capture(page, "sending-after-help");
  assert.equal(await recipient.isDisabled(), true);
  resumePost({ messageId: "m6", deliveries: [{target:"coordinator",state:"queued"}] });
  await page.getByText(/已向 @coordinator 发送/).waitFor();
  assert.equal(await page.locator("#body").inputValue(), "");
  mockPost = null;
  failView = true;
  await page.locator("#refresh").click();
  await page.locator("#notice").getByText(/加载失败/).waitFor();
  await capture(page, "refresh-error");
  assert.equal(await page.locator("#recipient").isDisabled(), true);
  assert.equal(await page.locator("#expand").isDisabled(), true);
  assert.equal(await page.locator("#posts article").count(), 4);
  const autoRefresh = new Promise(resolve => {
    holdView = async () => {
      resolve([await refresh.isDisabled(), await refresh.getAttribute("aria-busy"), await animation()]);
    };
  });
  failView = false;
  await page.locator("#notice").waitFor({ state: "hidden", timeout: 8000 });
  assert.deepEqual(await autoRefresh, [false, null, "none"]);
  assert.match(await page.locator("#postStatus").innerText(), /已向 @coordinator 发送/);
  await capture(page, "refresh-recovered");
  assert.equal(await page.locator("#expand").isEnabled(), true);
  assert.equal(await recipient.isEnabled(), true);
  assert.equal(await recipient.inputValue(), "");
  await recipient.selectOption("run:run-1");
  await page.setViewportSize({ width: 340, height: 880 });
  await tab(page,"members");
  await page.locator("#roster .member").nth(1).click();
  await page.getByRole("button", { name: "定位会话" }).click();
  assert.equal(await page.locator("#recipient").inputValue(), "run:run-1");
  await page.getByRole("button", { name: "设为收件人" }).click();
  assert.equal(await recipient.inputValue(), apiAddress);
  await body.fill("@review @all <b>test</b>");
  let releaseView;
  const held = new Promise(resolve => { releaseView = resolve; });
  const captured = new Promise(resolve => {
    holdView = () => { resolve(); return held; };
  });
  await page.locator("#refresh").click();
  await captured;
  assert.equal(await refresh.isDisabled(), true);
  assert.equal(await refresh.getAttribute("aria-busy"), "true");
  assert.equal(await animation(), "refresh-spin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await animation(), "none");
  assert.equal(await refresh.isDisabled(), true);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("#send").click();
  await page.locator("#postStatus").getByText(/已向 @api 发送/).waitFor();
  releaseView();
  await page.locator("article").getByText("@review @all <b>test</b>").waitFor({ timeout: 3000 });
  assert.equal(await refresh.isEnabled(), true);
  assert.equal(await animation(), "none");
  assert.equal(sent.at(-1).target, apiAddress);
  assert.equal(sent.at(-1).id, "run-1");
  assert.equal(sent.length, 3);
  assert.equal(await page.locator("article").last().locator("b").innerText(), "你 → @api");
  await tab(page,"network");
  assert.deepEqual(await page.locator("#graph path title").allTextContents().then(routes =>
    routes.filter(route => route.startsWith("你"))), ["你 → @api × 1"]);
  await tab(page,"board");
  assert.equal(await page.locator("article p b").count(), 0);
  assert.match(await page.locator("#postStatus").innerText(), /已入队/);
  assert.equal(await page.locator("#postStatus.warn").count(), 0);
  await sidebarViews("posted");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 340);
  if (process.env.SHOTS)
    await page.screenshot({ path: resolve(process.env.SHOTS, "sidebar.png"), fullPage: true });
  async function verifyIdentity(target, lang) {
    const who = lang === "zh" ? "你" : "You";
    await tab(target, "board");
    const message = target.locator('article[data-seq="5"]');
    assert.equal(await message.locator("b").innerText(), who + " → @api");
    assert.equal((await message.locator(".face").textContent()).trim(), "");
    assert.equal(await message.locator('.face svg[aria-hidden="true"]').count(), 1);
    await tab(target, "network");
    const self = target.locator('#graph g[data-member="you"]');
    assert.equal(await self.getAttribute("aria-label"), who);
    assert.equal(await self.locator(".label").textContent(), who);
    assert.equal(await self.locator(".initial").count(), 0);
    const icon = self.locator('svg[aria-hidden="true"]');
    assert.equal(await icon.evaluate(e => getComputedStyle(e).stroke === getComputedStyle(e).color), true);
    assert.ok((await icon.locator("circle").boundingBox()).width >= 6);
    await self.press(lang === "zh" ? "Space" : "Enter");
    assert.equal(await self.getAttribute("aria-pressed"), "true");
    assert.equal(await self.evaluate(e => e === document.activeElement), true);
    assert.equal(await target.locator("#who b").textContent(), who);
    assert.equal(await target.locator("#who button").count(), 0);
    assert.equal(await target.locator("#graph path title").filter({hasText:who + " → @api × 1"}).count(), 1);
  }
  for (const lang of ["zh", "en"]) {
    await switchLocale(lang);
    await verifyIdentity(page, lang);
    await sidebarViews("identity-" + lang);
    await page.locator("#replay").click();
    const event = page.locator("#event");
    await event.getByText(lang === "zh" ? /你 → @api/ : /You → @api/).waitFor({timeout:6500});
    await capture(page, "identity-replay-" + lang);
    await tab(page, "board");
    await sidebarViews("identity-board-" + lang);
  }
  await switchLocale("zh");
  await seed(2);
  await page.locator("#body").fill("私人草稿");
  late = true;
  await page.locator("#send").click();
  await page.locator("#back").click();
  failure = true;
  await page.locator(".run").nth(1).waitFor();
  await sidebarViews("runs");
  await page.getByText("第二组").click();
  await page.getByText(/view failed/).waitFor();
  await sidebarViews("error");
  failPost();
  late = false;
  await page.waitForTimeout(100);
  assert.ok((await page.locator("#notice").textContent()).includes("view failed"));
  assert.equal(await page.locator("#title").textContent(), "");
  assert.equal(await page.locator("#send").isDisabled(), true);
  assert.equal(await page.locator("#body").inputValue(), "");
  assert.equal(await page.locator("#detail").isVisible(), false);
  assert.equal(await page.locator("#recipient").inputValue(), "");
  failure = false;
  await page.locator("#refresh").click();
  await page.locator("#back").click();
  await page.getByText("梳理跨端会话同步", { exact: true }).first().click();
  await page.locator("#tasks .assignment").first().waitFor();
  release();
  await page.waitForTimeout(150);
  assert.equal(await page.locator("#run").textContent(), "run-1");
  assert.equal(await page.locator("#body").inputValue(), "");
  await page.locator("#back").click();
  await page.getByText("第二组").click();
  await tab(page,"board");
  await recipient.waitFor();
  assert.equal(await recipient.inputValue(), "");
  assert.equal(await recipient.locator("option[value=term_api]").count(), 0);
  await recipient.selectOption("term_other");
  await body.fill("第二组独立邮件");
  await send.click();
  await page.locator("article").getByText("第二组独立邮件").waitFor();
  assert.equal(sent.at(-1).id, "run-2");
  assert.equal(sent.at(-1).target, "term_other");
  await capture(page, "second-run");
  await page.locator("#back").click();
  await page.getByText("梳理跨端会话同步", { exact: true }).first().click();
  await tab(page,"board");
  await recipient.waitFor();
  assert.equal(await recipient.inputValue(), "");
  assert.equal(await page.locator("article").getByText("第二组独立邮件").count(), 0);
  async function setTheme(mode, target = page) {
    await target.evaluate((mode) => {
      const root = document.documentElement;
      root.className = mode;
      root.style.setProperty('--orca-font-sans', mode === 'light' ? 'Arial, sans-serif' : 'system-ui, sans-serif');
      root.style.setProperty('--orca-font-mono', 'Menlo, monospace');
      root.style.setProperty('--orca-background', mode === 'light' ? '#fafafa' : '#181818');
      root.style.setProperty('--orca-primary', mode === 'light' ? '#123456' : '#abcdef');
      return window.theme();
    }, mode);
  }
  async function checkTheme(target, mode) {
    for (const selector of ['body', '#query', '#order', '#recipient', '#body'])
      assert.equal(await target.locator(selector).evaluate(e => getComputedStyle(e).fontFamily),
        mode === 'light' ? 'Arial, sans-serif' : 'system-ui, sans-serif');
    assert.equal(await target.locator('#sample').evaluate(e => getComputedStyle(e).fontFamily), 'Menlo, monospace');
    assert.equal(await target.locator('html').evaluate(e => getComputedStyle(e).colorScheme), mode);
    assert.equal(await target.locator('body').evaluate(e => getComputedStyle(e).backgroundColor),
      mode === 'light' ? 'rgb(250, 250, 250)' : 'rgb(24, 24, 24)');
    assert.equal(await target.locator('#send').evaluate(e => getComputedStyle(e).backgroundColor),
      mode === 'light' ? 'rgb(18, 52, 86)' : 'rgb(171, 205, 239)');
  }
  await setTheme('light');
  await checkTheme(page, 'light');
  await page.locator("#expand").click();
  await page.waitForFunction(() => !document.querySelector("#expand").hasAttribute("aria-busy"));
  const launch = calls().findLast((a) => a[0] === "file" && a[1] === "open");
  assert.equal(launch[2], ".agent-swarm/run-1.swarm");
  assert.ok(launch.includes("folder:fixture") && launch.includes("--focus"));
  const split = await openEditor("run-1");
  await setTheme("light", split);
  await inspectViews(split,"zh-wide-light");
  await verifyIdentity(split,"zh");
  await split.locator("#graph g").first().waitFor();
  assert.equal(await split.locator("#graph g").count(), 4);
  await checkTheme(split, "light");
  await capture(split, "split-light");
  await setTheme("dark");
  await checkTheme(page, "dark");
  await setTheme("dark", split);
  await checkTheme(split, "dark");
  await capture(split, "split-dark");
  await inspectViews(split,"zh-wide-dark");
  await tab(split,"board");
  await split.locator("#recipient").selectOption(apiAddress);
  await split.locator("#body").fill("split draft");
  await switchLocale("en-GB");
  await split.locator('html[lang="en"]').waitFor();
  assert.equal(await split.locator("#recipient").inputValue(), apiAddress);
  assert.equal(await split.locator("#body").inputValue(), "split draft");
  edit(data => { data.live = { terminals: ["api"] }; });
  await reload();
  await split.evaluate(() => refresh());
  await split.locator("#availability").getByText(/Coordinator unavailable/).waitFor();
  assert.equal(await page.locator("#expand").isDisabled(), true);
  assert.equal(await split.locator("#recipient").inputValue(), apiAddress);
  assert.equal(await split.locator("#send").isEnabled(), true);
  // Playwright retargets option state checks to the select, which is still usable for @api.
  assert.ok(await split.locator("#recipient option[value='run:run-1']").evaluate(option => option.matches(":disabled")));
  await tab(page, "members");
  assert.match(await page.locator("#roster .status").first().innerText(), /Offline/);
  await page.locator("#roster .member").first().click();
  assert.equal(await page.locator("#roster .profile button").count(), 0);
  await capture(page, "offline-members");
  edit(data => { data.live = { agent: { api: { orcaSessionId: "new-session" } } }; });
  await split.evaluate(() => refresh());
  await split.locator("#recipientNotice").waitFor();
  assert.equal(await split.locator("#recipient").inputValue(), "");
  assert.equal(await split.locator("#send").isDisabled(), true);
  assert.equal(await split.locator("#body").inputValue(), "split draft");
  edit(data => { data.live = { terminals: [] }; });
  await split.evaluate(() => refresh());
  await split.locator("#availability").getByText(/All members offline/).waitFor();
  assert.equal(await split.locator("#posts article").count(), 5);
  assert.equal(await split.locator("#recipient").isDisabled(), true);
  await capture(split, "offline-split");
  edit(data => { data.live = { failure: "terminal list" }; });
  await reload();
  await page.locator("#roster .status").first().getByText("Unknown").waitFor();
  edit(data => { delete data.live; });
  await reload();
  await split.evaluate(() => refresh());
  await split.locator("#availability").waitFor({ state: "hidden" });
  assert.equal(await split.locator("#recipient").inputValue(), "");
  assert.equal(await split.locator("#body").inputValue(), "split draft");
  await split.locator("#recipient").selectOption(apiAddress);
  await tab(page, "board");
  await capture(split, "split-en-dark");
  await inspectViews(split,"en-wide-dark");
  await verifyIdentity(split,"en");
  await capture(split, "identity-split-en");
  await setTheme("light");
  await setTheme("light", split);
  await inspectViews(split,"en-wide-light");
  await tab(split,"board");
  editorFail = true;
  await split.locator("#refresh").click();
  await split.getByText(/Connection lost/).waitFor();
  editorFail = false;
  await capture(split, "split-en-error");
  await switchLocale("zh-Hans");
  await split.locator('html[lang="zh-CN"]').waitFor();
  await split.locator("#recipient").selectOption("");
  editorFail = true;
  await split.locator("#refresh").click();
  await split.getByText(/连接中断/).waitFor();
  editorFail = false;
  await split.locator("#notice").waitFor({ state: "hidden", timeout: 8000 });
  assert.equal(await split.locator(".feed article").count(), 5);
  assert.equal(await split.locator("#recipient").inputValue(), "");
  await split.locator("#recipient").selectOption("run:run-1");
  await split.locator("#body").fill("@api 仅发主控");
  await split.locator("#send").click();
  await split.getByText("@api 仅发主控").waitFor();
  assert.equal(await split.locator("article").last().locator("b").innerText(), "你 → @coordinator");
  const deliveries = calls().filter(a => a[0] === "orchestration" && a[1] === "send");
  assert.deepEqual(deliveries.map(a => [a[a.indexOf("--run") + 1], a[a.indexOf("--to") + 1]]),
    [["run-1", "term_api"], ["run-2", "term_other"], ["run-1", "run:run-1"]]);
  assert.equal(await split.evaluate(() => document.documentElement.scrollWidth), 980);
  if (process.env.SHOTS)
    await split.screenshot({ path: resolve(process.env.SHOTS, "split.png"), fullPage: true });
  await split.close();
  const other = "plugin:other.agent-swarm";
  edit(data => data.mail["run-1"].push(mail("run-1", 7, other, "term_api", "另一安装的邮件")));
  await reload();
  for (const lang of ["en", "zh"]) {
    await switchLocale(lang);
    await verifyIdentity(page, lang);
    assert.equal(await page.locator("#routes p").textContent(), other + " → @api × 1");
    await tab(page, "board");
    const external = page.locator('article[data-seq="7"]');
    assert.equal(await external.locator("b").innerText(), other + " → @api");
    assert.equal(await external.locator(".face svg").count(), 0);
  }
  await recipient.selectOption(apiAddress);
  await body.fill("等待确认收件人");
  const feed = page.locator("#posts");
  const atBottom = () => feed.evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight < 3);
  edit(data => {
    const rows = data.mail["run-1"];
    for (let seq = 8; seq <= 48; seq++)
      rows.push(mail("run-1", seq, "term_api", "term_review", "检查记录 " + seq));
    rows.push({...mail("run-1",49,"term_api","run:run-1","已核对"), subject:"[done] api"});
    rows.push({...mail("run-1",50,"term_review","run:run-1","等待确认"), subject:"[blocked] review"});
  });
  await refresh.click();
  await feed.locator('[data-seq="50"]').waitFor();
  assert.ok(await atBottom());
  await feed.evaluate(e => e.scrollTop = 720);
  const anchor = feed.locator('[data-seq="20"]');
  const before = (await anchor.boundingBox()).y;
  await tab(page,"overview");
  assert.match(await page.locator("#summary").innerText(), /1\/2.*受阻 1/s);
  assert.equal(await page.locator("#segments .done").count(), 1);
  await tab(page,"board");
  assert.equal(await recipient.inputValue(), apiAddress);
  assert.equal(await body.inputValue(), "等待确认收件人");
  assert.equal((await anchor.boundingBox()).y, before);
  edit(data => data.mail["run-1"].push(mail("run-1",51,"term_api","term_review","补充数据")));
  await refresh.click();
  await feed.locator('[data-seq="51"]').waitFor();
  assert.ok(Math.abs((await anchor.boundingBox()).y - before) <= 1);
  assert.equal(await atBottom(), false);
  await page.locator("#older").click();
  await feed.locator('[data-seq="1"]').waitFor();
  assert.ok(Math.abs((await anchor.boundingBox()).y - before) <= 1);
  assert.equal(await feed.locator("article").count(), 51);
  assert.equal(await page.locator("#older").isVisible(), false);
  const filter = page.locator("#mailMember"), tag = page.locator("#mailTag"), mailQuery = page.locator("#mailSearch");
  await page.locator("#mailToggle").click();
  await filter.selectOption("api");
  await tag.selectOption("assignment");
  assert.equal(await feed.locator("article").getAttribute("data-seq"), "1");
  await mailQuery.fill("不存在的内容");
  await feed.getByText(/没有匹配项/).waitFor();
  await mailQuery.fill("会话接口");
  await switchLocale("en");
  assert.equal(await feed.locator("article").getAttribute("data-seq"), "1");
  assert.equal(await body.inputValue(), "等待确认收件人");
  await switchLocale("zh");
  await capture(page, "mail-history");
  await mailQuery.fill("");
  await tag.selectOption("");
  await filter.selectOption("");
  edit(data => {
    data.failAbove = 200;
    for (let seq = 52; seq <= 251; seq++)
      data.mail["run-1"].push(mail("run-1", seq, "term_api", "run:run-1", "历史邮件 " + seq));
  });
  await page.locator("#refresh").click();
  await page.locator("#detailError").getByText(/历史/).waitFor();
  assert.equal(await recipient.inputValue(), "");
  assert.deepEqual(await recipient.locator("option").evaluateAll(options => options.map(o => o.value)),
    ["", "run:run-1"]);
  assert.equal(await send.isDisabled(), true);
  assert.equal(await body.inputValue(), "等待确认收件人");
  assert.equal(await page.locator("#posts article").count(), 40);
  assert.equal(await page.locator("#posts article").last().locator("p").last().innerText(), "历史邮件 251");
  for (const lang of ["zh", "en"]) {
    const zh = lang === "zh";
    if (!zh) {
      await switchLocale("en");
      await page.getByText(/Mail history is incomplete/).waitFor();
    }
    const counts = zh ? "参与者数量未知 · 已读取 200 封邮件" : "Participants unknown · 200 messages loaded";
    for (const view of views) {
      await tab(page, view);
      assert.ok((await page.locator("#meta").innerText()).startsWith(counts));
      if (view === "overview") {
        assert.equal(await page.locator("#segments i").count(), 0);
        assert.match(await page.locator("#summary").innerText(), zh ? /历史不完整/ : /Progress unavailable/);
      } else if (view === "members") {
        const totals = page.locator("#roster .total");
        assert.ok(await totals.count() > 0);
        for (const total of await totals.all()) {
          assert.equal(await total.textContent(), "—");
          assert.equal(await total.getAttribute("aria-label"), zh ? "收发数未知" : "Sent and received counts unknown");
        }
      } else if (view === "network") {
        if (!await page.locator("#routes details").evaluate(e => e.open))
          await page.locator("#routes summary").click();
        await page.getByText("term_api → @coordinator × 200").waitFor();
        await capture(page, zh ? "incomplete-history" : "incomplete-history-en");
      }
    }
    await page.locator("#back").click();
    const run = page.locator('[data-run="run-1"]');
    await run.waitFor();
    assert.equal(await run.locator(".runMeta small").first().textContent(), counts);
    if (zh) {
      await run.click();
      await page.locator("#detailError").getByText(/历史/).waitFor();
    }
  }
  // A relay shares its carrier's sequence, never the identity of a mail event.
  const summary = "先核对离线地图的覆盖范围，再检查断点续传。";
  const assignment = "核对新增路线是否全部包含在离线包中。";
  const marker = "agent-swarm:directive " + JSON.stringify({id:"ridge",summary}) + "\n";
  seed(4);
  edit(data => {
    data.runs.at(-1).objective = "[orca-swarm] 离线地图 · 山脊步道更新";
    data.mail["run-4"] = [mail("run-4",1,"term_original","term_api",marker + assignment,"api")];
  });
  await reload();
  await page.locator('[data-run="run-4"]').click();
  await tab(page,"network");
  const node = page.locator('#graph g[data-member="you"]');
  await node.press("Space");
  assert.doesNotMatch(await page.locator("#who").innerText(), /sent from this installation/i);
  assert.equal(await page.locator("#graph .relay").count(), 1);
  await tab(page,"board");
  const relay = page.locator("#posts .directive");
  const linked = page.locator(".directive + article");
  assert.equal(await linked.getAttribute("data-seq"), "1");
  assert.equal(await linked.locator("p").last().innerText(), assignment);
  assert.equal(await relay.locator("p").textContent(), summary);
  assert.equal(await page.locator("#posts article").count(), 1);
  const actualSender = deliveries[0][deliveries[0].indexOf("--from") + 1];
  assert.match(actualSender, /^plugin:/);
  edit(data => data.mail["run-4"].push(
    mail("run-4",2,actualSender,"run:run-4","请同时检查夜间模式。"),
    mail("run-4",3,"term_original","term_review",marker + "验证地图下载中断后能否继续。","review"),
  ));
  await reload();
  for (const lang of ["zh","en"]) {
    const zh = lang === "zh";
    await switchLocale(lang);
    const label = zh ? "你 · 主控转述" : "You · Relayed by coordinator";
    await tab(page,"board");
    assert.ok((await relay.getAttribute("aria-label")).includes(label));
    assert.match(await relay.innerText(), zh ? /未经身份认证/ : /Identity unverified/);
    assert.equal(await page.locator("#posts article").count(), 3);
    assert.equal(await relay.count(), 1);
    assert.doesNotMatch(await page.locator("#posts").innerText(), /agent-swarm:directive/);
    assert.deepEqual(await page.locator("#posts [data-event]").evaluateAll(rows => rows.map(e=>e.dataset.event)),
      ["relay:ridge", "mail:1", "mail:2", "mail:3"]);
    await page.locator("#posts").evaluate(e => e.scrollTop = 0);
    await sidebarViews("relay-board-" + lang);
    await tab(page,"network");
    const dashed = page.locator("#graph .relay");
    const solid = page.locator('#graph .route:not(.relay)').filter({hasText:zh ? "你 → @coordinator" : "You → @coordinator"});
    assert.ok((await dashed.getAttribute("aria-label")).includes(label));
    assert.notEqual(await dashed.getAttribute("d"), await solid.getAttribute("d"));
    assert.notEqual(await dashed.getAttribute("stroke-dasharray"), "none");
    assert.equal(await solid.getAttribute("stroke-dasharray"), "none");
    await page.locator("#relays summary").press("Enter");
    assert.equal(await page.locator("#relayList p").innerText(), summary);
    await sidebarViews("relay-graph-" + lang);
    await page.locator("#relays summary").press("Enter");
    await page.locator("#replay").click();
    assert.ok((await page.locator("#event").innerText()).includes(label));
    assert.equal(await dashed.getAttribute("opacity"), "1");
    assert.notEqual(await solid.getAttribute("opacity"), "1");
    await capture(page, "relay-replay-" + lang);
    await page.locator("#event").getByText(/@coordinator → @api/).waitFor();
    await page.locator("#event").getByText(zh ? /你 → @coordinator/ : /You → @coordinator/).waitFor();
    assert.notEqual(await dashed.getAttribute("opacity"), "1");
    assert.equal(await solid.getAttribute("opacity"), "1");
    if (await page.isHidden("#advanced")) await page.click("#advancedToggle");
    await page.locator("#goLive").click();
  }
  edit(data => {
    for (let seq = 4; seq <= 42; seq++)
      data.mail["run-4"].push(mail("run-4",seq,"term_api","term_review","进度 " + seq));
  });
  await reload();
  assert.equal(await page.locator("#posts article").count(), 40);
  assert.equal(await relay.count(), 0);
  assert.equal(await page.locator("#graph .relay").count(), 1);
  await page.locator("#expand").click();
  await page.waitForFunction(() => !document.querySelector("#expand").hasAttribute("aria-busy"));
  const historyPane = await openEditor("run-4");
  await tab(historyPane, "board");
  await historyPane.locator("#mailSearch").fill("山脊");
  assert.equal(await historyPane.locator("article").count(), 0);
  await historyPane.locator("#mailSearch").fill("断点续传。");
  await historyPane.locator("#older").click();
  await historyPane.locator("#posts .directive").waitFor();
  assert.equal(await historyPane.locator("#posts .directive p").textContent(), summary);
  assert.equal(await historyPane.locator("article").getAttribute("data-seq"), "1");
  await historyPane.close();
  edit(data => {
    for (const row of data.mail["run-4"]) row.body = row.body.replace(marker, "");
  });
  await reload();
  assert.equal(await page.locator("#relays").isVisible(), false);
  assert.equal(await page.locator("#graph .relay").count(), 0);
  assert.equal(await relay.count(), 0);
  edit(data => data.mail["run-4"].push(
    {...mail("run-4",43,"term_api","run:run-4","覆盖范围已确认"), subject:"[done] [task:1] api"},
    mail("run-4",44,"term_original","term_api","联调夜间模式"),
    {...mail("run-4",45,"term_api","run:run-4","请选择联调环境"), subject:"[blocked] [decision] [task:44] api"},
    {...mail("run-4",46,"term_review","run:run-4","请批准读取样本"), subject:"[blocked] [approval] [task:3] review"},
  ));
  await switchLocale("zh");
  await reload();
  await tab(page,"overview");
  await page.locator("#attention").getByText("待决定").waitFor();
  assert.match(await page.locator("#attention").innerText(), /待审批.*请批准读取样本/s);
  assert.match(await page.locator("#summary").innerText(), /1\/3.*受阻 2/s);
  assert.equal(await page.locator("#tasks .assignment").filter({hasText:"@api"}).count(), 2);
  await capture(page,"task-attention");
  await page.locator("#attention button").first().click();
  await page.waitForFunction(() => !document.querySelector("#attention button").disabled);
  assert.ok(calls().some(args => args[1] === "switch" && args.includes("term_api")));
  await tab(page,"board");
  await page.locator("#mailToggle").click();
  await tag.selectOption("approval");
  assert.equal(await feed.locator("article").getAttribute("data-seq"), "46");
  edit(data => {
    for (let seq = 47; seq <= 87; seq++)
      data.mail["run-4"].push(mail("run-4",seq,"term_original","term_api","后续任务 " + seq));
  });
  await reload();
  await tab(page,"overview");
  await page.locator("#olderTasks").click();
  await page.locator("#tasks .done .taskLine").click();
  await page.locator("#tasks .done .taskBody").getByText("覆盖范围已确认").waitFor();
  assert.equal(await page.locator("#tasks .assignment").count(), 44);
  assert.equal(await page.locator("#tasks .assignment.blocked").count(), 1);
  assert.equal(await page.locator("#attention .decision").count(), 0);
  assert.equal(await page.locator("#attention .approval").count(), 1);
  await page.locator("#back").click();
  await page.locator('[data-run="run-1"]').click();
  await tab(page,"board");
  assert.equal(await tag.inputValue(), "");
  assert.deepEqual(errors, []);
  console.log(
    "PASS directives/self-identity/other-installation/dates/archive/restart/restore/storage-errors/filtering/IME/order/focus-return/typography/four-views/replay/progress/scroll-anchor/locale/fallback/full-tab-locale/empty/help/skill-install-copy/list/detail/focus/native-mail/explicit-recipient/escape/failed-switch/stale-response/draft/full-tab",
  );
} finally {
  await browser.close();
  deactivate();
  clean();
}
