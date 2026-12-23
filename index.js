// src/host/constants.ts
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var HERE = dirname(fileURLToPath(import.meta.url));
var ROLES_DIR = join(HERE, "assets", "roles");
var COMMON_ROLE_FILE = join(ROLES_DIR, "_common.md");
var DSH_HOME = process.env.DSH_HOME || join(homedir(), ".dsh");
var RPC_PREFIX = "/codenow";
var ENDPOINT_PATTERN = /^[A-Za-z0-9_$.-]+$/;
var ZSTD_MAGIC = 4247762216;
var ZSTD_MAGIC_BYTES = Buffer.from([40, 181, 47, 253]);
var HEAD_BYTES = 64 * 1024;
var TAIL_BYTES = 64 * 1024;
var BOOT_LOG = join(DSH_HOME, "codenow-boot.log");
var TRASH_ROOT = join(DSH_HOME, "codenow-trash");
var SWEEP_RETENTION_MS = 30 * 24 * 60 * 60 * 1e3;

// src/host/util.ts
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname as dirname2, join as join2 } from "node:path";
function trace(line) {
  try {
    appendFileSync(BOOT_LOG, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`);
  } catch {
  }
}
function fail(code, message) {
  return { ok: false, error: { code, message, details: {} } };
}
function errorMessage(error) {
  return String(error?.message ?? error);
}
var pad2 = (value) => String(value).padStart(2, "0");
function dayStamp(now) {
  const date = new Date(now);
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}
function dayStartOf(stamp) {
  const hit = /^(\d{4})(\d{2})(\d{2})$/.exec(String(stamp));
  if (!hit) return null;
  const month = Number(hit[2]);
  const day = Number(hit[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = new Date(Number(hit[1]), month - 1, day).getTime();
  return Number.isNaN(ms) ? null : ms;
}
function hashFile(file) {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
  } catch {
    return "";
  }
}
function listDirs(root) {
  try {
    return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}
function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeJsonFile(file, value) {
  mkdirSync(dirname2(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join2(from, entry.name);
    const dest = join2(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dest);
    else if (entry.isFile()) copyFileSync(src, dest);
  }
}
function entriesOf(o) {
  return Object.entries(o ?? {});
}
function valuesOf(o) {
  return Object.values(o ?? {});
}

// src/host/roles.ts
import { existsSync, readFileSync as readFileSync2, readdirSync as readdirSync2, statSync } from "node:fs";
import { join as join3 } from "node:path";
function parseRole(file) {
  const raw = readFileSync2(file, "utf8");
  const split = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const front = split ? split[1] : "";
  const body = split ? split[2] : raw;
  const scalar = (key) => {
    const hit = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front);
    return hit ? hit[1].trim() : "";
  };
  const list = (key) => {
    const hit = new RegExp(`^\\s*${key}:\\s*\\r?\\n((?:\\s+-\\s*.+\\r?\\n?)+)`, "m").exec(front);
    return hit ? hit[1].split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim()).filter(Boolean) : [];
  };
  return {
    id: scalar("role_id") || file.split(/[\\/]/).pop().replace(/\.md$/i, ""),
    displayName: scalar("display_name") || scalar("role_id"),
    level: scalar("level"),
    version: scalar("role_version"),
    summary: scalar("summary"),
    canHandoffTo: list("can_handoff_to"),
    canReceiveFrom: list("can_receive_from"),
    body: body.trim(),
    // 岗位全文读取原文件，保留 frontmatter 中的执行约束和交接契约。
    file
  };
}
function listRoles() {
  if (!existsSync(ROLES_DIR)) return [];
  return readdirSync2(ROLES_DIR).filter((f) => f.endsWith(".md") && !f.startsWith("_")).sort().map((f) => parseRole(join3(ROLES_DIR, f)));
}
var commonRoleCache = { stamp: "", text: "" };
function commonRoleText() {
  let info;
  try {
    info = statSync(COMMON_ROLE_FILE);
  } catch {
    return "";
  }
  const stamp = `${info.mtimeMs}:${info.size}`;
  if (commonRoleCache.stamp === stamp) return commonRoleCache.text;
  try {
    const text = readFileSync2(COMMON_ROLE_FILE, "utf8").trim();
    commonRoleCache = { stamp, text };
    return text;
  } catch (error) {
    trace(`common role FAILED ${COMMON_ROLE_FILE}: ${errorMessage(error)}`);
    return "";
  }
}
function roleText(roleId) {
  const role = listRoles().find((item) => item.id === roleId);
  if (!role) return `\u672A\u627E\u5230\u5C97\u4F4D\uFF1A${roleId}`;
  let raw = "";
  try {
    raw = readFileSync2(role.file, "utf8");
  } catch (error) {
    trace(`role text FAILED ${role.file}: ${errorMessage(error)}`);
    return `\u8BFB\u4E0D\u5230\u5C97\u4F4D\u539F\u6587\uFF1A${roleId}\uFF08${errorMessage(error)}\uFF09`;
  }
  const common = commonRoleText();
  return [
    `# ${role.displayName}\uFF08${role.id} v${role.version || "?"}${role.level && !role.displayName.includes(role.level) ? ` \xB7 ${role.level}` : ""}\uFF09`,
    "",
    ...common ? [common, ""] : [],
    raw.trim()
  ].join("\n");
}
var ROLES_CACHE = null;
function roleLabelOf(title) {
  try {
    const text = String(title ?? "").trim().toLowerCase();
    if (!text) return "";
    if (!ROLES_CACHE) ROLES_CACHE = listRoles();
    const keysOf = (role) => [String(role.id ?? "").toLowerCase(), String(role.displayName ?? "").toLowerCase()].filter(Boolean);
    const exact = ROLES_CACHE.find((role) => keysOf(role).includes(text));
    if (exact) return exact.displayName;
    const longestHit = (test) => {
      let best = null;
      let bestLen = 0;
      for (const role of ROLES_CACHE) {
        for (const key of keysOf(role)) {
          if (key.length > bestLen && test(key)) {
            best = role;
            bestLen = key.length;
          }
        }
      }
      return best;
    };
    const prefixed = longestHit((key) => text.startsWith(key));
    if (prefixed) return prefixed.displayName;
    const anywhere = longestHit((key) => text.includes(key));
    return anywhere ? anywhere.displayName : "";
  } catch {
    return "";
  }
}

// src/host/autonomy.ts
import { closeSync, copyFileSync as copyFileSync2, existsSync as existsSync2, fstatSync, mkdirSync as mkdirSync2, openSync, readFileSync as readFileSync3, readSync, renameSync, statSync as statSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { createHash as createHash2, randomUUID } from "node:crypto";
import { dirname as dirname3, isAbsolute, join as join4, relative, resolve, sep } from "node:path";
var AUTONOMY_VERSION = 2;
var STAGE = {
  delivered: "delivered",
  needsUser: "needs-user",
  blockedEnv: "blocked-env",
  review: "review",
  working: "working",
  queued: "queued",
  unknown: "unknown"
};
function safeRoot(rootSessionId) {
  const id = String(rootSessionId ?? "").trim().replace(/^session-/, "");
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `session-${id}` : null;
}
function storePath(dshHome, rootSessionId) {
  const root = safeRoot(rootSessionId);
  if (!root) return null;
  const base = resolve(dshHome, "storages", "codenow-autonomy");
  const file = resolve(base, root, "state.v1.json");
  const child = relative(base, file);
  return child.startsWith(`..${sep}`) || isAbsolute(child) ? null : file;
}
function legacyStorePath(dshHome) {
  return join4(dshHome, "storages", "codenow-autonomy", "state.v1.json");
}
function emptyState(rootSessionId = void 0) {
  const root = safeRoot(rootSessionId);
  return {
    version: AUTONOMY_VERSION,
    rootSessionId: root,
    projects: [],
    deliveries: {},
    held: [],
    stop: null,
    savedAt: null
  };
}
function asList(value) {
  if (value === void 0 || value === null || value === "") return [];
  const rows = Array.isArray(value) ? value : String(value).split("\n");
  return rows.map((row) => String(row).trim()).filter(Boolean);
}
function acceptanceRows(value) {
  const rows = Array.isArray(value) ? value : asList(value);
  return rows.map((row) => {
    if (typeof row === "string" && row.trim()) return { text: row.trim(), evidence: "" };
    if (!row || typeof row.text !== "string" || !row.text.trim() || row.evidence !== void 0 && typeof row.evidence !== "string") {
      throw new Error("acceptance-invalid:text/evidence \u5FC5\u987B\u4E3A\u6587\u672C");
    }
    return { text: row.text.trim(), evidence: row.evidence?.trim() ?? "" };
  });
}
function deliveryKeyOf(rootSessionId, childSessionId, lastEventSeq) {
  return `${safeRoot(rootSessionId) ?? "?"}:${safeRoot(childSessionId) ?? "?"}:${lastEventSeq}`;
}
function deliveryMap(rows, root) {
  const map = {};
  for (const [oldKey, row] of entriesOf(rows ?? {})) {
    if (!row || typeof row !== "object") throw new Error("delivery-invalid");
    if (row.rootSessionId && safeRoot(row.rootSessionId) !== root) throw new Error("delivery-root-mismatch");
    const childSessionId = row.childSessionId ?? row.childId;
    const lastEventSeq = row.lastEventSeq ?? row.seq;
    const key = childSessionId && Number.isSafeInteger(lastEventSeq) ? deliveryKeyOf(root, childSessionId, lastEventSeq) : row.key ?? oldKey;
    map[key] = { ...row, key, rootSessionId: root, childSessionId, lastEventSeq, status: row.status ?? "unknown" };
  }
  return map;
}
function migrateShape(parsed, root) {
  return {
    version: AUTONOMY_VERSION,
    rootSessionId: root,
    projects: (Array.isArray(parsed?.projects) ? parsed.projects : []).map((project) => ({
      ...project,
      acceptance: Array.isArray(project?.acceptance) ? project.acceptance.map((row) => typeof row === "string" ? { text: row, evidence: "" } : { text: String(row?.text ?? ""), evidence: String(row?.evidence ?? "") }) : [],
      tasks: (project?.tasks ?? []).map((task) => ({ blocker: null, artifacts: [], ...task })),
      questions: project?.questions ?? [],
      verifications: project?.verifications ?? []
    })),
    deliveries: deliveryMap(parsed?.deliveries, root),
    unmapped: parsed?.unmapped ?? [],
    reconciliationProblem: parsed?.reconciliationProblem ?? null,
    held: Array.isArray(parsed?.held) ? parsed.held : [],
    stop: parsed?.stop ?? null,
    savedAt: parsed?.savedAt ?? null
  };
}
function readRawState(dshHome, rootSessionId) {
  const file = storePath(dshHome, rootSessionId);
  const root = safeRoot(rootSessionId);
  if (!file) {
    return { state: emptyState(rootSessionId), file: null, present: false, problem: "bad-root-session-id" };
  }
  let raw;
  try {
    raw = readFileSync3(file, "utf8");
  } catch (error) {
    const missing = error?.code === "ENOENT";
    return { state: emptyState(root), file, present: false, problem: missing ? null : error?.code ?? String(error) };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version !== AUTONOMY_VERSION) {
      return { state: emptyState(root), file, present: true, problem: `unsupported-version:${parsed?.version ?? "none"}` };
    }
    if (safeRoot(parsed.rootSessionId) !== root) throw new Error("state-root-mismatch");
    if (!Array.isArray(parsed.projects)) throw new Error("projects-invalid");
    const state = migrateShape(parsed, root);
    state.savedAt = parsed.savedAt ?? null;
    return { state, file, present: true, problem: null };
  } catch (error) {
    return { state: emptyState(root), file, present: true, problem: `parse-error:${error?.message ?? error}` };
  }
}
function migrateLegacy(dshHome, rootSessionId) {
  const target = storePath(dshHome, rootSessionId);
  const legacy = legacyStorePath(dshHome);
  if (!target || !existsSync2(legacy)) return { migrated: false, problem: null };
  if (existsSync2(target)) return { migrated: false, problem: null };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync3(legacy, "utf8"));
  } catch (error) {
    return { migrated: false, problem: `legacy-parse-error:${error?.message ?? error}` };
  }
  if (parsed?.version !== 1 && parsed?.version !== AUTONOMY_VERSION) {
    return { migrated: false, problem: `legacy-unsupported-version:${parsed?.version ?? "none"}` };
  }
  const root = safeRoot(rootSessionId);
  if (!root || safeRoot(parsed.rootSessionId) !== root) return { migrated: false, problem: "legacy-owner-unverified" };
  try {
    const state = migrateShape(parsed, root);
    copyFileSync2(legacy, `${legacy}.bak-${randomUUID()}`);
    writeState(dshHome, root, state);
    return { migrated: true, problem: null };
  } catch (error) {
    return { migrated: false, problem: `legacy-migrate-error:${error.message}` };
  }
}
function readState(dshHome, rootSessionId) {
  const info = readRawState(dshHome, rootSessionId);
  if (!info.present && !info.problem && existsSync2(legacyStorePath(dshHome))) {
    return { ...info, problem: "legacy-migration-required", migrated: false };
  }
  return { ...info, migrated: false };
}
function writeState(dshHome, rootSessionId, state) {
  const file = storePath(dshHome, rootSessionId);
  if (!file) throw new Error("bad-root-session-id");
  if (safeRoot(state?.rootSessionId) !== safeRoot(rootSessionId)) throw new Error("state-root-mismatch");
  const current = readRawState(dshHome, rootSessionId);
  if (current.problem) throw new Error(current.problem);
  mkdirSync2(dirname3(file), { recursive: true });
  const payload = { ...state, version: AUTONOMY_VERSION, rootSessionId: safeRoot(rootSessionId), savedAt: (/* @__PURE__ */ new Date()).toISOString() };
  const tmp = `${file}.tmp-${randomUUID()}`;
  writeFileSync2(tmp, JSON.stringify(payload, null, 2), "utf8");
  renameSync(tmp, file);
  return payload;
}
function currentProject(state) {
  const open = (state?.projects ?? []).filter((row) => row?.deliveredAt == null);
  return open.length > 0 ? open[open.length - 1] : null;
}
function openProject(state, input) {
  const objective = String(input?.objective ?? "").trim();
  if (!objective) throw new Error("objective-required");
  const acceptance = acceptanceRows(input?.acceptance);
  if (acceptance.length === 0) throw new Error("acceptance-required");
  const current = currentProject(state);
  if (current) {
    if (current.objective === objective && current.scope === String(input?.scope ?? "") && JSON.stringify(current.acceptance.map((row) => row.text)) === JSON.stringify(acceptance.map((row) => row.text))) return current;
    throw new Error("project-already-open:\u5148\u63A5\u7EED\u5F53\u524D\u9879\u76EE\uFF0C\u4E0D\u80FD\u8986\u76D6\u672A\u4EA4\u4ED8\u5DE5\u4F5C");
  }
  const project = {
    id: input?.id ? String(input.id) : `p${(state.projects?.length ?? 0) + 1}`,
    objective,
    acceptance,
    scope: input?.scope ? String(input.scope) : "",
    cwd: input?.cwd ?? null,
    cwdSource: input?.cwdSource ?? null,
    status: "open",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    tasks: [],
    questions: [],
    verifications: [],
    nextAction: input?.nextAction ? String(input.nextAction) : "",
    deliveredAt: null
  };
  state.projects = [...state.projects ?? [], project];
  return project;
}
var stampSeq = 0;
function stampNow() {
  stampSeq += 1;
  return `${(/* @__PURE__ */ new Date()).toISOString()}#${stampSeq}`;
}
function upsertTask(project, input) {
  const id = String(input?.id ?? "").trim();
  if (!id) throw new Error("task-id-required");
  const tasks = project.tasks ?? [];
  const existing = tasks.find((row) => row.id === id);
  const status = String(input?.status ?? existing?.status ?? "pending");
  const allowed = ["pending", "in_progress", "verified", "rework", "blocked"];
  if (!allowed.includes(status)) throw new Error(`task-status-invalid:${status}`);
  if (status === "verified" && existing?.status !== "verified") throw new Error("verify-required");
  const next = {
    id,
    title: String(input?.title ?? existing?.title ?? id),
    owner: String(input?.owner ?? existing?.owner ?? ""),
    status,
    dependsOn: asList(input?.dependsOn ?? existing?.dependsOn),
    artifacts: asList(input?.artifacts ?? existing?.artifacts),
    childSessionId: input?.childSessionId === void 0 ? existing?.childSessionId ?? null : input.childSessionId,
    ownerSessionId: input?.ownerSessionId === void 0 ? existing?.ownerSessionId ?? existing?.childSessionId ?? null : input.ownerSessionId,
    boundAt: !existing || input?.childSessionId && safeRoot(input.childSessionId) !== safeRoot(existing.childSessionId) ? (/* @__PURE__ */ new Date()).toISOString() : existing.boundAt ?? existing.at,
    blocker: input?.blocker === void 0 ? existing?.blocker ?? null : input.blocker ?? null,
    at: stampNow()
  };
  const changed = !existing || existing.title !== next.title || existing.owner !== next.owner || existing.status !== next.status || JSON.stringify(existing.dependsOn ?? []) !== JSON.stringify(next.dependsOn) || JSON.stringify(existing.artifacts ?? []) !== JSON.stringify(next.artifacts) || (existing.childSessionId ?? null) !== next.childSessionId || JSON.stringify(existing.blocker ?? null) !== JSON.stringify(next.blocker);
  next.artifactStamp = changed ? stampNow() : existing?.artifactStamp ?? stampNow();
  if (next.dependsOn.some((dep) => dep === id || !tasks.some((task) => task.id === dep))) throw new Error("task-dependency-invalid");
  const reaches = (dep, seen = /* @__PURE__ */ new Set()) => {
    if (dep === id) return true;
    if (seen.has(dep)) return false;
    seen.add(dep);
    return (tasks.find((task) => task.id === dep)?.dependsOn ?? []).some((parent) => reaches(parent, seen));
  };
  if (next.dependsOn.some((dep) => reaches(dep))) throw new Error("task-dependency-cycle");
  if (!changed && existing?.verification) next.verification = existing.verification;
  project.tasks = existing ? tasks.map((row) => row.id === id ? { ...existing, ...next } : row) : [...tasks, next];
  return project.tasks.find((row) => row.id === id);
}
function refreshArtifacts(project) {
  for (const task of project.tasks ?? []) {
    const manifest = [];
    const problems = [];
    for (const input of task.artifacts ?? []) {
      let fd;
      try {
        if (/%[^%]+%|\$\{|^~/.test(input)) throw new Error("\u8DEF\u5F84\u542B\u672A\u5C55\u5F00\u53D8\u91CF");
        if (!isAbsolute(input) && !isAbsolute(project.cwd ?? "")) throw new Error("\u7F3A\u5C11\u9879\u76EE\u5B9E\u9645\u5DE5\u4F5C\u76EE\u5F55");
        const path = isAbsolute(input) ? resolve(input) : resolve(project.cwd, input);
        fd = openSync(path, "r");
        const before = fstatSync(fd, { bigint: true });
        if (!before.isFile()) throw new Error("\u4EA7\u7269\u5FC5\u987B\u662F\u6587\u4EF6");
        const hash = createHash2("sha256");
        const buffer = Buffer.allocUnsafe(1024 * 1024);
        for (let bytes; (bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0; ) hash.update(buffer.subarray(0, bytes));
        const after = fstatSync(fd, { bigint: true });
        const current = statSync2(path, { bigint: true });
        if ([after, current].some((s) => s.size !== before.size || s.mtimeNs !== before.mtimeNs || s.ctimeNs !== before.ctimeNs || s.ino !== before.ino)) throw new Error("\u8BFB\u53D6\u671F\u95F4\u4EA7\u7269\u53D8\u5316");
        manifest.push({ path, bytes: Number(after.size), sha256: hash.digest("hex") });
      } catch (error) {
        problems.push(`${input}\uFF1A${error.code ?? error.message}`);
      } finally {
        if (fd !== void 0) closeSync(fd);
      }
    }
    if (manifest.length === 0 && problems.length === 0) problems.push("\u5C1A\u672A\u767B\u8BB0\u6587\u4EF6\u4EA7\u7269\u6216\u9A8C\u8BC1\u62A5\u544A");
    task.artifactManifest = manifest;
    task.artifactProblems = problems;
    task.artifactStamp = `sha256:${createHash2("sha256").update(JSON.stringify({
      id: task.id,
      title: task.title,
      owner: task.owner,
      ownerSessionId: task.ownerSessionId,
      childSessionId: task.childSessionId,
      dependsOn: task.dependsOn,
      artifacts: task.artifacts,
      manifest,
      problems
    })).digest("hex")}`;
    if (task.status === "verified" && task.verification?.artifactStamp !== task.artifactStamp) task.status = "rework";
  }
}
function requestContinuation(project, reason, taskId = null) {
  project.continuation = { revision: stampNow(), reason, taskId };
}
function openQuestions(project, taskId = void 0) {
  return (project?.questions ?? []).filter((row) => !row.answeredAt && (taskId === void 0 || row.taskId === taskId));
}
function addQuestion(project, input) {
  const question = String(input?.question ?? "").trim();
  if (!question) throw new Error("question-required");
  const taskId = input?.taskId ? String(input.taskId) : null;
  if (taskId && !(project.tasks ?? []).some((task) => task.id === taskId)) throw new Error("unknown-task");
  const duplicate = openQuestions(project).find((row) => row.taskId === taskId && row.question === question);
  if (duplicate) return duplicate;
  const record = {
    id: `q${(project.questions?.length ?? 0) + 1}`,
    taskId,
    kind: input?.kind === "env" ? "env" : "business",
    question,
    impact: String(input?.impact ?? ""),
    askedAt: stampNow(),
    answeredAt: null,
    answeredBy: null,
    answer: null
  };
  project.questions = [...project.questions ?? [], record];
  return record;
}
function answerQuestion(project, input) {
  const id = String(input?.questionId ?? "").trim();
  const answer3 = String(input?.answer ?? "").trim();
  if (!id) throw new Error("question-id-required");
  if (!answer3) throw new Error("answer-required");
  const row = (project.questions ?? []).find((item) => item.id === id);
  if (!row) throw new Error("unknown-question");
  if (row.answeredAt) throw new Error("already-answered");
  row.answeredAt = stampNow();
  row.answeredBy = String(input?.answeredBy ?? "user");
  row.answer = answer3;
  return row;
}
function recordVerification(project, input) {
  const id = String(input?.taskId ?? "").trim();
  const task = (project.tasks ?? []).find((row) => row.id === id);
  if (!task) throw new Error("unknown-task");
  const verdict = String(input?.verdict ?? "");
  if (verdict !== "pass" && verdict !== "fail") throw new Error(`verdict-invalid:${verdict || "empty"}`);
  const reviewer = String(input?.reviewer ?? "").trim();
  if (!reviewer) throw new Error("reviewer-required");
  if (reviewer === task.owner) throw new Error("reviewer-cannot-be-owner");
  const reviewerSessionId = safeRoot(input?.reviewerSessionId);
  if (input?.source !== "team-tool" || !reviewerSessionId || !input?.callId) throw new Error("reviewer-provenance-required");
  if (!safeRoot(task.ownerSessionId ?? task.childSessionId)) throw new Error("task-owner-session-required");
  if (reviewerSessionId === safeRoot(task.ownerSessionId ?? task.childSessionId)) throw new Error("reviewer-cannot-be-owner");
  const evidence = String(input?.evidence ?? "").trim();
  if (!evidence) throw new Error("evidence-required");
  const artifactStamp = String(input?.artifactStamp ?? "");
  if (!artifactStamp) throw new Error("artifact-stamp-required");
  if (artifactStamp !== task.artifactStamp) throw new Error(`stale-artifact-stamp:${artifactStamp}!=${task.artifactStamp}`);
  if (verdict === "pass" && (task.artifactProblems?.length || !task.artifactManifest?.length)) throw new Error("artifacts-unavailable");
  const record = {
    taskId: id,
    reviewer,
    verdict,
    evidence,
    artifactStamp,
    reviewerSessionId,
    source: "team-tool",
    callId: String(input.callId),
    // by 由调用方从真实 exec 身份填入：参数里伪造不了「是谁记的这条复核」。
    by: input?.by ? String(input.by) : null,
    at: stampNow()
  };
  project.verifications = [...project.verifications ?? [], record];
  task.verification = record;
  task.status = verdict === "pass" ? "verified" : "rework";
  requestContinuation(project, verdict === "pass" ? "\u590D\u6838\u901A\u8FC7\uFF0C\u7EE7\u7EED\u96C6\u6210\u9A8C\u6536" : "\u590D\u6838\u672A\u901A\u8FC7\uFF0C\u7EE7\u7EED\u8FD4\u5DE5", id);
  return record;
}
function setStop(state, input) {
  state.stop = { at: stampNow(), reason: String(input?.reason ?? ""), by: String(input?.by ?? "lead") };
  return state.stop;
}
function clearStop(state) {
  state.stop = null;
}
function stageOfTask(task, project) {
  if (!task) return { stage: STAGE.unknown, waitingOn: "unknown" };
  if (project?.deliveredAt) return { stage: STAGE.delivered, waitingOn: "none" };
  const questions = openQuestions(project).filter((row) => !row.taskId || row.taskId === task.id);
  if (questions.length) return { stage: questions.some((row) => row.kind === "env") ? STAGE.blockedEnv : STAGE.needsUser, waitingOn: "user" };
  if (task.blocker || task.status === "blocked") return { stage: STAGE.blockedEnv, waitingOn: "agent" };
  if (task.verification?.verdict === "pass" && task.artifactStamp === task.verification.artifactStamp) {
    return { stage: STAGE.review, waitingOn: "agent" };
  }
  if (task.verification?.verdict === "fail") return { stage: STAGE.working, waitingOn: "agent" };
  if ((task.dependsOn ?? []).some((id) => project.tasks.find((row) => row.id === id)?.status !== "verified")) return { stage: STAGE.working, waitingOn: "agent" };
  if (task.status === "pending") return { stage: STAGE.queued, waitingOn: "none" };
  if (task.status === "in_progress") return { stage: STAGE.working, waitingOn: "agent" };
  return { stage: STAGE.unknown, waitingOn: "unknown" };
}
function blockedTaskIds(project) {
  const tasks = project?.tasks ?? [];
  const questions = openQuestions(project);
  const blocked = new Set(questions.some((row) => !row.taskId) ? tasks.map((task) => task.id) : questions.map((row) => row.taskId));
  for (const task of tasks) if (task.blocker || task.status === "blocked") blocked.add(task.id);
  for (let changed = true; changed; ) {
    changed = false;
    for (const task of tasks) if (!blocked.has(task.id) && (task.dependsOn ?? []).some((id) => blocked.has(id))) {
      blocked.add(task.id);
      changed = true;
    }
  }
  return blocked;
}
function deliverBlockers(project, state) {
  const out = [];
  const tasks = project?.tasks ?? [];
  const acceptance = project?.acceptance ?? [];
  if (acceptance.length === 0) out.push("\u9A8C\u6536\u6761\u4EF6\u4E3A\u7A7A");
  for (const row of acceptance) {
    if (!String(row?.evidence ?? "").trim()) out.push(`\u9A8C\u6536\u6761\u4EF6\u7F3A\u8BC1\u636E\uFF1A${row?.text ?? "?"}`);
  }
  if (tasks.length === 0) out.push("\u6CA1\u6709\u4EFB\u4F55\u4EFB\u52A1");
  for (const task of tasks) {
    if (task?.status === "blocked" && task?.blocker?.kind === "env") continue;
    if (task.status !== "verified") out.push(`\u4EFB\u52A1 ${task.id} \u672A\u901A\u8FC7\u590D\u6838\uFF08${task.status}\uFF09`);
    const record = task.verification;
    if (!record) out.push(`\u4EFB\u52A1 ${task.id} \u6CA1\u6709\u590D\u6838\u8BB0\u5F55`);
    else if (record.verdict !== "pass") out.push(`\u4EFB\u52A1 ${task.id} \u590D\u6838\u672A\u901A\u8FC7`);
    else if (record.artifactStamp !== task.artifactStamp) out.push(`\u4EFB\u52A1 ${task.id} \u7684\u590D\u6838\u65E9\u4E8E\u5F53\u524D\u4EA7\u7269`);
    else if (record.source !== "team-tool" || !record.reviewerSessionId || !record.callId || !safeRoot(task.ownerSessionId ?? task.childSessionId) || record.reviewer === task.owner || safeRoot(record.reviewerSessionId) === safeRoot(task.ownerSessionId ?? task.childSessionId) || safeRoot(record.reviewerSessionId) === safeRoot(state?.rootSessionId)) out.push(`\u4EFB\u52A1 ${task.id} \u7F3A\u5C11\u72EC\u7ACB\u590D\u6838\u6765\u6E90`);
    if (!task.artifactManifest?.length || task.artifactProblems?.length) out.push(`\u4EFB\u52A1 ${task.id} \u4EA7\u7269\u4E0D\u53EF\u6838\u9A8C`);
    if (task.blocker) out.push(`\u4EFB\u52A1 ${task.id} \u963B\u585E\u5C1A\u672A\u89E3\u9664`);
    if ((task.dependsOn ?? []).some((id) => !tasks.some((row) => row.id === id && row.status === "verified"))) out.push(`\u4EFB\u52A1 ${task.id} \u4F9D\u8D56\u5C1A\u672A\u9A8C\u6536`);
  }
  const open = openQuestions(project);
  if (open.length > 0) out.push(`\u8FD8\u6709 ${open.length} \u4E2A\u672A\u56DE\u7B54\u95EE\u9898`);
  const pending = valuesOf(state?.deliveries ?? {}).filter((row) => (!row.projectId || row.projectId === project?.id) && ["pending", "sending", "failed", "unknown", "canceled"].includes(row?.status));
  if (pending.length > 0) out.push(`\u8FD8\u6709 ${pending.length} \u6761\u6295\u9012\u672A\u5B8C\u6210`);
  return out;
}
function decideContinuation(input) {
  const { state, project, children, leadTurnIdle, taskOfChild } = input;
  if (!project) return { deliver: false, reason: "no-open-project" };
  if (state?.stop) return { deliver: false, reason: "stopped" };
  if (!leadTurnIdle) return { deliver: false, reason: "lead-busy" };
  if (openQuestions(project).some((row) => !row.taskId)) return { deliver: false, reason: "needs-user" };
  const blocked = blockedTaskIds(project);
  const deliveries = state?.deliveries ?? {};
  const unmapped = [];
  const now = input.now ?? Date.now();
  const ready = (key) => {
    const row = deliveries[key];
    return !row || row.status === "failed" && row.retryable === true && (row.attempts ?? 0) < 3 && (row.retryAt ?? 0) <= now;
  };
  for (const child of children ?? []) {
    if (!child?.id || !Number.isSafeInteger(child.lastSeq) || child.lastSeq < 0) continue;
    if (child.tailType !== "turn/end") continue;
    const key = deliveryKeyOf(state?.rootSessionId, child.id, child.lastSeq);
    const taskId = typeof taskOfChild === "function" ? taskOfChild(child) : null;
    if (!taskId) {
      unmapped.push({ key, childId: child.id, lastSeq: child.lastSeq });
      continue;
    }
    const task = project.tasks.find((row) => row.id === taskId);
    if (blocked.has(taskId) || task?.status === "verified") continue;
    const boundAt = Date.parse(String(task?.boundAt ?? task?.at ?? "").split("#")[0]);
    const endedAt = eventTime(child.lastEventAt);
    const lateBind = Number.isFinite(boundAt) && (!Number.isFinite(endedAt) || endedAt < boundAt);
    if (!ready(key)) continue;
    return {
      deliver: true,
      reason: child.endReason === "completed" ? "child-turn-end" : "child-turn-interrupted",
      key,
      projectId: project.id,
      childId: child.id,
      childName: child.name ?? child.id,
      lastSeq: child.lastSeq,
      taskId,
      lateBind,
      tailType: child.tailType,
      endReason: child.endReason ?? "unknown",
      unmapped
    };
  }
  const continuation = project.continuation;
  if (continuation && (!continuation.taskId || !blocked.has(continuation.taskId)) && (project.tasks ?? []).some((task) => !blocked.has(task.id))) {
    const key = `${state.rootSessionId}:${project.id}:continue:${continuation.revision}`;
    if (ready(key)) return { deliver: true, reason: "project-continuation", key, projectId: project.id, taskId: continuation.taskId, unmapped };
  }
  return { deliver: false, reason: blocked.size ? "tasks-blocked" : unmapped.length ? "unmapped-child" : "nothing-new", unmapped };
}
function noteFor(input) {
  const { project, decision } = input;
  const task = (project?.tasks ?? []).find((row) => row.id === decision.taskId);
  return [
    decision.childId ? `[codenow \u81EA\u52A8\u63A5\u7EED] \u5B50\u4F1A\u8BDD ${decision.childName ?? decision.childId} \u672C\u8F6E\u5DF2\u7ED3\u675F\uFF08seq ${decision.lastSeq}\uFF0Creason ${decision.endReason ?? "unknown"}\uFF09\uFF1B\u8FD9\u4E0D\u662F\u5B8C\u6210\u9A8C\u6536\u7684\u8BC1\u660E\u3002` : `[codenow \u81EA\u52A8\u63A5\u7EED] ${project.continuation?.reason ?? "\u6062\u590D\u9879\u76EE\u68C0\u67E5\u70B9"}\u3002`,
    decision.taskId ? `\u5BF9\u5E94\u4EFB\u52A1\uFF1A${decision.taskId}${task?.title ? `\uFF08${task.title}\uFF09` : ""}` : "\u7EE7\u7EED\u9879\u76EE\u5185\u90E8\u9A8C\u6536\u3002",
    `\u5F53\u524D\u76EE\u6807\uFF1A${project?.objective ?? ""}`,
    `\u68C0\u67E5\u70B9\uFF1A${(project.tasks ?? []).map((row) => `${row.id}=${row.status}\uFF08${row.owner || "\u672A\u5206\u6D3E"}\uFF09`).join("\uFF1B")}`,
    `\u4E0B\u4E00\u6B65\uFF1A${project?.nextAction || "\u5148\u6838\u5BF9\u8BE5\u5B50\u4EFB\u52A1\u7684\u78C1\u76D8\u4EA7\u7269\uFF0C\u518D\u51B3\u5B9A\u590D\u6838\u3001\u8FD4\u5DE5\u8FD8\u662F\u96C6\u6210"}`,
    '\u5148\u8BFB codenow({action:"project",project:{op:"status"}}) \u6062\u590D\u4EA7\u7269\u3001\u590D\u6838\u4E0E\u5F85\u89E3\u51B3\u95EE\u9898\uFF1B\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u7684\u526F\u4F5C\u7528\u3002\u5E38\u89C4\u5206\u6D3E\u3001\u8FD4\u5DE5\u3001\u96C6\u6210\u81EA\u884C\u7EE7\u7EED\uFF1B\u771F\u7F3A\u4E1A\u52A1\u4FE1\u606F\u6216\u6388\u6743\u65F6\u96C6\u4E2D\u63D0\u95EE\uFF0C\u4ECD\u53EF\u63A8\u8FDB\u4E0D\u53D7\u5F71\u54CD\u7684\u4EFB\u52A1\u3002'
  ].join("\n");
}
function deliveryNeedsRetry(row, nowMs, opts = {}) {
  const max = opts.maxAttempts ?? 3;
  const staleMs = opts.staleMs ?? 9e4;
  if (!row?.messageId || !row?.key) return false;
  const attempts = Number(row.attempts ?? 0);
  if (attempts >= max) return false;
  if (row.status === "sending") {
    const at = Date.parse(String(row.at ?? "").split("#")[0]);
    return Number.isFinite(at) ? nowMs - at > staleMs : true;
  }
  if (row.status === "failed" || row.status === "unknown") {
    const due = row.retryAt ? Date.parse(row.retryAt) : 0;
    return !Number.isFinite(due) || due <= nowMs;
  }
  return false;
}
function markDelivery(state, row, status, error = void 0) {
  const key = row?.key;
  if (!key) return null;
  const deliveries = { ...state.deliveries ?? {} };
  const prev = deliveries[key] ?? {};
  deliveries[key] = {
    ...prev,
    key,
    rootSessionId: state.rootSessionId ?? null,
    projectId: row.projectId ?? prev.projectId ?? null,
    childSessionId: row.childId ?? row.childSessionId ?? prev.childSessionId ?? null,
    lastEventSeq: row.lastSeq ?? row.lastEventSeq ?? prev.lastEventSeq ?? null,
    taskId: row.taskId ?? prev.taskId ?? null,
    messageId: row.messageId ?? prev.messageId ?? randomUUID(),
    origin: row.origin ?? prev.origin ?? "codenow",
    attempts: (prev.attempts ?? 0) + (status === "sending" ? 1 : 0),
    retryable: row.retryable ?? false,
    retryAt: status === "sending" ? null : row.retryAt ?? prev.retryAt ?? null,
    status,
    at: stampNow(),
    text: row.text ?? prev.text ?? null,
    error: error ? String(error) : null
  };
  state.deliveries = deliveries;
  return deliveries[key];
}
function eventTime(value) {
  return typeof value === "number" ? value : Date.parse(value);
}
function deliveryReceipts(events) {
  const queues = { "next-turn": [], "next-step": [] };
  const messages = /* @__PURE__ */ new Map();
  for (const event of events) {
    if (event.type === "agent/inbox/spliced") {
      const splice = event.data;
      const queue = queues[splice?.target];
      const count = splice?.removedCount ?? 0;
      if (!queue || !Number.isSafeInteger(splice.start) || splice.start < 0 || splice.start > queue.length || !Number.isSafeInteger(count) || count < 0 || splice.start + count > queue.length || !Array.isArray(splice.inserted)) throw new Error("invalid-inbox-history");
      for (const row of queue.splice(splice.start, count, ...splice.inserted)) {
        const old = messages.get(row.id);
        messages.set(row.id, { ...old, status: splice.outcome === "canceled" ? "canceled" : "claimed" });
      }
      for (const row of splice.inserted) {
        if (typeof row.id !== "string") throw new Error("invalid-inbox-message-id");
        messages.set(row.id, { id: row.id, source: row.source, time: eventTime(event.time), status: "sent" });
      }
    } else if (event.type === "user/message" && typeof event.data?.id === "string") {
      const row = event.data;
      messages.set(row.id, { id: row.id, source: row.source, time: eventTime(event.time), status: "consumed" });
    }
  }
  return messages;
}
function receiptForChild(receipts, child) {
  const ended = eventTime(child.lastEventAt);
  if (!Number.isFinite(ended)) return null;
  return [...receipts.values()].find((row) => row.source?.kind === "subagent-settled" && safeRoot(row.source.senderSessionId) === safeRoot(child.id) && row.time >= ended) ?? null;
}
function reconcileDeliveries(state, receipts, now = Date.now()) {
  for (const row of valuesOf(state.deliveries ?? {})) {
    if (row.status === "consumed" || row.status === "canceled") continue;
    const receipt = row.messageId ? receipts?.get(row.messageId) : null;
    if (receipt) {
      row.status = receipt.status === "claimed" ? "unknown" : receipt.status;
      row.retryable = false;
      row.error = receipt.status === "claimed" ? "\u5BBF\u4E3B\u5DF2\u9886\u53D6\uFF0C\u5C1A\u65E0 user/message\uFF1B\u4E0D\u81EA\u52A8\u91CD\u653E" : null;
    } else if (["pending", "sending", "unknown", "failed"].includes(row.status)) {
      row.retryable = receipts !== null && !!row.messageId;
      row.status = row.retryable ? "failed" : "unknown";
      row.retryAt ??= now + 8e3 * Math.min(8, 2 ** (row.attempts ?? 0));
      row.error = row.retryable ? "\u5B8C\u6574\u65E5\u5FD7\u4E2D\u65E0\u5165\u7BB1\u8BC1\u636E\uFF0C\u53EF\u6709\u9650\u91CD\u8BD5" : "\u7F3A\u5C11\u53EF\u9760\u5165\u7BB1\u8BC1\u636E\uFF0C\u7B49\u5F85\u5BF9\u8D26";
    }
  }
}
function projectView(state, extra) {
  const project = currentProject(state) ?? state?.projects?.at(-1) ?? null;
  const deliveries = valuesOf(state?.deliveries ?? {}).filter((row) => !row.projectId || row.projectId === project?.id);
  const tasks = project?.tasks ?? [];
  const stages = tasks.map((task) => ({ id: task.id, ...stageOfTask(task, project) }));
  return {
    version: AUTONOMY_VERSION,
    rootSessionId: state?.rootSessionId ?? null,
    present: extra?.present ?? false,
    problem: extra?.problem ?? null,
    stopped: state?.stop ?? null,
    reconciliationProblem: state?.reconciliationProblem ?? null,
    project: project ? {
      id: project.id,
      objective: project.objective,
      scope: project.scope,
      nextAction: project.nextAction,
      createdAt: project.createdAt,
      cwd: project.cwd ?? null,
      cwdSource: project.cwdSource ?? null,
      deliveredAt: project.deliveredAt,
      acceptance: project.acceptance ?? [],
      tasks,
      stages,
      questions: project.questions ?? [],
      openQuestions: openQuestions(project),
      verifications: project.verifications ?? [],
      deliverBlockers: project.deliveredAt ? [] : deliverBlockers(project, state)
    } : null,
    deliveries: {
      total: deliveries.length,
      byStatus: deliveries.reduce((acc, row) => ({ ...acc, [row.status ?? "unknown"]: (acc[row.status ?? "unknown"] ?? 0) + 1 }), {}),
      unresolved: deliveries.filter((row) => ["failed", "unknown", "canceled"].includes(row.status))
    },
    unmapped: state?.unmapped ?? []
  };
}

// src/host/setup.ts
import { copyFileSync as copyFileSync3, existsSync as existsSync3 } from "node:fs";
import { join as join5 } from "node:path";
var BUNDLED_SKILLS = join5(HERE, "assets", "skills");
var BUNDLED_ADDON = join5(HERE, "assets", "blender-addon", "blender_mcp_addon");
var BRIDGE_FILE = join5(HERE, "bin", "blender-mcp-server.mjs");
var SKILLS_ROOT = join5(DSH_HOME, "skills");
var SKILL_MANIFEST = join5(SKILLS_ROOT, ".codenow-skills.json");
var MCP_CONFIG = join5(DSH_HOME, "mcp-manager.json");
var MCP_SERVER_NAME = "codenow-blender";
function bundledSkills() {
  return listDirs(BUNDLED_SKILLS).map((name2) => ({ name: name2, src: join5(BUNDLED_SKILLS, name2), hash: hashFile(join5(BUNDLED_SKILLS, name2, "SKILL.md")) })).filter((skill) => skill.hash !== "");
}
function installBundledSkills() {
  const skills = bundledSkills();
  if (skills.length === 0) return { installed: [], skipped: [], reason: "\u63D2\u4EF6\u5305\u91CC\u6CA1\u6709\u5185\u7F6E\u6280\u80FD" };
  const manifest = readJsonFile(SKILL_MANIFEST) ?? { version: 1, skills: {} };
  const installed = [];
  const skipped = [];
  for (const skill of skills) {
    const dest = join5(SKILLS_ROOT, skill.name);
    const upToDate = manifest.skills?.[skill.name]?.hash === skill.hash && existsSync3(join5(dest, "SKILL.md"));
    if (upToDate) {
      skipped.push(skill.name);
      continue;
    }
    copyTree(skill.src, dest);
    manifest.skills = { ...manifest.skills ?? {}, [skill.name]: { hash: skill.hash, at: (/* @__PURE__ */ new Date()).toISOString() } };
    installed.push(skill.name);
  }
  if (installed.length > 0) writeJsonFile(SKILL_MANIFEST, manifest);
  return { installed, skipped };
}
function blenderAddonDirs() {
  const base = process.env.APPDATA ? join5(process.env.APPDATA, "Blender Foundation", "Blender") : "";
  if (base === "") return [];
  return listDirs(base).map((version) => ({ version, dir: join5(base, version, "scripts", "addons", "blender_mcp_addon") })).filter((row) => existsSync3(join5(row.dir, "__init__.py")));
}
function blenderVersions() {
  const base = process.env.APPDATA ? join5(process.env.APPDATA, "Blender Foundation", "Blender") : "";
  return base === "" ? [] : listDirs(base);
}
function mcpEntry() {
  const config = readJsonFile(MCP_CONFIG);
  const servers = config?.servers;
  if (!Array.isArray(servers)) return null;
  return servers.find((row) => row?.serverName === MCP_SERVER_NAME) ?? null;
}
function setupStatus() {
  const host = hostCapabilities();
  const entry = mcpEntry();
  return {
    skills: {
      root: SKILLS_ROOT,
      items: bundledSkills().map((skill) => ({
        name: skill.name,
        installed: existsSync3(join5(SKILLS_ROOT, skill.name, "SKILL.md"))
      }))
    },
    mcp: {
      name: MCP_SERVER_NAME,
      bridge: existsSync3(BRIDGE_FILE),
      registered: Boolean(entry),
      enabled: entry?.enabled === true
    },
    blender: {
      versions: blenderVersions(),
      addons: blenderAddonDirs().map((row) => row.version),
      bundled: existsSync3(join5(BUNDLED_ADDON, "__init__.py"))
    },
    host
  };
}
function installMcpEntry() {
  if (!existsSync3(BRIDGE_FILE)) return fail("bridge-missing", "\u63D2\u4EF6\u5305\u91CC\u7684 MCP \u6865\u6587\u4EF6\u4E0D\u5B58\u5728\uFF0C\u65E0\u6CD5\u6CE8\u518C");
  const config = readJsonFile(MCP_CONFIG);
  if (!config || !Array.isArray(config.servers)) {
    return fail("mcp-config-unknown", `mcp-manager.json \u4E0D\u5B58\u5728\u6216 servers \u4E0D\u662F\u6570\u7EC4\uFF1A${MCP_CONFIG}`);
  }
  const command = /node(\.exe)?$/i.test(process.execPath) ? process.execPath : "node";
  const entry = { serverName: MCP_SERVER_NAME, transport: "stdio", command, args: [BRIDGE_FILE], env: {}, cwd: HERE, enabled: true };
  const index = config.servers.findIndex((row) => row?.serverName === MCP_SERVER_NAME);
  if (index >= 0) config.servers[index] = { ...config.servers[index], ...entry };
  else config.servers.push(entry);
  const backup = `${MCP_CONFIG}.bak-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}`;
  try {
    if (existsSync3(MCP_CONFIG)) copyFileSync3(MCP_CONFIG, backup);
    writeJsonFile(MCP_CONFIG, config);
  } catch (error) {
    return fail("mcp-write-failed", `\u5199 mcp-manager.json \u5931\u8D25\uFF1A${errorMessage(error)}`);
  }
  trace(`setup installed mcp entry ${MCP_SERVER_NAME}\uFF08\u5907\u4EFD ${backup}\uFF09`);
  return { ok: true, value: { registered: true, backup, config: MCP_CONFIG } };
}
function installBlenderAddon() {
  if (!existsSync3(join5(BUNDLED_ADDON, "__init__.py"))) return fail("addon-missing", "\u63D2\u4EF6\u5305\u91CC\u6CA1\u6709 Blender addon \u6587\u4EF6");
  const versions = blenderVersions();
  if (versions.length === 0) {
    return fail("blender-missing", "\u6CA1\u6709\u627E\u5230 Blender \u7528\u6237\u76EE\u5F55\uFF08\u5148\u542F\u52A8\u4E00\u6B21 Blender \u518D\u88C5\uFF09");
  }
  const installed = [];
  const failed = [];
  for (const version of versions) {
    const dest = join5(process.env.APPDATA, "Blender Foundation", "Blender", version, "scripts", "addons", "blender_mcp_addon");
    try {
      copyTree(BUNDLED_ADDON, dest);
      installed.push(version);
    } catch (error) {
      failed.push(`${version}: ${errorMessage(error)}`);
    }
  }
  if (installed.length === 0) return fail("addon-install-failed", `addon \u6CA1\u88C5\u6210\u529F\uFF1A${failed.join("\uFF1B")}`);
  trace(`setup installed blender addon \u2192 ${installed.join(", ")}`);
  return { ok: true, value: { installed, failed } };
}

// src/host/project.ts
var AUTONOMY_TICK_MS = 8 * 1e3;
function rootOf(sessionId) {
  return safeRoot(sessionId);
}
function resolveRootSession(sessionId) {
  if (!rootOf(sessionId)) return null;
  const seen = /* @__PURE__ */ new Set();
  let row = findSession(sessionId);
  while (row && seen.size < 32) {
    const id = rootOf(row.id);
    if (!id || seen.has(id)) return null;
    seen.add(id);
    if (row.origin !== "subagent") return id;
    const parent = teamParent(row);
    if (!parent) return null;
    row = findSession(parent);
  }
  return null;
}
function readProjectState(rootSessionId) {
  const root = rootOf(rootSessionId);
  if (!root) return { state: emptyState(null), present: false, problem: "no-root-session" };
  return readState(DSH_HOME, root);
}
function saveProjectState(rootSessionId, state) {
  const root = rootOf(rootSessionId);
  if (!root) throw new Error("no-root-session");
  return writeState(DSH_HOME, root, state);
}
function callerOf(exec) {
  const sessionId = rootOf(exec?.agent?.session?.id);
  if (!sessionId) return { ok: false, reason: "no-session-id" };
  const agent = exec?.agent ?? null;
  const membership = memberOfAgent(agent);
  const rootSessionId = rootOf(membership?.rootSessionId);
  if (!membership || !rootSessionId) return { ok: false, reason: "no-team-membership" };
  let cwd = null;
  let cwdSource = "unknown";
  try {
    const session = membership.rootSession ?? (sessionId === rootSessionId ? agent.session : TEAM_CTX?.agents?.get?.(rootSessionId)?.session);
    const fromService = session && agent.ctx?.get?.("workingDirectory")?.get?.(session);
    if (fromService) {
      cwd = String(fromService);
      cwdSource = "working-directory-service";
    }
  } catch {
  }
  if (!cwd) {
    const row = findSession(rootSessionId);
    if (row?.cwd) {
      cwd = row.cwd;
      cwdSource = "session-header";
    }
  }
  return {
    ok: true,
    sessionId,
    rootSessionId,
    role: membership.role,
    name: membership.name,
    agent,
    cwd,
    cwdSource,
    callId: exec?.callId ?? null
  };
}
var PROJECT_QUEUES = /* @__PURE__ */ new Map();
function withProjectLock(root, fn) {
  const prev = PROJECT_QUEUES.get(root) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.then(() => {
  }, () => {
  }).then(() => {
    if (PROJECT_QUEUES.get(root) === settled) PROJECT_QUEUES.delete(root);
  });
  PROJECT_QUEUES.set(root, settled);
  return next;
}
function projectStatusText(root) {
  const info = readProjectState(root);
  const project = currentProject(info.state);
  if (project) refreshArtifacts(project);
  const view = projectView(info.state, { problem: info.problem, present: info.present });
  return JSON.stringify({ rootSessionId: root, migrated: info.migrated ?? false, ...view }, null, 2);
}
function applyAcceptanceEvidence(project, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const merged = (project.acceptance ?? []).map((row) => {
    const hit = list.find((item) => String(item?.text ?? "").trim() === row.text);
    return hit ? { ...row, evidence: String(hit.evidence ?? "").trim() } : row;
  });
  return merged;
}
async function projectOp(input, caller) {
  const op = String(input?.op ?? "").trim();
  const root = caller?.rootSessionId ?? null;
  if (!caller?.ok) return { ok: false, message: `\u62FF\u4E0D\u5230\u5F53\u524D\u4F1A\u8BDD\u8EAB\u4EFD\uFF0C\u62D2\u7EDD\u8BBF\u95EE\u9879\u76EE\u72B6\u6001\uFF08${caller?.reason ?? "unknown"}\uFF09` };
  if (op === "status" || op === "") return { ok: true, message: projectStatusText(root) };
  if (op === "verify" ? caller.role !== "teammate" : caller.role !== "lead") {
    return { ok: false, message: `${op === "verify" ? "\u53EA\u6709\u5B9E\u9645\u72EC\u7ACB teammate \u80FD\u63D0\u4EA4\u590D\u6838\uFF0CLead \u4E0D\u80FD\u4EE3\u5F55" : "\u53EA\u6709\u5F53\u524D\u9879\u76EE\u7684 Lead \u80FD\u6267\u884C\u6B64\u64CD\u4F5C"}\uFF08${op}\uFF1B\u5F53\u524D\u8EAB\u4EFD\uFF1A${caller.name ?? "\u672A\u77E5"}\uFF09` };
  }
  return withProjectLock(root, async () => {
    if (op === "migrate") {
      const result = migrateLegacy(DSH_HOME, root);
      return { ok: !result.problem, message: result.problem ?? (result.migrated ? "\u5DF2\u8FC1\u79FB\uFF0C\u539F\u6587\u4EF6\u53CA\u5907\u4EFD\u4FDD\u7559\u3002" : "\u65E0\u9700\u8FC1\u79FB\u3002") };
    }
    const info = readProjectState(root);
    if (info.problem) return { ok: false, message: `\u9879\u76EE\u72B6\u6001\u6587\u4EF6\u4E0D\u53EF\u7528\uFF08${info.problem}\uFF09\uFF0C\u5DF2\u62D2\u7EDD\u5199\u5165\uFF1B\u8BF7\u5148\u5907\u4EFD\u5E76\u4EBA\u5DE5\u5904\u7406` };
    const state = info.state;
    const guarded = (label, fn) => {
      try {
        return fn();
      } catch (error) {
        return { ok: false, message: `${label} \u88AB\u62D2\u7EDD\uFF1A${errorMessage(error)}` };
      }
    };
    if (op === "open") {
      return guarded("open", () => {
        const project2 = openProject(state, { ...input, cwd: caller.cwd, cwdSource: caller.cwdSource });
        saveProjectState(root, state);
        return { ok: true, message: `\u5DF2\u5EFA\u7ACB\u9879\u76EE ${project2.id}\uFF08\u9A8C\u6536 ${project2.acceptance.length} \u6761\uFF09` };
      });
    }
    if (op === "resume") {
      clearStop(state);
      const project2 = currentProject(state);
      if (project2) requestContinuation(project2, "\u5DF2\u6062\u590D\uFF0C\u7EE7\u7EED\u68C0\u67E5\u70B9");
      saveProjectState(root, state);
      return { ok: true, message: "\u5DF2\u6062\u590D\u81EA\u52A8\u63A5\u7EED\u3002" };
    }
    const project = currentProject(state);
    if (project && !project.cwd && caller.cwd) {
      project.cwd = String(caller.cwd);
      project.cwdFilledAt = (/* @__PURE__ */ new Date()).toISOString();
      project.cwdSource = caller.cwdSource ?? "unknown";
    }
    if (!project) return { ok: false, message: "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u9879\u76EE\uFF0C\u5148\u7528 op=open \u5EFA\u7ACB" };
    if (op === "stop") {
      setStop(state, { reason: input?.reason, by: caller.name ?? "lead" });
      saveProjectState(root, state);
      return { ok: true, message: "\u5DF2\u505C\u6B62\u81EA\u52A8\u63A5\u7EED\u3002\u6062\u590D\u5FC5\u987B\u7531\u7528\u6237\u660E\u786E\u8981\u6C42\uFF0C\u7136\u540E\u518D\u8C03\u7528 op=resume\u3002" };
    }
    if (op === "task") {
      return guarded("task", () => {
        const fields = { ...input?.task ?? input };
        if (fields.childSessionId !== null && fields.childSessionId !== void 0 && !rootOf(fields.childSessionId)) throw new Error("child-not-in-team");
        const before = project.tasks.find((row) => row.id === fields.id);
        const clearing = fields.childSessionId === null;
        const requested = fields.childSessionId ?? before?.childSessionId;
        let entry;
        if (!clearing && (requested || fields.owner && fields.owner !== "lead")) {
          const projections = caller.agent?.ctx?.get?.("sessionProjections");
          const snapshot = projections?.getProjections?.(caller.agent.session, ["subagentCatalog"]);
          if (snapshot && "error" in snapshot) throw new Error("subagent-catalog-unavailable");
          const requestedId = rootOf(requested);
          entry = snapshot?.values?.subagentCatalog?.find((row) => requestedId ? rootOf(row.id) === requestedId : row.name === fields.owner);
        }
        const childId = clearing ? null : requested ?? entry?.id;
        if (childId) {
          const member = memberRecordOf(root, childId, entry?.name ?? entry?.label);
          if (!member) throw new Error("child-not-in-team");
          if (fields.owner && fields.owner !== member.name) throw new Error("owner-must-match-team-name");
          fields.owner = member.name;
          fields.childSessionId = rootOf(member.id);
        }
        fields.ownerSessionId = fields.childSessionId ?? ((fields.owner ?? before?.owner) === "lead" ? root : null);
        const task = upsertTask(project, fields);
        refreshArtifacts(project);
        if (!before || ["status", "owner", "childSessionId", "artifactStamp"].some((key) => before[key] !== task[key])) requestContinuation(project, "\u4EFB\u52A1\u68C0\u67E5\u70B9\u5DF2\u66F4\u65B0", task.id);
        saveProjectState(root, state);
        return { ok: true, message: `\u4EFB\u52A1 ${task.id}\uFF1A${task.status}\uFF08artifactStamp ${task.artifactStamp}\uFF09` };
      });
    }
    if (op === "verify") {
      const reviewer = caller.name;
      if (input?.reviewer && input.reviewer !== reviewer) {
        return { ok: false, message: "reviewer \u4E0E\u5B9E\u9645\u8C03\u7528\u6210\u5458\u4E0D\u4E00\u81F4\uFF0C\u62D2\u7EDD\u4EE3\u5F55\u3002" };
      }
      try {
        refreshArtifacts(project);
        const record = recordVerification(project, {
          taskId: input?.taskId ?? input?.task?.id,
          verdict: input?.verdict,
          reviewer,
          evidence: input?.evidence,
          artifactStamp: input?.artifactStamp,
          by: caller.name,
          reviewerSessionId: caller.sessionId,
          callId: caller.callId,
          source: "team-tool"
        });
        saveProjectState(root, state);
        return { ok: true, message: `\u5DF2\u8BB0\u5F55\u590D\u6838\uFF1A${record.taskId} ${record.verdict}\uFF08\u590D\u6838\u8005 ${record.reviewer}\uFF0C\u8BB0\u5F55\u8005 ${record.by}\uFF09` };
      } catch (error) {
        return { ok: false, message: `\u590D\u6838\u88AB\u62D2\u7EDD\uFF1A${errorMessage(error)}` };
      }
    }
    if (op === "ask") {
      return guarded("ask", () => {
        const question = addQuestion(project, input);
        saveProjectState(root, state);
        return { ok: true, message: `\u5DF2\u63D0\u95EE ${question.id}\uFF1A${question.question}\uFF08\u56DE\u7B54\u65F6\u7528 op=answer questionId=${question.id}\uFF09` };
      });
    }
    if (op === "answer") {
      try {
        const row = answerQuestion(project, { questionId: input?.questionId, answer: input?.answer, answeredBy: caller.name ?? "user" });
        requestContinuation(project, "\u5FC5\u8981\u95EE\u9898\u5DF2\u56DE\u7B54\uFF0C\u7EE7\u7EED\u53D7\u5F71\u54CD\u4EFB\u52A1", row.taskId);
        saveProjectState(root, state);
        return { ok: true, message: `\u5DF2\u8BB0\u5F55 ${row.id} \u7684\u56DE\u7B54\uFF08\u56DE\u7B54\u8005 ${row.answeredBy}\uFF09\uFF0C\u81EA\u52A8\u63A5\u7EED\u6062\u590D` };
      } catch (error) {
        return { ok: false, message: `\u56DE\u7B54\u88AB\u62D2\u7EDD\uFF1A${errorMessage(error)}` };
      }
    }
    if (op === "next") {
      const nextAction = String(input?.nextAction ?? "").trim();
      if (nextAction !== project.nextAction) requestContinuation(project, "\u4E0B\u4E00\u6B65\u5DF2\u4FDD\u5B58");
      project.nextAction = nextAction;
      saveProjectState(root, state);
      return { ok: true, message: `\u4E0B\u4E00\u6B65\u5DF2\u66F4\u65B0\uFF1A${project.nextAction || "\uFF08\u7A7A\uFF09"}` };
    }
    if (op === "deliver") {
      project.acceptance = applyAcceptanceEvidence(project, input?.acceptanceEvidence);
      refreshArtifacts(project);
      reconcileDeliveries(state, readLeadReceipts(root));
      const blockers = deliverBlockers(project, state);
      if (blockers.length > 0) {
        saveProjectState(root, state);
        return { ok: false, message: `\u4EA4\u4ED8\u88AB\u62D2\u7EDD\uFF08\u9879\u76EE\u4FDD\u6301\u6253\u5F00\uFF09\uFF1A${blockers.join("\uFF1B")}` };
      }
      project.deliveredAt = (/* @__PURE__ */ new Date()).toISOString();
      project.status = "delivered";
      saveProjectState(root, state);
      return { ok: true, message: `\u9879\u76EE ${project.id} \u5DF2\u4EA4\u4ED8\u3002` };
    }
    return { ok: false, message: `\u672A\u77E5 op\uFF1A${op}\uFF08\u53EF\u7528\uFF1Astatus/open/task/verify/ask/answer/next/deliver/stop/resume/migrate\uFF09` };
  });
}
function liveLeadAgents() {
  if (!TEAM_CTX) return [];
  let list = [];
  try {
    list = TEAM_CTX.agents?.list?.() ?? [];
  } catch {
    return [];
  }
  return list.filter((agent) => {
    try {
      return memberOfAgent(agent)?.role === "lead" && typeof agent?.followup === "function";
    } catch {
      return false;
    }
  });
}
function childRowsOf(parentId) {
  const parent = rootOf(parentId);
  if (!parent) return [];
  return listSessions().filter((row) => teamParent(row) === parent).map((row) => {
    const tail = readSessionTail(row.file);
    return {
      id: row.id,
      name: readProjection(row.id).title || row.id,
      lastSeq: tail?.event?.seq ?? null,
      lastEventAt: tail?.event?.time ?? null,
      tailType: tail?.event?.type ?? null,
      endReason: tail?.event?.data?.reason?.kind ?? null
    };
  }).filter((row) => Boolean(row.id));
}
var RECEIPT_CACHE = /* @__PURE__ */ new Map();
var RECEIPT_EVENT_TYPES = /* @__PURE__ */ new Set(["agent/inbox/spliced", "user/message"]);
function readLeadReceipts(root) {
  try {
    const row = findSession(root);
    if (!row) return null;
    const before = stampOf(row.file).stamp;
    if (RECEIPT_CACHE.get(root)?.stamp === before) return RECEIPT_CACHE.get(root).receipts;
    const events = readSessionEventsStrict(row.file, RECEIPT_EVENT_TYPES);
    const receipts = deliveryReceipts(events);
    if (stampOf(row.file).stamp !== before) return null;
    RECEIPT_CACHE.set(root, { stamp: before, receipts });
    while (RECEIPT_CACHE.size > 4) RECEIPT_CACHE.delete(RECEIPT_CACHE.keys().next().value);
    return receipts;
  } catch {
    return null;
  }
}
async function autonomyTickFor(root, lead, control) {
  return withProjectLock(root, async () => {
    if (control.disposed || lead.status !== "idle") return;
    const info = readProjectState(root);
    if (info.problem) return;
    const state = info.state;
    const project = currentProject(state);
    if (!project || state.stop) return;
    const before = JSON.stringify(state);
    const receipts = readLeadReceipts(root);
    reconcileDeliveries(state, receipts);
    state.reconciliationProblem = receipts === null ? "lead-log-unavailable" : null;
    if (receipts === null) {
      if (JSON.stringify(state) !== before) saveProjectState(root, state);
      return;
    }
    const nowMs = Date.now();
    const due = valuesOf(state.deliveries ?? {}).filter((row) => (row.projectId ?? project.id) === project.id && deliveryNeedsRetry(row, nowMs)).sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")))[0];
    if (due) {
      const attempt = Number(due.attempts ?? 0) + 1;
      markDelivery(state, { ...due, text: due.text }, "sending", null);
      saveProjectState(root, state);
      try {
        await lead.followup({
          id: due.messageId,
          role: "user",
          content: [{ type: "text", text: due.text ?? noteFor({ project, decision: due }) }],
          source: { kind: "agent-message", form: "relay", senderSessionId: due.childSessionId ?? lead.id }
        });
        markDelivery(state, { ...due }, "sent", null);
        saveProjectState(root, state);
        trace(`autonomy retry ok message=${due.messageId} attempt=${attempt}`);
      } catch (error) {
        markDelivery(state, { ...due, retryAt: new Date(Date.now() + 6e4 * attempt).toISOString() }, "unknown", errorMessage(error));
        saveProjectState(root, state);
        trace(`autonomy retry FAILED message=${due.messageId} attempt=${attempt}: ${errorMessage(error)}`);
      }
      return;
    }
    const children = childRowsOf(lead.id);
    const taskOfChild = (child2) => {
      const tasks = (project.tasks ?? []).filter((task) => task.childSessionId && rootOf(task.childSessionId) === rootOf(child2.id));
      return tasks.length === 1 ? tasks[0].id : null;
    };
    const decision = decideContinuation({
      state,
      project,
      children,
      leadTurnIdle: lead.status === "idle",
      taskOfChild
    });
    state.unmapped = decision.unmapped ?? [];
    if (!decision.deliver) {
      if (JSON.stringify(state) !== before) saveProjectState(root, state);
      return;
    }
    const child = children.find((row) => rootOf(row.id) === rootOf(decision.childId));
    const hostReceipt = child ? receiptForChild(receipts, child) : null;
    if (hostReceipt) {
      markDelivery(state, { ...decision, messageId: hostReceipt.id, origin: "host" }, hostReceipt.status === "claimed" ? "unknown" : hostReceipt.status);
      project.continuation = null;
      saveProjectState(root, state);
      return;
    }
    if (control.disposed || lead.status !== "idle") return;
    const noteText = noteFor({ project, decision });
    const delivery = markDelivery(state, { ...decision, text: noteText }, "sending", null);
    saveProjectState(root, state);
    try {
      await lead.followup({
        id: delivery.messageId,
        role: "user",
        content: [{ type: "text", text: noteText }],
        source: { kind: "agent-message", form: "relay", senderSessionId: decision.childId ?? lead.id }
      });
      markDelivery(state, decision, "sent", null);
      if (decision.childId) project.continuation = null;
      saveProjectState(root, state);
      trace(`autonomy queued message=${delivery.messageId} project=${project.id} task=${decision.taskId ?? "-"} child=${decision.childId ?? "-"} seq=${decision.lastSeq ?? "-"}`);
    } catch (error) {
      markDelivery(state, decision, "unknown", errorMessage(error));
      saveProjectState(root, state);
      trace(`autonomy wake FAILED for ${decision.childId} seq=${decision.lastSeq}: ${errorMessage(error)}`);
    }
  }).catch((error) => {
    trace(`autonomy tick FAILED: ${errorMessage(error)}`);
  });
}
async function autonomyTick(control) {
  for (const lead of liveLeadAgents()) {
    if (control.disposed) break;
    const root = rootOf(lead?.id) ?? rootOf(lead?.session?.id);
    if (!root) continue;
    await autonomyTickFor(root, lead, control);
  }
}
function startAutonomy() {
  const control = { disposed: false };
  let flight = null;
  const timer = setInterval(() => {
    if (!control.disposed && !flight) flight = autonomyTick(control).finally(() => {
      flight = null;
    });
  }, AUTONOMY_TICK_MS);
  if (typeof timer.unref === "function") timer.unref();
  return async () => {
    control.disposed = true;
    clearInterval(timer);
    await flight;
  };
}

// src/host/usage.ts
import { readFileSync as readFileSync4, statSync as statSync3 } from "node:fs";
import { join as join6 } from "node:path";
var EMPTY_USAGE = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 });
var TREND_DAYS = 30;
function dayKeyMs(key) {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!hit) return null;
  const ms = Date.UTC(Number(hit[1]), Number(hit[2]) - 1, Number(hit[3]));
  return Number.isNaN(ms) ? null : ms;
}
function localDayKey(now = Date.now()) {
  const at = new Date(now);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}
