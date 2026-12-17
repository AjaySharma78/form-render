#!/usr/bin/env node
/**
 * Zod 4 declaration check.
 *
 * Installs the harness deps (Zod 4, React 19 types, @hookform/resolvers 7),
 * links the BUILT package (../../dist + package.json) as
 * node_modules/schema-form-engine so its declarations resolve `zod` and
 * `react` from this folder, then typechecks src/ with skipLibCheck off.
 *
 *   npm run check:zod4-types     (from the package root; builds dist first)
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");

if (!existsSync(join(ROOT, "dist", "index.d.ts"))) {
  console.error("✖ dist/ not built — run `npm run build` first.");
  process.exit(1);
}

if (!existsSync(join(HERE, "node_modules", "zod"))) {
  console.log("Installing harness dependencies (first run)…");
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

const zod = (await import(join(HERE, "node_modules", "zod", "package.json"), { with: { type: "json" } })).default;
console.log(`Typechecking the built declarations with zod@${zod.version}, skipLibCheck off`);
const TSC = join(HERE, "node_modules", "typescript", "bin", "tsc");
const status = spawnSync(process.execPath, [TSC, "--noEmit", "-p", join(HERE, "tsconfig.json")], {
  stdio: "inherit",
}).status;
if (status === 0) console.log("✔ Built declarations typecheck with Zod 4.");
process.exit(status ?? 1);
