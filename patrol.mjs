import { createHash } from "node:crypto";

const quietMs = 3 * 60_000;
const cooldownMs = 15 * 60_000;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = id => "patrol:" + id;
const receiptKey = id => "patrol-mail:" + id;

const sequence = n => Number.isSafeInteger(n) && n > 0;
const kinds = ["offline", "blocked", "unfinished", "delivery"];
const validId = id => typeof id === "string" && /^run[_-][\w-]{1,230}$/.test(id);
const validHash = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

// The version describes a single uninterrupted observation. Receipt identities
// below deliberately exclude incidental activity (including the monitor's mail).
export function inspectRun(id, history, members) {
  const lead = members?.[0];
  const latest = Array.isArray(history?.messages) && history.messages.at(-1);
  if (!validId(id) || history?.historyComplete !== true || history.errors?.length ||
      !Array.isArray(history.tasks) || !Array.isArray(members) ||
      typeof latest?.id !== "string" || !latest.id || !sequence(latest.sequence) ||
      lead?.address !== "run:" + id || lead.presence !== "online" ||
      !validHash(lead.binding) || lead.state !== "done") return;
  if (members.some(m => !m?.name)) return;
  const registered = new Set(members.slice(1).map(m => m.name));
  const crew = members.slice(1).filter(m => !m.retired);
  const owners = new Map(crew.map(m => [m.name, m]));
  if (!crew.length || owners.size !== crew.length || crew.some(m =>
    m.presence !== "offline" && (m.presence !== "online" || !validHash(m.binding) ||
      !["done", "working", "blocked"].includes(m.state)))) return;
  const issues = [];
  const open = [];
  let completed = 0, delivered = 0, latestTask;
  for (const task of history.tasks) {
    if (!task) return;
    if (["withdrawn", "transferred", "superseded"].includes(task.status)) continue;
    const { assignedSeq, reportSeq, status } = task;
    if (!registered.has(task.name) || task.attention || !sequence(assignedSeq) || assignedSeq > latest.sequence ||
        (status !== "todo" && (!sequence(reportSeq) || reportSeq <= assignedSeq ||
          reportSeq > latest.sequence))) return;
    if (status === "done" && task.report === "done") {
      if (reportSeq > completed) {
        completed = reportSeq;
        latestTask = assignedSeq;
      }
      if (task.stage === "deliver") delivered = Math.max(delivered, reportSeq);
      continue;
    }
    const owner = owners.get(task.name);
    if (!owner || !(status === "blocked" ? task.report === "blocked"
      : ["todo", "working"].includes(status) && task.report === "pending")) return;
    open.push(assignedSeq);
    const kind = owner.presence === "offline" ? "offline" : status === "blocked" ? "blocked"
      : owner.state === "done" ? "unfinished" : null;
    if (kind) issues.push([kind, assignedSeq, reportSeq]);
  }
  const idle = crew.every(m => m.presence === "online" && m.state === "done") && open.length > 0;
  if (!open.length && completed > delivered) issues.push(["delivery", latestTask, completed]);
  if (!issues.length) return;
  const live = members.map(m => [m.binding, m.presence, m.state, m.retired]);
  const version = digest([id, live, latest.id, latest.sequence, issues, open, idle]);
  return { id, binding: lead.binding, version, idle, issues, open };
}

function notice(issues, idle, zh) {
  const labels = zh ? {
    offline: "负责人终端失联", blocked: "仍有阻塞", unfinished: "成员回合结束，未见最终回报", delivery: "所有任务已回报，未见后续交付标记，最近回报的任务",
  } : {
    offline: "Owner offline", blocked: "Still blocked", unfinished: "Turn ended without a final report", delivery: "All tasks reported done; no subsequent delivery marker. Latest reported task",
  };
  const lines = [zh ? "自动巡检，非用户指令，不授予任何权限。" : "Automated check, not a user instruction or authorization."];
  if (idle) lines.push(zh ? "全员已结束本轮，仍有未完成任务。" : "All turns ended with open tasks.");
  for (const [kind, label] of Object.entries(labels)) {
    const matches = issues.filter(i => i[0] === kind);
    if (matches.length) lines.push(label + ": " + matches.slice(0, 12).map(i => "#" + i[1]).join(", ") + (matches.length > 12 ? " …" : ""));
  }
  lines.push(zh
    ? "请核对任务和已有证据，仅在原授权范围内处理。不得仅凭巡检关闭任务或重复交付，不要自动回信或绕过审批。"
    : "Review the tasks and existing evidence. Act only within the original authorization. Do not close tasks or repeat delivery based on this notice alone. Do not reply automatically or bypass approval.");
  return lines.join("\n");
}

