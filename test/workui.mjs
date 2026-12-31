// Optional focused browser check. Same Playwright / CHROMIUM setup as ui.mjs.
// Standalone document with no Orca host or worker, using only synthetic projections.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(3000);
  await page.setContent(readFileSync(new URL("../panel.html", import.meta.url), "utf8"));
  const text = selector => page.locator(selector).innerText();
  const fits = selector => page.locator(selector).evaluate(node => node.scrollWidth <= node.clientWidth);
  await page.evaluate(() => {
    $("home").hidden = true;
    $("detail").hidden = $("detail").inert = false;
    locale = "zh-CN";
    const task = { taskId: 1, assignedSeq: 9, report: "pending", status: "working", name: "api",
      stage: "fix", dependsOn: [3, 4], brief: "<img src=x>", role: "API", handoffFrom: "old",
      read: [], write: ["src/" + "a".repeat(100)], conflicts: [2],
      history: [
        { seq: 1, name: "old", stage: "develop", status: "done", reason: "commit f123" },
        { seq: 4, name: "review", stage: "review", status: "blocked", reason: "missing check" },
        { seq: 7, name: "old", stage: "fix", status: "done", write: ["lib/**"] },
        { seq: 9, name: "api", stage: "recheck", status: "working", reason: "rerun tests" },
      ] };
    const block = { name: "ops", status: "blocked", report: "blocked", read: null, write: null };
    const done = { name: "qa", status: "done", report: "done" };
    data = { historyComplete: true, members: [
      { name: "api", presence: "offline", role: "API", roleHistory: [{seq:1, role:"UX"}, {seq:9, role:"API"}] },
      { name: "old", presence: "offline", retired: true, state: "waiting", address: "term_old" },
      { name: "ops", presence: "offline" }],
      taskStats: { total: 7, working: 1, todo: 1, blocked: 2, done: 3 },
      tasks: [task,
        { ...block, taskId: 2, assignedSeq: 2, reportSeq: 11, reason: "approval?", attention: "approval" },
        { ...block, taskId: 3, assignedSeq: 3, reportSeq: 12, reason: "decision?", attention: "decision" },
        { ...done, taskId: 4, assignedSeq: 4, stage: "test" },
        { ...done, taskId: 5, assignedSeq: 5, stage: "develop" },
        { ...done, taskId: 6, assignedSeq: 6, stage: "deliver" },
        { taskId: 7, name: "api", assignedSeq: 7, report: "pending", status: "todo", read: ["lib"], write: [] },
      ] };
    taskPages = {tasks: [{...task, assignedSeq:1, name:"stale"}]};
    showTab("overview");
    overview(data);
  });
  assert.equal(await page.locator(".assignment").count(), 7);
  assert.equal(await page.locator("#tasks img").count(), 0);
  assert.equal(await page.locator("#segments i").count(), 7);
  assert.match(await text("#summary"), /3\/7.*受阻 2.*进行中 1.*待办 1/s);
  assert.match(await text("#attention"), /待审批.*approval\?.*待决定.*decision\?/s);
  const first = page.locator('[data-task="row-1"] > summary');
  assert.ok(await page.locator("#tasks .warn.conflict").isVisible());
  assert.equal(await page.locator("#tasks .taskBody:visible").count(), 0);
  await first.press("Enter");
  assert.match(await text("#tasks"), /#1.*派工 #9.*退回修复.*交接自 @old.*依赖 #3, #4.*写入重叠.*#2 @ops/s);
  assert.match(await text("#tasks"), /主控已交付.*已报完成.*独立验收通过/s);
  assert.doesNotMatch(await text("#attention"), /@old/);
  assert.equal(await page.locator("#tasks .warn.conflict").count(), 1);
  assert.equal(await page.locator("#tasks .undeclared").count(), 2);
  assert.equal(await page.locator("#tasks .scopeNotice").count(), 1);
  await page.locator('[data-task="1"] > summary').press("Space");
  await page.getByText("missing check").waitFor();
  assert.match(await text('[data-task="1"]'), /commit f123.*独立审查.*missing check.*lib\/\*\*.*复审/s);
  assert.ok(await fits("#overview"));
  await page.evaluate(() => {
    const history = data.tasks[0].history;
    Object.assign(history.at(-1), {assignedSeq:9, brief:"One round"});
    history.push({...history.at(-1), seq:10, status:"done", reason:"verified"});
    overview(data);
  });
  assert.equal(await page.locator("#tasks .evidence").count(), 5);
  assert.equal(await page.locator("#tasks .round").count(), 4);
  assert.equal(await page.getByText("One round").count(), 1);
  assert.match(await text('[data-task="1"]'), /verified/);
  await page.evaluate(() => {
    locale = "en";
    data.tasks[0].conflicts = [];
    overview(data);
  });
  assert.match(await text('[data-task="1"]'), /Independent review.*Re-review/s);
  assert.doesNotMatch(await text("#tasks"), /Write overlap|stale/);
  assert.match(await text("#tasks"), /Write scope unknown/);
  assert.ok(await fits("#overview"));
  // Same number as a local task. The owner must come only from the external reference.
  await page.evaluate(() => {
    data.externalIncomplete = true;
    data.tasks[0].externalConflicts = [
      { runId: "remote", taskId: 2, name: "peer", body: "PRIVATE" },
      { runId: "long".repeat(60), taskId: 2, name: "other" },
    ];
    overview(data);
  });
  assert.match(await text("#tasks"), /cross-Run.*Write overlap with Run remote · #2 @peer/s);
  assert.doesNotMatch(await text("#tasks"), /PRIVATE|remote · #2 @ops/);
  assert.ok(await fits("#overview"));
  await page.evaluate(() => {
    locale = "zh-CN";
    data.tasks[0].conflicts = [2];
    overview(data);
  });
  assert.match(await text("#tasks"), /跨 Run.*写入重叠.*#2 @ops.*Run remote · #2 @peer/s);
  await page.evaluate(() => {
    locale = "en";
    data.externalIncomplete = false;
    data.tasks[0].conflicts = [];
    data.tasks[0].externalConflicts = [];
    overview(data);
  });
  assert.doesNotMatch(await text("#tasks"), /cross-Run|Write overlap|remote/);
  // Explicit groups are per current task. Role, old assignments and the agent's
  // runtime state are not evidence of a group or of completion.
  await page.evaluate(() => {
    const [first, second] = [data.tasks[0], data.tasks.at(-1)];
    const tasks = [
      {...first, title:"Check endpoints", group:"API", brief:"You are the API reviewer."},
      {...second, group:"Tests", role:"API", title:"Run tests"},
      {...second, taskId:8, assignedSeq:8, title:"Review findings"},
    ];
    taskPages.tasks = [{...first, group:"Obsolete", title:"Stale title"}];
    overview({...data, tasks, taskStats:{total:3, working:1, todo:2, done:0, blocked:0}});
  });
  assert.deepEqual(await page.locator(".workGroup h3").allTextContents(), ["API","Tests","Other"]);
  assert.equal(await page.locator(".taskLine").filter({hasText:"@api"}).count(), 3);
  assert.doesNotMatch(await text("#tasks"), /Stale title|Obsolete/);
  assert.equal(await page.locator("#segments i").count(), 3);
  assert.ok(await page.locator("#outcome").isHidden());
  assert.ok(await fits("#overview"));
  await page.setViewportSize({width:900,height:720});
  assert.ok(await page.locator(".workGroup").first().evaluate(group =>
    group.firstChild.getBoundingClientRect().right < group.lastChild.getBoundingClientRect().left));
  await page.evaluate(() => {
    const task = {...data.tasks[0], status:"done", report:"done", reportSeq:30, reason:"Verified",
      brief:"You are the API reviewer.", title:"Check endpoints"};
    overview({...data, members:[], tasks:[task], taskStats:{total:1,done:1}});
  });
  assert.equal(await page.locator(".workGroup").count(), 0);
  assert.equal(await text(".taskLine .brief"), "Check endpoints");
  assert.match(await text("#outcome"), /Reported done.*#1.*@api.*#30.*Verified/s);
  assert.doesNotMatch(await text("#outcome"), /Delivered/);
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(() => { expanded = "api"; members(data); showTab("members"); });
  await page.locator("#roster summary").click();
  assert.match(await text("#roster"), /Role · API.*#1 · UX.*#9 · API/s);
  assert.ok(await fits("#members"));
  await page.evaluate(() => members(data));
  assert.equal(await page.locator("#roster details[open]").count(), 1);
  await page.locator('#roster [data-member="old"]').click();
  assert.match(await text("#roster"), /Handed over.*old address is inactive/s);
  assert.equal(await page.locator("#roster .profile button").count(), 0);
  await page.evaluate(() => {
    showTab("overview");
    taskPages = { tasks: [] };
    data = { members: [], tasks: [{name:"old", assignedSeq:12, report:"pending"}],
      progress:{ pending:1, done:0, total:1 } };
    overview(data);
  });
  assert.match(await text("#summary"), /0\/1/);
  await page.locator(".taskLine").press("Enter");
  assert.match(await text("#tasks"), /@old.*Awaiting report.*#12/s);
  for (const partial of [{taskStats:null}, {historyComplete:false}]) {
    await page.evaluate(extra => overview({...data, ...extra}), partial);
    assert.match(await text("#summary"), /Progress unavailable/);
    assert.equal(await page.locator("#segments i").count(), 0);
  }
  await page.setViewportSize({width:285, height:720});
  await page.evaluate(() => {
    data = {members:[{name:"coordinator", presence:"unbound", sent:0, received:0, address:"run:test"}],
      participantCount:3, participants:[
        {name:"coordinator", kind:"member", sent:6, received:4},
        {name:"debugger", label:"debugger", kind:"history", sent:2, received:2,
          presence:"online", binding:"never", address:"term_never"},
        {name:"term_" + "x".repeat(98), label:"?abcd12", kind:"address", sent:2, received:4},
      ], count:10, tasks:[], taskStats:{total:0}, historyComplete:true};
    overview(data);
  });
  assert.match(await text("#summary"), /No tasks recorded/);
  assert.ok(await page.locator("#progressNote").isHidden());
  assert.ok(await page.locator("#segments").isHidden());
  await page.locator("#summary button").press("Enter");
  assert.ok(await page.locator("#board").isVisible());
  assert.ok(await page.locator("#tab-board").evaluate(e => e === document.activeElement));
  await page.evaluate(() => { showTab("members"); members(data); });
  assert.equal(await page.locator("#roster .member").count(), 3);
  assert.deepEqual(await page.locator(".member .total").evaluateAll(nodes => nodes.map(n => n.title)),
    ["6 sent · 4 received", "2 sent · 2 received", "2 sent · 4 received"]);
  await page.locator("#roster .member").nth(1).press("Enter");
  assert.match(await text("#roster"), /debugger.*Historical participant.*Read-only/s);
  assert.doesNotMatch(await text("#roster"), /term_never/);
  assert.equal(await page.locator("#roster .profile button").count(), 0);
  await page.locator("#roster .member").last().press("Space");
  assert.match(await text("#roster"), /[?]abcd12.*Unverified address.*term_x{98}/s);
  assert.equal(await page.locator("#roster .profile button").count(), 0);
  assert.ok(await fits("#members"));
  assert.match(await page.evaluate(() => profile(data.members[0],true).textContent), /6 sent · 4 received/);
  await page.evaluate(() => {
    data.participants.push({name:"you", kind:"user", sent:1, received:0});
    expanded = "you";
    members(data);
  });
  assert.match(await text("#roster"), /You.*User.*Read-only.*1 sent.*0 received/s);
  assert.equal(await page.locator("#roster .profile button").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS workui overview, evidence, roles, scopes, pagination, legacy, incomplete history, participants, zh/en 285–320px");
} finally {
  await browser.close();
}
