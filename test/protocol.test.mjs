import { after, test } from "node:test";
import assert from "node:assert/strict";
import { seed, mail, edit, clean, calls } from "./sandbox.mjs";
import { openBoard } from "../board.mjs";

after(clean);

function evidenceRun(n, objective, build, patch = {}) {
  const id = "run-" + n;
  edit(d => {
    d.runs = d.runs.filter(r => r.id !== id);
    d.runs.push({
      id, coordinator_handle: "term_original", objective: "[orca-swarm] " + objective,
      legacy: 0, created_at: "2026-12-30T11:58:00Z", consumer_generation: 1, ...patch,
    });
    d.mail[id] = build(id);
  });
  return id;
}

function setup(n) {
  const id = seed(n);
  const board = openBoard("zh");
  const lead = "term_original", run = "run:" + id;
  const rows = [], names = new Set();
  const send = (from, to, subject, body = "evidence", type = "handoff") =>
    rows.push({ ...mail(id, rows.length + 1, from, to, body), type, subject });
  function assign(name, fields = {}, brief = "implement", relay = "") {
    const data = { role: "dev", stage: "develop", read: [], write: [], dependsOn: [], ...fields };
    const body = relay + "agent-swarm:task " + JSON.stringify(data) + "\n" + brief;
    rows.push(mail(id, rows.length + 1, lead, "term_" + name, body, names.has(name) ? null : name));
    names.add(name);
    return rows.length;
  }
  const report = (name, seq, status, reason) =>
    send("term_" + name, run, "[" + status + "] [task:" + seq + "]", reason);
  const save = () => edit(data => { data.mail[id] = rows; });
  return { board, rows, id, send, assign, report, save, lead, run,
    view: () => { save(); return board.view(id); } };
}

test("回合结束不自动关闭受阻任务；仅认主控向原负责人确认转交", async () => {
  const { assign, report, send, view, lead, board, id } = setup(907);
  edit(d => { d.live = { agent: {api:{state:"done"}} }; });
  assign("api", {write:["src/"]});
  report("api", 1, "blocked", "source took over");
  send(lead,"term_api","stop", "transferred", "status");
  send("term_other","term_api","[transferred] [task:1]", "source", "status");
  send(lead,"term_api","[transferred] [withdrawn] [task:1]", "source", "status");
  const blocked = await view();
  assert.equal(blocked.tasks[0].needsClosure, true);
  assert.equal((await board.attention(id)).items[0].kind,"closureReview");
  send(lead,"term_api","[transferred] [task:1]", "source confirmed", "status");
  report("api",1,"done");
  const next = await view();
  assert.equal(next.tasks[0].status,"transferred");
  assert.equal(next.tasks[0].history.at(-1).reason,"source confirmed");
  assert.equal(next.taskStats.total,0);
  assert.deepEqual((await board.attention(id)).items,[]);
  edit(d => { delete d.live; });
});
test("多任务和范围按轮回放，同人不覆盖，旧信未知，撤回和完成释放", async () => {
  const { assign, report, send, view, lead, rows, id } = setup(11);
  assign("api", { write: ["./src/api/"] });
  assign("api", { write: ["src/**/*.ts"], dependsOn: [1] });
  assign("review", { write: ["src/api/z.ts"] });
  assign("other", { read: ["src/**"] });
  assign("api", { write: ["src2/z.ts"] });
  assign("review", { write: ["src/a?i/*.js"] });
  rows.push(mail(id, 7, lead, "term_old", "legacy", "old"));
  report("api", 1, "working");
  report("api", 2, "blocked", "waiting");
  report("review", 1, "done");
  const v = await view();
  assert.deepEqual(v.taskStats, { total: 7, todo: 5, working: 1, blocked: 1, done: 0 });
  assert.deepEqual(v.tasks.map(t => t.conflicts), [[2,3,6],[1,3],[1,2],[],[],[1],[]]);
  assert.equal(v.tasks.at(-1).write, null);
  assert.deepEqual(v.tasks[1].dependsOn, [1]);
  send(lead, "term_api", "[withdrawn] [task:1]", "stop", "status");
  report("api", 1, "done");
  report("review", 3, "done");
  const next = await view();
  assert.equal(next.tasks[0].status, "withdrawn");
  assert.equal(next.taskStats.total, 6);
  assert.ok(next.tasks.every(t => !t.conflicts.length));
});

