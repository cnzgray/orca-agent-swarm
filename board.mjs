import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// Stable native mail protocol, independent of the agent-swarm Skill invocation.
const prefix = "[orca-swarm] ";
const registrationSubject = "orca-swarm:member";
const limits = [200, 800, 3200, 12800];
const terminal = (value) => typeof value === "string" && /^term_[\w-]+$/.test(value);
const env = process.env;
const executable =
  env.ORCA_CLI_COMMAND ||
  (env.ORCA_DEV_REPO_ROOT ? "orca-dev" : process.platform === "linux" ? "orca-ide" : "orca");

export function language(locale) {
  return typeof locale === "string" && /^zh(?:[-_]|$)/i.test(locale.trim()) ? "zh-CN" : "en";
}

// Only application copy belongs here. Native subjects, bodies, names and Run
// titles stay as authored, even when a different locale reopens the same Run.
const strings = {
  en: {
    incomplete: "Orca CLI did not return a complete result.",
    command: "The Orca command failed.",
    terminal_not_found: "Orca could not find this terminal.",
    terminal_handle_stale: "The terminal address has expired. Check the original session.",
    recipient_run_mismatch: "The recipient belongs to a different Run.",
    recipient_ambiguous: "Orca could not identify a unique recipient.",
    run_not_found: "Orca could not find this Run.",
    runtime_unavailable: "Orca is unavailable. Check whether it is running.",
    missingRun: "Specify a Run ID.",
    notFound: "Swarm not found.",
    address: "Address",
    wrongRun: "Orca returned mail from another Run.",
    history:
      "Mail history is incomplete. Only the coordinator can receive mail until membership is verified.",
    cursor: "Orca returned a repeated page cursor.",
    recipient: "Select a recipient registered in this Run.",
    offline: "This member is offline. History is still available.",
    unknown: "Could not verify the live session. Refresh and try again.",
    changed: "The session binding changed. Refresh and select the member again.",
    length: "Enter a message of 1 to 4,000 characters.",
    subject: "Agent Swarm · User message",
    receipt:
      "The recipient's receipt could not be verified. Check the mailbox before sending again.",
    tooLarge: "The request is too large.",
    invalid: "Invalid request.",
    unavailable: "This action is unavailable.",
    focus: "Orca did not confirm the switch. Check the terminal connection.",
    server: "Could not open the local split view.",
    identity: "Could not verify this Agent Swarm installation.",
    skill: "Could not verify the skill bundled with this version.",
  },
  "zh-CN": {
    incomplete: "Orca CLI 未返回完整结果",
    command: "Orca 命令失败",
    terminal_not_found: "Orca 找不到该终端",
    terminal_handle_stale: "终端地址已失效，请检查原会话",
    recipient_run_mismatch: "收件人属于其他 Run",
    recipient_ambiguous: "Orca 无法确定唯一收件人",
    run_not_found: "Orca 找不到该 Run",
    runtime_unavailable: "无法连接 Orca，请检查它是否正在运行",
    missingRun: "请指定 Run ID",
    notFound: "未找到指定蜂巢",
    address: "地址",
    wrongRun: "Orca 返回了其他 Run 的邮件",
    history: "历史读取不完整，无法核对成员登记，仅可向主控发送",
    cursor: "Orca 返回重复的分页游标",
    recipient: "请选择当前 Run 中已登记的收件人",
    offline: "成员已离线，仍可查看历史。",
    unknown: "无法核实实时会话，请刷新后重试。",
    changed: "会话绑定已变化，请刷新后重新选择成员。",
    length: "请输入 1 至 4000 个字符",
    subject: "Agent Swarm · 用户发言",
    receipt: "未确认目标邮箱回执，请核查邮件，避免重复发送",
    tooLarge: "请求过大",
    invalid: "请求无效",
    unavailable: "操作不可用",
    focus: "Orca 未确认切换，请检查终端是否仍连接",
    server: "无法打开本地分屏视图",
    identity: "无法核实当前 Agent Swarm 插件身份",
    skill: "无法核实当前版本随附的技能",
  },
};
export const copyFor = (locale) => strings[language(locale)];

