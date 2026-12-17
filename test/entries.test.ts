// @vitest-environment node
/**
 * The React-free entries (`schema-form-engine/core`, `/builder`) must not pull
 * React in at run time: the built files, and every chunk they import, may not
 * import react, react-dom, react-hook-form or @hookform/resolvers, and they
 * carry no "use client" directive. Reads dist/ — run `npm run build` first.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");
const DIST = join(ROOT, "dist");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const FORBIDDEN = ["react", "react-dom", "react-hook-form", "@hookform/resolvers"];

/** Every module specifier in a built JS file (static/dynamic import, export from, require). */
function specifiers(code: string): string[] {
  const out: string[] = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) for (const m of code.matchAll(re)) out.push(m[1]);
  return out;
}

/** Walk a built file and the local chunks it imports; return all files + bare imports. */
function walk(entry: string): { files: string[]; bare: Set<string> } {
  const files: string[] = [];
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.includes(file)) continue;
    files.push(file);
    for (const spec of specifiers(readFileSync(file, "utf8"))) {
      if (spec.startsWith(".")) queue.push(resolve(dirname(file), spec));
      else bare.add(spec);
    }
  }
  return { files, bare };
}

const isForbidden = (spec: string) => FORBIDDEN.some((f) => spec === f || spec.startsWith(`${f}/`));

const ENTRIES = [
  {
    path: "./core",
    exports: [
      "compileZod", "validateSchema", "buildDefaults", "emptyRowFor", "getSteps", "allFields",
      "diffSchemas", "evaluateVisibility", "evaluateCondition", "extractDeps", "isEmpty",
      "rebasePath", "rebaseVisibility", "getPath", "setPath", "coerceByType", "applyMask",
      "stripMask", "defineSchema",
    ],
  },
  {
    path: "./builder",
    exports: [
      // model
      "getFields", "getField", "allFieldsWithLoc", "locSignature", "checkFieldName", "suggestName",
      "addField", "updateField", "moveField", "duplicateField", "renameField", "removeField",
      "addStep", "removeStep", "moveStep", "wrapInSteps", "unwrapSteps", "captureStepSnapshot",
      "restoreStepSnapshot", "findReferences", "checkOptionValue", "parseSchemaText", "serialize",
      "createHistory", "locKey", "sameLoc", "BuilderError",
      // conditions
      "classify", "operatorKeyOf", "isFieldRefOperand", "getNode", "setNode", "addCondition",
      "removeCondition", "updateCondition", "changeOperator", "buildCondition", "wrapInGroup",
      "unwrapGroup", "toggleOperand",
    ],
  },
];

for (const entry of ENTRIES) {
  const spec = pkg.exports[entry.path] as { types: string; import: string; require: string } | undefined;
  const built = spec && existsSync(join(ROOT, spec.import));

  describe(`schema-form-engine${entry.path.slice(1)}`, () => {
    it("is in package.json exports with ESM, CJS and types", () => {
      expect(spec).toBeDefined();
      expect(Object.keys(spec!)).toEqual(["types", "import", "require"]);
    });

    describe.skipIf(!built)("built files (needs dist/ — run npm run build first)", () => {
      it("ESM, CJS and types files exist", () => {
        for (const f of [spec!.types, spec!.import, spec!.require, spec!.types.replace(/\.d\.ts$/, ".d.cts")])
          expect(existsSync(join(ROOT, f)), f).toBe(true);
      });

      for (const format of ["import", "require"] as const) {
        it(`${format === "import" ? "ESM" : "CJS"}: no React import in the entry or any chunk it imports`, () => {
          const { files, bare } = walk(join(ROOT, spec![format]));
          expect(files.length).toBeGreaterThan(0);
          expect([...bare].filter(isForbidden)).toEqual([]);
          for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/^["']use client["']/m);
        });
      }

      it("ESM exports the listed functions", async () => {
        const mod = await import(pathToFileURL(join(ROOT, spec!.import)).href);
        for (const name of entry.exports) expect(typeof mod[name], name).toBe("function");
      });

      it("CJS exports the listed functions", () => {
        const mod = createRequire(import.meta.url)(join(ROOT, spec!.require));
        for (const name of entry.exports) expect(typeof mod[name], name).toBe("function");
      });
    });
  });
}

describe("the main entry still exports everything it did", () => {
  it.skipIf(!existsSync(join(DIST, "index.js")))("2.1.0 names are all present", async () => {
    const mod = await import(pathToFileURL(join(DIST, "index.js")).href);
    for (const name of [
      "FormRender", "defineSchema", "useFormRenderContext", "defaultSlots", "compileZod",
      "buildDefaults", "emptyRowFor", "validateSchema", "getSteps", "allFields", "diffSchemas",
      "evaluateVisibility", "evaluateCondition", "extractDeps", "isEmpty", "rebasePath",
      "rebaseVisibility", "getPath", "setPath", "fileKey", "applyMask", "stripMask",
      "coerceByType", "defaultTranslate",
    ])
      expect(mod[name], name).toBeDefined();
  });
});
