#!/usr/bin/env node
// Pack the package exactly as `npm publish` would upload it, and check the result:
//   - the tarball's sha512 equals the integrity npm reports;
//   - name and version equal package.json (and $VERSION, when set: the release tag's version);
//   - the file name is the one npm derives from the name (@scope/name -> scope-name-<version>.tgz);
//   - every "exports" target is in the tarball (a missing dist/ would otherwise ship silently).
// Run it after `npm run check` (which builds dist/): `npm pack` does not build.
//
//   node scripts/release/pack.mjs
//
// Writes tarball, name, version, shasum, integrity, files, size to $GITHUB_OUTPUT and a table to
// $GITHUB_STEP_SUMMARY when those are set. Node >= 18, no dependencies. Accepts the `npm pack --json`
// output of npm <= 11 (an array) and npm >= 12 (an object keyed by package name).
import { execFileSync } from "node:child_process";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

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
if (!existsSync(p.filename)) problems.push(`tarball ${p.filename} not found`);
else {
  const sri = "sha512-" + createHash("sha512").update(readFileSync(p.filename)).digest("base64");
  if (sri !== p.integrity) problems.push(`integrity of the file ${sri} != npm's ${p.integrity}`);
}
const files = new Set(p.files.map((f) => f.path));
const targets = Object.values(pkg.exports ?? {})
  .flatMap((e) => (typeof e === "string" ? [e] : Object.values(e)))
  .map((t) => t.replace(/^\.\//, ""));
const missing = targets.filter((t) => !files.has(t));
if (missing.length) problems.push(`exports targets missing from the tarball (run npm run check first?): ${missing.join(", ")}`);
if (problems.length) {
  for (const m of problems) console.error(`::error title=pack::${m}`);
  process.exit(1);
}

const values = { tarball: p.filename, name: p.name, version: p.version, shasum: p.shasum,
  integrity: p.integrity, files: p.entryCount, size: p.size };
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
    `| integrity | \`${p.integrity}\` |`, ""].join("\n") + "\n");
}
console.log(`${p.filename}: ${p.entryCount} files, ${p.size} B`);
console.log(`shasum    ${p.shasum}`);
console.log(`integrity ${p.integrity}`);
