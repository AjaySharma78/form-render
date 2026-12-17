#!/usr/bin/env node
/**
 * schema-form-engine/core (and /builder) on a Node server with no React.
 *
 * Copies this harness to a fresh folder OUTSIDE the repository (so Node and
 * TypeScript cannot walk up to the repo's own node_modules and find React),
 * installs ONLY zod + typescript there, links the BUILT package (dist/ +
 * package.json) as node_modules/schema-form-engine, then runs the ESM and CJS
 * builds of `core` and typechecks src/server.ts against its declarations.
 *
 *   npm run check:core-node     (from the package root; builds dist first)
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SRC, "..", "..");
const HERE = mkdtempSync(join(tmpdir(), "sfe-core-node-"));
for (const f of ["package.json", "tsconfig.json", "src"]) cpSync(join(SRC, f), join(HERE, f), { recursive: true });

if (!existsSync(join(ROOT, "dist", "core", "index.js"))) {
  console.error("✖ dist/ not built — run `npm run build` first.");
  process.exit(1);
}
{
  console.log(`Installing zod + typescript only, in ${HERE}`);
  const install = spawnSync("npm", ["install", "--no-audit", "--no-fund"], {
    cwd: HERE,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (install.status !== 0) process.exit(install.status ?? 1);
}

const PKG = join(HERE, "node_modules", "schema-form-engine");
rmSync(PKG, { recursive: true, force: true });
mkdirSync(PKG, { recursive: true });
cpSync(join(ROOT, "package.json"), join(PKG, "package.json"));
cpSync(join(ROOT, "dist"), join(PKG, "dist"), { recursive: true });
cpSync(join(ROOT, "schema.json"), join(PKG, "schema.json"));

let failed = 0;
for (const format of ["esm", "cjs"]) {
  const r = spawnSync(process.execPath, [join(HERE, "src", "run.mjs"), format], { cwd: HERE, stdio: "inherit" });
  if (r.status !== 0) failed++;
}
const TSC = join(HERE, "node_modules", "typescript", "bin", "tsc");
const tsc = spawnSync(process.execPath, [TSC, "--noEmit", "-p", join(HERE, "tsconfig.json")], { stdio: "inherit" });
if (tsc.status === 0) console.log("✔ a consumer typechecks against the core declarations (skipLibCheck on)");
else failed++;
rmSync(HERE, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
