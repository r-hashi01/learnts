#!/usr/bin/env node
// Release guard: refuses a release unless this commit of main, package.json, CHANGELOG.md, the inspected
// values, the existing release tags and the registry all agree. Runs in .github/workflows/release.yml
// (job verify) after plan.mjs said "release", before anything is built; in CI on pull requests with
// --preview (what merging the pull request would do). Also runnable locally:
//
//   node scripts/release/guard.mjs              # all checks, as in the release workflow
//   node scripts/release/guard.mjs --preview    # as on a pull request: HEAD need not be on main yet
//   node scripts/release/guard.mjs --offline    # skip the registry (local tests)
//
// The version V is package.json's; the release tag is v<V>. Checks (each failure is printed as
// "::error title=release guard::..." and the exit code is 1; nothing is built, tagged or staged):
//   1. V is semver; package.json is not private.
//   2. Tag v<V> does not exist yet (plan.mjs decided "release"; checked again here).
//   3. HEAD is GITHUB_SHA (when set) and, unless --preview, is on main (origin/main); the tree is clean.
//   4. HEAD is a merge commit of a pull request merged with "merge": exactly two parents, and its tree
//      is the tree of the second parent (the pull request head the inspectors judged).
//   5. CHANGELOG.md has a "## [V]" section.
//   6. release/inspected-values.json is well-formed and has values for V (content sha256, file count,
//      judged commit, judgment), not "withdrawn"; the judged commit is in the history of HEAD.
//      (The content and file count of the packed tarball are compared with them after pack:
//      inspected.mjs check.)
//   7. V is higher than every existing v<semver> tag.
//   8. No version was skipped: every package.json version on main's first-parent history since the
//      commit of the highest tag is V, has its tag, or is "withdrawn" in the inspected values. (A
//      release whose run failed before tagging, or was cancelled while waiting, is not passed over
//      silently by a later version.)
//   9. Registry: the package exists (HTTP 200; a 404 fails: there is no first-publish path any more),
//      V is not on it, a non-prerelease V is not lower than "latest", and the version of the highest
//      tag is on the registry or "withdrawn" (so a version staged and not yet approved, or a stage
//      that failed after tagging, blocks the next release until it is approved or recorded).
//      Any other answer, or no answer, fails.
// Outputs (to $GITHUB_OUTPUT): name, version, tag, dist_tag, commit, object_format, pr_head, judged_commit.
// Behind an HTTP proxy (HTTPS_PROXY), run with NODE_USE_ENV_PROXY=1 so fetch() uses it.
// Node >= 18, no dependencies.
import { readFileSync, appendFileSync } from "node:fs";
import { SEMVER, INSPECTED_FILE, cmpSemver, tryGit, objectFormat, versionTags, versionAt, loadInspected } from "./lib.mjs";

const args = process.argv.slice(2);
for (const a of args) if (!["--offline", "--preview"].includes(a)) { console.error(`usage: guard.mjs [--offline] [--preview] (unknown ${a})`); process.exit(2); }
const offline = args.includes("--offline");
const preview = args.includes("--preview");
const releaseBranch = process.env.RELEASE_BRANCH || "main";
const registry = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/+$/, "");

const problems = [];
const fail = (msg) => problems.push(msg);

// 1. package.json
let pkg = {};
try { pkg = JSON.parse(readFileSync("package.json", "utf8")); } catch (e) { fail(`package.json: ${e.message}`); }
const version = typeof pkg.version === "string" ? pkg.version : "";
const versionOk = SEMVER.test(version);
if (!versionOk) fail(`package.json version "${version}" is not semver`);
if (pkg.private) fail("package.json has \"private\": true");
const tag = `v${version}`;
const prerelease = SEMVER.exec(version)?.[4] ?? null;
const distTag = prerelease ? "next" : "latest";

// 2. The tag does not exist yet.
const tags = versionTags();
if (tags.some((t) => t.tag === tag)) fail(`tag ${tag} already exists: ${version} was released (or is being released); bump the version`);