// Orca 1.4.327 plugin-discovery.ts loads an installed worker from
// <userData>/plugins/<qualified key>/<content hash>. A dev folder instead uses
// its declared publisher or "local". Never take a key or path from a panel.
export function pluginIdentity(locale) {
  try {
    const root = realpathSync(fileURLToPath(new URL(".", import.meta.url)));
    const file = join(root, "orca-plugin.json");
    if (realpathSync(file) !== file || /[\x00-\x1f\x7f]/.test(root)) throw Error();
    const { id, version, publisher } = JSON.parse(readFileSync(file, "utf8"));
    if (
      id !== "agent-swarm" ||
      typeof version !== "string" ||
      !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)
    )
      throw Error();
    const parent = dirname(root);
    const plugins = dirname(parent);
    const profileDir = env.ORCA_USER_DATA_PATH && join(env.ORCA_USER_DATA_PATH, "plugins");
    const installedHere =
      profileDir && existsSync(profileDir) && realpathSync(profileDir) === plugins;
    const versionDir = /^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(basename(root));
    let owner = publisher ?? "local";
    if (installedHere || (basename(plugins) === "plugins" && versionDir)) {
      if (!versionDir || (profileDir && !installedHere)) throw Error();
      const key = basename(parent);
      owner = key.split(".")[0];
      if (key !== owner + "." + id) throw Error();
    }
    if (
      typeof owner !== "string" ||
      owner.length > 64 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(owner) ||
      ["constructor", "prototype"].includes(owner)
    )
      throw Error();
    return { root, pluginKey: owner + "." + id, version };
  } catch {
    throw Error(copyFor(locale).identity);
  }
}

export async function orca(locale, ...args) {
  const text = copyFor(locale);
  const { stdout } = await promisify(execFile)(
    executable,
    [...args, "--environment", "local", "--json"],
    {
      maxBuffer: 32 << 20,
      timeout: 90000,
    },
  ).catch((e) => {
    if (!e.stdout || e.killed || e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw Error(text.incomplete);
    return e;
  });
  let r;
  try {
    r = JSON.parse(stdout);
  } catch {
    throw Error(text.incomplete);
  }
  if (!r?.ok) {
    const code = r?.error?.code || r?.error?.message;
    // Keep native diagnostic identifiers, without leaking CLI prose into a different locale.
    if (typeof code !== "string" || !/^[a-z][a-z0-9_]*_[a-z0-9_]+$/i.test(code))
      throw Error(text.command);
    const reason = Object.hasOwn(text, code) ? text[code] : text.command;
    throw Error(reason + " (" + code + ")");
  }
  return r.result;
}
export function selector(workspace) {
  return workspace.startsWith("folder:") ? workspace : "id:" + workspace;
}
const isSwarm = (r) => r && !r.legacy && r.objective?.startsWith(prefix);
const title = (r) => r.objective.slice(prefix.length);

function registration(row) {
  if (row.subject !== registrationSubject || row.type !== "handoff" || !terminal(row.to_handle))
    return;
  try {
    const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    if (!payload || Object.keys(payload).length !== 1) return;
    const name = payload.name;
    if (
      typeof name === "string" &&
      /^[a-z][a-z0-9_-]{0,23}$/.test(name) &&
      !["coordinator", "all", "you"].includes(name)
    )
      return name;
  } catch {
    /* An invalid registration remains visible as ordinary mail. */
  }
}

// Only the first line of a verified handoff may describe a relay. Never
// search arbitrary text or use the declaration as evidence of authorization.
const directivePrefix = "agent-swarm:directive ";
function directive(row) {
  if (row.type !== "handoff" || !row.body.startsWith(directivePrefix)) return;
  const end = row.body.indexOf("\n");
  if (end < 0) return;
  const body = row.body.slice(end + 1);
  if (!body.trim()) return;
  const line = row.body.slice(directivePrefix.length, end).replace(/\r$/, "");
  try {
    const value = JSON.parse(line);
    if (!value || Object.keys(value).length !== 2) return;
    const { id, summary } = value;
    if (
      typeof id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
      typeof summary !== "string" ||
      summary.length > 320 ||
      !summary.trim() ||
      [...summary].length > 160 ||
      /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(summary)
    )
      return;
    // JSON.parse silently accepts duplicate keys. Two string fields have
    // exactly two colons outside quoted strings.
    if (line.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== 3) return;
    return { id, summary, body };
  } catch {
    return;
  }
}

// Concise snippets keep task history bounded over the panel bridge.
function snippet(value, max = 200) {
  if (typeof value !== "string") return "";
  if (value.length <= max) return value;
  let out = "";
  let count = 0;
  for (const char of value) {
    if (count++ >= max) return out + "…";
    out += char;
  }
  return out;
}

function reportOf(subject) {
  const done = subject.includes("[done]");
  const attention = subject.includes("[decision]")
    ? "decision"
    : subject.includes("[approval]")
      ? "approval"
      : null;
  const blocked = subject.includes("[blocked]") || attention !== null;
  if (done === blocked) return null;
  return done ? { report: "done", attention: null } : { report: "blocked", attention };
}

// null means no marker (legacy report); NaN means a malformed or repeated marker.
function taskMarker(subject) {
  const tokens = subject.match(/\[task:[^\]]*\]/g);
  if (!tokens) return null;
  if (tokens.length !== 1) return NaN;
  const value = /^\[task:([1-9]\d*)\]$/.exec(tokens[0])?.[1];
  const seq = value === undefined ? NaN : Number(value);
  return Number.isSafeInteger(seq) ? seq : NaN;
}

