import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { once } from "node:events";
import { openBoard, orca, selector, copyFor, language, pluginIdentity } from "./board.mjs";
import { createPatrol } from "./patrol.mjs";

// Only the sidebar may ask for a local installation path. Recheck the files on
// demand so that a removed skill never yields a stale installation command.
function skillSource(locale) {
  const { root, pluginKey, version } = skillBundle(locale);
  return { root, pluginKey, version };
}
const skillDestinations = [
  { id: "agents", parts: [".agents", "skills", "agent-swarm"], clients: ["codex", "omp", "gemini"] },
  { id: "claude", parts: [".claude", "skills", "agent-swarm"], clients: ["claude"] },
];

// Detection is advisory. Never launch a client or use its path as a write target.
function detectClient(home, id) {
  const config = join(home, "." + id);
  // Installing here can itself create .claude/skills. Do not count that as a client.
  if (lstatSync(config, { throwIfNoEntry: false })?.isDirectory() &&
      (id !== "claude" || readdirSync(config).some(name => name !== "skills"))) return true;
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  return (process.env.PATH || "").split(delimiter).some(folder =>
    isAbsolute(folder) && extensions.some(ext => {
      try {
        const file = statSync(join(folder, id + ext), { throwIfNoEntry: false });
        return file?.isFile() && (ext !== "" || (file.mode & 0o111) !== 0);
      } catch {
        return false;
      }
    }));
}
const skillFile = "SKILL.md";
const skillMarker = ".agent-swarm.json";
const skillKeyPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.agent-swarm$/;
const skillVersionPattern = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const skillDigestPattern = /^[a-f0-9]{64}$/;
const skillErrors = {
  en: {
    destination: "Choose a supported skill folder.",
    home: "Could not locate your home folder.",
    stale: "The skill check is out of date. Check again before making changes.",
    read: "Could not inspect the local skill folder.",
    write: "Could not change the skill at {n}.",
    cleanup: "Target changed. Check the previous copy at {n} before continuing.",
    restore: "Could not restore the previous skill folder at {n}.",
  },
  "zh-CN": {
    destination: "请选择受支持的技能目录。",
    home: "无法定位用户主目录。",
    stale: "技能检查结果已过期，请重新检查后再操作。",
    read: "无法检查本地技能目录。",
    write: "无法更改 {n} 中的技能。",
    cleanup: "目标已变更，请先检查留在 {n} 的旧副本。",
    restore: "无法恢复 {n} 中原有的技能目录。",
  },
};
const skillCopy = (locale) => skillErrors[language(locale)];
const skillFailure = (message) => Object.assign(Error(message), { skillFailure: true });
const skillHash = (data) => createHash("sha256").update(data).digest("hex");

function validMarker(marker) {
  return (
    marker &&
    typeof marker === "object" &&
    !Array.isArray(marker) &&
    marker.plugin === "agent-swarm" &&
    typeof marker.pluginKey === "string" &&
    skillKeyPattern.test(marker.pluginKey) &&
    typeof marker.version === "string" &&
    skillVersionPattern.test(marker.version) &&
    typeof marker.digest === "string" &&
    skillDigestPattern.test(marker.digest)
  );
}

// Preserve the original four-field receipts byte for byte. New receipts also
// bind the destination and detect edits to metadata as well as the Markdown.
function receipt({ pluginKey, version, digest }, destination) {
  const fields = { plugin: "agent-swarm", pluginKey, version, digest };
  if (destination) {
    fields.destination = destination;
    fields.checksum = skillHash(JSON.stringify(fields));
  }
  return JSON.stringify(fields) + "\n";
}

