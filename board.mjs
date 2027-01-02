import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inspectRun } from "./patrol.mjs";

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
    unbound: "The coordinator terminal is unbound. History is still available.",
    unknown: "Could not verify the live session. Refresh and try again.",
    changed: "The session binding changed. Refresh and select the member again.",
    length: "Enter a message of 1 to 4,000 characters.",
    subject: "Agent Swarm · User message",
    receipt:
      "The recipient's receipt could not be verified. Check the mailbox before sending again.",
    invalid: "Invalid request.",
    unavailable: "This action is unavailable.",
    focus: "Orca did not confirm the switch. Check the terminal connection.",
    expand: "Could not open the full tab for this Swarm.",
    unsafe: "Refusing to write the Swarm tab file: the target is a link or not a regular file.",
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
    unbound: "主控终端已解绑，仍可查看历史。",
    unknown: "无法核实实时会话，请刷新后重试。",
    changed: "会话绑定已变化，请刷新后重新选择成员。",
    length: "请输入 1 至 4000 个字符",
    subject: "Agent Swarm · 用户发言",
    receipt: "未确认目标邮箱回执，请核查邮件，避免重复发送",
    invalid: "请求无效",
    unavailable: "操作不可用",
    focus: "Orca 未确认切换，请检查终端是否仍连接",
    expand: "无法为当前蜂巢打开全屏标签页",
    unsafe: "无法写入全屏标签页文件：目标位置是链接或不是普通文件",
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
    const failure = Error(reason + " (" + code + ")");
    failure.code = code;
    throw failure;
  }
  return r.result;
}
export function selector(workspace) {
  return workspace.startsWith("folder:") ? workspace : "id:" + workspace;
}
const isSwarm = (r) => r && !r.legacy && r.objective?.startsWith(prefix);
const projectIdPattern = /^[A-Za-z0-9._:-]{1,256}$/;
// A new Run may end its native objective with one unambiguous project suffix.
// This is display evidence only and never participates in routing or permissions.
function objective(r) {
  const raw = r.objective.slice(prefix.length);
  const suffix = / \[projects:([^\[\]]*)\]$/.exec(raw);
  if (!suffix || raw.split("[projects:").length !== 2)
    return { title: raw, projects: [] };
  const ids = suffix[1].split(",");
  if (!ids.length || ids.length > 2 || !ids.every(id => projectIdPattern.test(id)))
    return { title: raw, projects: [] };
  return { title: raw.slice(0, suffix.index), projects: [...new Set(ids)] };
}
const title = (r) => objective(r).title;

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
  const working = subject.includes("[working]");
  const attention = subject.includes("[decision]")
    ? "decision"
    : subject.includes("[approval]")
      ? "approval"
      : null;
  const blocked = subject.includes("[blocked]") || attention !== null;
  if (working) return done || blocked ? null : { report: "working", attention: null };
  if (done === blocked || (attention === "decision" && subject.includes("[approval]"))) return null;
  return done ? { report: "done", attention: null } : { report: "blocked", attention };
}

// null means no marker (legacy report); NaN means a malformed or repeated marker.
function taskMarker(subject) {
  const tokens = subject.match(/\[task:[^\]]*\]/g);
  if (!tokens) return subject.includes("[task:") ? NaN : null;
  if (subject.split("[task:").length !== 2) return NaN;
  if (tokens.length !== 1) return NaN;
  const value = /^\[task:([1-9]\d*)\]$/.exec(tokens[0])?.[1];
  const seq = value === undefined ? NaN : Number(value);
  return Number.isSafeInteger(seq) ? seq : NaN;
}

const reasonOf = (body) =>
  typeof body === "string" && body.trim() ? snippet(body) : null;

const taskPrefix = "agent-swarm:task ";
const sequence = n => Number.isSafeInteger(n) && n > 0;
const active = task => task.report === "pending" || task.report === "blocked";
const closedRound = task => task.report === "superseded" || task.report === "transferred";
const needsClosure = (task, member) => task.status === "blocked" && !task.attention &&
  member?.presence === "online" && member.state === "done";

function validPath(path) {
  return typeof path === "string" && path.length <= 256 && path.trim() &&
    !/^(?:\/|~|[a-z]:)|[\\\p{Cc}\[\]{}]/iu.test(path) &&
    path.split("/").every(part => part !== ".." && (!part.includes("**") || part === "**"));
}

// Intersect two simple wildcard languages, tracking both offsets. A star
// can be skipped or consume one token. At the path level either path
// ending first also matches: a declared directory covers its descendants.
function intersect(a, b, star, compatible, descendants) {
  const queue = [[0, 0]], seen = new Set();
  while (queue.length) {
    const [i, j] = queue.pop();
    const key = i * (b.length + 1) + j;
    if (seen.has(key)) continue;
    seen.add(key);
    const x = a[i], y = b[j];
    if (x === star) queue.push([i + 1, j]);
    if (y === star) queue.push([i, j + 1]);
    if (!x || !y) {
      if ((!x && !y) || (!x && descendants?.[0]) || (!y && descendants?.[1])) return true;
    } else if (x === star && y === star) continue;
    else if (x === star) queue.push([i, j + 1]);
    else if (y === star) queue.push([i + 1, j]);
    else if (compatible(x, y)) queue.push([i + 1, j + 1]);
  }
  return false;
}

const parts = path => path.normalize().split("/").filter(p => p && p !== ".");
function overlaps(a, b) {
  // A final filename glob matches leaves. End a directory glob in / or /**.
  const directory = p => p.endsWith("/") || !/[?*]/.test(parts(p).at(-1) ?? "") || p.endsWith("**");
  return intersect(parts(a), parts(b), "**", (x, y) =>
    x === y || intersect([...x], [...y], "*", (l, r) => l === r || l === "?" || r === "?"),
    [directory(a), directory(b)]);
}

function conflicts(tasks) {
  const writers = [];
  for (const task of tasks) {
    task.conflicts = [];
    if (!active(task) || !task.write?.length) continue;
    for (const other of writers) {
      if (!task.write.some(a => other.write.some(b => overlaps(a, b)))) continue;
      task.conflicts.push(other.taskId);
      other.conflicts.push(task.taskId);
    }
    writers.push(task);
  }
}

