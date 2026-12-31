import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, writeFileSync, copyFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as repoWorker from "../worker.mjs";

const manifest = JSON.parse(readFileSync(new URL("../orca-plugin.json", import.meta.url), "utf8"));
const bundledSkill = readFileSync(new URL("../skills/agent-swarm/SKILL.md", import.meta.url));
const markerName = ".agent-swarm.json";

function tempHome(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "swarm-skill-home-")));
  const saved = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    ORCA_USER_DATA_PATH: process.env.ORCA_USER_DATA_PATH,
  };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.ORCA_USER_DATA_PATH;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

function startWorker(t, worker = repoWorker) {
  let request;
  worker.default({
    panels: { handle: (_, fn) => (request = fn) },
    storage: { keys: async () => [], set: async () => {}, delete: async () => {} },
  });
  t.after(() => worker.deactivate?.());
  return request;
}

function pluginCopy(version, skill, publisher) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "swarm-skill-plugin-")));
  mkdirSync(join(root, "skills", "agent-swarm"), { recursive: true });
  copyFileSync(new URL("../board.mjs", import.meta.url), join(root, "board.mjs"));
  copyFileSync(new URL("../patrol.mjs", import.meta.url), join(root, "patrol.mjs"));
  copyFileSync(new URL("../worker.mjs", import.meta.url), join(root, "worker.mjs"));
  writeFileSync(
    join(root, "orca-plugin.json"),
    JSON.stringify({ ...manifest, version, ...(publisher ? { publisher } : {}) }),
  );
  writeFileSync(join(root, "skills", "agent-swarm", "SKILL.md"), skill);
  return root;
}

const targetDir = (home, parts) => join(home, ...parts);
const agentsDir = (home) => targetDir(home, [".agents", "skills", "agent-swarm"]);
const claudeDir = (home) => targetDir(home, [".claude", "skills", "agent-swarm"]);