function skillBundle(locale) {
  const source = pluginIdentity(locale);
  try {
    const root = join(source.root, "skills", "agent-swarm");
    const stat = lstatSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error();
    const names = readdirSync(root);
    if (names.length !== 1 || names[0] !== skillFile) throw Error();
    const path = join(root, skillFile);
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1 || realpathSync(path) !== path) throw Error();
    const data = readFileSync(path);
    const skill = data.toString("utf8").replace(/\r\n/g, "\n");
    const header = /^---\n([\s\S]*?)\n---\n(?=\s*\S)/.exec(skill)?.[1];
    if (!header || (header.match(/^name:/gm) || []).length !== 1 ||
        !/^name:[ \t]*(["']?)agent-swarm\1[ \t]*$/m.test(header) ||
        !/^description:[ \t]*\S/m.test(header)) throw Error();
    return { ...source, data, digest: skillHash(data) };
  } catch {
    throw Error(copyFor(locale).skill);
  }
}

function skillHome(locale) {
  try {
    const value = homedir();
    if (typeof value !== "string" || !isAbsolute(value)) throw Error();
    const home = realpathSync(value);
    if (!lstatSync(home).isDirectory()) throw Error();
    return home;
  } catch {
    throw Error(skillCopy(locale).home);
  }
}

function skillToken(source, destination, home, target, digest) {
  return skillHash(
    JSON.stringify([
      source.pluginKey,
      source.version,
      source.digest,
      home,
      destination.id,
      target.state,
      target.reason ?? null,
      target.installedVersion ?? null,
      digest ?? null,
    ]),
  );
}

function inspectSkill(locale, source, destination, home) {
  const text = skillCopy(locale);
  const path = join(home, ...destination.parts);
  const base = {
    id: destination.id,
    path: "~/" + destination.parts.join("/"),
    version: source.version,
    installedVersion: null,
    state: "missing",
  };
  const finish = (state, { reason, marker = null, digest = null } = {}) => {
    const target = {
      ...base,
      state,
      installedVersion: typeof marker?.version === "string" ? marker.version : null,
      ...(reason ? { reason } : {}),
    };
    target.token = skillToken(source, destination, home, target, digest ?? marker?.digest);
    return { target, marker, digest: digest ?? marker?.digest ?? null };
  };
  const conflict = (reason, marker, digest) =>
    finish("conflict", { reason, marker, digest });

  let current = home;
  for (const part of destination.parts.slice(0, -1)) {
    current = join(current, part);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (e) {
      if (e.code === "ENOENT") return finish("missing");
      throw Error(text.read);
    }
    if (stat.isSymbolicLink()) return conflict("symlink");
    if (!stat.isDirectory()) return conflict("path");
  }
  let stat;
  try {
    stat = lstatSync(path);
  } catch (e) {
    if (e.code === "ENOENT") return finish("missing");
    throw Error(text.read);
  }
  if (stat.isSymbolicLink()) return conflict("symlink");
  if (!stat.isDirectory()) return conflict("path");

  let names;
  try {
    names = readdirSync(path);
  } catch {
    throw Error(text.read);
  }
  if (!names.includes(skillMarker)) return conflict("unmanaged");
  if (names.some((name) => name !== skillMarker && name !== skillFile))
    return conflict("edited");

  let markerStat;
  try {
    markerStat = lstatSync(join(path, skillMarker));
  } catch (e) {
    if (e.code === "ENOENT") return conflict("unmanaged");
    throw Error(text.read);
  }
  if (markerStat.isSymbolicLink()) return conflict("symlink");
  if (!markerStat.isFile() || markerStat.size > 4096) return conflict("unmanaged");
  if (markerStat.nlink !== 1) return conflict("linked");
  let marker;
  try {
    const raw = readFileSync(join(path, skillMarker), "utf8");
    marker = JSON.parse(raw);
    if (!validMarker(marker) || raw !== receipt(marker, marker.destination))
      return conflict("unmanaged");
    if (marker.destination && marker.destination !== destination.id)
      return conflict("owner", marker);
  } catch {
    return conflict("unmanaged");
  }
  if (marker.pluginKey !== source.pluginKey) return conflict("owner", marker);

  let skillStat;
  try {
    skillStat = lstatSync(join(path, skillFile));
  } catch (e) {
    if (e.code === "ENOENT") return conflict("edited", marker);
    throw Error(text.read);
  }
  if (skillStat.isSymbolicLink()) return conflict("symlink", marker);
  if (!skillStat.isFile()) return conflict("path", marker);
  if (skillStat.nlink !== 1) return conflict("linked", marker);
  let digest;
  try {
    digest = skillHash(readFileSync(join(path, skillFile)));
  } catch {
    throw Error(text.read);
  }
  if (digest !== marker.digest) return conflict("edited", marker, digest);
  const state =
    marker.digest === source.digest && marker.version === source.version ? "current" : "update";
  return finish(state, { marker, digest });
}

// OMP's native provider can take precedence over the shared provider. Inspect
// only the default name, without following links, reading settings, or claiming
// to resolve project-specific discovery. This path is never a destination.
function ompNativeSkill(home) {
  try {
    let path = home;
    for (const part of [".omp", "agent", "skills", "agent-swarm", skillFile]) {
      path = join(path, part);
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (!entry) return "missing";
      if (part === skillFile) return entry.isFile() ? "present" : "unknown";
      if (!entry.isDirectory()) return "unknown";
    }
  } catch {
    return "unknown";
  }
}

function checkSkills(locale) {
  const source = skillBundle(locale);
  const home = skillHome(locale);
  return {
    pluginKey: source.pluginKey,
    version: source.version,
    ompNative: ompNativeSkill(home),
    targets: skillDestinations.map(
      (destination) => {
        const clients = destination.clients.map(id => {
          try {
            return { id, detected: detectClient(home, id) };
          } catch {
            return { id, detected: false };
          }
        });
        try {
          return { ...inspectSkill(locale, source, destination, home).target, clients };
        } catch {
          return { id: destination.id, path: "~/" + destination.parts.join("/"), clients,
            version: source.version, state: "conflict", reason: "read", token: "" };
        }
      },
    ),
  };
}

function matchesManaged(dir, marker) {
  if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) return false;
  const names = readdirSync(dir);
  if (names.length !== 2 || !names.includes(skillMarker) || !names.includes(skillFile))
    return false;
  for (const name of names) {
    const stat = lstatSync(join(dir, name));
    if (!stat.isFile() || stat.nlink !== 1) return false;
  }
  return readFileSync(join(dir, skillMarker), "utf8") === receipt(marker, marker.destination)
    && skillHash(readFileSync(join(dir, skillFile))) === marker.digest;
}