function trendWindow(trend, days = TREND_DAYS, now = Date.now()) {
  const byDate = new Map(trend.map((day) => [day.date, day]));
  const anchorMs = dayKeyMs(localDayKey(now));
  if (anchorMs === null) return [];
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(anchorMs - i * 864e5).toISOString().slice(0, 10);
    out.push(byDate.get(date) ?? { date, missing: true, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 });
  }
  return out;
}
function providerModelOf(key) {
  const at = key.indexOf(":");
  return at === -1 ? { provider: key, model: "" } : { provider: key.slice(0, at), model: key.slice(at + 1) };
}
var usageCache = null;
function readUsage() {
  const file = join6(DSH_HOME, "storages", "cost-meter", "ledger.json");
  let stamp = "missing";
  try {
    const info = statSync3(file);
    stamp = `${info.mtimeMs}:${info.size}:${localDayKey()}`;
  } catch {
    stamp = `missing:${localDayKey()}`;
  }
  if (usageCache && usageCache.stamp === stamp) return usageCache.value;
  const perSession = /* @__PURE__ */ new Map();
  const byProviderModel = /* @__PURE__ */ new Map();
  const trend = [];
  const totals = EMPTY_USAGE();
  let totalsCostCny;
  let ledgerFound = false;
  let currency = "USD";
  try {
    const parsed = JSON.parse(readFileSync4(file, "utf8"));
    ledgerFound = true;
    currency = String(parsed?.config?.currency ?? "USD") || "USD";
    for (const [date, day] of entriesOf(parsed?.days ?? {})) {
      trend.push({
        date,
        input: Number(day?.input) || 0,
        output: Number(day?.output) || 0,
        cacheRead: Number(day?.cacheRead) || 0,
        cacheWrite: Number(day?.cacheWrite) || 0,
        calls: Number(day?.calls) || 0,
        cost: Number(day?.cost) || 0
      });
      for (const key of Object.keys(totals)) {
        if (key === "cost") totals.cost += Number(day?.cost) || 0;
        else totals[key] += Number(day?.[key]) || 0;
      }
      if (typeof day?.costCny === "number" && Number.isFinite(day.costCny)) totalsCostCny = (totalsCostCny ?? 0) + day.costCny;
      for (const session of Array.isArray(day?.sessions) ? day.sessions : []) {
        const id = String(session?.id ?? "");
        if (!id) continue;
        const acc = perSession.get(id) ?? { ...EMPTY_USAGE(), lastAt: 0, days: 0, cnyDays: 0 };
        for (const key of Object.keys(EMPTY_USAGE())) acc[key] += Number(session?.[key]) || 0;
        acc.lastAt = Math.max(acc.lastAt, Number(session?.at) || 0);
        acc.days += 1;
        if (typeof session?.costCny === "number" && Number.isFinite(session.costCny)) {
          acc.costCny = (acc.costCny ?? 0) + session.costCny;
          acc.cnyDays += 1;
        }
        perSession.set(id, acc);
      }
      for (const [key, model] of entriesOf(day?.byProviderModel ?? {})) {
        const acc = byProviderModel.get(key) ?? { key, ...providerModelOf(key), ...EMPTY_USAGE() };
        for (const field of Object.keys(EMPTY_USAGE())) acc[field] += Number(model?.[field]) || 0;
        if (typeof model?.costCny === "number" && Number.isFinite(model.costCny)) acc.costCny = (acc.costCny ?? 0) + model.costCny;
        byProviderModel.set(key, acc);
      }
    }
  } catch {
  }
  trend.sort((a, b) => a.date.localeCompare(b.date));
  for (const acc of perSession.values()) {
    const complete = acc.days > 0 && acc.cnyDays === acc.days;
    delete acc.days;
    delete acc.cnyDays;
    if (!complete) delete acc.costCny;
  }
  if (totalsCostCny !== void 0) totals.costCny = totalsCostCny;
  const value = {
    ledgerFound,
    currency,
    perSession,
    trend: trendWindow(trend, TREND_DAYS),
    totals,
    byProviderModel: [...byProviderModel.values()].sort((a, b) => b.cost - a.cost)
  };
  usageCache = { stamp, value };
  return value;
}