test("多轮退回、复审、独立验收、交付，不接受自验、越权和迟到回报", async () => {
  const { assign, report, send, view, lead } = setup(12);
  assign("api", { write: ["a"] }, "first",
    'agent-swarm:directive {"id":"d","summary":"task"}\n');
  report("api", 1, "done", "sha");
  assign("api", { stage: "test", replaces: 1 });
  assign("review", { stage: "review", replaces: 1, role: "reviewer" });
  report("review", 4, "blocked", "bad type");
  assign("api", { stage: "fix", replaces: 4, role: "fixer", write: ["a"] }, "bad type");
  report("api", 1, "blocked");
  report("api", 6, "done", "patched");
  assign("review", { stage: "recheck", replaces: 6, role: "reviewer" });
  report("review", 9, "done");
  send(lead, "term_review", "[delivered] [task:9]", "too soon", "status");
  assign("api", { stage: "test", replaces: 9 });
  assign("review", { stage: "test", replaces: 9, role: "QA", write: ["a"] });
  assign("review", { stage: "test", replaces: 9, role: "QA" });
  report("review", 14, "done", "all passed");
  send(lead, "term_review", "[delivered] [task:14]", "release", "status");
  const v = await view();
  assert.equal(v.directives.length, 1);
  assert.equal(v.tasks.length, 1);
  const [task] = v.tasks;
  assert.deepEqual([task.taskId, task.assignedSeq, task.status, task.stage], [1,14,"done","deliver"]);
  assert.deepEqual(task.history.map(h => h.seq), [1,2,4,5,6,8,9,10,14,15,16]);
  assert.equal(task.history[3].reason, "bad type");
  assert.equal(task.history.at(-1).name, "coordinator");
  assert.deepEqual(v.members[2].roleHistory, [{seq:4,role:"reviewer"},{seq:14,role:"QA"}]);
  assert.equal(v.posts[3].category, "review");
  assert.equal(v.posts[5].category, "fix");
  assert.equal(v.posts[14].taskId, 1);
});

test("失联交接须明确原负责人和原范围，保留证据，增量与冷启动一致", async () => {
  const { assign, report, send, view, run, id, rows } = setup(13);
  assign("api", { write: ["a","b"] });
  report("api", 1, "blocked", "half");
  while (rows.length < 201) send("term_api", run, "context");
  await view();
  assign("other", { replaces: 1, handoffFrom: "api", write: ["c"] });
  assign("other", { replaces: 1, write: ["a"] });
  assign("other", { replaces: 1, handoffFrom: "api", write: ["a"] }, "half, finish a");
  report("api", 1, "done");
  report("api", 204, "done");
  report("other", 204, "working");
  const v = await view();
  assert.deepEqual(v, await openBoard("en").view(id));
  assert.equal(v.tasks.length, 1);
  assert.equal(v.tasks[0].status, "working");
  assert.equal(v.tasks[0].handoffFrom, "api");
  assert.equal(v.tasks[0].history[1].reason, "half");
  assert.equal(v.members[1].assignedSeq, null);
  assert.equal(v.members[1].retired, true);
  assert.equal(v.members[1].binding, null);
  await assert.rejects(openBoard("en").recipient(id, "term_api", null));
  assert.equal(v.members[2].assignedSeq, 204);
});