// Keep optional metadata outside the strict task object so earlier clients
// still recognize the assignment. Only consume a header with a brief after it.
function header(body, prefix) {
  if (!body.startsWith(prefix)) return;
  const end = body.indexOf("\n");
  if (end < 0 || end > 8192 || !body.slice(end + 1).trim()) return;
  const line = body.slice(prefix.length, end);
  try {
    const data = JSON.parse(line);
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    const keys = Object.keys(data);
    if (!keys.length || line.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== keys.length + 1)
      return;
    return { data, keys, rest: body.slice(end + 1) };
  } catch {
    return;
  }
}

function validLabel(value, limit) {
  return typeof value === "string" && value.trim() && [...value].length <= limit &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
}

function taskDisplay(body) {
  const info = header(body, "agent-swarm:display ");
  if (!info || /^[ \t]*agent-swarm:(?:display|workspace)/m.test(info.rest)) return { body };
  if (!info.keys.every(key => (key === "title" || key === "group") &&
      validLabel(info.data[key], key === "title" ? 80 : 40))) return { body };
  return { ...info.data, body: info.rest };
}

const workspaceLine = /^[ \t]*agent-swarm:workspace/m;
function targetHeader(body) {
  const info = header(body, "agent-swarm:workspace ");
  if (!info || info.keys.length !== 1 || workspaceLine.test(info.rest)) return;
  const id = info.data.worktreeId;
  if (validWorkspaceId(id))
    return { id, rest: info.rest };
}
function validWorkspaceId(value) {
  return validLabel(value, 8192) && value.trim() === value && !value.startsWith("id:");
}
const cwdPattern =
  /(?<![A-Za-z0-9_-])(?:cwd\s*=\s*|工作目录\s*[：:]\s*)(\/[^\s"'`<>|，,；;。、()（）\[\]【】{}]+)/giu;
function absolutePath(value) {
  if (typeof value !== "string" || value.length < 2 || value.length > 256) return;
  if (!value.startsWith("/") || value.startsWith("//")) return;
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\\]/u.test(value)) return;
  if (value.split("/").some(part => part === "..")) return;
  return value;
}
// Extract display evidence only from the brief of a registration. Protocol
// headers and titles stay out of the working-directory scan.
function registrationFacts(body, owner) {
  if (typeof body !== "string") return;
  // The first registration cannot depend on an earlier round in this Run.
  const empty = new Map();
  const task = assignment(body, owner, empty, empty);
  if (!task) return;
  const target = task.role ? targetHeader(task.body) : undefined;
  if (!target && workspaceLine.test(task.body)) return;
  const rest = taskDisplay(target?.rest ?? task.body).body;
  const brief = rest.split(/\r?\n/).filter(line => !/^\s*agent-swarm:/.test(line)).join("\n");
  const paths = [];
  for (const match of brief.matchAll(cwdPattern)) {
    if (match[1].split("/").includes("..")) continue;
    const value = absolutePath(match[1].replace(/[.,;:!?]+$/, ""));
    if (value && !paths.includes(value)) paths.push(value);
  }
  return { workspaces: target ? [target.id] : [], paths };
}

// Only the coordinator's exact envelope is stateful. Invalid envelopes
// stay ordinary mail, never fall through to the legacy replacement rule.
function assignment(body, owner, rounds, ids) {
  if (body.trimStart().startsWith("agent-swarm:task") && !body.startsWith(taskPrefix)) return;
  if (!body.startsWith(taskPrefix))
    return { body, role: "", stage: "develop", read: null, write: null, dependsOn: [], handoffFrom: null };
  const end = body.indexOf("\n");
  if (end < 0 || end > 8192 || !body.slice(end + 1).trim()) return;
  const line = body.slice(taskPrefix.length, end);
  let data;
  try { data = JSON.parse(line); } catch { return; }
  if (!data || typeof data !== "object") return;
  const keys = Object.keys(data);
  if (keys.some(k => !["role","stage","read","write","dependsOn","replaces","handoffFrom"].includes(k)) ||
      line.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== keys.length + 1) return;
  const { role, stage, read, write, dependsOn, replaces, handoffFrom = null } = data;
  if (typeof role !== "string" || !role.trim() || role.length > 120 || /\p{Cc}/u.test(role) ||
      !["develop","fix","review","recheck","test"].includes(stage) ||
      ![read, write].every(v => Array.isArray(v) && v.length <= 64 && v.every(validPath)) ||
      !Array.isArray(dependsOn) || dependsOn.length > 64 || !dependsOn.every(n => ids.has(n))) return;
  const prior = rounds.get(replaces);
  if (replaces !== undefined && (!prior || closedRound(prior) || prior.stage === "deliver")) return;
  const independent = ["review","recheck","test"].includes(stage);
  const authored = task => task?.history.some(e =>
    e.name === owner && ["develop", "fix"].includes(e.stage));
  if (independent && (write.length || authored(prior) ||
      dependsOn.some(id => authored(ids.get(id))))) return;
  if (prior) {
    // Dependencies stay fixed across rounds, so only backward edges exist.
    if (JSON.stringify(dependsOn) !== JSON.stringify(prior.dependsOn)) return;
    if (prior.name !== owner && prior.stage === stage) {
      if (!active(prior) || handoffFrom !== prior.name || !prior.write || !prior.read ||
          !write.every(p => prior.write.includes(p)) || !read.every(p => prior.read.includes(p))) return;
    } else if (handoffFrom !== null) return;
    if (stage !== prior.stage && !["done","blocked"].includes(prior.report)) return;
    if (independent && stage !== prior.stage && prior.report !== "done") return;
  } else if (handoffFrom !== null) return;
  return { body: body.slice(end + 1), role, stage, read, write, dependsOn, prior, handoffFrom };
}

function record(task, seq, reason, name = task.name) {
  const { stage, status, read, write, handoffFrom, role, brief, assignedSeq } = task;
  task.history.push({ seq, name, stage, status, reason, read, write, handoffFrom, role, brief, assignedSeq });
}