const reasonOf = (body) =>
  typeof body === "string" && body.trim() ? snippet(body) : null;

function publicTask(task) {
  return {
    name: task.name,
    brief: task.brief,
    assignedSeq: task.assignedSeq,
    report: task.report,
    reportSeq: task.reportSeq,
    attention: task.attention,
    reason: task.reason,
  };
}

function taskPage(history) {
  if (!history.historyComplete) return { tasks: [], hasMoreTasks: false, tasksBefore: null };
  const all = history.tasks ?? [];
  if (!all.length) return { tasks: [], hasMoreTasks: false, tasksBefore: null };
  const recent = all.slice(-40);
  const included = new Map();
  for (const task of all)
    if (task.report === "pending" || task.report === "blocked")
      included.set(task.assignedSeq, task);
  for (const task of recent) included.set(task.assignedSeq, task);
  const tasks = [...included.values()].sort((a, b) => a.assignedSeq - b.assignedSeq);
  const hasMoreTasks = tasks.length < all.length;
  return {
    tasks: tasks.map(publicTask),
    hasMoreTasks,
    tasksBefore: hasMoreTasks ? recent[0].assignedSeq : null,
  };
}

function postTag(row, history) {
  if (history.assignments?.has(row.id)) return "assignment";
  const report = history.reports?.get(row.id);
  if (report) return report;
  if (row.type === "question") return "question";
  return "other";
}

function directiveEntry(row, relay) {
  return {
    id: relay.id,
    seq: row.sequence,
    author: "you",
    target: "coordinator",
    created: timestamp(row.created_at),
    summary: relay.summary,
  };
}

