#!/usr/bin/env node
// Pack the package exactly as `npm publish` would upload it, and check the result:
//   - the tarball's sha512 equals the integrity npm reports;
//   - name and version equal package.json (and $VERSION, when set: the release tag's version);
//   - the file name is the one npm derives from the name (@scope/name -> scope-name-<version>.tgz);
//   - every "exports" target is in the tarball (a missing dist/ would otherwise ship silently).
// Also prints the content sha256: the sha256 of the uncompressed tar, the same value as
// `gzip -dc <tgz> | shasum -a 256`. The gzip bytes (and so shasum and integrity) depend on the zlib of
// the Node that ran npm; the content does not (RELEASING.md, "Inspected values").
// Run it after `npm run check` (tests and dist checks). `npm pack` runs the prepack script, which builds
// dist/ again from src (`npm run build`; tsc writes the same files), so the tarball is built from this commit.
//
//   node scripts/release/pack.mjs
//
// Writes tarball, name, version, shasum, integrity, files, size, content to $GITHUB_OUTPUT and a table
// to $GITHUB_STEP_SUMMARY when those are set. On GitHub Actions (GITHUB_ACTIONS=true) it also prints one
// annotation, which can be read through the REST API (check-runs/<job id>/annotations):
//   ::notice title=pack values::commit=<GITHUB_SHA> head=<commit> tree=<tree> version=<v> tarball=<file> files=<n> size=<bytes> shasum=<sha1> content=<sha256> integrity=<sri>
// commit= is GITHUB_SHA: on a pull request that is GitHub's merge of the head into the base (refs/pull/<n>/merge),
// so head= is the pull request head (PR_HEAD_SHA, set by ci.yml) and tree= the tree that was packed; when the
// pull request is up to date with main, that tree is the head's (`git rev-parse <head>^{tree}`). Elsewhere
// head= is GITHUB_SHA.
// Node >= 18, no dependencies. Accepts the `npm pack --json` output of npm <= 11 (an array) and
// npm >= 12 (an object keyed by package name).
import { execFileSync } from "node:child_process";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

const gitOut = (...a) => { try { return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return "-"; } };

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const out = execFileSync(npm, ["pack", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  shell: process.platform === "win32" });
const json = JSON.parse(out);
const entries = Array.isArray(json) ? json : Object.values(json);
if (entries.length !== 1) throw new Error(`npm pack produced ${entries.length} entries, expected 1`);
const [p] = entries;

const problems = [];
const expectedFile = `${pkg.name.replace(/^@/, "").replace("/", "-")}-${pkg.version}.tgz`;
if (p.name !== pkg.name) problems.push(`packed name ${p.name} != package.json ${pkg.name}`);
if (p.version !== pkg.version) problems.push(`packed version ${p.version} != package.json ${pkg.version}`);
if (process.env.VERSION && p.version !== process.env.VERSION) problems.push(`packed version ${p.version} != release version ${process.env.VERSION}`);
if (p.filename !== expectedFile) problems.push(`tarball file ${p.filename}, expected ${expectedFile}`);
let content;
if (!existsSync(p.filename)) problems.push(`tarball ${p.filename} not found`);
else {
  const bytes = readFileSync(p.filename);
  const sri = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  if (sri !== p.integrity) problems.push(`integrity of the file ${sri} != npm's ${p.integrity}`);
  content = createHash("sha256").update(gunzipSync(bytes)).digest("hex");
}
const files = new Set(p.files.map((f) => f.path));
const targets = Object.values(pkg.exports ?? {})
  .flatMap((e) => (typeof e === "string" ? [e] : Object.values(e)))
  .map((t) => t.replace(/^\.\//, ""));
const missing = targets.filter((t) => !files.has(t));
if (missing.length) problems.push(`exports targets missing from the tarball (did the prepack build run? npm skips it with ignore-scripts): ${missing.join(", ")}`);
if (problems.length) {
  for (const m of problems) console.error(`::error title=pack::${m}`);
  process.exit(1);
}

const values = { tarball: p.filename, name: p.name, version: p.version, shasum: p.shasum,
  integrity: p.integrity, files: p.entryCount, size: p.size, content };
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    `### ${p.name}@${p.version}`, "",
    "| | |", "|---|---|",
    `| commit | \`${process.env.GITHUB_SHA ?? "-"}\` |`,
    `| tarball | \`${p.filename}\`, ${p.entryCount} files, ${p.size} B |`,
    `| shasum (sha1) | \`${p.shasum}\` |`,
    `| content sha256 (uncompressed tar) | \`${content}\` |`,
    `| integrity | \`${p.integrity}\` |`, ""].join("\n") + "\n");
}
console.log(`${p.filename}: ${p.entryCount} files, ${p.size} B`);
console.log(`shasum    ${p.shasum}`);
console.log(`integrity ${p.integrity}`);
console.log(`content   ${content}`);
if (process.env.GITHUB_ACTIONS === "true") {
  // Workflow command: "%", CR and LF are escaped in the message; the title has none of ":", ",", "%".
  const message = [`commit=${process.env.GITHUB_SHA ?? "-"}`, `head=${process.env.PR_HEAD_SHA || process.env.GITHUB_SHA || "-"}`,
    `tree=${gitOut("rev-parse", "HEAD^{tree}")}`, `version=${p.version}`, `tarball=${p.filename}`, `files=${p.entryCount}`,
    `size=${p.size}`, `shasum=${p.shasum}`, `content=${content}`, `integrity=${p.integrity}`].join(" ");
  console.log(`::notice title=pack values::${message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
}