// src/host/payloads.ts
function statePayload(rootSessionId = void 0) {
  const sessions = listSessions();
  const usage = readUsage();
  const roles = listRoles().map(({ body, file, ...rest }) => rest);
  return {
    home: DSH_HOME,
    ledgerFound: usage.ledgerFound,
    currency: usage.currency,
    roles,
    totals: usage.totals,
    trend: usage.trend.slice(-TREND_DAYS),
    sessionsTotal: sessions.length,
    byProviderModel: usage.byProviderModel,
    sessions: sessions.slice(0, 40).map(sessionRow(usage)),
    // 新增（兼容：原有字段一个没动）：项目级自主状态，面板据此区分内部处理与需要用户。
    autonomy: (() => {
      const info = readProjectState(resolveRootSession(rootSessionId));
      return projectView(info.state, { problem: info.problem, present: info.present });
    })()
  };
}
var SESSIONS_LIMIT_DEFAULT = 40;
var SESSIONS_LIMIT_MAX = 200;
function sessionsPayload(payload) {
  const usage = readUsage();
  let all = listSessions();
  if (payload?.withUsage === true) all = all.filter((session) => usage.perSession.has(session.id));
  const rawOffset = Number(payload?.offset);
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  const rawLimit = Number(payload?.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, SESSIONS_LIMIT_MAX) : SESSIONS_LIMIT_DEFAULT;
  const needle = String(payload?.q ?? "").trim().toLowerCase();
  const matched = needle === "" ? all : all.filter(
    (session) => [session.id, session.cwd, session.preset].some((value) => String(value ?? "").toLowerCase().includes(needle)) || readProjection(session.id).title.toLowerCase().includes(needle)
  );
  return { total: matched.length, offset, limit, items: matched.slice(offset, offset + limit).map(sessionRow(usage)) };
}
async function answer(args, exec) {
  const action = String(args?.action ?? "roles");
  switch (action) {
    case "roles": {
      const roles = listRoles();
      return roles.map((role) => `- ${role.id}\uFF1A${role.displayName}${role.level && !role.displayName.includes(role.level) ? `\uFF08${role.level}\uFF09` : ""}${role.summary ? ` \u2014\u2014 ${role.summary}` : ""}`).join("\n");
    }
    case "role":
      return roleText(String(args?.id ?? ""));
    case "setup":
      return JSON.stringify(setupStatus(), null, 2);
    case "project": {
      const out = await projectOp(args?.project ?? args, callerOf(exec));
      return out.message ?? JSON.stringify(out);
    }
    default:
      return `\u672A\u77E5 action\uFF1A${action}\uFF08\u53EF\u7528\uFF1Aroles / role\uFF09`;
  }
}
var TOOL_DEFINITION = {
  name: "codenow",
  description: "\u5217\u5C97\u4F4D/\u53D6\u5C97\u4F4D\u5168\u6587\uFF08\u53EA\u8BFB\uFF09\u3001\u67E5 Blender \u80FD\u529B\uFF08\u53EA\u8BFB\uFF09\uFF0C\u6216\u7528 project \u8BFB\u5199\u5F53\u524D\u9879\u76EE\u72B6\u6001\uFF08open/task/verify/ask/answer/next/deliver/stop/resume/status\uFF09\u3002",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["roles", "role", "setup", "project"],
        description: "roles \u5217\u5C97\u4F4D\uFF1Brole \u53D6\u5C97\u4F4D\u89C4\u8303\u5168\u6587\uFF1Bsetup \u67E5 Blender \u80FD\u529B\uFF08\u53EA\u8BFB\uFF09\uFF1Bproject \u8BFB\u5199\u9879\u76EE\u72B6\u6001\u3002"
      },
      id: { type: "string", description: "\u5C97\u4F4D id\uFF08action=role\uFF09\u3002" },
      project: {
        type: "object",
        description: "\u9879\u76EE\u72B6\u6001\u64CD\u4F5C\uFF08action=project\uFF09\u3002\u751F\u547D\u5468\u671F\u7531 Lead \u5199\u5165\uFF1Bverify \u53EA\u80FD\u7531\u5B9E\u9645\u72EC\u7ACB teammate \u63D0\u4EA4\u3002\u6309\u6839\u4F1A\u8BDD\u4E32\u884C\u3002",
        properties: {
          op: {
            type: "string",
            enum: ["status", "open", "task", "verify", "ask", "answer", "next", "deliver", "stop", "resume", "migrate"],
            description: "status \u53EA\u8BFB\uFF1Bopen \u5EFA\u9879\u76EE\uFF1Btask \u5EFA/\u6539\u4EFB\u52A1\uFF1Bverify \u72EC\u7ACB\u6210\u5458\u63D0\u4EA4\u590D\u6838\uFF1Bask/answer \u8BB0\u5F55\u5FC5\u8981\u95EE\u9898\uFF1Bnext \u5199\u68C0\u67E5\u70B9\uFF1Bdeliver \u4EA4\u4ED8\uFF1Bstop/resume \u505C\u6B62\u6062\u590D\uFF1Bmigrate \u663E\u5F0F\u8FC1\u79FB\u6709\u5F52\u5C5E\u8BC1\u636E\u7684\u65E7\u72B6\u6001\u3002"
          },
          objective: { type: "string", description: "open\uFF1A\u9879\u76EE\u76EE\u6807\uFF08\u5FC5\u586B\uFF09\u3002" },
          acceptance: {
            type: "array",
            description: "open\uFF1A\u9A8C\u6536\u6761\u4EF6\uFF08\u5FC5\u586B\uFF0C\u81F3\u5C11\u4E00\u6761\uFF09\u3002\u5143\u7D20\u53EF\u4EE5\u662F\u5B57\u7B26\u4E32\uFF0C\u6216 {text, evidence}\u3002",
            items: { type: ["string", "object"] }
          },
          scope: { type: "string", description: "open\uFF1A\u672C\u6B21\u4E0D\u505A\u4EC0\u4E48\u3002" },
          nextAction: { type: "string", description: "open/next\uFF1A\u4E0B\u4E00\u6B65\u8981\u505A\u4EC0\u4E48\u3002" },
          task: {
            type: "object",
            description: "task\uFF1A\u4EFB\u52A1\u5B57\u6BB5\uFF1BtaskId \u5355\u72EC\u7ED9\u65F6\u4E5F\u80FD\u5B9A\u4F4D\u4EFB\u52A1\u3002",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              owner: { type: "string", description: "\u5B9E\u9645\u6267\u884C\u6210\u5458 name\uFF1BLead \u81EA\u5DF1\u6267\u884C\u65F6\u586B lead\u3002\u5173\u8054\u5B50\u4F1A\u8BDD\u65F6\u5FC5\u987B\u4E0E\u540D\u518C\u4E00\u81F4\u3002" },
              status: { type: "string", enum: ["pending", "in_progress", "verified", "rework", "blocked"] },
              dependsOn: { type: "array", items: { type: "string" } },
              artifacts: { type: "array", items: { type: "string" }, description: "\u5B9E\u9645\u6587\u4EF6\u6216\u9A8C\u8BC1\u62A5\u544A\u8DEF\u5F84\uFF1B\u76F8\u5BF9\u8DEF\u5F84\u7ED1\u5B9A\u5EFA\u9879\u65F6\u7684\u771F\u5B9E\u5DE5\u4F5C\u76EE\u5F55\uFF0C\u4E0D\u5C55\u5F00\u53D8\u91CF\u3002verify/deliver \u91CD\u8BFB\u5185\u5BB9 SHA256\u3002" },
              blocker: {
                type: ["object", "null"],
                description: "\u963B\u585E\u539F\u56E0\uFF1Bkind=env \u8868\u793A\u7F3A\u73AF\u5883/\u51ED\u636E/\u6388\u6743\u3002",
                properties: { kind: { type: "string", enum: ["env", "business"] }, detail: { type: "string" } },
                additionalProperties: false
              },
              childSessionId: { type: ["string", "null"], description: "\u5B50\u4F1A\u8BDD ID\u3002\u5BBF\u4E3B\u53EA\u8FD4\u56DE name \u65F6\u586B owner\uFF0C\u7531\u5F53\u524D\u56E2\u961F\u540D\u518C\u8865\u9F50 ID\u3002\u4F20 null \u89E3\u7ED1\u3002" }
            },
            additionalProperties: false
          },
          taskId: { type: "string", description: "verify/ask\uFF1A\u4EFB\u52A1 id\u3002" },
          verdict: { type: "string", enum: ["pass", "fail"], description: "verify\uFF1A\u590D\u6838\u7ED3\u8BBA\u3002" },
          reviewer: { type: "string", description: "verify\uFF1A\u53EF\u7701\u7565\uFF1B\u4F20\u5165\u65F6\u5FC5\u987B\u7B49\u4E8E\u8C03\u7528\u8005\u5728 Team \u540D\u518C\u4E2D\u7684\u5B9E\u9645 name\uFF0C\u4E0D\u80FD\u4EE3\u5F55\u6216\u81EA\u8BC1\u3002" },
          evidence: { type: "string", description: "verify\uFF1A\u590D\u6838\u8BC1\u636E\uFF08\u547D\u4EE4/\u6587\u4EF6/\u6570\u5B57\uFF09\u3002" },
          artifactStamp: { type: "string", description: "verify\uFF1A\u88AB\u590D\u6838\u4EA7\u7269\u7684\u7248\u672C\u6233\uFF0C\u5FC5\u987B\u4E0E\u4EFB\u52A1\u5F53\u524D\u6233\u4E00\u81F4\u3002" },
          question: { type: "string", description: "ask\uFF1A\u8981\u7528\u6237\u56DE\u7B54\u7684\u95EE\u9898\u3002" },
          kind: { type: "string", enum: ["business", "env"], description: "ask\uFF1A\u4E1A\u52A1\u5B9A\u4E49\u8FD8\u662F\u73AF\u5883/\u51ED\u636E\u3002" },
          impact: { type: "string", description: "ask\uFF1A\u4E0D\u56DE\u7B54\u7684\u540E\u679C\u3002" },
          questionId: { type: "string", description: "answer\uFF1A\u95EE\u9898 id\u3002" },
          answer: { type: "string", description: "answer\uFF1A\u7528\u6237\u539F\u8BDD\u56DE\u7B54\u3002" },
          reason: { type: "string", description: "stop\uFF1A\u53EB\u505C\u539F\u56E0\u3002" },
          acceptanceEvidence: {
            type: "array",
            description: "deliver\uFF1A\u9010\u6761\u9A8C\u6536\u6761\u4EF6\u7684\u8BC1\u636E\uFF0C\u5143\u7D20\u4E3A {text, evidence}\u3002",
            items: { type: "object" }
          }
        },
        required: ["op"],
        additionalProperties: false
      }
    },
    required: ["action"],
    additionalProperties: false
  },
  // project 写操作共享一个状态文件，不能让宿主并发调起两笔；只读 action 不受影响。
  isConcurrencySafe: (args) => String(args?.action ?? "") !== "project",
  output: {
    schema: { type: "object", properties: { text: { type: "string" } } },
    render: (_args, value) => [{ type: "text", text: String(value?.text ?? "") }]
  },
  execute: async (args, exec) => ({ text: await answer(args, exec) })
};

