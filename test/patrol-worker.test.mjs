import test, { after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { calls, clean, edit, mail, seed } from "./sandbox.mjs";

// Simulate the ambiguous case: the subprocess queued mail but timed out
// before returning a receipt. No real CLI, notification or terminal is used.
const root = process.env.SWARM_FIXTURE_DIR;
const fixture = new URL("./fixture.mjs", import.meta.url);
process.env.ORCA_CLI_COMMAND = join(root, "cli.mjs");
writeFileSync(process.env.ORCA_CLI_COMMAND, `#!/usr/bin/env node
const timeout = process.env.SWARM_TEST_TIMEOUT && process.argv[3] === "send";
if (timeout) console.log = () => {};
await import(${JSON.stringify(fixture.href)});
if (timeout) process.exitCode = 124;
`, {mode:0o755});
const { default: activate, deactivate } = await import("../worker.mjs");
after(clean);

function harness(t) {
  edit(d => { d.runs = []; d.mail = {}; d.live = { agent: { api:{state:"done"}, review:{state:"done"} } }; });
  const id = seed();
  const store = new Map(), events = [], timers = new Set();
  const storage = {
    keys: async () => [...store.keys()],
    get: async k => store.get(k),
    set: async (k,v) => store.set(k,v),
    delete: async k => store.delete(k),
  };
  let request, now = Date.UTC(2027, 0, 1);
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setInterval", (fn, delay) => {
    assert.equal(delay, 30000);
    timers.add(fn);
    return fn;
  });
  t.mock.method(globalThis, "clearInterval", token => timers.delete(token));
  t.after(() => { deactivate(); delete process.env.SWARM_TEST_TIMEOUT; });
  const start = (headless = false) => {
    activate({ storage, host:{call:async (...args) => events.push(args)},
      panels:headless ? undefined : {handle:(_,fn) => { request = fn; }} });
    assert.equal(timers.size,1);
    return [...timers][0](); // join the immediate startup poll
  };
  const tick = async (seconds = 30) => {
    now += seconds * 1000;
    await [...timers][0]();
  };
  const rpc = (action, args = {}) => request({ action, id, locale:"en", ...args });
  const enable = async () => rpc("patrol", {enabled:true, binding:(await rpc("view")).members[0].binding});
  const base = calls().length;
  const log = () => calls().slice(base);
  const sends = () => log().filter(args => args[1] === "send");
  return {id, store, storage, events, timers, start, tick, rpc, enable, sends, log};
}

