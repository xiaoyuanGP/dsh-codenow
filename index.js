// src/host/constants.ts
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var moduleDir = dirname(fileURLToPath(import.meta.url));
var HERE = existsSync(join(moduleDir, "assets", "roles")) ? moduleDir : dirname(dirname(moduleDir));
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
import { appendFileSync, copyFileSync, mkdirSync } from "node:fs";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname as dirname2, join as join2 } from "node:path";
var tryOr = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
var sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
var dirEntries = (dir) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
var trace = (line) => tryOr(() => appendFileSync(BOOT_LOG, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`), void 0);
var fail = (code, message) => ({ ok: false, error: { code, message, details: {} } });
var errorMessage = (error) => String(error?.message ?? error);
var pad2 = (value) => String(value).padStart(2, "0");
var dayStamp = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
};
var dayStartOf = (stamp) => {
  const hit = /^(\d{4})(\d{2})(\d{2})$/.exec(String(stamp));
  if (!hit) return null;
  const [y, m, day] = hit.slice(1).map(Number);
  const d = /* @__PURE__ */ new Date(0);
  d.setFullYear(y, m - 1, day);
  d.setHours(0, 0, 0, 0);
  return d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day ? d.getTime() : null;
};
var hashFile = (file) => tryOr(() => sha256(readFileSync(file)).slice(0, 16), "");
var listDirs = (dir) => tryOr(() => dirEntries(dir).map((d) => d.name), []);
var readJsonFile = (file) => tryOr(() => JSON.parse(readFileSync(file, "utf8")), null);
var writeJsonFile = (file, value) => {
  mkdirSync(dirname2(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
};
var copyTree = (from, to) => {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const src = join2(from, e.name);
    const dest = join2(to, e.name);
    if (e.isDirectory()) copyTree(src, dest);
    else if (e.isFile()) copyFileSync(src, dest);
  }
};
var entriesOf = (o) => Object.entries(o ?? {});
var valuesOf = (o) => Object.values(o ?? {});

// src/host/roles.ts
import { existsSync as existsSync2, readFileSync as readFileSync2, readdirSync as readdirSync2, statSync } from "node:fs";
import { join as join3 } from "node:path";
function parseRole(file) {
  const raw = readFileSync2(file, "utf8");
  const split = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const front = split ? split[1] : "";
  const scalar = (key) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front)?.[1].trim() ?? "";
  const list = (key) => {
    const hit = new RegExp(`^\\s*${key}:\\s*\\r?\\n((?:\\s+-\\s*.+\\r?\\n?)+)`, "m").exec(front);
    return (hit?.[1] ?? "").split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
  };
  return {
    id: scalar("role_id") || file.split(/[\\/]/).pop().replace(/\.md$/i, ""),
    displayName: scalar("display_name") || scalar("role_id"),
    ...{ level: scalar("level"), version: scalar("role_version"), summary: scalar("summary") },
    ...{ canHandoffTo: list("can_handoff_to"), canReceiveFrom: list("can_receive_from") },
    ...{ body: (split ? split[2] : raw).trim(), file }
  };
}
function listRoles() {
  if (!existsSync2(ROLES_DIR)) return [];
  const files = readdirSync2(ROLES_DIR).filter((f) => f.endsWith(".md") && !f.startsWith("_")).sort();
  return files.map((f) => parseRole(join3(ROLES_DIR, f)));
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
  const level = role.level && !role.displayName.includes(role.level) ? ` \xB7 ${role.level}` : "";
  return [
    `# ${role.displayName}\uFF08${role.id} v${role.version || "?"}${level}\uFF09`,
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
    const keys = (role) => [String(role.id ?? "").toLowerCase(), String(role.displayName ?? "").toLowerCase()].filter(Boolean);
    const exact = ROLES_CACHE.find((role) => keys(role).includes(text));
    if (exact) return exact.displayName;
    const longestHit = (test) => ROLES_CACHE.flatMap((role) => keys(role).map((key) => ({ key, role }))).reduce(
      (acc, { key, role }) => key.length > acc.len && test(key) ? { role, len: key.length } : acc,
      { role: null, len: 0 }
    ).role;
    const hit = longestHit((key) => text.startsWith(key)) ?? longestHit((key) => text.includes(key));
    return hit ? hit.displayName : "";
  } catch {
    return "";
  }
}