test("分类、直接回复、未知地址、畸形声明和依赖，聚合不消费邮箱", async () => {
  const { assign, report, send, view, board, lead, run, id, save } = setup(14);
  send("term_api", run, "early");
  assign("api");
  assign("review", { dependsOn: [99] });
  assign("api", { write: ["../a"] });
  send(lead, "term_api", "bad", 'agent-swarm:task {"role":1,"role":2}\ntext');
  send("term_api", "term_review", "context [task:2]", "x".repeat(4001), "question");
  send("term_api", run, "[done]");
  report("api", 2, "approval", "permission?");
  assign("api");
  report("api", 9, "decision");
  const v = await view();
  assert.equal(v.tasks.length, 2);
  assert.equal(v.posts[0].replyTo, null);
  assert.equal(v.posts[5].replyTo, "term_api");
  assert.equal(v.posts[5].peer, true);
  assert.equal(v.posts[5].category, "question");
  assert.equal(v.posts[5].truncated, true);
  assert.equal(v.posts[5].taskId, 2);
  edit(d => { d.live = { terminals: ["original","api"] }; });
  const start = calls().length;
  const rows = await board.list({ attention: true });
  const recent = calls().slice(start);
  assert.equal(recent.filter(a => a[0] === "terminal").length, 1);
  assert.equal(recent.filter(a => a[0] === "agent").length, 1);
  const a = rows.find(r => r.id === id).attention;
  assert.deepEqual(a, await board.attention(id));
  assert.deepEqual(a.items.map(i => i.kind), ["approval","decision","offline"]);
  report("api", 2, "working");
  report("api", 9, "done");
  save();
  edit(d => { d.live = { terminalTruncated: true }; });
  assert.deepEqual((await board.attention(id)).items, []);
  assert.ok(calls().every(a => !a.includes("check") && !a.includes("send")));
});

test("原生收件箱即使短页也尊重截断标志，不推断角色、任务、完成率和回复地址", async t => {
  const { assign, report, view, board, id } = setup(15);
  assign("api");
  report("api", 1, "done");
  edit(d => { d.mailTruncated = true; d.live = {}; });
  t.after(() => edit(d => { delete d.mailTruncated; }));
  const data = await view();
  assert.equal(data.historyComplete, false);
  assert.equal(data.taskStats, null);
  assert.deepEqual(data.tasks, []);
  assert.ok(data.posts.every(p => !p.replyTo && !p.taskId && !p.peer));
  assert.equal((await board.attention(id)).historyComplete, false);
});

test("同文件冲突随同人重派消退，依赖项作者不可另起自验任务", async () => {
  const { assign, report, view, send } = setup(16);
  assign("api", { write: ["src/file.ts"] });
  assign("review", { write: ["src/file.ts"] });
  assert.deepEqual((await view()).tasks.map(t => t.conflicts), [[2], [1]]);
  assign("api", { replaces: 1, write: ["src/new.ts"] });
  report("api", 3, "done");
  assign("api", { stage: "test", dependsOn: [1] });
  send("term_review", "term_api", "[review] [task:3]");
  const data = await view();
  assert.deepEqual(data.tasks.map(t => t.taskId), [2, 1]);
  assert.equal(data.tasks[1].status, "done");
  assert.ok(data.tasks.every(t => !t.conflicts.length));
  assert.equal(data.posts.at(-1).category, "review");
  assert.equal(data.posts.at(-1).taskId, 1);
});

