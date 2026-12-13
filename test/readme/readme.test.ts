// README examples (acceptance criterion D1): every ```ts / ```js block and the <script type="module">
// in the ```html block must (1) type-check as TypeScript under `strict` (ts blocks) and (2) run as
// JavaScript exactly as written, with its types stripped. Package specifiers (and the CDN / self-hosted
// URLs in the browser example) are mapped to src/, so this runs without a build.
// The real module resolution (ESM import, CommonJS require, bundling) is a dist concern and is not
// covered here.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as root from "../../src/index.js";
import * as linearModel from "../../src/linear-model/index.js";
import * as metrics from "../../src/metrics/index.js";
import * as modelSelection from "../../src/model-selection/index.js";
import * as preprocessing from "../../src/preprocessing/index.js";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const readme = readFileSync(resolve(repo, "README.md"), "utf8");

interface Block { readonly lang: string; readonly line: number; readonly code: string }

function blocks(md: string): Block[] {
  const out: Block[] = [];
  const re = /^```(\w*)\n([\s\S]*?)^```$/gm;
  for (let m = re.exec(md); m !== null; m = re.exec(md)) {
    out.push({ lang: m[1] ?? "", line: md.slice(0, m.index).split("\n").length, code: m[2] ?? "" });
  }
  return out;
}

const all = blocks(readme);
const tsBlocks = all.filter((b) => b.lang === "ts");
const jsBlocks = all.filter((b) => b.lang === "js");
const htmlScripts = all
  .filter((b) => b.lang === "html")
  .map((b) => ({ ...b, code: /<script type="module">([\s\S]*?)<\/script>/.exec(b.code)?.[1] ?? "" }));

const subpaths: Record<string, unknown> = {
  "linear-model": linearModel,
  metrics,
  "model-selection": modelSelection,
  preprocessing,
};

function resolveSpecifier(spec: string): unknown {
  if (spec === "@r-hashi01/learnts") return root;
  const pkg = /^@r-hashi01\/learnts\/([\w-]+)$/.exec(spec);
  if (pkg !== null && pkg[1] !== undefined && pkg[1] in subpaths) return subpaths[pkg[1]];
  // Browser example: https://cdn.../learnts@x.y.z/dist/<entry>/index.js or /vendor/learnts/<entry>/index.js
  const url = /learnts(?:@[^/]+\/dist)?\/([\w-]+)\/index\.js$/.exec(spec);
  if (url !== null && url[1] !== undefined && url[1] in subpaths) return subpaths[url[1]];
  throw new Error(`README example imports an unknown module: ${spec}`);
}

/** Strip types (as a JavaScript user would write it) and run; returns what the example logged. */
function run(code: string, extra = ""): unknown[][] {
  const js = ts.transpileModule(code + "\n" + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const logs: unknown[][] = [];
  const log = (...a: unknown[]): void => void logs.push(a);
  const fakeConsole = { log, warn: log, error: log };
  const module = { exports: {} };
  const fn = new Function("require", "module", "exports", "console", "__expect", js) as (...a: unknown[]) => void;
  fn(resolveSpecifier, module, module.exports, fakeConsole, (ok: boolean, what: string) => expect(ok, what).toBe(true));
  return logs;
}

function typecheck(blocksToCheck: readonly Block[], extraOptions: ts.CompilerOptions): string[] {
  const files = new Map(blocksToCheck.map((b) => [resolve(repo, `test/readme/__readme_line_${b.line}.ts`), b.code]));
  const options: ts.CompilerOptions = {
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: [],
    noEmit: true,
    skipLibCheck: true,
    paths: {
      "@r-hashi01/learnts": [resolve(repo, "src/index.ts")],
      "@r-hashi01/learnts/*": [resolve(repo, "src/*/index.ts")],
    },
    ...extraOptions,
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, lang, ...rest) => {
    const text = files.get(name);
    return text !== undefined ? ts.createSourceFile(name, text, lang) : getSourceFile(name, lang, ...rest);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => files.has(name) || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  const program = ts.createProgram([...files.keys()], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => `${d.file?.fileName ?? ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
}

describe("README examples", () => {
  it("has the examples this test expects", () => {
    expect(tsBlocks.length).toBeGreaterThanOrEqual(4);
    expect(jsBlocks.length).toBeGreaterThanOrEqual(1);
    expect(htmlScripts.length).toBe(1);
    expect(htmlScripts[0]?.code).toContain("import");
  });

  it.each([
    ["strict", {}],
    ["strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes", { noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true }],
  ] as const)("ts blocks type-check (%s)", (_name, extra) => {
    expect(typecheck(tsBlocks, extra)).toEqual([]);
  }, 60_000);

  for (const b of [...tsBlocks, ...jsBlocks, ...htmlScripts]) {
    it(`${b.lang} block at README line ${b.line} runs as JavaScript`, () => {
      const extra = b.code.includes("function predictProba(")
        // The save/load workaround must reproduce predictProba.
        ? `{ const ref = clf.predictProba(scaler.transform([[4, 25]]))[0];
             __expect(ref.every((v, i) => Math.abs(v - proba[i]) < 1e-12), "manual predictProba matches"); }`
        : "";
      const logs = run(b.code, extra);
      if (b.code.includes("console.")) expect(logs.length).toBeGreaterThan(0);
      for (const entry of logs) {
        for (const v of entry.flat(2)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
      }
    });
  }

  it("the error example takes the ValidationError branch", () => {
    const b = tsBlocks.find((x) => x.code.includes("instanceof ValidationError"));
    expect(b).toBeDefined();
    expect(String(run(b!.code)[0]?.[0])).toBe("bad input:");
  });

  it("the quick start classifies the held-out samples", () => {
    const b = tsBlocks.find((x) => x.code.includes("accuracyScore(yTest, pred)"));
    expect(b).toBeDefined();
    const logs = run(b!.code);
    expect(logs.at(-1)?.[0]).toBe(1);
  });
});