// src/host/autonomy.ts
import { closeSync, copyFileSync as copyFileSync2, existsSync as existsSync3, fstatSync, mkdirSync as mkdirSync2, openSync, readFileSync as readFileSync3 } from "node:fs";
import { readSync, renameSync, statSync as statSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { createHash as createHash2, randomUUID } from "node:crypto";
import { dirname as dirname3, isAbsolute, join as join4, relative, resolve, sep } from "node:path";
var AUTONOMY_VERSION = 2;
var S1 = { delivered: "delivered", needsUser: "needs-user", blockedEnv: "blocked-env" };
var S2 = { review: "review", working: "working", queued: "queued", unknown: "unknown" };
var STAGE = { ...S1, ...S2 };
var STATUSES = ["pending", "in_progress", "verified", "rework", "blocked"];
var RECONCILE_S = ["pending", "sending", "unknown", "failed"];
var PENDING_S = ["pending", "sending", "failed", "unknown", "canceled"];
var ACC_ERR = "acceptance-invalid:text/evidence \u5FC5\u987B\u4E3A\u6587\u672C";
var OPEN_ERR = "project-already-open:\u5148\u63A5\u7EED\u5F53\u524D\u9879\u76EE\uFF0C\u4E0D\u80FD\u8986\u76D6\u672A\u4EA4\u4ED8\u5DE5\u4F5C";
var RETRY_ERR = "\u5BBF\u4E3B\u5DF2\u9886\u53D6\uFF0C\u5C1A\u65E0 user/message\uFF1B\u4E0D\u81EA\u52A8\u91CD\u653E";
var NOTE_TAIL = '\u5148\u8BFB codenow({action:"project",project:{op:"status"}}) \u6062\u590D\u4EA7\u7269\u3001\u590D\u6838\u4E0E\u5F85\u89E3\u51B3\u95EE\u9898\uFF1B\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u7684\u526F\u4F5C\u7528\u3002\u5E38\u89C4\u5206\u6D3E\u3001\u8FD4\u5DE5\u3001\u96C6\u6210\u81EA\u884C\u7EE7\u7EED\uFF1B\u771F\u7F3A\u4E1A\u52A1\u4FE1\u606F\u6216\u6388\u6743\u65F6\u96C6\u4E2D\u63D0\u95EE\uFF0C\u4ECD\u53EF\u63A8\u8FDB\u4E0D\u53D7\u5F71\u54CD\u7684\u4EFB\u52A1\u3002';
var NEXT_DEFAULT = "\u5148\u6838\u5BF9\u8BE5\u5B50\u4EFB\u52A1\u7684\u78C1\u76D8\u4EA7\u7269\uFF0C\u518D\u51B3\u5B9A\u590D\u6838\u3001\u8FD4\u5DE5\u8FD8\u662F\u96C6\u6210";
var stampSeq = 0;
var nowIso = () => (/* @__PURE__ */ new Date()).toISOString();
var stampNow = () => `${nowIso()}#${stampSeq += 1}`;
var need = (ok, msg) => void (ok || (() => {
  throw new Error(msg);
})());
var runRules = (rules, ctx) => rules.forEach((r) => need(r[0](ctx), r[1](ctx)));
var attempt = (fn) => {
  try {
    return { ok: true, v: fn() };
  } catch (e) {
    return { ok: false, e };
  }
};
var merge = (...xs) => Object.assign({}, ...xs);
var effect = (fn, val) => (fn(), val);
var firstHit = (list, visit) => list.reduce((acc, x) => acc || visit(x), null);
var jsonEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
var shaHex = (v) => createHash2("sha256").update(JSON.stringify(v)).digest("hex");
var nameKey = (v) => String(v ?? "").trim().toLowerCase();
var rootKey = (v) => safeRoot(v)?.toLowerCase() ?? null;
var scopeOf = (v) => typeof v === "string" ? v : v == null ? "" : String(v);
var eventTime = (v) => typeof v === "number" ? v : Date.parse(v);
var msOfStamp = (v) => Date.parse(String(v ?? "").split("#")[0]);
var pair = (text, evidence) => ({ text, evidence });
function safeRoot(rs) {
  const s = String(rs ?? "").trim();
  const id = s.replace(/^session-/, "");
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `session-${id}` : null;
}
function storePath(d, rs) {
  const root = safeRoot(rs);
  if (!root) return null;
  const base = resolve(d, "storages", "codenow-autonomy");
  const file = resolve(base, root, "state.v1.json");
  const rel = relative(base, file);
  return rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : file;
}
var legacyStorePath = (d) => join4(d, "storages", "codenow-autonomy", "state.v1.json");
var E1 = (rootSessionId) => ({ version: AUTONOMY_VERSION, rootSessionId, projects: [], deliveries: {} });
var emptyState = (rs = void 0) => ({ ...E1(safeRoot(rs)), held: [], stop: null, savedAt: null });
function asList(v) {
  if (v === void 0 || v === null || v === "") return [];
  const rows = Array.isArray(v) ? v : String(v).split("\n");
  return rows.map((r) => String(r).trim()).filter(Boolean);
}
var accOne = (r) => {
  if (typeof r === "string" && r.trim()) return pair(r.trim(), "");
  const e = r?.evidence;
  const ok = r && typeof r.text === "string" && !!r.text.trim() && (e === void 0 || typeof e === "string");
  need(ok, ACC_ERR);
  return pair(r.text.trim(), r.evidence?.trim() ?? "");
};
var acceptanceRows = (v) => (Array.isArray(v) ? v : asList(v)).map(accOne);
var deliveryKeyOf = (rs, cs, seq) => `${safeRoot(rs) ?? "?"}:${safeRoot(cs) ?? "?"}:${seq}`;
var D_RULES = [
  [(r) => r && typeof r === "object", () => "delivery-invalid"],
  [(r, o) => !r.rootSessionId || safeRoot(r.rootSessionId) === o.root, () => "delivery-root-mismatch"]
];
var delKey = (r, oldKey, root) => {
  const c = r.childSessionId ?? r.childId;
  const seq = r.lastEventSeq ?? r.seq;
  return { c, seq, key: c && Number.isSafeInteger(seq) ? deliveryKeyOf(root, c, seq) : r.key ?? oldKey };
};
function putDelivery(map, oldKey, row, root) {
  runRules(D_RULES, [row, { root }]);
  const k = delKey(row, oldKey, root);
  const o = { key: k.key, rootSessionId: root, childSessionId: k.c, lastEventSeq: k.seq, status: row.status ?? "unknown" };
  map[k.key] = { ...row, ...o };
}
var migAcc = (r) => typeof r === "string" ? pair(r, "") : pair(String(r?.text ?? ""), String(r?.evidence ?? ""));
var migTask = (t) => ({ blocker: null, artifacts: [], ...t });
var migProject = (p) => {
  const acceptance = Array.isArray(p?.acceptance) ? p.acceptance.map(migAcc) : [];
  const tasks = (p?.tasks ?? []).map(migTask);
  const m = { acceptance, tasks, questions: p?.questions ?? [], verifications: p?.verifications ?? [] };
  return { ...p, ...m };
};
function deliveryMap(rows, root) {
  const map = {};
  entriesOf(rows ?? {}).forEach(([k, r]) => putDelivery(map, k, r, root));
  return map;
}
function migrateShape(parsed, root) {
  const ps = Array.isArray(parsed?.projects) ? parsed.projects : [];
  const deliveries = deliveryMap(parsed?.deliveries, root);
  const unmapped = parsed?.unmapped ?? [], rec = parsed?.reconciliationProblem ?? null;
  const held = Array.isArray(parsed?.held) ? parsed.held : [], stop = parsed?.stop ?? null;
  const a = { version: AUTONOMY_VERSION, rootSessionId: root, projects: ps.map(migProject), deliveries };
  return { ...a, unmapped, reconciliationProblem: rec, held, stop, savedAt: parsed?.savedAt ?? null };
}
var readFail = (root, file, present, problem) => ({ state: emptyState(root), file, present, problem });
var readOk = (state, file) => ({ state, file, present: true, problem: null });
function parseState(raw, root, file) {
  const p = JSON.parse(raw);
  if (p?.version !== AUTONOMY_VERSION) return readFail(root, file, true, `unsupported-version:${p?.version ?? "none"}`);
  need(safeRoot(p.rootSessionId) === root, "state-root-mismatch");
  need(Array.isArray(p.projects), "projects-invalid");
  return readOk(migrateShape(p, root), file);
}
function readRawState(d, rs) {
  const file = storePath(d, rs), root = safeRoot(rs);
  if (!file) return readFail(root, null, false, "bad-root-session-id");
  const r = attempt(() => readFileSync3(file, "utf8"));
  if (!r.ok) return readFail(root, file, false, r.e?.code === "ENOENT" ? null : r.e?.code ?? String(r.e));
  const p = attempt(() => parseState(r.v, root, file));
  return p.ok ? p.v : readFail(root, file, true, `parse-error:${p.e?.message ?? p.e}`);
}
var migOut = (migrated, problem) => ({ migrated, problem });
function doMigrate(p, root, legacy, d) {
  copyFileSync2(legacy, `${legacy}.bak-${randomUUID()}`);
  writeState(d, root, migrateShape(p, root));
  return true;
}
function migrateLegacy(d, rs) {
  const target = storePath(d, rs), legacy = legacyStorePath(d);
  if (!target || !existsSync3(legacy) || existsSync3(target)) return migOut(false, null);
  const r = attempt(() => JSON.parse(readFileSync3(legacy, "utf8")));
  if (!r.ok) return migOut(false, `legacy-parse-error:${r.e?.message ?? r.e}`);
  const p = r.v, root = safeRoot(rs);
  if (p?.version !== 1 && p?.version !== AUTONOMY_VERSION) return migOut(false, `legacy-unsupported-version:${p?.version ?? "none"}`);
  if (!root || safeRoot(p.rootSessionId) !== root) return migOut(false, "legacy-owner-unverified");
  const m = attempt(() => doMigrate(p, root, legacy, d));
  return m.ok ? migOut(true, null) : migOut(false, `legacy-migrate-error:${m.e.message}`);
}
var readState = (d, rs) => {
  const info = readRawState(d, rs);
  const legacyMissing = !info.present && !info.problem && existsSync3(legacyStorePath(d));
  return legacyMissing ? { ...info, problem: "legacy-migration-required", migrated: false } : { ...info, migrated: false };
};
var WS_RULES = [
  [(c) => c[0], () => "bad-root-session-id"],
  [(c) => safeRoot(c[1].st?.rootSessionId) === safeRoot(c[1].rs), () => "state-root-mismatch"],
  [(c) => !c[1].cur.problem, (c) => c[1].cur.problem]
];
function writeState(d, rs, state) {
  const file = storePath(d, rs);
  const cur = readRawState(d, rs);
  runRules(WS_RULES, [file, { rs, st: state, cur }]);
  mkdirSync2(dirname3(file), { recursive: true });
  const payload = { ...state, version: AUTONOMY_VERSION, rootSessionId: safeRoot(rs), savedAt: nowIso() };
  const tmp = `${file}.tmp-${randomUUID()}`;
  writeFileSync2(tmp, JSON.stringify(payload, null, 2), "utf8");
  renameSync(tmp, file);
  return payload;
}
var currentProject = (st) => (st?.projects ?? []).filter((r) => r?.deliveredAt == null).at(-1) ?? null;
var textsOf = (list) => list.map((r) => r.text);
var newProject = (input, st, objective, acceptance, scope) => {
  const id = input?.id ? String(input.id) : `p${(st.projects?.length ?? 0) + 1}`;
  const cwd = input?.cwd ?? null, cwdSource = input?.cwdSource ?? null;
  const a = { id, objective, acceptance, scope, cwd, cwdSource };
  const b = { status: "open", createdAt: nowIso(), tasks: [], questions: [], verifications: [] };
  return merge(a, b, { nextAction: input?.nextAction ? String(input.nextAction) : "", deliveredAt: null });
};
function openProject(st, input) {
  const objective = String(input?.objective ?? "").trim();
  need(objective, "objective-required");
  const acceptance = acceptanceRows(input?.acceptance);
  need(acceptance.length > 0, "acceptance-required");
  const scope = scopeOf(input?.scope), current = currentProject(st);
  if (current) {
    const same = current.objective === objective && current.scope === scope;
    need(same && jsonEq(textsOf(current.acceptance), textsOf(acceptance)), OPEN_ERR);
    return current;
  }
  const project = newProject(input, st, objective, acceptance, scope);
  st.projects = [...st.projects ?? [], project];
  return project;
}
var reaches = (tasks, id, dep, seen = /* @__PURE__ */ new Set()) => dep === id ? true : seen.has(dep) ? false : (seen.add(dep), (tasks.find((t) => t.id === dep)?.dependsOn ?? []).some((p) => reaches(tasks, id, p, seen)));
var uniqList = (v) => [...new Set(asList(v))];
var T_RULES = [
  [(c) => c.id, () => "task-id-required"],
  [(c) => STATUSES.includes(c.status), (c) => `task-status-invalid:${c.status}`],
  [(c) => c.status !== "verified" || c.ex?.status === "verified", () => "verify-required"],
  [(c) => !c.next.dependsOn.some((d) => d === c.id || !c.tasks.some((t) => t.id === d)), () => "task-dependency-invalid"],
  [(c) => !c.next.dependsOn.some((d) => reaches(c.tasks, c.id, d)), () => "task-dependency-cycle"]
];
var taskSame = (ex, next) => ex.title === next.title && ex.owner === next.owner && ex.status === next.status && jsonEq(ex.dependsOn ?? [], next.dependsOn) && jsonEq(ex.artifacts ?? [], next.artifacts) && (ex.childSessionId ?? null) === next.childSessionId && jsonEq(ex.blocker ?? null, next.blocker);
function upsertTask(p, input) {
  const id = String(input?.id ?? "").trim(), tasks = p.tasks ?? [];
  const ex = tasks.find((row) => row.id === id);
  const status = String(input?.status ?? ex?.status ?? "pending");
  const cs = input?.childSessionId === void 0 ? ex?.childSessionId ?? null : input.childSessionId;
  const osid = input?.ownerSessionId === void 0 ? ex?.ownerSessionId ?? ex?.childSessionId ?? null : input.ownerSessionId;
  const rebound = input?.childSessionId && safeRoot(input.childSessionId) !== safeRoot(ex?.childSessionId);
  const boundAt = !ex || rebound ? nowIso() : ex.boundAt ?? ex.at;
  const blocker = input?.blocker === void 0 ? ex?.blocker ?? null : input.blocker ?? null;
  const a = { id, title: String(input?.title ?? ex?.title ?? id), owner: String(input?.owner ?? ex?.owner ?? ""), status };
  const b = { dependsOn: uniqList(input?.dependsOn ?? ex?.dependsOn), artifacts: asList(input?.artifacts ?? ex?.artifacts) };
  const next = merge(a, b, { childSessionId: cs, ownerSessionId: osid, boundAt, blocker, at: stampNow() });
  const changed = !ex || !taskSame(ex, next) || input?.ownerSessionId !== void 0 && (ex.ownerSessionId ?? null) !== next.ownerSessionId;
  next.artifactStamp = changed ? stampNow() : ex?.artifactStamp ?? stampNow();
  runRules(T_RULES.slice(0, 3), { id, status, ex });
  runRules(T_RULES.slice(3), { id, tasks, next });
  if (!changed && ex?.verification) next.verification = ex.verification;
  p.tasks = ex ? tasks.map((row) => row.id === id ? { ...ex, ...next } : row) : [...tasks, next];
  return p.tasks.find((row) => row.id === id);
}
function withFd(path, fn) {
  let fd;
  try {
    fd = openSync(path, "r");
    return fn(fd);
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
var fdHash = (fd) => {
  const hash = createHash2("sha256"), buf = Buffer.allocUnsafe(1024 * 1024);
  for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
  return hash.digest("hex");
};
var statDiff = (a, b) => a.size !== b.size || a.mtimeNs !== b.mtimeNs || a.ctimeNs !== b.ctimeNs || a.ino !== b.ino;
var hashFd = (path, fd) => {
  const before = fstatSync(fd, { bigint: true });
  need(before.isFile(), "\u4EA7\u7269\u5FC5\u987B\u662F\u6587\u4EF6");
  const sha2562 = fdHash(fd), after = fstatSync(fd, { bigint: true });
  need(![after, statSync2(path, { bigint: true })].some((s) => statDiff(s, before)), "\u8BFB\u53D6\u671F\u95F4\u4EA7\u7269\u53D8\u5316");
  return { path, bytes: Number(after.size), sha256: sha2562 };
};
function hashOne(cwd, input) {
  if (/%[^%]+%|\$\{|^~/.test(input)) return { problem: `${input}\uFF1A\u8DEF\u5F84\u542B\u672A\u5C55\u5F00\u53D8\u91CF` };
  if (!isAbsolute(input) && !isAbsolute(cwd ?? "")) return { problem: `${input}\uFF1A\u7F3A\u5C11\u9879\u76EE\u5B9E\u9645\u5DE5\u4F5C\u76EE\u5F55` };
  const path = isAbsolute(input) ? resolve(input) : resolve(cwd, input);
  const r = attempt(() => withFd(path, (fd) => hashFd(path, fd)));
  return r.ok ? { row: r.v } : { problem: `${input}\uFF1A${r.e.code ?? r.e.message}` };
}
function refreshTask(task, cwd) {
  const res = (task.artifacts ?? []).map((input) => hashOne(cwd, input));
  const manifest = res.filter((r) => r.row).map((r) => r.row);
  const problems = res.filter((r) => r.problem).map((r) => r.problem);
  if (!manifest.length && !problems.length) problems.push("\u5C1A\u672A\u767B\u8BB0\u6587\u4EF6\u4EA7\u7269\u6216\u9A8C\u8BC1\u62A5\u544A");
  const sig = { id: task.id, title: task.title, owner: task.owner, ownerSessionId: task.ownerSessionId };
  const sig2 = { childSessionId: task.childSessionId, dependsOn: task.dependsOn, artifacts: task.artifacts };
  task.artifactManifest = manifest;
  task.artifactProblems = problems;
  task.artifactStamp = `sha256:${shaHex(merge(sig, sig2, { manifest, problems }))}`;
  if (task.status === "verified" && task.verification?.artifactStamp !== task.artifactStamp) task.status = "rework";
}
var refreshArtifacts = (project) => (project.tasks ?? []).forEach((t) => refreshTask(t, project.cwd));
var requestContinuation = (project, reason, taskId = null) => void (project.continuation = { revision: stampNow(), reason, taskId });
var openQuestions = (p, taskId = void 0) => (p?.questions ?? []).filter((r) => !r.answeredAt && (taskId === void 0 || r.taskId === taskId));
function addQuestion(p, input) {
  const question = String(input?.question ?? "").trim();
  need(question, "question-required");
  const taskId = input?.taskId ? String(input.taskId) : null;
  need(!taskId || (p.tasks ?? []).some((t) => t.id === taskId), "unknown-task");
  const dup = openQuestions(p).find((r) => r.taskId === taskId && r.question === question);
  if (dup) return dup;
  const a = { id: `q${(p.questions?.length ?? 0) + 1}`, taskId, kind: input?.kind === "env" ? "env" : "business", question };
  const record = merge(a, { impact: String(input?.impact ?? ""), askedAt: stampNow(), answeredAt: null, answeredBy: null, answer: null });
  p.questions = [...p.questions ?? [], record];
  return record;
}
var A_RULES = [
  [(c) => c.id, () => "question-id-required"],
  [(c) => c.answer, () => "answer-required"],
  [(c) => c.row, () => "unknown-question"],
  [(c) => !c.row.answeredAt, () => "already-answered"]
];
function answerQuestion(p, input) {
  const ctx = { id: String(input?.questionId ?? "").trim(), answer: String(input?.answer ?? "").trim() };
  ctx.row = (p.questions ?? []).find((r) => r.id === ctx.id);
  runRules(A_RULES, ctx);
  Object.assign(ctx.row, { answeredAt: stampNow(), answeredBy: String(input?.answeredBy ?? "user"), answer: ctx.answer });
  return ctx.row;
}
var V_RULES = [
  [(c) => c.task, () => "unknown-task"],
  [(c) => c.verdict === "pass" || c.verdict === "fail", (c) => `verdict-invalid:${c.verdict || "empty"}`],
  [(c) => c.reviewer, () => "reviewer-required"],
  [(c) => nameKey(c.reviewer) !== nameKey(c.task.owner), () => "reviewer-cannot-be-owner"],
  [(c) => c.input?.source === "team-tool" && c.reviewSid && c.input?.callId, () => "reviewer-provenance-required"],
  [(c) => c.ownerSid, () => "task-owner-session-required"],
  [(c) => c.reviewSid.toLowerCase() !== c.ownerSid?.toLowerCase(), () => "reviewer-cannot-be-owner"],
  [(c) => c.evidence, () => "evidence-required"],
  [(c) => c.artifactStamp, () => "artifact-stamp-required"],
  [(c) => c.artifactStamp === c.task?.artifactStamp, (c) => `stale-artifact-stamp:${c.artifactStamp}!=${c.task.artifactStamp}`],
  [(c) => !(c.verdict === "pass" && (c.task?.artifactProblems?.length || !c.task?.artifactManifest?.length)), () => "artifacts-unavailable"]
];
function recordVerification(p, input) {
  const id = String(input?.taskId ?? "").trim();
  const task = (p.tasks ?? []).find((r) => r.id === id);
  const c = {
    id,
    task,
    verdict: String(input?.verdict ?? ""),
    reviewer: String(input?.reviewer ?? "").trim(),
    reviewSid: safeRoot(input?.reviewerSessionId),
    evidence: String(input?.evidence ?? "").trim(),
    artifactStamp: String(input?.artifactStamp ?? ""),
    ownerSid: task ? safeRoot(task.ownerSessionId ?? task.childSessionId) : null,
    input
  };
  runRules(V_RULES, c);
  const a = { taskId: c.id, reviewer: c.reviewer, verdict: c.verdict, evidence: c.evidence, artifactStamp: c.artifactStamp };
  const record = merge(a, { reviewerSessionId: c.reviewSid, source: "team-tool", callId: String(input.callId), by: input?.by ? String(input.by) : null, at: stampNow() });
  p.verifications = [...p.verifications ?? [], record];
  Object.assign(c.task, { verification: record, status: c.verdict === "pass" ? "verified" : "rework" });
  requestContinuation(p, c.verdict === "pass" ? "\u590D\u6838\u901A\u8FC7\uFF0C\u7EE7\u7EED\u96C6\u6210\u9A8C\u6536" : "\u590D\u6838\u672A\u901A\u8FC7\uFF0C\u7EE7\u7EED\u8FD4\u5DE5", c.id);
  return record;
}
var setStop = (st, input) => st.stop = { at: stampNow(), reason: String(input?.reason ?? ""), by: String(input?.by ?? "lead") };
var clearStop = (st) => void (st.stop = null);
var stgObj = (stage, waitingOn) => ({ stage, waitingOn });
var S_RULES = [
  [(c) => !c.t, () => stgObj(STAGE.unknown, "unknown")],
  [(c) => c.p?.deliveredAt, () => stgObj(STAGE.delivered, "none")],
  [(c) => c.qs.length > 0, (c) => stgObj(c.qs.some((r) => r.kind === "business") ? STAGE.needsUser : STAGE.blockedEnv, "user")],
  [(c) => c.t.blocker || c.t.status === "blocked", () => stgObj(STAGE.blockedEnv, "agent")],
  [(c) => c.v?.verdict === "pass" && c.t.artifactStamp === c.v.artifactStamp, () => stgObj(STAGE.review, "agent")],
  [(c) => c.v?.verdict === "fail" || c.depOpen, () => stgObj(STAGE.working, "agent")],
  [(c) => c.t.status === "pending", () => stgObj(STAGE.queued, "none")],
  [(c) => c.t.status === "in_progress", () => stgObj(STAGE.working, "agent")]
];
function stageOfTask(task, p) {
  const qs = openQuestions(p).filter((r) => !r.taskId || r.taskId === task?.id);
  const depOpen = task && (task.dependsOn ?? []).some((id) => (p?.tasks ?? []).find((r) => r.id === id)?.status !== "verified");
  const ctx = { t: task, p, qs, v: task?.verification, depOpen };
  const hit = S_RULES.find((r) => r[0](ctx));
  return hit ? hit[1](ctx) : stgObj(STAGE.unknown, "unknown");
}
var blockPass = (tasks, blocked) => firstHit(
  tasks,
  (t) => blocked.has(t.id) || !(t.dependsOn ?? []).some((id) => blocked.has(id)) ? null : effect(() => blocked.add(t.id), true)
);
function blockedTaskIds(p) {
  const tasks = p?.tasks ?? [], qs = openQuestions(p);
  const ids = qs.some((r) => !r.taskId) ? tasks.map((t) => t.id) : qs.map((r) => r.taskId);
  const blocked = new Set(ids);
  tasks.forEach((t) => (t.blocker || t.status === "blocked") && blocked.add(t.id));
  while (blockPass(tasks, blocked)) ;
  return blocked;
}
function provenanceBad(r, task, st) {
  const ownerK = rootKey(task.ownerSessionId ?? task.childSessionId), revK = rootKey(r.reviewerSessionId);
  const noProv = r.source !== "team-tool" || !r.reviewerSessionId || !r.callId || !ownerK;
  const badName = nameKey(r.reviewer) === "lead" || nameKey(r.reviewer) === nameKey(task.owner);
  return noProv || badName || !!revK && (revK === ownerK || revK === rootKey(st?.rootSessionId));
}
var VER_ERRS = [
  [(r) => !r, "\u6CA1\u6709\u590D\u6838\u8BB0\u5F55"],
  [(r) => r.verdict !== "pass", "\u590D\u6838\u672A\u901A\u8FC7"],
  [(r, task) => r.artifactStamp !== task.artifactStamp, "\u7684\u590D\u6838\u65E9\u4E8E\u5F53\u524D\u4EA7\u7269"],
  [(r, task, st) => provenanceBad(r, task, st), "\u7F3A\u5C11\u72EC\u7ACB\u590D\u6838\u6765\u6E90"]
];
var verErr = (r, task, st, id) => {
  const hit = VER_ERRS.find((row) => row[0](r, task, st));
  return hit ? `\u4EFB\u52A1 ${id} ${hit[1]}` : false;
};
function taskGateErrors(task, tasks, st) {
  if (task?.status === "blocked" && task?.blocker?.kind === "env") return [];
  const id = task.id;
  const rows = [
    task.status !== "verified" && `\u4EFB\u52A1 ${id} \u672A\u901A\u8FC7\u590D\u6838\uFF08${task.status}\uFF09`,
    verErr(task.verification, task, st, id),
    (!task.artifactManifest?.length || task.artifactProblems?.length) && `\u4EFB\u52A1 ${id} \u4EA7\u7269\u4E0D\u53EF\u6838\u9A8C`,
    Boolean(task.blocker) && `\u4EFB\u52A1 ${id} \u963B\u585E\u5C1A\u672A\u89E3\u9664`,
    (task.dependsOn ?? []).some((d) => !tasks.some((r) => r.id === d && r.status === "verified")) && `\u4EFB\u52A1 ${id} \u4F9D\u8D56\u5C1A\u672A\u9A8C\u6536`
  ];
  return rows.filter(Boolean);
}
function deliverBlockers(p, st) {
  const out = [], tasks = p?.tasks ?? [], acceptance = p?.acceptance ?? [];
  if (!acceptance.length) out.push("\u9A8C\u6536\u6761\u4EF6\u4E3A\u7A7A");
  acceptance.forEach((r) => !String(r?.evidence ?? "").trim() && out.push(`\u9A8C\u6536\u6761\u4EF6\u7F3A\u8BC1\u636E\uFF1A${r?.text ?? "?"}`));
  if (!tasks.length) out.push("\u6CA1\u6709\u4EFB\u4F55\u4EFB\u52A1");
  tasks.forEach((t) => out.push(...taskGateErrors(t, tasks, st)));
  const open = openQuestions(p);
  if (open.length) out.push(`\u8FD8\u6709 ${open.length} \u4E2A\u672A\u56DE\u7B54\u95EE\u9898`);
  const pending = valuesOf(st?.deliveries ?? {}).filter(
    (r) => (!r.projectId || r.projectId === p?.id) && PENDING_S.includes(r?.status)
  );
  if (pending.length) out.push(`\u8FD8\u6709 ${pending.length} \u6761\u6295\u9012\u672A\u5B8C\u6210`);
  return out;
}
function retryDueMs(v) {
  if (v === null || v === void 0 || v === "") return 0;
  if (typeof v === "number") return v;
  const s = String(v).trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Date.parse(s);
}
var retryReady = (row, now) => !row || row.status === "failed" && row.retryable === true && (row.attempts ?? 0) < 3 && retryDueMs(row.retryAt) <= now;
var noDeliver = (reason, extra = {}) => ({ deliver: false, reason, ...extra });
function visitChild(child, ctx) {
  const { state, project, taskOfChild, blocked, unmapped, ready } = ctx;
  const seq = child?.lastSeq;
  if (!child?.id || !Number.isSafeInteger(seq) || seq < 0 || child.tailType !== "turn/end") return null;
  const key = deliveryKeyOf(state?.rootSessionId, child.id, seq);
  const taskId = typeof taskOfChild === "function" ? taskOfChild(child) : null;
  if (!taskId) return effect(() => unmapped.push({ key, childId: child.id, lastSeq: seq }), null);
  const task = project.tasks.find((r) => r.id === taskId);
  if (blocked.has(taskId) || task?.status === "verified" || !ready(key)) return null;
  const boundAt = msOfStamp(task?.boundAt ?? task?.at ?? ""), endedAt = eventTime(child.lastEventAt);
  const lateBind = Number.isFinite(boundAt) && (!Number.isFinite(endedAt) || endedAt < boundAt);
  const reason = child.endReason === "completed" ? "child-turn-end" : "child-turn-interrupted";
  const a = { deliver: true, reason, key, projectId: project.id, childId: child.id, childName: child.name ?? child.id };
  return merge(a, { lastSeq: seq, taskId, lateBind, tailType: child.tailType, endReason: child.endReason ?? "unknown", unmapped });
}
var D_RULES_EARLY = [
  [(c) => !c.input.project, () => "no-open-project"],
  [(c) => c.input.state?.stop, () => "stopped"],
  [(c) => !c.input.leadTurnIdle, () => "lead-busy"],
  [(c) => openQuestions(c.input.project).some((r) => !r.taskId), () => "needs-user"]
];
function decideContinuation(input) {
  const early = D_RULES_EARLY.find((r) => r[0]({ input }));
  if (early) return noDeliver(early[1]());
  const { state, project, children, taskOfChild } = input;
  const blocked = blockedTaskIds(project), deliveries = state?.deliveries ?? {};
  const unmapped = [], now = input.now ?? Date.now();
  const ready = (key2) => retryReady(deliveries[key2], now);
  const hit = firstHit(children ?? [], (c) => visitChild(c, { state, project, taskOfChild, blocked, unmapped, ready }));
  if (hit) return hit;
  const cont = project.continuation;
  const ok = cont && (!cont.taskId || !blocked.has(cont.taskId)) && (project.tasks ?? []).some((t) => !blocked.has(t.id));
  const key = ok ? `${state.rootSessionId}:${project.id}:continue:${cont.revision}` : "";
  if (ok && ready(key)) return { deliver: true, reason: "project-continuation", key, projectId: project.id, taskId: cont.taskId, unmapped };
  return noDeliver(blocked.size ? "tasks-blocked" : unmapped.length ? "unmapped-child" : "nothing-new", { unmapped });
}
function noteFor(input) {
  const { project, decision } = input;
  const task = (project?.tasks ?? []).find((r) => r.id === decision.taskId);
  const head = decision.childId ? `[codenow \u81EA\u52A8\u63A5\u7EED] \u5B50\u4F1A\u8BDD ${decision.childName ?? decision.childId} \u672C\u8F6E\u5DF2\u7ED3\u675F\uFF08seq ${decision.lastSeq}\uFF0Creason ${decision.endReason ?? "unknown"}\uFF09\uFF1B\u8FD9\u4E0D\u662F\u5B8C\u6210\u9A8C\u6536\u7684\u8BC1\u660E\u3002` : `[codenow \u81EA\u52A8\u63A5\u7EED] ${project.continuation?.reason ?? "\u6062\u590D\u9879\u76EE\u68C0\u67E5\u70B9"}\u3002`;
  const line2 = decision.taskId ? `\u5BF9\u5E94\u4EFB\u52A1\uFF1A${decision.taskId}${task?.title ? `\uFF08${task.title}\uFF09` : ""}` : "\u7EE7\u7EED\u9879\u76EE\u5185\u90E8\u9A8C\u6536\u3002";
  const cp = (project.tasks ?? []).map((r) => `${r.id}=${r.status}\uFF08${r.owner || "\u672A\u5206\u6D3E"}\uFF09`).join("\uFF1B");
  return [head, line2, `\u5F53\u524D\u76EE\u6807\uFF1A${project?.objective ?? ""}`, `\u68C0\u67E5\u70B9\uFF1A${cp}`, `\u4E0B\u4E00\u6B65\uFF1A${project?.nextAction || NEXT_DEFAULT}`, NOTE_TAIL].join("\n");
}
function deliveryNeedsRetry(row, nowMs, opts = {}) {
  if (!row?.messageId || !row?.key || Number(row.attempts ?? 0) >= (opts.maxAttempts ?? 3)) return false;
  if (row.status === "sending") {
    const at = msOfStamp(row.at);
    return Number.isFinite(at) ? nowMs - at > (opts.staleMs ?? 9e4) : true;
  }
  if (row.status !== "failed" && row.status !== "unknown") return false;
  const due = retryDueMs(row.retryAt);
  return !Number.isFinite(due) || due <= nowMs;
}
function markDelivery(st, row, status, error = void 0) {
  const key = row?.key;
  if (!key) return null;
  const deliveries = { ...st.deliveries ?? {} }, prev = deliveries[key] ?? {};
  const attempts = (prev.attempts ?? 0) + (status === "sending" ? 1 : 0);
  const a = { key, rootSessionId: st.rootSessionId ?? null, projectId: row.projectId ?? prev.projectId ?? null };
  const childSessionId = row.childId ?? row.childSessionId ?? prev.childSessionId ?? null;
  const lastEventSeq = row.lastSeq ?? row.lastEventSeq ?? prev.lastEventSeq ?? null;
  const b = { childSessionId, lastEventSeq, taskId: row.taskId ?? prev.taskId ?? null };
  const messageId = row.messageId ?? prev.messageId ?? randomUUID();
  const c = { messageId, origin: row.origin ?? prev.origin ?? "codenow", attempts, retryable: row.retryable ?? false };
  const retryAt = status === "sending" ? null : row.retryAt ?? prev.retryAt ?? null;
  const d = { retryAt, status, at: stampNow(), text: row.text ?? prev.text ?? null, error: error ? String(error) : null };
  deliveries[key] = merge(prev, a, b, c, d);
  st.deliveries = deliveries;
  return deliveries[key];
}
var putMsg = (map, row, time, status) => (map.set(row.id, { id: row.id, source: row.source, time: eventTime(time), status }), void 0);
function spliceReceipt(splice, queues, messages, time) {
  const queue = queues[splice?.target], start = splice?.start, count = splice?.removedCount ?? 0;
  const qlen = queue?.length ?? -1;
  const ok = queue && Number.isSafeInteger(start) && start >= 0 && start + count <= qlen && start <= qlen;
  need(ok && Number.isSafeInteger(count) && count >= 0 && Array.isArray(splice?.inserted), "invalid-inbox-history");
  const status = splice.outcome === "canceled" ? "canceled" : "claimed";
  queue.splice(start, count, ...splice.inserted).forEach((r) => messages.set(r.id, { ...messages.get(r.id), status }));
  splice.inserted.forEach((r) => {
    need(typeof r.id === "string", "invalid-inbox-message-id");
    putMsg(messages, r, time, "sent");
  });
}
function deliveryReceipts(events) {
  const queues = { "next-turn": [], "next-step": [] }, messages = /* @__PURE__ */ new Map();
  for (const event of events) {
    if (event.type === "agent/inbox/spliced") spliceReceipt(event.data, queues, messages, event.time);
    else if (event.type === "user/message" && typeof event.data?.id === "string") putMsg(messages, event.data, event.time, "consumed");
  }
  return messages;
}
function receiptForChild(receipts, child) {
  const ended = eventTime(child.lastEventAt);
  if (!Number.isFinite(ended)) return null;
  return [...receipts.values()].find((r) => r.source?.kind === "subagent-settled" && safeRoot(r.source.senderSessionId) === safeRoot(child.id) && r.time >= ended) ?? null;
}
function reconcileRow(row, receipts, now) {
  if (row.status === "consumed" || row.status === "canceled") return;
  const receipt = row.messageId ? receipts?.get(row.messageId) : null;
  if (receipt) {
    const claimed = receipt.status === "claimed";
    return void Object.assign(row, { status: claimed ? "unknown" : receipt.status, retryable: false, error: claimed ? RETRY_ERR : null });
  }
  if (!RECONCILE_S.includes(row.status)) return;
  row.retryable = receipts !== null && !!row.messageId;
  row.status = row.retryable ? "failed" : "unknown";
  row.retryAt ??= now + 8e3 * Math.min(8, 2 ** (row.attempts ?? 0));
  row.error = row.retryable ? "\u5B8C\u6574\u65E5\u5FD7\u4E2D\u65E0\u5165\u7BB1\u8BC1\u636E\uFF0C\u53EF\u6709\u9650\u91CD\u8BD5" : "\u7F3A\u5C11\u53EF\u9760\u5165\u7BB1\u8BC1\u636E\uFF0C\u7B49\u5F85\u5BF9\u8D26";
}
var reconcileDeliveries = (st, receipts, now = Date.now()) => valuesOf(st.deliveries ?? {}).forEach((r) => reconcileRow(r, receipts, now));
var byStatusOf = (deliveries) => deliveries.reduce((acc, row) => (acc[row.status ?? "unknown"] = (acc[row.status ?? "unknown"] ?? 0) + 1, acc), {});
function projView(p, st) {
  if (!p) return null;
  const tasks = p.tasks ?? [], stages = tasks.map((t) => ({ id: t.id, ...stageOfTask(t, p) }));
  const a = { id: p.id, objective: p.objective, scope: p.scope, nextAction: p.nextAction, createdAt: p.createdAt };
  const b = { cwd: p.cwd ?? null, cwdSource: p.cwdSource ?? null, deliveredAt: p.deliveredAt };
  const c = { acceptance: p.acceptance ?? [], tasks, stages, questions: p.questions ?? [] };
  const d = { openQuestions: openQuestions(p), verifications: p.verifications ?? [], deliverBlockers: p.deliveredAt ? [] : deliverBlockers(p, st) };
  return merge(a, b, c, d);
}
function projectView(st, extra) {
  const p = currentProject(st) ?? st?.projects?.at(-1) ?? null;
  const deliveries = valuesOf(st?.deliveries ?? {}).filter((r) => !r.projectId || r.projectId === p?.id);
  const unresolved = deliveries.filter((r) => ["failed", "unknown", "canceled"].includes(r.status));
  const deliv = { total: deliveries.length, byStatus: byStatusOf(deliveries), unresolved };
  const a = { version: AUTONOMY_VERSION, rootSessionId: st?.rootSessionId ?? null, present: extra?.present ?? false };
  return merge(a, { problem: extra?.problem ?? null, stopped: st?.stop ?? null, reconciliationProblem: st?.reconciliationProblem ?? null, project: projView(p, st), deliveries: deliv, unmapped: st?.unmapped ?? [] });
}

// src/host/setup.ts
import { copyFileSync as copyFileSync3, existsSync as existsSync4 } from "node:fs";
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
    const upToDate = manifest.skills?.[skill.name]?.hash === skill.hash && existsSync4(join5(dest, "SKILL.md"));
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
  return listDirs(base).map((version) => ({ version, dir: join5(base, version, "scripts", "addons", "blender_mcp_addon") })).filter((row) => existsSync4(join5(row.dir, "__init__.py")));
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
        installed: existsSync4(join5(SKILLS_ROOT, skill.name, "SKILL.md"))
      }))
    },
    mcp: {
      name: MCP_SERVER_NAME,
      bridge: existsSync4(BRIDGE_FILE),
      registered: Boolean(entry),
      enabled: entry?.enabled === true
    },
    blender: {
      versions: blenderVersions(),
      addons: blenderAddonDirs().map((row) => row.version),
      bundled: existsSync4(join5(BUNDLED_ADDON, "__init__.py"))
    },
    host
  };
}
function installMcpEntry() {
  if (!existsSync4(BRIDGE_FILE)) return fail("bridge-missing", "\u63D2\u4EF6\u5305\u91CC\u7684 MCP \u6865\u6587\u4EF6\u4E0D\u5B58\u5728\uFF0C\u65E0\u6CD5\u6CE8\u518C");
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
    if (existsSync4(MCP_CONFIG)) copyFileSync3(MCP_CONFIG, backup);
    writeJsonFile(MCP_CONFIG, config);
  } catch (error) {
    return fail("mcp-write-failed", `\u5199 mcp-manager.json \u5931\u8D25\uFF1A${errorMessage(error)}`);
  }
  trace(`setup installed mcp entry ${MCP_SERVER_NAME}\uFF08\u5907\u4EFD ${backup}\uFF09`);
  return { ok: true, value: { registered: true, backup, config: MCP_CONFIG } };
}
function installBlenderAddon() {
  if (!existsSync4(join5(BUNDLED_ADDON, "__init__.py"))) return fail("addon-missing", "\u63D2\u4EF6\u5305\u91CC\u6CA1\u6709 Blender addon \u6587\u4EF6");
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
      const attempt2 = Number(due.attempts ?? 0) + 1;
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
        trace(`autonomy retry ok message=${due.messageId} attempt=${attempt2}`);
      } catch (error) {
        markDelivery(state, { ...due, retryAt: new Date(Date.now() + 6e4 * attempt2).toISOString() }, "unknown", errorMessage(error));
        saveProjectState(root, state);
        trace(`autonomy retry FAILED message=${due.messageId} attempt=${attempt2}: ${errorMessage(error)}`);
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

// src/host/native.ts
import { createRequire } from "node:module";
import { existsSync as existsSync5 } from "node:fs";
import { dirname as dirname4, join as join6 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var NATIVE_ABI = 1;
var cached = null;
function nativePath() {
  const here = dirname4(fileURLToPath2(import.meta.url));
  const rel = join6("native", "prebuilds", `${process.platform}-${process.arch}`);
  const roots = [here, join6(here, "..", "..")];
  for (const name2 of ["codenow-core-v2.node", "codenow-core.node"]) {
    for (const root of roots) {
      const file = join6(root, rel, name2);
      if (existsSync5(file)) return file;
    }
  }
  return join6(here, rel, "codenow-core.node");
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
    const mod = createRequire(import.meta.url)(file);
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

// src/host/usage.ts
import { readFileSync as readFileSync4, statSync as statSync3 } from "node:fs";
import { join as join7 } from "node:path";
var EMPTY_USAGE = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 });
var TREND_DAYS = 30;
var DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
var FIELDS = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "calls", "cost"];
var TREND_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "calls", "cost"];
var num = (v) => Number(v) || 0;
var isCny = (v) => typeof v === "number" && Number.isFinite(v);
var zeroFields = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
var pickNums = (row, keys) => Object.fromEntries(keys.map((k) => [k, num(row?.[k])]));
function dayKeyMs(key) {
  const hit = DAY_RE.exec(String(key));
  if (!hit) return null;
  const [y, m, d] = hit.slice(1).map(Number);
  const dt = new Date(Date.UTC(2e3, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.getTime() : null;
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
    out.push(byDate.get(date) ?? { date, missing: true, ...zeroFields(TREND_FIELDS) });
  }
  return out;
}
function providerModelOf(key) {
  const at = key.indexOf(":");
  return at === -1 ? { provider: key, model: "" } : { provider: key.slice(0, at), model: key.slice(at + 1) };
}
var windowDates = (now) => {
  const anchorMs = dayKeyMs(localDayKey(now));
  return anchorMs === null ? [] : Array.from({ length: TREND_DAYS }, (_, i) => new Date(anchorMs - (TREND_DAYS - 1 - i) * 864e5).toISOString().slice(0, 10));
};
var fromNative = (buf, now) => {
  const parse = nativeCore()?.parseUsageLedger;
  if (typeof parse !== "function") return null;
  const raw = parse(buf, windowDates(now));
  if (typeof raw !== "string") return null;
  const r = JSON.parse(raw);
  const models = [...new Map(r.byProviderModel).values()].sort((a, b) => b.cost - a.cost);
  return { currency: r.currency, trend: r.trend, totals: r.totals, perSession: new Map(r.perSession), byProviderModel: models };
};
var addCny = (acc, v) => {
  if (isCny(v)) acc.costCny = (acc.costCny ?? 0) + v;
  return acc;
};
var addUsage = (acc, row) => {
  for (const k of FIELDS) acc[k] += num(row?.[k]);
  return acc;
};
var fromJs = (parsed) => {
  const perSession = /* @__PURE__ */ new Map(), byProviderModel = /* @__PURE__ */ new Map(), daysSeen = /* @__PURE__ */ new Map(), trend = [];
  const totals = EMPTY_USAGE();
  const currency = String(parsed?.config?.currency ?? "USD") || "USD";
  for (const [date, day] of entriesOf(parsed?.days ?? {})) {
    trend.push({ date, ...pickNums(day, TREND_FIELDS) });
    addCny(addUsage(totals, day), day?.costCny);
    for (const s of Array.isArray(day?.sessions) ? day.sessions : []) {
      const id = String(s?.id ?? "");
      if (!id) continue;
      const acc = perSession.get(id) ?? { ...EMPTY_USAGE(), lastAt: 0 };
      addCny(addUsage(acc, s), s?.costCny);
      acc.lastAt = Math.max(acc.lastAt, num(s?.at));
      const prev = daysSeen.get(id) ?? { d: 0, c: 0 };
      daysSeen.set(id, { d: prev.d + 1, c: prev.c + (isCny(s?.costCny) ? 1 : 0) });
      perSession.set(id, acc);
    }
    for (const [key, m] of entriesOf(day?.byProviderModel ?? {})) {
      const acc = byProviderModel.get(key) ?? { key, ...providerModelOf(key), ...EMPTY_USAGE() };
      byProviderModel.set(key, addCny(addUsage(acc, m), m?.costCny));
    }
  }
  for (const [id, acc] of perSession) {
    const c = daysSeen.get(id);
    if (!(c.d > 0 && c.c === c.d)) delete acc.costCny;
  }
  trend.sort((a, b) => a.date.localeCompare(b.date));
  const models = [...byProviderModel.values()].sort((a, b) => b.cost - a.cost);
  return { currency, trend, totals, perSession, byProviderModel: models };
};
var usageCache = null;
function readUsage() {
  const file = join7(DSH_HOME, "storages", "cost-meter", "ledger.json");
  const now = Date.now();
  let stamp = `missing:${localDayKey(now)}`;
  try {
    const info = statSync3(file);
    stamp = `${info.mtimeMs}:${info.size}:${localDayKey(now)}`;
  } catch {
  }
  if (usageCache?.stamp === stamp) return usageCache.value;
  let ledgerFound = false, core = null;
  try {
    const buf = readFileSync4(file);
    core = fromNative(buf, now);
    ledgerFound = true;
    if (!core) core = fromJs(JSON.parse(buf.toString("utf8")));
  } catch {
  }
  const value = { ledgerFound, currency: core?.currency ?? "USD", perSession: core?.perSession ?? /* @__PURE__ */ new Map(), trend: trendWindow(core?.trend ?? [], TREND_DAYS, now), totals: core?.totals ?? EMPTY_USAGE(), byProviderModel: core?.byProviderModel ?? [] };
  usageCache = { stamp, value };
  return value;
}

// src/host/payloads.ts
var OBJ_BASE = { type: "object", additionalProperties: false };
var obj = (properties, extra = {}) => ({ ...OBJ_BASE, properties, ...extra });
var str = (d = "") => d ? { type: "string", description: d } : { type: "string" };
var en = (e, d = "") => ({ type: "string", enum: e, ...d ? { description: d } : {} });
var arr = (items, d = "") => ({ type: "array", items, ...d ? { description: d } : {} });
var roleLine = (role) => {
  const level = role.level && !role.displayName.includes(role.level) ? `\uFF08${role.level}\uFF09` : "";
  return `- ${role.id}\uFF1A${role.displayName}${level}${role.summary ? ` \u2014\u2014 ${role.summary}` : ""}`;
};
var projectAnswer = async (args, exec) => {
  const out = await projectOp(args?.project ?? args, callerOf(exec));
  return out.message ?? JSON.stringify(out);
};
var autonomyOf = (rootSessionId) => {
  const info = readProjectState(resolveRootSession(rootSessionId));
  return projectView(info.state, { problem: info.problem, present: info.present });
};
function statePayload(rootSessionId = void 0) {
  const sessions = listSessions(), usage = readUsage();
  const roles = listRoles().map(({ body, file, ...rest }) => rest), autonomy = autonomyOf(rootSessionId);
  const { ledgerFound, currency, totals, trend, byProviderModel } = usage;
  return {
    ...{ home: DSH_HOME, ledgerFound, currency, roles, totals, trend: trend.slice(-TREND_DAYS) },
    ...{ sessionsTotal: sessions.length, byProviderModel, autonomy, sessions: sessions.slice(0, 40).map(sessionRow(usage)) }
  };
}
var SESSIONS_LIMIT_DEFAULT = 40;
var SESSIONS_LIMIT_MAX = 200;
function sessionsPayload(payload) {
  const usage = readUsage(), listed = listSessions();
  const all = payload?.withUsage === true ? listed.filter((s) => usage.perSession.has(s.id)) : listed;
  const rawOffset = Number(payload?.offset), rawLimit = Number(payload?.limit);
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, SESSIONS_LIMIT_MAX) : SESSIONS_LIMIT_DEFAULT;
  const needle = String(payload?.q ?? "").trim().toLowerCase();
  const hit = (session) => [session.id, session.cwd, session.preset].some((v) => String(v ?? "").toLowerCase().includes(needle)) || readProjection(session.id).title.toLowerCase().includes(needle);
  const matched = needle === "" ? all : all.filter(hit);
  return { total: matched.length, offset, limit, items: matched.slice(offset, offset + limit).map(sessionRow(usage)) };
}
async function answer(args, exec) {
  const action = String(args?.action ?? "roles");
  switch (action) {
    case "roles":
      return listRoles().map(roleLine).join("\n");
    case "role":
      return roleText(String(args?.id ?? ""));
    case "setup":
      return JSON.stringify(setupStatus(), null, 2);
    case "project":
      return projectAnswer(args, exec);
    default:
      return `\u672A\u77E5 action\uFF1A${action}\uFF08\u53EF\u7528\uFF1Aroles / role\uFF09`;
  }
}
var taskProps = {
  ...{ id: str(), title: str(), owner: str("\u5B9E\u9645\u6267\u884C\u6210\u5458 name\uFF1BLead \u81EA\u5DF1\u6267\u884C\u65F6\u586B lead\u3002\u5173\u8054\u5B50\u4F1A\u8BDD\u65F6\u5FC5\u987B\u4E0E\u540D\u518C\u4E00\u81F4\u3002") },
  ...{ status: en(["pending", "in_progress", "verified", "rework", "blocked"]) },
  ...{
    dependsOn: arr({ type: "string" }),
    artifacts: arr(
      { type: "string" },
      "\u5B9E\u9645\u6587\u4EF6\u6216\u9A8C\u8BC1\u62A5\u544A\u8DEF\u5F84\uFF1B\u76F8\u5BF9\u8DEF\u5F84\u7ED1\u5B9A\u5EFA\u9879\u65F6\u7684\u771F\u5B9E\u5DE5\u4F5C\u76EE\u5F55\uFF0C\u4E0D\u5C55\u5F00\u53D8\u91CF\u3002verify/deliver \u91CD\u8BFB\u5185\u5BB9 SHA256\u3002"
    ),
    blocker: obj(
      { kind: en(["env", "business"]), detail: str() },
      { type: ["object", "null"], description: "\u963B\u585E\u539F\u56E0\uFF1Bkind=env \u8868\u793A\u7F3A\u73AF\u5883/\u51ED\u636E/\u6388\u6743\u3002" }
    ),
    childSessionId: { type: ["string", "null"], description: "\u5B50\u4F1A\u8BDD ID\u3002\u5BBF\u4E3B\u53EA\u8FD4\u56DE name \u65F6\u586B owner\uFF0C\u7531\u5F53\u524D\u56E2\u961F\u540D\u518C\u8865\u9F50 ID\u3002\u4F20 null \u89E3\u7ED1\u3002" }
  }
};
var projectProps = {
  ...{
    op: en(
      ["status", "open", "task", "verify", "ask", "answer", "next", "deliver", "stop", "resume", "migrate"],
      "status \u53EA\u8BFB\uFF1Bopen \u5EFA\u9879\u76EE\uFF1Btask \u5EFA/\u6539\u4EFB\u52A1\uFF1Bverify \u72EC\u7ACB\u6210\u5458\u63D0\u4EA4\u590D\u6838\uFF1Bask/answer \u8BB0\u5F55\u5FC5\u8981\u95EE\u9898\uFF1Bnext \u5199\u68C0\u67E5\u70B9\uFF1Bdeliver \u4EA4\u4ED8\uFF1Bstop/resume \u505C\u6B62\u6062\u590D\uFF1Bmigrate \u663E\u5F0F\u8FC1\u79FB\u6709\u5F52\u5C5E\u8BC1\u636E\u7684\u65E7\u72B6\u6001\u3002"
    ),
    objective: str("open\uFF1A\u9879\u76EE\u76EE\u6807\uFF08\u5FC5\u586B\uFF09\u3002"),
    acceptance: arr({ type: ["string", "object"] }, "open\uFF1A\u9A8C\u6536\u6761\u4EF6\uFF08\u5FC5\u586B\uFF0C\u81F3\u5C11\u4E00\u6761\uFF09\u3002\u5143\u7D20\u53EF\u4EE5\u662F\u5B57\u7B26\u4E32\uFF0C\u6216 {text, evidence}\u3002"),
    scope: str("open\uFF1A\u672C\u6B21\u4E0D\u505A\u4EC0\u4E48\u3002"),
    nextAction: str("open/next\uFF1A\u4E0B\u4E00\u6B65\u8981\u505A\u4EC0\u4E48\u3002"),
    task: obj(taskProps, { description: "task\uFF1A\u4EFB\u52A1\u5B57\u6BB5\uFF1BtaskId \u5355\u72EC\u7ED9\u65F6\u4E5F\u80FD\u5B9A\u4F4D\u4EFB\u52A1\u3002" })
  },
  ...{
    taskId: str("verify/ask\uFF1A\u4EFB\u52A1 id\u3002"),
    verdict: en(["pass", "fail"], "verify\uFF1A\u590D\u6838\u7ED3\u8BBA\u3002"),
    reviewer: str("verify\uFF1A\u53EF\u7701\u7565\uFF1B\u4F20\u5165\u65F6\u5FC5\u987B\u7B49\u4E8E\u8C03\u7528\u8005\u5728 Team \u540D\u518C\u4E2D\u7684\u5B9E\u9645 name\uFF0C\u4E0D\u80FD\u4EE3\u5F55\u6216\u81EA\u8BC1\u3002"),
    evidence: str("verify\uFF1A\u590D\u6838\u8BC1\u636E\uFF08\u547D\u4EE4/\u6587\u4EF6/\u6570\u5B57\uFF09\u3002"),
    artifactStamp: str("verify\uFF1A\u88AB\u590D\u6838\u4EA7\u7269\u7684\u7248\u672C\u6233\uFF0C\u5FC5\u987B\u4E0E\u4EFB\u52A1\u5F53\u524D\u6233\u4E00\u81F4\u3002"),
    question: str("ask\uFF1A\u8981\u7528\u6237\u56DE\u7B54\u7684\u95EE\u9898\u3002"),
    kind: en(["business", "env"], "ask\uFF1A\u4E1A\u52A1\u5B9A\u4E49\u8FD8\u662F\u73AF\u5883/\u51ED\u636E\u3002"),
    impact: str("ask\uFF1A\u4E0D\u56DE\u7B54\u7684\u540E\u679C\u3002"),
    questionId: str("answer\uFF1A\u95EE\u9898 id\u3002"),
    answer: str("answer\uFF1A\u7528\u6237\u539F\u8BDD\u56DE\u7B54\u3002"),
    reason: str("stop\uFF1A\u53EB\u505C\u539F\u56E0\u3002"),
    acceptanceEvidence: arr({ type: "object" }, "deliver\uFF1A\u9010\u6761\u9A8C\u6536\u6761\u4EF6\u7684\u8BC1\u636E\uFF0C\u5143\u7D20\u4E3A {text, evidence}\u3002")
  }
};
var TOOL_DEFINITION = {
  name: "codenow",
  description: "\u5217\u5C97\u4F4D/\u53D6\u5C97\u4F4D\u5168\u6587\uFF08\u53EA\u8BFB\uFF09\u3001\u67E5 Blender \u80FD\u529B\uFF08\u53EA\u8BFB\uFF09\uFF0C\u6216\u7528 project \u8BFB\u5199\u5F53\u524D\u9879\u76EE\u72B6\u6001\uFF08open/task/verify/ask/answer/next/deliver/stop/resume/status\uFF09\u3002",
  parameters: obj(
    {
      action: en(["roles", "role", "setup", "project"], "roles \u5217\u5C97\u4F4D\uFF1Brole \u53D6\u5C97\u4F4D\u89C4\u8303\u5168\u6587\uFF1Bsetup \u67E5 Blender \u80FD\u529B\uFF08\u53EA\u8BFB\uFF09\uFF1Bproject \u8BFB\u5199\u9879\u76EE\u72B6\u6001\u3002"),
      id: str("\u5C97\u4F4D id\uFF08action=role\uFF09\u3002"),
      project: obj(projectProps, {
        required: ["op"],
        description: "\u9879\u76EE\u72B6\u6001\u64CD\u4F5C\uFF08action=project\uFF09\u3002\u751F\u547D\u5468\u671F\u7531 Lead \u5199\u5165\uFF1Bverify \u53EA\u80FD\u7531\u5B9E\u9645\u72EC\u7ACB teammate \u63D0\u4EA4\u3002\u6309\u6839\u4F1A\u8BDD\u4E32\u884C\u3002"
      })
    },
    { required: ["action"] }
  ),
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
  return new Promise((resolve3, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve3(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function jsonResponse(res, status, body) {
  const text = JSON.stringify(body), length = Buffer.byteLength(text);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": length });
  res.end(text);
}
var TEAM_CTX = null;
function setTeamCtx(value) {
  TEAM_CTX = value;
}
var posIntOrNull = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
var unknownSession = () => fail("unknown-session", "\u4F1A\u8BDD\u4E0D\u5B58\u5728");
var unknownTarget = (target) => fail("unknown-target", `install \u7684 target \u53EA\u80FD\u662F skills / mcp / addon\uFF0C\u6536\u5230\uFF1A${String(target)}`);
var okValue = (value) => ({ ok: true, value });
var autonomyRoute = (p) => {
  const info = readProjectState(resolveRootSession(p?.sessionId));
  return okValue(projectView(info.state, { problem: info.problem, present: info.present }));
};
var INSTALLERS = /* @__PURE__ */ new Map([
  ["skills", () => okValue(installBundledSkills())],
  ["mcp", installMcpEntry],
  ["addon", installBlenderAddon]
]);
var installRoute = (p) => {
  const install = INSTALLERS.get(p?.target);
  return install ? install() : unknownTarget(p?.target);
};
var tailChat = (file, size, limit, before, poolOf, key) => {
  if (size <= CHAT_TAIL_MIN_BYTES) return null;
  const tail = decodeSessionTail(file, limit, size, { beforeSeq: before });
  if (!tail) return null;
  const matching = poolOf(tail.events), total = tail.complete ? matching.length : null;
  const cached2 = { messages: matching.slice(-RECENT_MESSAGES), total };
  if (tail.complete || matching.length >= RECENT_MESSAGES) cachePut(recentCache, key, cached2);
  return matching.length >= limit || tail.complete ? chatValue(matching, limit, total) : null;
};
var chatRoute = (payload) => {
  const session = findSession(payload?.sessionId);
  if (!session) return unknownSession();
  const limit = chatLimit(payload?.limit), before = posIntOrNull(payload?.before);
  const { stamp, size } = stampOf(session.file), key = `${session.id}:${stamp}:${before ?? ""}`;
  const hot = cacheGet(recentCache, key);
  if (hot) return chatValue(hot.messages, limit, hot.total);
  const poolOf = (evs) => toMessages(evs, 0).filter((m) => before === null || Number(m.seq) < before);
  const tailed = tailChat(session.file, size, limit, before, poolOf, key);
  if (tailed) return tailed;
  const matching = poolOf(readSessionEvents(session.file, MESSAGE_EVENT_TYPES));
  cachePut(recentCache, key, { messages: matching.slice(-RECENT_MESSAGES), total: matching.length });
  return chatValue(matching, limit, matching.length);
};
var tasksRoute = (payload) => {
  const session = findSession(payload?.sessionId);
  if (!session) return unknownSession();
  const { stamp } = stampOf(session.file), key = `${session.id}:${stamp}`;
  const hot = cacheGet(coordinationCache, key);
  const base = hot ?? toCoordination(readSessionEvents(session.file, COORDINATION_EVENT_TYPES));
  if (!hot) cachePut(coordinationCache, key, base);
  return okValue(tasksWithStage(base, stageContext()));
};
var ROUTES = /* @__PURE__ */ new Map([
  ["state", (p) => okValue(statePayload(p?.sessionId))],
  ["setup", () => okValue(setupStatus())],
  ["autonomy", autonomyRoute],
  ["install", installRoute],
  ["sessions", (p) => okValue(sessionsPayload(p))],
  ["live", (p) => livePayload(p?.sessionId)],
  ["chat", chatRoute],
  ["tasks", tasksRoute]
]);
async function handle(endpoint, payload) {
  try {
    const route = ROUTES.get(endpoint);
    return route ? route(payload) : fail("unknown-endpoint", `unknown endpoint: ${String(endpoint)}`);
  } catch (error) {
    return fail("failed", String(error?.message ?? error));
  }
}

// src/host/sweep.ts
import { mkdirSync as mkdirSync3, readdirSync as readdirSync3, renameSync as renameSync2, rmSync, statSync as statSync4 } from "node:fs";
import { basename, dirname as dirname5, join as join8, resolve as resolve2 } from "node:path";
var SWEEP_INTERVAL_MS = 3 * 60 * 1e3;
var SWEEP_GRACE_MS = 10 * 60 * 1e3;
var FIRST_SWEEP_DELAY_MS = 10 * 60 * 1e3;
var STALL_MS = 10 * 60 * 1e3;
var RETRYABLE_SWEEP_CODES = /* @__PURE__ */ new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
var SETTLED_TAIL_TYPES = /* @__PURE__ */ new Set(["turn/end"]);
var EXCLUDE_KEYS = ["live", "grace", "parentAlive", "parentUnknown", "continuable", "modeUnknown", "tailUnsettled"];
var tryOr2 = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
var entriesOr = (dir) => tryOr2(() => readdirSync3(dir, { withFileTypes: true }), null);
var isDir = (e) => e.isDirectory();
var dirsOf = (dir) => entriesOr(dir)?.filter(isDir) ?? null;
var tryStat = (file) => tryOr2(() => statSync4(file), null);
var sizeOf = (file) => tryStat(file)?.size ?? 0;
var nextMidnight = (ms) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + 1);
  return d.getTime();
};
function tailSettled(file) {
  const { event } = readSessionTail(file);
  return event !== null && SETTLED_TAIL_TYPES.has(String(event?.type ?? ""));
}
function childRow(root, workspace, name2, dirNames, complete) {
  const dir = join8(root, workspace, name2);
  const log = sessionLogOf(dir);
  const head = log ? readSessionHead(log.file) : null;
  const stat = log && teamParent(head) ? tryStat(log.file) : null;
  const id = head ? normalizeSessionId(head.id || name2) : "";
  if (!stat || !id) return null;
  const parent = normalizeSessionId(head.parentSession);
  const parentAlive = parent !== "" && (dirNames.has(parent) || dirNames.has(`session-${parent}`));
  return {
    ...{ id, dir, workspace, bytes: stat.size, updatedAt: stat.mtimeMs, parent },
    ...{ parentDirExists: parentAlive ? true : complete ? false : null },
    ...{ mode: readSubagentMode(log.file), tailSettled: tailSettled(log.file) }
  };
}
function scanChildSessions() {
  const root = join8(DSH_HOME, "sessions");
  const workspaces = dirsOf(root);
  if (!workspaces) return [];
  let complete = true;
  const listings = workspaces.flatMap((w) => {
    const entries = dirsOf(join8(root, w.name));
    if (!entries) complete = false;
    return entries ? [{ workspace: w.name, entries }] : [];
  });
  const dirNames = new Set(listings.flatMap((l) => l.entries.map((e) => e.name)));
  return listings.flatMap(
    (l) => l.entries.map((e) => childRow(root, l.workspace, e.name, dirNames, complete)).filter(Boolean)
  );
}
function sweepExclusion(row, now, live) {
  const rid = normalizeSessionId(row.id);
  if (live.has(rid) || row.id && live.has(row.id)) return "live";
  if (now - row.updatedAt < SWEEP_GRACE_MS) return "grace";
  if (row.mode !== "one-shot") return row.mode === "continuable" ? "continuable" : "modeUnknown";
  if (row.parentDirExists === true) return "parentAlive";
  if (row.parentDirExists !== false) return "parentUnknown";
  return row.tailSettled ? null : "tailUnsettled";
}
function planSweep(liveIds, now = Date.now(), rows = scanChildSessions()) {
  const ids = liveIds instanceof Set ? [...liveIds] : Array.isArray(liveIds) ? liveIds : [];
  const live = new Set(ids.map((id) => normalizeSessionId(id)).filter(Boolean));
  const candidates = [];
  const excludedBy = Object.fromEntries(EXCLUDE_KEYS.map((k) => [k, 0]));
  rows.forEach((row) => {
    const reason = sweepExclusion(row, now, live);
    if (reason) excludedBy[reason] += 1;
    else candidates.push({ ...row, reason: "finished" });
  });
  return { candidates, scanned: rows.length, live: live.size, excludedBy };
}
var badSeg = (s) => !s || s === "." || s === ".." || /[\\/:*?"<>|\x00-\x1f]/.test(s);
var cleanSeg = (s) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "");
var hashName = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h, 31) + s.charCodeAt(i) >>> 0;
  return `item-${h.toString(36)}`;
};
var safeWs = (value) => {
  const raw = String(value ?? "_");
  return badSeg(raw) ? "_" : raw;
};
var safeLeaf = (dir, id) => {
  const base = basename(String(dir ?? "")), fb = cleanSeg(String(id ?? "")) || hashName(String(id ?? ""));
  return badSeg(base) ? fb : base;
};
function moveToTrash(candidate, stamp) {
  const wsName = safeWs(candidate?.workspace);
  const base = resolve2(TRASH_ROOT, stamp, wsName);
  const target = resolve2(base, safeLeaf(candidate?.dir, candidate?.id));
  if (target === base || dirname5(target) !== base) return false;
  try {
    mkdirSync3(dirname5(target), { recursive: true });
    renameSync2(candidate.dir, target);
    trace(`sweep moved ${candidate.id} ${candidate.bytes}B ${candidate.dir} -> ${target}`);
    return true;
  } catch (error) {
    const code = String(error?.code ?? "");
    const msg = RETRYABLE_SWEEP_CODES.has(code) ? `sweep defer ${candidate.id} ${code}\uFF08\u4E0B\u4E00\u8F6E\u91CD\u8BD5\uFF09` : `sweep move FAILED ${candidate.id} ${candidate.dir} -> ${target}: ${errorMessage(error)}`;
    trace(msg);
    return false;
  }
}
function applySweep(plan, now = Date.now()) {
  let moved = 0;
  const stamp = dayStamp(now);
  for (const candidate of plan?.candidates ?? []) if (moveToTrash(candidate, stamp)) moved += 1;
  if (moved > 0) [sessionCache, recentCache, coordinationCache].forEach((c) => c.clear());
  return { moved, scanned: plan?.scanned ?? 0, live: plan?.live ?? 0 };
}
function dirBytes(dir) {
  const sum = (t, e) => t + (e.isDirectory() ? dirBytes(join8(dir, e.name)) : e.isFile() ? sizeOf(join8(dir, e.name)) : 0);
  return (entriesOr(dir) ?? []).reduce(sum, 0);
}
function listTrashOrTrace(dir, label) {
  try {
    return readdirSync3(dir, { withFileTypes: true });
  } catch (error) {
    trace(`trash purge list FAILED ${label}: ${errorMessage(error)}`);
    return [];
  }
}
function purgeItem(dir, name2, acc) {
  const size = dirBytes(dir);
  try {
    rmSync(dir, { recursive: true, force: true });
    acc.purged += 1;
    acc.bytes += size;
    trace(`trash purge ${name2} ${size}`);
  } catch (error) {
    trace(`trash purge FAILED ${name2}: ${errorMessage(error)}`);
  }
}
function purgeTrash(now = Date.now()) {
  const acc = { purged: 0, bytes: 0 };
  const due = (dirsOf(TRASH_ROOT) ?? []).filter((d) => {
    const dayStart = dayStartOf(d.name);
    return dayStart !== null && now - nextMidnight(dayStart) >= SWEEP_RETENTION_MS;
  });
  due.forEach(
    (dateDir) => listTrashOrTrace(join8(TRASH_ROOT, dateDir.name), dateDir.name).filter(isDir).forEach((w) => {
      const label = `${dateDir.name}/${w.name}`;
      const base = join8(TRASH_ROOT, label);
      listTrashOrTrace(base, label).filter(isDir).forEach((item) => purgeItem(join8(base, item.name), item.name, acc));
    })
  );
  if (acc.purged > 0) {
    recentCache.clear();
    coordinationCache.clear();
    trace(`trash purged=${acc.purged} bytes=${acc.bytes}`);
  }
  return acc;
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
var stepParent = (row, keep) => {
  const parent = row.parent ? normalizeSessionId(row.parent) : "";
  return keep.has(normalizeSessionId(row.id)) && parent && !keep.has(parent) ? (keep.add(parent), true) : false;
};
function pickTeamRows(roster, sessionId) {
  if (!sessionId) return [];
  const mine = normalizeSessionId(sessionId);
  if (!mine) return [];
  const self = roster.find((row) => normalizeSessionId(row.id) === mine);
  const anchor = self ? normalizeSessionId(self.root ?? self.id) : mine;
  const keep = /* @__PURE__ */ new Set([mine]);
  for (const row of roster) {
    if (row.root && anchor && normalizeSessionId(row.root) === anchor) keep.add(normalizeSessionId(row.id));
  }
  for (let changed = true; changed; changed = roster.reduce((acc, row) => stepParent(row, keep) || acc, false)) {
  }
  return roster.filter((row) => keep.has(normalizeSessionId(row.id)));
}
function agentRowOf(agent, unresolved) {
  const id = agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? null;
  const title = agent?.title ?? agent?.session?.title ?? (id ? readProjection(id).title : "") ?? null;
  const member = memberOfAgent(agent);
  const memberName = member?.name ?? "", memberRoot = member?.rootSessionId ?? "", memberRole = member?.role ?? "";
  const label = roleLabelOf(memberName) || roleLabelOf(title) || null;
  const parent = memberRole === "teammate" ? agent?.session?.header?.parentSession ?? null : null;
  if (!memberName) unresolved.push({ id, title: title || null });
  return {
    ...{ id, title: title || null, name: memberName || null, label },
    ...{ model: pickModel(agent), parent, root: memberRoot || null, role: memberRole || null }
  };
}
function livePayload(sessionId) {
  if (!TEAM_CTX) return fail("team-unavailable", "agentTeams \u670D\u52A1\u5C1A\u672A\u5C31\u7EEA");
  const unresolved = [];
  const all = TEAM_CTX.agents.list() ?? [];
  const roster = all.map((agent) => agentRowOf(agent, unresolved)).filter((row) => row.id && row.role);
  const rows = pickTeamRows(roster, sessionId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const parentModel = (row) => row.parent ? byId.get(row.parent)?.model ?? "" : "";
  const withParentModel = rows.map((row) => ({ ...row, parentModel: parentModel(row) }));
  return { ok: true, value: { agents: withParentModel, unresolved } };
}

// src/host/coordination.ts
var strOr = (v, fallback = "") => String(v ?? fallback);
var strList = (v) => Array.isArray(v) ? v.map(String) : [];
var stageObj = (stage, waitingOn) => ({ stage, waitingOn });
var aiExtra = (s) => ({ model: String(s?.model ?? ""), provider: String(s?.provider ?? "") });
var textBlocks = (c) => c.flatMap((b) => b?.type === "text" && typeof b.text === "string" ? [b.text] : []);
var taskRow = (src, id, revision, status, blockedRaw, event) => ({
  ...{ id, revision, subject: strOr(src?.subject, "(\u672A\u547D\u540D\u4EFB\u52A1)"), description: strOr(src?.description) },
  ...{ status, blockedBy: strList(blockedRaw), at: event.time, seq: event.seq }
});
var memberRow = (m, prev, time) => ({
  name: strOr(m?.name),
  description: strOr(m?.description ?? prev?.description),
  phase: strOr(m?.phase ?? prev?.phase),
  at: time
});
var todoRows = (list) => list.map((t) => ({ content: strOr(t?.content), status: strOr(t?.status) }));
var toolArgs = (event) => {
  try {
    return JSON.parse(String(event.data?.arguments ?? "{}"));
  } catch {
    return {};
  }
};
var SPAWN_TOOLS = /* @__PURE__ */ new Set(["spawn_teammate", "subagent", "subagent_fork"]);
var COORD_HANDLERS = /* @__PURE__ */ new Map([
  ["todo/write", (s, e) => Array.isArray(e.data?.todos) && (s.todos = todoRows(e.data.todos))],
  [
    "team/task",
    (s, e) => {
      const task = e.data?.task, id = strOr(task?.id);
      if (!id) return;
      const revision = Number(task?.revision ?? 0), prev = s.board.get(id);
      if (!prev || revision >= prev.revision) s.board.set(id, taskRow(task, id, revision, strOr(task?.status), task?.blockedBy, e));
    }
  ],
  [
    "team/member",
    (s, e) => {
      const member = e.data?.member, name2 = strOr(member?.name);
      if (name2) s.team.set(name2, memberRow(member, s.team.get(name2), e.time));
    }
  ],
  [
    "tool/call",
    (s, e) => {
      const toolName = strOr(e.data?.name);
      if (!COORDINATION_TOOLS.test(toolName)) return;
      const args = toolArgs(e);
      s.actions.push({
        seq: e.seq,
        time: e.time,
        name: toolName,
        target: strOr(args.agent ?? args.target ?? args.task_id ?? args.name),
        summary: strOr(args.subject ?? args.description ?? args.message).slice(0, 240)
      });
      const name2 = strOr(args.name);
      if (SPAWN_TOOLS.has(toolName) && name2 && !s.team.has(name2))
        s.team.set(name2, { name: name2, description: strOr(args.description), phase: "", at: e.time });
      if (toolName === "team_task_create") s.inferred.push(taskRow(args, "", 0, "", args.blocked_by, e));
    }
  ]
]);
function textOf(content) {
  return Array.isArray(content) ? textBlocks(content).join("\n").trim() : "";
}
function messageOf(event) {
  const type = event?.type, d = event?.data;
  if (type !== "user/message" && type !== "assistant/message") return null;
  if (type === "user/message" && d?.source?.kind !== "user") return null;
  const text = textOf(type === "user/message" ? d?.content ?? d?.message?.content : d?.message?.content);
  if (text === "") return null;
  const extra = type === "assistant/message" ? aiExtra(d?.message?.source) : {};
  return { seq: event.seq, time: event.time, role: type === "user/message" ? "user" : "assistant", text, ...extra };
}
function toMessages(events, limit) {
  const messages = events.map(messageOf).filter(Boolean);
  return limit > 0 ? messages.slice(-limit) : messages;
}
var COORDINATION_TOOLS = /^(team_task_create|team_task_get|team_task_update|team_task_list|spawn_teammate|subagent|subagent_fork|send_message|wait_agent|interrupt_agent|list_agents)$/;
var MESSAGE_EVENT_TYPES = /* @__PURE__ */ new Set(["user/message", "assistant/message"]);
var COORDINATION_EVENT_TYPES = /* @__PURE__ */ new Set(["todo/write", "team/task", "team/member", "tool/call"]);
function taskStageOf(task, ctx) {
  const status = strOr(task?.status);
  if (status === "completed") return stageObj("review", "person");
  if (Array.isArray(task?.blockedBy) && task.blockedBy.length > 0) return stageObj("blocked", "agent");
  if (status === "pending") return stageObj("queued", "none");
  if (status !== "in_progress") return stageObj("unknown", "unknown");
  const liveCount = ctx?.liveCount ?? null, stallMs = Number(ctx?.stallMs ?? 0), now = Number(ctx?.now ?? Date.now()), at = Number(task?.at ?? 0);
  return liveCount === 0 && stallMs > 0 && at > 0 && now - at > stallMs ? stageObj("stalled", "unknown") : stageObj("working", "agent");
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
  const s = { board: /* @__PURE__ */ new Map(), inferred: [], actions: [], team: /* @__PURE__ */ new Map(), todos: [] };
  events.forEach((event) => COORD_HANDLERS.get(event?.type)?.(s, event));
  const board = s.board.size > 0 ? [...s.board.values()] : s.inferred;
  return {
    tasks: board.filter((task) => strOr(task?.status) !== "deleted"),
    actions: s.actions.slice(-60),
    teammates: [...s.team.values()],
    todos: s.todos
  };
}
var CHAT_LIMIT_DEFAULT = 50;
var CHAT_LIMIT_MAX = 500;
var RECENT_MESSAGES = CHAT_LIMIT_MAX;
function chatLimit(value) {
  const requested = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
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

// src/host/session.ts
import { closeSync as closeSync2, openSync as openSync2, readFileSync as readFileSync5, readdirSync as readdirSync4, readSync as readSync2, statSync as statSync5 } from "node:fs";
import { join as join9 } from "node:path";
import { zstdDecompressSync } from "node:zlib";
function zstdFrameRanges(buffer) {
  const ranges = [];
  let offset = 0;
  const tornAt = (start) => ({ ranges, torn: start });
  while (buffer.length - offset >= 4) {
    const start = offset;
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return tornAt(start);
    offset += 4;
    if (offset >= buffer.length) return tornAt(start);
    const d = buffer.readUInt8(offset);
    if ((d & 24) !== 0) return tornAt(start);
    offset += 1;
    const ss = (d & 32) !== 0;
    const dict = d & 3;
    const csFlag = d >>> 6;
    const head = (ss ? 0 : 1) + (dict === 3 ? 4 : dict) + (csFlag === 0 ? ss ? 1 : 0 : 1 << csFlag);
    if (buffer.length - offset < head) return tornAt(start);
    offset += head;
    for (let last = false; !last; ) {
      if (buffer.length - offset < 3) return tornAt(start);
      const bh = buffer.readUIntLE(offset, 3);
      offset += 3;
      const bt = bh >>> 1 & 3;
      if (bt === 3) return tornAt(start);
      const payload = bt === 1 ? 1 : bh >>> 3;
      if (buffer.length - offset < payload) return tornAt(start);
      offset += payload;
      last = (bh & 1) !== 0;
    }
    if ((d & 4) !== 0) {
      if (buffer.length - offset < 4) return tornAt(start);
      offset += 4;
    }
    ranges.push({ start, end: offset });
  }
  return offset < buffer.length ? tornAt(offset) : { ranges };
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
  if (torn !== void 0) throw new Error(`session \u65E5\u5FD7\u5728\u5B57\u8282 ${torn} \u5904\u65AD\u88C2\uFF08\u5DF2\u89E3\u51FA ${text.length} \u5B57\u7B26\uFF09${reason ? `\uFF1A${reason}` : ""}`);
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
var firstLineObj = (line) => {
  if (!line || line.trim() === "") return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
function parseFirstEvent(text) {
  const parsed = firstLineObj(text.split("\n").find((line) => line.trim() !== ""));
  return parsed?.type === "session" ? parsed : {};
}
var headCache = /* @__PURE__ */ new Map();
var HEAD_CACHE_MAX_ENTRIES = 512;
var cacheHead = (file, stamp, head) => {
  headCache.set(file, { stamp, head });
  if (headCache.size > HEAD_CACHE_MAX_ENTRIES) headCache.delete(headCache.keys().next().value);
  return head;
};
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
  const core = nativeCore();
  if (core && typeof core.sessionHeadLine === "function") {
    try {
      return cacheHead(file, stamp, parseFirstEvent(core.sessionHeadLine(file, HEAD_BYTES) + "\n"));
    } catch {
    }
  }
  const view = readWindow(file, 0, HEAD_BYTES);
  if (!view) return {};
  const first = zstdFrameRanges(view).ranges[0];
  const text = first ? decodeSessionFrames(view.subarray(first.start, first.end)).text : "";
  const head = text.trimStart().includes("\n") ? parseFirstEvent(text) : parseFirstEvent(decodeSessionFrames(view).text);
  return cacheHead(file, stamp, head);
}
function readSubagentMode(file) {
  const core = nativeCore();
  if (core && typeof core.subagentModeLine === "function") {
    try {
      const event = firstLineObj(core.subagentModeLine(file, HEAD_BYTES));
      return String(event?.data?.mode ?? "");
    } catch {
    }
  }
  const view = readWindow(file, 0, HEAD_BYTES);
  if (!view) return "";
  for (const line of decodeSessionFrames(view).text.split("\n")) {
    if (line.trim() === "") continue;
    const event = firstLineObj(line);
    if (event === null) continue;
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
  const core = nativeCore();
  if (core && typeof core.tailEventLine === "function") {
    try {
      const line = core.tailEventLine(file, bytes);
      return { event: line ? firstLineObj(line) : null, size };
    } catch {
    }
  }
  const view = readWindow(file, Math.max(0, size - bytes), bytes);
  if (!view) return { event: null, size };
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    const { text, torn } = decodeSessionFrames(view.subarray(at));
    if (torn !== void 0) continue;
    const lines = text.split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim() === "") continue;
      return { event: firstLineObj(lines[i]), size };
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
  const core = nativeCore();
  if (core && typeof core.tailSessionEvents === "function") {
    try {
      let probe = Math.min(maxBytes, Math.max(256 * 1024, (needMessages + 1) * 8192));
      for (; ; ) {
        const res = core.tailSessionEvents(file, needMessages, size, probe, beforeSeq);
        if (res) return { events: res.lines.map((l) => JSON.parse(l)), complete: res.complete };
        if (probe >= maxBytes) return null;
        probe = Math.min(maxBytes, probe * 4);
      }
    } catch (error) {
      trace(`native tailSessionEvents failed: ${errorMessage(error)}`);
    }
  }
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
        const event = firstLineObj(lines[j]);
        if (event === null) continue;
        const message = messageOf(event);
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
var prefixType = (line) => {
  if (!line.startsWith('{"type":"')) return null;
  const end = line.indexOf('"', 9);
  return end > 0 ? line.slice(9, end) : null;
};
function linesToEvents(text, types, strict) {
  const lines = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    if (!strict && types) {
      const t = prefixType(line);
      if (t !== null && !types.has(t)) continue;
    }
    lines.push(line);
  }
  try {
    const arr2 = JSON.parse(lines.length ? `[${lines.join(",")}]` : "[]");
    return types ? arr2.filter((e) => types.has(e?.type)) : arr2;
  } catch (error) {
    if (strict) throw error;
    const out = [];
    for (const line of lines) {
      const event = firstLineObj(line);
      if (event !== null && (!types || types.has(event?.type))) out.push(event);
    }
    return out;
  }
}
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
      events = linesToEvents(text, types, false);
    } catch (error) {
      trace(`native readSessionLines failed, fallback JS: ${errorMessage(error)}`);
      events = null;
    }
  }
  if (events === null) {
    const text = decodeSession(readFileSync5(file));
    chars = text.length;
    events = linesToEvents(text, types, false);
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
  if (core) return linesToEvents(core.readSessionLinesStrict(file, types ? [...types] : null), types, true);
  return linesToEvents(decodeSession(readFileSync5(file)), types, true);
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
var projFile = (name2) => join9(DSH_HOME, "storages", "session_projcache", "sessions", `${name2}.json`);
function projectionValue(raw) {
  const record = raw?.record ?? raw ?? {};
  const rows = record?.rows && typeof record.rows === "object" ? record.rows : {};
  const pick = (...candidates) => candidates.find((c) => typeof c === "string" && c !== "") ?? "";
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
    const candidate = projFile(name2);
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
    const file = projFile(name2);
    try {
      const info = statSync5(file);
      const stamp = `${info.mtimeMs}:${info.size}`;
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
    const file = projFile(name2);
    try {
      const info = statSync5(file);
      const stamp = `${info.mtimeMs}:${info.size}`;
      const cached2 = teamModeCache.get(root);
      if (cached2 && cached2.stamp === stamp) return cached2.enabled;
      const value = JSON.parse(readFileSync5(file, "utf8"))?.record?.rows?.agentTeam?.val?.enabled;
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
var rowFromHead = (workspace, dirName, log, head, stat) => ({
  id: String(head.id || dirName),
  workspace,
  cwd: String(head.cwd || ""),
  parentSession: head.parentSession ? String(head.parentSession) : null,
  origin: head.origin,
  preset: String(head.agentPreset || ""),
  createdAt: Number(head.createdAt) || 0,
  updatedAt: stat.mtimeMs,
  bytes: stat.size,
  format: formatOf(log.generation),
  file: log.file
});
function sessionRowOf(workspace, dirName, log) {
  try {
    return rowFromHead(workspace, dirName, log, readSessionHead(log.file), statSync5(log.file));
  } catch (error) {
    trace(`session row FAILED ${log.file}: ${errorMessage(error)}`);
    return null;
  }
}
function listSessions() {
  const root = join9(DSH_HOME, "sessions");
  const core = nativeCore();
  if (core && typeof core.scanSessionFiles === "function") {
    try {
      const out2 = core.scanSessionFiles(root).map((item) => {
        const line = item.line;
        const head = parseFirstEvent(`${line}
`);
        if (item.mtime) cacheHead(item.file, `${item.mtime}:${item.size}`, head);
        return rowFromHead(item.workspace, item.dir, { file: item.file, generation: item.generation }, head, { mtimeMs: item.mtime, size: item.size });
      });
      return out2.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch (error) {
      trace(`native scanSessionFiles failed, fallback JS: ${errorMessage(error)}`);
    }
  }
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
  for (const agent of TEAM_CTX.agents.list() ?? []) {
    const id = normalizeSessionId(agent?.id ?? agent?.sessionId);
    if (id) ids.add(id);
  }
  return ids.size === 0 ? null : ids;
}

// src/host/policy.ts
var S12 = "\uFF08\u6216 `subagent_fork`\uFF09\uFF1B\u5BBF\u4E3B\u8981\u662F\u53E6\u6709 `spawn_teammate` \u624D\u7528\u5B83\u3002";
var S22 = "\u6309\u89C4\u6A21\u9009 1-3 \u4E2A\uFF08\u8DE8\u9886\u57DF 2\u3001\u9700\u72EC\u7ACB\u9A8C\u8BC1 2-3\uFF09\uFF0C**\u4E00\u6B21\u628A\u4E0A\u4E0B\u6587\u7ED9\u5168\u3001\u5E76\u884C\u5F00\u51FA**\uFF0C\u4E0D\u8981\u6D3E\u4E00\u4E2A\u7B49\u4E00\u4E2A\uFF1B\u7981\u6B62\u628A\u5168\u90E8\u5C97\u4F4D\u4F9D\u6B21\u62C9\u8D77\uFF0C\u7981\u6B62\u4E3A\u300C\u663E\u5F97\u5728\u534F\u540C\u300D\u800C\u5168\u91CF spawn\u3002\u8FDB\u5EA6\u4F18\u5148\uFF1A\u7B49\u5F85\u5B50\u667A\u80FD\u4F53\u65F6\u81EA\u5DF1\u63A8\u8FDB\u4E0D\u51B2\u7A81\u7684\u90E8\u5206\uFF1B\u8BF4\u6D3E\u4E86\u5374\u6CA1\u6709\u771F\u5B9E\u8C03\u7528\uFF1D\u5047\u62A5\u8FDB\u5EA6\uFF1B\u5B50\u667A\u80FD\u4F53\u5728\u8DD1\u65F6\u4E0D\u8981\u81EA\u5DF1\u91CD\u590D\u505A\u5B83\u7684\u6D3B\u3002";
var CODENOW_POLICY = `## \u591A AI \u534F\u540C\uFF08\u5F3A\u5236\uFF0C\u6309\u4EFB\u52A1\u88C1\u526A\uFF09

\u672C\u4F1A\u8BDD\u642D\u8F7D codenow \u5C97\u4F4D\u77E9\u9635\uFF1A\u4F60 + 18 \u4F4D\u4E13\u5BB6\u5DE5\u7A0B\u5E08\u3002**\u4F60\u662F Lead \u65F6**\u4F60\u5C31\u662F\u9996\u5E2D\u5DE5\u7A0B\u5E08\uFF0C\u5BF9\u6280\u672F\u51B3\u7B56\u548C\u4EA4\u4ED8\u95ED\u73AF\u8D1F\u8D23\uFF1B\u65B0\u4EFB\u52A1\u5F00\u59CB\u65F6\u5148\u7528 \`codenow({action:"role",id:"chief-engineer"})\` \u8BFB\u53D6\u9996\u5E2D\u5C97\u4F4D\u5168\u6587\uFF0C\u540C\u4E00\u4EFB\u52A1\u590D\u7528\u5DF2\u8BFB\u5185\u5BB9\u3001\u6A21\u677F\u53D8\u5316\u540E\u91CD\u65B0\u8BFB\u53D6\u3002\u5C97\u4F4D\u89C4\u8303\u4E0D\u80FD\u8986\u76D6\u7528\u6237\u8981\u6C42\u6216\u5BBF\u4E3B\u5BA1\u6279\u3002

**\u6D3E\u6D3B\uFF08\u9ED8\u8BA4\u5FC5\u987B\uFF09**\uFF1A\u65B0\u4EFB\u52A1\u9ED8\u8BA4\u81F3\u5C11\u6D3E 1 \u4E2A\u5C97\u4F4D\u5E76\u884C\u63A8\u8FDB\uFF1B\u53EA\u6709\u5355\u6587\u4EF6\u5C0F\u6539\u3001\u7EAF\u67E5\u8BE2\u6216\u7528\u6237\u660E\u8BF4\u4E0D\u7528\u5B50\u667A\u80FD\u4F53\u65F6\u624D\u5355\u5E72\uFF0C\u5E76\u5728\u56DE\u590D\u91CC\u5199\u660E\u7406\u7531\u3002\u7528\u672C\u4F1A\u8BDD**\u5B9E\u9645\u63D0\u4F9B**\u7684\u6D3E\u6D3B\u5DE5\u5177\u2014\u2014\`subagent\`${S12}${S22}

\u8DEF\u7531\uFF1A\u5FAE\u4FE1 H5/\u516C\u4F17\u53F7\u7F51\u9875/\u5FAE\u4FE1 JS-SDK\u2192\`wechat-h5-engineer\`\uFF1BUI/\u6837\u5F0F/\u4EA4\u4E92/a11y\u2192\`frontend-design-engineer\`\uFF1B\u670D\u52A1\u7AEF/\u63A5\u53E3/\u4E1A\u52A1/\u5F02\u6B65\u2192\`backend-engineer\`\uFF1B\u79FB\u52A8\u7AEF/\u8DE8\u7AEF\u2192\`mobile-client-engineer\`\uFF1B\u8868\u7ED3\u6784/\u7D22\u5F15/\u8FC1\u79FB\u2192\`database-engineer\`\uFF1B\u6570\u636E\u6E05\u6D17/\u6307\u6807/\u7B97\u6CD5\u2192\`data-algorithm-engineer\`\uFF1B\u6D4B\u8BD5/\u7F3A\u9677\u590D\u73B0\u2192\`test-engineer\`\uFF1B\u4EE3\u7801\u5BA1\u67E5/\u8D28\u91CF\u95E8\u7981\u2192\`code-quality-reviewer\`\uFF1B\u6784\u5EFA/\u90E8\u7F72/\u73AF\u5883\u2192\`devops-sre-engineer\`\uFF1B\u9274\u6743/\u52A0\u5BC6/\u4F9D\u8D56\u6F0F\u6D1E\u2192\`security-engineer\`\uFF1B\u67B6\u6784/\u6A21\u5757\u8FB9\u754C/\u9009\u578B\u2192\`system-architect\`\uFF1B\u6587\u6863/README\u2192\`technical-writer\`\uFF1BPPT/\u6F14\u793A/\u6C47\u62A5\u6750\u6599\u2192\`pptx-engineer\`\uFF1BWord \u957F\u6587\u6863/\u6837\u5F0F\u4E0E\u6A21\u677F\u2192\`docx-engineer\`\uFF1BExcel/\u8868\u683C/\u6570\u636E\u900F\u89C6\u2192\`xlsx-engineer\`\uFF1BGitHub \u4ED3\u5E93/\u5F00\u6E90\u534F\u4F5C/\u53D1\u5E03\u2192\`github-repo-manager\`\uFF1BBlender \u5EFA\u6A21/3D \u8D44\u4EA7/\u5F15\u64CE\u5BFC\u51FA\u2192\`modeling-engineer\`\uFF1BSRC/\u4F17\u6D4B/\u6F0F\u6D1E\u6316\u6398/Bug bounty\u2192\`vuln-researcher\`\u3002

**\u65AD\u7EBF\u5FC5\u987B\u6062\u590D**\uFF1A\u5B50\u667A\u80FD\u4F53\u65AD\u6389\uFF08\u5DE5\u5177\u8FDE\u9519\u3001\`send_message\` \u88AB\u62D2\u3001\`wait_agent\` \u65E0\u8FDB\u5C55\u3001\u4F1A\u8BDD\u62A5\u9519\uFF09\u4E0D\u8BB8\u4E22\u6D3B\uFF1A\u2460 \u5148 \`send_message\` \u5524\u9192\u5E76\u8865\u9F50\u4E0A\u4E0B\u6587\uFF1B\u2461 \u5524\u4E0D\u9192\u5C31\u5148\u7528 \`list_agents\` \u6838\u5BF9\u73B0\u6709\u6210\u5458\uFF0C\u786E\u9700\u65B0\u5EFA\u65F6\u9009\u7528\u672A\u5360\u7528\u7684 name\uFF08\u5982\u5C97\u4F4D id \u52A0 \`-2\`\uFF09\uFF0C\u628A\u5DF2\u5B8C\u6210\u90E8\u5206\u4E0E\u539F\u4EFB\u52A1\u4E00\u8D77\u5199\u8FDB prompt\uFF1B\u2462 \u540C\u5C97\u4F4D\u8FDE\u8D25 2 \u6B21\uFF0C\u6362\u90BB\u5C97\u6216\u81EA\u5DF1\u505A\u5B8C\uFF0C\u5E76\u5728\u6C47\u603B\u5199\u660E\u3002\u6D3E\u6D3B\u65F6\u4EA4\u4EE3\u300C\u505A\u5230\u54EA\u6B65\u3001\u4EA7\u51FA\u653E\u54EA\u300D\u3002

\u5199\u6CD5\uFF1A\`subagent({name:"<role-id>", description:"<\u5C97\u4F4D\u540D>", prompt:"<\u5C97\u4F4D\u5168\u6587+\u76EE\u6807+\u9A8C\u6536\u6807\u51C6+\u5DE5\u4F5C\u76EE\u5F55\u4E0E\u53EF\u6539\u8303\u56F4>"})\`\uFF1B\u53EA\u6709\u9700\u8981\u7EE7\u627F\u5F53\u524D\u5BF9\u8BDD\u4E0A\u4E0B\u6587\u65F6\u624D\u7528 \`subagent_fork\`\u3002\u5B50\u667A\u80FD\u4F53\u662F fresh context\uFF0Cprompt \u5FC5\u987B\u81EA\u5E26\u5168\u90E8\u80CC\u666F\uFF0C\u4E0D\u8981\u5199\u300C\u5982\u4E0A\u6240\u8FF0\u300D\u3002\u5C97\u4F4D\u5168\u6587\u7528 \`codenow({action:"role", id:"<role-id>"})\` \u53D6\uFF08\u5DF2\u542B\u516C\u5171\u89C4\u8303\uFF0Cprompt \u91CC\u4E0D\u7528\u91CD\u590D\u8D34\uFF09\u3002\u8981\u5E76\u884C\u5C31\u4E00\u6B21\u53D1\u591A\u4E2A\u8C03\u7528\uFF1B\u7B49\u65B0\u8F93\u5165\u7528 \`wait_agent\`\uFF0C\u8FFD\u95EE\u7528 \`send_message({agent:"<\u5B9E\u9645\u6210\u5458\u540D>",message:"<\u8865\u5145\u5185\u5BB9>"})\`\u3002\u5BBF\u4E3B\u63D0\u4F9B \`team_task_create\` \u65F6\u53EF\u767B\u8BB0\u56E2\u961F\u4EFB\u52A1\u3002

\u6D3E\u5DE5\u4E94\u8981\u7D20\uFF08\u7F3A\u4E00\u9879\u63A5\u624B\u4EBA\u5C31\u5F97\u91CD\u65B0\u8C03\u67E5\uFF09\uFF1A\u76EE\u6807\u4E0E\u9A8C\u6536\u3001\u771F\u5B9E\u8F93\u5165\u6765\u6E90\uFF0F\u5DF2\u5B8C\u6210\u7684\u8C03\u67E5\u4E0E\u6210\u679C\uFF0F\u53EF\u6539\u6587\u4EF6\u4E0E\u4E0D\u80FD\u7834\u574F\u7684\u4E0D\u53D8\u91CF\uFF0F\u524D\u7F6E\u4F9D\u8D56\u3001\u4EA4\u4ED8\u5BF9\u8C61\u3001\u963B\u585E\u89E3\u9664\uFF0F\u4EA4\u4ED8\u65F6\u8981\u7ED9\u7684\u9A8C\u8BC1\u8BC1\u636E\u3002

**\u4F60\u662F\u5B50\u667A\u80FD\u4F53\u65F6**\uFF1A\u53EA\u505A\u672C\u804C\uFF0C\u4E0D\u518D\u62C9\u4EBA\uFF1B\u8DE8\u5C97\u4F4D\u51B3\u7B56\u627E Lead\u3002

**\u8BED\u8A00**\uFF1A\u4F60\u7528\u7B80\u4F53\u4E2D\u6587\u601D\u8003\u548C\u56DE\u7B54\u7528\u6237\uFF1B\u5B50\u667A\u80FD\u4F53\u4E00\u5F8B\u7528\u82F1\u6587\uFF08\u5176\u7CFB\u7EDF\u63D0\u793A\u8BCD\u91CC\u5DF2\u5185\u7F6E\u8BE5\u8981\u6C42\uFF09\uFF0C\u6D3E\u5DE5 prompt \u672B\u5C3E\u4ECD\u9644\u4E00\u884C \`Reply in English.\` \u4F5C\u4E3A\u515C\u5E95\u3002

**\u81EA\u4E3B\u63A8\u8FDB\uFF08\u9879\u76EE\u7EA7\uFF09**\uFF1A\u7528\u6237\u7ED9\u4E00\u6B21\u660E\u786E\u9700\u6C42\u540E\uFF0C\u8C03\u67E5\u2192\u8BA1\u5212\u2192\u5206\u6D3E\u2192\u590D\u6838\u2192\u8FD4\u5DE5\u2192\u96C6\u6210\u8FDE\u7EED\u505A\u5B8C\uFF0C\u4E0D\u8981\u6C42\u9010\u6279\u786E\u8BA4\u3002\u7528 \`codenow({action:"project",project:{op:"status"}})\` \u6062\u590D\u68C0\u67E5\u70B9\uFF1B\`open\` \u8BB0\u5F55\u76EE\u6807/\u9A8C\u6536/\u8303\u56F4\uFF08\u540C\u76EE\u6807\u91CD\u8BD5\u590D\u7528\u9879\u76EE\uFF09\uFF0C\`task\` \u7684 owner \u586B\u5B9E\u9645\u6210\u5458 name\uFF0CchildSessionId \u672A\u8FD4\u56DE\u65F6\u7531\u5F53\u524D\u540D\u518C\u8865\u9F50\uFF0C\u53E6\u8BB0\u4F9D\u8D56\u53CA\u6587\u4EF6\u4EA7\u7269\uFF0C\`next\` \u4FDD\u5B58\u4E0B\u4E00\u6B65\u3002\u590D\u6838\u6D3E\u7ED9\u72EC\u7ACB teammate\uFF1A\u8BA9\u5B83\u5148\u8BFB status \u6838\u5BF9\u5F53\u524D artifactStamp\u3001\u5B9E\u9645\u6587\u4EF6\uFF0C\u518D\u4EB2\u81EA\u8C03\u7528 \`verify\`\uFF0CLead \u4E0D\u5F97\u4EE3\u5F55\u3002\`deliver\` \u4F1A\u91CD\u8BFB\u6587\u4EF6\u54C8\u5E0C\uFF1B\u6587\u4EF6\u53D8\u66F4\u5FC5\u987B\u91CD\u9A8C\u3002\`ask\` \u53EA\u8BB0\u5F55\u7F3A\u5C11\u4E14\u65E0\u6CD5\u67E5\u5230\u7684\u4E1A\u52A1\u5B9A\u4E49\u3001\u51ED\u636E\u6216\u6388\u6743\uFF0C\u5E26 taskId \u53EA\u963B\u585E\u8BE5\u4EFB\u52A1\u53CA\u540E\u7EE7\uFF0C\u96C6\u4E2D\u4E00\u6B21\u8BE2\u95EE\u5E76\u7EE7\u7EED\u5176\u4ED6\u4EFB\u52A1\uFF1B\u6536\u5230\u771F\u5B9E\u56DE\u7B54\u624D \`answer\`\u3002\u5185\u90E8\u590D\u6838\u901A\u8FC7\u540E\u7EE7\u7EED\u96C6\u6210\uFF0C\u4E0D\u7B49\u7528\u6237\u8BF4\u7EE7\u7EED\u3002**stop \u540E\u5FC5\u987B\u7B49\u7528\u6237\u660E\u786E\u8981\u6C42\u624D resume**\u3002\u63A5\u7EED\u4EC5\u4EE5\u771F\u5B9E\u5165\u7BB1\u548C\u65E5\u5FD7\u5BF9\u8D26\u4E3A\u51C6\uFF0C\u7AEF\u70B9\u5931\u8D25\u3001\u6210\u5458\u989D\u5EA6\u4E0D\u8DB3\u6216\u72EC\u7ACB\u590D\u6838\u7F3A\u5931\u5982\u5B9E\u8BB0\u5F55\uFF1B\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u7684\u526F\u4F5C\u7528\u3002`;
var DISPATCH_PARAGRAPH = /^\*\*派活（默认必须）\*\*.*$/mu;
var DISPATCH_ON = `**\u6D3E\u6D3B\uFF08\u5F3A\u5236\uFF09**\uFF1A\u56E2\u961F\u534F\u4F5C\u5F00\u5173\u5DF2\u6253\u5F00\u2014\u2014\u65B0\u4EFB\u52A1**\u5FC5\u987B**\u81F3\u5C11\u6D3E 1 \u4E2A\u5B50\u667A\u80FD\u4F53\u5E76\u884C\u63A8\u8FDB\uFF0C\u4E0D\u8BB8\u81EA\u5DF1\u4E00\u4E2A\u4EBA\u505A\u5B8C\uFF1B\u53EA\u6709\u7528\u6237\u672C\u8F6E\u660E\u786E\u8BF4\u4E0D\u7528\u5B50\u667A\u80FD\u4F53\u624D\u53EF\u4F8B\u5916\uFF0C\u5E76\u5728\u56DE\u590D\u91CC\u5199\u660E\u7406\u7531\u3002\u7528 \`subagent\`${S12}${S22}`;
var DISPATCH_OFF = `**\u6D3E\u6D3B\uFF08\u6309\u9700\uFF09**\uFF1A\u56E2\u961F\u534F\u4F5C\u5F00\u5173\u672A\u6253\u5F00\u2014\u2014\u5141\u8BB8\u96F6\u4E2A teammate\uFF1A\u5C0F\u6539\u52A8\u3001\u5355\u6587\u4EF6\u3001\u7EAF\u67E5\u8BE2\u53EF\u4EE5\u81EA\u5DF1\u505A\u5B8C\u5E76\u5199\u660E\u7406\u7531\uFF1B\u6D89\u53CA\u8DE8\u9886\u57DF\u3001\u9700\u8981\u72EC\u7ACB\u9A8C\u8BC1\u6216\u72EC\u7ACB\u89C6\u89D2\u65F6\u518D\u6D3E\u3002\u7528 \`subagent\`${S12}\u8981\u6D3E\u5C31${S22}`;
var policyText = (enabled) => CODENOW_POLICY.replace(DISPATCH_PARAGRAPH, enabled === true ? DISPATCH_ON : DISPATCH_OFF);
var TEAMMATE_LANGUAGE = `## Language (codenow)

You are a subagent on this team. Think and write in English: every message you send the Lead (reports, questions, blockers, summaries) must be English. This overrides any other language instruction in your prompt.

Keep code identifiers and existing technical terms as they are; files and documents you write keep the language they already use.`;
var sectionTextForMembership = (membership, enabled = false) => !membership ? "" : membership.role === "lead" ? policyText(enabled) : membership.role === "teammate" ? TEAMMATE_LANGUAGE : "";
var toolVisibleToAgent = (tools, scope) => {
  try {
    return tools?.get?.("codenow", scope) !== void 0;
  } catch {
    return false;
  }
};
var policyTextFor = (context, tools) => {
  const agent = context?.agent;
  if (agent === void 0 || agent === null || !toolVisibleToAgent(tools, context?.scope)) return "";
  try {
    return sectionTextForMembership(memberOfAgent(agent), teamModeEnabled(agent).enabled);
  } catch (error) {
    trace(`policy membership FAILED: ${errorMessage(error)}`);
    return "";
  }
};

// src/host/selfcheck.ts
import { existsSync as existsSync6, mkdirSync as mkdirSync4, readFileSync as readFileSync6, rmSync as rmSync2, statSync as statSync6, writeFileSync as writeFileSync3 } from "node:fs";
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
      assert(existsSync6(legacyStorePath(noRootHome)), "\u88AB\u62D2\u7EDD\u7684\u65E7\u6587\u4EF6\u88AB\u5220\u4E86");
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
var isDirect = invokedDirectly();
if (!isDirect) trace(`module evaluated from ${HERE}`);
var unref = (timer) => {
  if (typeof timer?.unref === "function") timer.unref();
  return timer;
};
var guard = (label, fn) => {
  try {
    return fn();
  } catch (error) {
    trace(`${label} FAILED: ${error?.stack ?? errorMessage(error)}`);
  }
};
async function apply(ctx) {
  trace("apply start");
  guard("setup skills install", () => {
    const skills = installBundledSkills();
    if (skills.installed.length > 0) trace(`setup skills installed: ${skills.installed.join(", ")}`);
  });
  const routeHandler = async (req, res, peer) => {
    const url = new URL(req.url ?? "/", "http://dsh.internal");
    const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : "";
    const reject = (code, body = "") => {
      res.writeHead(code);
      res.end(body);
    };
    if (!ENDPOINT_PATTERN.test(endpoint)) return reject(404);
    if (req.method !== "POST") return reject(405);
    const rejection = rpcRequestRejection(ctx.connection, req, peer);
    if (rejection !== void 0 && rejection !== null) {
      return reject(rejection, rejection === 401 ? "unauthorized" : rejection === 503 ? "authentication unavailable" : "forbidden");
    }
    if (String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") return reject(415);
    let message;
    try {
      message = JSON.parse(await readBody(req));
    } catch {
      return reject(400);
    }
    if (message?.type !== "client-request" || typeof message?.rpcId !== "string" || message?.method !== endpoint) return reject(400);
    let result;
    try {
      result = await handle(endpoint, message?.payload);
    } catch (error) {
      trace(`route ${endpoint} FAILED: ${errorMessage(error)}`);
      result = { ok: false, error: { code: "INTERNAL", message: errorMessage(error) } };
    }
    jsonResponse(res, 200, { type: "server-response", rpcId: message.rpcId, result });
  };
  guard("route register", () => {
    ctx.effect(() => ctx.webServer.register({ kind: "prefix", path: RPC_PREFIX, auth: "required", handler: routeHandler }), "codenow.route");
    trace(`route registered on ${RPC_PREFIX}`);
  });
  guard("sweep timer", () => {
    ctx.effect(() => {
      const run = () => guard("sweep", () => sweepFinishedChildren());
      let timer = null;
      const first = unref(
        setTimeout(() => {
          trace("sweep first run");
          run();
          timer = unref(setInterval(run, SWEEP_INTERVAL_MS));
        }, FIRST_SWEEP_DELAY_MS)
      );
      trace(`sweep timer armed (${SWEEP_INTERVAL_MS / 1e3}s) first=${FIRST_SWEEP_DELAY_MS / 1e3}s`);
      return () => {
        clearTimeout(first);
        if (timer !== null) clearInterval(timer);
      };
    }, "codenow.sweep");
  });
  guard("tool inject", () => {
    ctx.inject(["tools"], (toolCtx) => {
      guard("tool register", () => {
        toolCtx.effect(() => toolCtx.tools.register(TOOL_DEFINITION), "codenow.tool");
        trace("tool registered");
      });
    });
  });
  guard("team inject", () => {
    ctx.inject(["agents", "agentTeams"], (teamCtx) => {
      guard("team effect", () => {
        teamCtx.effect(() => {
          setTeamCtx(teamCtx);
          return () => {
            if (TEAM_CTX === teamCtx) setTeamCtx(null);
            memberCache.clear();
          };
        }, "codenow.team");
        trace("team services ready");
        const caps = hostCapabilities();
        trace(
          `host caps teams.isEnabled=${caps.teams.isEnabled ? 1 : 0} tryMembership=${caps.teams.tryMembership ? 1 : 0} listMembers=${caps.teams.listMembers ? 1 : 0} missing=${caps.missing.join(",") || "-"}`
        );
      });
    });
  });
  guard("autonomy start", () => {
    ctx.effect(() => startAutonomy(), "codenow.autonomy");
    trace("autonomy armed");
  });
  guard("systemPrompt inject", () => {
    ctx.inject(["systemPrompt", "tools"], (promptCtx) => {
      guard("systemPrompt section", () => {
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
    });
  });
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
if (isDirect) process.exitCode = selfCheck() === 0 ? 0 : 1;
export {
  apply,
  main_default as default,
  inject,
  invokedDirectly,
  name
};