function writeSkill(path, source, mode, prior, locale, target) {
  const text = skillCopy(locale);
  const parent = dirname(path);
  const fail = (key) => skillFailure(text[key].replace("{n}", target.path));
  let staging, backup;
  try {
    if (mode === "install") mkdirSync(parent, { recursive: true });
    if (realpathSync(parent) !== parent) throw fail("stale");
    if (mode !== "remove") {
      staging = mkdtempSync(join(parent, ".agent-swarm-"));
      writeFileSync(join(staging, skillFile), source.data, { flag: "wx" });
      writeFileSync(join(staging, skillMarker), receipt(source, target.id), { flag: "wx" });
      if (!matchesManaged(staging, { ...source, destination: target.id })) throw fail("write");
    }
    if (mode !== "install") {
      const old = join(parent, ".agent-swarm-" + randomBytes(12).toString("hex") + ".old");
      renameSync(path, old);
      backup = old;
      if (!matchesManaged(backup, prior)) throw fail("stale");
    }
    if (lstatSync(path, { throwIfNoEntry: false })) throw fail("stale");
    if (staging) {
      renameSync(staging, path);
      staging = undefined;
    }
  } catch (e) {
    if (backup) {
      try {
        if (lstatSync(path, { throwIfNoEntry: false })) throw Error();
        renameSync(backup, path);
      } catch {
        throw fail("restore");
      }
    }
    if (e?.skillFailure) throw e;
    throw fail("write");
  } finally {
    if (staging) rmSync(staging, { recursive: true, force: true });
  }
  // Never recursively delete a previously installed directory. Leave unexpected
  // files in the private backup and report failure instead of deleting them.
  if (backup) {
    try {
      if (!matchesManaged(backup, prior)) throw Error();
      rmSync(join(backup, skillFile));
      rmSync(join(backup, skillMarker));
      rmdirSync(backup);
    } catch {
      const location = target.path.replace(/agent-swarm$/, basename(backup));
      throw skillFailure(text.cleanup.replace("{n}", location));
    }
  }
}

function applySkill(locale, mode, destinationId, token) {
  const text = skillCopy(locale);
  const destination = skillDestinations.find((item) => item.id === destinationId);
  if (!destination) throw Error(text.destination);
  if (typeof token !== "string" || !skillDigestPattern.test(token)) throw Error(text.stale);
  const source = skillBundle(locale);
  const home = skillHome(locale);
  const state = inspectSkill(locale, source, destination, home);
  const target = state.target;
  const allowed = mode === "install" ? ["missing"] :
    mode === "remove" ? ["current", "update"] : ["update"];
  if (!allowed.includes(target.state) || target.token !== token) throw Error(text.stale);
  writeSkill(join(home, ...destination.parts), source, mode, state.marker, locale, target);
  return {
    destination: destination.id,
    path: target.path,
    version: source.version,
    previous: target.installedVersion,
    state: mode === "remove" ? "missing" : "current",
  };
}

