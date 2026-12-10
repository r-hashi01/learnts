#!/usr/bin/env node
// Release guard: refuses to continue unless the pushed tag, the checked-out commit,
// package.json and CHANGELOG.md agree, and the version is not on the registry yet.
// Runs in .github/workflows/release.yml before anything is built; also runnable locally:
//
//   node scripts/release/guard.mjs v0.1.1            # all checks, including the registry
//   node scripts/release/guard.mjs v0.1.1 --offline  # skip the registry lookup
//
// Node >= 18, no dependencies. Exit code 0 = go, 1 = stop (reasons printed).
// The package name comes from package.json (scoped names such as @scope/name are fine).
//
// Outputs (to $GITHUB_OUTPUT): name, version, dist_tag, commit, object_format, and first_publish:
//   "false"  the package exists on the registry: the workflow publishes (or stages) this version;
//   "true"   the registry answered 404 for the package AND this version is FIRST_NPM_VERSION (env):
//            npm Trusted Publishing cannot be set up for a package that does not exist, so the
//            workflow only verifies and smoke-tests, and the npm account owner publishes this first
//            version by hand (RELEASING.md).
// A 404 for any other version fails the guard (the first version was never published by hand, or
// the name in package.json is wrong); with FIRST_NPM_VERSION unset, every 404 fails.
// If the registry cannot be reached or answers anything else, the guard fails: nothing is published.
// Behind an HTTP proxy (HTTPS_PROXY), run with NODE_USE_ENV_PROXY=1 so fetch() uses it.
import { execFileSync } from "node:child_process";
import { readFileSync, appendFileSync } from "node:fs";

const args = process.argv.slice(2);
const offline = args.includes("--offline");
const tag = args.find((a) => !a.startsWith("--")) ?? (process.env.GITHUB_REF ?? "").replace(/^refs\/tags\//, "");
const releaseBranch = process.env.RELEASE_BRANCH || "main";
const registry = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/+$/, "");
const firstNpmVersion = process.env.FIRST_NPM_VERSION || "";

const problems = [];
const fail = (msg) => problems.push(msg);
const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };

// 1. Tag name: v + SemVer 2.0 (no build metadata: npm drops it).
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;
const m = /^v(.+)$/.exec(tag ?? "");
const version = m?.[1] ?? "";
if (!tag) fail("no tag given (argument or GITHUB_REF=refs/tags/v...)");
else if (!m || !SEMVER.test(version)) fail(`tag "${tag}" is not v<semver> (e.g. v1.2.3 or v1.2.3-rc.1)`);
const prerelease = SEMVER.exec(version)?.[4] ?? null;
const distTag = prerelease ? "next" : "latest";

// 2. package.json agrees with the tag.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (pkg.version !== version) fail(`package.json version "${pkg.version}" != tag version "${version}"`);
if (pkg.private) fail("package.json has \"private\": true");