function lastEntries(dir) {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

test("检查只返回安全路径与版本，来源字段不变，安装写入受管清单并可再次检查", async (t) => {
  const home = tempHome(t);
  const request = startWorker(t);
  const source = await request({ action: "skillSource", locale: "en" });
  assert.deepEqual(Object.keys(source).sort(), ["pluginKey", "root", "version"]);
  assert.equal(source.pluginKey, "local." + manifest.id);
  assert.equal(source.version, manifest.version);

  const checked = await request({ action: "skillCheck", locale: "en" });
  assert.equal(checked.pluginKey, "local." + manifest.id);
  assert.equal(checked.version, manifest.version);
  assert.deepEqual(
    checked.targets.map(({ id, path, version, installedVersion, state, token }) => ({
      id,
      path,
      version,
      installedVersion,
      state,
      token: /^[a-f0-9]{64}$/.test(token),
    })),
    [
      {
        id: "agents",
        path: "~/.agents/skills/agent-swarm",
        version: manifest.version,
        installedVersion: null,
        state: "missing",
        token: true,
      },
      {
        id: "claude",
        path: "~/.claude/skills/agent-swarm",
        version: manifest.version,
        installedVersion: null,
        state: "missing",
        token: true,
      },
    ],
  );
  assert.ok(!JSON.stringify(checked).includes(home));
  assert.deepEqual(lastEntries(join(home, ".agents")), []);

  const forgedPath = join(home, "forged-path");
  const forged = await request({
    action: "skillCheck",
    locale: "en",
    root: forgedPath,
    path: forgedPath,
    home: forgedPath,
  });
  assert.deepEqual(forged, checked);
  assert.ok(!existsSync(forgedPath));

  const agents = checked.targets.find((target) => target.id === "agents");
  const installed = await request({
    action: "skillInstall",
    destination: "agents",
    token: agents.token,
    path: forgedPath,
    root: forgedPath,
  });
  assert.ok(!existsSync(forgedPath));
  assert.deepEqual(installed, {
    destination: "agents",
    path: "~/.agents/skills/agent-swarm",
    version: manifest.version,
    previous: null,
    state: "current",
  });
  assert.deepEqual(readFileSync(join(agentsDir(home), "SKILL.md")), bundledSkill);
  const marker = JSON.parse(readFileSync(join(agentsDir(home), markerName), "utf8"));
  assert.equal(marker.plugin, "agent-swarm");
  assert.equal(marker.pluginKey, "local." + manifest.id);
  assert.equal(marker.version, manifest.version);
  assert.match(marker.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(readdirSync(join(home, ".agents", "skills")), ["agent-swarm"]);
  assert.deepEqual(lastEntries(join(home, ".claude")), []);

  await assert.rejects(
    request({ action: "skillInstall", destination: "agents", token: agents.token }),
    /out of date/,
  );
  const claude = checked.targets.find((target) => target.id === "claude");
  await request({ action: "skillInstall", destination: "claude", token: claude.token });
  const current = await request({ action: "skillCheck", locale: "en" });
  assert.deepEqual(
    current.targets.map(({ id, state, installedVersion }) => [id, state, installedVersion]),
    [
      ["agents", "current", manifest.version],
      ["claude", "current", manifest.version],
    ],
  );
  assert.ok(!JSON.stringify(current).includes(home));
  assert.equal(lastEntries(join(home, ".agents", "skills")).join(), "agent-swarm");
  assert.equal(lastEntries(join(home, ".claude", "skills")).join(), "agent-swarm");
});

test("更新只在托管摘要未被改动时原子替换，过期检查与来源变化都被拒绝", async (t) => {
  const home = tempHome(t);
  const oldSkill = "---\nname: agent-swarm\ndescription: Older bundled skill.\n---\n\n# Old\n";
  const root = pluginCopy("0.0.1", oldSkill);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const worker = await import(pathToFileURL(join(root, "worker.mjs")).href);
  const request = startWorker(t, worker);

  let checked = await request({ action: "skillCheck", locale: "en" });
  const agents = checked.targets.find((target) => target.id === "agents");
  const claude = checked.targets.find((target) => target.id === "claude");
  await request({ action: "skillInstall", destination: "agents", token: agents.token });

  // A check becomes stale when the bundled source changes before the click.
  const manifestFile = join(root, "orca-plugin.json");
  const newVersion = "0.0.2";
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, version: newVersion }));
  writeFileSync(join(root, "skills", "agent-swarm", "SKILL.md"), bundledSkill);
  await assert.rejects(
    request({ action: "skillInstall", destination: "claude", token: claude.token }),
    /out of date/,
  );
  assert.ok(!existsSync(claudeDir(home)));

  checked = await request({ action: "skillCheck", locale: "en" });
  const update = checked.targets.find((target) => target.id === "agents");
  assert.equal(update.state, "update");
  assert.equal(update.version, newVersion);
  assert.equal(update.installedVersion, "0.0.1");
  await assert.rejects(
    request({ action: "skillUpdate", destination: "agents", token: agents.token }),
    /out of date/,
  );

  // An edited managed file is protected and invalidates the prior check.
  writeFileSync(join(agentsDir(home), "SKILL.md"), oldSkill + "edited\n");
  const edited = await request({ action: "skillCheck", locale: "en" });
  const conflict = edited.targets.find((target) => target.id === "agents");
  assert.equal(conflict.state, "conflict");
  assert.equal(conflict.reason, "edited");
  assert.equal(conflict.installedVersion, "0.0.1");
  await assert.rejects(
    request({ action: "skillUpdate", destination: "agents", token: update.token }),
    /out of date/,
  );
  assert.equal(readFileSync(join(agentsDir(home), "SKILL.md"), "utf8"), oldSkill + "edited\n");

  // Restoring the prior managed digest allows an update, leaving no staging residue.
  writeFileSync(join(agentsDir(home), "SKILL.md"), oldSkill);
  checked = await request({ action: "skillCheck", locale: "en" });
  const fresh = checked.targets.find((target) => target.id === "agents");
  assert.equal(fresh.state, "update");
  const updated = await request({
    action: "skillUpdate",
    destination: "agents",
    token: fresh.token,
  });
  assert.deepEqual(updated, {
    destination: "agents",
    path: "~/.agents/skills/agent-swarm",
    version: newVersion,
    previous: "0.0.1",
    state: "current",
  });
  assert.deepEqual(readFileSync(join(agentsDir(home), "SKILL.md")), bundledSkill);
  const marker = JSON.parse(readFileSync(join(agentsDir(home), markerName), "utf8"));
  assert.equal(marker.version, newVersion);
  assert.deepEqual(readdirSync(join(home, ".agents", "skills")), ["agent-swarm"]);
  const final = await request({ action: "skillCheck", locale: "en" });
  assert.equal(final.targets.find((target) => target.id === "agents").state, "current");
});

