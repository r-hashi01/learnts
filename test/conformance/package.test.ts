// The published package as a user gets it: built from src into a temporary directory (the repository's dist/ is not
// used or touched), installed as node_modules/<name> of a throwaway consumer, where <name> is the `name` field of
// package.json (so a rename is inspected under the new name, never a stale hard-coded one), then
//   - imported from Node as ESM through every documented subpath,
//   - type-checked by a consumer with NodeNext and with Bundler resolution, without @types/node,
//   - bundled for the browser with esbuild, checked for Node built-ins and for tree-shaking, and run in a bare realm.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./_support/fixtures.js";

const TSC = join(REPO_ROOT, "node_modules", "typescript", "bin", "tsc");
/** The package name a user installs and imports: read from package.json, never hard-coded. */
const NAME = (JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { name: string }).name;
const SUBPATHS: Record<string, string[]> = {
  "preprocessing": ["StandardScaler", "MinMaxScaler"],
  "model-selection": ["trainTestSplit", "trainTestSplitIndices"],
  "linear-model": ["LinearRegression", "Ridge", "LogisticRegression"],
  "metrics": ["meanSquaredError", "r2Score", "accuracyScore", "precisionScore", "recallScore", "f1Score", "confusionMatrix"],
};
const ROOT_NAMES = ["LearntsError", "ValidationError", "NumericalError", ...Object.values(SUBPATHS).flat()];
/** Import specifier of a subpath ("" for the root), e.g. `@scope/pkg/metrics`. */
const spec = (sub: string) => (sub === "" ? NAME : `${NAME}/${sub}`);
const js = (s: string) => JSON.stringify(s);

