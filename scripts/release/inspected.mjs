#!/usr/bin/env node
// The inspected values (release/inspected-values.json): what the inspectors judged PASS, per version.
// A version is released only if the content of the tarball the workflow packed (sha256 of the
// uncompressed tar) and its file count are these. RELEASING.md, "Inspected values".
//
//   node scripts/release/inspected.mjs validate                       # well-formed? (CI, every run)
//   node scripts/release/inspected.mjs check <version> <content> <files> [<shasum>]
//        exit 0 only if <version> has values (not withdrawn) and <content> and <files> equal them;
//        <shasum> (the tarball's sha1) is only reported: gzip bytes may differ between Node builds
//   node scripts/release/inspected.mjs get <version> <field>         # one value, e.g. content_sha256
//   node scripts/release/inspected.mjs show                           # all versions, one line each
//
// Node >= 18, no dependencies. Errors are printed as "::error title=inspected values::...".
import { INSPECTED_FILE, SEMVER, loadInspected } from "./lib.mjs";

const [cmd, ...rest] = process.argv.slice(2);
const die = (msgs, code = 1) => {
  for (const m of [].concat(msgs)) console.error(`::error title=inspected values::${m}`);
  process.exit(code);
};
const usage = () => { console.error("usage: inspected.mjs validate | check <version> <content> <files> [<shasum>] | get <version> <field> | show"); process.exit(2); };

const { doc, problems } = loadInspected();
if (problems.length) die(problems);

if (cmd === "validate" && rest.length === 0) {
  const n = Object.keys(doc.versions).length;
  console.log(`${INSPECTED_FILE}: ${n} version(s), well-formed`);
} else if (cmd === "check" && (rest.length === 3 || rest.length === 4)) {
  const [version, content, files, shasum] = rest;
  if (!SEMVER.test(version)) die(`version "${version}" is not semver`);
  const e = doc.versions[version];
  if (!e) die(`no inspected values for ${version} in ${INSPECTED_FILE}: not released`);
  if (e.withdrawn !== undefined) die(`${version} is withdrawn in ${INSPECTED_FILE} ("${e.withdrawn}"): not released`);
  const bad = [];
  if (content !== e.content_sha256) bad.push(`content sha256 ${content || "(none)"} != inspected ${e.content_sha256}`);
  if (String(files) !== String(e.files)) bad.push(`file count ${files || "(none)"} != inspected ${e.files}`);
  if (bad.length) die(bad.map((b) => `${version}: ${b}. The packed tarball is not the inspected package; nothing is tagged or staged`));
  console.log(`inspected values OK: ${version} content ${content}, ${files} files (judged ${e.judged_commit}; ${e.judgment})`);
  const judged = e.tarball?.shasum;
  if (shasum !== undefined && judged) {
    console.log(shasum === judged ? `shasum ${shasum}: equal to the inspectors' shasum`
      : `shasum ${shasum}: not the inspectors' ${judged} (gzip bytes only; the content is the inspected one)`);
  }
} else if (cmd === "get" && rest.length === 2) {
  const [version, field] = rest;
  const e = doc.versions[version];
  const v = e && (field.startsWith("tarball.") ? e.tarball?.[field.slice(8)] : e[field]);
  if (v === undefined || v === null || typeof v === "object") die(`no ${field} for ${version} in ${INSPECTED_FILE}`);
  console.log(String(v));
} else if (cmd === "show" && rest.length === 0) {
  for (const [v, e] of Object.entries(doc.versions)) {
    if (e.withdrawn !== undefined) console.log(`${v}  withdrawn: ${e.withdrawn}`);
    else console.log(`${v}  content ${e.content_sha256}  files ${e.files}  judged ${e.judged_commit}  shasum ${e.tarball?.shasum ?? "-"}  (${e.judgment})`);
  }
} else usage();