function publicTask(task) {
  return { ...structuredClone(task), externalConflicts: [] };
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
    name: "coordinator", retired: false, role: "", roleHistory: [],
    address,
    handle: terminal(r.coordinator_handle) ? r.coordinator_handle : null,
    brief: title(r),
    sent: previous?.members[0].sent ?? 0,
    received: previous?.members[0].received ?? 0,
    report: null,
    reportSeq: null,
    assignedSeq: null,
  };
  const members = previous ? structuredClone(previous.members.slice(1)) : [];
  let ambiguous = previous?.members[0].ambiguousRegistration ?? false;
  const byAddress = new Map(members.map((m) => [m.address, m]));
  const names = new Set(members.map((m) => m.name));
  // Keep only counts for terminals seen before registration, never report markers.
  const unbound = new Map(previous?.unbound);
  // Retain IDs, never a second copy of the summaries. Every directive row keeps
  // its first/duplicate decision so older pages deduplicate against full history.
  const directiveIds = new Set(previous?.directiveIds);
  const carriers = new Map(previous?.carriers);
  const rounds = new Map(structuredClone(previous?.tasks ?? []).map(t => [t.assignedSeq, t]));
  const ids = new Map([...rounds.values()].map(t => [t.taskId, t]));
  const byName = new Map(members.map(m => [m.name, m]));
  // A handover can leave a previous owner without any current assignment.
  for (const m of members) Object.assign(m, { assignedSeq: null, report: null, reportSeq: null });
  const links = new Map(previous?.links);
  const latestTask = new Map();
  for (const task of rounds.values()) latestTask.set(task.name, task);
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
    // Keep the Run mailbox as a destination for historical mail. Its sender
    // identity is usable only while the Run has a valid coordinator handle.
    const from = !lead.handle && row.from_handle === address
      ? undefined : byAddress.get(row.from_handle);
    let to = byAddress.get(row.to_handle);
    const claim = from === lead ? registration(row) : undefined;
    const name = !to ? claim : undefined;
    if (claim && (to || names.has(claim))) ambiguous = true;
    if (name && !names.has(name)) {
      to = {
        name,
        address: row.to_handle,
        handle: row.to_handle,
        assignedSeq: null, report: null, reportSeq: null,
        registrationId: row.id, retired: false, role: "", roleHistory: [],
        ...(unbound.get(row.to_handle) ?? { sent: 0, received: 0 }),
      };
      // null is an unverified declaration, distinct from a legacy registration.
      if (workspaceLine.test(row.body)) to.expectedWorkspace = null;
      unbound.delete(row.to_handle);
      names.add(name);
      byName.set(name, to);
      byAddress.set(to.address, to);
      members.push(to);
    }
    tally(row.from_handle, from, "sent");
    tally(row.to_handle, to, "received");
    // Record routing at the time of delivery. A later registration must
    // never make an older unknown sender eligible for direct reply.
    const marker = taskMarker(row.subject);
    const linked = rounds.get(marker);
    const meta = {
      replyTo: from?.address ?? null,
      peer: !!(from && to && from !== lead && to !== lead && from !== to),
      taskId: from && to ? linked?.taskId ?? null : null,
      category: row.type === "question" ? "question" : from && to ? "collaboration" : "other",
    };
    links.set(row.id, meta);
    if (from?.retired || to?.retired) continue;
    if (from && to && row.type !== "question") {
      if (row.subject.includes("[review]")) meta.category = "review";
      else if (row.subject.includes("[fix]")) meta.category = "fix";
      else if (from === lead && row.subject.includes("[decision]")) meta.category = "decision";
    }
    if (from === lead && to && to !== lead && row.type === "status" && linked &&
        linked.name === to.name && !closedRound(linked) && row.body.trim()) {
      const actions = row.subject.match(/\[(?:delivered|withdrawn|transferred)\]/g);
      if (actions?.length !== 1) continue;
      const deliver = actions[0] === "[delivered]";
      if (deliver ? linked.stage !== "test" || linked.status !== "done" : !active(linked)) continue;
      if (deliver) {
        linked.stage = "deliver";
        linked.status = "done";
      } else if (actions[0] === "[transferred]") {
        linked.report = linked.status = "transferred";
      } else {
        linked.report = "superseded";
        linked.status = "withdrawn";
      }
      linked.reason = reasonOf(row.body);
      linked.attention = null;
      linked.reportSeq = row.sequence;
      record(linked, row.sequence, linked.reason, lead.name);
      meta.category = deliver ? "done" : "decision";
      continue;
    }
    if (
      from === lead &&
      to &&
      to !== lead &&
      (row.subject !== registrationSubject || name) &&
      (row.type === "handoff" || row.type === "dispatch")
    ) {
      const relay = directive(row);
      if (relay) {
        carriers.set(row.id, !directiveIds.has(relay.id));
        directiveIds.add(relay.id);
      }
      const spec = assignment(relay?.body ?? row.body, to.name, rounds, ids);
      if (!spec || !sequence(row.sequence) || rounds.has(row.sequence)) continue;
      const { body: raw, prior, ...fields } = spec;
      const target = name && spec.role && targetHeader(raw);
      if (target) {
        if (typeof row.payload === "string" &&
            row.payload.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== 2) ambiguous = true;
        to.expectedWorkspace = target.id;
      }
      const { body, ...display } = spec.role ? taskDisplay(target ? target.rest : raw) : { body: raw };
      if (!spec.role) {
        const legacy = latestTask.get(to.name);
        if (legacy && !legacy.role && active(legacy)) {
          legacy.report = legacy.status = "superseded";
          legacy.attention = null;
          record(legacy, row.sequence, null);
        }
      }
      if (spec.handoffFrom) byName.get(spec.handoffFrom).retired = true;
      if (prior) {
        rounds.delete(prior.assignedSeq);
        if (prior.name !== to.name && latestTask.get(prior.name) === prior) {
          latestTask.set(prior.name, [...rounds.values()].findLast(t => t.name === prior.name));
        }
      }
      const task = {
        ...fields, ...display, name: to.name, brief: snippet(body),
        assignedSeq: row.sequence, taskId: prior?.taskId ?? row.sequence,
        status: "todo", report: "pending", reportSeq: null, attention: null, reason: null,
        history: prior?.history ?? [],
      };
      record(task, row.sequence, task.brief);
      if (spec.role && to.role !== spec.role) {
        to.role = spec.role;
        to.roleHistory.push({ seq: row.sequence, role: spec.role });
      }
      to.brief = body.slice(0, 2000);
      rounds.set(row.sequence, task);
      ids.set(task.taskId, task);
      latestTask.set(to.name, task);
      assignments.add(row.id);
      meta.taskId = task.taskId;
      meta.category = ["review","recheck","test"].includes(task.stage) ? "review" :
        task.stage === "fix" ? "fix" : "assignment";
      continue;
    }
    if (to === lead && from && from !== lead) {
      const parsed = reportOf(row.subject);
      if (!parsed) continue;
      const latest = latestTask.get(from.name);
      const task = marker === null ? latest : linked;
      if (!task || task.name !== from.name || closedRound(task) ||
          !rounds.has(task.assignedSeq) ||
          (task.role ? marker === null || task.status === "done" || !row.body.trim() : task !== latest)) continue;
      task.report = parsed.report === "working" ? "pending" : parsed.report;
      task.status = parsed.report;
      task.reportSeq = row.sequence;
      task.attention = parsed.attention;
      task.reason = reasonOf(row.body);
      record(task, row.sequence, task.reason);
      meta.taskId = task.taskId;
      meta.category = parsed.attention ?? (parsed.report === "working" ? "collaboration" : parsed.report);
      reports.set(row.id, parsed.attention ?? parsed.report);
    }
  }
  // The first registration fixes the execution workspace for the entire
  // Run. An incomplete or contradictory roster must not fall back to legacy.
  if (ambiguous) lead.ambiguousRegistration = true;
  const crew = members.slice(1);
  const targets = new Set(crew.map(m => m.expectedWorkspace));
  if ((targets.size > 1 || ambiguous) && crew.some(m => m.expectedWorkspace !== undefined))
    for (const m of crew) m.expectedWorkspace = null;
  const tasks = [...rounds.values()];
  for (const task of tasks) {
    const member = byName.get(task.name);
    const { assignedSeq, report, reportSeq } = task;
    Object.assign(member, { assignedSeq, report, reportSeq });
  }
  conflicts(tasks);
  return { members, unbound, directiveIds, carriers, tasks, assignments, reports, links };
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