// 3. HEAD, main, clean tree.
const format = objectFormat();
const head = tryGit("rev-parse", "HEAD");
if (!head) fail("not in a git clone with a commit");
const ghSha = process.env.GITHUB_SHA;
if (ghSha && ghSha !== head) fail(`GITHUB_SHA ${ghSha} != HEAD ${head}`);
let branchRef = "-";
if (!preview && head) {
  branchRef = tryGit("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${releaseBranch}`)
    ? `refs/remotes/origin/${releaseBranch}` : `refs/heads/${releaseBranch}`;
  if (!tryGit("rev-parse", "--verify", "--quiet", branchRef)) fail(`release branch ${releaseBranch} not found (checkout with fetch-depth: 0)`);
  else if (tryGit("merge-base", "--is-ancestor", "HEAD", branchRef) === null) fail(`HEAD ${head} is not on ${releaseBranch}`);
}
const dirty = tryGit("status", "--porcelain", "--untracked-files=no");
if (dirty) fail(`working tree is not clean:\n${dirty}`);

// 4. A pull request merge commit ("merge" method) whose tree is the pull request head's.
let prHead = null;
if (head) {
  const parents = (tryGit("rev-list", "--parents", "-n", "1", "HEAD") ?? "").split(" ").slice(1);
  if (parents.length !== 2) fail(`HEAD has ${parents.length} parent(s): a release is the merge commit of a pull request merged with the "merge" method (2 parents)`);
  else {
    prHead = parents[1];
    const t0 = tryGit("rev-parse", "HEAD^{tree}"), t2 = tryGit("rev-parse", `${prHead}^{tree}`);
    if (!t0 || t0 !== t2) fail(`the tree of HEAD (${t0}) is not the tree of the pull request head ${prHead} (${t2}): the pull request was not up to date with ${releaseBranch}`);
  }
}

// 5. CHANGELOG.md
const changelog = (() => { try { return readFileSync("CHANGELOG.md", "utf8"); } catch { return ""; } })();
const esc = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
if (!new RegExp(`^## \\[${esc}\\]`, "m").test(changelog)) fail(`CHANGELOG.md has no "## [${version}]" section`);

// 6. Inspected values.
const { doc: inspected, problems: inspectedProblems } = loadInspected();
for (const p of inspectedProblems) fail(p);
const entry = inspected?.versions?.[version];
const withdrawn = (v) => typeof inspected?.versions?.[v]?.withdrawn === "string";
if (inspected && !entry) fail(`${INSPECTED_FILE} has no values for ${version}: only an inspected package is released`);
else if (entry && withdrawn(version)) fail(`${INSPECTED_FILE} marks ${version} as withdrawn ("${entry.withdrawn}"); bump the version`);
else if (entry && !inspectedProblems.length) {
  if (inspected.package !== undefined && inspected.package !== pkg.name) fail(`${INSPECTED_FILE} is for ${inspected.package}, package.json is ${pkg.name}`);
  if (tryGit("cat-file", "-t", entry.judged_commit) !== "commit") fail(`judged_commit ${entry.judged_commit} of ${version} is not a commit in this clone`);
  else if (tryGit("merge-base", "--is-ancestor", entry.judged_commit, "HEAD") === null) fail(`judged_commit ${entry.judged_commit} of ${version} is not in the history of HEAD`);
}

// 7. Higher than every release tag.
const highest = tags.slice().sort((a, b) => cmpSemver(b.version, a.version))[0];
if (versionOk && highest && cmpSemver(version, highest.version) <= 0) fail(`${version} is not higher than the highest release tag ${highest.tag}`);

// 8. No skipped version on main's first-parent history since the highest tag.
if (head && versionOk) {
  const range = highest ? [`${highest.commit}..HEAD`] : ["HEAD"];
  const commits = (tryGit("rev-list", "--first-parent", ...range) ?? "").split("\n").filter(Boolean);
  const tagged = new Set(tags.map((t) => t.version));
  const skipped = new Map();
  for (const c of commits) {
    const v = versionAt(c);
    if (v === null) { fail(`cannot read package.json version at ${c}`); break; }
    if (v !== version && !tagged.has(v) && !withdrawn(v) && !skipped.has(v)) skipped.set(v, c);
  }
  for (const [v, c] of skipped) {
    fail(`${v} (package.json at ${c} on ${releaseBranch}) was never released: no tag v${v}. Its release run failed before tagging or was cancelled while waiting. ` +
      `Release it (keep ${v} in package.json), or record it as "withdrawn" in ${INSPECTED_FILE}`);
  }
}

// 9. Registry.
let registryNote = offline ? "skipped (--offline)" : "not checked";
if (!offline && versionOk && pkg.name) {
  const url = `${registry}/${encodeURIComponent(pkg.name).replace(/^%40/, "@")}`;
  let res;
  try { res = await fetch(url, { headers: { accept: "application/vnd.npm.install-v1+json" } }); }
  catch (e) { fail(`registry lookup failed (${url}): ${e.cause?.message ?? e.message}`); registryNote = "lookup failed"; }
  if (res && res.status === 404) {
    registryNote = "404";
    fail(`${pkg.name} is not on the registry (HTTP 404 for ${url}): check the name in package.json (staging into a missing package would publish a placeholder 0.0.0-stage)`);
  } else if (res && res.ok) {
    let docR = null;
    try { docR = await res.json(); } catch (e) { fail(`registry answer for ${url} is not JSON: ${e.message}`); }
    if (docR) {
      const versions = Object.keys(docR.versions ?? {});
      if (versions.includes(version)) fail(`${pkg.name}@${version} is already on the registry; bump the version`);
      const latest = docR["dist-tags"]?.latest;
      if (distTag === "latest" && latest && SEMVER.test(latest) && cmpSemver(latest, version) > 0)
        fail(`registry latest is ${latest} > ${version}; a backport needs its own dist-tag (see RELEASING.md)`);
      if (highest && !versions.includes(highest.version) && !withdrawn(highest.version))
        fail(`${highest.tag} is tagged but ${highest.version} is not on the registry: it is staged and not approved yet, or its stage failed or was rejected. ` +
          `Wait for the approval, or record ${highest.version} as "withdrawn" in ${INSPECTED_FILE} once its stage is rejected or gone`);
      registryNote = `registry has ${versions.length} version(s), latest=${latest ?? "-"}`;
    }
  } else if (res) fail(`registry lookup ${url} returned HTTP ${res.status}`);
}

console.log(`package:       ${pkg.name ?? "-"}`);
console.log(`version:       ${version}  (tag ${tag}, dist-tag ${distTag})`);
console.log(`commit:        ${head}  (object format ${format})`);
console.log(`pull request:  head ${prHead ?? "-"}`);
console.log(`branch check:  ${preview ? "skipped (--preview)" : branchRef}`);
console.log(`highest tag:   ${highest ? `${highest.tag} (${highest.commit})` : "-"}`);
console.log(`inspected:     ${entry && !withdrawn(version) ? `content ${entry.content_sha256}, ${entry.files} files, judged ${entry.judged_commit} (${entry.judgment})` : "-"}`);
console.log(`registry:      ${registryNote}`);
if (problems.length) {
  for (const p of problems) console.error(`::error title=release guard::${p.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  console.error(`release guard: ${problems.length} problem(s); nothing will be tagged or staged`);
  process.exit(1);
}
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, [`name=${pkg.name}`, `version=${version}`, `tag=${tag}`, `dist_tag=${distTag}`,
    `commit=${head}`, `object_format=${format}`, `pr_head=${prHead}`, `judged_commit=${entry.judged_commit}`].join("\n") + "\n");
}
console.log("release guard: OK");
