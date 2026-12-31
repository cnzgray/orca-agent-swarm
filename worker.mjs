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
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { once } from "node:events";
import { openBoard, orca, selector, copyFor, language, pluginIdentity } from "./board.mjs";

// Only the sidebar may ask for a local installation path. Recheck the files on
// demand so that a removed skill never yields a stale installation command.
function skillSource(locale) {
  const source = pluginIdentity(locale);
  try {
    const path = join(source.root, "skills", "agent-swarm", "SKILL.md");
    if (realpathSync(path) !== path) throw Error();
    const skill = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    const header = /^---\n([\s\S]*?)\n---\n(?=\s*\S)/.exec(skill)?.[1];
    if (
      !header ||
      !/^name:[ \t]*(["']?)agent-swarm\1[ \t]*$/m.test(header) ||
      !/^description:[ \t]*\S/m.test(header)
    )
      throw Error();
    return source;
  } catch {
    throw Error(copyFor(locale).skill);
  }
}
const skillDestinations = [
  { id: "agents", parts: [".agents", "skills", "agent-swarm"] },
  { id: "claude", parts: [".claude", "skills", "agent-swarm"] },
];
const skillFile = "SKILL.md";
const skillMarker = ".agent-swarm.json";
const skillKeyPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.agent-swarm$/;
const skillVersionPattern = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const skillDigestPattern = /^[a-f0-9]{64}$/;
const skillErrors = {
  en: {
    destination: "Choose a supported skill folder.",
    home: "Could not locate your home folder.",
    stale: "The skill check is out of date. Check again before installing or updating.",
    read: "Could not inspect the local skill folder.",
    write: "Could not write the skill to {n}.",
    restore: "Could not restore the previous skill folder at {n}.",
  },
  "zh-CN": {
    destination: "请选择受支持的技能目录。",
    home: "无法定位用户主目录。",
    stale: "技能检查结果已过期，请重新检查后再安装或更新。",
    read: "无法检查本地技能目录。",
    write: "无法将技能写入 {n}。",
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

function skillBundle(locale) {
  const source = skillSource(locale);
  try {
    const root = join(source.root, "skills", "agent-swarm");
    const stat = lstatSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error();
    const names = readdirSync(root);
    if (names.length !== 1 || names[0] !== skillFile) throw Error();
    const path = join(root, skillFile);
    const file = lstatSync(path);
    if (!file.isFile() || file.isSymbolicLink() || realpathSync(path) !== path) throw Error();
    const data = readFileSync(path);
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
  if (!markerStat.isFile()) return conflict("unmanaged");
  let marker;
  try {
    const raw = readFileSync(join(path, skillMarker), "utf8");
    if (raw.length > 4096) throw Error();
    marker = JSON.parse(raw);
  } catch {
    return conflict("unmanaged");
  }
  if (!validMarker(marker)) return conflict("unmanaged");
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

function checkSkills(locale) {
  const source = skillBundle(locale);
  const home = skillHome(locale);
  return {
    pluginKey: source.pluginKey,
    version: source.version,
    targets: skillDestinations.map(
      (destination) => inspectSkill(locale, source, destination, home).target,
    ),
  };
}

function matchesManaged(dir, source, prior, locale) {
  const text = skillCopy(locale);
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    throw skillFailure(text.read);
  }
  if (names.length !== 2 || !names.includes(skillMarker) || !names.includes(skillFile))
    return false;
  try {
    const markerStat = lstatSync(join(dir, skillMarker));
    const skillStat = lstatSync(join(dir, skillFile));
    if (markerStat.isSymbolicLink() || !markerStat.isFile()) return false;
    if (skillStat.isSymbolicLink() || !skillStat.isFile()) return false;
    const raw = readFileSync(join(dir, skillMarker), "utf8");
    if (raw.length > 4096) return false;
    let marker;
    try {
      marker = JSON.parse(raw);
    } catch {
      return false;
    }
    if (
      !validMarker(marker) ||
      marker.pluginKey !== source.pluginKey ||
      marker.version !== prior.version ||
      marker.digest !== prior.digest
    )
      return false;
    return skillHash(readFileSync(join(dir, skillFile))) === prior.digest;
  } catch {
    throw skillFailure(text.read);
  }
}

function writeSkill(path, source, update, prior, locale, display) {
  const text = skillCopy(locale);
  const parent = dirname(path);
  const fail = (key) => skillFailure(text[key].replace("{n}", display));
  let staging;
  try {
    mkdirSync(parent, { recursive: true });
    staging = mkdtempSync(join(parent, ".agent-swarm-"));
    writeFileSync(join(staging, skillFile), source.data);
    writeFileSync(
      join(staging, skillMarker),
      JSON.stringify({
        plugin: "agent-swarm",
        pluginKey: source.pluginKey,
        version: source.version,
        digest: source.digest,
      }) + "\n",
    );
    if (!update) {
      renameSync(staging, path);
      staging = undefined;
      return;
    }
    if (!prior) throw fail("stale");
    const backup = join(parent, ".agent-swarm-" + randomBytes(12).toString("hex") + ".old");
    renameSync(path, backup);
    let movedNew = false;
    try {
      if (!matchesManaged(backup, source, prior, locale)) throw fail("stale");
      renameSync(staging, path);
      movedNew = true;
      if (!matchesManaged(backup, source, prior, locale)) throw fail("stale");
      rmSync(backup, { recursive: true, force: true });
      staging = undefined;
    } catch (e) {
      if (movedNew) {
        try {
          renameSync(path, staging);
        } catch {
          throw fail("restore");
        }
      }
      try {
        renameSync(backup, path);
      } catch {
        throw fail("restore");
      }
      throw e?.skillFailure ? e : fail("write");
    }
  } catch (e) {
    if (staging) {
      try {
        rmSync(staging, { recursive: true, force: true });
      } catch {
        if (!e?.skillFailure) throw fail("write");
      }
    }
    if (e?.skillFailure) throw e;
    throw fail("write");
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
  const wanted = mode === "install" ? "missing" : "update";
  if (target.state !== wanted || target.token !== token) throw Error(text.stale);
  if (mode === "update" && !state.marker) throw Error(text.stale);
  writeSkill(
    join(home, ...destination.parts),
    source,
    mode === "update",
    state.marker,
    locale,
    target.path,
  );
  return {
    destination: destination.id,
    path: target.path,
    version: source.version,
    previous: target.installedVersion,
    state: "current",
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
          const { action, body, target, before, binding } = JSON.parse(raw) ?? {};
          if (!["view", "older", "tasks", "post", "focus"].includes(action)) throw Error(text.unavailable);
          timer.refresh();
          const value = await request({ action, id, body, target, before, binding, locale });
          return res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(value));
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
// terminal details are persisted. Serialize opposite requests for the same ID
// before run-show so a slow validation cannot reverse their order.
function archives(storage) {
  const pending = new Map();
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
    async set(id, archived, locale) {
      if (typeof id !== "string" || key(id).length > 256 || !/^run[_-][\w-]+$/.test(id))
        throw Error(copyFor(locale).missingRun);
      if (typeof archived !== "boolean") throw Error(copyFor(locale).invalid);
      const prior = pending.get(id) ?? Promise.resolve();
      const next = prior.catch(() => {}).then(() => update(id, archived, locale));
      pending.set(id, next);
      try {
        return await next;
      } finally {
        if (pending.get(id) === next) pending.delete(id);
      }
    },
  };
}

let dispose;
export function deactivate() {
  dispose?.();
}
export default function activate(api) {
  const archive = archives(api.storage);
  const boards = new Map();
  const maps = new Map();
  dispose = () => {
    for (const s of maps.values()) s.server.close();
  };
  let theme;
  let splitLocale = "en";
  async function request({
    action,
    id,
    archived,
    body,
    target,
    binding,
    destination,
    token,
    before,
    theme: panelTheme,
    locale: requestedLocale,
  }) {
    const locale = language(requestedLocale);
    const text = copyFor(locale);
    if (action === "skillSource") return skillSource(locale);
    if (action === "skillCheck") return checkSkills(locale);
    if (action === "skillInstall") return applySkill(locale, "install", destination, token);
    if (action === "skillUpdate") return applySkill(locale, "update", destination, token);
    if (action === "locale" || action === "split") splitLocale = locale;
    if (action === "locale") return true;
    if (!boards.has(locale)) boards.set(locale, openBoard(locale));
    const b = boards.get(locale);
    if (action === "theme" || action === "split") theme = panelTheme;
    if (action === "theme") return true;
    if (action === "list") return archive.list(await b.list(), locale);
    if (action === "archive") return archive.set(id, archived, locale);
    if (action === "view") return b.view(id);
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
            const result = await request(params);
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
  api.panels.handle("swarm", request);
}