test("未知目录、普通文件、符号链接与新增文件均保持原样", async (t) => {
  const home = tempHome(t);
  const request = startWorker(t);
  const skills = join(home, ".claude", "skills");
  const target = claudeDir(home);
  const outside = join(home, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "keep.txt"), "outside");

  const checkFor = async (id, locale = "en") => {
    const result = await request({ action: "skillCheck", locale });
    return result.targets.find((item) => item.id === id);
  };
  const assertRejected = async (action, id, token) => {
    await assert.rejects(
      request({ action, destination: id, token }),
      /out of date/,
    );
  };

  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "SKILL.md"), "mine");
  let item = await checkFor("claude");
  assert.deepEqual([item.state, item.reason], ["conflict", "unmanaged"]);
  await assertRejected("skillInstall", "claude", item.token);
  assert.equal(readFileSync(join(target, "SKILL.md"), "utf8"), "mine");

  rmSync(target, { recursive: true, force: true });
  writeFileSync(target, "not a folder");
  item = await checkFor("claude");
  assert.deepEqual([item.state, item.reason], ["conflict", "path"]);
  await assertRejected("skillInstall", "claude", item.token);
  assert.equal(readFileSync(target, "utf8"), "not a folder");

  rmSync(target, { force: true });
  symlinkSync(outside, target);
  item = await checkFor("claude");
  assert.deepEqual([item.state, item.reason], ["conflict", "symlink"]);
  await assertRejected("skillInstall", "claude", item.token);
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "outside");

  rmSync(target, { force: true });
  rmSync(skills, { recursive: true, force: true });
  const outsideSkills = join(outside, "skills");
  mkdirSync(outsideSkills);
  symlinkSync(outsideSkills, skills);
  item = await checkFor("claude");
  assert.deepEqual([item.state, item.reason], ["conflict", "symlink"]);
  await assertRejected("skillInstall", "claude", item.token);
  assert.equal(existsSync(join(outsideSkills, "agent-swarm")), false);
  rmSync(skills, { force: true });

  const checked = await request({ action: "skillCheck", locale: "en" });
  const agents = checked.targets.find((item) => item.id === "agents");
  await request({ action: "skillInstall", destination: "agents", token: agents.token });
  rmSync(join(agentsDir(home), "SKILL.md"));
  symlinkSync(join(outside, "keep.txt"), join(agentsDir(home), "SKILL.md"));
  item = await checkFor("agents");
  assert.deepEqual([item.state, item.reason], ["conflict", "symlink"]);
  await assertRejected("skillUpdate", "agents", item.token);

  rmSync(join(agentsDir(home), "SKILL.md"));
  writeFileSync(join(agentsDir(home), "SKILL.md"), bundledSkill);
  writeFileSync(join(agentsDir(home), "extra.txt"), "extra");
  item = await checkFor("agents");
  assert.deepEqual([item.state, item.reason], ["conflict", "edited"]);
  await assertRejected("skillUpdate", "agents", item.token);
  assert.equal(readFileSync(join(agentsDir(home), "extra.txt"), "utf8"), "extra");

  rmSync(join(agentsDir(home), "extra.txt"));
  mkdirSync(join(agentsDir(home), "nested"));
  item = await checkFor("agents");
  assert.deepEqual([item.state, item.reason], ["conflict", "edited"]);
  await assertRejected("skillUpdate", "agents", item.token);
  assert.equal(lstatSync(join(agentsDir(home), "nested")).isDirectory(), true);
});