// src/host/rpc.ts
var MAX_BODY_BYTES = 1024 * 1024;
function rpcRequestRejection(connection, req, peer = void 0) {
  const admission = peer === void 0 ? connection?.admit?.(req) : { peer };
  if (!admission) return 503;
  if ("rejection" in admission) return admission.rejection;
  return admission.peer?.principal?.kind === "owner" ? null : 403;
}
function readBody(req) {
  return new Promise((resolve2, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve2(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function jsonResponse(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text)
  });
  res.end(text);
}
var TEAM_CTX = null;
function setTeamCtx(value) {
  TEAM_CTX = value;
}
async function handle(endpoint, payload) {
  try {
    switch (endpoint) {
      case "state":
        return { ok: true, value: statePayload(payload?.sessionId) };
      case "setup":
        return { ok: true, value: setupStatus() };
      case "autonomy": {
        const info = readProjectState(resolveRootSession(payload?.sessionId));
        return { ok: true, value: projectView(info.state, { problem: info.problem, present: info.present }) };
      }
      case "install": {
        const target = payload?.target;
        if (target === "skills") return { ok: true, value: installBundledSkills() };
        if (target === "mcp") return installMcpEntry();
        if (target === "addon") return installBlenderAddon();
        return fail("unknown-target", `install \u7684 target \u53EA\u80FD\u662F skills / mcp / addon\uFF0C\u6536\u5230\uFF1A${String(target)}`);
      }
      case "sessions":
        return { ok: true, value: sessionsPayload(payload) };
      case "live":
        return livePayload(payload?.sessionId);
      case "chat": {
        const session = findSession(payload?.sessionId);
        if (!session) return fail("unknown-session", "\u4F1A\u8BDD\u4E0D\u5B58\u5728");
        const limit = chatLimit(payload?.limit);
        const rawBefore = Number(payload?.before);
        const before = Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : null;
        const { stamp, size } = stampOf(session.file);
        const key = `${session.id}:${stamp}:${before ?? ""}`;
        const hot = cacheGet(recentCache, key);
        if (hot) return chatValue(hot.messages, limit, hot.total);
        const poolOf = (events) => {
          const all = toMessages(events, 0);
          return before === null ? all : all.filter((message) => Number(message.seq) < before);
        };
        if (size > CHAT_TAIL_MIN_BYTES) {
          const tail = decodeSessionTail(session.file, limit, size, { beforeSeq: before });
          if (tail) {
            const matching2 = poolOf(tail.events);
            const total = tail.complete ? matching2.length : null;
            if (tail.complete || matching2.length >= RECENT_MESSAGES) {
              cachePut(recentCache, key, { messages: matching2.slice(-RECENT_MESSAGES), total });
            }
            if (matching2.length >= limit || tail.complete) return chatValue(matching2, limit, total);
          }
        }
        const matching = poolOf(readSessionEvents(session.file, MESSAGE_EVENT_TYPES));
        cachePut(recentCache, key, { messages: matching.slice(-RECENT_MESSAGES), total: matching.length });
        return chatValue(matching, limit, matching.length);
      }
      case "tasks": {
        const session = findSession(payload?.sessionId);
        if (!session) return fail("unknown-session", "\u4F1A\u8BDD\u4E0D\u5B58\u5728");
        const { stamp } = stampOf(session.file);
        const key = `${session.id}:${stamp}`;
        const hot = cacheGet(coordinationCache, key);
        const base = hot ?? toCoordination(readSessionEvents(session.file, COORDINATION_EVENT_TYPES));
        if (!hot) cachePut(coordinationCache, key, base);
        return { ok: true, value: tasksWithStage(base, stageContext()) };
      }
      default:
        return fail("unknown-endpoint", `unknown endpoint: ${String(endpoint)}`);
    }
  } catch (error) {
    return fail("failed", String(error?.message ?? error));
  }
}

// src/host/sweep.ts
import { mkdirSync as mkdirSync3, readdirSync as readdirSync3, renameSync as renameSync2, rmSync, statSync as statSync4 } from "node:fs";
import { dirname as dirname4, join as join7 } from "node:path";
var SWEEP_INTERVAL_MS = 3 * 60 * 1e3;
var SWEEP_GRACE_MS = 10 * 60 * 1e3;
var FIRST_SWEEP_DELAY_MS = 10 * 60 * 1e3;
var STALL_MS = 10 * 60 * 1e3;
var RETRYABLE_SWEEP_CODES = /* @__PURE__ */ new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
var SETTLED_TAIL_TYPES = /* @__PURE__ */ new Set(["turn/end"]);
function tailSettled(file) {
  const { event } = readSessionTail(file);
  if (event === null) return false;
  return SETTLED_TAIL_TYPES.has(String(event?.type ?? ""));
}
function scanChildSessions() {
  const out = [];
  const root = join7(DSH_HOME, "sessions");
  let workspaces = [];
  try {
    workspaces = readdirSync3(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch {
    return out;
  }
  const dirNames = /* @__PURE__ */ new Set();
  const listings = /* @__PURE__ */ new Map();
  let complete = true;
  for (const workspace of workspaces) {
    let entries = [];
    try {
      entries = readdirSync3(join7(root, workspace.name), { withFileTypes: true }).filter((entry) => entry.isDirectory());
    } catch {
      complete = false;
      continue;
    }
    listings.set(workspace.name, entries);
    for (const entry of entries) dirNames.add(entry.name);
  }
  for (const [workspace, entries] of listings) {
    for (const entry of entries) {
      const dir = join7(root, workspace, entry.name);
      const log = sessionLogOf(dir);
      if (!log) continue;
      const file = log.file;
      const head = readSessionHead(file);
      if (!teamParent(head)) continue;
      let stat;
      try {
        stat = statSync4(file);
      } catch {
        continue;
      }
      const id = normalizeSessionId(head.id || entry.name);
      if (!id) continue;
      const parent = normalizeSessionId(head.parentSession);
      const parentAlive = parent !== "" && (dirNames.has(parent) || dirNames.has(`session-${parent}`));
      out.push({
        id,
        dir,
        workspace,
        bytes: stat.size,
        updatedAt: stat.mtimeMs,
        parent,
        // 父目录状态：true=还在（别动）；false=确实不在；null=有工作区读不动、位置未知（也别动）
        parentDirExists: parentAlive ? true : complete ? false : null,
        // 原始 mode（''=读不到）：判定放行只认 one-shot，认不出来一律不放行。
        mode: readSubagentMode(file),
        tailSettled: tailSettled(file)
      });
    }
  }
  return out;
}
function planSweep(liveIds, now = Date.now(), rows = scanChildSessions()) {
  const live = /* @__PURE__ */ new Set();
  for (const id of liveIds ?? []) {
    const norm = normalizeSessionId(id);
    if (norm) live.add(norm);
  }
  const candidates = [];
  const excludedBy = { live: 0, grace: 0, parentAlive: 0, parentUnknown: 0, continuable: 0, modeUnknown: 0, tailUnsettled: 0 };
  for (const row of rows) {
    if (live.has(row.id)) {
      excludedBy.live += 1;
      continue;
    }
    if (now - row.updatedAt < SWEEP_GRACE_MS) {
      excludedBy.grace += 1;
      continue;
    }
    if (row.mode !== "one-shot") {
      if (row.mode === "continuable") excludedBy.continuable += 1;
      else excludedBy.modeUnknown += 1;
      continue;
    }
    if (row.parentDirExists === true) {
      excludedBy.parentAlive += 1;
      continue;
    }
    if (row.parentDirExists !== false) {
      excludedBy.parentUnknown += 1;
      continue;
    }
    if (!row.tailSettled) {
      excludedBy.tailUnsettled += 1;
      continue;
    }
    candidates.push({ ...row, reason: "finished" });
  }
  return { candidates, scanned: rows.length, live: live.size, excludedBy };
}
function applySweep(plan, now = Date.now()) {
  let moved = 0;
  const stamp = dayStamp(now);
  for (const candidate of plan?.candidates ?? []) {
    const target = join7(TRASH_ROOT, stamp, String(candidate.workspace ?? "_"), candidate.id);
    try {
      mkdirSync3(dirname4(target), { recursive: true });
      renameSync2(candidate.dir, target);
      moved += 1;
      trace(`sweep moved ${candidate.id} ${candidate.bytes}B ${candidate.dir} -> ${target}`);
    } catch (error) {
      const code = String(error?.code ?? "");
      if (RETRYABLE_SWEEP_CODES.has(code)) {
        trace(`sweep defer ${candidate.id} ${code}\uFF08\u4E0B\u4E00\u8F6E\u91CD\u8BD5\uFF09`);
      } else {
        trace(`sweep move FAILED ${candidate.id} ${candidate.dir} -> ${target}: ${errorMessage(error)}`);
      }
    }
  }
  if (moved > 0) {
    sessionCache.clear();
    recentCache.clear();
    coordinationCache.clear();
  }
  return { moved, scanned: plan?.scanned ?? 0, live: plan?.live ?? 0 };
}
function dirBytes(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = readdirSync3(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const child = join7(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(child);
    else if (entry.isFile()) {
      try {
        total += statSync4(child).size;
      } catch {
      }
    }
  }
  return total;
}
function purgeTrash(now = Date.now()) {
  let purged = 0;
  let bytes = 0;
  let dates = [];
  try {
    dates = readdirSync3(TRASH_ROOT, { withFileTypes: true });
  } catch {
    return { purged, bytes };
  }
  for (const dateDir of dates) {
    if (!dateDir.isDirectory()) continue;
    const dayStart = dayStartOf(dateDir.name);
    if (dayStart === null || now - (dayStart + 864e5) < SWEEP_RETENTION_MS) continue;
    let workspaces = [];
    try {
      workspaces = readdirSync3(join7(TRASH_ROOT, dateDir.name), { withFileTypes: true });
    } catch (error) {
      trace(`trash purge list FAILED ${dateDir.name}: ${errorMessage(error)}`);
      continue;
    }
    for (const workspace of workspaces) {
      if (!workspace.isDirectory()) continue;
      let items = [];
      try {
        items = readdirSync3(join7(TRASH_ROOT, dateDir.name, workspace.name), { withFileTypes: true });
      } catch (error) {
        trace(`trash purge list FAILED ${dateDir.name}/${workspace.name}: ${errorMessage(error)}`);
        continue;
      }
      for (const item of items) {
        if (!item.isDirectory()) continue;
        const dir = join7(TRASH_ROOT, dateDir.name, workspace.name, item.name);
        const size = dirBytes(dir);
        try {
          rmSync(dir, { recursive: true, force: true });
          purged += 1;
          bytes += size;
          trace(`trash purge ${item.name} ${size}`);
        } catch (error) {
          trace(`trash purge FAILED ${item.name}: ${errorMessage(error)}`);
        }
      }
    }
  }
  if (purged > 0) {
    recentCache.clear();
    coordinationCache.clear();
    trace(`trash purged=${purged} bytes=${bytes}`);
  }
  return { purged, bytes };
}
function sweepFinishedChildren() {
  if (!TEAM_CTX) return { moved: 0, scanned: 0, live: -1 };
  const liveIds = listLiveIds();
  if (!liveIds) {
    trace("sweep SKIPPED: agents.list() \u62FF\u4E0D\u5230\u4F1A\u8BDD id\uFF0C\u672C\u8F6E\u4E00\u4E2A\u76EE\u5F55\u90FD\u4E0D\u52A8");
    return { moved: 0, scanned: 0, live: -1 };
  }
  const result = applySweep(planSweep(liveIds));
  if (result.moved > 0) trace(`sweep moved=${result.moved} scanned=${result.scanned} live=${result.live}`);
  const trashed = purgeTrash();
  return { ...result, purged: trashed.purged };
}
function pickTeamRows(roster, sessionId) {
  if (!sessionId) return [];
  const mine = normalizeSessionId(sessionId);
  if (!mine) return [];
  const self = roster.find((row) => normalizeSessionId(row.id) === mine);
  const anchor = self ? normalizeSessionId(self.root ?? self.id) : mine;
  const keep = /* @__PURE__ */ new Set();
  for (const row of roster) if (row.root && normalizeSessionId(row.root) === anchor) keep.add(row.id);
  for (let changed = true; changed; ) {
    changed = false;
    for (const row of roster) {
      if (keep.has(row.id) && row.parent && !keep.has(row.parent)) {
        keep.add(row.parent);
        changed = true;
      }
    }
  }
  return roster.filter((row) => keep.has(row.id));
}
function livePayload(sessionId) {
  if (!TEAM_CTX) return fail("team-unavailable", "agentTeams \u670D\u52A1\u5C1A\u672A\u5C31\u7EEA");
  const unresolved = [];
  const all = TEAM_CTX.agents.list() ?? [];
  const roster = all.map((agent) => {
    const id = agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? null;
    const title = agent?.title ?? agent?.session?.title ?? (id ? readProjection(id).title : "") ?? null;
    const member = memberOfAgent(agent);
    const memberName = member?.name ?? "";
    const memberRoot = member?.rootSessionId ?? "";
    const memberRole = member?.role ?? "";
    const label = roleLabelOf(memberName) || roleLabelOf(title) || null;
    if (!memberName) unresolved.push({ id, title: title || null });
    return {
      id,
      title: title || null,
      name: memberName || null,
      label,
      model: pickModel(agent),
      parent: memberRole === "teammate" ? agent?.session?.header?.parentSession ?? null : null,
      root: memberRoot || null,
      role: memberRole || null
    };
  }).filter((row) => row.id && row.role);
  const rows = pickTeamRows(roster, sessionId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const withParentModel = rows.map((row) => ({
    ...row,
    parentModel: row.parent ? byId.get(row.parent)?.model ?? "" : ""
  }));
  return { ok: true, value: { agents: withParentModel, unresolved } };
}

// src/host/coordination.ts
function textOf(content) {
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block && block.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n").trim();
}
function messageOf2(event) {
  if (event?.type === "user/message") {
    if (event.data?.source?.kind !== "user") return null;
    const text = textOf(event.data?.content ?? event.data?.message?.content);
    return text === "" ? null : { seq: event.seq, time: event.time, role: "user", text };
  }
  if (event?.type === "assistant/message") {
    const text = textOf(event.data?.message?.content);
    if (text === "") return null;
    return {
      seq: event.seq,
      time: event.time,
      role: "assistant",
      text,
      model: String(event.data?.message?.source?.model ?? ""),
      provider: String(event.data?.message?.source?.provider ?? "")
    };
  }
  return null;
}
function toMessages(events, limit) {
  const messages = [];
  for (const event of events) {
    const message = messageOf2(event);
    if (message) messages.push(message);
  }
  return limit > 0 ? messages.slice(-limit) : messages;
}
var COORDINATION_TOOLS = /^(team_task_create|team_task_get|team_task_update|team_task_list|spawn_teammate|subagent|subagent_fork|send_message|wait_agent|interrupt_agent|list_agents)$/;
var MESSAGE_EVENT_TYPES = /* @__PURE__ */ new Set(["user/message", "assistant/message"]);
var COORDINATION_EVENT_TYPES = /* @__PURE__ */ new Set(["todo/write", "team/task", "team/member", "tool/call"]);
function taskStageOf(task, ctx) {
  const status = String(task?.status ?? "");
  const blocked = Array.isArray(task?.blockedBy) && task.blockedBy.length > 0;
  const liveCount = ctx?.liveCount ?? null;
  const stallMs = Number(ctx?.stallMs ?? 0);
  const now = Number(ctx?.now ?? Date.now());
  const at = Number(task?.at ?? 0);
  if (status === "completed") return { stage: "review", waitingOn: "person" };
  if (blocked) return { stage: "blocked", waitingOn: "agent" };
  if (status === "pending") return { stage: "queued", waitingOn: "none" };
  if (status === "in_progress") {
    const stalled = liveCount === 0 && stallMs > 0 && at > 0 && now - at > stallMs;
    if (stalled) return { stage: "stalled", waitingOn: "unknown" };
    return { stage: "working", waitingOn: "agent" };
  }
  return { stage: "unknown", waitingOn: "unknown" };
}
function tasksWithStage(value, ctx) {
  const tasks = Array.isArray(value?.tasks) ? value.tasks : [];
  return { ...value, tasks: tasks.map((task) => ({ ...task, ...taskStageOf(task, ctx) })) };
}
function stageContext() {
  const liveIds = listLiveIds();
  return { liveCount: liveIds ? liveIds.size : null, now: Date.now(), stallMs: STALL_MS };
}
function toCoordination(events) {
  const taskBoard = /* @__PURE__ */ new Map();
  const inferred = [];
  const actions = [];
  const teammates = /* @__PURE__ */ new Map();
  let todos = [];
  for (const event of events) {
    if (event?.type === "todo/write") {
      if (Array.isArray(event.data?.todos)) {
        todos = event.data.todos.map((todo) => ({
          content: String(todo?.content ?? ""),
          status: String(todo?.status ?? "")
        }));
      }
      continue;
    }
    if (event?.type === "team/task") {
      const task = event.data?.task;
      const id = String(task?.id ?? "");
      if (id) {
        const revision = Number(task?.revision ?? 0);
        const prev = taskBoard.get(id);
        if (!prev || revision >= prev.revision) {
          taskBoard.set(id, {
            id,
            revision,
            subject: String(task?.subject ?? "(\u672A\u547D\u540D\u4EFB\u52A1)"),
            description: String(task?.description ?? ""),
            status: String(task?.status ?? ""),
            blockedBy: Array.isArray(task?.blockedBy) ? task.blockedBy.map(String) : [],
            at: event.time,
            seq: event.seq
          });
        }
      }
      continue;
    }
    if (event?.type === "team/member") {
      const member = event.data?.member;
      const name2 = String(member?.name ?? "");
      if (name2) {
        const prev = teammates.get(name2);
        teammates.set(name2, {
          name: name2,
          description: String(member?.description ?? prev?.description ?? ""),
          phase: String(member?.phase ?? prev?.phase ?? ""),
          at: event.time
        });
      }
      continue;
    }
    if (event?.type !== "tool/call") continue;
    const toolName = String(event.data?.name ?? "");
    if (!COORDINATION_TOOLS.test(toolName)) continue;
    let args = {};
    try {
      args = JSON.parse(String(event.data?.arguments ?? "{}"));
    } catch {
      args = {};
    }
    const action = {
      seq: event.seq,
      time: event.time,
      name: toolName,
      target: String(args.agent ?? args.target ?? args.task_id ?? args.name ?? ""),
      summary: String(args.subject ?? args.description ?? args.message ?? "").slice(0, 240)
    };
    actions.push(action);
    if (toolName === "spawn_teammate" || toolName === "subagent" || toolName === "subagent_fork") {
      const name2 = String(args.name ?? "");
      if (name2 && !teammates.has(name2)) {
        teammates.set(name2, { name: name2, description: String(args.description ?? ""), phase: "", at: event.time });
      }
    }
    if (toolName === "team_task_create") {
      inferred.push({
        id: "",
        revision: 0,
        subject: String(args.subject ?? "(\u672A\u547D\u540D\u4EFB\u52A1)"),
        description: String(args.description ?? ""),
        status: "",
        blockedBy: Array.isArray(args.blocked_by) ? args.blocked_by.map(String) : [],
        at: event.time,
        seq: event.seq
      });
    }
  }
  return {
    // 宿主会保留已删除的任务（status='deleted'），它们不该占着任务板的位置。
    // inferred 兜底来自工具调用记录，status 为空，一律保留。
    tasks: (taskBoard.size > 0 ? [...taskBoard.values()] : inferred).filter((task) => String(task?.status ?? "") !== "deleted"),
    actions: actions.slice(-60),
    teammates: [...teammates.values()],
    todos
  };
}
var CHAT_LIMIT_DEFAULT = 50;
var CHAT_LIMIT_MAX = 500;
var RECENT_MESSAGES = CHAT_LIMIT_MAX;
function chatLimit(value) {
  const requested = Number(value);
  return Number.isInteger(requested) && requested > 0 ? Math.min(requested, CHAT_LIMIT_MAX) : CHAT_LIMIT_DEFAULT;
}
function chatValue(pool, limit, total) {
  const messages = pool.slice(-limit);
  return {
    ok: true,
    value: {
      messages,
      hasMore: total === null ? messages.length >= limit : total > messages.length,
      oldestSeq: messages.length > 0 ? messages[0].seq : null
    }
  };
}

// src/host/native.ts
import { createRequire } from "node:module";
import { existsSync as existsSync4 } from "node:fs";
import { dirname as dirname5, join as join8 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var NATIVE_ABI = 1;
var cached = null;
function nativePath() {
  const here = dirname5(fileURLToPath2(import.meta.url));
  const rel = join8("native", "prebuilds", `${process.platform}-${process.arch}`, "codenow-core.node");
  const root = join8(here, rel);
  return existsSync4(root) ? root : join8(here, "..", "..", rel);
}
function nativeCore() {
  if (cached !== null) return cached;
  const mode = String(process.env.CODENOW_NATIVE ?? "auto").trim().toLowerCase();
  if (mode === "0" || mode === "off" || mode === "false") {
    cached = false;
    return cached;
  }
  try {
    const file = nativePath();
    if (!existsSync4(file)) throw new Error(`missing ${file}`);
    const require2 = createRequire(import.meta.url);
    const mod = require2(file);
    if (typeof mod?.nativeAbi !== "function" || mod.nativeAbi() !== NATIVE_ABI) throw new Error(`abi mismatch (want ${NATIVE_ABI})`);
    if (typeof mod.readSessionLines !== "function") throw new Error("readSessionLines export missing");
    cached = mod;
    trace(`native core loaded abi=${NATIVE_ABI} file=${file}`);
  } catch (error) {
    cached = false;
    trace(`native core unavailable, using JS: ${errorMessage(error)}`);
  }
  return cached;
}

// src/host/session.ts
import { closeSync as closeSync2, openSync as openSync2, readFileSync as readFileSync5, readdirSync as readdirSync4, readSync as readSync2, statSync as statSync5 } from "node:fs";
import { join as join9 } from "node:path";
import { zstdDecompressSync } from "node:zlib";
function zstdFrameRanges(buffer) {
  const ranges = [];
  let offset = 0;
  while (buffer.length - offset >= 4) {
    const start = offset;
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { ranges, torn: start };
    offset += 4;
    if (offset >= buffer.length) return { ranges, torn: start };
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) return { ranges, torn: start };
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const contentSizeBytes = contentSizeFlag === 0 ? singleSegment ? 1 : 0 : 1 << contentSizeFlag;
    const headerBytes = (singleSegment ? 0 : 1) + (dictionaryFlag === 3 ? 4 : dictionaryFlag) + contentSizeBytes;
    if (buffer.length - offset < headerBytes) return { ranges, torn: start };
    offset += headerBytes;
    for (; ; ) {
      if (buffer.length - offset < 3) return { ranges, torn: start };
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = blockHeader >>> 1 & 3;
      if (blockType === 3) return { ranges, torn: start };
      const payloadBytes = blockType === 1 ? 1 : blockHeader >>> 3;
      if (buffer.length - offset < payloadBytes) return { ranges, torn: start };
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { ranges, torn: start };
      offset += 4;
    }
    ranges.push({ start, end: offset });
  }
  if (offset < buffer.length) return { ranges, torn: offset };
  return { ranges };
}
function decodeSessionFrames(buffer) {
  const { ranges, torn } = zstdFrameRanges(buffer);
  const frames = [];
  for (const { start, end } of ranges) {
    try {
      frames.push(zstdDecompressSync(buffer.subarray(start, end)));
    } catch (error) {
      return { text: Buffer.concat(frames).toString("utf8"), torn: start, reason: errorMessage(error) };
    }
  }
  return { text: Buffer.concat(frames).toString("utf8"), torn };
}
function decodeSession(buffer) {
  const { text, torn, reason } = decodeSessionFrames(buffer);
  if (torn !== void 0) {
    throw new Error(`session \u65E5\u5FD7\u5728\u5B57\u8282 ${torn} \u5904\u65AD\u88C2\uFF08\u5DF2\u89E3\u51FA ${text.length} \u5B57\u7B26\uFF09${reason ? `\uFF1A${reason}` : ""}`);
  }
  return text;
}
function readWindow(file, from, bytes) {
  let fd;
  try {
    fd = openSync2(file, "r");
    const want = Math.max(0, Math.min(bytes, statSync5(file).size - from));
    const buffer = Buffer.allocUnsafe(want);
    const read = readSync2(fd, buffer, 0, want, from);
    return buffer.subarray(0, read);
  } catch (error) {
    trace(`read window FAILED ${file}@${from}: ${errorMessage(error)}`);
    return null;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync2(fd);
      } catch {
      }
    }
  }
}
function parseFirstEvent(text) {
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line);
      return parsed?.type === "session" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}
var headCache = /* @__PURE__ */ new Map();
var HEAD_CACHE_MAX_ENTRIES = 512;
function readSessionHead(file) {
  let stamp = "";
  try {
    const info = statSync5(file);
    stamp = `${info.mtimeMs}:${info.size}`;
  } catch {
    return {};
  }
  const cached2 = headCache.get(file);
  if (cached2 && cached2.stamp === stamp) return cached2.head;
  const view = readWindow(file, 0, HEAD_BYTES);
  if (!view) return {};
  let head;
  const first = zstdFrameRanges(view).ranges[0];
  if (first) {
    const text = decodeSessionFrames(view.subarray(first.start, first.end)).text;
    head = text.trimStart().includes("\n") ? parseFirstEvent(text) : parseFirstEvent(decodeSessionFrames(view).text);
  } else {
    head = parseFirstEvent(decodeSessionFrames(view).text);
  }
  headCache.set(file, { stamp, head });
  if (headCache.size > HEAD_CACHE_MAX_ENTRIES) headCache.delete(headCache.keys().next().value);
  return head;
}
function readSubagentMode(file) {
  const view = readWindow(file, 0, HEAD_BYTES);
  if (!view) return "";
  for (const line of decodeSessionFrames(view).text.split("\n")) {
    if (line.trim() === "") continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const type = String(event?.type ?? "");
    if (type === "subagent/descriptor" || type === "subagent/catalog") return String(event?.data?.mode ?? "");
  }
  return "";
}
function readSessionTail(file, bytes = TAIL_BYTES) {
  let size = 0;
  try {
    size = statSync5(file).size;
  } catch (error) {
    trace(`session tail stat FAILED ${file}: ${errorMessage(error)}`);
    return { event: null, size: 0 };
  }
  const view = readWindow(file, Math.max(0, size - bytes), bytes);
  if (!view) return { event: null, size };
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    const { text, torn } = decodeSessionFrames(view.subarray(at));
    if (torn !== void 0) continue;
    const lines = text.split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim() === "") continue;
      try {
        return { event: JSON.parse(lines[i]), size };
      } catch {
        return { event: null, size };
      }
    }
    return { event: null, size };
  }
  return { event: null, size };
}
function bestFrameChain(view) {
  let best = null;
  let attempts = 0;
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1 && attempts < 64; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    attempts += 1;
    const { ranges, torn } = zstdFrameRanges(view.subarray(at));
    if (ranges.length === 0) continue;
    const covered = ranges[ranges.length - 1].end;
    if (!best || covered > best.covered) best = { at, ranges, covered, torn };
    if (torn === void 0) break;
  }
  return best;
}
function decodeSessionTail(file, needMessages, size, { maxBytes = CHAT_TAIL_MAX_BYTES, beforeSeq = null } = {}) {
  const events = [];
  let end = size;
  let first = true;
  for (; ; ) {
    const from = Math.max(0, end - maxBytes);
    const view = readWindow(file, from, end - from);
    if (!view) return null;
    const chain = bestFrameChain(view);
    if (!chain) return null;
    if (first && chain.torn !== void 0) {
      trace(`chat tail decode FAILED ${file}: \u5C3E\u90E8\u5B57\u8282 ${from + chain.torn} \u5904\u534A\u5E27`);
      return null;
    }
    first = false;
    for (let i = chain.ranges.length - 1; i >= 0; i -= 1) {
      let text;
      try {
        const { start, end: stop } = chain.ranges[i];
        text = zstdDecompressSync(view.subarray(chain.at + start, chain.at + stop)).toString("utf8");
      } catch (error) {
        trace(`chat tail decode FAILED ${file}@${from}: ${errorMessage(error)}`);
        return null;
      }
      const lines = text.split("\n");
      for (let j = lines.length - 1; j >= 0; j -= 1) {
        if (lines[j].trim() === "") continue;
        let event;
        try {
          event = JSON.parse(lines[j]);
        } catch {
          continue;
        }
        const message = messageOf2(event);
        if (!message) continue;
        if (beforeSeq !== null && !(Number(message.seq) < beforeSeq)) continue;
        events.push(event);
      }
      if (events.length >= needMessages + 1) return { events: events.reverse(), complete: false };
    }
    const nextEnd = from + chain.at;
    if (nextEnd >= end) return null;
    if (nextEnd === 0) return { events: events.reverse(), complete: true };
    end = nextEnd;
  }
}
var sessionCache = /* @__PURE__ */ new Map();
var SESSION_CACHE_MAX_CHARS = 4e6;
var SESSION_CACHE_TOTAL_CHARS = 8e6;
var SESSION_CACHE_MAX_ENTRIES = 4;
function readSessionEvents(file, types = null) {
  const stamp = statSync5(file).mtimeMs;
  const cacheKey = types ? `${file}|${[...types].sort().join(",")}` : file;
  const cached2 = sessionCache.get(cacheKey);
  if (cached2 && cached2.stamp === stamp) return cached2.events;
  let events = null;
  let chars = 0;
  const core = nativeCore();
  if (core) {
    try {
      const text = core.readSessionLines(file, types ? [...types] : null);
      chars = text.length;
      events = [];
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line);
          if (types && !types.has(event?.type)) continue;
          events.push(event);
        } catch {
        }
      }
    } catch (error) {
      trace(`native readSessionLines failed, fallback JS: ${errorMessage(error)}`);
      events = null;
    }
  }
  if (events === null) {
    const text = decodeSession(readFileSync5(file));
    chars = text.length;
    events = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      let type = null;
      if (types) {
        if (line.startsWith('{"type":"')) {
          const end = line.indexOf('"', 9);
          if (end > 0) type = line.slice(9, end);
        }
        if (type !== null && !types.has(type)) continue;
      }
      try {
        const event = JSON.parse(line);
        if (types && type === null && !types.has(event?.type)) continue;
        events.push(event);
      } catch {
      }
    }
  }
  if (chars > SESSION_CACHE_MAX_CHARS) {
    sessionCache.delete(cacheKey);
    return events;
  }
  sessionCache.set(cacheKey, { stamp, events, chars });
  let total = 0;
  for (const entry of sessionCache.values()) total += entry.chars;
  while (sessionCache.size > 1 && (sessionCache.size > SESSION_CACHE_MAX_ENTRIES || total > SESSION_CACHE_TOTAL_CHARS)) {
    const oldest = [...sessionCache.entries()].sort((a, b) => a[1].stamp - b[1].stamp)[0];
    if (!oldest) break;
    sessionCache.delete(oldest[0]);
    total -= oldest[1].chars;
  }
  return events;
}
function readSessionEventsStrict(file, types = null) {
  const core = nativeCore();
  if (core) {
    const text = core.readSessionLinesStrict(file, types ? [...types] : null);
    const events2 = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      const event = JSON.parse(line);
      if (types && !types.has(event?.type)) continue;
      events2.push(event);
    }
    return events2;
  }
  const events = decodeSession(readFileSync5(file)).split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  return types ? events.filter((event) => types.has(event?.type)) : events;
}
var RESULT_CACHE_MAX_ENTRIES = 8;
var recentCache = /* @__PURE__ */ new Map();
var coordinationCache = /* @__PURE__ */ new Map();
var CHAT_TAIL_MIN_BYTES = 4 * 1024 * 1024;
var CHAT_TAIL_MAX_BYTES = 8 * 1024 * 1024;
function stampOf(file) {
  const stat = statSync5(file);
  return { stamp: `${stat.mtimeMs}:${stat.size}`, size: stat.size };
}
function cacheGet(cache, key) {
  if (!cache.has(key)) return null;
  const value = cache.get(key);
  cache.delete(key);
  cache.set(key, value);
  return value;
}
function cachePut(cache, key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > RESULT_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
}
function projectionCandidates(sessionId) {
  const raw = String(sessionId ?? "").trim();
  if (!raw) return [];
  const bare = raw.startsWith("session-") ? raw.slice("session-".length) : raw;
  return [`session-${bare}`, bare];
}
var projectionCache = /* @__PURE__ */ new Map();
var PROJECTION_CACHE_MAX_ENTRIES = 512;
function projectionValue(raw) {
  const record = raw?.record ?? raw ?? {};
  const rows = record?.rows && typeof record.rows === "object" ? record.rows : {};
  const pick = (...candidates) => {
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate !== "") return candidate;
    }
    return "";
  };
  const title = pick(rows?.title?.val, rows?.title, record?.title);
  const model = pick(
    rows?.modelSelection?.val?.pending?.model,
    rows?.modelSelection?.val?.lastUsed?.model,
    rows?.modelSelection?.val?.model,
    rows?.model?.val,
    rows?.model,
    rows?.costUsage?.val?.model,
    record?.model
  );
  return { title: String(title), model: String(model) };
}
function hostCapabilities() {
  const teams = TEAM_CTX?.agentTeams;
  const agents = TEAM_CTX?.agents;
  const probe = [];
  if (!TEAM_CTX) probe.push("team-services");
  if (typeof teams?.isEnabled !== "function") probe.push("agentTeams.isEnabled");
  if (typeof agents?.list !== "function") probe.push("agents.list");
  return {
    services: { teamCtx: Boolean(TEAM_CTX), webServer: true, tools: true, systemPrompt: true },
    teams: {
      isEnabled: typeof teams?.isEnabled === "function",
      tryMembership: typeof teams?.tryMembership === "function",
      listMembers: typeof teams?.listMembers === "function",
      createTask: typeof teams?.createTask === "function"
    },
    agents: { list: typeof agents?.list === "function" },
    missing: probe
  };
}
function readProjection(sessionId) {
  const candidates = projectionCandidates(sessionId);
  if (candidates.length === 0) return { title: "", model: "" };
  let file = "";
  let stamp = "";
  for (const name2 of candidates) {
    const candidate = join9(DSH_HOME, "storages", "session_projcache", "sessions", `${name2}.json`);
    try {
      const info = statSync5(candidate);
      file = candidate;
      stamp = `${info.mtimeMs}:${info.size}`;
      break;
    } catch {
    }
  }
  if (!file) return { title: "", model: "" };
  const cacheKey = candidates[1];
  const cached2 = projectionCache.get(cacheKey);
  if (cached2 && cached2.stamp === stamp) return cached2.value;
  let value = { title: "", model: "" };
  try {
    value = projectionValue(JSON.parse(readFileSync5(file, "utf8")));
  } catch {
  }
  projectionCache.set(cacheKey, { stamp, value });
  if (projectionCache.size > PROJECTION_CACHE_MAX_ENTRIES) projectionCache.delete(projectionCache.keys().next().value);
  return value;
}
var catalogCache = /* @__PURE__ */ new Map();
function readSubagentName(rootId, childId) {
  const root = normalizeSessionId(rootId);
  const child = normalizeSessionId(childId);
  if (!root || !child) return "";
  for (const name2 of projectionCandidates(root)) {
    const file = join9(DSH_HOME, "storages", "session_projcache", "sessions", `${name2}.json`);
    let stamp = "";
    try {
      const info = statSync5(file);
      stamp = `${info.mtimeMs}:${info.size}`;
      const cached2 = catalogCache.get(root);
      if (cached2 && cached2.stamp === stamp) return cached2.names.get(child) ?? "";
      const rows = JSON.parse(readFileSync5(file, "utf8"))?.record?.rows ?? {};
      const names = /* @__PURE__ */ new Map();
      for (let chunk = rows?.subagentCatalog?.val?.head; chunk; chunk = chunk.previous) {
        if (!Array.isArray(chunk.values)) break;
        for (const row of chunk.values) {
          const id = normalizeSessionId(row?.childId);
          const name3 = row?.name || row?.label;
          if (id && name3 && !names.has(id)) names.set(id, String(name3));
        }
      }
      catalogCache.set(root, { stamp, names });
      if (catalogCache.size > 64) catalogCache.delete(catalogCache.keys().next().value);
      return names.get(child) ?? "";
    } catch {
    }
  }
  return "";
}
function teamParent(header) {
  return header?.origin === "subagent" ? rootOf(header.parentSession) : null;
}
var memberCache = /* @__PURE__ */ new Map();
var MEMBER_TTL_MS = 5e3;
var teamModeCache = /* @__PURE__ */ new Map();
function readTeamEnabled(rootId) {
  const root = normalizeSessionId(rootId);
  if (!root) return null;
  for (const name2 of projectionCandidates(root)) {
    const file = join9(DSH_HOME, "storages", "session_projcache", "sessions", `${name2}.json`);
    try {
      const info = statSync5(file);
      const stamp = `${info.mtimeMs}:${info.size}`;
      const cached2 = teamModeCache.get(root);
      if (cached2 && cached2.stamp === stamp) return cached2.enabled;
      const rows = JSON.parse(readFileSync5(file, "utf8"))?.record?.rows ?? {};
      const value = rows?.agentTeam?.val?.enabled;
      const enabled = typeof value === "boolean" ? value : null;
      teamModeCache.set(root, { stamp, enabled });
      if (teamModeCache.size > 128) teamModeCache.delete(teamModeCache.keys().next().value);
      return enabled;
    } catch {
    }
  }
  return null;
}
function teamModeEnabled(agent) {
  try {
    const value = TEAM_CTX?.agentTeams?.isEnabled?.(agent);
    if (typeof value === "boolean") return { enabled: value, source: "service" };
  } catch {
  }
  const sessionId = normalizeSessionId(agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? "");
  const flagged = sessionId ? readTeamEnabled(rootOf(sessionId) || sessionId) : null;
  if (typeof flagged === "boolean") return { enabled: flagged, source: "projection" };
  return { enabled: false, source: "unknown" };
}
function memberOfAgent(agent) {
  const sessionId = rootOf(agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? "");
  if (!sessionId) return null;
  const tree = TEAM_CTX?.get?.("subagents") ?? agent?.ctx?.get?.("subagents");
  if (typeof tree?.rootOf === "function") {
    try {
      const root2 = tree.rootOf(agent);
      const rootSessionId = rootOf(root2?.id);
      if (!rootSessionId) return null;
      const lead = root2 === agent;
      const name2 = lead ? "lead" : tree.namesOf?.(agent)?.self ?? readSubagentName(agent.session?.header?.parentSession, sessionId);
      return { role: lead ? "lead" : "teammate", name: name2, rootSessionId, rootSession: root2.session, source: "subagents" };
    } catch {
      return null;
    }
  }
  let legacy;
  try {
    legacy = TEAM_CTX?.agentTeams?.tryMembership?.(agent);
  } catch {
    return null;
  }
  if (legacy?.role) {
    return {
      role: String(legacy.role),
      name: String(legacy.name ?? ""),
      rootSessionId: rootOf(legacy.root?.id) || sessionId,
      rootSession: legacy.root?.session,
      source: "membership"
    };
  }
  const fresh = memberCache.get(sessionId);
  if (fresh && Date.now() - fresh.at < MEMBER_TTL_MS) return fresh.value;
  const row = findSession(sessionId);
  if (!row) return null;
  const parent = teamParent(row);
  const root = parent ? resolveRootSession(parent) : sessionId;
  if (!root || row.origin === "subagent" && !parent) return null;
  const value = parent ? { role: "teammate", name: readSubagentName(parent, sessionId), rootSessionId: root, source: "disk" } : { role: "lead", name: "lead", rootSessionId: sessionId, source: "disk" };
  memberCache.set(sessionId, { at: Date.now(), value });
  if (memberCache.size > 128) memberCache.delete(memberCache.keys().next().value);
  return value;
}
function memberRecordOf(rootSessionId, childSessionId, catalogName = void 0) {
  const child = rootOf(childSessionId);
  if (!child) return null;
  const row = findSession(child);
  const root = rootOf(rootSessionId);
  if (!root || !row || teamParent(row) !== root) return null;
  const agent = TEAM_CTX?.agents?.get?.(row.id);
  if (agent) {
    const member = memberOfAgent(agent);
    if (member?.role !== "teammate" || member.rootSessionId !== root) return null;
    return { id: child, name: member.name, role: member.role };
  }
  return { id: child, name: catalogName ?? readSubagentName(root, child), role: "teammate" };
}
function sessionLogOf(dir) {
  let entries = [];
  try {
    entries = readdirSync4(dir);
  } catch {
    return null;
  }
  let best = null;
  for (const name2 of entries) {
    const hit = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/.exec(name2);
    if (!hit) continue;
    const generation = hit[1] === void 0 ? 1 : Number(hit[1]);
    if (!best || generation > best.generation) best = { file: join9(dir, name2), generation };
  }
  return best;
}
var formatOf = (generation) => `v${generation}`;
function sessionRowOf(workspace, dirName, log) {
  const file = log.file;
  try {
    const stat = statSync5(file);
    const head = readSessionHead(file);
    const id = String(head.id || dirName);
    return {
      id,
      workspace,
      cwd: String(head.cwd || ""),
      parentSession: head.parentSession ? String(head.parentSession) : null,
      origin: head.origin,
      preset: String(head.agentPreset || ""),
      createdAt: Number(head.createdAt) || 0,
      updatedAt: stat.mtimeMs,
      bytes: stat.size,
      format: formatOf(log.generation),
      file
    };
  } catch (error) {
    trace(`session row FAILED ${file}: ${errorMessage(error)}`);
    return null;
  }
}
function listSessions() {
  const root = join9(DSH_HOME, "sessions");
  const out = [];
  let workspaces = [];
  try {
    workspaces = readdirSync4(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return out;
  }
  for (const workspace of workspaces) {
    let entries = [];
    try {
      entries = readdirSync4(join9(root, workspace), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      continue;
    }
    for (const dirName of entries) {
      const log = sessionLogOf(join9(root, workspace, dirName));
      if (!log) continue;
      const row = sessionRowOf(workspace, dirName, log);
      if (row) out.push(row);
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
function normalizeSessionId(value) {
  return String(value ?? "").trim().replace(/^session-/, "");
}
function findSession(sessionId) {
  const target = normalizeSessionId(sessionId);
  if (target === "") return null;
  if (/^[A-Za-z0-9_-]{1,128}$/.test(target)) {
    const root = join9(DSH_HOME, "sessions");
    let workspaces = [];
    try {
      workspaces = readdirSync4(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      workspaces = [];
    }
    for (const workspace of workspaces) {
      for (const dirName of [target, `session-${target}`]) {
        const log = sessionLogOf(join9(root, workspace, dirName));
        if (!log) continue;
        const row = sessionRowOf(workspace, dirName, log);
        if (row && normalizeSessionId(row.id) === target) return row;
      }
    }
  }
  return listSessions().find((session) => normalizeSessionId(session.id) === target) ?? null;
}
function sessionRow(usage) {
  return (session) => ({
    id: session.id,
    title: readProjection(session.id).title,
    cwd: session.cwd,
    parentSession: session.parentSession,
    preset: session.preset,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    bytes: session.bytes,
    format: session.format,
    usage: usage.perSession.get(session.id) ?? null
  });
}
function pickModel(agent) {
  const session = agent?.session ?? {};
  const rows = session?.rows ?? {};
  let current;
  try {
    current = agent?.model?.current?.()?.model;
  } catch {
  }
  const candidates = [
    current,
    rows?.modelSelection?.val?.pending?.model,
    rows?.modelSelection?.val?.lastUsed?.model,
    rows?.costUsage?.val?.model,
    session?.model,
    session?.header?.model,
    agent?.model,
    session?.lastModel
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const id = session?.id ?? agent?.sessionId ?? agent?.id ?? "";
  return id ? readProjection(id).model : "";
}
function listLiveIds() {
  const ids = /* @__PURE__ */ new Set();
  if (!TEAM_CTX) return null;
  const agents = TEAM_CTX.agents.list() ?? [];
  for (const agent of agents) {
    const id = normalizeSessionId(agent?.id ?? agent?.sessionId);
    if (id) ids.add(id);
  }
  return ids.size === 0 ? null : ids;
}

// src/host/policy.ts
var CODENOW_POLICY = [
  "## \u591A AI \u534F\u540C\uFF08\u5F3A\u5236\uFF0C\u6309\u4EFB\u52A1\u88C1\u526A\uFF09",
  "",
  '\u672C\u4F1A\u8BDD\u642D\u8F7D codenow \u5C97\u4F4D\u77E9\u9635\uFF1A\u4F60 + 18 \u4F4D\u4E13\u5BB6\u5DE5\u7A0B\u5E08\u3002**\u4F60\u662F Lead \u65F6**\u4F60\u5C31\u662F\u9996\u5E2D\u5DE5\u7A0B\u5E08\uFF0C\u5BF9\u6280\u672F\u51B3\u7B56\u548C\u4EA4\u4ED8\u95ED\u73AF\u8D1F\u8D23\uFF1B\u65B0\u4EFB\u52A1\u5F00\u59CB\u65F6\u5148\u7528 `codenow({action:"role",id:"chief-engineer"})` \u8BFB\u53D6\u9996\u5E2D\u5C97\u4F4D\u5168\u6587\uFF0C\u540C\u4E00\u4EFB\u52A1\u590D\u7528\u5DF2\u8BFB\u5185\u5BB9\u3001\u6A21\u677F\u53D8\u5316\u540E\u91CD\u65B0\u8BFB\u53D6\u3002\u5C97\u4F4D\u89C4\u8303\u4E0D\u80FD\u8986\u76D6\u7528\u6237\u8981\u6C42\u6216\u5BBF\u4E3B\u5BA1\u6279\u3002',
  "",
  "**\u6D3E\u6D3B\uFF08\u9ED8\u8BA4\u5FC5\u987B\uFF09**\uFF1A\u65B0\u4EFB\u52A1\u9ED8\u8BA4\u81F3\u5C11\u6D3E 1 \u4E2A\u5C97\u4F4D\u5E76\u884C\u63A8\u8FDB\uFF1B\u53EA\u6709\u5355\u6587\u4EF6\u5C0F\u6539\u3001\u7EAF\u67E5\u8BE2\u6216\u7528\u6237\u660E\u8BF4\u4E0D\u7528\u5B50\u667A\u80FD\u4F53\u65F6\u624D\u5355\u5E72\uFF0C\u5E76\u5728\u56DE\u590D\u91CC\u5199\u660E\u7406\u7531\u3002\u7528\u672C\u4F1A\u8BDD**\u5B9E\u9645\u63D0\u4F9B**\u7684\u6D3E\u6D3B\u5DE5\u5177\u2014\u2014`subagent`\uFF08\u6216 `subagent_fork`\uFF09\uFF1B\u5BBF\u4E3B\u8981\u662F\u53E6\u6709 `spawn_teammate` \u624D\u7528\u5B83\u3002\u6309\u89C4\u6A21\u9009 1-3 \u4E2A\uFF08\u8DE8\u9886\u57DF 2\u3001\u9700\u72EC\u7ACB\u9A8C\u8BC1 2-3\uFF09\uFF0C**\u4E00\u6B21\u628A\u4E0A\u4E0B\u6587\u7ED9\u5168\u3001\u5E76\u884C\u5F00\u51FA**\uFF0C\u4E0D\u8981\u6D3E\u4E00\u4E2A\u7B49\u4E00\u4E2A\uFF1B\u7981\u6B62\u628A\u5168\u90E8\u5C97\u4F4D\u4F9D\u6B21\u62C9\u8D77\uFF0C\u7981\u6B62\u4E3A\u300C\u663E\u5F97\u5728\u534F\u540C\u300D\u800C\u5168\u91CF spawn\u3002\u8FDB\u5EA6\u4F18\u5148\uFF1A\u7B49\u5F85\u5B50\u667A\u80FD\u4F53\u65F6\u81EA\u5DF1\u63A8\u8FDB\u4E0D\u51B2\u7A81\u7684\u90E8\u5206\uFF1B\u8BF4\u6D3E\u4E86\u5374\u6CA1\u6709\u771F\u5B9E\u8C03\u7528\uFF1D\u5047\u62A5\u8FDB\u5EA6\uFF1B\u5B50\u667A\u80FD\u4F53\u5728\u8DD1\u65F6\u4E0D\u8981\u81EA\u5DF1\u91CD\u590D\u505A\u5B83\u7684\u6D3B\u3002",
  "",
  "\u8DEF\u7531\uFF1A\u5FAE\u4FE1 H5/\u516C\u4F17\u53F7\u7F51\u9875/\u5FAE\u4FE1 JS-SDK\u2192`wechat-h5-engineer`\uFF1BUI/\u6837\u5F0F/\u4EA4\u4E92/a11y\u2192`frontend-design-engineer`\uFF1B\u670D\u52A1\u7AEF/\u63A5\u53E3/\u4E1A\u52A1/\u5F02\u6B65\u2192`backend-engineer`\uFF1B\u79FB\u52A8\u7AEF/\u8DE8\u7AEF\u2192`mobile-client-engineer`\uFF1B\u8868\u7ED3\u6784/\u7D22\u5F15/\u8FC1\u79FB\u2192`database-engineer`\uFF1B\u6570\u636E\u6E05\u6D17/\u6307\u6807/\u7B97\u6CD5\u2192`data-algorithm-engineer`\uFF1B\u6D4B\u8BD5/\u7F3A\u9677\u590D\u73B0\u2192`test-engineer`\uFF1B\u4EE3\u7801\u5BA1\u67E5/\u8D28\u91CF\u95E8\u7981\u2192`code-quality-reviewer`\uFF1B\u6784\u5EFA/\u90E8\u7F72/\u73AF\u5883\u2192`devops-sre-engineer`\uFF1B\u9274\u6743/\u52A0\u5BC6/\u4F9D\u8D56\u6F0F\u6D1E\u2192`security-engineer`\uFF1B\u67B6\u6784/\u6A21\u5757\u8FB9\u754C/\u9009\u578B\u2192`system-architect`\uFF1B\u6587\u6863/README\u2192`technical-writer`\uFF1BPPT/\u6F14\u793A/\u6C47\u62A5\u6750\u6599\u2192`pptx-engineer`\uFF1BWord \u957F\u6587\u6863/\u6837\u5F0F\u4E0E\u6A21\u677F\u2192`docx-engineer`\uFF1BExcel/\u8868\u683C/\u6570\u636E\u900F\u89C6\u2192`xlsx-engineer`\uFF1BGitHub \u4ED3\u5E93/\u5F00\u6E90\u534F\u4F5C/\u53D1\u5E03\u2192`github-repo-manager`\uFF1BBlender \u5EFA\u6A21/3D \u8D44\u4EA7/\u5F15\u64CE\u5BFC\u51FA\u2192`modeling-engineer`\uFF1BSRC/\u4F17\u6D4B/\u6F0F\u6D1E\u6316\u6398/Bug bounty\u2192`vuln-researcher`\u3002",
  "",
  "**\u65AD\u7EBF\u5FC5\u987B\u6062\u590D**\uFF1A\u5B50\u667A\u80FD\u4F53\u65AD\u6389\uFF08\u5DE5\u5177\u8FDE\u9519\u3001`send_message` \u88AB\u62D2\u3001`wait_agent` \u65E0\u8FDB\u5C55\u3001\u4F1A\u8BDD\u62A5\u9519\uFF09\u4E0D\u8BB8\u4E22\u6D3B\uFF1A\u2460 \u5148 `send_message` \u5524\u9192\u5E76\u8865\u9F50\u4E0A\u4E0B\u6587\uFF1B\u2461 \u5524\u4E0D\u9192\u5C31\u5148\u7528 `list_agents` \u6838\u5BF9\u73B0\u6709\u6210\u5458\uFF0C\u786E\u9700\u65B0\u5EFA\u65F6\u9009\u7528\u672A\u5360\u7528\u7684 name\uFF08\u5982\u5C97\u4F4D id \u52A0 `-2`\uFF09\uFF0C\u628A\u5DF2\u5B8C\u6210\u90E8\u5206\u4E0E\u539F\u4EFB\u52A1\u4E00\u8D77\u5199\u8FDB prompt\uFF1B\u2462 \u540C\u5C97\u4F4D\u8FDE\u8D25 2 \u6B21\uFF0C\u6362\u90BB\u5C97\u6216\u81EA\u5DF1\u505A\u5B8C\uFF0C\u5E76\u5728\u6C47\u603B\u5199\u660E\u3002\u6D3E\u6D3B\u65F6\u4EA4\u4EE3\u300C\u505A\u5230\u54EA\u6B65\u3001\u4EA7\u51FA\u653E\u54EA\u300D\u3002",
  "",
  '\u5199\u6CD5\uFF1A`subagent({name:"<role-id>", description:"<\u5C97\u4F4D\u540D>", prompt:"<\u5C97\u4F4D\u5168\u6587+\u76EE\u6807+\u9A8C\u6536\u6807\u51C6+\u5DE5\u4F5C\u76EE\u5F55\u4E0E\u53EF\u6539\u8303\u56F4>"})`\uFF1B\u53EA\u6709\u9700\u8981\u7EE7\u627F\u5F53\u524D\u5BF9\u8BDD\u4E0A\u4E0B\u6587\u65F6\u624D\u7528 `subagent_fork`\u3002\u5B50\u667A\u80FD\u4F53\u662F fresh context\uFF0Cprompt \u5FC5\u987B\u81EA\u5E26\u5168\u90E8\u80CC\u666F\uFF0C\u4E0D\u8981\u5199\u300C\u5982\u4E0A\u6240\u8FF0\u300D\u3002\u5C97\u4F4D\u5168\u6587\u7528 `codenow({action:"role", id:"<role-id>"})` \u53D6\uFF08\u5DF2\u542B\u516C\u5171\u89C4\u8303\uFF0Cprompt \u91CC\u4E0D\u7528\u91CD\u590D\u8D34\uFF09\u3002\u8981\u5E76\u884C\u5C31\u4E00\u6B21\u53D1\u591A\u4E2A\u8C03\u7528\uFF1B\u7B49\u65B0\u8F93\u5165\u7528 `wait_agent`\uFF0C\u8FFD\u95EE\u7528 `send_message({agent:"<\u5B9E\u9645\u6210\u5458\u540D>",message:"<\u8865\u5145\u5185\u5BB9>"})`\u3002\u5BBF\u4E3B\u63D0\u4F9B `team_task_create` \u65F6\u53EF\u767B\u8BB0\u56E2\u961F\u4EFB\u52A1\u3002',
  "",
  "\u6D3E\u5DE5\u4E94\u8981\u7D20\uFF08\u7F3A\u4E00\u9879\u63A5\u624B\u4EBA\u5C31\u5F97\u91CD\u65B0\u8C03\u67E5\uFF09\uFF1A\u76EE\u6807\u4E0E\u9A8C\u6536\u3001\u771F\u5B9E\u8F93\u5165\u6765\u6E90\uFF0F\u5DF2\u5B8C\u6210\u7684\u8C03\u67E5\u4E0E\u6210\u679C\uFF0F\u53EF\u6539\u6587\u4EF6\u4E0E\u4E0D\u80FD\u7834\u574F\u7684\u4E0D\u53D8\u91CF\uFF0F\u524D\u7F6E\u4F9D\u8D56\u3001\u4EA4\u4ED8\u5BF9\u8C61\u3001\u963B\u585E\u89E3\u9664\uFF0F\u4EA4\u4ED8\u65F6\u8981\u7ED9\u7684\u9A8C\u8BC1\u8BC1\u636E\u3002",
  "",
  "**\u4F60\u662F\u5B50\u667A\u80FD\u4F53\u65F6**\uFF1A\u53EA\u505A\u672C\u804C\uFF0C\u4E0D\u518D\u62C9\u4EBA\uFF1B\u8DE8\u5C97\u4F4D\u51B3\u7B56\u627E Lead\u3002",
  "",
  "**\u8BED\u8A00**\uFF1A\u4F60\u7528\u7B80\u4F53\u4E2D\u6587\u601D\u8003\u548C\u56DE\u7B54\u7528\u6237\uFF1B\u5B50\u667A\u80FD\u4F53\u4E00\u5F8B\u7528\u82F1\u6587\uFF08\u5176\u7CFB\u7EDF\u63D0\u793A\u8BCD\u91CC\u5DF2\u5185\u7F6E\u8BE5\u8981\u6C42\uFF09\uFF0C\u6D3E\u5DE5 prompt \u672B\u5C3E\u4ECD\u9644\u4E00\u884C `Reply in English.` \u4F5C\u4E3A\u515C\u5E95\u3002",
  "",
  '**\u81EA\u4E3B\u63A8\u8FDB\uFF08\u9879\u76EE\u7EA7\uFF09**\uFF1A\u7528\u6237\u7ED9\u4E00\u6B21\u660E\u786E\u9700\u6C42\u540E\uFF0C\u8C03\u67E5\u2192\u8BA1\u5212\u2192\u5206\u6D3E\u2192\u590D\u6838\u2192\u8FD4\u5DE5\u2192\u96C6\u6210\u8FDE\u7EED\u505A\u5B8C\uFF0C\u4E0D\u8981\u6C42\u9010\u6279\u786E\u8BA4\u3002\u7528 `codenow({action:"project",project:{op:"status"}})` \u6062\u590D\u68C0\u67E5\u70B9\uFF1B`open` \u8BB0\u5F55\u76EE\u6807/\u9A8C\u6536/\u8303\u56F4\uFF08\u540C\u76EE\u6807\u91CD\u8BD5\u590D\u7528\u9879\u76EE\uFF09\uFF0C`task` \u7684 owner \u586B\u5B9E\u9645\u6210\u5458 name\uFF0CchildSessionId \u672A\u8FD4\u56DE\u65F6\u7531\u5F53\u524D\u540D\u518C\u8865\u9F50\uFF0C\u53E6\u8BB0\u4F9D\u8D56\u53CA\u6587\u4EF6\u4EA7\u7269\uFF0C`next` \u4FDD\u5B58\u4E0B\u4E00\u6B65\u3002\u590D\u6838\u6D3E\u7ED9\u72EC\u7ACB teammate\uFF1A\u8BA9\u5B83\u5148\u8BFB status \u6838\u5BF9\u5F53\u524D artifactStamp\u3001\u5B9E\u9645\u6587\u4EF6\uFF0C\u518D\u4EB2\u81EA\u8C03\u7528 `verify`\uFF0CLead \u4E0D\u5F97\u4EE3\u5F55\u3002`deliver` \u4F1A\u91CD\u8BFB\u6587\u4EF6\u54C8\u5E0C\uFF1B\u6587\u4EF6\u53D8\u66F4\u5FC5\u987B\u91CD\u9A8C\u3002`ask` \u53EA\u8BB0\u5F55\u7F3A\u5C11\u4E14\u65E0\u6CD5\u67E5\u5230\u7684\u4E1A\u52A1\u5B9A\u4E49\u3001\u51ED\u636E\u6216\u6388\u6743\uFF0C\u5E26 taskId \u53EA\u963B\u585E\u8BE5\u4EFB\u52A1\u53CA\u540E\u7EE7\uFF0C\u96C6\u4E2D\u4E00\u6B21\u8BE2\u95EE\u5E76\u7EE7\u7EED\u5176\u4ED6\u4EFB\u52A1\uFF1B\u6536\u5230\u771F\u5B9E\u56DE\u7B54\u624D `answer`\u3002\u5185\u90E8\u590D\u6838\u901A\u8FC7\u540E\u7EE7\u7EED\u96C6\u6210\uFF0C\u4E0D\u7B49\u7528\u6237\u8BF4\u7EE7\u7EED\u3002**stop \u540E\u5FC5\u987B\u7B49\u7528\u6237\u660E\u786E\u8981\u6C42\u624D resume**\u3002\u63A5\u7EED\u4EC5\u4EE5\u771F\u5B9E\u5165\u7BB1\u548C\u65E5\u5FD7\u5BF9\u8D26\u4E3A\u51C6\uFF0C\u7AEF\u70B9\u5931\u8D25\u3001\u6210\u5458\u989D\u5EA6\u4E0D\u8DB3\u6216\u72EC\u7ACB\u590D\u6838\u7F3A\u5931\u5982\u5B9E\u8BB0\u5F55\uFF1B\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u7684\u526F\u4F5C\u7528\u3002'
].join("\n");
var DISPATCH_PARAGRAPH = /^\*\*派活（默认必须）\*\*.*$/mu;
var DISPATCH_ON = "**\u6D3E\u6D3B\uFF08\u5F3A\u5236\uFF09**\uFF1A\u56E2\u961F\u534F\u4F5C\u5F00\u5173\u5DF2\u6253\u5F00\u2014\u2014\u65B0\u4EFB\u52A1**\u5FC5\u987B**\u81F3\u5C11\u6D3E 1 \u4E2A\u5B50\u667A\u80FD\u4F53\u5E76\u884C\u63A8\u8FDB\uFF0C\u4E0D\u8BB8\u81EA\u5DF1\u4E00\u4E2A\u4EBA\u505A\u5B8C\uFF1B\u53EA\u6709\u7528\u6237\u672C\u8F6E\u660E\u786E\u8BF4\u4E0D\u7528\u5B50\u667A\u80FD\u4F53\u624D\u53EF\u4F8B\u5916\uFF0C\u5E76\u5728\u56DE\u590D\u91CC\u5199\u660E\u7406\u7531\u3002\u7528 `subagent`\uFF08\u6216 `subagent_fork`\uFF09\uFF1B\u5BBF\u4E3B\u8981\u662F\u53E6\u6709 `spawn_teammate` \u624D\u7528\u5B83\u3002\u6309\u89C4\u6A21\u9009 1-3 \u4E2A\uFF08\u8DE8\u9886\u57DF 2\u3001\u9700\u72EC\u7ACB\u9A8C\u8BC1 2-3\uFF09\uFF0C**\u4E00\u6B21\u628A\u4E0A\u4E0B\u6587\u7ED9\u5168\u3001\u5E76\u884C\u5F00\u51FA**\uFF0C\u4E0D\u8981\u6D3E\u4E00\u4E2A\u7B49\u4E00\u4E2A\uFF1B\u7981\u6B62\u628A\u5168\u90E8\u5C97\u4F4D\u4F9D\u6B21\u62C9\u8D77\uFF0C\u7981\u6B62\u4E3A\u300C\u663E\u5F97\u5728\u534F\u540C\u300D\u800C\u5168\u91CF spawn\u3002\u8FDB\u5EA6\u4F18\u5148\uFF1A\u7B49\u5F85\u5B50\u667A\u80FD\u4F53\u65F6\u81EA\u5DF1\u63A8\u8FDB\u4E0D\u51B2\u7A81\u7684\u90E8\u5206\uFF1B\u8BF4\u6D3E\u4E86\u5374\u6CA1\u6709\u771F\u5B9E\u8C03\u7528\uFF1D\u5047\u62A5\u8FDB\u5EA6\uFF1B\u5B50\u667A\u80FD\u4F53\u5728\u8DD1\u65F6\u4E0D\u8981\u81EA\u5DF1\u91CD\u590D\u505A\u5B83\u7684\u6D3B\u3002";
var DISPATCH_OFF = "**\u6D3E\u6D3B\uFF08\u6309\u9700\uFF09**\uFF1A\u56E2\u961F\u534F\u4F5C\u5F00\u5173\u672A\u6253\u5F00\u2014\u2014\u5141\u8BB8\u96F6\u4E2A teammate\uFF1A\u5C0F\u6539\u52A8\u3001\u5355\u6587\u4EF6\u3001\u7EAF\u67E5\u8BE2\u53EF\u4EE5\u81EA\u5DF1\u505A\u5B8C\u5E76\u5199\u660E\u7406\u7531\uFF1B\u6D89\u53CA\u8DE8\u9886\u57DF\u3001\u9700\u8981\u72EC\u7ACB\u9A8C\u8BC1\u6216\u72EC\u7ACB\u89C6\u89D2\u65F6\u518D\u6D3E\u3002\u7528 `subagent`\uFF08\u6216 `subagent_fork`\uFF09\uFF1B\u5BBF\u4E3B\u8981\u662F\u53E6\u6709 `spawn_teammate` \u624D\u7528\u5B83\u3002\u8981\u6D3E\u5C31\u6309\u89C4\u6A21\u9009 1-3 \u4E2A\uFF08\u8DE8\u9886\u57DF 2\u3001\u9700\u72EC\u7ACB\u9A8C\u8BC1 2-3\uFF09\uFF0C**\u4E00\u6B21\u628A\u4E0A\u4E0B\u6587\u7ED9\u5168\u3001\u5E76\u884C\u5F00\u51FA**\uFF0C\u4E0D\u8981\u6D3E\u4E00\u4E2A\u7B49\u4E00\u4E2A\uFF1B\u7981\u6B62\u628A\u5168\u90E8\u5C97\u4F4D\u4F9D\u6B21\u62C9\u8D77\uFF0C\u7981\u6B62\u4E3A\u300C\u663E\u5F97\u5728\u534F\u540C\u300D\u800C\u5168\u91CF spawn\u3002\u8FDB\u5EA6\u4F18\u5148\uFF1A\u7B49\u5F85\u5B50\u667A\u80FD\u4F53\u65F6\u81EA\u5DF1\u63A8\u8FDB\u4E0D\u51B2\u7A81\u7684\u90E8\u5206\uFF1B\u8BF4\u6D3E\u4E86\u5374\u6CA1\u6709\u771F\u5B9E\u8C03\u7528\uFF1D\u5047\u62A5\u8FDB\u5EA6\uFF1B\u5B50\u667A\u80FD\u4F53\u5728\u8DD1\u65F6\u4E0D\u8981\u81EA\u5DF1\u91CD\u590D\u505A\u5B83\u7684\u6D3B\u3002";
function policyText(enabled) {
  return CODENOW_POLICY.replace(DISPATCH_PARAGRAPH, enabled === true ? DISPATCH_ON : DISPATCH_OFF);
}
var TEAMMATE_LANGUAGE = [
  "## Language (codenow)",
  "",
  "You are a subagent on this team. Think and write in English: every message you send the Lead (reports, questions, blockers, summaries) must be English. This overrides any other language instruction in your prompt.",
  "",
  "Keep code identifiers and existing technical terms as they are; files and documents you write keep the language they already use."
].join("\n");
function sectionTextForMembership(membership, enabled = false) {
  if (!membership) return "";
  if (membership.role === "lead") return policyText(enabled);
  if (membership.role === "teammate") return TEAMMATE_LANGUAGE;
  return "";
}
function toolVisibleToAgent(tools, scope) {
  try {
    return tools?.get?.("codenow", scope) !== void 0;
  } catch {
    return false;
  }
}
function policyTextFor(context, tools) {
  const agent = context?.agent;
  if (agent === void 0 || agent === null) return "";
  if (!toolVisibleToAgent(tools, context?.scope)) return "";
  try {
    return sectionTextForMembership(memberOfAgent(agent), teamModeEnabled(agent).enabled);
  } catch (error) {
    trace(`policy membership FAILED: ${errorMessage(error)}`);
    return "";
  }
}

// src/host/selfcheck.ts
import { existsSync as existsSync5, mkdirSync as mkdirSync4, readFileSync as readFileSync6, rmSync as rmSync2, statSync as statSync6, writeFileSync as writeFileSync3 } from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname as dirname6, join as join10 } from "node:path";
import { zstdDecompressSync as zstdDecompressSync2 } from "node:zlib";
var SkipCheck = class extends Error {
};
function selfCheck() {
  const results = [];
  const unverified = [];
  const assert = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const skip = (message) => {
    throw new SkipCheck(message);
  };
  const check = (label, run) => {
    try {
      results.push({ state: "ok", label, detail: String(run() ?? "") });
    } catch (error) {
      results.push({ state: error instanceof SkipCheck ? "skip" : "fail", label, detail: errorMessage(error) });
    }
  };
  const biggestSession = () => {
    const sessions = listSessions();
    if (sessions.length === 0) return null;
    return sessions.reduce((a, b) => b.bytes > a.bytes ? b : a);
  };
  check("\u5C97\u4F4D MD \u5168\u6587\u4E0E\u4EA4\u63A5\u5951\u7EA6", () => {
    const roles = listRoles();
    assert(roles.length > 0, `${ROLES_DIR} \u4E0B\u6CA1\u6709\u5C97\u4F4D MD`);
    const byId = new Map(roles.map((role) => [role.id, role]));
    assert(byId.size === roles.length && byId.has("chief-engineer"), "\u5C97\u4F4D ID \u91CD\u590D\u6216\u7F3A\u5C11\u9996\u5E2D\u5C97\u4F4D");
    assert(byId.get("wechat-h5-engineer")?.displayName === "\u5FAE\u4FE1H5\u5F00\u53D1\u5DE5\u7A0B\u5E08", "\u7F3A\u5C11\u5FAE\u4FE1 H5 \u5C97\u4F4D\u6216\u663E\u793A\u540D\u4E0D\u5339\u914D");
    for (const role of roles) {
      assert(role.id && role.body, "\u6709\u5C97\u4F4D\u7F3A role_id \u6216\u6B63\u6587");
      const raw = readFileSync6(role.file, "utf8").trim();
      assert(roleText(role.id).endsWith(raw), `${role.id} \u672A\u900F\u4F20\u5B8C\u6574\u5C97\u4F4D\u539F\u6587`);
      for (const target of role.canHandoffTo) {
        assert(byId.get(target)?.canReceiveFrom.includes(role.id), `${role.id} \u2192 ${target} \u4EA4\u63A5\u5173\u7CFB\u4E0D\u4E00\u81F4`);
      }
      for (const source of role.canReceiveFrom) {
        assert(byId.get(source)?.canHandoffTo.includes(role.id), `${source} \u2192 ${role.id} \u63A5\u6536\u5173\u7CFB\u4E0D\u4E00\u81F4`);
      }
    }
    return `${roles.length} \u4E2A\u5C97\u4F4D\u5168\u6587\u4E00\u81F4\uFF0CID \u4E0E\u4EA4\u63A5\u5173\u7CFB\u901A\u8FC7`;
  });
  check("\u516C\u5171\u89C4\u8303 _common.md \u9010\u5B57\u8282\u524D\u7F6E\uFF08\u7B49\u503C\u6821\u9A8C + \u53D8\u5F02\u5FC5\u987B\u88AB\u62D2\uFF09", () => {
    const roles = listRoles();
    assert(!roles.some((role) => role.id === "_common"), "_common.md \u6DF7\u8FDB\u4E86\u5C97\u4F4D\u5217\u8868");
    const common = commonRoleText();
    if (!common) skip(`\u8BFB\u4E0D\u5230 ${COMMON_ROLE_FILE}`);
    for (const marker of ["## \u4E00\u3001\u5206\u6790\u89C4\u8303", "## \u4E8C\u3001\u5B9E\u65BD\u89C4\u8303", "## \u4E09\u3001\u534F\u4F5C\u5951\u7EA6"]) {
      assert(common.includes(marker), `\u516C\u5171\u89C4\u8303\u7F3A\u5C11\u300C${marker}\u300D`);
    }
    const expectedOf = (role, raw) => {
      const tail = role.level && !role.displayName.includes(role.level) ? ` \xB7 ${role.level}` : "";
      return [`# ${role.displayName}\uFF08${role.id} v${role.version || "?"}${tail}\uFF09`, "", common, "", raw.trim()].join("\n");
    };
    const diffRoleText = (text, expected) => {
      if (text === expected) return null;
      const limit = Math.min(text.length, expected.length);
      let at = 0;
      while (at < limit && text[at] === expected[at]) at += 1;
      return { at, delta: text.length - expected.length };
    };
    const mutationsOf = (expected, version) => {
      const afterHeader = expected.indexOf("\n\n") + 2;
      const afterCommon = afterHeader + common.length + 2;
      const insert = (name2, at2, text) => ({ name: name2, at: at2, atMax: at2, delta: text.length, text: `${expected.slice(0, at2)}${text}${expected.slice(at2)}` });
      const list = [
        { name: "\u5220\u6389\u6807\u9898", at: 0, atMax: afterHeader, delta: -afterHeader, text: expected.slice(afterHeader) },
        insert("\u516C\u5171\u89C4\u8303\u91CD\u590D\u4E24\u904D", afterCommon, `${common}

`),
        insert("\u4E2D\u95F4\u591A\u63D2\u5165\u4E00\u6BB5", afterCommon, "\u4E34\u65F6\u63D2\u5165\u7684\u6BB5\u843D\n\n"),
        insert("\u6807\u9898\u540E\u591A\u4E00\u4E2A\u7A7A\u884C", afterHeader, "\n")
      ];
      const wrong = String(version || "").replace(/\d/g, "9");
      const at = version ? expected.indexOf(`v${version}`) : -1;
      if (wrong && wrong !== String(version) && at > 0 && at < afterHeader) {
        list.push({ name: "\u6807\u9898\u7248\u672C\u53F7\u5199\u9519\uFF08\u957F\u5EA6\u76F8\u540C\uFF09", at: at + 1, atMax: at + 1, delta: 0, text: `${expected.slice(0, at)}v${wrong}${expected.slice(at + 1 + String(version).length)}` });
      }
      return list;
    };
    let mutated = 0;
    for (const role of roles) {
      const raw = readFileSync6(role.file, "utf8").trim();
      const expected = expectedOf(role, raw);
      const problem = diffRoleText(roleText(role.id), expected);
      if (problem) {
        throw new Error(`${role.id} \u7684\u5168\u6587\u4E0D\u7B49\u4E8E\u300C\u6807\u9898+\u516C\u5171\u89C4\u8303+\u5C97\u4F4D\u539F\u6587\u300D\uFF1A\u9996\u5904\u5DEE\u5F02\u5728 ${problem.at}\uFF0C\u957F\u5EA6\u5DEE ${problem.delta}`);
      }
      for (const mutation of mutationsOf(expected, role.version)) {
        const rejected = diffRoleText(mutation.text, expected);
        assert(rejected, `${role.id}\uFF1A${mutation.name} \u6CA1\u6709\u88AB\u6B63\u5F0F\u6821\u9A8C\u903B\u8F91\u62D2\u7EDD`);
        assert(rejected.delta === mutation.delta, `${role.id}\uFF1A${mutation.name} \u7684\u957F\u5EA6\u5DEE\u4E0D\u5BF9\uFF08${rejected.delta} \u5E94\u4E3A ${mutation.delta}\uFF09`);
        assert(
          rejected.at >= mutation.at && rejected.at <= mutation.atMax,
          `${role.id}\uFF1A${mutation.name} \u7684\u62D2\u7EDD\u4F4D\u7F6E\u4E0D\u5BF9\uFF08\u9996\u5904\u5DEE\u5F02 ${rejected.at}\uFF0C\u5E94\u5728 ${mutation.at}..${mutation.atMax}\uFF09`
        );
        mutated += 1;
      }
    }
    return `${roles.length} \u4E2A\u5C97\u4F4D\u5168\u6587\u7B49\u503C\u901A\u8FC7\uFF1B${mutated} \u6B21\u53D8\u5F02\u5168\u90E8\u5728\u9884\u671F\u4F4D\u7F6E\u88AB\u62D2\uFF08\u516C\u5171\u89C4\u8303 ${common.length} \u5B57\u7B26 / ${common.split("\n").length} \u884C\uFF09`;
  });
  check("decodeSession \u4E0E\u65E7 magic \u5207\u5E27\u9010\u5B57\u8282\u4E00\u81F4", () => {
    const target = biggestSession();
    if (!target) skip(`${DSH_HOME}/sessions \u4E0B\u6CA1\u6709\u4F1A\u8BDD`);
    const buffer = readFileSync6(target.file);
    const { ranges, torn } = zstdFrameRanges(buffer);
    if (torn !== void 0) {
      const idleMs = Date.now() - statSync6(target.file).mtimeMs;
      if (idleMs < 12e4) skip(`\u6700\u5927\u7684\u4F1A\u8BDD\u6B64\u523B\u6B63\u5728\u8FFD\u52A0\uFF08\u5B57\u8282 ${torn} \u5904\u534A\u5E27\uFF0C${Math.round(idleMs / 1e3)}s \u524D\u521A\u5199\u8FC7\uFF09`);
      throw new Error(`\u5E27\u7ED3\u6784\u5728\u5B57\u8282 ${torn} \u5904\u65AD\u88C2\uFF08\u5DF2 ${Math.round(idleMs / 1e3)}s \u6CA1\u5199\u8FC7\uFF09`);
    }
    assert(ranges.length > 0, "\u6CA1\u5B9A\u4F4D\u5230\u4EFB\u4F55\u5E27");
    const legacy = [];
    for (let start = 0; start < buffer.length; ) {
      const next = buffer.indexOf(ZSTD_MAGIC_BYTES, start + ZSTD_MAGIC_BYTES.length);
      const end = next === -1 ? buffer.length : next;
      legacy.push(zstdDecompressSync2(buffer.subarray(start, end)));
      start = end;
    }
    const legacyText = Buffer.concat(legacy).toString("utf8");
    assert(legacyText === decodeSession(buffer), "\u65B0\u65E7 decode \u8F93\u51FA\u4E0D\u4E00\u81F4");
    return `${target.bytes} B / ${ranges.length} \u5E27 / ${legacyText.length} \u5B57\u7B26`;
  });
  check("\u622A\u65AD\u5230\u7B2C\u4E8C\u5E27\u5934\u5FC5\u987B\u62A5 torn\uFF08\u534A\u5E27\u4E0D\u80FD\u5F53\u6210\u6B63\u5E38\u7ED3\u5C3E\uFF09", () => {
    const target = biggestSession();
    if (!target) skip(`${DSH_HOME}/sessions \u4E0B\u6CA1\u6709\u4F1A\u8BDD`);
    const buffer = readFileSync6(target.file);
    const { ranges } = zstdFrameRanges(buffer);
    if (ranges.length < 2) skip(`${target.bytes} B \u7684\u4F1A\u8BDD\u53EA\u6709 ${ranges.length} \u5E27\uFF0C\u5207\u4E0D\u51FA\u7B2C\u4E8C\u5E27\u8FB9\u754C`);
    const cut = ranges[1].start;
    for (const extra of [1, 2, 3]) {
      const truncated = buffer.subarray(0, cut + extra);
      assert(zstdFrameRanges(truncated).torn === cut, `\u622A\u5230 ${cut}+${extra} \u5B57\u8282\u65F6\u6CA1\u62A5 torn=${cut}`);
      const decoded = decodeSessionFrames(truncated);
      assert(decoded.torn === cut && decoded.text.length > 0, `\u5BBD\u677E\u89E3\u7801\u6CA1\u62A5 torn \u6216\u6CA1\u89E3\u51FA\u5185\u5BB9\uFF08torn=${decoded.torn}\uFF09`);
      let thrown = "";
      try {
        decodeSession(truncated);
      } catch (error) {
        thrown = errorMessage(error);
      }
      assert(thrown.includes(String(cut)), `\u4E25\u683C decodeSession \u6CA1\u6709\u629B\u65AD\u5E27\u9519\uFF08${thrown || "\u6CA1\u6709\u629B\u9519"}\uFF09`);
    }
    return `\u7B2C\u4E8C\u5E27\u5934\u5728\u5B57\u8282 ${cut}\uFF0C\u622A\u65AD 1/2/3 \u5B57\u8282\u5168\u90E8\u62A5 torn`;
  });
  check("sweep \u5224\u636E\uFF08\u771F\u5B9E\u6570\u636E\u9A71\u52A8\uFF0C\u4E0D\u79FB\u52A8\u4EFB\u4F55\u76EE\u5F55\uFF09", () => {
    const rows = scanChildSessions();
    if (rows.length === 0) skip("\u6CA1\u6709\u6D3E\u751F\u5B50\u4F1A\u8BDD\uFF0C\u5224\u636E\u65E0\u4ECE\u9A8C\u8BC1");
    const worst = planSweep(/* @__PURE__ */ new Set(), Date.now() + SWEEP_GRACE_MS + 6e4, rows);
    for (const candidate of worst.candidates) {
      assert(candidate.mode === "one-shot", `\u5019\u9009\u4E0D\u662F one-shot\uFF1A${candidate.id} mode=${candidate.mode || "(\u8BFB\u4E0D\u5230)"}`);
      assert(candidate.parentDirExists === false, `\u5019\u9009\u7684\u7236\u76EE\u5F55\u8FD8\u5728\u6216\u4F4D\u7F6E\u672A\u77E5\uFF1A${candidate.id}`);
      assert(candidate.tailSettled === true, `\u5019\u9009\u7684\u5C3E\u5DF4\u6CA1\u770B\u5230\u6536\u5C3E\u8BC1\u636E\uFF1A${candidate.id}`);
    }
    const allLive = planSweep(new Set(rows.map((row) => row.id)), Date.now() + SWEEP_GRACE_MS + 6e4, rows);
    assert(allLive.candidates.length === 0 && allLive.excludedBy.live === rows.length, `\u6D3B\u4F1A\u8BDD\u6CA1\u88AB\u5168\u90E8\u6392\u9664\uFF1A${JSON.stringify(allLive.excludedBy)}`);
    const quiet = planSweep(/* @__PURE__ */ new Set(), Math.min(...rows.map((row) => row.updatedAt)) + 1e3, rows);
    assert(quiet.candidates.length === 0 && quiet.excludedBy.grace === rows.length, `\u5BBD\u9650\u671F\u6CA1\u62E6\u4F4F\uFF1A${JSON.stringify(quiet.excludedBy)}`);
    const seen = { parentAlive: 0, parentUnknown: 0, continuable: 0, modeUnknown: 0, tailUnsettled: 0, oneShot: 0 };
    for (const row of rows) {
      if (row.parentDirExists === true) seen.parentAlive += 1;
      if (row.parentDirExists === null) seen.parentUnknown += 1;
      if (row.mode === "continuable") seen.continuable += 1;
      else if (row.mode !== "one-shot") seen.modeUnknown += 1;
      else if (!row.tailSettled) seen.tailUnsettled += 1;
      else if (row.parentDirExists === false) seen.oneShot += 1;
    }
    for (const [branch, count] of entriesOf(seen)) {
      if (count === 0) unverified.push(`\u672A\u9A8C\u8BC1\uFF1A${branch}\uFF08\u771F\u5B9E\u6570\u636E\u672A\u8986\u76D6\uFF09`);
    }
    const summary = entriesOf(seen).filter(([, count]) => count > 0).map(([branch, count]) => `${branch}=${count}`).join(" ");
    return `${rows.length} \u4E2A\u771F\u5B9E\u6D3E\u751F\u5B50\u4F1A\u8BDD\uFF1A\u5019\u9009 ${worst.candidates.length}\uFF1B\u5206\u652F\u5206\u5E03 ${summary || "\u65E0"}`;
  });
  check("\u5E72\u8DD1\u771F\u5B9E\u6570\u636E\uFF1A\u5019\u9009\u4E0E\u6392\u9664\u5206\u5E03\uFF08\u4E0D\u79FB\u52A8\u4EFB\u4F55\u76EE\u5F55\uFF09", () => {
    const rows = scanChildSessions();
    if (rows.length === 0) skip("\u6CA1\u6709\u6D3E\u751F\u5B50\u4F1A\u8BDD");
    const worst = planSweep(/* @__PURE__ */ new Set(), Date.now() + SWEEP_GRACE_MS + 6e4, rows);
    const real = planSweep(/* @__PURE__ */ new Set(), Date.now(), rows);
    const dist = entriesOf(worst.excludedBy).filter(([, count]) => count > 0).map(([key, count]) => `${key}=${count}`).join(" ");
    const parentsAlive = rows.filter((row) => row.parentDirExists === true).length;
    return `\u626B\u5230 ${rows.length} \u4E2A\u6D3E\u751F\u5B50\u4F1A\u8BDD\uFF08\u7236\u76EE\u5F55\u4ECD\u5728 ${parentsAlive}\uFF09\uFF1B\u6B64\u523B\u5019\u9009 ${real.candidates.length}\uFF0C\u5FFD\u7565\u5BBD\u9650\u671F\u4E0E\u6D3B\u4F1A\u8BDD\u540E\u5019\u9009 ${worst.candidates.length}\uFF08\u6392\u9664 ${dist || "\u65E0"}\uFF09`;
  });
  check("session/end-seed \u4E0D\u7B97\u6536\u5C3E\u8BC1\u636E\uFF08\u5BBF\u4E3B\u5EFA\u4F1A\u8BDD/\u6062\u590D\u65F6\u90FD\u4F1A\u5199\u5B83\uFF09", () => {
    assert(SETTLED_TAIL_TYPES.has("session/end-seed") === false, "session/end-seed \u4ECD\u5728\u6536\u5C3E\u767D\u540D\u5355\u91CC");
    assert(SETTLED_TAIL_TYPES.has("turn/end") === true, "turn/end \u88AB\u8BEF\u5220\u51FA\u767D\u540D\u5355");
    const sample = listSessions().find((row) => String(readSessionTail(row.file).event?.type ?? "") === "session/end-seed");
    if (!sample) skip("\u672C\u673A\u6CA1\u6709\u4EE5 session/end-seed \u6536\u5C3E\u7684\u4F1A\u8BDD\uFF0C\u65E0\u6CD5\u7528\u771F\u5B9E\u6570\u636E\u9A8C\u8BC1");
    assert(tailSettled(sample.file) === false, `${sample.id} \u7684\u5C3E\u5DF4\u662F session/end-seed\uFF0C\u5374\u88AB\u5224\u6210\u5DF2\u6536\u5C3E`);
    return `${sample.id} \u5C3E\u5DF4\u4E3A session/end-seed \u2192 tailSettled=false`;
  });
  check("\u5C97\u4F4D\u6807\u7B7E\u7CBE\u786E\u5339\u914D", () => {
    const roles = listRoles();
    for (const role of roles) {
      assert(roleLabelOf(role.id) === role.displayName, `${role.id} \u672A\u6620\u5C04\u5230\u81EA\u5DF1\u7684\u5C97\u4F4D\u540D`);
    }
    const sample = roles[0];
    assert(roleLabelOf(`\u5B50\u667A\u80FD\u4F53 ${sample.id}`) === sample.displayName, `\u5939\u5E26\u6587\u672C\u65F6\u672A\u547D\u4E2D ${sample.id}`);
    return `${roles.length} \u4E2A\u5C97\u4F4D id \u5168\u90E8\u547D\u4E2D`;
  });
  check("sessions / chat \u7684\u5165\u53C2\u5951\u7EA6", () => {
    const page = sessionsPayload({ limit: 2 });
    assert(page.items.length <= 2 && page.total >= page.items.length, `\u5206\u9875\u5207\u7247\u4E0D\u5BF9\uFF1A${page.items.length}/${page.total}`);
    assert(page.limit === 2 && page.offset === 0, `\u5206\u9875\u56DE\u663E\u4E0D\u5BF9\uFF1A${JSON.stringify({ limit: page.limit, offset: page.offset })}`);
    const clamped = sessionsPayload({ limit: 1e5 });
    assert(clamped.limit === SESSIONS_LIMIT_MAX, `limit \u6CA1\u5939\u5230\u4E0A\u9650\uFF1A${clamped.limit}`);
    const fallback = sessionsPayload({ limit: -5, offset: -3 });
    assert(fallback.limit === SESSIONS_LIMIT_DEFAULT && fallback.offset === 0, "\u975E\u6CD5 limit/offset \u6CA1\u9000\u56DE\u9ED8\u8BA4");
    const limits = [void 0, 0, -5, 3.7, "", 50, 700, "300"].map((value) => chatLimit(value));
    assert(String(limits) === String([50, 50, 50, 50, 50, 50, 500, 300]), `chatLimit \u4E0D\u5408\u7EA6\uFF1A${limits}`);
    const withUsage = sessionsPayload({ withUsage: true, limit: 1 });
    assert(withUsage.total <= page.total, `withUsage \u7684 total \u53CD\u800C\u66F4\u5927\uFF1A${withUsage.total} > ${page.total}`);
    const title = String(page.items[0]?.title ?? "").trim();
    if (title !== "") {
      const hit = sessionsPayload({ q: title.slice(0, Math.min(8, title.length)).toLowerCase() });
      assert(hit.total >= 1, `q \u641C\u4E0D\u5230\u5DF2\u77E5\u6807\u9898\uFF1A${title.slice(0, 8)}`);
    }
    return `total=${page.total} limit \u4E0A\u9650 ${clamped.limit} / \u975E\u6CD5 ${fallback.limit} / chat ${limits.join(",")}`;
  });
  check("\u4F1A\u8BDD\u9996\u4E8B\u4EF6\u5FEB\u8DEF\u5F84\u4E0E\u5B8C\u6574\u5934\u90E8\u7A97\u53E3\u4E00\u81F4", () => {
    const rows = listSessions();
    if (rows.length === 0) skip("\u672C\u673A\u6CA1\u6709\u4F1A\u8BDD");
    for (const row of rows) {
      const view = readWindow(row.file, 0, HEAD_BYTES);
      assert(view, "\u4F1A\u8BDD\u5934\u90E8\u8BFB\u53D6\u5931\u8D25");
      const expected = parseFirstEvent(decodeSessionFrames(view).text);
      assert(JSON.stringify(readSessionHead(row.file)) === JSON.stringify(expected), "\u9996\u5E27\u5FEB\u8DEF\u5F84\u4E0E\u5B8C\u6574\u7A97\u53E3\u4E0D\u4E00\u81F4");
    }
    return `${rows.length} \u4E2A\u771F\u5B9E\u4F1A\u8BDD\u9996\u4E8B\u4EF6\u9010\u5B57\u8282\u4E00\u81F4`;
  });
  check("\u4F1A\u8BDD\u626B\u63CF\u4E0D\u52A0\u8F7D\u6807\u9898\u6295\u5F71\uFF0C\u5206\u9875\u53EA\u8BFB\u53D6\u8FD4\u56DE\u884C", () => {
    projectionCache.clear();
    const rows = listSessions();
    if (rows.length === 0) skip("\u672C\u673A\u6CA1\u6709\u4F1A\u8BDD");
    assert(projectionCache.size === 0, "\u5143\u6570\u636E\u626B\u63CF\u63D0\u524D\u52A0\u8F7D\u4E86\u6807\u9898\u6295\u5F71");
    const page = sessionsPayload({ limit: 2 });
    const ids = new Set(page.items.map((row) => normalizeSessionId(row.id)));
    assert([...projectionCache.keys()].every((id) => ids.has(id)), "\u5206\u9875\u8BFB\u53D6\u4E86\u8FD4\u56DE\u884C\u4E4B\u5916\u7684\u6807\u9898\u6295\u5F71");
    for (const item of page.items) {
      assert(item.title === readProjection(item.id).title, "\u5206\u9875\u6807\u9898\u4E0E\u771F\u5B9E\u6295\u5F71\u4E0D\u7B26");
    }
    return `${rows.length} \u4E2A\u4F1A\u8BDD\u626B\u63CF\u672A\u8BFB\u53D6\u6807\u9898\uFF0C\u4EC5\u8FD4\u56DE ${page.items.length} \u6761\u65F6\u53D6\u6807\u9898`;
  });
  check("\u4EFB\u52A1 stage \u53EA\u5403\u7ED3\u6784\u5316\u5B57\u6BB5\uFF08\u542B\u505C\u6446\u542F\u53D1\u5F0F\u4E0E\u4E0D\u53EF\u5224\u5B9A\u5206\u652F\uFF09", () => {
    assert(taskStageOf.length === 2, `taskStageOf \u53EA\u80FD\u63A5\u6536 (task, ctx) \u4E24\u4E2A\u53C2\u6570\uFF0C\u5B9E\u9645 ${taskStageOf.length}`);
    const ctx = { liveCount: 1, now: 1e12, stallMs: STALL_MS };
    const oldAt = ctx.now - STALL_MS - 1;
    const cases = [
      [{ status: "completed", blockedBy: [], at: ctx.now }, 1, "review", "person"],
      [{ status: "in_progress", blockedBy: ["task-1"], at: ctx.now }, 1, "blocked", "agent"],
      [{ status: "pending", blockedBy: [], at: ctx.now }, 0, "queued", "none"],
      [{ status: "in_progress", blockedBy: [], at: ctx.now }, 1, "working", "agent"],
      [{ status: "in_progress", blockedBy: [], at: oldAt }, 0, "stalled", "unknown"],
      [{ status: "in_progress", blockedBy: [], at: oldAt }, 1, "working", "agent"],
      [{ status: "", blockedBy: [], at: ctx.now }, 1, "unknown", "unknown"]
    ];
    for (const [task, liveCount, stage, waitingOn] of cases) {
      const got = taskStageOf(task, { ...ctx, liveCount });
      assert(
        got.stage === stage && got.waitingOn === waitingOn,
        `${JSON.stringify(task)} @live=${liveCount} \u671F\u671B ${stage}/${waitingOn}\uFF0C\u5B9E\u9645 ${got.stage}/${got.waitingOn}`
      );
    }
    const blind = taskStageOf({ status: "in_progress", blockedBy: [], at: oldAt }, { ...ctx, liveCount: null });
    assert(blind.stage === "working", `liveCount \u672A\u77E5\u65F6\u4E0D\u5E94\u5224\u505C\u6446\uFF0C\u5B9E\u9645 ${blind.stage}`);
    assert(FIRST_SWEEP_DELAY_MS >= 6e5, `\u9996\u626B\u95F4\u9694\u5FC5\u987B \u2265600 \u79D2\uFF0C\u5B9E\u9645 ${FIRST_SWEEP_DELAY_MS}ms`);
    return `${cases.length} \u7C7B\u6620\u5C04\u901A\u8FC7\uFF1B\u6D3B\u8DC3\u6570\u672A\u77E5\u65F6\u4E0D\u5224\u505C\u6446\uFF1B\u9996\u626B ${FIRST_SWEEP_DELAY_MS / 1e3} \u79D2`;
  });
  check("\u5927\u6587\u4EF6\u5C3E\u90E8\u89E3\u7801\u4E0E\u5168\u91CF\u89E3\u7801\u9010\u5B57\u8282\u4E00\u81F4", () => {
    const target = biggestSession();
    if (!target) skip(`${DSH_HOME}/sessions \u4E0B\u6CA1\u6709\u4F1A\u8BDD`);
    if (target.bytes <= CHAT_TAIL_MIN_BYTES) skip(`\u6700\u5927\u7684\u4F1A\u8BDD\u53EA\u6709 ${target.bytes} B\uFF0C\u6839\u672C\u4E0D\u8D70\u5C3E\u90E8\u89E3\u7801`);
    let events = [];
    try {
      events = readSessionEvents(target.file);
    } catch (error) {
      skip(`\u6700\u5927\u7684\u4F1A\u8BDD\u6B64\u523B\u8BFB\u4E0D\u5168\uFF08${errorMessage(error)}\uFF09`);
    }
    const size = stampOf(target.file).size;
    const rounds = [];
    for (const limit of [1, 50, RECENT_MESSAGES]) {
      const tail = decodeSessionTail(target.file, limit, size);
      if (!tail) {
        if (limit === 1) throw new Error("\u8FDE limit=1 \u90FD\u89E3\u4E0D\u51FA\u6765\uFF08\u672B\u6761\u6D88\u606F\u79BB\u6587\u4EF6\u672B\u5C3E\u8D85\u8FC7 8 MB\uFF0C\u6216\u5C3E\u90E8\u5E27\u89E3\u4E0D\u5F00\uFF09");
        skip(`limit=${limit} \u65F6 8 MB \u5C3E\u90E8\u7A97\u53E3\u6512\u4E0D\u591F ${limit} \u6761\u6D88\u606F\uFF08chat \u4F1A\u56DE\u843D\u5168\u91CF\u8DEF\u5F84\uFF0C\u529F\u80FD\u4E0D\u53D7\u5F71\u54CD\uFF09`);
      }
      const fast = toMessages(tail.events, limit);
      const full = toMessages(events, limit);
      assert(
        JSON.stringify(fast) === JSON.stringify(full),
        `limit=${limit} \u65F6\u5C3E\u90E8\u89E3\u7801\u4E0E\u5168\u91CF\u4E0D\u4E00\u81F4\uFF08${fast.length} \u6761 / ${full.length} \u6761\uFF09`
      );
      rounds.push(`${limit}:${fast.length} \u6761`);
    }
    return `${target.bytes} B\uFF0C${rounds.join(" / ")} \u4E0E\u5168\u91CF\u9010\u5B57\u8282\u4E00\u81F4`;
  });
  check("state \u8F7D\u8377\u53EF\u6784\u9020", () => {
    const state = statePayload();
    assert(Array.isArray(state.roles) && Array.isArray(state.sessions), "roles / sessions \u4E0D\u662F\u6570\u7EC4");
    assert(Array.isArray(state.trend), "trend \u4E0D\u662F\u6570\u7EC4");
    assert(Number.isInteger(state.sessionsTotal) && state.sessionsTotal >= state.sessions.length, "sessionsTotal \u4E0D\u5BF9");
    assert(Array.isArray(state.byProviderModel), "byProviderModel \u4E0D\u662F\u6570\u7EC4");
    assert(typeof state.currency === "string" && state.currency !== "", "currency \u7F3A\u5931");
    assert(state.trend.length <= TREND_DAYS, `trend \u8D85\u8FC7 ${TREND_DAYS} \u5929`);
    return `${state.sessionsTotal} \u4E2A\u4F1A\u8BDD\uFF08\u5217\u8868 ${state.sessions.length}\uFF09/ ${state.roles.length} \u4E2A\u5C97\u4F4D / \u8D26\u672C${state.ledgerFound ? "\u5DF2\u627E\u5230" : "\u7F3A\u5931"}\uFF08${state.currency}\uFF0C${state.byProviderModel.length} \u4E2A provider:model\uFF0Ctrend ${state.trend.length} \u5929\uFF09`;
  });
  check("\u8BED\u8A00\u5206\u6BB5\u6309\u8EAB\u4EFD\u5206\u6D41\uFF08Lead \u4E2D\u6587 / teammate \u82F1\u6587 / \u5176\u4F59\u4E0D\u6CE8\u5165\uFF09", () => {
    const lead = sectionTextForMembership({ role: "lead" }, false);
    const mate = sectionTextForMembership({ role: "teammate" });
    const none = sectionTextForMembership(void 0);
    const other = sectionTextForMembership({ role: "spectator" });
    assert(lead === policyText(false) && lead.includes("\u7B80\u4F53\u4E2D\u6587"), "Lead \u5206\u652F\u6CA1\u6709\u62FF\u5230\u4E2D\u6587\u7B56\u7565\u6216\u7F3A\u5C11\u8BED\u8A00\u6761\u6B3E");
    assert(mate === TEAMMATE_LANGUAGE, "teammate \u5206\u652F\u6CA1\u6709\u62FF\u5230\u82F1\u6587\u8BED\u8A00\u6BB5");
    assert(/^[\x09\x0A\x0D\x20-\x7E]*$/.test(mate), "teammate \u8BED\u8A00\u6BB5\u542B\u975E ASCII \u5B57\u7B26");
    assert(!/[\u4e00-\u9fa5]/.test(mate), "teammate \u8BED\u8A00\u6BB5\u542B\u4E2D\u6587");
    assert(mate.includes("This overrides any other language instruction"), "teammate \u8BED\u8A00\u6BB5\u6CA1\u6709\u58F0\u660E\u8986\u76D6\u9884\u8BBE\u7684\u4E2D\u6587\u8981\u6C42");
    assert(none === "" && other === "", "\u975E\u672C\u961F\u8EAB\u4EFD\u4E0D\u8BE5\u88AB\u6CE8\u5165\u8BED\u8A00\u6BB5");
    return `Lead ${lead.length} \u5B57\u7B26\uFF08\u4E2D\u6587\uFF09/ teammate ${mate.length} \u5B57\u7B26\uFF08\u7EAF ASCII\uFF09/ \u65E0\u8EAB\u4EFD\u4E0E\u5176\u5B83\u89D2\u8272\u5747\u4E0D\u6CE8\u5165`;
  });
  check("\u5DE5\u5177\u4E0D\u53EF\u89C1\u7684 agent \u4E0D\u6CE8\u5165\u6D3E\u6D3B\u7B56\u7565\uFF08DSH 0.3.0-rc.3 chat \u9884\u8BBE allow \u767D\u540D\u5355\uFF09", () => {
    const scope = { marker: "agent-scope" };
    const visible = { get: (name2) => name2 === "codenow" ? { name: name2 } : void 0 };
    assert(toolVisibleToAgent(visible, scope) === true, "\u5DE5\u5177\u53EF\u89C1\u65F6\u88AB\u5224\u6210\u4E0D\u53EF\u89C1");
    assert(toolVisibleToAgent({ get: () => void 0 }, scope) === false, "\u5DE5\u5177\u88AB\u4F5C\u7528\u57DF\u767D\u540D\u5355\u6EE4\u6389\u65F6\u4ECD\u5224\u6210\u53EF\u89C1");
    assert(toolVisibleToAgent({ get: () => {
      throw new Error("ToolRegistryUnavailableError");
    } }, scope) === false, "\u4F5C\u7528\u57DF\u6CA1\u6709\u5DE5\u5177\u6839\u65F6\u6CA1\u6709\u515C\u4F4F");
    assert(toolVisibleToAgent(void 0, scope) === false, "\u62FF\u4E0D\u5230 tools \u670D\u52A1\u65F6\u6CA1\u6709\u6309\u4E0D\u53EF\u89C1\u5904\u7406");
    assert(policyTextFor({ agent: {}, scope }, { get: () => void 0 }) === "", "\u5DE5\u5177\u4E0D\u53EF\u89C1\u7684 agent \u4ECD\u62FF\u5230\u4E86\u6D3E\u6D3B\u7B56\u7565");
    assert(policyTextFor({ scope }, visible) === "", "\u6CA1\u6709 agent \u65F6\u4ECD\u6CE8\u5165\u4E86\u7B56\u7565");
    return "\u53EF\u89C1\u2192\u8D70\u8EAB\u4EFD\u5206\u6D41\uFF1B\u4E0D\u53EF\u89C1 / \u53D6\u4E0D\u5230\u5DE5\u5177\u6839 / \u65E0 tools \u670D\u52A1 / \u65E0 agent \u5747\u8FD4\u56DE\u7A7A\u4E32";
  });
  check("\u6D3E\u6D3B\u5F3A\u5EA6\u8DDF\u968F\u56E2\u961F\u534F\u4F5C\u5F00\u5173\uFF08\u5F00=\u5F3A\u5236 / \u5173=\u6309\u9700\uFF09", () => {
    const on = policyText(true);
    const off = policyText(false);
    assert(sectionTextForMembership({ role: "lead" }, true) === on, "Lead \u5206\u6BB5\u6CA1\u6709\u8DDF\u968F\u5F00\u5173\u6253\u5F00");
    assert(sectionTextForMembership({ role: "lead" }, false) === off, "Lead \u5206\u6BB5\u6CA1\u6709\u8DDF\u968F\u5F00\u5173\u5173\u95ED");
    assert(on.includes("**\u6D3E\u6D3B\uFF08\u5F3A\u5236\uFF09**") && on.includes("\u5FC5\u987B"), "\u5F00\u5173\u6253\u5F00\u65F6\u6CA1\u6709\u8981\u6C42\u5F3A\u5236\u6D3E\u6D3B");
    assert(!on.includes("\u5141\u8BB8\u96F6\u4E2A teammate"), "\u5F00\u5173\u6253\u5F00\u65F6\u8FD8\u7559\u7740\u300C\u5141\u8BB8\u96F6\u4E2A teammate\u300D");
    assert(off.includes("**\u6D3E\u6D3B\uFF08\u6309\u9700\uFF09**") && off.includes("\u5141\u8BB8\u96F6\u4E2A teammate"), "\u5F00\u5173\u5173\u95ED\u65F6\u6CA1\u6709\u653E\u5BBD\u4E3A\u6309\u9700");
    const strip = (text) => text.replace(DISPATCH_ON, "").replace(DISPATCH_OFF, "");
    assert(strip(on) === strip(off), "\u9664\u6D3E\u6D3B\u6BB5\u4EE5\u5916\u8FD8\u6709\u6587\u672C\u968F\u5F00\u5173\u53D8\u5316");
    assert(Math.abs(on.length - off.length) < 400, "\u4E24\u7248\u957F\u5EA6\u5DEE\u5F02\u8FC7\u5927\uFF0C\u8BF4\u660E\u5206\u53C9\u5931\u63A7");
    for (const id of ["frontend-design-engineer", "wechat-h5-engineer", "backend-engineer", "test-engineer", "modeling-engineer"]) {
      assert(on.includes(id) && off.includes(id), `\u8DEF\u7531\u8868\u7F3A ${id}`);
    }
    const mode = teamModeEnabled(void 0);
    assert(typeof mode.enabled === "boolean" && typeof mode.source === "string", "teamModeEnabled \u6CA1\u6709\u8FD4\u56DE\u53EF\u5224\u5B9A\u7ED3\u679C");
    return `\u5F00\u5173\u5F00 ${on.length} \u5B57\u7B26 / \u5F00\u5173\u5173 ${off.length} \u5B57\u7B26\uFF0C\u9664\u6D3E\u6D3B\u6BB5\u5916\u9010\u5B57\u76F8\u540C`;
  });
  check("\u6D3E\u6D3B\u901A\u9053\u6307\u5411\u5BBF\u4E3B\u771F\u5B9E\u63D0\u4F9B\u7684\u5DE5\u5177", () => {
    const policy = CODENOW_POLICY;
    assert(policy.includes("subagent"), "\u7B56\u7565\u6CA1\u6709\u63D0\u5230 subagent");
    assert(policy.includes("wait_agent") || policy.includes("send_message"), "\u7B56\u7565\u6CA1\u6709\u8BF4\u660E\u5982\u4F55\u7B49\u7ED3\u679C/\u8FFD\u95EE");
    for (const name2 of ["subagent", "subagent_fork", "team_task_create", "send_message"]) {
      assert(COORDINATION_TOOLS.test(name2), `\u534F\u8C03\u5DE5\u5177\u6B63\u5219\u6F0F\u4E86 ${name2}`);
    }
    const dispatch = policy.split("\n").find((line) => line.startsWith("**\u6D3E\u6D3B\uFF08\u9ED8\u8BA4\u5FC5\u987B\uFF09**")) ?? "";
    assert(dispatch.includes("subagent"), "\u6D3E\u6D3B\u9996\u9009\u901A\u9053\u4E0D\u662F subagent");
    const spawnAt = dispatch.indexOf("spawn_teammate");
    if (spawnAt >= 0) assert(spawnAt > dispatch.indexOf("subagent"), "\u6D3E\u6D3B\u9996\u9009\u901A\u9053\u4ECD\u5199\u7740 spawn_teammate");
  });
  check("\u9879\u76EE\u72B6\u6001\u6309 root \u9694\u79BB\u3001\u8FC1\u79FB\u5FC5\u987B\u663E\u5F0F\u3001\u574F\u6587\u4EF6\u4E0D\u731C", () => {
    const home = join10(tmpdir(), `cn-autonomy-${randomUUID2()}`);
    const legacyHome = join10(tmpdir(), `cn-autonomy-legacy-${randomUUID2()}`);
    const noRootHome = join10(tmpdir(), `cn-autonomy-noroot-${randomUUID2()}`);
    try {
      assert(storePath(home, "../escape") === null, "\u975E\u6CD5 root \u7ADF\u7136\u62FC\u51FA\u4E86\u8DEF\u5F84");
      const rootA = "session-a";
      const rootB = "session-b";
      writeState(home, rootA, emptyState(rootA));
      const a = readState(home, rootA).state;
      openProject(a, { objective: "A \u7684\u9879\u76EE", acceptance: ["a1"] });
      writeState(home, rootA, a);
      assert(readState(home, rootB).state.projects.length === 0, "B \u8BFB\u5230\u4E86 A \u7684\u9879\u76EE\uFF08root \u6CA1\u9694\u79BB\uFF09");
      assert(readState(home, rootA).state.projects.length === 1, "A \u7684\u9879\u76EE\u6CA1\u843D\u76D8");
      writeState(home, rootB, emptyState(rootB));
      writeFileSync3(storePath(home, rootB), '{"version":99}', "utf8");
      assert(readState(home, rootB).problem === "unsupported-version:99", "\u672A\u77E5\u7248\u672C\u6CA1\u62A5\u51FA\u6765");
      writeFileSync3(storePath(home, rootB), "not json", "utf8");
      assert(String(readState(home, rootB).problem).startsWith("parse-error"), "\u574F JSON \u6CA1\u88AB\u8BC6\u522B");
      mkdirSync4(dirname6(legacyStorePath(legacyHome)), { recursive: true });
      writeFileSync3(legacyStorePath(legacyHome), JSON.stringify({
        version: 1,
        rootSessionId: "session-old",
        stop: null,
        projects: [{ id: "p1", objective: "\u65E7\u9879\u76EE", acceptance: ["\u65E7\u9A8C\u6536"], tasks: [], questions: [], verifications: [], continuation: null }],
        deliveries: [{ key: "c1:5", childId: "c1", seq: 5 }]
      }), "utf8");
      assert(readState(legacyHome, "session-old").problem === "legacy-migration-required", "\u8BFB\u53D6\u65F6\u4E0D\u8BE5\u9690\u5F0F\u8FC1\u79FB");
      const migrated = migrateLegacy(legacyHome, "session-old");
      assert(migrated.migrated === true && migrated.problem === null, `\u663E\u5F0F\u8FC1\u79FB\u5931\u8D25\uFF1A${migrated.problem}`);
      const after = readState(legacyHome, "session-old").state;
      assert(after.projects[0].acceptance[0].text === "\u65E7\u9A8C\u6536", "\u9A8C\u6536\u6761\u76EE\u6CA1\u8F6C\u6210 {text,evidence}");
      assert(Object.keys(after.deliveries).length === 1, "\u65E7\u6295\u9012\u8BB0\u5F55\u6CA1\u8F6C\u6210\u5BF9\u8C61\u8868");
      mkdirSync4(dirname6(legacyStorePath(noRootHome)), { recursive: true });
      writeFileSync3(legacyStorePath(noRootHome), JSON.stringify({ version: 1, projects: [], deliveries: [] }), "utf8");
      const refused = migrateLegacy(noRootHome, "session-new");
      assert(refused.migrated === false && refused.problem === "legacy-owner-unverified", "\u6CA1\u6709\u5F52\u5C5E\u7684\u65E7\u6587\u4EF6\u88AB\u5F3A\u884C\u8FC1\u79FB");
      assert(existsSync5(legacyStorePath(noRootHome)), "\u88AB\u62D2\u7EDD\u7684\u65E7\u6587\u4EF6\u88AB\u5220\u4E86");
      return "root \u9694\u79BB\u3001\u672A\u77E5\u7248\u672C\u3001\u574F JSON\u3001\u663E\u5F0F\u8FC1\u79FB\u3001\u65E0\u5F52\u5C5E\u62D2\u7EDD\uFF0C\u5168\u90E8\u6309\u9884\u671F";
    } finally {
      try {
        rmSync2(home, { recursive: true, force: true });
      } catch {
      }
      try {
        rmSync2(legacyHome, { recursive: true, force: true });
      } catch {
      }
      try {
        rmSync2(noRootHome, { recursive: true, force: true });
      } catch {
      }
    }
  });
  check("\u81EA\u52A8\u63A5\u7EED\u53EA\u8BA4 turn/end\u3001\u65E9\u4E8E\u767B\u8BB0\u7684\u7ED3\u679C\u6807 lateBind \u4E0D\u4E22\u3001\u5FC5\u987B\u80FD\u5BF9\u56DE\u4EFB\u52A1", () => {
    const state = emptyState("session-1");
    const project = openProject(state, { objective: "\u9A8C\u8BC1\u63A5\u7EED\u5224\u5B9A", acceptance: ["\u771F\u5B9E\u901A\u8FC7"] });
    const task = upsertTask(project, { id: "t1", title: "\u5B50\u4EFB\u52A1", owner: "backend-engineer", ownerSessionId: "session-owner", status: "in_progress", childSessionId: "session-c1" });
    const taskOfChild = (child2) => child2.id === task.childSessionId ? "t1" : null;
    const child = { id: "session-c1", lastSeq: 7, tailType: "turn/end", lastEventAt: new Date(Date.now() + 1e3).toISOString() };
    const base = { state, project, children: [child], leadTurnIdle: true, taskOfChild };
    const first = decideContinuation(base);
    assert(first.deliver === true && first.taskId === "t1", "\u6709\u672A\u5904\u7406\u7684 turn/end \u5374\u6CA1\u5524\u9192\u6216\u6CA1\u5BF9\u56DE\u4EFB\u52A1");
    assert(String(first.key).includes(":session-c1:"), `\u6295\u9012\u952E\u6CA1\u5E26\u5F52\u4E00\u5316\u5B50\u4F1A\u8BDD id\uFF1A${first.key}`);
    const late = decideContinuation({ ...base, children: [{ ...child, lastEventAt: "2020-01-01T00:00:00Z" }] });
    assert(late.deliver === true && late.lateBind === true, `\u767B\u8BB0\u4E4B\u524D\u7684\u7ED3\u679C\u88AB\u4E22\u6389\u6216\u6CA1\u6807 lateBind\uFF1A${JSON.stringify({ deliver: late.deliver, lateBind: late.lateBind })}`);
    assert(decideContinuation({ ...base, children: [{ ...child, tailType: "session/end-seed" }] }).deliver === false, "session/end-seed \u88AB\u5F53\u6210\u5B8C\u6210\u4FE1\u53F7");
    assert(decideContinuation({ ...base, taskOfChild: () => null }).reason === "unmapped-child", "\u5BF9\u4E0D\u56DE\u4EFB\u52A1\u7684\u5B50\u4F1A\u8BDD\u4ECD\u7136\u6295\u9012");
    markDelivery(state, first, "sent", null);
    assert(decideContinuation(base).deliver === false, "\u540C\u4E00\u4E2A seq \u88AB\u91CD\u590D\u5524\u9192");
    assert(state.deliveries[first.key]?.status === "sent", "\u6295\u9012\u72B6\u6001\u6CA1\u843D\u8FDB\u72B6\u6001\u8868");
    assert(decideContinuation({ ...base, leadTurnIdle: false }).reason === "lead-busy", "Lead \u6B63\u5728\u8DD1\u65F6\u4ECD\u7136\u5524\u9192");
    assert(decideContinuation({ ...base, project: null }).reason === "no-open-project", "\u6CA1\u6709\u9879\u76EE\u65F6\u4ECD\u7136\u5524\u9192");
    addQuestion(project, { taskId: "t1", kind: "business", question: "\u7F3A\u53E3\u5F84" });
    const blocked = decideContinuation({ ...base, children: [{ ...child, lastSeq: 8 }] });
    assert(blocked.deliver === false && blocked.reason === "tasks-blocked", `\u4EFB\u52A1\u7EA7\u672A\u7B54\u95EE\u9898\u6CA1\u6321\u4F4F\u63A5\u7EED\uFF1A`);
    answerQuestion(project, { questionId: project.questions[0].id, answer: "\u6309 123" });
    setStop(state, { reason: "\u7528\u6237\u53EB\u505C" });
    assert(decideContinuation({ ...base, children: [{ ...child, lastSeq: 9 }] }).reason === "stopped", "\u53EB\u505C\u540E\u4ECD\u7136\u5524\u9192");
    const kept = upsertTask(project, { id: task.id, title: "\u66F4\u65B0\u4EFB\u52A1" });
    assert(kept.childSessionId === child.id, "\u7701\u7565\u5B50\u4F1A\u8BDD\u5B57\u6BB5\u65F6\u4E0D\u5E94\u4E22\u5931\u7ED1\u5B9A");
    const cleared = upsertTask(project, { id: task.id, childSessionId: null, ownerSessionId: null });
    assert(cleared.childSessionId === null && cleared.ownerSessionId === null, "\u89E3\u7ED1\u540E\u4ECD\u7136\u4FDD\u7559\u65E7\u6210\u5458");
    return "\u5DF2\u9A8C\u8BC1 turn/end\u3001\u8FDF\u7ED1\u5B9A\u3001\u53BB\u91CD\u3001\u963B\u585E\u3001\u505C\u6B62\u548C\u663E\u5F0F\u89E3\u7ED1";
  });
  check("\u6295\u9012\u6062\u590D\u53EA\u91CD\u8BD5\u8BE5\u91CD\u8BD5\u7684\uFF08\u9000\u907F\u3001\u4E0A\u9650\u3001\u72B6\u6001\u673A\uFF09", () => {
    const nowMs = Date.now();
    const base = { key: "r:c:5", messageId: "m1", attempts: 1, text: "n" };
    const stale = { ...base, status: "sending", at: new Date(nowMs - 12e4).toISOString() + "#9" };
    const fresh = { ...base, status: "sending", at: new Date(nowMs - 1e3).toISOString() + "#9" };
    if (!deliveryNeedsRetry(stale, nowMs)) throw new Error("sending \u8D85\u8FC7\u7A97\u53E3\u5E94\u91CD\u8BD5");
    if (deliveryNeedsRetry(fresh, nowMs)) throw new Error("sending \u521A\u53D1\u51FA\u4E0D\u8BE5\u91CD\u8BD5");
    if (!deliveryNeedsRetry({ ...base, status: "unknown", retryAt: new Date(nowMs - 1).toISOString() }, nowMs)) throw new Error("\u9000\u907F\u5230\u671F\u5E94\u91CD\u8BD5");
    if (deliveryNeedsRetry({ ...base, status: "unknown", retryAt: new Date(nowMs + 6e4).toISOString() }, nowMs)) throw new Error("\u9000\u907F\u672A\u5230\u4E0D\u8BE5\u91CD\u8BD5");
    if (deliveryNeedsRetry({ ...base, attempts: 3, status: "unknown" }, nowMs)) throw new Error("\u8DD1\u6EE1\u4E0A\u9650\u4E0D\u8BE5\u91CD\u8BD5");
    if (deliveryNeedsRetry({ ...base, status: "sent" }, nowMs)) throw new Error("sent \u4E0D\u8BE5\u91CD\u8BD5");
    if (deliveryNeedsRetry({ ...base, status: "consumed" }, nowMs)) throw new Error("consumed \u4E0D\u8BE5\u91CD\u8BD5");
    if (deliveryNeedsRetry({ key: "k", status: "unknown" }, nowMs)) throw new Error("\u6CA1\u6709 messageId \u4E0D\u8BE5\u91CD\u8BD5");
    const st = emptyState("r");
    const row = markDelivery(st, { ...base, text: "\u6B63\u6587" }, "sending", null);
    if (row.attempts !== 1 || row.text !== "\u6B63\u6587") throw new Error("sending \u5E94\u8BB0\u5C1D\u8BD5\u4E0E\u6B63\u6587");
    markDelivery(st, { ...base }, "sent", null);
    const again = markDelivery(st, { ...base }, "sending", null);
    if (again.attempts !== 2 || again.messageId !== "m1") throw new Error("\u91CD\u8BD5\u5E94\u590D\u7528 messageId \u5E76\u7D2F\u52A0\u5C1D\u8BD5");
    return "sending/unknown/sent/consumed 8 \u79CD\u7EC4\u5408\uFF0C\u91CD\u8BD5\u590D\u7528\u540C\u4E00 messageId";
  });
  check("\u4EA4\u4ED8\u95E8\u7981\u9010\u6761\u53EF\u62D2\u3001\u590D\u6838\u4E0D\u53EF\u4F2A\u9020\u3001\u4EA7\u7269\u53D8\u4E86\u65E7\u590D\u6838\u5931\u6548", () => {
    const dir = join10(tmpdir(), `cn-gate-${randomUUID2()}`);
    try {
      mkdirSync4(dir, { recursive: true });
      const artifact = join10(dir, "out.glb");
      writeFileSync3(artifact, "glTF-v1", "utf8");
      const state = emptyState("session-2");
      const project = openProject(state, { objective: "\u95E8\u7981", acceptance: ["\u9A8C\u6536\u4E00"] });
      let blockers = deliverBlockers(project, state);
      assert(blockers.some((row) => row.includes("\u6CA1\u6709\u4EFB\u4F55\u4EFB\u52A1")), "\u6CA1\u6709\u4EFB\u52A1\u65F6\u95E8\u7981\u6CA1\u62E6\u4F4F");
      assert(blockers.some((row) => row.includes("\u7F3A\u8BC1\u636E")), "\u9A8C\u6536\u7F3A\u8BC1\u636E\u65F6\u95E8\u7981\u6CA1\u62E6\u4F4F");
      const task = upsertTask(project, { id: "t1", title: "x", owner: "backend-engineer", ownerSessionId: "session-owner", status: "in_progress", artifacts: [artifact] });
      refreshArtifacts(project);
      assert(String(task.artifactStamp).startsWith("sha256:"), `\u4EA7\u7269\u7248\u672C\u6CA1\u6309\u5185\u5BB9\u7B97\uFF1A${task.artifactStamp}`);
      assert(deliverBlockers(project, state).some((row) => row.includes("\u672A\u901A\u8FC7\u590D\u6838")), "\u672A\u590D\u6838\u5C31\u5141\u8BB8\u4EA4\u4ED8");
      const rej = (fn) => {
        try {
          fn();
          return "";
        } catch (error) {
          return errorMessage(error);
        }
      };
      const stamp = task.artifactStamp;
      const ok = { taskId: "t1", reviewer: "code-quality-reviewer", verdict: "pass", evidence: "\u771F\u5B9E\u8DD1\u8FC7", artifactStamp: stamp, source: "team-tool", reviewerSessionId: "session-rev", callId: "call-1" };
      assert(rej(() => recordVerification(project, { ...ok, taskId: "t9" })) === "unknown-task", "\u672A\u77E5\u4EFB\u52A1\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, reviewer: "backend-engineer" })) === "reviewer-cannot-be-owner", "\u81EA\u8BC1\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, reviewer: "" })) === "reviewer-required", "\u7A7A\u590D\u6838\u8005\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, verdict: "ok" })) === "verdict-invalid:ok", "\u975E\u6CD5 verdict \u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, source: void 0 })) === "reviewer-provenance-required", "\u7F3A\u5C11\u8C03\u7528\u6765\u6E90\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, reviewerSessionId: "session-owner" })) === "reviewer-cannot-be-owner", "\u590D\u6838\u8005\u4E0E\u6267\u884C\u8005\u540C\u4F1A\u8BDD\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, artifactStamp: "" })) === "artifact-stamp-required", "\u7F3A\u7248\u672C\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, artifactStamp: "sha256:stale" })).startsWith("stale-artifact-stamp"), "\u65E7\u7248\u672C\u6CA1\u6709\u88AB\u62E6\u4F4F");
      assert(rej(() => recordVerification(project, { ...ok, evidence: "  " })) === "evidence-required", "\u7A7A\u8BC1\u636E\u6CA1\u6709\u88AB\u62E6\u4F4F");
      recordVerification(project, ok);
      const record = project.tasks.find((row) => row.id === "t1").verification;
      assert(record.verdict === "pass" && record.reviewerSessionId === "session-rev" && record.callId === "call-1", "\u590D\u6838\u6765\u6E90\u6CA1\u6709\u8BB0\u8FDB\u8BB0\u5F55");
      blockers = deliverBlockers(project, state);
      assert(blockers.length === 1 && blockers[0].includes("\u7F3A\u8BC1\u636E"), `\u590D\u6838\u8FC7\u540E\u5E94\u53EA\u5269\u9A8C\u6536\u7F3A\u8BC1\u636E\uFF0C\u5B9E\u9645\uFF1A${blockers.join("\uFF1B")}`);
      project.acceptance[0].evidence = "\u5BFC\u51FA\u6587\u4EF6 123 B";
      assert(deliverBlockers(project, state).length === 0, `\u9A8C\u6536\u8BC1\u636E\u8865\u9F50\u540E\u95E8\u7981\u4ECD\u62E6\uFF1A${deliverBlockers(project, state).join("\uFF1B")}`);
      writeFileSync3(artifact, "glTF-v2-\u5185\u5BB9\u53D8\u4E86", "utf8");
      refreshArtifacts(project);
      const after = project.tasks.find((row) => row.id === "t1");
      assert(after.artifactStamp !== stamp, "\u540C\u8DEF\u5F84\u6539\u5185\u5BB9\u540E\u4EA7\u7269\u7248\u672C\u6CA1\u53D8");
      assert(after.status === "rework", `\u4EA7\u7269\u53D8\u4E86\u4EFB\u52A1\u72B6\u6001\u6CA1\u9000\u56DE\u8FD4\u5DE5\uFF1A${after.status}`);
      const stale = deliverBlockers(project, state);
      assert(stale.some((row) => row.includes("\u672A\u901A\u8FC7\u590D\u6838") || row.includes("\u590D\u6838\u65E9\u4E8E\u5F53\u524D\u4EA7\u7269")), `\u4EA7\u7269\u53D8\u4E86\u65E7\u590D\u6838\u6CA1\u6709\u5931\u6548\uFF1A${stale.join("\uFF1B")}`);
      return "\u672A\u77E5\u4EFB\u52A1 / \u81EA\u8BC1 / \u7A7A\u590D\u6838\u8005 / \u975E\u6CD5 verdict / \u7F3A\u6765\u6E90 / \u540C\u4F1A\u8BDD / \u7F3A\u7248\u672C / \u65E7\u7248\u672C / \u7A7A\u8BC1\u636E / \u4EA7\u7269\u53D8\u66F4\uFF0C\u5341\u79CD\u90FD\u62E6\u4F4F";
    } finally {
      try {
        rmSync2(dir, { recursive: true, force: true });
      } catch {
      }
    }
  });
  check("\u6309 subagent \u6765\u6E90\u8BC6\u522B\u771F\u5B9E\u5B50\u4F1A\u8BDD\u4E0E\u6839\u4F1A\u8BDD", () => {
    const rows = listSessions();
    let child = null;
    let parentId = "";
    for (const row of rows) {
      const parent = teamParent(row);
      if (parent && resolveRootSession(parent) === parent) {
        child = row;
        parentId = parent;
        break;
      }
    }
    if (!child) return skip("\u78C1\u76D8\u4E0A\u6B64\u523B\u6CA1\u6709\u6D3E\u751F\u5B50\u4F1A\u8BDD");
    const childId = normalizeSessionId(child.id);
    const asChild = memberOfAgent({ session: { id: childId } });
    assert(asChild?.role === "teammate", `\u5B50\u4F1A\u8BDD\u6CA1\u88AB\u5224\u6210 teammate\uFF1A${asChild?.role}`);
    assert(asChild?.rootSessionId === parentId, `\u5B50\u4F1A\u8BDD\u7684 root \u4E0D\u5BF9\uFF1A${asChild?.rootSessionId} != ${parentId}`);
    assert(asChild?.name === readSubagentName(parentId, childId), "\u5B50\u4F1A\u8BDD\u540D\u5B57\u4E0E\u540D\u518C\u4E0D\u4E00\u81F4");
    const asLead = memberOfAgent({ session: { id: parentId } });
    assert(asLead?.role === "lead", `\u6839\u4F1A\u8BDD\u6CA1\u88AB\u5224\u6210 lead\uFF1A${asLead?.role}`);
    assert(asLead?.rootSessionId === parentId, "\u6839\u4F1A\u8BDD\u7684 root \u4E0D\u662F\u81EA\u5DF1");
    assert(memberRecordOf(parentId, childId)?.role === "teammate", "memberRecordOf \u6CA1\u8BA4\u51FA\u771F\u5B50\u4F1A\u8BDD");
    assert(memberRecordOf(parentId, "not-a-child-of-this-root") === null, "memberRecordOf \u628A\u964C\u751F\u4F1A\u8BDD\u8BA4\u6210\u6210\u5458");
    assert(memberOfAgent({ session: { id: "deadbeef-0000-0000-0000-000000000000" } }) === null, "\u78C1\u76D8\u4E0A\u4E0D\u5B58\u5728\u7684\u4F1A\u8BDD\u88AB\u731C\u6210\u4E86 lead");
    return `\u771F\u5B9E\u5B50\u4F1A\u8BDD ${childId} \u2192 teammate\uFF08root=${parentId}\uFF0Cname=${asChild.name || "\uFF08\u6295\u5F71\u7F3A label\uFF09"}\uFF09/ \u6839\u4F1A\u8BDD \u2192 lead`;
  });
  check("\u6709\u6765\u6E90\u7684\u666E\u901A\u5206\u652F\u4E0D\u7EE7\u627F\u56E2\u961F\u9879\u76EE\u3001\u4EFB\u52A1\u6216\u56DE\u6536\u8D44\u683C", () => {
    const forks = listSessions().filter((row) => row.parentSession && row.origin !== "subagent");
    if (!forks.length) return skip("\u6CA1\u6709\u5E26\u6765\u6E90\u7684\u666E\u901A\u5206\u652F");
    const scanned = new Set(scanChildSessions().map((row) => row.id));
    for (const row of forks) {
      assert(resolveRootSession(row.id) === rootOf(row.id), "\u5206\u652F\u9519\u8BEF\u7EE7\u627F\u4E86\u6765\u6E90\u9879\u76EE");
      assert(!memberRecordOf(row.parentSession, row.id), "\u666E\u901A\u5206\u652F\u88AB\u7ED1\u5B9A\u4E3A\u56E2\u961F\u6210\u5458");
      assert(!scanned.has(normalizeSessionId(row.id)), "\u666E\u901A\u5206\u652F\u8FDB\u5165\u4E86\u56DE\u6536\u626B\u63CF");
    }
    return `\u5DF2\u6838\u5BF9 ${forks.length} \u4E2A\u771F\u5B9E\u5206\u652F`;
  });
  check("RPC \u8BA4\u8BC1\u517C\u5BB9\u65B0\u7248 Peer \u4E0E rc.5 \u51C6\u5165\uFF0C\u672A\u77E5\u80FD\u529B\u4E0D\u653E\u884C", () => {
    const owner = { principal: { kind: "owner" } };
    const mustNotAdmit = { admit: () => {
      throw new Error("\u5DF2\u8BA4\u8BC1 Peer \u4E0D\u5E94\u518D\u6B21\u51C6\u5165");
    } };
    assert(rpcRequestRejection(mustNotAdmit, {}, owner) === null, "\u65B0\u7248 owner Peer \u672A\u653E\u884C");
    assert(rpcRequestRejection({}, {}, { principal: {} }) === 403, "\u975E owner Peer \u88AB\u653E\u884C");
    assert(rpcRequestRejection({ admit: () => ({ peer: owner }) }, {}) === null, "rc.5 owner \u51C6\u5165\u5931\u8D25");
    for (const rejection of [401, 403, 503]) {
      assert(rpcRequestRejection({ admit: () => ({ rejection }) }, {}) === rejection, `\u51C6\u5165\u62D2\u7EDD ${rejection} \u88AB\u541E\u6389`);
    }
    assert(rpcRequestRejection({}, {}) === 503, "\u7F3A\u5C11\u8BA4\u8BC1\u80FD\u529B\u65F6\u88AB\u653E\u884C");
    assert(rpcRequestRejection({ admit: () => ({}) }, {}) === 403, "\u7F3A\u5C11\u8EAB\u4EFD\u65F6\u88AB\u653E\u884C");
    const failure = fail("unknown-session", "\u4F1A\u8BDD\u4E0D\u5B58\u5728");
    assert(failure.ok === false && failure.error.code === "unknown-session" && failure.error.message === "\u4F1A\u8BDD\u4E0D\u5B58\u5728", "RPC \u5931\u8D25\u8BED\u4E49\u88AB\u6539\u53D8");
    assert(failure.error.details && !Array.isArray(failure.error.details) && typeof failure.error.details === "object", "RPC \u5931\u8D25\u7F3A\u5C11\u5BBF\u4E3B\u8981\u6C42\u7684 details");
    return "\u5DF2\u8BA4\u8BC1\u8EAB\u4EFD / rc.5 \u51C6\u5165 / 401\u3001403\u3001503 / \u672A\u77E5\u80FD\u529B / \u9519\u8BEF\u4FE1\u5C01\u5747\u7B26\u5408\u5951\u7EA6";
  });
  check("\u5BBF\u4E3B\u7248\u672C\u517C\u5BB9\uFF1A\u6295\u5F71\u5F62\u72B6\u65E0\u5173\u89E3\u6790 + \u80FD\u529B\u63A2\u6D4B", () => {
    const rows = { title: { val: "\u6807\u9898A" }, modelSelection: { val: { lastUsed: { model: "m1" } } } };
    const shapes = [
      ["v7", { version: 7, record: { rows } }],
      ["v9", { version: 9, record: { rows } }],
      ["legacy", { title: "\u6807\u9898A", model: "m1" }]
    ];
    for (const [name2, raw] of shapes) {
      const got = projectionValue(raw);
      assert(got.title === "\u6807\u9898A" && got.model === "m1", name2 + " \u5F62\u72B6\u89E3\u6790\u4E0D\u7B26\uFF1A" + JSON.stringify(got));
    }
    const selection = { pending: { model: "deepseek-flash" }, lastUsed: { model: "deepseek-v4-pro" } };
    assert(projectionValue({ rows: { modelSelection: { val: selection } } }).model === selection.pending.model, "\u5207\u6362\u540E\u7684\u6A21\u578B\u88AB\u65E7\u503C\u8986\u76D6");
    const empty = projectionValue({});
    assert(empty.title === "" && empty.model === "", "\u7A7A\u6295\u5F71\u5E94\u8FD4\u56DE\u7A7A\u4E32\u800C\u4E0D\u662F\u731C\u503C");
    const caps = hostCapabilities();
    assert(typeof caps.teams.isEnabled === "boolean" && typeof caps.agents.list === "boolean", "\u80FD\u529B\u5FEB\u7167\u7C7B\u578B\u4E0D\u5BF9");
    assert(Array.isArray(caps.missing), "\u80FD\u529B\u5FEB\u7167\u7F3A missing \u5217\u8868");
    return "\u6295\u5F71 v7/v9/\u65E7\u7248\u4E09\u79CD\u5F62\u72B6\u4E00\u81F4\uFF1B\u5F53\u524D\u7F3A\u9879 " + caps.missing.length + "\uFF08" + (caps.missing.join(",") || "\u65E0") + "\uFF09";
  });
  for (const result of results) {
    const tag = result.state === "ok" ? "ok  " : result.state === "skip" ? "skip" : "FAIL";
    console.log(`${tag} ${result.label}${result.detail ? ` \u2014 ${result.detail}` : ""}`);
  }
  for (const line of unverified) console.log(line);
  const passed = results.filter((result) => result.state === "ok").length;
  const skipped = results.filter((result) => result.state === "skip").length;
  const failed = results.filter((result) => result.state === "fail").length;
  console.log(`codenow \u81EA\u68C0\uFF1A${passed} \u901A\u8FC7 / ${skipped} \u8DF3\u8FC7 / ${failed} \u5931\u8D25\uFF08home=${DSH_HOME}\uFF09`);
  return failed;
}

