#!/usr/bin/env node
// Consumer smoke test of a packed tarball: install it into an empty ESM project the way a
// user would, then import every "exports" subpath and run a tiny fit. Node >= 18, no deps.
// The package name is read from what npm installed, so scoped names (@scope/name) work.
//
//   node scripts/release/smoke.mjs r-hashi01-learnts-0.1.1.tgz
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const tarball = process.argv[2];
if (!tarball || process.argv.length > 3) { console.error("usage: smoke.mjs <tarball.tgz>   (exactly one)"); process.exit(2); }
const tgz = resolve(tarball);
const dir = mkdtempSync(join(tmpdir(), "release-smoke-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
try {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  execFileSync(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock", tgz],
    { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
  const deps = Object.keys(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies ?? {});
  if (deps.length !== 1) throw new Error(`expected npm to add exactly one dependency, got ${JSON.stringify(deps)}`);
  const [name] = deps;
  const pkg = JSON.parse(readFileSync(join(dir, "node_modules", ...name.split("/"), "package.json"), "utf8"));
  if (pkg.name !== name) throw new Error(`installed package.json name ${pkg.name} != ${name}`);
  const specs = Object.keys(pkg.exports).filter((k) => !k.endsWith(".json"))
    .map((k) => (k === "." ? pkg.name : `${pkg.name}/${k.slice(2)}`));
  const program = `
    const specs = ${JSON.stringify(specs)};
    for (const s of specs) {
      const m = await import(s);
      if (Object.keys(m).length === 0) throw new Error(s + ": no exports");
      console.log("import ok  " + s + "  (" + Object.keys(m).length + " exports)");
    }
    const { LinearRegression } = await import(${JSON.stringify(`${pkg.name}/linear-model`)});
    const fitted = new LinearRegression().fit([[0], [1], [2], [3]], [1, 3, 5, 7]);
    const [p] = fitted.predict([[10]]);
    if (Math.abs(p - 21) > 1e-9) throw new Error("LinearRegression smoke: predicted " + p + ", expected 21");
    console.log("fit ok     LinearRegression y=2x+1 -> predict(10) = " + p);
  `;
  writeFileSync(join(dir, "smoke.mjs"), program);
  execFileSync(process.execPath, ["smoke.mjs"], { cwd: dir, stdio: "inherit" });
  console.log(`smoke: OK on Node ${process.version} (${pkg.name}@${pkg.version})`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
