import type { Condition, Field, FormSchema, Visibility } from "../types";
import { extractDeps } from "../engine/condition";
import { allDeclaredFields, allFields, isActionField } from "./schema-utils";

const MAX_ARRAY_DEPTH = 3;

/**
 * Sanity check on the schema itself: duplicate/dotted names, missing array
 * `item` specs, over-deep nesting, conditions / rules that reference unknown
 * fields (row conditions may use sibling names or `$.` root refs), malformed
 * validation rules, invalid `pattern`s, contradictory bounds and choice fields
 * without usable options. Throws with all problems collected. It does not run
 * validation on values.
 */
export function validateSchema(schema: FormSchema): void {
  const { errors, ruleErrors } = collectSchemaProblems(schema);
  const all = [...errors, ...ruleErrors];
  if (all.length) throw schemaError(schema, all);
}

/** @internal */
export function schemaError(schema: FormSchema, problems: readonly string[]): Error {
  return new Error(`[form-render] Invalid schema "${schema.id}":\n - ${problems.join("\n - ")}`);
}

/**
 * @internal Problems split by origin. `errors` are the checks 2.1.0 already
 * made; `ruleErrors` were added in 2.2 (validation-rule shape, patterns,
 * bounds, options). <FormRender> throws only on `errors` in development and
 * warns on `ruleErrors`, so a form that rendered on 2.1.0 keeps rendering.
 */