test("来源被篡改、含符号链接或含保留清单时检查失败且不写入", async (t) => {
  const home = tempHome(t);
  const root = pluginCopy(manifest.version, bundledSkill);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const worker = await import(pathToFileURL(join(root, "worker.mjs")).href);
  const request = startWorker(t, worker);
  const skillDir = join(root, "skills", "agent-swarm");

  assert.equal((await request({ action: "skillCheck" })).targets.length, 2);
  writeFileSync(join(skillDir, "extra.txt"), "extra");
  await assert.rejects(request({ action: "skillCheck" }), /skill/);
  rmSync(join(skillDir, "extra.txt"));
  symlinkSync("/etc/hosts", join(skillDir, "extra"));
  await assert.rejects(request({ action: "skillCheck" }), /skill/);
  await assert.rejects(
    request({ action: "skillInstall", destination: "agents", token: "a".repeat(64) }),
    /skill/,
  );
  assert.ok(!existsSync(join(home, ".agents")));

  rmSync(join(skillDir, "extra"));
  writeFileSync(
    join(skillDir, markerName),
    JSON.stringify({ plugin: "agent-swarm", version: manifest.version, digest: "0".repeat(64) }),
  );
  await assert.rejects(request({ action: "skillCheck" }), /skill/);
  rmSync(join(skillDir, markerName));

  rmSync(join(skillDir, "SKILL.md"));
  symlinkSync("/etc/hosts", join(skillDir, "SKILL.md"));
  await assert.rejects(request({ action: "skillCheck", locale: "zh" }), /技能/);
  rmSync(join(skillDir, "SKILL.md"));
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: other\ndescription: x\n---\n\nText\n");
  await assert.rejects(request({ action: "skillCheck" }), /skill/);
  assert.ok(!existsSync(join(home, ".agents")));
});

test("托管清单绑定完整 pluginKey，其他并存安装不能接管或覆盖", async (t) => {
  const home = tempHome(t);
  const alphaRoot = pluginCopy(manifest.version, bundledSkill, "alpha");
  const betaRoot = pluginCopy(manifest.version, bundledSkill, "beta");
  t.after(() => {
    rmSync(alphaRoot, { recursive: true, force: true });
    rmSync(betaRoot, { recursive: true, force: true });
  });
  const alpha = await import(pathToFileURL(join(alphaRoot, "worker.mjs")).href);
  const beta = await import(pathToFileURL(join(betaRoot, "worker.mjs")).href);
  const alphaRequest = startWorker(t, alpha);
  const betaRequest = startWorker(t, beta);

  const alphaCheck = await alphaRequest({ action: "skillCheck", locale: "en" });
  assert.equal(alphaCheck.pluginKey, "alpha.agent-swarm");
  const agents = alphaCheck.targets.find((target) => target.id === "agents");
  await alphaRequest({ action: "skillInstall", destination: "agents", token: agents.token });

  const betaCheck = await betaRequest({ action: "skillCheck", locale: "en" });
  assert.equal(betaCheck.pluginKey, "beta.agent-swarm");
  const owned = betaCheck.targets.find((target) => target.id === "agents");
  assert.deepEqual([owned.state, owned.reason], ["conflict", "owner"]);
  assert.equal(owned.installedVersion, manifest.version);
  for (const action of ["skillInstall", "skillUpdate"])
    await assert.rejects(
      betaRequest({ action, destination: "agents", token: owned.token }),
      /out of date/,
    );
  assert.deepEqual(readFileSync(join(agentsDir(home), "SKILL.md")), bundledSkill);
  const marker = JSON.parse(readFileSync(join(agentsDir(home), markerName), "utf8"));
  assert.equal(marker.pluginKey, "alpha.agent-swarm");
  const after = await alphaRequest({ action: "skillCheck", locale: "en" });
  assert.equal(after.targets.find((target) => target.id === "agents").state, "current");
});