test("跨 Run 仅同工作区已核实写入者预警，仅传编号和别名，重派与撤回解除", async () => {
  edit(d => { d.runs = []; d.mail = {}; d.live = {}; d.pageSize = 1; });
  const local = setup(31), other = setup(32);
  local.assign("api", { write: ["src/**/*.js"] });
  other.assign("review", { role: "SECRET_ROLE", write: ["src/SECRET_PATH/file.js"] }, "SECRET_BODY");
  other.assign("review", { read: ["src"], write: [] });
  other.report("review", 1, "blocked", "SECRET_REASON");
  other.save();
  edit(d => {
    const remote = d.runs.find(r => r.id === other.id);
    remote.objective = "[orca-swarm] SECRET_TITLE";
    // Use a distinct coordinator and terminal, including for future updates.
    remote.coordinator_handle = "term_other";
  });
  for (const m of other.rows) if (m.from_handle === other.lead) m.from_handle = "term_other";
  other.save();
  const first = await local.view();
  const expected = [{ runId: other.id, taskId: 1, name: "review" }];
  assert.deepEqual(first.tasks[0].externalConflicts, expected);
  assert.deepEqual(first.tasks[0].conflicts, []);
  assert.equal(first.externalIncomplete, false);
  assert.doesNotMatch(JSON.stringify(first), /SECRET_/);
  assert.deepEqual((await local.board.tasks(local.id, 5)).tasks[0].externalConflicts, expected);
  assert.deepEqual((await other.view()).tasks[0].externalConflicts,
    [{ runId: local.id, taskId: 1, name: "api" }]);

  const moved = { other: { worktreeId: "elsewhere" }, review: { worktreeId: "elsewhere" } };
  edit(d => { d.live = { terminal: moved, agent: moved }; });
  const separate = await local.view();
  assert.deepEqual(separate.tasks[0].externalConflicts, []);
  assert.equal(separate.externalIncomplete, false);
  for (const live of [
    { terminals: ["original", "api", "review"] },
    { terminals: ["original", "api", "other"] },
    { agents: ["original", "api", "review", "review", "other"] },
    { terminal: { review: moved.review }, agent: { review: moved.review } },
    { agentTruncated: true },
    { failure: "orchestration run-list" },
  ]) {
    edit(d => { d.live = live; });
    const unknown = await local.view();
    assert.deepEqual(unknown.tasks[0].externalConflicts, []);
    assert.equal(unknown.externalIncomplete, true);
    assert.equal(unknown.historyComplete, true);
  }
  edit(d => { d.live = {}; });
  other.assign("review", { replaces: 1, write: ["docs"] });
  other.rows.at(-1).from_handle = "term_other";
  other.save();
  assert.deepEqual((await local.view()).tasks[0].externalConflicts, []);
  other.assign("review", { replaces: 4, write: ["src"] });
  other.rows.at(-1).from_handle = "term_other";
  other.save();
  assert.deepEqual((await local.view()).tasks[0].externalConflicts, expected);
  other.send("term_other", "term_review", "[withdrawn] [task:5]", "SECRET_END", "status");
  other.save();
  assert.deepEqual((await local.view()).tasks[0].externalConflicts, []);
  other.rows.push(mail(other.id, 7, "term_other", "term_review", "SECRET_LEGACY"));
  other.save();
  assert.equal((await local.view()).externalIncomplete, true);
  edit(d => { d.mail[other.id][0].run_id = local.id; });
  const invalid = await local.view();
  assert.equal(invalid.externalIncomplete, true);
  assert.doesNotMatch(JSON.stringify(invalid), /SECRET_/);
});

test("跨区登记逐轮剥离工作区和可选展示头，展示元数据不继承、不改变派工", async () => {
  edit(d => { d.runs = []; d.mail = {}; d.live = {}; });
  const w = "repo::/work/app:one";
  const moved = { api: { worktreeId: w } };
  edit(d => { d.live = { terminal: moved, agent: moved }; });
  const { assign, view, rows, run } = setup(954);
  const placement = 'agent-swarm:workspace ' + JSON.stringify({worktreeId: w}) + '\n';
  const show = data => "agent-swarm:display " + JSON.stringify(data) + "\n";
  const detail = show({group:"接口", title:"修复 API"});
  assign("api", {}, placement + detail + "原始简报", 'agent-swarm:directive {"id":"first","summary":"测试"}\n');
  rows[0].from_handle = run;
  assign("api", {replaces:1}, "续派");
  assign("api", {}, show({group:"单独分组"}) + "自然正文");
  assign("api", {}, show({title:"标题"}) + "另一个任务");
  const invalid = [
    show({group:"超".repeat(41)}), show({title:"X".repeat(81)}), show({group:" "}),
    show({group:"bad\nname"}), show({role:"evil"}), show({title:"X",write:["all"]}),
    'agent-swarm:display {"title":"one","title":"two"}\n',
  ];
  for (const line of invalid) assign("api", {}, line + "简报");
  const current = await view();
  assert.equal(current.members[1].workspace, w);
  assert.equal(current.directives[0].summary, "测试");
  assert.equal(current.tasks[0].history[0].brief, "原始简报");
  assert.equal(current.tasks[0].brief, "续派");
  assert.equal(current.tasks[0].group, undefined);
  assert.equal(current.tasks[0].title, undefined);
  assert.equal(current.tasks[1].group, "单独分组");
  assert.equal(current.tasks[2].title, "标题");
  assert.deepEqual(current.tasks.slice(3).map(t => t.brief), invalid.map(line => line + "简报"));
  rows.splice(1);
  const initial = await view();
  assert.equal(initial.tasks[0].title, "修复 API");
  assert.equal(initial.tasks[0].group, "接口");
  assert.equal(initial.members[1].brief, "原始简报");
  const repeated = detail + show({group:"另一组"}) + "简报";
  rows[0].body = rows[0].body.replace(detail + "原始简报", repeated);
  const duplicate = await view();
  assert.equal(duplicate.members[1].binding, initial.members[1].binding);
  assert.equal(duplicate.tasks[0].brief, repeated);
  assert.equal(duplicate.tasks[0].group, undefined);
  assert.equal(duplicate.tasks[0].title, undefined);
  const reversed = detail + placement + "简报";
  rows[0].body = rows[0].body.replace(placement + repeated, reversed);
  const misplaced = await view();
  assert.equal(misplaced.members[1].presence, "unknown");
  assert.equal(misplaced.tasks[0].brief, reversed);
  assert.equal(misplaced.tasks[0].group, undefined);
  assert.equal(misplaced.tasks[0].title, undefined);
  assert.equal(initial.tasks[0].history[0].reason, "原始简报");
});