test("无侧栏单飞轮询，默认关闭，连续静默后聚合一次，重启保留冷却与未解事件", async t => {
  const h = harness(t);
  const {start,tick,rpc,sends,id} = h;
  await start();
  await Promise.all([tick(),tick(0),rpc("list"),rpc("list")]);
  assert.equal(h.log().filter(a => a[1] === "run-list").length, 2);
  for (let i=0;i<6;i++) await tick();
  assert.equal(sends().length,0);
  assert.deepEqual((await rpc("view")).patrol,{enabled:false,paused:false,archived:false});
  assert.equal(await h.enable(),true);
  await tick();
  for (let i=0;i<5;i++) await tick();
  await tick(29);
  assert.equal(sends().length,0);
  await tick(1);
  assert.equal(sends().length,1);
  const value = flag => sends()[0][sends()[0].indexOf(flag)+1];
  assert.match(value("--from"), /\.monitor$/);
  assert.equal(value("--to"),"run:"+id);
  assert.equal(value("--type"),"handoff");
  assert.match(value("--body"),/#1.*#2/s);
  assert.doesNotMatch(JSON.stringify([...h.store, ...h.events, value("--body")]), /核对会话|复核终端|term_api|session-original|梳理跨端/);
  deactivate();
  await start();
  await tick(90); await tick(90);
  assert.equal(sends().length,1);
  await tick(540); await tick(90); await tick(90);
  assert.equal(sends().length,1);
  edit(d => d.mail[id].push(mail(id,6,"term_original","term_api","new private assignment")));
  await tick(); await tick(90); await tick(90);
  assert.equal(sends().length,2);
  assert.doesNotMatch(sends()[1].join(" "),/private|#2/);
});

test("无面板冷启读取既有授权，异常扫描后重新计时，其他 Run 不获授权", async t => {
  const {start,tick,enable,sends,id} = harness(t);
  seed(2);
  edit(d => { d.live.agent.other = {state:"done"}; });
  await start();
  await enable();
  deactivate();
  await start(true);
  await tick(60);
  edit(d => { d.live.failure = "orchestration run-list"; });
  await tick();
  edit(d => { delete d.live.failure; });
  await tick(); await tick(60);
  assert.equal(sends().length,0);
  await tick(60); await tick(60);
  assert.equal(sends().length,1);
  assert.equal(sends()[0][sends()[0].indexOf("--to")+1],"run:"+id);
});

test("归档、撤销、重绑、读取失败打断观察，拒绝伪造绑定，独立分屏禁止设置", async t => {
  const {start,tick,rpc,sends,log,id,storage} = harness(t);
  await start();
  const binding = (await rpc("view")).members[0].binding;
  const configure = (enabled,args) => rpc("patrol",{enabled,binding,...args});
  for (const bad of [{binding:"bad"},{id:"run:other"},{enabled:"false"}])
    await assert.rejects(configure(true,bad));
  await Promise.all([configure(true),configure(false)]);
  assert.equal((await rpc("view")).patrol.enabled,false);
  await configure(true);
  await rpc("split",{binding});
  const browser = log().find(a => a[0] === "browser");
  const {origin,hash} = new URL(browser[browser.indexOf("--url")+1]);
  const split = action => fetch(origin+"/board",{method:"POST",
    headers:{origin,authorization:"Bearer "+hash.slice(1)},
    body:JSON.stringify({action,id,enabled:false,binding})});
  assert.equal((await split("patrol")).status,400);
  assert.equal("patrol" in await (await split("view")).json(),false);
  await tick(); await tick(90);
  await rpc("archive",{archived:true});
  assert.deepEqual((await rpc("view")).patrol,{enabled:true,paused:true,archived:true});
  await assert.rejects(configure(true));
  await rpc("archive",{archived:false});
  await tick(90); await tick(90);
  edit(d => { d.live.failure = "orchestration run-list"; });
  await tick();
  edit(d => { delete d.live.failure; });
  await tick(); await tick(90);
  edit(d => { d.live.agent.original = {orcaSessionId:"new-session"}; });
  await tick(90);
  assert.equal((await rpc("view")).patrol.paused,true);
  await assert.rejects(configure(true));
  edit(d => { d.live.terminals = ["api","review"]; });
  await tick(); await tick(90); await tick(90);
  assert.equal((await rpc("view")).patrol.paused,true);
  assert.equal(await rpc("patrol",{enabled:false}),false);
  edit(d => { delete d.live.agent.original; delete d.live.terminals; });
  await tick(); await tick(90); await tick(90);
  assert.equal(sends().length,0);
  storage.set = async () => { throw Error("secret diagnostic"); };
  await assert.rejects(configure(true),/Could not verify patrol settings/);
  storage.get = async () => { throw Error("secret diagnostic"); };
  assert.deepEqual((await rpc("view")).patrol,{unavailable:true});
});

test("CLI 已写入但超时无回执，跨重启不盲重投", async t => {
  const {start,tick,enable,sends} = harness(t);
  await start();
  await enable();
  process.env.SWARM_TEST_TIMEOUT = "1";
  await tick(); await tick(90); await tick(90);
  assert.equal(sends().length,1);
  delete process.env.SWARM_TEST_TIMEOUT;
  await start();
  await tick(900); await tick(90); await tick(90);
  assert.equal(sends().length,1);
});

for (const action of ["archive","patrol","stop"]) {
  test("写入去重凭证时中断：" + action, async t => {
    const {start,tick,enable,sends,storage,rpc,timers} = harness(t);
    await start();
    await enable();
    const set = storage.set;
    let intercepted = false;
    storage.set = async (k,v) => {
      if (k.startsWith("patrol-mail:")) {
        intercepted = true;
        if (action === "stop") deactivate();
        else await rpc(action,{archived:true,enabled:false});
      }
      return set(k,v);
    };
    await tick(); await tick(90); await tick(90);
    assert.ok(intercepted);
    assert.equal(sends().length,0);
    if (action === "stop") {
      assert.equal(timers.size,0);
      await assert.rejects(rpc("patrol",{enabled:false}));
    }
  });
}