// A split is scoped to one run. Its bearer token stays out of HTTP requests' paths.
export async function serve(id, request, getLocale = () => "en") {
  const token = randomBytes(32).toString("hex");
  const html = readFileSync(new URL("./panel.html", import.meta.url));
  let origin, timer;
  const server = createServer(async (req, res) => {
    // Capture once, so a hot switch never mixes a response header and body.
    const locale = language(getLocale());
    const text = copyFor(locale);
    res.setHeader("Content-Language", locale);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    if ("http://" + req.headers.host === origin) {
      if (req.url === "/" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (
        req.url === "/board" &&
        req.method === "POST" &&
        req.headers.origin === origin &&
        req.headers.authorization === "Bearer " + token
      ) {
        try {
          let raw = "";
          req.setEncoding("utf8");
          for await (const part of req) {
            raw += part;
            if (raw.length > 30000) throw Error(text.tooLarge);
          }
          const { action, body, target, before, binding, layout } = JSON.parse(raw) ?? {};
          if (!["view", "older", "tasks", "post", "focus", "layoutGet", "layoutSet"].includes(action)) throw Error(text.unavailable);
          timer.refresh();
          const value = await request({ action, id, body, target, before, binding, layout, locale });
          // Even a custom view handler must not export sidebar-only preferences.
          const result = action === "view" && value?.patrol
            ? { ...value, patrol: undefined } : value;
          return res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(result));
        } catch (e) {
          return res.writeHead(400).end(e instanceof SyntaxError ? text.invalid : e.message);
        }
      }
    }
    res.writeHead(403).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening").catch(() => {
    throw Error(copyFor(getLocale()).server);
  });
  origin = "http://127.0.0.1:" + server.address().port;
  timer = setTimeout(() => server.close(), 5 * 60 * 1000).unref();
  server.once("close", () => clearTimeout(timer));
  return { url: origin + "/#" + token, server };
}

// Each Run has its own key in Orca's plugin-private store. No paths, mail or
// terminal details are persisted. Archive and patrol writes share a per-Run queue.
function archives(storage) {
  const key = (id) => "archived:" + id;
  const failure = (locale) =>
    Error(
      locale === "zh-CN"
        ? "无法确认本地归档状态，请检查插件存储权限或容量并刷新。"
        : "Could not verify local archives. Check plugin storage permissions or capacity and refresh.",
    );

  async function keys(locale) {
    try {
      const values = await storage.keys();
      if (!Array.isArray(values)) throw Error();
      return new Set(values);
    } catch {
      throw failure(locale);
    }
  }
  async function update(id, archived, locale) {
    const { run } = await orca(locale, "orchestration", "run-show", "--id", id, "--full");
    if (run?.id !== id || run.legacy || !run.objective?.startsWith("[orca-swarm] "))
      throw Error(copyFor(locale).notFound);
    try {
      if (archived) await storage.set(key(id), true);
      else await storage.delete(key(id));
    } catch {
      throw failure(locale);
    }
    if ((await keys(locale)).has(key(id)) !== archived) throw failure(locale);
    return { id, archived };
  }
  return {
    async list(rows, locale) {
      const stored = await keys(locale);
      return rows.map((row) => ({ ...row, archived: stored.has(key(row.id)) }));
    },
    async has(id, locale) {
      return (await keys(locale)).has(key(id));
    },
    set: update,
  };
}

// Keep member details in the worker. Only a current binding can navigate to a terminal.
export function alertRow({ attention, ...row }) {
  const items = [];
  const add = (m, kind, seq = null) => items.push({
    kind, name: m?.name ?? null, seq,
    target: m?.presence === "online" ? m.address : null,
    binding: m?.presence === "online" ? m.binding : null,
  });
  const members = new Map(attention?.members.filter(m => !m.retired).map(m => [m.name, m]));
  const reported = new Set();
  if (attention?.historyComplete) {
    for (const { name, kind, seq } of attention.items) {
      const member = members.get(name);
      if (!member || kind === "offline") continue;
      reported.add(name);
      add(member, kind, seq);
    }
  } else add(null, "unknown");
  for (const m of members.values()) {
    if (m.presence === "unbound") continue;
    if (m.presence === "offline") add(m, "offline");
    else if (m.presence !== "online" || !["waiting", "blocked", "working", "done"].includes(m.state))
      add(m, "unknown");
    else if (!reported.has(m.name) && (m.state === "blocked" || m.state === "waiting"))
      add(m, m.state);
  }
  return { ...row, coordinatorUnbound: members.get("coordinator")?.presence === "unbound", alerts: items };
}