test("跨 Run 预警按写入者已核实的执行区分组，主控可异区，同一主控可跨区", async () => {
  edit(d => { d.runs = []; d.mail = {}; d.live = {}; });
  const a = setup(955), b = setup(956);
  const first = "folder:target", second = "folder:separate";
  const place = id => 'agent-swarm:workspace ' + JSON.stringify({worktreeId:id}) + '\nbrief';
  a.assign("api", {write:["src/**"]}, place(first));
  b.assign("review", {write:["src/SECRET.js"]}, place(first));
  b.rows[0].from_handle = "term_other";
  b.save();
  const live = w => edit(d => {
    d.runs[1].coordinator_handle = b.rows[0].from_handle;
    const map = { api:{worktreeId:first}, review:{worktreeId:w}, other:{worktreeId:"folder:another-source"} };
    d.live = {terminal:map, agent:map};
  });
  live(first);
  const match = await a.view();
  assert.equal(match.externalIncomplete, false);
  assert.deepEqual(match.tasks[0].externalConflicts, [{runId:b.id, taskId:1, name:"review"}]);
  assert.doesNotMatch(JSON.stringify(match), /SECRET/);
  assert.deepEqual((await b.view()).tasks[0].externalConflicts, [{runId:a.id, taskId:1, name:"api"}]);
  live(second);
  const drift = await a.view();
  assert.equal(drift.externalIncomplete, true);
  assert.deepEqual(drift.tasks[0].externalConflicts, []);
  b.rows[0].from_handle = a.lead;
  b.rows[0].body = b.rows[0].body.replace(first, second);
  b.save();
  live(second);
  const separate = await a.view();
  assert.equal(separate.externalIncomplete, false);
  assert.deepEqual(separate.tasks[0].externalConflicts, []);
});

test("objective 项目后缀唯一合法时剥离显示，projectEvidence 仅供本地展示", async () => {
  const id = evidenceRun(970, "第四组 [projects:repo-a,folder:one]", () => []);
  const board = openBoard("zh");
  const found = async () => (await board.list({ attention: true })).find(r => r.id === id);
  let row = await found();
  assert.equal(row.title, "第四组");
  assert.deepEqual(row.attention.projectEvidence,
    { workspaces: [], projects: ["repo-a", "folder:one"], paths: [] });
  assert.deepEqual((await board.attention(id)).projectEvidence, row.attention.projectEvidence);
  assert.equal((await board.list()).find(r => r.id === id).title, "第四组");
  assert.equal((await board.view(id)).title, "第四组");
  const cases = [
    ["标题 [projects:repo-a,repo-b,repo-c]", "标题 [projects:repo-a,repo-b,repo-c]", []],
    ["标题 [projects:bad/id]", "标题 [projects:bad/id]", []],
    ["标题 [projects:repo-a] 尾巴", "标题 [projects:repo-a] 尾巴", []],
    ["标题 [projects:repo-a] [projects:repo-b]", "标题 [projects:repo-a] [projects:repo-b]", []],
    ["标题 [projects:]", "标题 [projects:]", []],
    ["标题 [projects:repo-a,]", "标题 [projects:repo-a,]", []],
    ["标题 [projects:repo.v1:2]", "标题", ["repo.v1:2"]],
  ];
  for (const [objective, title, projects] of cases) {
    edit(d => { d.runs.find(r => r.id === id).objective = "[orca-swarm] " + objective; });
    const current = await found();
    assert.equal(current.title, title);
    assert.deepEqual(current.attention.projectEvidence.projects, projects);
  }
});

