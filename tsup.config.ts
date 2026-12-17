import { defineConfig } from "tsup";

// NOTE: no `treeshake` — tsup's rollup treeshake pass strips banners
// (and esbuild already tree-shakes; the package is small + sideEffects-flagged).
export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "adapters/html": "src/adapters/html.tsx",
      // expose the shared types as a named chunk so generated .d.ts files import
      // from "./types" instead of an auto-named hashed chunk (types-XXXX).
      types: "src/types.ts",
    },
    format: ["esm", "cjs"],
    // everything here is client-side (hooks/components); the directive makes
    // imports work from Next.js App Router server components.
    banner: { js: '"use client";' },
    dts: true,
    sourcemap: true,
    // NOTE: no `clean` here — the two configs build in parallel, and a clean in
    // one races the other's output (it intermittently deleted dist/ai/*.d.ts).
    // The npm build script rimrafs dist/ up front instead.
    external: ["react", "react-dom", "react-hook-form", "zod", "@hookform/resolvers"],
  },
  {
    // server-safe subpaths (no React, no "use client"):
    // - core: compile/validate/defaults/conditions/diff — check a form and its
    //   answers on a server without React (test/entries.test.ts guards it)
    // - builder: the visual builder's pure schema/condition operations
    // - ai: generateFormSchema for server actions / Node scripts
    // - mcp: the Model Context Protocol server (SDK is an optional peer,
    //   lazy-imported at runtime — keep it external here)
    entry: {
      "core/index": "src/core/index.ts",
      "builder/index": "src/builder/index.ts",
      "ai/index": "src/ai/index.ts",
      "mcp/index": "src/mcp/index.ts",
    },
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    // `shims` maps import.meta.url in the CJS build (mcp reads ../../schema.json)
    shims: true,
    external: [
      "react",
      "react-dom",
      "react-hook-form",
      "zod",
      "@hookform/resolvers",
      /^@modelcontextprotocol\/sdk/,
    ],
  },
]);
