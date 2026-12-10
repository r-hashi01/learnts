// Distribution checks for the built package (run after `npm run build`):
// 1. every `exports` subpath imports in Node through the package's own name (self-reference);
// 2. every subpath bundles for the browser (platform "browser") with no Node built-ins;
// 3. importing one function pulls in only what it needs (tree-shaking).
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const NAME = pkg.name;
const subpaths = Object.keys(pkg.exports).filter((k) => !k.endsWith(".json"));
let failed = 0;
const fail = (msg) => { failed++; console.error("FAIL", msg); };

for (const sp of subpaths) {
  const spec = sp === "." ? NAME : `${NAME}/${sp.slice(2)}`;
  try {
    const mod = await import(spec);
    if (Object.keys(mod).length === 0) fail(`${spec}: no exports`);
  } catch (e) { fail(`${spec}: node import failed: ${e.message}`); }
}

// Resolve NAME and "NAME/<subpath>" through package.json "exports", as a consumer's bundler would.
const selfResolve = {
  name: "self-resolve",
  setup(b) {
    b.onResolve({ filter: new RegExp(`^${NAME.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(\\/|$)`) }, (args) => {
      const key = args.path === NAME ? "." : "./" + args.path.slice(NAME.length + 1);
      const target = pkg.exports[key]?.import;
      if (!target) return { errors: [{ text: `"${args.path}" is not exported` }] };
      return { path: new URL("../" + target, import.meta.url).pathname };
    });
  },
};

async function bundle(contents) {
  const r = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: "js" },
    bundle: true, write: false, format: "esm", platform: "browser", treeShaking: true,
    minify: false, logLevel: "silent", plugins: [selfResolve],
  });
  return r.outputFiles[0].text;
}

for (const sp of subpaths) {
  const spec = sp === "." ? NAME : `${NAME}/${sp.slice(2)}`;
  try { await bundle(`import * as m from "${spec}"; globalThis.m = m;`); }
  catch (e) { fail(`${spec}: browser bundle failed: ${e.message}`); }
}

// Tree-shaking: [entry import, identifiers that must NOT appear in the bundle]
const shakeCases = [
  [`import { r2Score } from "${NAME}/metrics"; globalThis.f = r2Score;`, ["LogisticRegression", "fitLogistic", "StandardScaler", "confusionMatrix"]],
  [`import { r2Score } from "${NAME}"; globalThis.f = r2Score;`, ["LogisticRegression", "fitLogistic", "StandardScaler"]],
  [`import { StandardScaler } from "${NAME}/preprocessing"; globalThis.f = StandardScaler;`, ["MinMaxScaler", "fitLeastSquares", "fitLogistic"]],
  [`import { LinearRegression } from "${NAME}/linear-model"; globalThis.f = LinearRegression;`, ["fitLogistic", "LogisticRegression", "trainTestSplit"]],
];
for (const [entry, banned] of shakeCases) {
  try {
    const out = await bundle(entry);
    for (const id of banned) if (new RegExp(`\\b${id}\\b`).test(out)) fail(`tree-shaking: "${entry}" pulls in ${id} (${out.length} bytes)`);
    console.log(`bundle ${out.length.toString().padStart(7)} B  ${entry}`);
  } catch (e) { fail(`tree-shaking bundle failed: ${e.message}`); }
}

if (failed) { console.error(`${failed} distribution check(s) failed`); process.exit(1); }
console.log("distribution checks passed");