// 3. Git: annotated tag, tag -> HEAD -> GITHUB_SHA, reachable from the release branch, clean tree.
const objectFormat = tryGit("rev-parse", "--show-object-format") ?? "unknown";
const head = tryGit("rev-parse", "HEAD");
if (tag) {
  const tagType = tryGit("cat-file", "-t", `refs/tags/${tag}`);
  if (tagType === null) fail(`tag ${tag} is not present in the checkout (fetch tags)`);
  else if (tagType !== "tag") fail(`tag ${tag} is a lightweight tag (${tagType}); use an annotated tag: git tag -a ${tag} -m "..."`);
  const tagCommit = tryGit("rev-parse", `refs/tags/${tag}^{commit}`);
  if (tagCommit && tagCommit !== head) fail(`HEAD ${head} is not the commit of ${tag} (${tagCommit})`);
}
const ghSha = process.env.GITHUB_SHA;
if (ghSha && ghSha !== head) fail(`GITHUB_SHA ${ghSha} != HEAD ${head}`);
const branchRef = tryGit("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${releaseBranch}`)
  ? `refs/remotes/origin/${releaseBranch}` : `refs/heads/${releaseBranch}`;
if (!tryGit("rev-parse", "--verify", "--quiet", branchRef)) fail(`release branch ${releaseBranch} not found (checkout with fetch-depth: 0)`);
else if (tryGit("merge-base", "--is-ancestor", "HEAD", branchRef) === null) fail(`HEAD is not on ${releaseBranch}: push ${releaseBranch} first, then the tag`);
const dirty = tryGit("status", "--porcelain", "--untracked-files=no");
if (dirty) fail(`working tree is not clean:\n${dirty}`);

// 4. CHANGELOG.md has a section for this version.
const changelog = (() => { try { return readFileSync("CHANGELOG.md", "utf8"); } catch { return ""; } })();
const esc = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
if (!new RegExp(`^## \\[${esc}\\]`, "m").test(changelog)) fail(`CHANGELOG.md has no "## [${version}]" section`);

// 5. Registry: this version must not exist; "latest" must not move backwards.
let registryNote = offline ? "skipped (--offline)" : "not checked";
let firstPublish = "unknown"; // stays "unknown" offline; the workflow then neither publishes nor reports a first publish
if (!offline && version) {
  const url = `${registry}/${encodeURIComponent(pkg.name).replace(/^%40/, "@")}`;
  let res;
  try { res = await fetch(url, { headers: { accept: "application/vnd.npm.install-v1+json" } }); }
  catch (e) { fail(`registry lookup failed (${url}): ${e.cause?.message ?? e.message}`); registryNote = "lookup failed"; }
  if (res && res.status === 404 && firstNpmVersion && version === firstNpmVersion) {
    firstPublish = "true";
    registryNote = `${pkg.name} is not on the registry yet: first publish, by hand (the workflow will not publish)`;
  } else if (res && res.status === 404) {
    registryNote = "404";
    fail(`${pkg.name} is not on the registry (HTTP 404 for ${url}), and ${version} is not the first npm version ` +
      `(FIRST_NPM_VERSION=${firstNpmVersion || "unset"}): publish ${firstNpmVersion || "the first version"} by hand first, ` +
      "or check the name in package.json");
  } else if (res && res.ok) {
    firstPublish = "false";
    const doc = await res.json();
    const versions = Object.keys(doc.versions ?? {});
    if (versions.includes(version)) fail(`${pkg.name}@${version} is already on the registry; bump the version`);
    const latest = doc["dist-tags"]?.latest;
    if (distTag === "latest" && latest && cmp(latest, version) > 0)
      fail(`registry latest is ${latest} > ${version}; publishing a backport needs a different dist-tag (see RELEASING.md)`);
    registryNote = `registry has ${versions.length} version(s), latest=${latest ?? "-"}`;
  } else if (res) fail(`registry lookup ${url} returned HTTP ${res.status}`);
}

function cmp(a, b) {
  const pa = SEMVER.exec(a), pb = SEMVER.exec(b);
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

console.log(`package:       ${pkg.name}`);
console.log(`tag:           ${tag}`);
console.log(`version:       ${version}  (dist-tag ${distTag})`);
console.log(`commit:        ${head}  (object format ${objectFormat})`);
console.log(`branch check:  ${branchRef}`);
console.log(`registry:      ${registryNote}`);
if (problems.length) {
  for (const p of problems) console.error(`::error title=release guard::${p.replace(/\n/g, "%0A")}`);
  console.error(`release guard: ${problems.length} problem(s); nothing will be published`);
  process.exit(1);
}
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, [`name=${pkg.name}`, `version=${version}`, `dist_tag=${distTag}`,
    `commit=${head}`, `object_format=${objectFormat}`, `first_publish=${firstPublish}`].join("\n") + "\n");
}
console.log("release guard: OK");