function summary(r, history, participants) {
  const { members, count, errors, historyComplete, tasks = [] } = history;
  const progress = { total: 0, done: 0, blocked: 0, pending: 0 };
  const taskStats = { total: 0, todo: 0, working: 0, blocked: 0, done: 0 };
  if (historyComplete)
    for (const task of tasks) {
      if (closedRound(task)) continue;
      taskStats.total++;
      taskStats[task.status]++;
      progress.total++;
      progress[task.report]++;
    }
  return {
    id: r.id,
    title: title(r),
    created: timestamp(r.created_at),
    size: members.length,
    participants,
    participantCount: historyComplete ? participants.length : null,
    count,
    errors,
    historyComplete,
    taskStats: historyComplete ? taskStats : null,
    progress: historyComplete ? progress : null,
  };
}

// A missing field or a Run created without a terminal is not proof of detachment.
const detached = r => r.coordinator_handle === null && r.consumer_generation > 1;

// Detaching clears coordinator_handle. Only remember display evidence from
// the complete native stream. It must never enter roster(), even on refresh.
function graphEvidence(r, rows, prior) {
  if (!detached(r)) return;
  const senders = new Set(prior?.senders);
  const byAddress = new Map(prior?.byAddress);
  const byName = new Map(prior?.byName);
  function remember(map, key, value) {
    // Once ambiguous, a repeated declaration cannot make a pairing unique.
    map.set(key, !map.has(key) || map.get(key) === value ? value : null);
  }
  for (const row of rows) {
    if (!terminal(row.from_handle) || row.from_handle === row.to_handle) continue;
    const name = registration(row);
    if (!name) continue;
    // JSON.parse collapses duplicate payload keys. A registration is exactly
    // one string property, including when read from serialized native mail.
    if (typeof row.payload === "string" &&
        row.payload.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== 2) continue;
    senders.add(row.from_handle);
    remember(byAddress, row.to_handle, name);
    remember(byName, name, row.to_handle);
  }
  return { senders, byAddress, byName };
}

// Complete, unambiguous coordinator identity. A detached Run recovers its
// former coordinator from the unique registration sender only.
function authoritativeCoordinator(members, graph, isDetached) {
  if (isDetached) {
    if (!graph || graph.senders.size !== 1) return null;
    for (const value of graph.byAddress.values()) if (value === null) return null;
    for (const value of graph.byName.values()) if (value === null) return null;
    return [...graph.senders][0];
  }
  const lead = members[0];
  return lead?.handle && !lead.ambiguousRegistration ? lead.handle : null;
}

// Keep the first valid coordinator registration's display evidence. It is
// cached incrementally, but never enters roster(), routing or permissions.
function projectEvidence(r, rows, prior, coordinator, isDetached) {
  if (!coordinator)
    return { handle: null, detached: !!isDetached, captured: false, workspaces: [], paths: [] };
  const same = prior?.handle === coordinator && prior?.detached === !!isDetached;
  let captured = same && prior.captured === true;
  let workspaces = same ? [...prior.workspaces] : [];
  let paths = same ? [...prior.paths] : [];
  if (!captured) {
    const address = "run:" + r.id;
    for (const row of rows) {
      if (row.from_handle !== coordinator && (isDetached || row.from_handle !== address)) continue;
      if (!terminal(row.to_handle) || row.to_handle === row.from_handle) continue;
      if (row.type !== "handoff" || row.subject !== registrationSubject) continue;
      const name = registration(row);
      if (!name) continue;
      if (typeof row.payload === "string" &&
          row.payload.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== 2) continue;
      const facts = registrationFacts(directive(row)?.body ?? row.body, name);
      if (!facts) continue;
      workspaces = facts.workspaces;
      paths = facts.paths;
      captured = true;
      break;
    }
  }
  return { handle: coordinator, detached: !!isDetached, captured, workspaces, paths };
}

// Compare complete native tokens, including the suffix after a hyphen.
// A second, conflicting identity makes the handshake ambiguous.
function handshakeRefs(body, run, lead, source) {
  const refs = new Set(body.match(/(?<![\w-])(?:run[_-]|term_)[\w-]+/g));
  return refs.has(run) && refs.has(lead) && [...refs].every(ref =>
    ref === run || ref === lead || ref === source);
}