test("完整可信历史仅取主控首次有效登记的 workspace 与简报工作目录", async () => {
  const w = "repo-a::/work/app";
  const task = 'agent-swarm:task {"role":"API","stage":"develop","read":[],"write":[],"dependsOn":[]}';
  const ws = "agent-swarm:workspace " + JSON.stringify({ worktreeId: w });
  const display = "agent-swarm:display " + JSON.stringify({ title: "标题 cwd=/work/title" });
  const id = evidenceRun(971, "证据 cwd=/work/objective [projects:proj-x]", run => [
    mail(run, 1, "term_original", "term_api",
      task + '\nagent-swarm:workspace {"worktreeId":"other::/ordinary"}\ncwd=/work/ordinary'),
    mail(run, 2, "term_original", "term_api", [
      task, ws, display,
      "请在 cwd=/work/actual 下工作，工作目录：/work/space。",
      "工作目录：/srv/data，忽略 notcwd=/no 与 cwd=relative/path 和 cwd=/work/../escape。",
      "重复 cwd=/work/actual",
    ].join("\n"), "api"),
    mail(run, 3, "term_original", "term_review",
      [task, 'agent-swarm:workspace {"worktreeId":"second::/elsewhere"}', "cwd=/work/second"].join("\n"),
      "review"),
    mail(run, 4, "term_api", "term_review",
      [task, ws, "cwd=/work/untrusted"].join("\n"), "review"),
  ]);
  const board = openBoard("zh");
  const row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.equal(row.title, "证据 cwd=/work/objective");
  assert.deepEqual(row.attention.projectEvidence, {
    workspaces: [w],
    projects: ["proj-x"],
    paths: ["/work/actual", "/work/space", "/srv/data"],
  });
  assert.ok(!("projectEvidence" in row) && !("paths" in row));
  assert.ok(row.attention.members.every(m => !("projectEvidence" in m) && !("paths" in m)));
  const view = await board.view(id);
  assert.ok(!("projectEvidence" in view) && !("paths" in view));
  assert.ok(view.members.every(m => !("projectEvidence" in m) && !("paths" in m)));
  assert.equal(view.members[1].name, "api");
  assert.equal(view.members[1].address, "term_api");
  const bare = evidenceRun(972, "无登记", run => [
    mail(run, 1, "term_original", "term_api", task + "\n" + ws + "\ncwd=/work/ordinary"),
    mail(run, 2, "term_api", "term_review", task + "\n" + ws + "\ncwd=/work/untrusted", "review"),
  ]);
  const empty = (await board.list({ attention: true })).find(r => r.id === bare);
  assert.deepEqual(empty.attention.projectEvidence, { workspaces: [], projects: [], paths: [] });
});

test("旧协议纯简报登记可补全路径，不可信登记不参与证据", async () => {
  const id = evidenceRun(973, "旧协议", run => [
    mail(run, 1, "term_original", "term_api", "旧协议简报：cwd=/legacy/app\n工作目录：/legacy/data", "api"),
  ]);
  const board = openBoard("zh");
  let row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence,
    { workspaces: [], projects: [], paths: ["/legacy/app", "/legacy/data"] });
  const untrusted = evidenceRun(974, "不可信", run => [
    mail(run, 1, "term_api", "term_review", "cwd=/untrusted", "review"),
    mail(run, 2, "term_original", "term_api", "cwd=/valid/app", "api"),
  ]);
  row = (await board.list({ attention: true })).find(r => r.id === untrusted);
  assert.deepEqual(row.attention.projectEvidence,
    { workspaces: [], projects: [], paths: ["/valid/app"] });
});

test("解绑 Run 仅从无歧义 graphEvidence 主控的首次登记补全", async () => {
  const w = "repo-d::/work/detached";
  const task = 'agent-swarm:task {"role":"API","stage":"develop","read":[],"write":[],"dependsOn":[]}';
  const body = [task, "agent-swarm:workspace " + JSON.stringify({ worktreeId: w }),
    "cwd=/detached/app"].join("\n");
  const id = evidenceRun(975, "解绑", run => [
    mail(run, 1, "term_original", "term_api", body, "api"),
  ], { coordinator_handle: null, consumer_generation: 2 });
  const board = openBoard("zh");
  let row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence,
    { workspaces: [w], projects: [], paths: ["/detached/app"] });
  edit(d => d.mail[id].push(mail(id, 2, "term_other", "term_review",
    body.replace(w, "repo-e::/elsewhere"), "review")));
  row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence, { workspaces: [], projects: [], paths: [] });
});

