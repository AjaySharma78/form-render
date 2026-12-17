/**
 * schema-form-engine/core — everything needed to check a form and its answers
 * without React: compile a schema to Zod, validate the schema itself, build
 * defaults, evaluate conditions, diff two versions. Safe on a Node server,
 * in a worker, or in React Native's JS runtime.
 *
 * Keep this file free of React: it may only import from src/compile, the
 * React-free modules of src/engine, src/infer and types. The test in
 * test/entries.test.ts fails the build if a React import sneaks in.
 */
export { compileZod } from "../compile/zod";
export type { CompiledSchema } from "../compile/zod";
export { buildDefaults, emptyRowFor } from "../compile/defaults";
export { validateSchema } from "../compile/validate";
export { getSteps, allFields } from "../compile/schema-utils";
export { diffSchemas } from "../engine/diff";
export type { DiffFinding, DiffOptions, DiffReport, DiffSeverity } from "../engine/diff";
export {
  evaluateVisibility,
  evaluateCondition,
  extractDeps,
  isEmpty,
  rebasePath,
  rebaseVisibility,
} from "../engine/condition";
export { getPath, setPath } from "../engine/path";
export { coerceByType } from "../engine/coerce";
export { applyMask, stripMask } from "../engine/mask";
export { defineSchema } from "../infer";
export type { InferValues } from "../infer";

export type * from "../types";