// The Chinese handshake has labelled fields. Match the workspace across
// both messages without retaining the message body in the incremental cache.
function chineseHandshake(body, run, lead, source) {
  const prefix = source ? /^确认\s+W=/ : /^就绪核验[：:]\s*W=/;
  if (!prefix.test(body)) return;
  const fields = body.replace(prefix, "W=").split(/[\s，,。;；]+/);
  const field = key => {
    const matches = fields.filter(value => value.startsWith(key + "="));
    return matches.length === 1 ? matches[0].slice(key.length + 1) : undefined;
  };
  if (field("R") !== run || field("协调员") !== lead) return;
  if (source) {
    if (field("H") !== source) return;
    // Only the explicit source declaration in the confirmation establishes
    // the return route. Later business prose can discuss supervision freely.
    const [workspace, coordinator, runField, ...tail] =
      body.split(/[，,；;。]/).map(part => part.trim());
    if (workspace !== "确认 W=" + field("W") || coordinator !== "协调员=" + lead ||
        runField !== "R=" + run) return;
    if (tail[0] === "监督来源 H=" + source) {
      if (tail.slice(1).some(Boolean)) return;
    } else {
      // An optional pair of labelled launch fields can precede the source.
      // Never search later paragraphs for a better match.
      if (/^\p{Script=Han}+ [A-Za-z]+=\S+$/u.test(tail[0]) && /^[A-Za-z]+=\S+$/.test(tail[1]))
        tail.splice(0, 2);
      const [origin, location] = tail;
      // Launch details may start on the next line after the complete H/S pair.
      // Keep checking duplicate fields against the entire message above.
      const locationLine = location?.split(/\r?\n/, 1)[0];
      if (!/^源是(?:\p{Script=Han}+\s+)?(?:[A-Za-z]+\s+)?终端 H=term_[\w-]+$/u.test(origin) ||
          !origin.endsWith("H=" + source) || !field("S") || locationLine !== "源工作区 S=" + field("S"))
        return;
    }
  }
  return field("W");
}

// A supervisor is outside the roster. Only a reply to the coordinator's
// actual readiness message establishes the display role, never permission.
function supervisorEvidence(r, rows, prior) {
  const pending = new Map(prior?.pending);
  const confirmed = new Map(prior?.confirmed);
  const workspaces = new Map(prior?.workspaces);
  for (const row of rows) {
    const from = row.from_handle, to = row.to_handle;
    if (typeof row.body !== "string") continue;
    const localized = row.subject === "Agent Swarm 就绪核验";
    if ((row.subject === "Agent Swarm result" || localized) && row.type === "handoff" &&
        terminal(from) && terminal(to) && from !== to &&
        handshakeRefs(row.body, r.id, from, to)) {
      const workspace = chineseHandshake(row.body, r.id, from);
      // Historical localized subjects require structured Chinese evidence.
      if (!workspace && (localized || !/\breadiness\b/i.test(row.body))) continue;
      pending.set(row.id, { lead: from, source: to, workspace, subject: row.subject });
    } else if (row.thread_id && pending.has(row.thread_id)) {
      const { lead, source, workspace, subject } = pending.get(row.thread_id);
      if (from !== source || (to !== "run:" + r.id && to !== lead) ||
          row.subject !== "Re: " + subject ||
          !handshakeRefs(row.body, r.id, lead, source)) continue;
      if (workspace) {
        if (row.type !== "status" ||
            chineseHandshake(row.body, r.id, lead, source) !== workspace) continue;
      } else if (!/\breadiness\b/i.test(row.body)) continue;
      pending.delete(row.thread_id);
      if (!confirmed.has(lead)) confirmed.set(lead, source);
      else if (confirmed.get(lead) !== source) confirmed.set(lead, null);
      const verified = workspace && validWorkspaceId(workspace) ? workspace : null;
      const old = workspaces.get(lead);
      if (!workspaces.has(lead)) workspaces.set(lead, { source, workspace: verified });
      else if (!old || old.source !== source) workspaces.set(lead, null);
      else if (verified && old.workspace && verified !== old.workspace) workspaces.set(lead, null);
      else if (verified && !old.workspace) workspaces.set(lead, { source, workspace: verified });
    }
  }
  return { pending, confirmed, workspaces };
}

// Count native deliveries before resolving display names. A later registration
// or a competing claim can change the grouping of even the oldest messages.
function endpointCounts(rows, previous, sender) {
  const counts = new Map(previous);
  function add(address, field) {
    if (!address) return;
    const old = counts.get(address) ?? { sent: 0, received: 0 };
    counts.set(address, { ...old, [field]: old[field] + 1 });
  }
  for (const row of rows) {
    if (row.from_handle !== sender + ".monitor") add(row.from_handle, "sent");
    if (row.to_handle !== sender + ".monitor") add(row.to_handle, "received");
  }
  return counts;
}

function participantRows(history, routes) {
  const { alias, graphNodes } = routes;
  const rows = new Map();
  function include(name, label, kind) {
    const initial = history.historyComplete ? 0 : null;
    rows.set(name, { name, label, kind, sent: initial, received: initial });
  }
  for (const m of history.members) include(m.name, m.name, "member");
  // Resolve every observed endpoint, including those outside the replay window.
  for (const address of history.endpoints.keys()) alias(address);
  for (const { name, label } of graphNodes)
    include(name, label, name === routes.supervisor ? "supervisor" : routes.historical.has(name) ? "history" : "address");
  // A relay identifies a participant but is not another native delivery.
  if (history.hasRelay) include("you", "you", "user");
  for (const [address, counts] of history.endpoints) {
    const name = alias(address);
    if (name === "you" && !rows.has(name)) include(name, name, "user");
    if (!history.historyComplete) continue;
    const row = rows.get(name);
    row.sent += counts.sent;
    row.received += counts.received;
  }
  return [...rows.values()];
}

