#!/usr/bin/env node
// After `npm publish`: read the version back from the registry and check that it is the
// tarball we built (same sha512 integrity) and, when expected, that it carries provenance.
//
//   node scripts/release/verify-published.mjs <name> <version> <sha512-integrity> <provenance:true|false>
//   e.g. node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.1 sha512-... false
//
// Node >= 18, no dependencies. Retries for a few minutes (registry propagation).
// Behind an HTTP proxy (HTTPS_PROXY), run with NODE_USE_ENV_PROXY=1 so fetch() uses it.
const [name, version, integrity, provenance] = process.argv.slice(2);
if (!name || !version || !integrity) {
  console.error("usage: verify-published.mjs <name> <version> <integrity> <provenance:true|false>");
  process.exit(2);
}
const registry = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/+$/, "");
const url = `${registry}/${encodeURIComponent(name).replace(/^%40/, "@")}/${encodeURIComponent(version)}`;
const wantProvenance = provenance === "true";
let last = "";
for (let attempt = 1; attempt <= 20; attempt++) {
  try {
    const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
    if (res.ok) {
      const doc = await res.json();
      const got = doc.dist?.integrity;
      if (got !== integrity) {
        console.error(`::error title=published tarball differs::${name}@${version} integrity ${got} != built ${integrity}`);
        process.exit(1);
      }
      const att = doc.dist?.attestations;
      if (wantProvenance && !att?.provenance) {
        console.error(`::error title=provenance missing::${name}@${version} has no provenance attestation (dist.attestations=${JSON.stringify(att ?? null)})`);
        process.exit(1);
      }
      console.log(`registry: ${name}@${version} integrity matches the built tarball (shasum ${doc.dist?.shasum})`);
      console.log(`provenance: ${att?.provenance ? att.provenance.predicateType + " (" + att.url + ")" : "none"}`);
      process.exit(0);
    }
    last = `HTTP ${res.status}`;
  } catch (e) { last = e.cause?.message ?? e.message; }
  console.log(`waiting for ${name}@${version} on the registry (attempt ${attempt}: ${last})`);
  await new Promise((r) => setTimeout(r, 15000));
}
console.error(`::error title=not visible on registry::${name}@${version} not readable from ${url} after retries (${last})`);
process.exit(1);
