import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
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
          const { action, body, target } = JSON.parse(raw) ?? {};
          if (!["view", "post", "focus"].includes(action)) throw Error(text.unavailable);
          timer.refresh();
          const value = await request({ action, id, body, target, locale });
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
    theme: panelTheme,
    locale: requestedLocale,
  }) {
    const locale = language(requestedLocale);
    const text = copyFor(locale);
    if (action === "skillSource") return skillSource(locale);
    if (action === "locale" || action === "split") splitLocale = locale;
    if (action === "locale") return true;
    if (!boards.has(locale)) boards.set(locale, openBoard(locale));
    const b = boards.get(locale);
    if (action === "theme" || action === "split") theme = panelTheme;
    if (action === "theme") return true;
    if (action === "list") return archive.list(await b.list(), locale);
    if (action === "archive") return archive.set(id, archived, locale);
    if (action === "view") return b.view(id);
    if (action === "post") return b.post(id, target, body);
    if (action === "focus") {
      const m = await b.recipient(id, target);
      if (!m?.handle) throw Error(text.terminal);
      const result = await orca(locale, "terminal", "switch", "--terminal", m.handle);
      if (!result.focus?.navigated) throw Error(text.focus);
      return true;
    }
    if (action === "split") {
      const r = await b.view(id);
      if (!r.workspace) throw Error(text.workspace);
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
        selector(r.workspace),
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