test("目的地、凭据校验与分屏隔离均不触达本机技能目录", async (t) => {
  const home = tempHome(t);
  const request = startWorker(t);
  const checked = await request({ action: "skillCheck", locale: "en" });
  const token = checked.targets[0].token;
  for (const destination of [undefined, "", "agents/../claude", "../agents", "/tmp/evil", 42])
    await assert.rejects(
      request({ action: "skillInstall", destination, token }),
      /Choose a supported skill folder/,
    );
  for (const bad of ["", "abc", 42, "0".repeat(64)])
    await assert.rejects(
      request({ action: "skillInstall", destination: "agents", token: bad }),
      /out of date/,
    );
  await assert.rejects(
    request({ action: "skillInstall", destination: "agents", token: "0".repeat(64), locale: "zh" }),
    /过期/,
  );
  assert.ok(!existsSync(join(home, ".agents")));

  const map = await repoWorker.serve("run-1", request);
  t.after(() => map.server.close());
  const { origin, hash } = new URL(map.url);
  for (const action of ["skillCheck", "skillInstall", "skillUpdate", "skillRemove"]) {
    const response = await fetch(origin + "/board", {
      method: "POST",
      headers: { origin, authorization: "Bearer " + hash.slice(1) },
      body: JSON.stringify({ action, destination: "agents", token }),
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /unavailable/);
  }
  assert.ok(!existsSync(join(home, ".agents")));
});

test("客户端检测只提示配置或可执行文件，共享客户端仅产生一个写入目标", async t => {
  const home = tempHome(t);
  const request = startWorker(t);
  const previous = process.env.PATH;
  process.env.PATH = home;
  t.after(() => { process.env.PATH = previous; });
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, process.platform === "win32" ? "omp.cmd" : "omp"),
    "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const { targets } = await request({ action: "skillCheck" });
  assert.deepEqual(targets.map(item => item.clients), [
    [{ id: "codex", detected: true }, { id: "omp", detected: true },
      { id: "gemini", detected: false }],
    [{ id: "claude", detected: false }],
  ]);
  assert.ok(!existsSync(agentsDir(home)));
  await request({ action: "skillInstall", destination: "claude", token: targets[1].token });
  assert.equal((await request({ action: "skillCheck" })).targets[1].clients[0].detected, false);
  writeFileSync(join(home, ".claude", "settings.json"), "{}");
  assert.equal((await request({ action: "skillCheck" })).targets[1].clients[0].detected, true);
});

test("移除拒绝硬链接、修改的清单、跨路径副本与确认后改变的文件", async t => {
  const home = tempHome(t);
  const request = startWorker(t);
  const check = async () => (await request({ action: "skillCheck" })).targets;
  const [missing] = await check();
  await request({ action: "skillInstall", destination: "agents", token: missing.token });
  const [current] = await check();
  const remove = (target = current) =>
    request({ action: "skillRemove", destination: target.id, token: target.token });
  const dir = agentsDir(home);
  const marker = join(dir, markerName);
  const original = readFileSync(marker);
  const skill = join(dir, "SKILL.md");
  const alias = join(home, "link");
  for (const path of [skill, marker]) {
    linkSync(path, alias);
    assert.equal((await check())[0].reason, "linked");
    await assert.rejects(remove(), /out of date/);
    rmSync(alias);
  }
  mkdirSync(claudeDir(home), { recursive: true });
  for (const file of [markerName, "SKILL.md"])
    copyFileSync(join(dir, file), join(claudeDir(home), file));
  const [, copied] = await check();
  assert.equal(copied.reason, "owner");
  await assert.rejects(remove(copied), /out of date/);
  writeFileSync(marker, JSON.stringify({ ...JSON.parse(original), version: "0.0.1" }) + "\n");
  assert.equal((await check())[0].state, "conflict");
  await assert.rejects(remove(), /out of date/);
  writeFileSync(marker, original);
  writeFileSync(skill, "keep");
  await assert.rejects(remove(), /out of date/);
  assert.equal(readFileSync(skill, "utf8"), "keep");
  writeFileSync(skill, bundledSkill);
  assert.equal((await remove()).state, "missing");
  assert.deepEqual(lastEntries(join(home, ".agents", "skills")), []);
  assert.deepEqual(readFileSync(join(claudeDir(home), "SKILL.md")), bundledSkill);
  await assert.rejects(remove(), /out of date/);
});

test("OMP 原生同名文件仅提示，不接管；符号链接不追踪", async t => {
  const home = tempHome(t);
  const request = startWorker(t);
  const check = () => request({ action: "skillCheck" });
  assert.equal((await check()).ompNative, "missing");
  const native = join(home, ".omp", "agent", "skills", "agent-swarm");
  mkdirSync(native, { recursive: true });
  const file = join(native, "SKILL.md");
  writeFileSync(file, "native");
  const { ompNative, targets } = await check();
  assert.equal(ompNative, "present");
  assert.deepEqual(targets.map(item => item.id), ["agents", "claude"]);
  await assert.rejects(request({ action: "skillRemove", destination: "omp",
    token: targets[0].token }), /supported skill folder/);
  await request({ action: "skillInstall", destination: "agents", token: targets[0].token });
  await request({ action: "skillRemove", destination: "agents", token: (await check()).targets[0].token });
  assert.equal(readFileSync(file, "utf8"), "native");
  rmSync(native, { recursive: true });
  symlinkSync(home, native);
  assert.equal((await check()).ompNative, "unknown");
});
