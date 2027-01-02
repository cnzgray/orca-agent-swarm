// Optional smoke test with the same disposable browser setup as test/ui.mjs.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { seed, clean, calls } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const id = seed();
  let request;
  activate({ panels: { handle: (_, fn) => { request = fn; } }, storage: { keys: async () => [] } });
  const data = await request({ action: "view", id });
  const { name, address: target, binding } = data.members.find(m => m.name === "review");
  const listed = await request({ action: "list" });
  const row = {
    ...listed.rows[0],
    archived: true, title: "X".repeat(100), participantCount: 3, size: 1,
    alerts: [
      { name, target, binding, kind: "approval", seq: 3 },
      { name, target, binding, kind: "decision", seq: 4 },
      { name: "api", kind: "unknown" },
    ],
  };
  const list = { rows: [row], projects: listed.projects, defaultScope: listed.defaultScope };
  for (const locale of ["en", "zh-CN"]) {
    const page = await browser.newPage({ viewport: { width: 285, height: 600 } });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const history = { ...data, participantCount: 3, size: 1, coordinatorUnbound: true,
      members: [{ ...data.members[0], binding: null, presence: "unbound" }] };
    await page.exposeFunction("bridge", (_, params) =>
      params.action === "list" ? list : params.action === "view" ? history : request(params));
    await page.addInitScript(locale => {
      window.orca = { locale, plugin: { request: window.bridge } };
    }, locale);
    await page.goto(new URL("../panel.html", import.meta.url).href);
    await page.locator("#archived").click();
    const count = locale === "en" ? /3 participants/ : /3 位参与者/;
    assert.match(await page.locator(".runMeta").innerText(), count);
    await page.locator("#alertCount").click();
    await page.locator("#alertItems .alertRun").first().waitFor();
    assert.match(await page.locator("#alertCount").innerText(), /2.*1/);
    assert.equal(await page.locator("#alertItems > div").count(), 3);
    assert.equal(await page.locator("#alertItems > div").first().locator(".row button").count(), 1);
    assert.equal(await page.locator("#alertItems").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    const source = page.locator(".alertRun").first();
    assert.ok((await source.getAttribute("aria-label")).includes(row.title + " · " + row.id));
    if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/alerts-" + locale + ".png"});
    const focus = page.locator("#alertItems .row button").first();
    await focus.click();
    await page.waitForFunction(() => !document.querySelector("#alertItems .row button").disabled);
    assert.equal(calls().at(-1)[1], "switch");
    await page.evaluate(() => { window.openMail = params => { window.linked = params; }; });
    await page.locator("#alertItems").getByText(/#4/).click();
    await page.waitForFunction(() => window.linked);
    assert.deepEqual(await page.evaluate(() => window.linked), { seq: 4, name });
    assert.match(await page.locator("#meta").innerText(), count);
    assert.match(await page.locator("#meta").innerText(), locale === "en" ? /Unbound · Read only/ : /主控已解绑 · 只读/);
    assert.ok(await page.locator("#availability").isHidden());
    assert.deepEqual(errors, []);
    await page.close();
  }
  const url = new URL("../panel.html", import.meta.url);
  const view = { ...data, errors: [], members: [
    { ...data.members[0], state: "done", presence: "online", binding: "verified" },
    ...data.members.slice(1),
  ] };
  for (const locale of ["zh-CN", "en"]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [], writes = [];
    page.on("pageerror", e => errors.push(e.message));
    let prefs = { enabled: false }, hold, fail = false, stale;
    await page.exposeFunction("bridge", async (_, p) => {
      if (p.action === "list") return list;
      if (p.action === "view") {
        const snapshot = { ...view, id:p.id, members:[{...view.members[0],address:"run:" + p.id}, ...view.members.slice(1)], patrol:p.id === id ? prefs : { enabled:false } };
        if (stale) await stale;
        return snapshot;
      }
      if (p.action !== "patrol") return [];
      writes.push(p);
      if (hold) await hold;
      if (fail) throw Error("denied");
      prefs = { enabled:p.enabled };
      return p.enabled;
    });
    await page.addInitScript(locale => {
      window.orca = { locale, plugin: { request: window.bridge } };
    }, locale);
    await page.goto(url.href);
    await page.evaluate(id => navigate(id), id);
    const toggle = page.locator("#patrolEnabled");
    const title = page.locator("#patrolTitle");
    const refresh = () => page.evaluate(() => refresh());
    await title.click();
    assert.ok(!await toggle.isChecked());
    assert.match(await page.innerText("#patrolNote"), /消耗额度|credits/);
    assert.match(await page.innerText("#patrolNote"), /不附邮件正文|No mail content/);
    for (const width of [280,320,461]) for (const mode of ["light","dark"]) {
      await page.setViewportSize({width,height:740});
      await page.evaluate(mode => document.documentElement.className = mode, mode);
      assert.ok(await page.locator("#patrol").evaluate(e => e.scrollWidth <= e.clientWidth));
      if (process.env.SHOTS)
        await page.screenshot({path:process.env.SHOTS + "/patrol-" + [locale,width,mode].join("-") + ".png"});
    }
    let release, finish;
    stale = new Promise(resolve => finish = resolve);
    await page.evaluate(() => { void refresh(); });
    hold = new Promise(resolve => release = resolve);
    await toggle.press("Space");
    await page.evaluate(() => { void setPatrol(true); });
    assert.ok(await toggle.isDisabled());
    assert.ok(!await toggle.isChecked());
    assert.equal(writes.length, 1);
    assert.equal(writes[0].binding, "verified");
    release();
    await page.waitForFunction(() => patrolWrites.get(id)?.done);
    finish();
    stale = hold = null;
    await page.waitForFunction(() => document.querySelector("#patrolEnabled").checked);
    for (const [patch, pattern] of [[{archived:true}, /归档|archived/], [{paused:true}, /绑定|changed/]]) {
      prefs = {enabled:true, ...patch};
      await refresh();
      assert.match(await title.innerText(), pattern);
      assert.ok(await toggle.isEnabled());
    }
    for (const state of [{historyComplete:false}, {members:[]}, {errors:["unknown"]}]) {
      await page.evaluate(state => detail({...data, ...state}), state);
      assert.match(await title.innerText(), /已暂停|paused/);
      assert.ok(await toggle.isEnabled());
      await page.evaluate(() => { previous = ""; return refresh(); });
    }
    fail = true;
    await toggle.click();
    await page.locator("#patrolError").getByText(/未确认|unconfirmed/).waitFor();
    assert.ok(await toggle.isChecked());
    fail = false;
    prefs = {unavailable:true};
    await refresh();
    assert.ok(await toggle.isHidden());
    await page.click("#patrolDisable");
    await toggle.waitFor();
    assert.ok(!await toggle.isChecked());
    assert.equal(writes.at(-1).enabled, false);
    hold = new Promise(resolve => release = resolve);
    await toggle.click();
    await page.evaluate(() => navigate("run-2"));
    assert.ok(await toggle.isEnabled());
    assert.ok(!await toggle.isChecked());
    release();
    await page.waitForFunction(() => !patrolWrites.size);
    assert.ok(!await toggle.isChecked());
    assert.deepEqual(errors, []);
    await page.close();
  }
  const tab = await browser.newPage();
  tab.setDefaultTimeout(4000);
  const actions = [];
  await tab.exposeFunction("tabBridge", async (p) => {
    if (p.action === "surface") return "editor";
    actions.push(p.action);
    return { ...view, patrol: { enabled: false } };
  });
  await tab.addInitScript(run => {
    window.orca = {
      locale: "en",
      document: { get: async () => ({ version: 1, readOnly: false,
        content: { kind: "text", text: JSON.stringify({ run }) } }) },
      plugin: { request: (_, p) => window.tabBridge(p) },
      on: () => ({ dispose() {} }),
      host: { call: async () => ({ status: "cancelled" }) },
    };
  }, id);
  await tab.goto(new URL("../panel.html", import.meta.url).href);
  await tab.locator("#title").waitFor();
  assert.ok(await tab.locator("#expand").isHidden());
  await tab.evaluate(async () => { await setPatrol(true); await setPatrol(false); });
  assert.ok(await tab.locator("#patrol").isHidden());
  assert.ok(!actions.includes("patrol"));
  await tab.close();
  console.log("PASS patrol consent, stale reads, paused, failure, revocation, navigation and full tab");
  console.log("PASS narrow alerts, archived, approval, focus, mail link, zh/en");
} finally {
  deactivate();
  await browser.close();
  clean();
}
