// Shared helpers of the release scripts (plan.mjs, guard.mjs, inspected.mjs). Node >= 18, no dependencies.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// SemVer 2.0 without build metadata (npm drops it).
export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;

// The machine-readable inspected values (RELEASING.md, "Inspected values"). Not in the package.
export const INSPECTED_FILE = "release/inspected-values.json";

export function cmpSemver(a, b) {
  const pa = SEMVER.exec(a), pb = SEMVER.exec(b);
  if (!pa || !pb) throw new Error(`not semver: ${pa ? b : a}`);
  for (let i = 1; i <= 3; i++) if (+pa[i] !== +pb[i]) return +pa[i] - +pb[i];
  if (!pa[4] !== !pb[4]) return pa[4] ? -1 : 1;
  if (!pa[4]) return 0;
  const xa = pa[4].split("."), xb = pb[4].split(".");
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]), nb = /^\d+$/.test(xb[i]);
    if (na && nb && +xa[i] !== +xb[i]) return +xa[i] - +xb[i];
    if (na !== nb) return na ? -1 : 1;
    if (xa[i] !== xb[i]) return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

export const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
export const tryGit = (...a) => { try { return git(...a); } catch { return null; } };

export const objectFormat = () => tryGit("rev-parse", "--show-object-format") ?? "unknown";
// Full object id length of this repository (40 for sha1, 64 for sha256).
export const oidLength = () => (objectFormat() === "sha256" ? 64 : 40);

// All tags v<semver> in the clone: [{ tag, version, type, commit }]. Other tags are ignored.
export function versionTags() {
  const out = tryGit("for-each-ref", "--format=%(refname:short)%09%(objecttype)%09%(*objectname)%09%(objectname)", "refs/tags/v*") ?? "";
  return out.split("\n").filter(Boolean).map((line) => {
    const [tag, type, peeled, obj] = line.split("\t");
    return { tag, version: tag.slice(1), type, commit: type === "tag" ? peeled : obj };
  }).filter((t) => SEMVER.test(t.version));
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

// The package.json version at a commit (null if it cannot be read).
export function versionAt(commit) {
  const text = tryGit("show", `${commit}:package.json`);
  if (text === null) return null;
  try { return JSON.parse(text).version ?? null; } catch { return null; }
}

// Read and check the inspected values. Returns { doc, problems }.
// Every entry is either { content_sha256, files, judged_commit, judgment, ... } or has "withdrawn" (a reason).
export function loadInspected(path = INSPECTED_FILE) {
  const problems = [];
  let doc;
  try { doc = readJson(path); } catch (e) { return { doc: null, problems: [`${path}: ${e.code === "ENOENT" ? "missing" : e.message}`] }; }
  if (!doc || typeof doc !== "object" || !doc.versions || typeof doc.versions !== "object" || Array.isArray(doc.versions)) {
    return { doc: null, problems: [`${path}: no "versions" object`] };
  }
  for (const [v, e] of Object.entries(doc.versions)) {
    const where = `${path} "${v}"`;
    if (!SEMVER.test(v)) problems.push(`${where}: not a semver version`);
    if (!e || typeof e !== "object") { problems.push(`${where}: not an object`); continue; }
    if (e.withdrawn !== undefined) {
      if (typeof e.withdrawn !== "string" || !e.withdrawn.trim()) problems.push(`${where}: "withdrawn" must be a non-empty reason`);
      continue;
    }
    if (!/^[0-9a-f]{64}$/.test(e.content_sha256 ?? "")) problems.push(`${where}: content_sha256 must be 64 lowercase hex`);
    if (!Number.isInteger(e.files) || e.files <= 0) problems.push(`${where}: files must be a positive integer`);
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(e.judged_commit ?? "")) problems.push(`${where}: judged_commit must be a full commit id`);
    if (typeof e.judgment !== "string" || !e.judgment.trim()) problems.push(`${where}: judgment must say what passed inspection and at which commit (RELEASING.md, "Inspected values")`);
  }
  return { doc, problems };
}