test("就绪核验回执 W 仅在双向确认后进入 projectEvidence", async () => {
  const id = evidenceRun(976, "就绪", run => {
    const fields = "W=repo-r::/ready，协调员=term_original，R=" + run;
    const ready = { ...mail(run, 1, "term_original", "term_source", "就绪核验：" + fields + "，请来源确认"),
      subject: "Agent Swarm 就绪核验" };
    const reply = { ...mail(run, 2, "term_source", "run:" + run,
      "确认 " + fields + "，监督来源 H=term_source"),
      subject: "Re: Agent Swarm 就绪核验", type: "status", thread_id: ready.id };
    return [ready, reply];
  });
  const board = openBoard("zh");
  const evidence = async () =>
    (await board.list({ attention: true })).find(r => r.id === id).attention.projectEvidence;
  assert.deepEqual((await evidence()).workspaces, ["repo-r::/ready"]);
  edit(d => { d.mail[id][1].body = d.mail[id][1].body.replace("repo-r::/ready", "repo-r::/other"); });
  assert.deepEqual((await evidence()).workspaces, []);
  edit(d => { d.mail[id][1].body = d.mail[id][1].body.replace("repo-r::/other", "repo-r::/ready"); });
  assert.deepEqual((await evidence()).workspaces, ["repo-r::/ready"]);
  edit(d => { d.mail[id].splice(1, 1); });
  assert.deepEqual((await evidence()).workspaces, []);
});

test("增量缓存保留首次登记证据且与冷启动一致", async () => {
  const w = "repo-cache::/work/cache";
  const task = 'agent-swarm:task {"role":"API","stage":"develop","read":[],"write":[],"dependsOn":[]}';
  const id = evidenceRun(977, "增量 [projects:p-cache]", run => [
    mail(run, 1, "term_original", "term_api",
      [task, "agent-swarm:workspace " + JSON.stringify({ worktreeId: w }), "cwd=/cache/app"].join("\n"),
      "api"),
    ...Array.from({ length: 200 }, (_, i) =>
      mail(run, i + 2, "term_api", "run:" + run, "进度")),
  ]);
  const board = openBoard("zh");
  const expected = { workspaces: [w], projects: ["p-cache"], paths: ["/cache/app"] };
  let row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence, expected);
  edit(d => d.mail[id].push(mail(id, 202, "term_api", "run:" + id, "进度")));
  row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence, expected);
  edit(d => d.mail[id].push(mail(id, 203, "term_original", "term_other",
    [task, 'agent-swarm:workspace {"worktreeId":"repo-other::/elsewhere"}', "cwd=/other"].join("\n"),
    "other")));
  row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(row.attention.projectEvidence, expected);
  const cold = (await openBoard("zh").list({ attention: true })).find(r => r.id === id);
  assert.deepEqual(cold.attention.projectEvidence, expected);
});

test("不完整历史也返回空 projectEvidence 三数组", async t => {
  const task = 'agent-swarm:task {"role":"API","stage":"develop","read":[],"write":[],"dependsOn":[]}';
  const id = evidenceRun(978, "不完整", run => [
    mail(run, 1, "term_original", "term_api",
      [task, 'agent-swarm:workspace {"worktreeId":"repo-i::/w"}', "cwd=/incomplete"].join("\n"), "api"),
  ]);
  const board = openBoard("zh");
  edit(d => { d.mailTruncated = true; });
  t.after(() => edit(d => { delete d.mailTruncated; }));
  const row = (await board.list({ attention: true })).find(r => r.id === id);
  assert.equal(row.attention.historyComplete, false);
  assert.deepEqual(row.attention.projectEvidence, { workspaces: [], projects: [], paths: [] });
  assert.deepEqual((await board.attention(id)).projectEvidence,
    { workspaces: [], projects: [], paths: [] });
});
