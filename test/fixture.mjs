#!/usr/bin/env node
// A subprocess fixture for the native Orca 1.4.327 CLI. Never invokes the host.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = process.env.SWARM_FIXTURE_DIR;
const path = join(root, "native.json");
const data = JSON.parse(readFileSync(path, "utf8"));
const args = process.argv.slice(2);
appendFileSync(join(root, "calls"), JSON.stringify(args) + "\n");
const opt = (key) => (args.includes(key) ? args[args.indexOf(key) + 1] : undefined);
const command = args.slice(0, 2).join(" ");
function reject(message) {
  console.log(JSON.stringify({ ok: false, error: { message } }));
  process.exit(1);
}
if (opt("--environment") !== "local" || !args.includes("--json")) reject("scope");
if (args[0] === "orchestration" && !args.includes("--full")) reject("missing full");
const names = ["original", "api", "review", "other"];
const live = data.live ?? {};
if (live.failure === command) reject("runtime_unavailable");
const routes = {
  "worktree show": () => ({ worktree: {
    id: data.identities?.[opt("--worktree")],
    path: data.paths?.[opt("--worktree")],
  } }),
  "worktree ps": () => ({ worktrees: data.worktrees ?? [], truncated: !!data.truncatedWorktrees }),
  "repo list": () => ({ repos: data.repos ?? [] }),
  "orchestration run-list": () => {
    const i = Number(opt("--cursor")?.split(":")[1] ?? 0);
    const n = data.pageSize || Number(opt("--limit"));
    return {
      runs: data.runs.slice(i, i + n),
      nextCursor: i + n < data.runs.length ? "opaque:" + (i + n) : null,
    };
  },
  "orchestration run-show": () => {
    const run = data.runs.find((r) => r.id === opt("--id"));
    if (!run) return reject("run_not_found");
    return { run };
  },
  "orchestration inbox": () => {
    const n = Number(opt("--limit"));
    if (data.failAbove && n > data.failAbove) reject("history too large");
    const messages = data.mail[opt("--run")].slice(-n).reverse();
    return { messages, count: messages.length, truncated: !!data.mailTruncated };
  },
  "orchestration send": () => {
    if (data.refuse) reject("terminal_not_found");
    const run_id = opt("--run"),
      rows = data.mail[run_id];
    const sequence = (rows.at(-1)?.sequence ?? 0) + 1;
    const message = {
      run_id,
      id: "msg_sent_" + sequence,
      from_handle: opt("--from"),
      to_handle: opt("--to"),
      type: opt("--type"),
      subject: opt("--subject"),
      body: opt("--body"),
      created_at: new Date().toISOString(),
    };
    rows.push({ ...message, sequence, read: 0 });
    writeFileSync(path, JSON.stringify(data));
    return { message };
  },
  "terminal list": () => ({
    truncated: !!live.terminalTruncated,
    terminals: (live.terminals ?? names).map((name) => ({
      handle: "term_" + name,
      worktreeId: "folder:fixture",
      connected: true,
      incarnationId: "instance-" + name,
      ...live.terminal?.[name],
    })),
  }),
  "agent list": () => ({
    truncated: !!live.agentTruncated,
    agents: (live.agents ?? names).map((name, i) => ({
      kind: "terminal",
      agent: "codex",
      terminalHandle: "term_" + name,
      worktreeId: "folder:fixture",
      state: ["done", "working", "waiting", "blocked"][i],
      orcaSessionId: "session-" + name,
      ...live.agent?.[name],
    })),
  }),
  "terminal switch": () => ({ focus: { navigated: true } }),
  "file open": () => ({ opened: true }),
};
if (!routes[command]) reject("Unexpected " + command);
console.log(JSON.stringify({ ok: true, result: routes[command]() }));
