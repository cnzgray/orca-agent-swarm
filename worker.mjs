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

let dispose;
export function deactivate() {
  dispose?.();
}
export default function activate(api) {
  const boards = new Map();
  const maps = new Map();
  dispose = () => {
    for (const s of maps.values()) s.server.close();
  };
  let theme;
  let splitLocale = "en";
  async function request({ action, id, body, target, theme: panelTheme, locale: requestedLocale }) {
    const locale = language(requestedLocale);
    const text = copyFor(locale);
    if (action === "skillSource") return skillSource(locale);
    if (action === "locale" || action === "split") splitLocale = locale;
    if (action === "locale") return true;
    if (!boards.has(locale)) boards.set(locale, openBoard(locale));
    const b = boards.get(locale);
    if (action === "theme" || action === "split") theme = panelTheme;
    if (action === "theme") return true;
    if (action === "list") return b.list();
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