function displayRoutes(history, sender) {
  const monitor = sender + ".monitor";
  const aliases = new Map([[sender, "you"], [monitor, monitor]]);
  const graphNodes = [];
  const historical = new Set();
  for (const m of history.members) {
    aliases.set(m.address, m.name);
    if (m.handle) aliases.set(m.handle, m.name);
  }
  const evidence = history.graphEvidence;
  let lead = history.members[0].handle;
  if (history.historyComplete && evidence?.senders.size === 1) {
    const [oldLead] = evidence.senders;
    if (!aliases.has(oldLead)) {
      const names = new Set(aliases.values());
      aliases.set(oldLead, "coordinator");
      lead = oldLead;
      for (const [address, name] of evidence.byAddress) {
        if (!name || evidence.byName.get(name) !== address ||
            aliases.has(address) || names.has(name) || terminal(name)) continue;
        aliases.set(address, name);
        historical.add(name);
        graphNodes.push({ name, label: name });
      }
    }
  }
  // A Run-scoped key keeps paged mail, edges, replay and saved layouts in
  // sync without turning an arbitrary address into a member or user alias.
  const run = history.members[0].address;
  const labels = new Set();
  const occupied = new Set(aliases.values());
  const source = history.historyComplete && history.supervision?.confirmed.get(lead);
  const supervisor = source && !aliases.has(source) && !occupied.has("supervisor") &&
    !occupied.has(source) && !evidence?.byAddress.has(source) ? source : null;
  if (supervisor) {
    aliases.set(supervisor, supervisor);
    graphNodes.push({ name: supervisor, label: "supervisor" });
  }
  function alias(address) {
    if (!address || aliases.has(address)) return aliases.get(address) ?? address;
    const digest = createHash("sha256").update(JSON.stringify([run, address])).digest("hex");
    // Preserve native addresses in mail and route details. Only labels go
    // on the graph or GIF. Layout keys must fit the worker's 128-char cap.
    const nativeAddress = terminal(address) || /^(?:plugin|run):[a-zA-Z0-9._-]+$/.test(address);
    const name = nativeAddress && address.length <= 128 && !occupied.has(address)
      ? address : "?" + digest.slice(0, 20);
    let label = "?" + digest.slice(0, 6);
    while (labels.has(label)) label += "+";
    labels.add(label);
    aliases.set(address, name);
    graphNodes.push({ name, label });
    return name;
  }
  return { alias, graphNodes, historical, supervisor };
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
    truncated: (bodies.get(row.id) ?? row.body).length > 4000 || row.subject.length > 400,
    ...(history.links?.get(row.id) ?? {
      category: row.type === "question" ? "question" : "other",
      peer: false, taskId: null, replyTo: null,
    }),
  };
}