export function collectSchemaProblems(schema: FormSchema): {
  errors: string[];
  ruleErrors: string[];
} {
  const errors: string[] = [];
  const ruleErrors: string[] = [];
  const names = allDeclaredFields(schema).map((f) => f.name);
  const rootKnown = new Set(allFields(schema).map((f) => f.name));

  const checkNames = (ns: readonly string[], scope: string) => {
    const seen = new Set<string>();
    for (const n of ns) {
      if (n.includes("."))
        errors.push(
          `Field name "${n}"${scope} must not contain "." — names are path segments; nesting comes from container fields.`,
        );
      if (seen.has(n)) errors.push(`Duplicate field name: "${n}"${scope}.`);
      seen.add(n);
    }
  };

  checkNames(names, "");

  /** `known` = names addressable by bare refs in this scope (root or one row). */
  const checkRef = (field: string, known: ReadonlySet<string>, ctx: string) => {
    if (field.startsWith("$.")) {
      if (!rootKnown.has(field.slice(2)))
        errors.push(`${ctx} references unknown root field "${field}".`);
      return;
    }
    if (!known.has(field)) errors.push(`${ctx} references unknown field "${field}".`);
  };
  const checkVisibility = (
    rule: Visibility | Condition | undefined,
    known: ReadonlySet<string>,
    ctx: string,
  ) => {
    for (const dep of extractDeps(rule)) checkRef(dep, known, ctx);
    checkRegexes(rule, ctx);
  };
  const checkRegexes = (rule: Visibility | Condition | undefined, ctx: string) => {
    if (!rule) return;
    if ("all" in rule) return rule.all.forEach((r) => checkRegexes(r, ctx));
    if ("any" in rule) return rule.any.forEach((r) => checkRegexes(r, ctx));
    if ("matches" in rule) {
      try {
        new RegExp(rule.matches);
      } catch {
        errors.push(`${ctx} has an invalid \`matches\` regex: ${JSON.stringify(rule.matches)}.`);
      }
    }
  };

  // dependency graph for computed/effects cycle detection. Node ids are
  // scope-qualified ("contacts.cname" for a row field); indices are irrelevant
  // to cyclicity so array scopes collapse to the array's field name.
  const edges = new Map<string, Set<string>>();
  const addEdge = (from: string, to: string) => {
    if (!edges.has(from)) edges.set(from, new Set());
    edges.get(from)!.add(to);
  };
  const scopedId = (ref: string, scopePrefix: string) =>
    ref.startsWith("$.") ? ref.slice(2) : scopePrefix + ref;

  const checkFieldRules = (f: Field, known: ReadonlySet<string>, scopePrefix = "") => {
    if (!isActionField(f)) ruleErrors.push(...checkValidation(f, `Field "${scopePrefix}${f.name}"`));
    checkVisibility(f.visibleWhen, known, `Field "${f.name}".visibleWhen`);
    checkVisibility(f.requiredWhen, known, `Field "${f.name}".requiredWhen`);
    checkVisibility(f.disabledWhen, known, `Field "${f.name}".disabledWhen`);

    const id = scopePrefix + f.name;
    if (f.computed) {
      for (const input of f.computed.inputs) {
        checkRef(input, known, `Field "${f.name}".computed`);
        addEdge(scopedId(input, scopePrefix), id);
      }
    }
    for (const [i, e] of (f.effects ?? []).entries()) {
      checkVisibility(e.when, known, `Field "${f.name}".effects[${i}].when`);
      for (const target of Object.keys(e.set)) {
        checkRef(target, known, `Field "${f.name}".effects[${i}].set`);
        addEdge(id, scopedId(target, scopePrefix));
      }
    }
  };

  const checkArray = (f: Field, depth: number, ctx: string) => {
    if (!f.item || f.item.fields.length === 0) {
      errors.push(`${ctx} is an array field but has no item.fields.`);
      return;
    }
    if (depth > MAX_ARRAY_DEPTH) {
      errors.push(`${ctx} nests arrays deeper than ${MAX_ARRAY_DEPTH} levels.`);
      return;
    }
    const rowFields = f.item.fields;
    for (const rf of rowFields) {
      if (isActionField(rf))
        errors.push(`${ctx} row field "${rf.name}" is an action control — not allowed inside rows.`);
    }
    checkNames(rowFields.map((rf) => rf.name), ` (in "${f.name}" rows)`);
    const rowKnown = new Set(rowFields.filter((rf) => !isActionField(rf)).map((rf) => rf.name));
    for (const rf of rowFields) {
      checkFieldRules(rf, rowKnown, `${ctxPathOf(ctx)}.`);
      if (rf.type === "array") checkArray(rf, depth + 1, `Field "${ctxPathOf(ctx)}.${rf.name}"`);
    }
  };
  /** `Field "contacts.phones"` → "contacts.phones" (scope prefix for graph node ids) */
  const ctxPathOf = (ctx: string) => ctx.replace(/^Field "/, "").replace(/"$/, "");

  for (const f of allDeclaredFields(schema)) {
    checkFieldRules(f, rootKnown);
    if (f.type === "array") checkArray(f, 1, `Field "${f.name}"`);
  }

  for (const r of schema.rules ?? []) {
    if ("fields" in r) r.fields.forEach((fn) => checkRef(fn, rootKnown, `Rule "${r.type}"`));
    if ("field" in r) checkRef(r.field, rootKnown, `Rule "${r.type}"`);
    if ("when" in r) checkVisibility(r.when, rootKnown, `Rule "${r.type}".when`);
  }

  // computed/effects must form a DAG — a cycle would recompute forever at runtime
  const cycle = findCycle(edges);
  if (cycle) errors.push(`Computed/effects cycle: ${cycle.join(" → ")}.`);

  return { errors, ruleErrors };
}

// ───────────────────────── validation-rule checks ─────────────────────────

/** `{ value: <finite number>, message }` rules */
const NUMBER_RULES = ["minLength", "maxLength", "minItems", "maxItems", "maxSize", "maxFiles"] as const;
/** `{ message }` rules */
const MESSAGE_RULES = ["required", "email", "url"] as const;
const NUMERIC_TYPES = new Set(["number", "range"]);
const CHOICE_TYPES = new Set(["select", "radio", "multiselect"]);

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isFiniteNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const show = (x: unknown) => (typeof x === "number" ? String(x) : JSON.stringify(x));

