#!/usr/bin/env node
// Release plan: is this commit of main a release? Runs first in .github/workflows/release.yml (push to
// main) and in CI on pull requests ("what merging this pull request does"). Also runnable locally:
//
//   node scripts/release/plan.mjs
//
// The rule (RELEASING.md, "Which merge is a release"): let V be the version in package.json.
//   - tag v<V> exists                -> not a release: the run does nothing and succeeds. The tag must be
//                                       annotated and its commit an ancestor of HEAD; otherwise this fails.
//   - tag v<V> does not exist        -> a release of V from this commit. Whether it may be released is
//                                       decided by guard.mjs (inspected values, CHANGELOG, registry, ...).
//   - V is not semver, or package.json cannot be read -> fails.
//   - V is after 0.1.2 (the last tag made by hand) and tag v<V> was not made by the release workflow
//     (tagger github-actions[bot] and the line "merge commit <the tag's commit>" in its message) -> fails.
//     A tag pushed by mistake before the release run would otherwise make every later run say "nothing to
//     release" while nothing was staged. The tagger can be forged: this catches mistakes, not attacks.
// Tags are read from the clone (checkout with fetch-depth: 0 fetches them). The workflow creates the tag
// itself, after verify and smoke and before staging, and the push of the tag fails if it already exists:
// that is the lock against staging a version twice.
//
// Writes release=true|false, name, version, tag to $GITHUB_OUTPUT; on GitHub Actions also the notice
// "release plan" (readable through check-runs/<job id>/annotations). Node >= 18, no dependencies.
// Exit code 0 = plan decided (release or not), 1 = stop.
import { appendFileSync, readFileSync } from "node:fs";
import { SEMVER, cmpSemver, tryGit, versionTags } from "./lib.mjs";

// Tags v0.1.0 .. v0.1.2 were made by hand; for every later version (0.2.0 is the first), only the tag job of
// release.yml makes v<V>.
const LAST_HAND_TAGGED = "0.1.2";
// What the tag job of release.yml writes (git -c user.name=... -c user.email=... tag -a). The selftest runs
// that job's own lines and fails if this and the tag they make disagree.
const WORKFLOW_TAGGER = "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>";

// Problems with a release tag that the workflow should have made, or [] if it looks like the workflow's.
function notMadeByWorkflow(tag, commit) {
  const raw = tryGit("cat-file", "tag", `refs/tags/${tag}`);
  if (raw === null) return [`cannot read the tag object of ${tag}`];
  const blank = raw.indexOf("\n\n");
  const header = blank < 0 ? raw : raw.slice(0, blank);
  const message = blank < 0 ? "" : raw.slice(blank + 2);
  const tagger = (/^tagger (.*) \d+ [+-]\d{4}$/m.exec(header) ?? [])[1] ?? "(none)";
  const found = [];
  if (tagger !== WORKFLOW_TAGGER) found.push(`tagger is ${tagger}, not ${WORKFLOW_TAGGER}`);
  if (!message.split("\n").includes(`merge commit ${commit}`)) found.push(`the message has no line "merge commit ${commit}"`);
  return found;
}

const preview = process.argv.includes("--preview");
const problems = [];
let pkg = {};
try { pkg = JSON.parse(readFileSync("package.json", "utf8")); } catch (e) { problems.push(`package.json: ${e.message}`); }
const version = typeof pkg.version === "string" ? pkg.version : "";
if (!problems.length && !SEMVER.test(version)) problems.push(`package.json version "${version}" is not semver (x.y.z or x.y.z-pre)`);
const tag = `v${version}`;
const head = tryGit("rev-parse", "HEAD");
if (!head) problems.push("not in a git clone with a commit");

let release = null;
let foreign = [];
let reason = "";
if (!problems.length) {
  const existing = versionTags().find((t) => t.tag === tag);
  if (!existing) {
    release = true;
    reason = `no tag ${tag}: ${preview ? "merging this pull request releases" : "this commit releases"} ${pkg.name}@${version} (guard, check, pack, inspected values, smoke, then tag ${tag} and npm stage publish)`;
  } else if (existing.type !== "tag") {
    problems.push(`${tag} exists but is a lightweight tag (${existing.type}); release tags are annotated`);
  } else if (tryGit("merge-base", "--is-ancestor", existing.commit, "HEAD") === null) {
    problems.push(`${tag} exists and points to ${existing.commit}, which is not in the history of HEAD ${head}`);
  } else if (cmpSemver(version, LAST_HAND_TAGGED) > 0 && (foreign = notMadeByWorkflow(tag, existing.commit)).length) {
    problems.push(`${tag} exists but was not made by the release workflow (${foreign.join("; ")}): ` +
      `made by hand or by mistake, so no release run staged ${version} (a run stages only after creating the tag itself); ` +
      `or the tag job writes another tagger or message than this script expects (then it did stage). ` +
      `RELEASING.md, "When a release run fails", row "plan: v<V> exists but was not made by the release workflow"`);
  } else {
    release = false;
    reason = `${tag} exists (commit ${existing.commit}): ${preview ? "merging this pull request releases nothing" : "nothing to release"}`;
  }
}

console.log(`package:  ${pkg.name ?? "-"}`);
console.log(`version:  ${version || "-"}`);
console.log(`HEAD:     ${head ?? "-"}`);
if (problems.length) {
  for (const p of problems) console.error(`::error title=release plan::${p}`);
  console.error(`release plan: ${problems.length} problem(s); nothing will be released`);
  process.exit(1);
}
console.log(`release:  ${release}`);
console.log(`reason:   ${reason}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, [`release=${release}`, `name=${pkg.name}`, `version=${version}`, `tag=${tag}`].join("\n") + "\n");
}
if (process.env.GITHUB_ACTIONS === "true") {
  // Message values are separated by spaces; the reason goes last. Only "%", CR and LF need escaping.
  const msg = `release=${release} version=${version} commit=${head} reason=${reason}`;
  console.log(`::notice title=release plan::${msg.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
}