function presentRows(rows, history, sender) {
  const { alias } = displayRoutes(history, sender);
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

function project(r, history, sender) {
  const { members, messages } = history;
  const routes = displayRoutes(history, sender);
  const participants = participantRows(history, routes);
  const { alias, graphNodes } = routes;
  const edges = new Map();
  const replay = [];
  const directives = [];
  const bodies = new Map();
  for (const row of messages) {
    // Keep automatic notices on the board without inventing a human participant.
    if (row.from_handle === sender + ".monitor" || row.to_handle === sender + ".monitor") continue;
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
    ...summary(r, history, participants),
    members,
    posts,
    directives,
    replay,
    graphNodes,
    edges: [...edges.values()],
    ...taskPage(history),
    hasMore: history.count > posts.length || messages.length > posts.length,
  };
}

 export function openBoard(locale, historyArchive = null) {
   const text = copyFor(locale);
   const sender = "plugin:" + pluginIdentity(locale).pluginKey;
   const native = (...args) => orca(locale, "orchestration", ...args, "--full");
   async function run(id) {
     if (typeof id !== "string" || !/^run[_-][\w-]+$/.test(id)) throw Error(text.missingRun);
     try {
       const { run: r } = await native("run-show", "--id", id);
       if (!isSwarm(r) || r.id !== id) throw Error(text.notFound);
       return r;
     } catch (error) {
       if (historyArchive && error?.code === "run_not_found") {
         const snapshot = await historyArchive.get(id);
         if (snapshot?.run?.id === id && isSwarm(snapshot.run))
           return { ...snapshot.run, localArchive: true };
       }
       throw error;
     }
   }
   function completeHistory(r, source) {
     const messages = [...(source ?? [])].sort((a, b) => a.sequence - b.sequence);
     const { members, unbound, directiveIds, carriers, tasks, assignments, reports, links } = roster(
       r,
       messages,
       undefined,
     );
     const evidence = graphEvidence(r, messages, undefined);
     const supervision = supervisorEvidence(r, messages, undefined);
     const isDetached = detached(r);
     const project = projectEvidence(
       r,
       messages,
       undefined,
       authoritativeCoordinator(members, evidence, isDetached),
       isDetached,
     );
     const endpoints = endpointCounts(messages, undefined, sender);
     let lastMail = null;
     for (const m of messages) {
       const created = timestamp(m.created_at);
       if (created !== null && (lastMail === null || created > lastMail)) lastMail = created;
     }
     return {
       messages: messages.slice(-200),
       allMessages: messages,
       carriers,
       members,
       tasks,
       assignments,
       reports,
       links,
       graphEvidence: evidence,
       supervision,
       projectEvidence: project,
       endpoints,
       hasRelay: directiveIds.size > 0,
       lastMail,
       count: messages.length,
       historyComplete: true,
       errors: [],
     };
   }
   function readOnlyMembers(members) {
     return members.map((m) => ({
       ...m,
       presence: "offline",
       state: "offline",
       binding: null,
       workspace: null,
       session: null,
       agent: null,
     }));
   }

  // Only complete rosters are cached. Rebuild if the native Run changes or the last
  // observed message no longer overlaps the newest 200 (reset or a large burst).
  const cache = new Map();
  const olderCache = new Map();
  // JSON array serialization otherwise conflates a missing handle with null.
  const runKey = (r) => JSON.stringify([r.created_at, r.coordinator_handle, r.consumer_generation, detached(r)]);
   async function history(r, verify = false, allowIncompleteBackoff = false) {
     if (r.localArchive) {
       const snapshot = historyArchive ? await historyArchive.get(r.id) : null;
       if (!snapshot) throw Error(text.notFound);
       return completeHistory(r, snapshot.messages);
     }
     const key = runKey(r);
    const cached = cache.get(r.id);
    // Actions must re-read registrations, not rely on a cached positive binding.
    const prior = verify && !(allowIncompleteBackoff && cached?.incomplete) ? undefined : cached;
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
      const full = !page.truncated && page.messages.length < limit;
      const anchor =
        !full && !page.truncated && prior?.key === key && Date.now() < prior.expires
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
        const { members, unbound, directiveIds, carriers, tasks, assignments, reports, links } = roster(
          r,
          added,
          full ? undefined : prior,
        );
        const evidence = graphEvidence(r, added, full ? undefined : prior.graphEvidence);
        const supervision = supervisorEvidence(r, added, full ? undefined : prior.supervision);
        const isDetached = detached(r);
        const project = projectEvidence(
          r, added, full ? undefined : prior.projectEvidence,
          authoritativeCoordinator(members, evidence, isDetached), isDetached,
        );
        const endpoints = endpointCounts(added, full ? undefined : prior.endpoints, sender);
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
            reports, links,
            graphEvidence: evidence,
            supervision,
            projectEvidence: project,
            endpoints,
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
          reports, links,
          graphEvidence: evidence,
          supervision,
          projectEvidence: project,
          endpoints,
          hasRelay: directiveIds.size > 0,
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
      endpoints: endpointCounts(messages.slice(-200), undefined, sender),
      members: roster(r, []).members,
      carriers: new Map(),
      tasks: [],
      assignments: new Set(),
      reports: new Map(),
      projectEvidence: { handle: null, detached: false, captured: false, workspaces: [], paths: [] },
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
     if (!r.localArchive && !full && below.length < 40) {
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
        full = !page.truncated && page.messages.length < limit;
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
      ...presentRows(pageRows, h, sender),
      hasMore: below.length > 40 || (!full && before > 1),
    };
  }
   async function tasks(id, before) {
     if (!validBefore(before)) throw Error(text.invalid);
     const r = await run(id);
     const h = await history(r);
     if (!h.historyComplete) return { tasks: [], hasMore: false };
     const below = (h.tasks ?? []).filter((task) => task.assignedSeq < before);
     const tasks = below.slice(-40).map(publicTask);
     if (!r.localArchive && tasks.some(writes))
       await externalConflicts(r, h, tasks, await liveSessions());
     return { tasks, hasMore: below.length > 40 };
   }
  async function swarmRuns(requireComplete = false) {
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
      if (requireComplete && page.truncated && !page.nextCursor) throw Error(text.incomplete);
      for (const r of page.runs) if (isSwarm(r)) runs.set(r.id, r);
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw Error(text.cursor);
      cursors.add(cursor);
    } while (cursor);
    return runs;
  }
   async function list(options = {}) {
     const runs = await swarmRuns();
     if (historyArchive) {
       try {
         for (const snapshot of await historyArchive.list()) {
           const r = snapshot?.run;
           if (r && !runs.has(r.id) && isSwarm(r)) runs.set(r.id, { ...r, localArchive: true });
         }
       } catch {
         // The live list remains usable when saved history cannot be read.
       }
     }
     for (const id of cache.keys()) if (!runs.has(id)) cache.delete(id);
     for (const id of olderCache.keys()) if (!runs.has(id)) olderCache.delete(id);
     const rows = [];
     const live = options.attention && runs.size ? await liveSessions() : null;
     const queue = runs.values();
     async function collect() {
       for (const r of queue) {
         const h = await history(r);
         const row = summary(r, h, participantRows(h, displayRoutes(h, sender)));
         if (live) {
           const attention = attentionFor(r, h, live);
           if (r.localArchive) {
             attention.members = readOnlyMembers(attention.members);
             attention.items = [];
             attention.archived = true;
             attention.local = true;
           }
           row.attention = attention;
         }
         if (!r.localArchive && options.inspect && live && !live.errors.length) {
           const sample = inspectRun(r.id, h, row.attention.members);
           if (sample) options.inspect(sample);
         }
         if (!r.localArchive && options.capture && h.historyComplete) {
           try {
             options.capture({ run: r, messages: h.allMessages ?? h.messages });
           } catch {
             // Capture is best effort; it must never block the live list.
           }
         }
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
    if (m.retired) return unavailable("offline");
    if (m.name === "coordinator" && detached(r))
      return unavailable("unbound");
    if (!m.handle || !terminals) return unavailable("unknown");
    let sourceBinding;
    if (m.expectedWorkspace !== undefined) {
      if (!m.expectedWorkspace || !terminal(r.coordinator_handle)) return unavailable("unknown");
      const lead = presence(r, { handle: r.coordinator_handle, name: "coordinator" }, { terminals, agents });
      if (!lead.binding || lead.workspace === m.expectedWorkspace) return unavailable("unknown");
      sourceBinding = lead.binding;
    }
    const t = terminals.get(m.handle);
    if (t === undefined || t?.connected === false || t?.orphaned) return unavailable("offline");
    const a = agents?.get(m.handle);
    const coordinator = terminals.get(r.coordinator_handle);
    if (t?.connected !== true || !a?.agent || !t.worktreeId || t.worktreeId !== a.worktreeId ||
        (m.expectedWorkspace !== undefined ? m.expectedWorkspace !== t.worktreeId :
          coordinator?.worktreeId && coordinator.worktreeId !== t.worktreeId) ||
        (t.agentIdentity && t.agentIdentity !== a.agent) || (!t.incarnationId && !a.orcaSessionId))
      return unavailable("unknown");
    // Compare the selected live instance, not just its reusable display name or Run address.
    const binding = createHash("sha256").update(JSON.stringify([
      r.id, runKey(r), m.registrationId, m.name, m.handle, t.worktreeId, t.incarnationId,
      a.agent, a.orcaSessionId, ...(sourceBinding ? [sourceBinding] : []),
    ])).digest("hex");
    return {
      presence: "online", binding, workspace: t.worktreeId, session: a.orcaSessionId ?? null,
      agent: a.agent, state: a.state || "unknown",
    };
  }

  const writes = task => active(task) && task.write?.length;
  // Run membership alone does not prove placement. Reuse a single live
  // snapshot and compare only writers verified against their own lead.
  // Never attach foreign mail, roles, paths or evidence to a local task.
  async function externalConflicts(r, h, tasks, live) {
    if (!h.historyComplete) return true;
    let incomplete = tasks.some(t => active(t) && !t.write);
    if (!tasks.some(writes)) return incomplete;
    if (!presence(r, h.members[0], live).workspace) return true;
    const local = new Map(h.members.map(m => [m.name, m]));
    const writers = new Map();
    for (const task of tasks) {
      if (!writes(task)) continue;
      const workspace = presence(r, local.get(task.name), live).workspace;
      if (!workspace) {
        incomplete = true;
        continue;
      }
      if (!writers.has(workspace)) writers.set(workspace, []);
      writers.get(workspace).push(task);
    }
    if (!writers.size) return true;
    let runs;
    try {
      runs = await swarmRuns(true);
    } catch {
      return true;
    }
    if (!runs.has(r.id) || runKey(runs.get(r.id)) !== runKey(r)) return true;
    const queue = runs.values();
    async function compare() {
      for (const other of queue) {
        if (other.id === r.id) continue;
        if (!/^run[_-][\w-]+$/.test(other.id) || !terminal(other.coordinator_handle)) {
          incomplete = true;
          continue;
        }
        const lead = { handle: other.coordinator_handle, name: "coordinator" };
        const target = presence(other, lead, live).workspace;
        if (!target) {
          incomplete = true;
          continue;
        }
        // The other coordinator may also operate outside its writers’ workspace.
        const foreign = await history(other).catch(() => null);
        if (!foreign?.historyComplete) {
          incomplete = true;
          continue;
        }
        const members = new Map(foreign.members.map(m => [m.name, m]));
        for (const t of foreign.tasks) {
          if (!active(t) || t.write?.length === 0) continue;
          const writerWorkspace = presence(other, members.get(t.name), live).workspace;
          if (writerWorkspace && !writers.has(writerWorkspace)) continue;
          if (!t.write || !writerWorkspace) {
            incomplete = true;
            continue;
          }
          for (const task of writers.get(writerWorkspace)) {
            if (task.write.some(a => t.write.some(b => overlaps(a, b))))
              task.externalConflicts.push({ runId: other.id, taskId: t.taskId, name: t.name });
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, runs.size) }, compare));
    for (const t of tasks)
      t.externalConflicts.sort((a, b) => a.runId.localeCompare(b.runId) || a.taskId - b.taskId);
    return incomplete;
  }

   async function view(id) {
     const r = await run(id);
     const [h, live] = await Promise.all([history(r), liveSessions()]);
     const data = project(r, h, sender);
     data.errors = [...h.errors, ...live.errors];
     data.members = liveMembers(r, h, live);
     if (r.localArchive) {
       data.members = readOnlyMembers(data.members);
       data.localHistory = true;
     }
     const byName = new Map(data.members.map(m => [m.name, m]));
     for (const task of data.tasks)
       if (needsClosure(task, byName.get(task.name))) task.needsClosure = true;
     data.workspace = data.members[0].workspace;
     data.externalIncomplete = r.localArchive
       ? []
       : await externalConflicts(r, h, data.tasks, live);
     return data;
   }
   async function recipient(id, target, binding) {
     const r = await run(id);
     if (r.localArchive) throw Error(text.offline);
     const { members } = await history(r, true, true);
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
    const message = await send(id, m.address, sender, text.subject, body);
    return { messageId: message.id, deliveries: [{ target: m.name, state: "queued", detail: "" }] };
  }
  async function send(id, address, from, subject, body) {
    const { message } = await native("send", "--run", id, "--from", from, "--to", address,
      "--type", "handoff", "--subject", subject, "--body", body);
    if (!message?.id || message.run_id !== id || message.to_handle !== address || message.from_handle !== from)
      throw Error(text.receipt);
    return message;
  }
  // Do not reuse the polling sample for a wake-up. The Run may have been
  // rebound, received mail or resumed work while patrol storage was pending.
  async function stillIdle(id, version) {
    const r = await run(id);
    if (!terminal(r.coordinator_handle)) return false;
    const h = await history(r, true);
    if (!h.historyComplete) return false;
    const live = await liveSessions();
    if (live.errors.length) return false;
    const members = liveMembers(r, h, live);
    const lead = members[0];
    if (lead.presence !== "online" || lead.state !== "done" || !lead.binding) return false;
    const current = inspectRun(id, h, members);
    return !!current && current.binding === lead.binding && current.version === version;
  }
  async function remind(id, version, body, reserve, enabled = () => true) {
    if (typeof version !== "string" || !version || typeof body !== "string" ||
        !body.trim() || body.length > 4000 || body.includes("\0")) return false;
    if (!await stillIdle(id, version) || await reserve() !== true) return false;
    // A reservation is durable even if the final check fails. Never retry
    // an uncertain send or fall back to the interactive plugin identity.
    if (!await stillIdle(id, version) || await enabled() !== true) return false;
    const subject = "[stall] Agent Swarm Monitor";
    const message = await send(id, "run:" + id, sender + ".monitor", subject, body);
    if (typeof message.id !== "string" || !message.id.trim() ||
        message.type !== "handoff" || message.subject !== subject || message.body !== body)
      throw Error(text.receipt);
    return true;
  }
  function liveMembers(r, h, live) {
    return h.members.map(m => ({
      ...m, roleHistory: [...m.roleHistory],
      ...(!h.historyComplete && { sent: null, received: null }),
      ...presence(r, m, live),
    }));
  }
   async function attention(id, verify = false) {
     const r = await run(id);
     const [h, live] = await Promise.all([history(r, verify), liveSessions()]);
     const result = attentionFor(r, h, live);
     if (r.localArchive) {
       result.members = readOnlyMembers(result.members);
       result.items = [];
       result.archived = true;
       result.local = true;
     }
     return result;
   }
  function attentionFor(r, h, live) {
    const { historyComplete, tasks } = h;
    const members = liveMembers(r, h, live);
    const errors = [...h.errors, ...live.errors];
    const byName = new Map(members.map(m => [m.name, m]));
    const items = tasks.filter(t => t.status === "blocked").map(t => ({
      name: t.name, kind: needsClosure(t, byName.get(t.name)) ? "closureReview" : t.attention ?? "blocked",
      seq: t.reportSeq, taskId: t.taskId, reason: t.reason,
    }));
    for (const m of members)
      if (m.presence === "offline" && !m.retired)
        items.push({ name: m.name, kind: "offline", seq: null, taskId: null, reason: null });
    const workspaces = [], paths = [];
    const projects = [...objective(r).projects];
    if (historyComplete) {
      const state = h.projectEvidence;
      if (state?.handle) {
        for (const value of state.workspaces ?? [])
          if (validWorkspaceId(value) && !workspaces.includes(value)) workspaces.push(value);
        for (const value of state.paths ?? [])
          if (absolutePath(value) && !paths.includes(value)) paths.push(value);
        const verified = h.supervision?.workspaces?.get(state.handle);
        if (verified && verified.source === h.supervision?.confirmed?.get(state.handle) &&
            verified.workspace && validWorkspaceId(verified.workspace) &&
            !workspaces.includes(verified.workspace)) workspaces.push(verified.workspace);
      }
    }
    const projectEvidence = { workspaces, projects, paths };
    return { members, historyComplete, errors, items, projectEvidence };
  }
  return { list, view, post, recipient, older, tasks, attention, remind };
}