function roster(r, messages, previous) {
  const address = "run:" + r.id;
  const lead = {
    name: "coordinator",
    address,
    handle: terminal(r.coordinator_handle) ? r.coordinator_handle : null,
    brief: title(r),
    sent: previous?.members[0].sent ?? 0,
    received: previous?.members[0].received ?? 0,
    report: null,
    reportSeq: null,
    assignedSeq: null,
  };
  const members = previous ? previous.members.slice(1).map((m) => ({ ...m })) : [];
  const byAddress = new Map(members.map((m) => [m.address, m]));
  const names = new Set(members.map((m) => m.name));
  // Keep only counts for terminals seen before registration, never report markers.
  const unbound = new Map(previous?.unbound);
  // Retain IDs, never a second copy of the summaries. Every directive row keeps
  // its first/duplicate decision so older pages deduplicate against full history.
  const directiveIds = new Set(previous?.directiveIds);
  const carriers = new Map(previous?.carriers);
  const tasks = previous?.tasks ? previous.tasks.map((task) => ({ ...task })) : [];
  const latestTask = new Map();
  for (const task of tasks) latestTask.set(task.name, task);
  const assignments = new Set(previous?.assignments);
  const reports = new Map(previous?.reports);
  function tally(handle, member, field) {
    if (member) member[field]++;
    else if (terminal(handle)) {
      const counts = unbound.get(handle) ?? { sent: 0, received: 0 };
      unbound.set(handle, { ...counts, [field]: counts[field] + 1 });
    }
  }
  members.unshift(lead);
  byAddress.set(address, lead);
  if (lead.handle) byAddress.set(lead.handle, lead);

  // Apply events in native sequence order. A later binding cannot validate an
  // earlier report, and neither read receipts nor live agent state are events.
  for (const row of messages) {
    const from = byAddress.get(row.from_handle);
    let to = byAddress.get(row.to_handle);
    const name = from === lead && !to ? registration(row) : undefined;
    if (name && !names.has(name)) {
      to = {
        name,
        address: row.to_handle,
        handle: row.to_handle,
        registrationId: row.id,
        ...(unbound.get(row.to_handle) ?? { sent: 0, received: 0 }),
      };
      unbound.delete(row.to_handle);
      names.add(name);
      byAddress.set(to.address, to);
      members.push(to);
    }
    tally(row.from_handle, from, "sent");
    tally(row.to_handle, to, "received");
    if (
      from === lead &&
      to &&
      to !== lead &&
      (row.subject !== registrationSubject || name) &&
      (row.type === "handoff" || row.type === "dispatch")
    ) {
      to.assignedSeq = row.sequence;
      const relay = directive(row);
      if (relay) {
        carriers.set(row.id, !directiveIds.has(relay.id));
        directiveIds.add(relay.id);
      }
      const brief = relay?.body ?? row.body;
      to.brief = brief.slice(0, 2000);
      to.report = "pending";
      to.reportSeq = null;
      const prior = latestTask.get(to.name);
      if (prior && (prior.report === "pending" || prior.report === "blocked")) {
        prior.report = "superseded";
        prior.attention = null;
      }
      const task = {
        name: to.name,
        brief: snippet(brief),
        assignedSeq: row.sequence,
        report: "pending",
        reportSeq: null,
        attention: null,
        reason: null,
      };
      tasks.push(task);
      latestTask.set(to.name, task);
      assignments.add(row.id);
    }
    if (to === lead && from && from !== lead) {
      const parsed = reportOf(row.subject);
      if (!parsed) continue;
      const marker = taskMarker(row.subject);
      const latest = latestTask.get(from.name);
      if (marker !== null && (!Number.isSafeInteger(marker) || !latest || latest.assignedSeq !== marker))
        continue;
      from.report = parsed.report;
      from.reportSeq = row.sequence;
      if (latest) {
        latest.report = parsed.report;
        latest.reportSeq = row.sequence;
        latest.attention = parsed.attention;
        latest.reason = reasonOf(row.body);
      }
      reports.set(row.id, parsed.attention ?? parsed.report);
    }
  }
  return { members, unbound, directiveIds, carriers, tasks, assignments, reports };
}