let tmp = "";
let pkgDir = "";
let consumer = "";

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "learnts-pkg-"))); // real path: Node resolves symlinks (macOS /tmp)
  consumer = join(tmp, "consumer");
  pkgDir = join(consumer, "node_modules", ...NAME.split("/"));
  mkdirSync(pkgDir, { recursive: true });
  execFileSync(process.execPath, [TSC, "-p", join(REPO_ROOT, "tsconfig.build.json"), "--outDir", join(pkgDir, "dist")], { stdio: "pipe" });
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { files?: string[] };
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify(pkg, null, 2));
  for (const f of pkg.files ?? []) if (f !== "dist" && existsSync(join(REPO_ROOT, f))) cpSync(join(REPO_ROOT, f), join(pkgDir, f), { recursive: true });
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));
}, 120_000);

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe("package manifest", () => {
  it("the inspected name is a valid npm name taken from package.json and is what gets installed", () => {
    expect(NAME).toMatch(/^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/);
    expect((JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { name: string }).name).toBe(NAME);
  });
  it("is ESM (type: module), side-effect free, with no runtime dependencies and existing export targets", () => {
    const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as Record<string, unknown>;
    expect(pkg.type).toBe("module");
    expect(pkg.sideEffects).toBe(false);
    expect(pkg.dependencies ?? {}).toEqual({});
    const exp = pkg.exports as Record<string, string | { types: string; import?: string; default?: string }>;
    for (const sub of [".", ...Object.keys(SUBPATHS).map((s) => `./${s}`)]) {
      const t = exp[sub] as { types: string; import?: string; default?: string };
      expect(t, `exports["${sub}"]`).toBeDefined();
      expect(existsSync(join(pkgDir, t.types)), t.types).toBe(true);
      // 0.1.3 (U6) adds a "default" condition next to (or instead of) "import"; every JS target given must exist
      const targets = [t.import, t.default].filter((x): x is string => typeof x === "string");
      expect(targets.length, `exports["${sub}"] has an import or default target`).toBeGreaterThan(0);
      for (const x of targets) expect(existsSync(join(pkgDir, x)), x).toBe(true);
    }
  });
  it("built JavaScript and declarations use no Node built-ins, require, process, Buffer or DOM globals", () => {
    const bad = /(from\s+["'](node:|fs|path|os|crypto|url|util|child_process)["'])|\brequire\(|\bprocess\.|\bBuffer\b|\b__dirname\b|\bwindow\.|\bdocument\.|reference types="node"/;
    const offenders = walk(join(pkgDir, "dist")).filter((f) => /\.(js|d\.ts)$/.test(f) && bad.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("Node ESM", () => {
  const listExports = (s: string) =>
    JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${js(s)}); console.log(JSON.stringify(Object.keys(m).sort()))`], { cwd: consumer, encoding: "utf8" })) as string[];
  it(`${NAME} (root) resolves to the installed build and exports everything`, () => {
    const url = execFileSync(process.execPath, ["--input-type=module", "-e", `console.log(import.meta.resolve(${js(NAME)}))`], { cwd: consumer, encoding: "utf8" }).trim();
    expect(url).toBe(pathToFileURL(join(pkgDir, "dist", "index.js")).href);
    const keys = listExports(NAME);
    for (const k of ROOT_NAMES) expect(keys).toContain(k);
    expect(keys.filter((k) => k.startsWith("Fitted"))).toEqual([]);
  });
  for (const [sub, names] of Object.entries(SUBPATHS)) {
    it(`${spec(sub)} exports ${names.join(", ")}`, () => {
      const keys = listExports(spec(sub));
      for (const k of names) expect(keys).toContain(k);
    });
  }
  it("CommonJS require (U6): loads and computes where Node can require ESM, otherwise fails with ERR_REQUIRE_ESM", () => {
    // User-side criterion U6 (agreed with the client 2026-12-13): CommonJS users must either get a working package or a clear error.
    // Node >= 20.19 / 22.12 can require() an ES module (process.features.require_module); older Node cannot.
    const out = execFileSync(process.execPath, ["-e", [
      `try {`,
      `  const L = require(${js(NAME)}); const M = require(${js(spec("metrics"))});`,
      `  const m = new L.LinearRegression().fit([[0], [1], [2]], [1, 3, 5]);`,
      `  console.log(JSON.stringify(["LOADED", m.predict([[3]])[0], typeof M.r2Score]));`,
      `} catch (e) { console.log(JSON.stringify([e.code ?? String(e)])); }`,
    ].join("\n")], { cwd: consumer, encoding: "utf8" }).trim();
    const r = JSON.parse(out) as [string, number?, string?];
    if ((process.features as { require_module?: boolean }).require_module === true) {
      expect(r[0], out).toBe("LOADED");
      expect(r[1]).toBeCloseTo(7, 12);
      expect(r[2]).toBe("function");
    } else {
      expect(r[0], out).toBe("ERR_REQUIRE_ESM");
    }
  });
  it("works end to end in Node through the package entry points", () => {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", [
      `import { LinearRegression } from ${js(spec("linear-model"))};`,
      `import { accuracyScore } from ${js(spec("metrics"))};`,
      `const m = new LinearRegression().fit([[0], [1], [2]], Float64Array.of(1, 3, 5));`,
      `console.log(JSON.stringify([m.predict([[3]])[0], accuracyScore([1, 0], [1, 1])]));`,
    ].join("\n")], { cwd: consumer, encoding: "utf8", stdio: "pipe" });
    const [p, a] = JSON.parse(out) as [number, number];
    expect(p).toBeCloseTo(7, 12);
    expect(a).toBe(0.5);
  });
});

describe("consumer type checking", () => {
  const source = [
    `import { LinearRegression, type FittedLinearRegression } from ${js(spec("linear-model"))};`,
    `import { StandardScaler } from ${js(spec("preprocessing"))};`,
    `import { accuracyScore } from ${js(spec("metrics"))};`,
    `import { trainTestSplit } from ${js(spec("model-selection"))};`,
    `import { ValidationError, LogisticRegression } from ${js(NAME)};`,
    `const X = [[1, 2], [3, 4], [5, 6]];`,
    `// @ts-expect-error predict before fit`,
    `new LinearRegression().predict(X);`,
    `// @ts-expect-error transform before fit`,
    `new StandardScaler().transform(X);`,
    `const m: FittedLinearRegression = new LinearRegression().fit([Float64Array.of(1, 2)], Float64Array.of(1));`,
    `const p: number[] = m.predict(X);`,
    `const c: ("a" | "b")[] = new LogisticRegression().fit(X, ["a", "b", "a"] as const).predict(X);`,
    `const s = trainTestSplit(X, [1, 2, 3], { randomState: 0 });`,
    `const acc: number = accuracyScore(s.yTest, s.yTest);`,
    `export { p, c, acc, ValidationError };`,
  ].join("\n");
  for (const [name, options] of [
    ["NodeNext", { module: "NodeNext", moduleResolution: "NodeNext" }],
    ["Bundler", { module: "ESNext", moduleResolution: "Bundler" }],
  ] as const) {
    it(`compiles under ${name} resolution with strict settings, DOM lib and no @types/node`, () => {
      const dir = join(consumer, `tc-${name}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.ts"), source);
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: { ...options, target: "ES2022", lib: ["ES2022", "DOM"], types: [], strict: true, noEmit: true,
          exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, skipLibCheck: false },
        files: ["index.ts"],
      }));
      try {
        execFileSync(process.execPath, [TSC, "-p", join(dir, "tsconfig.json")], { cwd: dir, encoding: "utf8", stdio: "pipe" });
      } catch (e) {
        throw new Error(`consumer type check failed:\n${(e as { stdout?: string }).stdout ?? String(e)}`);
      }
    }, 120_000);
  }
});

describe("browser", () => {
  const bundle = async (contents: string, format: "esm" | "iife") => {
    const r = await build({
      stdin: { contents, resolveDir: consumer, loader: "js" }, bundle: true, platform: "browser", format, write: false,
      treeShaking: true, minify: false, logLevel: "silent", ...(format === "iife" ? { globalName: "learnts" } : {}),
    });
    return r.outputFiles[0]!.text;
  };
  it("bundles for platform=browser (no Node built-in can be resolved there)", async () => {
    const out = await bundle(`export * from ${js(NAME)};`, "esm");
    expect(out.length).toBeGreaterThan(0);
  }, 60_000);
  it("tree-shakes: importing accuracyScore from the root pulls in no estimator code", async () => {
    const out = await bundle(`import { accuracyScore } from ${js(NAME)}; globalThis.f = accuracyScore;`, "esm");
    expect(out).toMatch(/accuracyScore/);
    for (const name of ["LinearRegression", "LogisticRegression", "Ridge", "StandardScaler", "MinMaxScaler", "trainTestSplit", "fitLogistic", "fitLeastSquares"]) {
      expect(out, name).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  }, 60_000);
  it("the full bundle loads in a bare JS realm (no Node or DOM globals)", async () => {
    const out = await bundle(`export * from ${js(NAME)};`, "iife");
    const ctx: Record<string, unknown> = {};
    runInNewContext(out, ctx);
    expect(typeof (ctx.learnts as Record<string, unknown>).LinearRegression).toBe("function");
  }, 60_000);
  it("computes in a bare JS realm (no Node or DOM globals)", async () => {
    const code = await bundle(`export * from ${js(NAME)};`, "iife");
    const out = runInNewContext(`${code}
      const m = new learnts.LinearRegression().fit([[0], [1], [2]], [1, 3, 5]);
      [m.predict([[3]])[0], learnts.accuracyScore([1, 0], [1, 1]), new learnts.StandardScaler().fit([[0], [2]]).transform([[2]])[0][0]];`, {}) as number[];
    expect(out[0]).toBeCloseTo(7, 12);
    expect(out[1]).toBe(0.5);
    expect(out[2]).toBe(1);
  }, 60_000);
});