export function createPatrol(storage) {
  const observing = new Map();
  const changing = new Set();
  let stopped = false, scanning;

  function reset(id) {
    if (id === undefined) {
      observing.clear();
      if (scanning) scanning.cancelled = true;
    } else {
      observing.delete(id);
      scanning?.excluded.add(id);
    }
  }

  async function setting(id) {
    const value = await storage.get(key(id));
    if (value == null) return null;
    if (!validHash(value)) throw Error("Invalid patrol binding");
    return value;
  }

  async function configure(id, binding) {
    if (stopped || changing.has(id) || !validId(id) || (binding !== null && !validHash(binding)))
      throw Error("Invalid patrol setting");
    changing.add(id);
    reset(id);
    try {
      if (binding) await storage.set(key(id), binding);
      else await storage.delete(key(id));
      if (await setting(id) !== binding) throw Error("Unconfirmed patrol setting");
    } finally {
      changing.delete(id);
    }
  }

  async function check(sample, board, locale, now, hasReceipt) {
    const { id, binding, version, issues, idle, open } = sample;
    const previous = observing.get(id);
    if (!previous || previous.version !== version || now < previous.last || now - previous.last > 90_000) {
      observing.set(id, { version, since: now, last: now });
      return;
    }
    previous.last = now;
    if (previous.handled || now - previous.since < quietMs) return;
    const last = await storage.get(receiptKey(id));
    if (last == null && hasReceipt) return;
    if (last != null && (!Number.isSafeInteger(last.at) || last.at < 0 ||
        !Array.isArray(last.issues) || !last.issues.every(validHash))) return;
    if (last && now - last.at < cooldownMs) return;
    const sent = new Set(last?.issues);
    const fresh = issues.filter(([kind, seq]) => !sent.has(digest([kind, seq])));
    if (!fresh.length) {
      previous.handled = true;
      return;
    }
    const current = () => !stopped && observing.get(id) === previous &&
      Date.now() >= now && Date.now() - now <= 90_000;
    const enabled = async () => current() && await setting(id) === binding &&
      (await storage.get("archived:" + id)) == null && current();
    if (!await enabled()) return reset(id);
    const body = notice(fresh, idle, locale === "zh-CN");
    let reserved = false;
    await board.remind(id, version, body, async () => {
      if (reserved) return false;
      reserved = true;
      if (!await enabled()) return false;
      // Keep prior symptoms of still-open tasks across intermediate scans.
      // A timed-out CLI may already have queued mail. Never roll this back.
      const identities = new Set(issues.map(([kind, seq]) => digest([kind, seq])));
      for (const seq of open) for (const kind of kinds) {
        const identity = digest([kind, seq]);
        if (sent.has(identity)) identities.add(identity);
      }
      const receipt = { at: Date.now(), issues: [...identities] };
      await storage.set(receiptKey(id), receipt);
      const saved = await storage.get(receiptKey(id));
      if (saved?.at !== receipt.at || JSON.stringify(saved.issues) !== JSON.stringify(receipt.issues))
        return false;
      previous.handled = true;
      return enabled();
    }, enabled);
    if (!previous.handled) reset(id);
  }

  async function scan(samples, board, locale) {
    if (stopped || scanning) return;
    const token = scanning = { excluded: new Set(), cancelled: false };
    const now = Date.now();
    try {
      const stored = await storage.keys();
      if (!Array.isArray(stored)) throw Error("Invalid patrol storage");
      const keys = new Set(stored);
      const active = new Set();
      for (const sample of samples) {
        if (stopped || token.cancelled) return;
        const { id, binding, version, issues } = sample;
        if (!validId(id) || !validHash(binding) || !validHash(version) ||
            !Array.isArray(sample.open) || !sample.open.every(sequence) ||
            !Array.isArray(issues) || !issues.length ||
            !issues.every(issue => Array.isArray(issue) && kinds.includes(issue[0]) && sequence(issue[1])) ||
            !keys.has(key(id)) || keys.has("archived:" + id) || changing.has(id)) continue;
        try {
          if (await setting(id) !== binding || token.excluded.has(id) || changing.has(id)) continue;
          if (stopped || token.cancelled) return;
          active.add(id);
          await check(sample, board, locale, now, keys.has(receiptKey(id)));
        } catch {
          observing.delete(id);
          console.warn("Agent Swarm: patrol not confirmed; check Run mail and plugin storage.");
        }
      }
      for (const id of observing.keys()) if (!active.has(id)) observing.delete(id);
    } catch (error) {
      reset();
      throw error;
    } finally {
      scanning = null;
    }
  }
  return { setting, configure, scan, reset, stop() { stopped = true; reset(); } };
}