// src/host/main.ts
import { pathToFileURL } from "node:url";
var name = "codenow";
var inject = ["connection", "webServer"];
if (!invokedDirectly()) trace(`module evaluated from ${HERE}`);
async function apply(ctx) {
  trace("apply start");
  try {
    const skills = installBundledSkills();
    if (skills.installed.length > 0) trace(`setup skills installed: ${skills.installed.join(", ")}`);
  } catch (error) {
    trace(`setup skills install FAILED: ${errorMessage(error)}`);
  }
  const routeHandler = async (req, res, peer) => {
    const url = new URL(req.url ?? "/", "http://dsh.internal");
    const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : "";
    if (!ENDPOINT_PATTERN.test(endpoint)) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    const rejection = rpcRequestRejection(ctx.connection, req, peer);
    if (rejection !== void 0 && rejection !== null) {
      res.writeHead(rejection);
      res.end(rejection === 401 ? "unauthorized" : rejection === 503 ? "authentication unavailable" : "forbidden");
      return;
    }
    if (String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      res.writeHead(415);
      res.end();
      return;
    }
    let message;
    try {
      message = JSON.parse(await readBody(req));
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (message?.type !== "client-request" || typeof message?.rpcId !== "string" || message?.method !== endpoint) {
      res.writeHead(400);
      res.end();
      return;
    }
    const rpcId = message.rpcId;
    const result = await handle(endpoint, message?.payload);
    jsonResponse(res, 200, { type: "server-response", rpcId, result });
  };
  try {
    ctx.effect(() => ctx.webServer.register({ kind: "prefix", path: RPC_PREFIX, auth: "required", handler: routeHandler }), "codenow.route");
    trace(`route registered on ${RPC_PREFIX}`);
  } catch (error) {
    trace(`route register FAILED: ${error?.stack ?? error}`);
  }
  try {
    ctx.effect(() => {
      const run = () => {
        try {
          sweepFinishedChildren();
        } catch (error) {
          trace("sweep FAILED: " + errorMessage(error));
        }
      };
      let timer = null;
      const firstRun = () => {
        trace("sweep first run");
        run();
        timer = setInterval(run, SWEEP_INTERVAL_MS);
        if (typeof timer.unref === "function") timer.unref();
      };
      const first = setTimeout(firstRun, FIRST_SWEEP_DELAY_MS);
      if (typeof first.unref === "function") first.unref();
      trace("sweep timer armed (" + SWEEP_INTERVAL_MS / 1e3 + "s) first=" + FIRST_SWEEP_DELAY_MS / 1e3 + "s");
      return () => {
        clearTimeout(first);
        if (timer !== null) clearInterval(timer);
      };
    }, "codenow.sweep");
    ctx.inject(["tools"], (toolCtx) => {
      toolCtx.effect(() => toolCtx.tools.register(TOOL_DEFINITION), "codenow.tool");
      trace("tool registered");
    });
  } catch (error) {
    trace(`tool inject FAILED: ${error?.stack ?? error}`);
  }
  try {
    ctx.inject(["agents", "agentTeams"], (teamCtx) => {
      teamCtx.effect(() => {
        setTeamCtx(teamCtx);
        return () => {
          if (TEAM_CTX === teamCtx) setTeamCtx(null);
          memberCache.clear();
        };
      }, "codenow.team");
      trace("team services ready");
      const caps = hostCapabilities();
      trace("host caps teams.isEnabled=" + (caps.teams.isEnabled ? 1 : 0) + " tryMembership=" + (caps.teams.tryMembership ? 1 : 0) + " listMembers=" + (caps.teams.listMembers ? 1 : 0) + " missing=" + (caps.missing.join(",") || "-"));
    });
  } catch (error) {
    trace(`team inject FAILED: ${error?.stack ?? error}`);
  }
  try {
    ctx.effect(() => startAutonomy(), "codenow.autonomy");
    trace("autonomy armed");
  } catch (error) {
    trace(`autonomy start FAILED: ${errorMessage(error)}`);
  }
  try {
    ctx.inject(["systemPrompt", "tools"], (promptCtx) => {
      promptCtx.effect(
        () => promptCtx.systemPrompt.section({
          name: "codenow:multi-agent",
          order: 3251,
          interpolate: false,
          text: (context) => policyTextFor(context, promptCtx.tools)
        }),
        "codenow: multi-agent policy"
      );
      trace("system prompt section registered");
    });
  } catch (error) {
    trace(`systemPrompt inject FAILED: ${error?.stack ?? error}`);
  }
}
var main_default = { name, inject, apply };
function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(entry).href === import.meta.url;
  } catch {
    return false;
  }
}
if (invokedDirectly()) process.exitCode = selfCheck() === 0 ? 0 : 1;
export {
  apply,
  main_default as default,
  inject,
  invokedDirectly,
  name
};