// Persist opaque identities only. A partial scan cannot resolve previously known
// items. Record before delivery so a restart or failed notification never loops.
export function alertMonitor(api) {
  const key = "pending:v1";
  let stopped = false, lastStatus;
  async function publish(rows, locale) {
    if (!api.host?.call || stopped) return;
    const zh = locale === "zh-CN";
    const current = new Set();
    const uncertain = new Set();
    let unknown = 0;
    for (const row of rows ?? []) {
      const run = digest([row.id, row.created]);
      for (const item of row.alerts) {
        const scope = run + digest([item.name, item.seq != null]);
        if (item.kind === "unknown") {
          uncertain.add(item.name ? scope : run);
          unknown++;
          continue;
        }
        current.add(scope + digest([item.kind, item.seq]));
      }
    }
    const n = current.size;
    const status = {
      id: "pending",
      text: rows ? "Swarm " + n + (unknown ? " + ?" : "") : "Swarm ?",
      tooltip: !rows ? (zh ? "无法核实蜂巢状态" : "Swarm status unavailable")
        : zh ? `待处理 ${n} · 未知 ${unknown} · 打开 Swarm`
        : `${n} pending · ${unknown} unknown · Open Swarm`,
      tone: n ? "warning" : "neutral",
    };
    const signature = JSON.stringify(status);
    if (lastStatus !== signature) {
      try {
        await api.host.call("statusBar.update", status);
        lastStatus = signature;
      } catch { /* A headless host has no status bar. */ }
    }
    if (!rows || stopped) return;
    try {
      const stored = await api.storage.get(key);
      const previous = new Set(Array.isArray(stored) ? stored : []);
      const fresh = [...current].filter(id => !previous.has(id)).length;
      for (const id of previous) {
        if (typeof id === "string" && (uncertain.has(id.slice(0, 32)) || uncertain.has(id.slice(0, 64))))
          current.add(id);
      }
      if (!Array.isArray(stored) || fresh || current.size !== previous.size)
        await api.storage.set(key, [...current]);
      if (fresh && Array.isArray(stored) && !stopped)
        await api.host.call("notifications.show", {
          title: "Agent Swarm",
          body: zh ? `新增 ${fresh} 项待处理，打开 Swarm 查看。` : `${fresh} new pending · Open Swarm to review.`,
        });
    } catch { /* Without reliable deduplication the sidebar is the fallback. */ }
  }
  return { publish, stop() { stopped = true; } };
}

function validLayout(layout) {
  return Array.isArray(layout) && layout.length <= 256 && layout.every(point =>
    Array.isArray(point) && point.length === 3 &&
    typeof point[0] === "string" && point[0].length > 0 && point[0].length <= 128 &&
    point.slice(1).every(n => Number.isFinite(n) && n >= 0 && n <= 1));
}

let dispose;
export function deactivate() {
  dispose?.();
  dispose = undefined;
}

function patrolReady(id, snapshot, binding) {
  const lead = snapshot.members[0];
  return snapshot.historyComplete === true && !snapshot.errors?.length && !!binding &&
    lead?.name === "coordinator" && lead.address === "run:" + id &&
    lead.presence === "online" && lead.binding === binding &&
    ["working", "waiting", "blocked", "done"].includes(lead.state);
}
// Native Git worktree IDs are <repoId>::<path>. Folder IDs stand alone.
// Keep paths and membership out of both panel messages and private storage.
function workspaceKeys(id) {
  const separator = id.indexOf("::");
  const project = separator > 0 && !id.startsWith("folder:") ? id.slice(0, separator) : id;
  return [digest(["workspace", id]), digest(["project", project])];
}
function digest(parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}
// workspace.readContext identifies the focused folder but not its Bot's project.
// Orca 1.4.329 keeps that relation in the active profile, not in bot.json
// (skillProjects grants skill discovery only). Return only repository IDs.
async function botProjects(folderId, locale) {
  let db;
  try {
    let root = process.env.ORCA_USER_DATA_PATH;
    if (!root) {
      const plugins = dirname(dirname(pluginIdentity(locale).root));
      if (basename(plugins) !== "plugins") return null;
      root = dirname(plugins);
    }
    const { activeProfileId } = JSON.parse(readFileSync(join(root, "orca-profile-index.json"), "utf8"));
    if (typeof activeProfileId !== "string" || !/^[\w-]+$/.test(activeProfileId)) return null;
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(join(root, "profiles", activeProfileId, "profile-state.db"), { readOnly: true });
    const bot = db.prepare(`
      SELECT b.value ->> 'projectId' AS projectId
      FROM profile_state_documents d, json_each(d.payload) b
      WHERE d.domain = 'bots' AND b.value ->> 'folderWorkspaceId' = ?
    `).get(folderId);
    if (!bot) return null;
    if (!bot.projectId) return [];
    const repos = db.prepare(`
      WITH project AS (
        SELECT p.value AS data FROM profile_state_documents d, json_each(d.payload) p
        WHERE d.domain = 'projects' AND p.value ->> 'id' = $project
      )
      SELECT source.value AS id FROM project, json_each(data, '$.sourceRepoIds') source
      UNION SELECT member.value ->> 'repoId' FROM project, json_each(data, '$.members') member
      UNION SELECT setup.value ->> 'repoId' FROM profile_state_documents d, json_each(d.payload) setup
        WHERE d.domain = 'projectHostSetups' AND setup.value ->> 'projectId' = $project
    `).all({ $project: bot.projectId });
    return repos.filter(r => typeof r.id === "string" && r.id).map(r => digest(["project", r.id]));
  } catch {
    // A missing or incompatible profile must not break ordinary folder filtering.
    return null;
  } finally {
    db?.close();
  }
}
const projectKeyOf = id => digest(["project", id]);
const runKeyOf = row => digest([row.id, row.created]);

