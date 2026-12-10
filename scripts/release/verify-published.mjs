#!/usr/bin/env node
// After a version goes public (`npm publish`, or `npm stage approve` of a staged version): read it
// back from the registry and check that it is the tarball we built (same sha512 integrity) and,
// when expected, that it carries a provenance attestation that names this build.
//
//   node scripts/release/verify-published.mjs <name> <version> <sha512-integrity> <provenance:true|false>
//        [--repo <owner/repo>] [--commit <git commit>] [--ref <git ref>] [--workflow <path>]
//
//   e.g. node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.1 sha512-... false
//        node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 sha512-... true \
//          --repo r-hashi01/learnts --commit "$(git rev-parse 'v0.1.2^{commit}')" --ref refs/tags/v0.1.2 \
//          --workflow .github/workflows/release.yml
//   From 0.1.3 a version is staged by the push of its merge commit to main: --ref refs/heads/main and
//   --commit the commit of v<version> (RELEASING.md, "Releasing a version", step 6).
//
// With provenance=true the SLSA provenance statement is fetched from dist.attestations.url and its
// subject must be this tarball's sha512; each --repo/--commit/--ref/--workflow given must equal the
// statement's workflow repository / gitCommit / ref / workflow path. This reads the statement; it does
// not verify the Sigstore signature (`npm audit signatures` in a project that installs the version does).
//
// Node >= 18, no dependencies. Retries for a few minutes (registry propagation).
// Behind an HTTP proxy (HTTPS_PROXY), run with NODE_USE_ENV_PROXY=1 so fetch() uses it.
const argv = process.argv.slice(2);
const opts = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const m = /^--(repo|commit|ref|workflow)$/.exec(argv[i]);
  if (m) {
    if (argv[i + 1] === undefined || argv[i + 1] === "") usage(`${argv[i]} needs a value`);
    opts[m[1]] = argv[++i];
  } else if (argv[i].startsWith("--")) usage(`unknown option ${argv[i]}`);
  else pos.push(argv[i]);
}
const [name, version, integrity, provenance] = pos;
if (!name || !version || !integrity || !["true", "false"].includes(provenance) || pos.length !== 4) usage();
function usage(msg) {
  if (msg) console.error(msg);
  console.error("usage: verify-published.mjs <name> <version> <integrity> <provenance:true|false> " +
    "[--repo <owner/repo>] [--commit <sha>] [--ref <ref>] [--workflow <path>]");
  process.exit(2);
}
const wantProvenance = provenance === "true";
if (!wantProvenance && Object.keys(opts).length) usage("--repo/--commit/--ref/--workflow need provenance=true");

const registry = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/+$/, "");
const url = `${registry}/${encodeURIComponent(name).replace(/^%40/, "@")}/${encodeURIComponent(version)}`;
const die = (title, msg) => { console.error(`::error title=${title}::${msg}`); process.exit(1); };

let doc = null;
let last = "";
for (let attempt = 1; attempt <= 20 && !doc; attempt++) {
  try {
    const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
    if (res.ok) { doc = await res.json(); break; }
    last = `HTTP ${res.status}`;
  } catch (e) { last = e.cause?.message ?? e.message; }
  console.log(`waiting for ${name}@${version} on the registry (attempt ${attempt}: ${last})`);
  await new Promise((r) => setTimeout(r, 15000));
}
if (!doc) die("not visible on registry", `${name}@${version} not readable from ${url} after retries (${last})`);

const got = doc.dist?.integrity;
if (got !== integrity) die("published tarball differs", `${name}@${version} integrity ${got} != built ${integrity}`);
console.log(`registry: ${name}@${version} integrity matches the built tarball (shasum ${doc.dist?.shasum})`);

const att = doc.dist?.attestations;
if (!wantProvenance) {
  console.log(`provenance: ${att?.provenance ? att.provenance.predicateType + " (" + att.url + ")" : "none"} (not required)`);
  process.exit(0);
}
if (!att?.provenance || !att.url)
  die("provenance missing", `${name}@${version} has no provenance attestation (dist.attestations=${JSON.stringify(att ?? null)})`);

// The attestation bundle: { attestations: [{ predicateType, bundle: { dsseEnvelope: { payload } } }] }.
let bundle;
try {
  const res = await fetch(att.url, { headers: { "cache-control": "no-cache" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  bundle = await res.json();
} catch (e) { die("provenance unreadable", `${att.url}: ${e.cause?.message ?? e.message}`); }
const slsa = (bundle.attestations ?? []).find((a) => a.predicateType === att.provenance.predicateType);
let statement;
try { statement = JSON.parse(Buffer.from(slsa.bundle.dsseEnvelope.payload, "base64").toString("utf8")); }
catch (e) { die("provenance unreadable", `no ${att.provenance.predicateType} statement in ${att.url} (${e.message})`); }

const wantHex = Buffer.from(integrity.replace(/^sha512-/, ""), "base64").toString("hex");
const purl = `pkg:npm/${name.replace(/^@/, "%40")}@${version}`;
const subject = (statement.subject ?? []).find((s) => s.digest?.sha512 === wantHex);
if (!subject) die("provenance subject differs", `no subject with sha512 ${wantHex} in ${att.url}: ${JSON.stringify(statement.subject)}`);
if (subject.name !== purl) die("provenance subject differs", `subject name ${subject.name} != ${purl}`);

const bd = statement.predicate?.buildDefinition ?? {};
const wf = bd.externalParameters?.workflow ?? {};
const facts = {
  repo: wf.repository,
  ref: wf.ref,
  workflow: wf.path,
  commit: bd.resolvedDependencies?.[0]?.digest?.gitCommit,
};
const expected = { ...opts, repo: opts.repo && `https://github.com/${opts.repo}` };
const bad = Object.keys(opts).filter((k) => String(facts[k] ?? "").toLowerCase() !== String(expected[k]).toLowerCase());
for (const k of bad) console.error(`provenance ${k}: ${facts[k]} != expected ${expected[k]}`);
if (bad.length) die("provenance names another build", `${name}@${version}: ${bad.join(", ")} differ (${att.url})`);

console.log(`provenance: ${att.provenance.predicateType} (${att.url})`);
console.log(`  subject   ${subject.name} sha512 matches the built tarball`);
console.log(`  repo      ${facts.repo}`);
console.log(`  workflow  ${facts.workflow} @ ${facts.ref}`);
console.log(`  commit    ${facts.commit}`);
console.log(`  run       ${statement.predicate?.runDetails?.metadata?.invocationId ?? "-"}`);
console.log(`  checked:  integrity, subject${Object.keys(opts).length ? ", " + Object.keys(opts).join(", ") : ""}`);
