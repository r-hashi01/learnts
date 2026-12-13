#!/usr/bin/env node
// Self-test of plan.mjs, guard.mjs and inspected.mjs: builds small git repositories (SHA-256, like this
// one) in a temporary directory and runs the scripts against them, with the registry replaced by
// mock-fetch.mjs. Every case that must stop is checked to stop, with the expected reason. Runs in CI
// (check, Node 24) and locally:
//
//   node scripts/release/test/selftest.mjs            # all cases
//   node scripts/release/test/selftest.mjs skipped    # only cases whose name contains "skipped"
//
// Node >= 20.6 (node --import), git >= 2.29. Exit code 0 = all cases as expected.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scripts = resolve(here, "..");
const mock = join(here, "mock-fetch.mjs");
const only = process.argv[2] ?? "";
const root = mkdtempSync(join(tmpdir(), "release-selftest-"));
const env = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
};
delete env.GITHUB_OUTPUT; delete env.GITHUB_ACTIONS; delete env.GITHUB_SHA; delete env.GITHUB_STEP_SUMMARY;

let n = 0;
const git = (dir, ...a) => execFileSync("git", a, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const H = (c) => "0123456789abcdef".repeat(4).slice(0, 64).replace(/0/, c); // a well-formed 64-hex value

function write(dir, version, { changelog = [version], inspected = {} } = {}) {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@t/pkg", version }, null, 2) + "\n");
  writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n" + changelog.map((v) => `## [${v}] - 2026-12-10\n\n- x\n`).join("\n"));
  writeFileSync(join(dir, ".gitignore"), "");
  const doc = { package: "@t/pkg", versions: inspected };
  execFileSync("mkdir", ["-p", join(dir, "release")]);
  writeFileSync(join(dir, "release", "inspected-values.json"), JSON.stringify(doc, null, 2) + "\n");
}
const entry = (judged, extra = {}) => ({ content_sha256: H("a"), files: 3, judged_commit: judged, judgment: "test", ...extra });
const commitAll = (dir, msg) => { git(dir, "add", "-A"); git(dir, "commit", "-q", "--allow-empty", "-m", msg); return git(dir, "rev-parse", "HEAD"); };

// main: 0.1.2 released (annotated tag v0.1.2). Returns { dir, base }.
function released() {
  const dir = join(root, `r${++n}`);
  execFileSync("git", ["init", "-q", "--object-format=sha256", "-b", "main", dir], { env });
  write(dir, "0.1.2", { changelog: ["0.1.2"] });
  const judged = commitAll(dir, "0.1.2 package");
  write(dir, "0.1.2", { changelog: ["0.1.2"], inspected: { "0.1.2": entry(judged) } });
  const base = commitAll(dir, "0.1.2 inspected values");
  git(dir, "tag", "-a", "v0.1.2", "-m", "0.1.2");
  return { dir, base, judged012: judged };
}
// A pull request branch from main: version V, CHANGELOG, inspected values (judged = the package commit).
function releasePR(dir, version, { inspectedFor = version, extraInspected = {}, changelog = true, branch = `rel-${version}` } = {}) {
  git(dir, "switch", "-q", "-c", branch);
  const old = JSON.parse(readFileSync(join(dir, "release", "inspected-values.json"), "utf8")).versions;
  const versions = ["0.1.2", version].filter((v, i, a) => a.indexOf(v) === i);
  write(dir, version, { changelog: changelog ? versions : ["0.1.2"], inspected: old });
  const judged = commitAll(dir, `${version} package`);
  const ins = { ...old, ...extraInspected };
  if (inspectedFor) ins[inspectedFor] = entry(judged);
  write(dir, version, { changelog: changelog ? versions : ["0.1.2"], inspected: ins });
  const head = commitAll(dir, `${version} inspected values`);
  git(dir, "switch", "-q", "main");
  return { head, judged };
}
const merge = (dir, branch) => { git(dir, "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch); return git(dir, "rev-parse", "HEAD"); };
// A non-release pull request (a file outside the package), merged.
function docsMerge(dir, name) {
  git(dir, "switch", "-q", "-c", name);
  writeFileSync(join(dir, `${name}.md`), name + "\n");
  commitAll(dir, name);
  git(dir, "switch", "-q", "main");
  return merge(dir, name);
}

const REG = (versions = ["0.1.1", "0.1.2"], latest = versions.at(-1)) =>
  ({ status: 200, doc: { name: "@t/pkg", "dist-tags": { latest }, versions: Object.fromEntries(versions.map((v) => [v, {}])) } });

function run(dir, script, args = [], { registry = REG(), extraEnv = {} } = {}) {
  const r = spawnSync(process.execPath, ["--import", mock, join(scripts, script), ...args],
    { cwd: dir, env: { ...env, MOCK_REGISTRY: JSON.stringify(registry), NPM_REGISTRY: "https://registry.invalid", ...extraEnv }, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

const results = [];
function check(name, r, code, re) {
  if (only && !name.includes(only)) return;
  const ok = r.code === code && (!re || re.test(r.out));
  results.push(ok);
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (exit ${r.code}${re ? `, ${re}` : ""})`);
  if (!ok) console.log(r.out.split("\n").map((l) => "     | " + l).join("\n"));
}

// ---- plan.mjs
{
  const { dir } = released();
  check("plan: main at the released 0.1.2 -> no release", run(dir, "plan.mjs"), 0, /release: {2}false/);
  docsMerge(dir, "docs1");
  check("plan: a non-release merge (version unchanged, tag exists) -> no release", run(dir, "plan.mjs"), 0, /release: {2}false/);
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  check("plan: release merge 0.1.3 (no tag v0.1.3) -> release", run(dir, "plan.mjs"), 0, /release: {2}true/);
  git(dir, "tag", "v0.1.3");
  check("plan: lightweight tag v0.1.3 -> stop", run(dir, "plan.mjs"), 1, /lightweight/);
}
{
  const { dir, base } = released();
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  git(dir, "switch", "-q", "--orphan", "other"); writeFileSync(join(dir, "x"), "x"); commitAll(dir, "other");
  git(dir, "tag", "-a", "v0.1.3", "-m", "elsewhere"); git(dir, "switch", "-q", "main");
  check("plan: tag v0.1.3 points outside HEAD's history -> stop", run(dir, "plan.mjs"), 1, /not in the history of HEAD/);
  write(dir, "abc"); commitAll(dir, "bad version");
  check("plan: version not semver -> stop", run(dir, "plan.mjs"), 1, /not semver/);
  void base;
}

// plan.mjs: after 0.1.2, an existing v<V> must look like the tag job's tag (RELEASING.md, "When a release run
// fails", row "plan: v<V> exists but was not made by the release workflow"). The tag job's own lines from
// release.yml (the message and `git -c user.name=... -c user.email=... tag -a`) are run here, so a change to
// the tagger or the message in release.yml, or to WORKFLOW_TAGGER or "merge commit" in plan.mjs, fails this
// test. They run without the GIT_COMMITTER_* of this test's env, which would override -c, and with -u, so a
// new variable in those lines fails too.
const releaseYml = readFileSync(resolve(scripts, "..", "..", ".github", "workflows", "release.yml"), "utf8");
function tagJobLines() {
  const lines = releaseYml.split("\n");
  const start = lines.findIndex((l) => /^  tag:\s*$/.test(l));
  if (start < 0) return null;
  const next = lines.findIndex((l, i) => i > start && /^  [A-Za-z0-9_-]+:\s*$/.test(l));
  const job = lines.slice(start, next < 0 ? lines.length : next);
  const from = job.findIndex((l) => /^\s*msg="\$\(printf /.test(l));
  const to = job.findIndex((l, i) => from >= 0 && i >= from && /\btag -a "\$TAG" -m "\$msg" "\$COMMIT"\s*$/.test(l));
  if (from < 0 || to < 0) return null;
  const text = job.slice(from, to + 1).map((l) => l.trim()).join("\n");
  const name = /\buser\.name='([^']+)'/.exec(text)?.[1];
  const email = /\buser\.email='([^']+)'/.exec(text)?.[1];
  return name && email ? { text, name, email } : null;
}
const tagJob = tagJobLines();
check("release.yml: the tag job's lines that write the message and create the tag (user.name, user.email) are found",
  tagJob ? { code: 0, out: tagJob.text } : { code: 1, out: 'no msg="$(printf ... through tag -a "$TAG" -m "$msg" "$COMMIT" with user.name and user.email in the tag job' }, 0);
function tagByJob(dir, version, commit) {
  const e = {
    ...env, TAG: `v${version}`, NAME: "@t/pkg", VERSION: version, COMMIT: commit, PR_HEAD: H("f"), CONTENT: H("a"), FILES: "3",
    SHASUM: "x", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1", GITHUB_RUN_ATTEMPT: "1",
  };
  delete e.GIT_COMMITTER_NAME; delete e.GIT_COMMITTER_EMAIL;
  const r = spawnSync("bash", ["--noprofile", "--norc", "-euo", "pipefail", "-c", tagJob?.text ?? "exit 1"], { cwd: dir, env: e, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}
// A tag like the tag job's, with one part changed (for the cases that must stop).
function tagLike(dir, version, commit, { name = tagJob?.name ?? "-", email = tagJob?.email ?? "-", msgCommit = commit } = {}) {
  const e = { ...env }; delete e.GIT_COMMITTER_NAME; delete e.GIT_COMMITTER_EMAIL;
  const msg = `@t/pkg ${version}\n\nmerge commit ${msgCommit}\npull request head ${H("f")}\ncontent sha256 ${H("a")}, 3 files\ntarball shasum x\nrun https://github.com/o/r/actions/runs/1 attempt 1`;
  execFileSync("git", ["-c", `user.name=${name}`, "-c", `user.email=${email}`, "tag", "-a", `v${version}`, "-m", msg, commit], { cwd: dir, env: e, stdio: "ignore" });
}
{
  const { dir } = released();
  check("plan: v0.1.2 made by hand (0.1.2 is the last hand-made tag) -> no release", run(dir, "plan.mjs"), 0, /release: {2}false/);
  releasePR(dir, "0.1.3"); const m = merge(dir, "rel-0.1.3");
  check("release.yml tag job's lines: create v0.1.3 at the merge commit", tagByJob(dir, "0.1.3", m), 0);
  check("plan: v0.1.3 made by release.yml's tag job (its tagger, merge commit) -> no release", run(dir, "plan.mjs"), 0, /release: {2}false/);
  docsMerge(dir, "after013");
  check("plan --preview: a later pull request with v0.1.3 from the tag job -> releases nothing", run(dir, "plan.mjs", ["--preview"]), 0, /merging this pull request releases nothing/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  git(dir, "tag", "-a", "v0.1.3", "-m", "0.1.3");
  check("plan: v0.1.3 tagged by hand after 0.1.2 -> stop", run(dir, "plan.mjs"), 1, /v0\.1\.3 exists but was not made by the release workflow \(tagger is t <t@example\.invalid>.*no line "merge commit/);
  check("plan --preview: the same hand-made v0.1.3 -> stop", run(dir, "plan.mjs", ["--preview"]), 1, /not made by the release workflow/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); const m = merge(dir, "rel-0.1.3");
  tagLike(dir, "0.1.3", m, { name: "r-hashi01", email: "r@example.invalid" });
  check("plan: v0.1.3 with the tag job's message but another tagger -> stop", run(dir, "plan.mjs"), 1, /tagger is r-hashi01 <r@example\.invalid>, not github-actions\[bot\] <41898282\+github-actions\[bot\]@users\.noreply\.github\.com>/);
}
{
  const { dir, base } = released();
  releasePR(dir, "0.1.3"); const m = merge(dir, "rel-0.1.3");
  tagLike(dir, "0.1.3", m, { msgCommit: base });
  check("plan: v0.1.3 by github-actions[bot] but the message names another merge commit -> stop", run(dir, "plan.mjs"), 1, new RegExp(`no line "merge commit ${m}"`));
}

// ---- guard.mjs: the good release, then one broken input at a time
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); const m = merge(dir, "rel-0.1.3");
  check("guard: release merge 0.1.3 -> OK", run(dir, "guard.mjs"), 0, /release guard: OK/);
  check("guard: GITHUB_SHA is another commit -> stop", run(dir, "guard.mjs", [], { extraEnv: { GITHUB_SHA: H("b") } }), 1, /GITHUB_SHA/);
  writeFileSync(join(dir, "package.json"), readFileSync(join(dir, "package.json"), "utf8") + "\n");
  check("guard: dirty working tree -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /not clean/);
  git(dir, "checkout", "-q", "--", "package.json");
  check("guard: registry 404 -> stop (no first-publish path)", run(dir, "guard.mjs", [], { registry: { status: 404 } }), 1, /not on the registry \(HTTP 404/);
  check("guard: registry 500 -> stop", run(dir, "guard.mjs", [], { registry: { status: 500 } }), 1, /returned HTTP 500/);
  check("guard: registry unreachable -> stop", run(dir, "guard.mjs", [], { registry: { error: "ECONNREFUSED" } }), 1, /lookup failed/);
  check("guard: 0.1.3 already on the registry -> stop", run(dir, "guard.mjs", [], { registry: REG(["0.1.2", "0.1.3"], "0.1.2") }), 1, /already on the registry/);
  check("guard: registry latest 0.2.0 > 0.1.3 -> stop", run(dir, "guard.mjs", [], { registry: REG(["0.1.2", "0.2.0"]) }), 1, /latest is 0\.2\.0/);
  check("guard: v0.1.2 tagged but not on the registry (staged, not approved) -> stop", run(dir, "guard.mjs", [], { registry: REG(["0.1.1"]) }), 1, /v0\.1\.2 is tagged but 0\.1\.2 is not on the registry/);
  git(dir, "tag", "-a", "v0.1.3", "-m", "x");
  check("guard: tag v0.1.3 already exists -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /tag v0\.1\.3 already exists/);
  void m;
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3", { changelog: false }); merge(dir, "rel-0.1.3");
  check("guard: no CHANGELOG section -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /CHANGELOG\.md has no "## \[0\.1\.3\]"/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3", { inspectedFor: null }); merge(dir, "rel-0.1.3");
  check("guard: no inspected values for 0.1.3 -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /no values for 0\.1\.3/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3", { inspectedFor: null, extraInspected: { "0.1.3": { withdrawn: "rejected" } } }); merge(dir, "rel-0.1.3");
  check("guard: 0.1.3 marked withdrawn -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /withdrawn/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3", { inspectedFor: null, extraInspected: { "0.1.3": { ...entry(H("c")), content_sha256: "abc" } } });
  merge(dir, "rel-0.1.3");
  check("guard: malformed inspected values (content not 64 hex) -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /content_sha256 must be 64/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3", { inspectedFor: null, extraInspected: { "0.1.3": entry(H("c")) } }); merge(dir, "rel-0.1.3");
  check("guard: judged_commit is not a commit here -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /is not a commit in this clone/);
}
{
  const { dir } = released();
  git(dir, "switch", "-q", "-c", "side"); writeFileSync(join(dir, "side.md"), "s"); const side = commitAll(dir, "side"); git(dir, "switch", "-q", "main");
  releasePR(dir, "0.1.3", { inspectedFor: null, extraInspected: { "0.1.3": entry(side) } }); merge(dir, "rel-0.1.3");
  check("guard: judged_commit not in HEAD's history -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /is not in the history of HEAD/);
}
{
  const { dir } = released();
  write(dir, "0.1.3", { changelog: ["0.1.2", "0.1.3"], inspected: { "0.1.2": entry(H("d")) } });
  const j = commitAll(dir, "direct"); write(dir, "0.1.3", { changelog: ["0.1.2", "0.1.3"], inspected: { "0.1.3": entry(j) } }); commitAll(dir, "direct values");
  check("guard: a direct push to main (not a merge commit) -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /1 parent\(s\)/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3");
  docsMerge(dir, "meanwhile");
  merge(dir, "rel-0.1.3");
  check("guard: pull request not up to date with main (merge tree != head tree) -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /not the tree of the pull request head/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3");
  git(dir, "switch", "-q", "-c", "pr-merge", "rel-0.1.3");
  git(dir, "merge", "-q", "--no-ff", "-m", "synthetic", "main"); // not on main: like refs/pull/N/merge, parents swapped aside
  check("guard: HEAD not on main -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /is not on main/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3");
  git(dir, "switch", "-q", "--detach", "main"); git(dir, "merge", "-q", "--no-ff", "-m", "refs/pull/1/merge", "rel-0.1.3");
  check("guard --preview: GitHub's merge of an up-to-date pull request -> OK", run(dir, "guard.mjs", ["--preview"]), 0, /release guard: OK/);
  check("guard without --preview: the same commit is not on main -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /is not on main/);
  check("plan --preview: says merging releases 0.1.3", run(dir, "plan.mjs", ["--preview"]), 0, /merging this pull request releases @t\/pkg@0\.1\.3/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.2-rc.1"); merge(dir, "rel-0.1.2-rc.1");
  check("guard: 0.1.2-rc.1 is lower than the tag v0.1.2 -> stop", run(dir, "guard.mjs", ["--offline"]), 1, /not higher than the highest release tag v0\.1\.2/);
}
{
  const { dir } = released();
  releasePR(dir, "0.2.0-rc.1"); merge(dir, "rel-0.2.0-rc.1");
  check("guard: prerelease 0.2.0-rc.1 -> OK, dist-tag next", run(dir, "guard.mjs"), 0, /dist-tag next[\s\S]*release guard: OK/);
}
// Two release merges in a row where the first run never tagged (failed before the tag, or cancelled while waiting).
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  releasePR(dir, "0.1.4"); merge(dir, "rel-0.1.4");
  check("guard: 0.1.4 after an untagged 0.1.3 -> stop, names the skipped 0.1.3", run(dir, "guard.mjs", ["--offline"]), 1, /0\.1\.3 \(package\.json at [0-9a-f]{64} on main\) was never released/);
  releasePR(dir, "0.1.4", { inspectedFor: "0.1.4", extraInspected: { "0.1.3": { withdrawn: "run cancelled; never staged" } }, branch: "withdraw" });
  merge(dir, "withdraw");
  check("guard: ... after recording 0.1.3 as withdrawn -> OK", run(dir, "guard.mjs", ["--offline"]), 0, /release guard: OK/);
}
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  docsMerge(dir, "retry");
  check("guard: the release run of 0.1.3 failed before tagging; the next (non-release) merge releases 0.1.3 -> OK", run(dir, "guard.mjs"), 0, /release guard: OK/);
  check("plan: ... and plan says release", run(dir, "plan.mjs"), 0, /release: {2}true/);
}

// ---- inspected.mjs
{
  const { dir } = released();
  releasePR(dir, "0.1.3"); merge(dir, "rel-0.1.3");
  const v = JSON.parse(readFileSync(join(dir, "release", "inspected-values.json"), "utf8")).versions["0.1.3"];
  check("inspected check: content and files equal -> OK", run(dir, "inspected.mjs", ["check", "0.1.3", v.content_sha256, "3"]), 0, /inspected values OK/);
  check("inspected check: other content -> stop", run(dir, "inspected.mjs", ["check", "0.1.3", H("e"), "3"]), 1, /content sha256 .* != inspected/);
  check("inspected check: other file count -> stop", run(dir, "inspected.mjs", ["check", "0.1.3", v.content_sha256, "4"]), 1, /file count 4 != inspected 3/);
  check("inspected check: empty content (pack output missing) -> stop", run(dir, "inspected.mjs", ["check", "0.1.3", "", "3"]), 1, /content sha256 \(none\)/);
  check("inspected check: version without values -> stop", run(dir, "inspected.mjs", ["check", "0.1.9", v.content_sha256, "3"]), 1, /no inspected values for 0\.1\.9/);
  check("inspected validate: well-formed -> OK", run(dir, "inspected.mjs", ["validate"]), 0, /well-formed/);
  writeFileSync(join(dir, "release", "inspected-values.json"), JSON.stringify({ versions: { "0.1.3": { ...v, files: 0 } } }));
  check("inspected validate: files 0 -> stop", run(dir, "inspected.mjs", ["validate"]), 1, /files must be a positive integer/);
  writeFileSync(join(dir, "release", "inspected-values.json"), "{");
  check("inspected validate: not JSON -> stop", run(dir, "inspected.mjs", ["validate"]), 1, /inspected values/);
}

// ---- references to RELEASING.md from the release scripts and workflows (a release inspection finding). A
// reference is the file name, a comma and a heading in double quotes, optionally followed by a comma, the word
// row and a text in double quotes. The heading must exist (exactly, or followed by " (" or ":"); the text must
// start the first cell (without backticks) of a table row in that section. This file is scanned too.
{
  const doc = readFileSync(resolve(scripts, "..", "..", "RELEASING.md"), "utf8").split("\n");
  const heads = doc.map((l, i) => [i, /^(#+) (.*)$/.exec(l)]).filter(([, h]) => h).map(([i, h]) => ({ i, level: h[1].length, text: h[2] }));
  const section = (title) => {
    const h = heads.find((x) => x.text === title || x.text.startsWith(`${title} (`) || x.text.startsWith(`${title}:`));
    if (!h) return null;
    const end = heads.find((x) => x.i > h.i && x.level <= h.level);
    return doc.slice(h.i + 1, end ? end.i : doc.length);
  };
  const files = [
    ...["plan.mjs", "guard.mjs", "pack.mjs", "inspected.mjs", "lib.mjs", "smoke.mjs", "verify-published.mjs"].map((f) => join(scripts, f)),
    join(here, "selftest.mjs"),
    ...["ci.yml", "release.yml"].map((f) => resolve(scripts, "..", "..", ".github", "workflows", f)),
  ];
  const bad = []; let count = 0;
  for (const f of files) {
    const text = readFileSync(f, "utf8").replace(/\n\s*(\/\/|#)\s*/g, " "); // join comment lines
    for (const [, title, row] of text.matchAll(/RELEASING\.md, "([^"]+)"(?:, row "([^"]+)")?/g)) {
      count++;
      const lines = section(title);
      if (!lines) { bad.push(`${f}: no heading "${title}"`); continue; }
      if (row && !lines.some((l) => l.startsWith("|") && l.split("|")[1].replaceAll("`", "").trim().startsWith(row))) bad.push(`${f}: no row "${row}" in "${title}"`);
    }
  }
  check(`references: every heading and row of RELEASING.md named by the release scripts and workflows exists (${count} found)`, { code: bad.length || !count ? 1 : 0, out: bad.join("\n") }, 0);
  // Step 5 of "Releasing a version" reads the tag back and compares its tagger with a literal: the tag job's.
  const want = `grep -qxF "tagger ${tagJob?.name} <${tagJob?.email}>"`;
  const step5 = (section("Releasing a version") ?? []).filter((l) => l.includes('grep -qxF "tagger '));
  check("references: RELEASING.md step 5 compares the tag's tagger with release.yml's tag job", { code: tagJob && step5.length === 1 && step5[0].includes(want) ? 0 : 1, out: `want ${want}\nfound ${step5.join("\n")}` }, 0);
}

rmSync(root, { recursive: true, force: true });
const failed = results.filter((x) => !x).length;
console.log(`selftest: ${results.length - failed}/${results.length} as expected`);
process.exit(failed || !results.length ? 1 : 0);