/** Shape, value and consistency checks for one field's `validation` + `options`. */
function checkValidation(f: Field, ctx: string): string[] {
  const out: string[] = [];
  const v = f.validation as Record<string, unknown> | undefined;

  if (v !== undefined && isObj(v)) {
    // every { value, message } rule: shape first, then the value
    const rule = (key: string): Record<string, unknown> | undefined => {
      const r = v[key];
      if (r === undefined) return undefined;
      if (!isObj(r) || !("value" in r) || typeof r.message !== "string") {
        out.push(`${ctx}.validation.${key} must be { "value": …, "message": "…" } (got ${show(r)}).`);
        return undefined;
      }
      return r;
    };

    for (const key of MESSAGE_RULES) {
      const r = v[key];
      if (r !== undefined && (!isObj(r) || typeof r.message !== "string"))
        out.push(`${ctx}.validation.${key} must be { "message": "…" } (got ${show(r)}).`);
    }

    const nums: Partial<Record<string, number>> = {};
    for (const key of NUMBER_RULES) {
      const r = rule(key);
      if (!r) continue;
      if (isFiniteNum(r.value)) nums[key] = r.value;
      else out.push(`${ctx}.validation.${key}.value must be a finite number (got ${show(r.value)}).`);
    }

    // min / max: numbers for numeric fields (numeric strings were coerced by
    // 2.1.0, so they stay accepted); numbers or text (e.g. ISO dates) elsewhere
    const bound = (key: "min" | "max"): number | string | undefined => {
      const r = rule(key);
      if (!r) return undefined;
      if (NUMERIC_TYPES.has(f.type)) {
        const n = typeof r.value === "string" && r.value.trim() !== "" ? Number(r.value) : r.value;
        if (isFiniteNum(n)) return n;
        out.push(`${ctx}.validation.${key}.value must be a finite number (got ${show(r.value)}).`);
        return undefined;
      }
      if (isFiniteNum(r.value) || typeof r.value === "string") return r.value;
      out.push(`${ctx}.validation.${key}.value must be a finite number or a text value such as a date (got ${show(r.value)}).`);
      return undefined;
    };
    const min = bound("min");
    const max = bound("max");
    if (min !== undefined && max !== undefined && typeof min === typeof max && min > max)
      out.push(`${ctx}.validation.min (${show(min)}) is above validation.max (${show(max)}).`);

    for (const [lo, hi] of [["minLength", "maxLength"], ["minItems", "maxItems"]] as const) {
      const a = nums[lo];
      const b = nums[hi];
      if (a !== undefined && b !== undefined && a > b)
        out.push(`${ctx}.validation.${lo} (${a}) is above validation.${hi} (${b}).`);
    }

    const pattern = rule("pattern");
    if (pattern) {
      if (typeof pattern.value !== "string") {
        out.push(`${ctx}.validation.pattern.value must be a regular expression source string (got ${show(pattern.value)}).`);
      } else {
        try {
          new RegExp(pattern.value);
        } catch {
          out.push(`${ctx}.validation.pattern is not a valid regular expression: ${JSON.stringify(pattern.value)}.`);
        }
      }
    }

    const fileTypes = rule("fileTypes");
    if (fileTypes && !(Array.isArray(fileTypes.value) && fileTypes.value.every((x) => typeof x === "string")))
      out.push(`${ctx}.validation.fileTypes.value must be a list of extensions or MIME types (got ${show(fileTypes.value)}).`);
  } else if (v !== undefined) {
    out.push(`${ctx}.validation must be an object (got ${show(v)}).`);
  }

  if (CHOICE_TYPES.has(f.type)) {
    if (!f.optionsSource && !(f.options && f.options.length > 0))
      out.push(`${ctx} is a ${f.type} field but has no "options" and no "optionsSource".`);
    const seen = new Set<string>();
    for (const o of f.options ?? []) {
      // "1" and 1 render as the same control value, so they count as duplicates
      const key = String(o.value);
      if (seen.has(key)) out.push(`${ctx} has a duplicate option value ${JSON.stringify(key)}.`);
      seen.add(key);
    }
  }
  return out;
}

/** DFS three-color cycle search; returns the cycle path (closed) or null. */
function findCycle(edges: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  const visit = (node: string): string[] | null => {
    const s = state.get(node);
    if (s === "done") return null;
    if (s === "visiting") {
      const start = stack.indexOf(node);
      return [...stack.slice(start), node];
    }
    state.set(node, "visiting");
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    stack.pop();
    state.set(node, "done");
    return null;
  };

  for (const node of edges.keys()) {
    const found = visit(node);
    if (found) return found;
  }
  return null;
}
