// Optional browser smoke test. Use an existing Playwright and a disposable Chromium profile.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { seed, calls, clean, edit, mail } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  let request;
  activate({ panels: { handle: (_, fn) => (request = fn) } });
  const page = await browser.newPage({ viewport: { width: 340, height: 880 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  async function capture(target, name) {
    const { width } = target.viewportSize();
    assert.equal(await target.evaluate(() => document.documentElement.scrollWidth), width);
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
    await page.waitForFunction(() => loading === -1);
  }
  await page.goto(panelUrl);
  await page.locator("#home h2").waitFor();
  assert.equal(await page.title(), "Agent Swarm · 关系网");
  assert.equal(await page.locator("#heading").innerText(), "Swarm");
  assert.doesNotMatch(await page.locator("#home").innerText(), /0 个蜂巢/);
  assert.equal(await page.locator("#home h2").innerText(), "还没有蜂巢");
  assert.match(await page.locator("#home p").innerText(), /右上角.*帮助/);
  assert.equal(await page.locator("#home button, #home a, #home code, #home [role=status]").count(), 0);
  const copy = page.getByRole("button", { name: "复制启动示例" });
  const help = page.getByRole("button", { name: "帮助", exact: true });
  const refresh = page.getByRole("button", { name: "刷新", exact: true });
  const refreshIcon = refresh.locator('svg[aria-hidden="true"]');
  const animation = () => refreshIcon.evaluate(svg => getComputedStyle(svg).animationName);
  assert.equal(await refresh.getAttribute("title"), "刷新");
  assert.equal(await refresh.innerText(), "");
  assert.deepEqual(await refresh.evaluate(b => [b.offsetWidth, b.offsetHeight]), [34, 34]);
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
      await page.locator("#installCommand").waitFor();
      assert.equal(await page.locator("#installCommand").innerText(), command);
      const prompt = await page.locator("#installPrompt").innerText();
      checkSourcePrompt(prompt);
      for (const phrase of ["当前客户端", "作者仓库", "版本标签", "目录镜像", "多份", "问我", "不猜",
        "同名冲突", "不覆盖", "核验", "不要启动蜂巢"]) assert.ok(prompt.includes(phrase), phrase);
      assert.match(await page.locator("#sourceHint").innerText(), /local\.agent-swarm v0\.1\.0/);
      await checkLayout("help");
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
    await page.locator("#installCommand").waitFor();
    assert.equal(await page.locator("#installCommand").textContent(),
      "npx skills add '" + folder + "' --skill agent-swarm -g --copy");
    assert.match(await page.locator("#sourceHint").innerText(), /demo\.agent-swarm/);
    await page.locator("#back").click();
  }
  // Exercise the real worker without putting the local path in screenshots.
  skillSource = await request({ action: "skillSource" });
  await help.click();
  await page.locator("#installCommand").waitFor();
  const installed = await page.locator("#installCommand").textContent();
  assert.ok(installed.includes(resolve("skills/agent-swarm").replaceAll("'",
    process.platform === "win32" ? "''" : "'\"'\"'")));
  assert.ok(installed.endsWith(" --skill agent-swarm -g --copy"));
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
  await page.getByText("1 个蜂巢 · 最近动态").waitFor();
  await sidebarViews("list");
  await switchLocale("en-US");
  await page.getByText("1 swarm · Recent activity").waitFor();
  await sidebarViews("list-en");
  await switchLocale("zh");
  await page.locator(".run").click();
  const api = page.locator('#graph g[aria-label="@api"]');
  await api.press("Space");
  assert.equal(await api.getAttribute("aria-pressed"), "true");
  assert.equal(await api.evaluate(node => document.activeElement === node), true);
  await page.locator("#graph g").first().press("Enter");
  assert.equal(await page.locator("#graph g").first().evaluate(node => document.activeElement === node), true);
  assert.equal(await page.locator("#who").getByText("梳理跨端会话同步").count(), 0);
  await page.getByRole("textbox", { name: "邮件正文" }).waitFor();
  const recipient = page.getByRole("combobox", { name: "收件人" });
  const body = page.locator("#body");
  const send = page.locator("#send");
  assert.equal(await recipient.inputValue(), "");
  assert.equal(await page.locator("#posts article").count(), 4);
  assert.match(await page.locator("#count").innerText(), /最近 40 封/);
  await page.locator("#detail").getByText(/最近 200 封/).waitFor();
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
  const initialTime = await page.locator("article time").first().innerText();
  await switchLocale("de-DE");
  assert.equal(await page.locator("#recipient").inputValue(), apiAddress);
  assert.equal(await body.inputValue(), "切换语言时保留草稿");
  assert.equal(await page.locator("#title").innerText(), "梳理跨端会话同步");
  assert.match(await page.locator("article").first().innerText(), /需要确认会话迁移范围/);
  assert.match(await page.locator("article time").first().innerText(), /Queued/);
  assert.notEqual((await page.locator("article time").first().innerText()).split(" · ")[0], initialTime.split(" · ")[0]);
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
  for (const i of [1, 2]) {
    assert.match(await page.locator("#graph g").nth(i).textContent(), new RegExp("…000" + i));
    assert.ok((await page.locator("#roster button").nth(i).innerText()).includes("same-prefix-member-0000" + i));
  }
  await page.setViewportSize({ width: 320, height: 520 });
  await capture(page, "long-names-empty-feed");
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
  await page.setViewportSize({ width: 340, height: 880 });
  await page.locator("#roster button").nth(1).click();
  await page.getByRole("button", { name: "定位会话" }).click();
  assert.equal(await recipient.inputValue(), "run:run-1");
  await page.getByText("设为收件人", { exact: true }).click();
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
  assert.equal(await page.locator("article").first().locator("b").innerText(), "面板 → @api");
  assert.deepEqual(await page.locator("#graph path title").allTextContents().then(routes =>
    routes.filter(route => route.startsWith("面板"))), ["面板 → @api × 1"]);
  assert.equal(await page.locator("article p b").count(), 0);
  assert.match(await page.locator("#postStatus").innerText(), /已入队/);
  assert.equal(await page.locator("#postStatus.warn").count(), 0);
  await sidebarViews("posted");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 340);
  if (process.env.SHOTS)
    await page.screenshot({ path: resolve(process.env.SHOTS, "sidebar.png"), fullPage: true });
  await seed(2);
  await page.locator("#body").fill("私人草稿");
  late = true;
  await page.locator("#send").click();
  await page.locator("#back").click();
  failure = true;
  await page.getByText("2 个蜂巢 · 最近动态").waitFor();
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
  await page.locator("#graph g").first().waitFor();
  release();
  await page.waitForTimeout(150);
  assert.equal(await page.locator("#run").textContent(), "run-1");
  assert.equal(await page.locator("#body").inputValue(), "");
  await page.locator("#back").click();
  await page.getByText("第二组").click();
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
  await recipient.waitFor();
  assert.equal(await recipient.inputValue(), "");
  assert.equal(await page.locator("article").getByText("第二组独立邮件").count(), 0);
  async function setTheme(mode) {
    await page.evaluate((mode) => {
      const root = document.documentElement;
      root.className = mode;
      root.style.setProperty('--orca-background', mode === 'light' ? '#fafafa' : '#181818');
      root.style.setProperty('--orca-primary', mode === 'light' ? '#123456' : '#abcdef');
      return window.theme();
    }, mode);
  }
  async function checkTheme(target, mode) {
    assert.equal(await target.locator('html').evaluate(e => getComputedStyle(e).colorScheme), mode);
    assert.equal(await target.locator('body').evaluate(e => getComputedStyle(e).backgroundColor),
      mode === 'light' ? 'rgb(250, 250, 250)' : 'rgb(24, 24, 24)');
    assert.equal(await target.locator('#send').evaluate(e => getComputedStyle(e).backgroundColor),
      mode === 'light' ? 'rgb(18, 52, 86)' : 'rgb(171, 205, 239)');
  }
  await setTheme('light');
  await checkTheme(page, 'light');
  await page.locator("#split").click();
  await page.waitForTimeout(300);
  const args = calls().find((a) => a[0] === "browser");
  assert.ok(args.includes("right") && args.includes("folder:fixture"));
  const split = await browser.newPage({ viewport: { width: 980, height: 740 } });
  split.on("pageerror", (e) => errors.push(e.message));
  await split.goto(args[args.indexOf("--url") + 1]);
  await split.locator("#graph g").first().waitFor();
  assert.equal(await split.locator("#graph g").count(), 4);
  await checkTheme(split, "light");
  await capture(split, "split-light");
  await setTheme("dark");
  await checkTheme(page, "dark");
  await split.locator("#refresh").click();
  await split.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === "dark");
  await checkTheme(split, "dark");
  await capture(split, "split-dark");
  await split.locator("#recipient").selectOption(apiAddress);
  await split.locator("#body").fill("split draft");
  await switchLocale("en-GB");
  await split.locator("#refresh").click();
  await split.locator('html[lang="en"]').waitFor();
  assert.equal(await split.locator("#recipient").inputValue(), apiAddress);
  assert.equal(await split.locator("#body").inputValue(), "split draft");
  await capture(split, "split-en-dark");
  await split.route("**/board", route => route.abort(), { times: 1 });
  await split.locator("#refresh").click();
  await split.getByText(/Connection lost/).waitFor();
  await capture(split, "split-en-error");
  await switchLocale("zh-Hans");
  await split.locator("#refresh").click();
  await split.locator('html[lang="zh-CN"]').waitFor();
  await split.locator("#recipient").selectOption("");
  await split.route("**/board", route => route.abort(), { times: 1 });
  await split.locator("#refresh").click();
  await split.getByText(/连接中断/).waitFor();
  await split.locator("#notice").waitFor({ state: "hidden", timeout: 8000 });
  assert.equal(await split.locator(".feed article").count(), 5);
  assert.equal(await split.locator("#recipient").inputValue(), "");
  await split.locator("#recipient").selectOption("run:run-1");
  await split.locator("#body").fill("@api 仅发主控");
  await split.locator("#send").click();
  await split.getByText("@api 仅发主控").waitFor();
  assert.equal(await split.locator("article").first().locator("b").innerText(), "面板 → @coordinator");
  const deliveries = calls().filter(a => a[0] === "orchestration" && a[1] === "send");
  assert.deepEqual(deliveries.map(a => [a[a.indexOf("--run") + 1], a[a.indexOf("--to") + 1]]),
    [["run-1", "term_api"], ["run-2", "term_other"], ["run-1", "run:run-1"]]);
  assert.equal(await split.evaluate(() => document.documentElement.scrollWidth), 980);
  if (process.env.SHOTS)
    await split.screenshot({ path: resolve(process.env.SHOTS, "split.png"), fullPage: true });
  await split.close();
  await recipient.selectOption(apiAddress);
  await body.fill("等待确认收件人");
  edit(data => {
    data.failAbove = 200;
    for (let seq = 7; seq <= 206; seq++)
      data.mail["run-1"].push(mail("run-1", seq, "term_api", "run:run-1", "历史邮件 " + seq));
  });
  await page.locator("#refresh").click();
  await page.locator("#graph .warn").waitFor();
  assert.equal(await recipient.inputValue(), "");
  assert.deepEqual(await recipient.locator("option").evaluateAll(options => options.map(o => o.value)),
    ["", "run:run-1"]);
  assert.equal(await send.isDisabled(), true);
  assert.equal(await body.inputValue(), "等待确认收件人");
  assert.equal(await page.locator("#posts article").count(), 40);
  assert.equal(await page.locator("#posts article").first().locator("p").last().innerText(), "历史邮件 206");
  await page.locator("#graph summary").click();
  await page.getByText("term_api → @coordinator × 200").waitFor();
  await capture(page, "incomplete-history");
  await switchLocale("en");
  await page.getByText(/Mail history is incomplete/).waitFor();
  await capture(page, "incomplete-history-en");
  assert.deepEqual(errors, []);
  console.log(
    "PASS locale/fallback/split-locale/empty/help/skill-install-copy/list/detail/focus/native-mail/explicit-recipient/escape/failed-switch/stale-response/draft/split",
  );
} finally {
  await browser.close();
  deactivate();
  clean();
}