// Directory and focus must be available even before the first Run or storage write.
async function projectDirectory(api, locale) {
  const names = new Map(), paths = new Map(), identities = new Map();
  const add = (id, name, path) => {
    if (!id) return;
    const key = projectKeyOf(id);
    if (!names.has(key)) names.set(key, name || (path && basename(path)) || id);
    if (path && isAbsolute(path)) {
      const prior = paths.get(path);
      paths.set(path, prior === undefined || prior === key ? key : null);
    }
  };
  const call = async method => {
    try { return await api.host.call(method, {}); }
    catch { return null; } // Older hosts may lack an individual directory API.
  };
  if (!api.host?.call) return { names, paths, current: null };
  const [context, projects, spaces] = await Promise.all([
    call("workspace.readContext"), call("project.list"), call("workspace.list"),
  ]);
  for (const p of projects?.projects ?? []) add(p.id, p.name, p.path);
  for (const w of spaces?.workspaces ?? []) {
    const folder = w.id.startsWith("folder:");
    const repo = w.projectId || (folder && w.id);
    add(repo, w.project || (w.kind === "folder" && w.name), w.path);
    if (repo && w.path && !folder) identities.set(w.id, repo + "::" + w.path);
  }
  let id = context?.workspaceId;
  if (id?.startsWith("identity:")) {
    const identity = id;
    id = identities.get(identity);
    if (!id) {
      const result = await orca(locale, "worktree", "show", "--worktree", identity).catch(() => null);
      id = result?.worktree?.id;
    }
  } else if (id?.startsWith("id:")) id = id.slice(3);
  // `worktree show active` resolves the caller's cwd, not the selected sidebar.
  if (!id || !spaces?.workspaces || spaces.truncated || projects?.truncated) {
    const page = await orca(locale, "worktree", "ps").catch(() => null);
    const active = [];
    for (const w of page?.worktrees ?? []) {
      const folder = w.worktreeId.startsWith("folder:");
      add(folder ? w.worktreeId : w.repoId, folder ? w.displayName : w.repo, w.path);
      if (w.isActive) active.push(w.worktreeId);
    }
    if (!id && !page?.truncated && active.length === 1) id = active[0];
  }
  if (!projects?.projects || projects.truncated) {
    const result = await orca(locale, "repo", "list").catch(() => null);
    for (const repo of result?.repos ?? []) add(repo.id, repo.displayName, repo.path);
  }
  if (!id) return { names, paths, current: null };
  const [workspace, project] = workspaceKeys(id);
  const linked = id.startsWith("folder:") ? await botProjects(id.slice(7), locale) : null;
  return { names, paths, current: { workspace, project, linked } };
}

