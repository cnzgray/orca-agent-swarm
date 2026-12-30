import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "swarm-native-"));
Object.assign(process.env, {
  ORCA_CLI_COMMAND: resolve("test/fixture.mjs"),
  SWARM_FIXTURE_DIR: home,
});
const state = join(home, "native.json");
const log = join(home, "calls");
writeFileSync(log, "");
writeFileSync(state, JSON.stringify({ runs: [], mail: {} }));
export const clean = () => rmSync(home, { recursive: true, force: true });
export const calls = () =>
  readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
export function edit(fn) {
  const data = JSON.parse(readFileSync(state, "utf8"));
  fn(data);
  writeFileSync(state, JSON.stringify(data));
}
// Mirror the original Run prefix and registration subject for existing swarms.
export function mail(id, sequence, from_handle, to_handle, body, name) {
  return {
    run_id: id,
    id: "msg_" + id + "_" + sequence,
    sequence,
    from_handle,
    to_handle,
    body,
    subject: name ? "orca-swarm:member" : "协作",
    payload: name ? JSON.stringify({ name }) : null,
    type: "handoff",
    created_at: new Date(Date.UTC(2026, 11, 30, 12, 0, sequence)).toISOString(),
    read: 0,
    delivered_at: null,
  };
}
export function seed(n = 1) {
  const id = "run-" + n;
  const lead = "term_original";
  edit((data) => {
    data.runs.push({
      id,
      coordinator_handle: lead,
      objective: "[orca-swarm] " + (n === 1 ? "梳理跨端会话同步" : "第二组"),
      legacy: 0,
      created_at: "2026-12-30T11:58:00Z",
      consumer_generation: 1,
    });
    data.mail[id] =
      n === 1
        ? [
            mail(id, 1, lead, "term_api", "核对会话接口，列出兼容性变化", "api"),
            mail(id, 2, lead, "term_review", "复核终端状态与回退策略", "review"),
            { ...mail(id, 3, "term_api", "term_review", "已整理三处接口差异，请复核。"), read: 1 },
            mail(id, 4, "term_review", "run:" + id, "需要确认会话迁移范围。"),
          ]
        : [mail(id, 5, lead, "term_other", "独立检查", "api")];
  });
  return id;
}