// Orca's SQLite datetime('now') strings are UTC, even without a zone suffix.
// Reject calendar overflow and shorthand that Date.parse would silently coerce.
function timestamp(value) {
  if (typeof value !== "string") return null;
  const parts =
    /^(\d{4}-\d\d-\d\d)[ T]((?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?)(Z|[+-]\d\d:\d\d)?$/.exec(value);
  if (!parts) return null;
  const [, date, time, zone = "Z"] = parts;
  const ms = Date.parse(date + "T" + time + zone);
  if (!Number.isFinite(ms)) return null;
  if (new Date(date).toISOString().slice(0, 10) !== date) return null;
  return ms;
}

function latest(...times) {
  const valid = times.filter(Number.isFinite);
  return valid.length ? Math.max(...valid) : null;
}

function summary(r, history) {
  const { members, count, errors, historyComplete, tasks = [] } = history;
  const progress = { total: 0, done: 0, blocked: 0, pending: 0 };
  if (historyComplete)
    for (const task of tasks) {
      if (task.report === "superseded") continue;
      progress.total++;
      progress[task.report]++;
    }
  return {
    id: r.id,
    title: title(r),
    created: timestamp(r.created_at),
    size: members.length,
    count,
    errors,
    historyComplete,
    progress: historyComplete ? progress : null,
  };
}

function rowAlias(history, text, sender) {
  const aliases = new Map([[sender, "you"]]);
  for (const m of history.members) {
    aliases.set(m.address, m.name);
    if (m.handle) aliases.set(m.handle, m.name);
  }
  const names = new Set(aliases.values());
  return (address) =>
    aliases.get(address) ?? (names.has(address) ? text.address + " " + address : address);
}

const postBody = (body) => (body.length > 4000 ? body.slice(0, 4000) + "…" : body);

function makePost(row, alias, bodies, history) {
  return {
    id: row.id,
    seq: row.sequence,
    author: alias(row.from_handle),
    subject: row.subject.slice(0, 400),
    body: postBody(bodies.get(row.id) ?? row.body),
    created: timestamp(row.created_at),
    deliveries: [
      { target: alias(row.to_handle), state: row.read === 1 ? "read" : "queued", detail: "" },
    ],
    tag: postTag(row, history),
  };
}

function presentRows(rows, history, text, sender) {
  const alias = rowAlias(history, text, sender);
  const bodies = new Map();
  const directives = [];
  for (const row of rows) {
    if (!history.carriers?.has(row.id)) continue;
    const relay = directive(row);
    if (!relay) continue;
    bodies.set(row.id, relay.body);
    if (history.carriers.get(row.id)) directives.push(directiveEntry(row, relay));
  }
  return { posts: rows.map((row) => makePost(row, alias, bodies, history)), directives };
}

function project(r, history, text, sender) {
  const { members, messages } = history;
  const alias = rowAlias(history, text, sender);
  const edges = new Map();
  const replay = [];
  const directives = [];
  const bodies = new Map();
  for (const row of messages) {
    if (history.carriers?.has(row.id)) {
      const relay = directive(row);
      if (relay) {
        bodies.set(row.id, relay.body);
        if (history.carriers.get(row.id)) directives.push(directiveEntry(row, relay));
      }
    }
    const author = alias(row.from_handle),
      target = alias(row.to_handle);
    if (!author || !target || author === target) continue;
    replay.push({ seq: row.sequence, author, target, created: timestamp(row.created_at) });
    const key = JSON.stringify([author, target]);
    edges.set(key, {
      author,
      target,
      weight: (edges.get(key)?.weight ?? 0) + 1,
      latest: row.sequence,
    });
  }
  const posts = messages.slice(-40).map((row) => makePost(row, alias, bodies, history));
  return {
    ...summary(r, history),
    members,
    posts,
    directives,
    replay,
    edges: [...edges.values()],
    ...taskPage(history),
    hasMore: history.count > posts.length || messages.length > posts.length,
  };
}

export function openBoard(locale) {
  const text = copyFor(locale);
  const sender = "plugin:" + pluginIdentity(locale).pluginKey;
  const native = (...args) => orca(locale, "orchestration", ...args, "--full");
  async function run(id) {
    if (typeof id !== "string" || !/^run[_-][\w-]+$/.test(id)) throw Error(text.missingRun);
    const { run: r } = await native("run-show", "--id", id);
    if (!isSwarm(r) || r.id !== id) throw Error(text.notFound);
    return r;
  }

  // Only complete rosters are cached. Rebuild if the native Run changes or the last
  // observed message no longer overlaps the newest 200 (reset or a large burst).
  const cache = new Map();
  const olderCache = new Map();
  const runKey = (r) => JSON.stringify([r.created_at, r.coordinator_handle, r.consumer_generation]);
  async function history(r, verify = false) {
    const key = runKey(r);
    const cached = cache.get(r.id);
    // Actions must re-read registrations, not rely on a cached positive binding.
    const prior = verify && !cached?.incomplete ? undefined : cached;
    let messages = [];
    let retryAt;
    let observed;
    let lastMail = null;
    for (const limit of limits) {
      let page;
      try {
        page = await native("inbox", "--run", r.id, "--limit", String(limit));
      } catch (e) {
        if (!messages.length) throw e;
        break;
      }
      if (page.messages.some((m) => m.run_id !== r.id)) throw Error(text.wrongRun);
      messages = [...new Map(page.messages.map((m) => [m.id, m])).values()].sort(
        (a, b) => a.sequence - b.sequence,
      );
      const full = page.messages.length < limit;
      const anchor =
        !full && prior?.key === key && Date.now() < prior.expires
          ? messages.findIndex((m) => m.id === prior.id && m.sequence === prior.sequence)
          : -1;
      // Message sequence orders delivery, not wall time. Preserve the maximum
      // when the relevant message leaves the 200-message window.
      const added = messages.slice(anchor + 1);
      lastMail = anchor >= 0 ? prior.lastMail : null;
      for (const m of added) {
        const created = timestamp(m.created_at);
        if (created !== null && (lastMail === null || created > lastMail)) lastMail = created;
      }
      if (anchor >= 0 && prior.incomplete) {
        retryAt = prior.expires;
        observed = prior.count + messages.length - anchor - 1;
        break;
      }
      if (full || anchor >= 0) {
        const count = added.length + (full ? 0 : prior.count);
        if (count >= limits.at(-1)) {
          observed = count;
          break;
        }
        if (
          full &&
          prior &&
          (prior.key !== key ||
            !messages.some((m) => m.id === prior.id && m.sequence === prior.sequence))
        )
          olderCache.delete(r.id);
        const { members, unbound, directiveIds, carriers, tasks, assignments, reports } = roster(
          r,
          added,
          full ? undefined : prior,
        );
        const recent = messages.slice(-200);
        const last = messages.at(-1);
        if (last && count >= 200)
          cache.set(r.id, {
            key,
            id: last.id,
            sequence: last.sequence,
            members,
            unbound,
            directiveIds,
            carriers,
            tasks,
            assignments,
            reports,
            lastMail,
            count,
            expires: full ? Date.now() + 60000 : prior.expires,
          });
        else cache.delete(r.id);
        return {
          messages: recent,
          allMessages: full ? messages : null,
          carriers,
          members,
          tasks,
          assignments,
          reports,
          lastMail,
          count,
          historyComplete: true,
          errors: [],
        };
      }
    }
    // Back off on expensive, incomplete reads. Never reuse an unverified binding.
    const last = messages.at(-1);
    const count = observed ?? messages.length;
    if (last)
      cache.set(r.id, {
        key,
        id: last.id,
        sequence: last.sequence,
        count,
        incomplete: true,
        lastMail,
        expires: retryAt ?? Date.now() + 30000,
      });
    else cache.delete(r.id);
    return {
      messages: messages.slice(-200),
      members: roster(r, []).members,
      carriers: new Map(),
      tasks: [],
      assignments: new Set(),
      reports: new Map(),
      historyComplete: false,
      lastMail,
      count,
      errors: [text.history],
    };
  }
  function mergeMessages(...lists) {
    const map = new Map();
    for (const list of lists) for (const m of list ?? []) map.set(m.id, m);
    return [...map.values()].sort((a, b) => a.sequence - b.sequence);
  }
  const validBefore = (before) =>
    typeof before === "number" && Number.isSafeInteger(before) && before > 0;
  async function older(id, before) {
    if (!validBefore(before)) throw Error(text.invalid);
    const r = await run(id);
    const h = await history(r);
    const key = runKey(r);
    const latestId = h.messages.at(-1)?.id ?? null;
    const saved = olderCache.get(r.id);
    const cached =
      saved &&
      saved.key === key &&
      saved.latestId === latestId &&
      Date.now() < saved.expires
        ? saved
        : null;
    if (saved && !cached) olderCache.delete(r.id);
    let available = h.allMessages ?? (cached ? mergeMessages(cached.messages, h.messages) : h.messages);
    let full = h.allMessages
      ? true
      : cached
        ? cached.full
        : h.historyComplete && h.count <= h.messages.length;
    let windowLimit = cached?.limit ?? 200;
    let below = available.filter((m) => m.sequence < before);
    if (!full && below.length < 40) {
      for (const limit of limits) {
        if (limit <= windowLimit) continue;
        let page;
        try {
          page = await native("inbox", "--run", r.id, "--limit", String(limit));
        } catch {
          break;
        }
        if (page.messages.some((m) => m.run_id !== r.id)) throw Error(text.wrongRun);
        const fetched = mergeMessages(page.messages);
        available = mergeMessages(available, fetched);
        full = page.messages.length < limit;
        windowLimit = limit;
        below = available.filter((m) => m.sequence < before);
        if (full || below.length >= 40) break;
      }
      olderCache.set(r.id, {
        key,
        latestId,
        messages: available,
        full,
        limit: windowLimit,
        expires: Date.now() + 60000,
      });
    } else if (h.allMessages) {
      olderCache.set(r.id, {
        key,
        latestId,
        messages: available,
        full,
        limit: windowLimit,
        expires: Date.now() + 60000,
      });
    }
    const pageRows = below.slice(-40);
    return {
      ...presentRows(pageRows, h, text, sender),
      hasMore: below.length > 40 || (!full && before > 1),
    };
  }
  async function tasks(id, before) {
    if (!validBefore(before)) throw Error(text.invalid);
    const r = await run(id);
    const h = await history(r);
    if (!h.historyComplete) return { tasks: [], hasMore: false };
    const below = (h.tasks ?? []).filter((task) => task.assignedSeq < before);
    return { tasks: below.slice(-40).map(publicTask), hasMore: below.length > 40 };
  }
  async function list() {
    const runs = new Map(),
      cursors = new Set();
    let cursor;
    do {
      const page = await native(
        "run-list",
        "--limit",
        "100",
        ...(cursor ? ["--cursor", cursor] : []),
      );
      for (const r of page.runs) if (isSwarm(r)) runs.set(r.id, r);
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw Error(text.cursor);
      cursors.add(cursor);
    } while (cursor);
    for (const id of cache.keys()) if (!runs.has(id)) cache.delete(id);
    for (const id of olderCache.keys()) if (!runs.has(id)) olderCache.delete(id);
    const rows = [];
    const queue = runs.values();
    async function collect() {
      for (const r of queue) {
        const h = await history(r);
        const row = summary(r, h);
        rows.push({ ...row, last: latest(row.created, timestamp(r.updated_at), h.lastMail) });
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, runs.size) }, collect));
    return rows.sort(
      (a, b) => (b.last ?? -Infinity) - (a.last ?? -Infinity) || a.id.localeCompare(b.id),
    );
  }
  // A missing handle is different from a duplicate, or from an incomplete listing.
  function indexByHandle(rows, key) {
    if (!rows) return null;
    const index = new Map();
    for (const row of rows) {
      const handle = key(row);
      if (handle) index.set(handle, index.has(handle) ? null : row);
    }
    return index;
  }
  async function liveSessions() {
    const [terminals, agents] = await Promise.all([
      orca(locale, "terminal", "list").catch((error) => ({ error })),
      orca(locale, "agent", "list").catch((error) => ({ error })),
    ]);
    const errors = [terminals, agents].filter(result => result.error).map(result => result.error.message);
    if (terminals.truncated || agents.truncated) errors.push(text.unknown);
    return {
      terminals: indexByHandle(!terminals.truncated && terminals.terminals, t => t.handle),
      agents: indexByHandle(!agents.truncated && agents.agents, a => a.kind === "terminal" && a.terminalHandle),
      errors,
    };
  }

  function presence(r, m, { terminals, agents }) {
    const unavailable = status => ({
      presence: status, binding: null, workspace: null, session: null, agent: null, state: "unknown",
    });
    if (!m.handle || !terminals) return unavailable("unknown");
    const t = terminals.get(m.handle);
    if (t === undefined || t?.connected === false || t?.orphaned) return unavailable("offline");
    const a = agents?.get(m.handle);
    const coordinator = terminals.get(r.coordinator_handle);
    if (t?.connected !== true || !a?.agent || !t.worktreeId || t.worktreeId !== a.worktreeId ||
        (coordinator?.worktreeId && coordinator.worktreeId !== t.worktreeId) ||
        (t.agentIdentity && t.agentIdentity !== a.agent) || (!t.incarnationId && !a.orcaSessionId))
      return unavailable("unknown");
    // Compare the selected live instance, not just its reusable display name or Run address.
    const binding = createHash("sha256").update(JSON.stringify([
      r.id, runKey(r), m.registrationId, m.name, m.handle, t.worktreeId, t.incarnationId,
      a.agent, a.orcaSessionId,
    ])).digest("hex");
    return {
      presence: "online", binding, workspace: t.worktreeId, session: a.orcaSessionId ?? null,
      agent: a.agent, state: a.state || "unknown",
    };
  }

  async function view(id) {
    const r = await run(id);
    const [h, live] = await Promise.all([history(r), liveSessions()]);
    const data = project(r, h, text, sender);
    data.errors.push(...live.errors);
    data.members = data.members.map(m => ({
      ...m,
      ...(!h.historyComplete && { sent: null, received: null }),
      ...presence(r, m, live),
    }));
    data.workspace = data.members[0].workspace;
    return data;
  }
  async function recipient(id, target, binding) {
    const r = await run(id);
    const { members } = await history(r, true);
    const m = members.find((m) => m.address === target);
    if (!m) throw Error(text.recipient);
    const current = presence(r, m, await liveSessions());
    if (current.presence !== "online") throw Error(text[current.presence]);
    if (current.binding !== binding) throw Error(text.changed);
    return { ...m, ...current };
  }
  async function post(id, target, body, binding) {
    if (typeof body !== "string" || !body.trim() || body.length > 4000 || body.includes("\0"))
      throw Error(text.length);
    const m = await recipient(id, target, binding);
    const { message } = await native(
      "send",
      "--run",
      id,
      "--from",
      sender,
      "--to",
      m.address,
      "--type",
      "handoff",
      "--subject",
      text.subject,
      "--body",
      body,
    );
    if (!message?.id || message.run_id !== id || message.to_handle !== m.address)
      throw Error(text.receipt);
    return { messageId: message.id, deliveries: [{ target: m.name, state: "queued", detail: "" }] };
  }
  return { list, view, post, recipient, older, tasks };
}