function affiliations(api) {
  const key = "affiliations:v1", overrideKey = "project-overrides:v1";
  let index, dirty = false, saving = Promise.resolve();
  async function observe(rows) {
    if (!rows.length) return;
    if (!index) {
      try { index = new Map(await api.storage?.get?.(key)); }
      catch { return; } // Never overwrite an unreadable history.
    }
    for (const row of rows) {
      const run = runKeyOf(row), known = new Set(index.get(run));
      for (const member of row.attention.members) {
        if (member.workspace) for (const value of workspaceKeys(member.workspace)) known.add(value);
      }
      const evidence = row.attention.projectEvidence;
      for (const project of evidence.projects) known.add(projectKeyOf(project));
      if (known.size > (index.get(run)?.length ?? 0)) {
        index.set(run, [...known]);
        dirty = true;
      }
    }
    if (dirty && api.storage?.get) {
      try {
        await api.storage.set(key, [...index]);
        dirty = false;
      } catch { /* Keep session associations when storage is full. */ }
    }
  }
  const failure = locale => Error(locale === "zh-CN" ? "无法核实项目关联，请检查插件存储后刷新。" :
    "Could not verify project associations. Check plugin storage and refresh.");
  async function overrides(locale) {
    try { return new Map(await api.storage?.get?.(overrideKey)); }
    catch { throw failure(locale); }
  }
  function associate(row, projectKey, locale) {
    // Serialize the shared preference independently of archiving and patrol.
    const operation = saving.then(async () => {
      const run = runKeyOf(row), values = await overrides(locale);
      if (projectKey === null) values.delete(run);
      else values.set(run, projectKey);
      try {
        if (values.size) await api.storage.set(overrideKey, [...values]);
        else await api.storage.delete(overrideKey);
      } catch { throw failure(locale); }
      if (((await overrides(locale)).get(run) ?? null) !== projectKey) throw failure(locale);
      return { id: row.id, projectKey };
    });
    saving = operation.catch(() => {});
    return operation;
  }
  async function match(rows, { names, paths, current }, locale) {
    const manual = await overrides(locale);
    const defaultScope = !current ? "all" : !current.linked ? "project" : current.linked.length ? "linked" : "workspace";
    for (const row of rows) {
      const run = runKeyOf(row);
      const known = new Set(index?.get(run));
      // A later conflicting registration can invalidate a historical inference.
      // Recompute it from the current evidence rather than persisting it as live.
      const evidence = row.projectEvidence;
      for (const id of evidence.workspaces) for (const value of workspaceKeys(id)) known.add(value);
      for (const path of evidence.paths) {
        const key = paths.get(path);
        if (key) known.add(key);
      }
      delete row.projectEvidence;
      row.manualProject = manual.get(run) ?? null;
      const projects = row.manualProject ? new Set([row.manualProject]) : known;
      row.projects = [];
      for (const key of projects) if (names.has(key)) row.projects.push({ key, name: names.get(key) });
      if (!current) continue;
      const { workspace, project, linked } = current;
      row.affinity = !row.manualProject && known.has(workspace) ? "workspace" : projects.has(project) ? "project" : "other";
      if (linked) row.linkedProject = linked.some(key => projects.has(key));
    }
    return { rows, projects: Array.from(names, ([key, name]) => ({ key, name })), defaultScope };
  }
  return { observe, associate, match };
}
export default function activate(api) {
  deactivate();
  const archive = archives(api.storage);
  const associations = affiliations(api);
  const boards = new Map();
  const maps = new Map();
  const monitor = alertMonitor(api);
  const patrol = createPatrol(api.storage);
  const pending = new Map();
  let polling, scan, checking, stopped = false;
  // Invalidate any in-flight reservation immediately, even while a prior
  // configuration write for this Run is still waiting for verification.
  async function change(id, locale, operation) {
    patrol.reset(id);
    const prior = pending.get(id) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(() => {
      if (stopped) throw Error(copyFor(locale).unavailable);
      return operation();
    });
    pending.set(id, next);
    try {
      return await next;
    } finally {
      patrol.reset(id);
      if (pending.get(id) === next) pending.delete(id);
    }
  }
  function directory(locale) {
    if (stopped) throw Error(copyFor(locale).unavailable);
    if (!boards.has(locale)) boards.set(locale, openBoard(locale));
    if (scan) return scan.locale === locale ? scan.promise
      : scan.promise.catch(() => {}).then(() => directory(locale));
    const samples = [];
    const promise = boards.get(locale).list({ attention: true, inspect: sample => samples.push(sample) })
      .then(async rows => {
        await associations.observe(rows);
        return rows.map(row => ({ ...alertRow(row), projectEvidence: row.attention.projectEvidence }));
      })
      .then(async rows => {
        await monitor.publish(rows, locale);
        return { rows, samples };
      }, async error => {
        patrol.reset();
        await monitor.publish(null, locale);
        throw error;
      }).finally(() => { scan = null; });
    scan = { locale, promise };
    return promise;
  }
  dispose = () => {
    stopped = true;
    clearInterval(polling);
    monitor.stop();
    patrol.stop();
    for (const s of maps.values()) s.server.close();
  };
  let theme;
  let splitLocale = language(Intl.DateTimeFormat().resolvedOptions().locale);
  async function request({
    action,
    id,
    archived,
    created,
    projectKey,
    enabled,
    body,
    target,
    binding,
    destination,
    token,
    before,
    layout,
    theme: panelTheme,
    locale: requestedLocale,
  }, split = false) {
    const locale = language(requestedLocale);
    if (stopped) throw Error(copyFor(locale).unavailable);
    const text = copyFor(locale);
    if (action === "skillSource") return skillSource(locale);
    if (action === "skillCheck") return checkSkills(locale);
    if (action === "skillInstall") return applySkill(locale, "install", destination, token);
    if (action === "skillRemove") return applySkill(locale, "remove", destination, token);
    if (action === "skillUpdate") return applySkill(locale, "update", destination, token);
    if (action === "locale" || action === "split") splitLocale = locale;
    if (action === "locale") return true;
    if (!boards.has(locale)) boards.set(locale, openBoard(locale));
    const b = boards.get(locale);
    if (action === "theme" || action === "split") theme = panelTheme;
    if (action === "theme") return true;
    if (action === "layoutGet" || action === "layoutSet") {
      if (typeof id !== "string" || !/^run[_-][\w-]{1,240}$/.test(id)) throw Error(text.missingRun);
      const key = "layout:" + id;
      if (action === "layoutGet") {
        const value = await api.storage.get(key);
        return { layout: validLayout(value) ? value : [] };
      }
      if (!validLayout(layout)) throw Error(text.invalid);
      await api.storage.set(key, layout);
      return true;
    }
    if (action === "list" || action === "associate") {
      const [snapshot, catalog] = await Promise.all([directory(locale), projectDirectory(api, locale)]);
      if (action === "associate") {
        const row = snapshot.rows.find(r => r.id === id && r.created === created);
        if (!row) throw Error(text.notFound);
        if (projectKey !== null && !catalog.names.has(projectKey)) throw Error(text.invalid);
        return associations.associate(row, projectKey, locale);
      }
      return associations.match(await archive.list(snapshot.rows, locale), catalog, locale);
    }
    if (action === "archive") {
      if (typeof id !== "string" || !/^run[_-][\w-]{1,243}$/.test(id)) throw Error(text.missingRun);
      if (typeof archived !== "boolean") throw Error(text.invalid);
      return change(id, locale, () => archive.set(id, archived, locale));
    }
    if (action === "patrol") {
      if (split || !api.host?.call || typeof enabled !== "boolean" || typeof id !== "string" ||
          !/^run[_-][\w-]{1,230}$/.test(id)) throw Error(text.invalid);
      return change(id, locale, async () => {
        if (enabled) {
          const snapshot = await b.attention(id, true);
          if (!patrolReady(id, snapshot, binding) || await archive.has(id, locale))
            throw Error(text.invalid);
        }
        // Revocation needs neither a live coordinator nor readable Run mail.
        if (stopped) throw Error(text.unavailable);
        try {
          await patrol.configure(id, enabled ? binding : null);
        } catch {
          throw Error(locale === "zh-CN" ? "无法核实巡检设置，请刷新后重试。"
            : "Could not verify patrol settings. Refresh and retry.");
        }
        return enabled;
      });
    }
    if (action === "view") {
      const result = await b.view(id);
      if (!split && api.host?.call) {
        try {
          await pending.get(id);
          const saved = await patrol.setting(id);
          const archived = await archive.has(id, locale);
          result.patrol = {
            enabled: !!saved, archived,
            paused: !!saved && (archived || !patrolReady(id, result, saved)),
          };
        } catch { result.patrol = { unavailable: true }; }
      }
      return result;
    }
    if (action === "older") return b.older(id, before);
    if (action === "tasks") return b.tasks(id, before);
    if (action === "post") return b.post(id, target, body, binding);
    if (action === "focus") {
      const m = await b.recipient(id, target, binding);
      const result = await orca(locale, "terminal", "switch", "--terminal", m.handle);
      if (!result.focus?.navigated) throw Error(text.focus);
      return true;
    }
    if (action === "split") {
      const coordinator = await b.recipient(id, "run:" + id, binding);
      if (!maps.has(id)) {
        const map = await serve(
          id,
          async (params) => {
            const result = await request(params, true);
            if (params.action === "view") return { ...result, theme, locale: params.locale };
            return result;
          },
          () => splitLocale,
        );
        maps.set(id, map);
        map.server.on("close", () => maps.delete(id));
      }
      await orca(
        locale,
        "browser",
        "tab",
        "create",
        "--url",
        maps.get(id).url,
        "--worktree",
        selector(coordinator.workspace),
        "--split",
        "right",
        "--focus",
      );
      return true;
    }
    throw Error(text.unavailable);
  }
  api.panels?.handle("swarm", params => request(params));
  api.commands?.register("openSwarm", async () => {
    await orca(splitLocale, "plugin", "open", pluginIdentity(splitLocale).pluginKey, "--panel", "swarm");
  });
  if (api.host?.call) {
    async function check() {
      const locale = splitLocale;
      try {
        const { samples } = await directory(locale);
        if (!stopped) await patrol.scan(samples.filter(s => !pending.has(s.id)), boards.get(locale), locale);
      } catch {
        // An interrupted observation is never evidence of continuous silence.
        patrol.reset();
      }
    }
    function poll() {
      if (stopped) return;
      return checking ??= check().finally(() => { checking = null; });
    }
    polling = setInterval(poll, 30000);
    polling.unref?.();
    poll();
  }
}
