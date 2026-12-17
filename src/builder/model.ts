/**
 * Builder state layer — PURE functions over the parsed schema.
 *
 * Single source of truth stays the JSON text: the Build tab parses it, applies
 * one immutable op, and serializes back. Ops rebuild ONLY the object spine
 * along the edited path (structural sharing), so untouched nodes keep their
 * exact key order — `serialize` then re-emits them byte-for-byte identical.
 * Unknown/advanced keys (computed, effects, mask, upload, $schema, anything
 * future) ride along untouched.
 */
import type { Field, FieldOption, FormSchema, LayoutRow, Section, Step, Visibility } from "../types";

// ─────────────────────────── addressing ────────────────────────────────

/**
 * Where a fields list lives:
 * - step:   index into schema.steps (absent = schema.fields)
 * - arrays: chain of array-field indices descended INTO from that list
 *   (each entry is the index of an `type:"array"` field whose item.fields we enter)
 */
export interface Loc {
  step?: number;
  arrays: readonly number[];
}
export interface FieldAt {
  loc: Loc;
  index: number;
}

export const ROOT: Loc = { arrays: [] };
export const locKey = (loc: Loc) => `${loc.step ?? "r"}:${loc.arrays.join(".")}`;
export const sameLoc = (a: Loc, b: Loc) => locKey(a) === locKey(b);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export class BuilderError extends Error {}

/** the fields list at `loc` (undefined when the path doesn't resolve) */
export function getFields(schema: FormSchema, loc: Loc): readonly Field[] | undefined {
  let list: readonly Field[] | undefined =
    loc.step === undefined ? schema.fields : schema.steps?.[loc.step]?.fields;
  for (const i of loc.arrays) {
    const f = list?.[i];
    if (!f || f.type !== "array") return undefined;
    list = f.item?.fields;
  }
  return list;
}

export const getField = (schema: FormSchema, at: FieldAt): Field | undefined =>
  getFields(schema, at.loc)?.[at.index];

/** immutably replace the fields list at `loc`, rebuilding only the spine */
function withFields(schema: FormSchema, loc: Loc, next: readonly Field[]): FormSchema {
  const setInList = (list: readonly Field[], chain: readonly number[]): readonly Field[] => {
    if (!chain.length) return next;
    const [head, ...rest] = chain as [number, ...number[]];
    const target = list[head];
    if (!target?.item) throw new BuilderError("Array path does not resolve.");
    const updated: Field = { ...target, item: { ...target.item, fields: setInList(target.item.fields, rest) } };
    return list.map((f, i) => (i === head ? updated : f));
  };
  if (loc.step === undefined) {
    return { ...schema, fields: setInList(schema.fields ?? [], loc.arrays) };
  }
  const steps = schema.steps ?? [];
  return {
    ...schema,
    steps: steps.map((s, i) =>
      i === loc.step ? { ...s, fields: setInList(s.fields ?? [], loc.arrays) } : s,
    ),
  };
}

// ─────────────────────────── name rules ────────────────────────────────

const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;
const ACTION_TYPES = new Set(["button", "submit", "reset", "image"]);

/** all field entries in the schema with their addresses (root + steps + every array's rows) */
export function allFieldsWithLoc(schema: FormSchema): { at: FieldAt; field: Field }[] {
  const out: { at: FieldAt; field: Field }[] = [];
  const walk = (list: readonly Field[] | undefined, loc: Loc) => {
    (list ?? []).forEach((f, index) => {
      out.push({ at: { loc, index }, field: f });
      if (f.type === "array" && f.item?.fields) {
        walk(f.item.fields, { ...loc, arrays: [...loc.arrays, index] });
      }
    });
  };
  walk(schema.fields, ROOT);
  (schema.steps ?? []).forEach((s, step) => walk(s.fields, { step, arrays: [] }));
  return out;
}

/**
 * A stable identity for a container location, independent of sibling array
 * indices shifting elsewhere: the step id (or "$root") plus the chain of
 * ancestor ARRAY FIELD NAMES (not indices) leading to it. Used to re-locate a
 * field across a JSON-tab edit, where object references don't survive.
 */
export function locSignature(schema: FormSchema, loc: Loc): string {
  const stepId = loc.step === undefined ? "$root" : (schema.steps?.[loc.step]?.id ?? `$step${loc.step}`);
  const names: string[] = [];
  let list = loc.step === undefined ? schema.fields : schema.steps?.[loc.step]?.fields;
  for (const i of loc.arrays) {
    const f = list?.[i];
    names.push(f?.name ?? `#${i}`);
    list = f?.item?.fields;
  }
  return `${stepId}/${names.join("/")}`;
}

/**
 * The same field-name rules `validateSchema` enforces, evaluated live for the
 * panel. Root + step field names (plus `schema.actions`) share ONE global
 * namespace; each array's row fields only need to be unique WITHIN THAT ARRAY
 * (independent of every other array and of root/step names) — mirrors
 * validate.ts's `allDeclaredFields` (global) vs. per-array `checkArray` split.
 * Returns an error message or null. `ignore` = the field being renamed.
 */
export function checkFieldName(schema: FormSchema, loc: Loc, name: string, ignore?: FieldAt): string | null {
  if (!name.trim()) return "Name is required.";
  if (name.includes(".")) return "Names may not contain dots (they're path segments).";
  if (!NAME_RE.test(name)) return "Use letters, digits, _ or - (must start with a letter).";

  const isIgnored = (at: FieldAt) => !!ignore && sameLoc(at.loc, ignore.loc) && at.index === ignore.index;
  if (loc.arrays.length > 0) {
    const dup = allFieldsWithLoc(schema).some(
      ({ at, field }) => sameLoc(at.loc, loc) && field.name === name && !isIgnored(at),
    );
    return dup ? `"${name}" is already used by another field in this group.` : null;
  }
  const rootDup = allFieldsWithLoc(schema).some(
    ({ at, field }) => at.loc.arrays.length === 0 && field.name === name && !isIgnored(at),
  );
  const actionDup = (schema.actions ?? []).some((f) => f.name === name);
  return rootDup || actionDup ? `"${name}" is already used by another field.` : null;
}

/** a unique name derived from a label or type ("email", "email2", …), scoped to `loc` */
export function suggestName(schema: FormSchema, loc: Loc, base: string): string {
  const slug = base.replace(/[^A-Za-z0-9]+/g, "").replace(/^\d+/, "") || "field";
  const name = slug.charAt(0).toLowerCase() + slug.slice(1);
  if (!checkFieldName(schema, loc, name)) return name;
  for (let i = 2; ; i++) if (!checkFieldName(schema, loc, `${name}${i}`)) return `${name}${i}`;
}

// ───────────────────────────── field ops ───────────────────────────────

function assertPlacement(schema: FormSchema, loc: Loc, field: Field) {
  if (loc.step !== undefined && schema.steps?.[loc.step]?.review) {
    throw new BuilderError("Review steps render an auto-generated summary — fields can't be added there.");
  }
  if (loc.arrays.length > 0 && ACTION_TYPES.has(field.type)) {
    throw new BuilderError("Action fields (button/submit/…) can't live inside array rows.");
  }
  if (field.type === "array" && loc.arrays.length + 1 > 3) {
    throw new BuilderError("Arrays can nest at most 3 levels deep.");
  }
}

export function addField(schema: FormSchema, loc: Loc, field: Field, index?: number): FormSchema {
  assertPlacement(schema, loc, field);
  const err = checkFieldName(schema, loc, field.name);
  if (err) throw new BuilderError(err);
  const list = getFields(schema, loc);
  if (!list) throw new BuilderError("Target container no longer exists.");
  const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length));
  return withFields(schema, loc, [...list.slice(0, at), field, ...list.slice(at)]);
}

export function updateField(
  schema: FormSchema,
  at: FieldAt,
  patch: Partial<Record<keyof Field, unknown>>,
): FormSchema {
  const list = getFields(schema, at.loc);
  const current = list?.[at.index];
  if (!list || !current) throw new BuilderError("Field no longer exists.");
  // assignment preserves existing key order; `undefined` deletes the key
  const next: Mutable<Field> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (next as Record<string, unknown>)[k];
    else (next as Record<string, unknown>)[k] = v;
  }
  return withFields(schema, at.loc, list.map((f, i) => (i === at.index ? (next as Field) : f)));
}

export function moveField(schema: FormSchema, from: FieldAt, toLoc: Loc, toIndex: number): FormSchema {
  const fromList = getFields(schema, from.loc);
  const field = fromList?.[from.index];
  if (!fromList || !field) throw new BuilderError("Field no longer exists.");
  if (!sameLoc(from.loc, toLoc)) assertPlacement(schema, toLoc, field);
  if (field.type === "array" && toLoc.arrays.length > 0) {
    // moving a whole array INTO another array — respect total depth
    const depth = (f: Field): number =>
      f.type === "array" ? 1 + Math.max(0, ...(f.item?.fields ?? []).map(depth)) : 0;
    if (toLoc.arrays.length + depth(field) > 3) throw new BuilderError("Arrays can nest at most 3 levels deep.");
  }
  // forbid moving a container into itself
  if (
    sameLoc(from.loc, toLoc) === false &&
    locKey(toLoc).startsWith(locKey({ ...from.loc, arrays: [...from.loc.arrays, from.index] }))
  ) {
    throw new BuilderError("Can't move an array into itself.");
  }

  if (sameLoc(from.loc, toLoc)) {
    const without = fromList.filter((_, i) => i !== from.index);
    const at = Math.max(0, Math.min(toIndex, without.length));
    return withFields(schema, from.loc, [...without.slice(0, at), field, ...without.slice(at)]);
  }
  // remove first, then insert. When the target descends through the SOURCE
  // list, its array-index chain must account for the removal shift.
  let adjustedTo = toLoc;
  if (
    toLoc.step === from.loc.step &&
    toLoc.arrays.length > from.loc.arrays.length &&
    from.loc.arrays.every((v, i) => toLoc.arrays[i] === v)
  ) {
    const j = from.loc.arrays.length; // position indexing into the source list
    if ((toLoc.arrays[j] ?? -1) > from.index) {
      adjustedTo = { ...toLoc, arrays: toLoc.arrays.map((v, i) => (i === j ? v - 1 : v)) };
    }
  }
  const removed = withFields(schema, from.loc, fromList.filter((_, i) => i !== from.index));
  const toList = getFields(removed, adjustedTo);
  toLoc = adjustedTo;
  if (!toList) throw new BuilderError("Target container no longer exists.");
  const at = Math.max(0, Math.min(toIndex, toList.length));
  return withFields(removed, toLoc, [...toList.slice(0, at), field, ...toList.slice(at)]);
}

// ───────────────────────── reference rewriting ─────────────────────────

type AnyRecord = Record<string, unknown>;
const isObj = (v: unknown): v is AnyRecord => typeof v === "object" && v !== null && !Array.isArray(v);

/** rewrite every field reference inside a visibility tree */
function mapVisibility(v: unknown, map: (ref: string) => string): unknown {
  if (!isObj(v)) return v;
  if (Array.isArray((v as AnyRecord).all)) {
    return { ...v, all: ((v as AnyRecord).all as unknown[]).map((x) => mapVisibility(x, map)) };
  }
  if (Array.isArray((v as AnyRecord).any)) {
    return { ...v, any: ((v as AnyRecord).any as unknown[]).map((x) => mapVisibility(x, map)) };
  }
  const out: AnyRecord = { ...v };
  if (typeof out.field === "string") out.field = map(out.field);
  for (const [k, val] of Object.entries(out)) {
    if (isObj(val) && typeof (val as AnyRecord).$field === "string") {
      out[k] = { ...val, $field: map((val as AnyRecord).$field as string) };
    }
  }
  return out;
}

/** drop conditions referencing a dead name; empty groups collapse away */
function pruneVisibility(v: unknown, isDead: (ref: string) => boolean): unknown | undefined {
  if (!isObj(v)) return v;
  const rec = v as AnyRecord;
  for (const groupKey of ["all", "any"] as const) {
    if (Array.isArray(rec[groupKey])) {
      const kept = (rec[groupKey] as unknown[])
        .map((x) => pruneVisibility(x, isDead))
        .filter((x): x is unknown => x !== undefined);
      return kept.length ? { ...rec, [groupKey]: kept } : undefined;
    }
  }
  if (typeof rec.field === "string" && isDead(rec.field)) return undefined;
  for (const val of Object.values(rec)) {
    if (isObj(val) && typeof (val as AnyRecord).$field === "string" && isDead((val as AnyRecord).$field as string)) {
      return undefined;
    }
  }
  return v;
}

const VIS_KEYS = ["visibleWhen", "requiredWhen", "disabledWhen"] as const;

/**
 * Rewrite one field object's references. `map` receives raw reference strings
 * exactly as written (may carry a `$.` prefix).
 */
function mapFieldRefs(field: Field, map: (ref: string) => string): Field {
  const out: AnyRecord = { ...field };
  for (const k of VIS_KEYS) if (out[k] !== undefined) out[k] = mapVisibility(out[k], map);
  if (isObj(out.computed) && Array.isArray((out.computed as AnyRecord).inputs)) {
    out.computed = {
      ...(out.computed as AnyRecord),
      inputs: ((out.computed as AnyRecord).inputs as unknown[]).map((r) => (typeof r === "string" ? map(r) : r)),
    };
  }
  if (isObj(out.optionsSource) && Array.isArray((out.optionsSource as AnyRecord).dependsOn)) {
    out.optionsSource = {
      ...(out.optionsSource as AnyRecord),
      dependsOn: ((out.optionsSource as AnyRecord).dependsOn as unknown[]).map((r) =>
        typeof r === "string" ? map(r) : r,
      ),
    };
  }
  if (Array.isArray(out.effects)) {
    out.effects = (out.effects as unknown[]).map((e) => {
      if (!isObj(e)) return e;
      const eff: AnyRecord = { ...e };
      if (eff.when !== undefined) eff.when = mapVisibility(eff.when, map);
      if (isObj(eff.set)) {
        eff.set = Object.fromEntries(Object.entries(eff.set as AnyRecord).map(([k, v]) => [map(k), v]));
      }
      return eff;
    });
  }
  return out as unknown as Field;
}

/**
 * Scope-aware reference mapper for a rename/delete of the field at `target`.
 *
 * - target at root (or a step): root-context refs use the bare name; array-row
 *   contexts reach it as `$.name`.
 * - target inside an array's rows: only bare refs from fields in the SAME rows
 *   list resolve to it.
 */
function refMapperFor(target: FieldAt, oldName: string) {
  const targetInArray = target.loc.arrays.length > 0;
  return (ctx: Loc) =>
    (ref: string): { hit: boolean; replace: (next: string) => string } => {
      if (targetInArray) {
        const hit = sameLoc(ctx, target.loc) && ref === oldName;
        return { hit, replace: (next) => next };
      }
      const ctxInArray = ctx.arrays.length > 0;
      if (!ctxInArray && ref === oldName) return { hit: true, replace: (next) => next };
      if (ref === `$.${oldName}`) return { hit: true, replace: (next) => `$.${next}` };
      return { hit: false, replace: (next) => next };
    };
}

/** map refs across ALL fields + schema-level rules */
function mapAllRefs(schema: FormSchema, target: FieldAt, oldName: string, newName: string): FormSchema {
  const mapperAt = refMapperFor(target, oldName);
  let out = schema;
  for (const { at, field } of allFieldsWithLoc(schema)) {
    const m = mapperAt(at.loc);
    const mapped = mapFieldRefs(field, (ref) => {
      const r = m(ref);
      return r.hit ? r.replace(newName) : ref;
    });
    if (mapped !== field && JSON.stringify(mapped) !== JSON.stringify(field)) {
      out = updateField(out, at, mapped as unknown as Partial<Record<keyof Field, unknown>>);
    }
  }
  // schema-level rules live in root scope
  if (out.rules && target.loc.arrays.length === 0) {
    const rules = out.rules.map((rule) => {
      const r: AnyRecord = { ...rule };
      if (Array.isArray(r.fields)) r.fields = (r.fields as unknown[]).map((f) => (f === oldName ? newName : f));
      if (r.field === oldName) r.field = newName;
      if (r.path === oldName) r.path = newName;
      if (r.when !== undefined) r.when = mapVisibility(r.when, (ref) => (ref === oldName ? newName : ref));
      return r;
    });
    if (JSON.stringify(rules) !== JSON.stringify(out.rules)) {
      out = { ...out, rules: rules as unknown as FormSchema["rules"] };
    }
  }
  return out;
}

/**
 * Rename a field and cascade to every reference site (conditions incl. `$field`
 * operands and `$.` prefixes, computed.inputs, optionsSource.dependsOn,
 * effects.when + effects.set keys, schema rules). Returns the mentions the
 * cascade did NOT touch (the old name appearing in other string values —
 * messages, formulas, props) for the warning dialog.
 */
export function renameField(
  schema: FormSchema,
  at: FieldAt,
  newName: string,
): { schema: FormSchema; mentions: string[] } {
  const field = getField(schema, at);
  if (!field) throw new BuilderError("Field no longer exists.");
  const err = checkFieldName(schema, at.loc, newName, at);
  if (err) throw new BuilderError(err);
  const oldName = field.name;
  if (oldName === newName) return { schema, mentions: [] };

  let out = updateField(schema, at, { name: newName });
  out = mapAllRefs(out, at, oldName, newName);

  // untouched raw mentions of the old name in remaining string values
  const mentions: string[] = [];
  const word = new RegExp(`\\b${oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") {
      if (word.test(v)) mentions.push(`${path}: ${JSON.stringify(v)}`);
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
    } else if (isObj(v)) {
      for (const [k, val] of Object.entries(v)) {
        if (k === "type") continue; // `type: "password"` is not a reference
        walk(val, path ? `${path}.${k}` : k);
      }
    }
  };
  walk(out, "");
  return { schema: out, mentions };
}

/**
 * Remove a field AND every reference to it, pruning aggressively enough that
 * `validateSchema` accepts the result: conditions referencing it collapse,
 * computed/effects that need it are dropped, dependsOn entries filtered,
 * schema rules naming it removed.
 */
export function removeField(schema: FormSchema, at: FieldAt): FormSchema {
  const list = getFields(schema, at.loc);
  const dead = list?.[at.index];
  if (!list || !dead) throw new BuilderError("Field no longer exists.");
  const mapperAt = refMapperFor(at, dead.name);

  let out = withFields(schema, at.loc, list.filter((_, i) => i !== at.index));

  for (const { at: fAt, field } of allFieldsWithLoc(out)) {
    const isDead = (ref: string) => mapperAt(fAt.loc)(ref).hit;
    const f: AnyRecord = { ...field };
    let changed = false;

    // NOTE: updateField deletes keys on explicit `undefined` (a merge-patch),
    // so removals below assign undefined rather than `delete`.
    for (const k of VIS_KEYS) {
      if (f[k] === undefined) continue;
      const pruned = pruneVisibility(f[k], isDead);
      if (pruned !== f[k]) {
        changed = true;
        f[k] = pruned; // undefined ⇒ key removed by updateField
      }
    }
    if (isObj(f.computed) && Array.isArray((f.computed as AnyRecord).inputs)) {
      if (((f.computed as AnyRecord).inputs as unknown[]).some((r) => typeof r === "string" && isDead(r))) {
        f.computed = undefined; // formula can't run without its input
        changed = true;
      }
    }
    if (isObj(f.optionsSource) && Array.isArray((f.optionsSource as AnyRecord).dependsOn)) {
      const deps = ((f.optionsSource as AnyRecord).dependsOn as unknown[]).filter(
        (r) => !(typeof r === "string" && isDead(r)),
      );
      if (deps.length !== ((f.optionsSource as AnyRecord).dependsOn as unknown[]).length) {
        f.optionsSource = deps.length
          ? { ...(f.optionsSource as AnyRecord), dependsOn: deps }
          : (() => {
              const { dependsOn: _drop, ...rest } = f.optionsSource as AnyRecord;
              return rest;
            })();
        changed = true;
      }
    }
    if (Array.isArray(f.effects)) {
      const effects = (f.effects as unknown[])
        .map((e) => {
          if (!isObj(e)) return e;
          const eff: AnyRecord = { ...e };
          if (eff.when !== undefined) {
            const pruned = pruneVisibility(eff.when, isDead);
            if (pruned === undefined) return undefined; // effect gated on the dead field
            eff.when = pruned;
          }
          if (isObj(eff.set)) {
            eff.set = Object.fromEntries(Object.entries(eff.set as AnyRecord).filter(([k]) => !isDead(k)));
            if (!Object.keys(eff.set as AnyRecord).length) return undefined;
          }
          return eff;
        })
        .filter((e): e is AnyRecord => e !== undefined);
      if (effects.length !== (f.effects as unknown[]).length || JSON.stringify(effects) !== JSON.stringify(f.effects)) {
        f.effects = effects.length ? effects : undefined;
        changed = true;
      }
    }
    if (changed) out = updateField(out, fAt, f as unknown as Partial<Record<keyof Field, unknown>>);
  }

  if (out.rules && at.loc.arrays.length === 0) {
    const rules = out.rules.filter((rule) => {
      const r = rule as unknown as AnyRecord;
      if (Array.isArray(r.fields) && (r.fields as unknown[]).includes(dead.name)) return false;
      if (r.field === dead.name || r.path === dead.name) return false;
      if (r.when !== undefined && pruneVisibility(r.when, (ref) => ref === dead.name) === undefined) return false;
      return true;
    });
    if (rules.length !== out.rules.length) out = { ...out, rules };
  }
  return out;
}

// ───────────────────────────── duplicate ───────────────────────────────

/** plain-data deep copy (schemas are JSON; no structuredClone needed in RN) */
function cloneData<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneData) as unknown as T;
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneData(x)])) as T;
  return v;
}

/** names already taken in the scope `checkFieldName` checks for `loc` */
function takenNames(schema: FormSchema, loc: Loc): Set<string> {
  const inArray = loc.arrays.length > 0;
  const taken = new Set<string>();
  for (const { at, field } of allFieldsWithLoc(schema)) {
    if (inArray ? sameLoc(at.loc, loc) : at.loc.arrays.length === 0) taken.add(field.name);
  }
  if (!inArray) for (const f of schema.actions ?? []) taken.add(f.name);
  return taken;
}

/** a layout that names `after` gets `name` as its own row right below `after`'s row */
function layoutWithCopy(layout: readonly LayoutRow[] | undefined, after: string, name: string) {
  if (!layout) return undefined;
  const row = layout.findIndex((r) => r.some((c) => (typeof c === "string" ? c : c.field) === after));
  if (row === -1) return undefined;
  return [...layout.slice(0, row + 1), [name], ...layout.slice(row + 1)];
}

/** sections that list `after` also list `name`, right after it */
function sectionsWithCopy(sections: readonly Section[] | undefined, after: string, name: string) {
  if (!sections?.some((sec) => sec.fields.includes(after))) return undefined;
  return sections.map((sec) => {
    const i = sec.fields.indexOf(after);
    return i === -1 ? sec : { ...sec, fields: [...sec.fields.slice(0, i + 1), name, ...sec.fields.slice(i + 1)] };
  });
}

/**
 * Put a copy of the field at `at` right after it, with a new unique name
 * (`emailCopy`, `emailCopy2`, …) and the same settings (deep-copied, so
 * editing one never changes the other). References the field makes to ITSELF
 * (e.g. an effect gated on its own value) follow the copy; references to other
 * fields stay as they are. An explicit `layout` (step, root or array rows) or
 * section that lists the original also lists the copy — otherwise an
 * exhaustive layout would leave it unrendered.
 */
export function duplicateField(schema: FormSchema, at: FieldAt): FormSchema {
  const list = getFields(schema, at.loc);
  const original = list?.[at.index];
  if (!list || !original) throw new BuilderError("Field no longer exists.");
  assertPlacement(schema, at.loc, original);

  const taken = takenNames(schema, at.loc);
  const base = `${original.name.replace(/Copy\d*$/, "")}Copy`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;

  const self = refMapperFor(at, original.name)(at.loc);
  const copy = mapFieldRefs({ ...cloneData(original), name }, (ref) => {
    const r = self(ref);
    return r.hit ? r.replace(name) : ref;
  });

  let out = withFields(schema, at.loc, [...list.slice(0, at.index + 1), copy, ...list.slice(at.index + 1)]);

  if (at.loc.arrays.length > 0) {
    // the rows belong to an array field: its item.layout may list the original
    const parentAt: FieldAt = {
      loc: { ...at.loc, arrays: at.loc.arrays.slice(0, -1) },
      index: at.loc.arrays[at.loc.arrays.length - 1]!,
    };
    const parent = getField(out, parentAt);
    const layout = layoutWithCopy(parent?.item?.layout, original.name, name);
    if (parent?.item && layout) out = updateField(out, parentAt, { item: { ...parent.item, layout } });
    return out;
  }

  const container: { layout?: readonly LayoutRow[]; sections?: readonly Section[] } =
    at.loc.step === undefined ? out : (out.steps?.[at.loc.step] ?? {});
  const layout = layoutWithCopy(container.layout, original.name, name);
  const sections = sectionsWithCopy(container.sections, original.name, name);
  if (!layout && !sections) return out;
  const patch = { ...(layout ? { layout } : {}), ...(sections ? { sections } : {}) };
  if (at.loc.step === undefined) return { ...out, ...patch };
  return { ...out, steps: out.steps!.map((st, i) => (i === at.loc.step ? { ...st, ...patch } : st)) };
}

// ───────────────────────────── step ops ────────────────────────────────

export function addStep(schema: FormSchema, title: string): FormSchema {
  const existing = new Set((schema.steps ?? []).map((s) => s.id));
  const slug = (title || "step").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "step";
  let id = slug;
  for (let i = 2; existing.has(id); i++) id = `${slug}-${i}`;
  const steps = [...(schema.steps ?? []), { id, title: title || "New step", fields: [] }];
  return { ...schema, steps };
}

export function removeStep(schema: FormSchema, index: number): FormSchema {
  const steps = (schema.steps ?? []).filter((_, i) => i !== index);
  return { ...schema, steps };
}

export function moveStep(schema: FormSchema, from: number, to: number): FormSchema {
  const steps = [...(schema.steps ?? [])];
  const [s] = steps.splice(from, 1);
  if (!s) return schema;
  steps.splice(Math.max(0, Math.min(to, steps.length)), 0, s);
  return { ...schema, steps };
}

/** every field name an explicit layout's rows mention (cells are a bare name or `{field,span}`) */
function layoutFieldNames(layout: readonly LayoutRow[]): Set<string> {
  return new Set(layout.flatMap((row) => row.map((cell) => (typeof cell === "string" ? cell : cell.field))));
}

/** flat form → wizard with a single step holding the current fields */
export function wrapInSteps(schema: FormSchema): FormSchema {
  if (schema.steps) return schema;
  const { fields, layout, sections, ...rest } = schema as FormSchema & AnyRecord;
  return {
    ...(rest as FormSchema),
    steps: [{ id: "step-1", title: "Step 1", fields: fields ?? [], ...(sections ? { sections } : {}), ...(layout ? { layout } : {}) }],
  };
}

/**
 * Wizard → flat form: fields concatenate in step order (field names stay
 * globally unique per the root-scope naming rule, so no collisions).
 *
 * `layout` is NOT safe to blindly concatenate: `FieldGrid` treats a present,
 * non-empty `layout` as EXHAUSTIVE — any field not named in it is silently
 * unrendered (confirmed against `FieldGrid.tsx`'s `layout && layout.length`
 * branch). Each step's own layout is exhaustive for THAT step's fields, but
 * once fields from multiple steps are merged into one list, a layout that
 * only came from a subset of steps (e.g. only the first step had one) covers
 * only a subset of the merged fields — rendering it as-is would silently
 * hide every field the layout didn't mention. So the merged layout is kept
 * ONLY if it covers every merged field exactly; otherwise it's dropped
 * entirely (fields fall back to flow layout — every field still renders,
 * just without the curated column grouping) and a warning explains why.
 *
 * `sections` have no such trap — `StepBody` already renders fields un-claimed
 * by any section through a plain, layout-less `FieldGrid` fallback — so
 * concatenating sections (with ids prefixed per step to avoid collisions) is
 * always safe. Review steps' fields are dropped (by design — they hold no
 * real data) but flagged in `warnings` if non-empty.
 */
export function unwrapSteps(schema: FormSchema): { schema: FormSchema; warnings: string[] } {
  const steps = schema.steps;
  if (!steps) return { schema, warnings: [] };
  const { steps: _drop, ...rest } = schema as FormSchema & AnyRecord;
  const warnings: string[] = [];

  const fields = steps.flatMap((s: Step) => {
    if (s.review) {
      if (s.fields?.length) warnings.push(`Review step "${s.title || s.id}" had ${s.fields.length} field(s) — discarded (review steps hold no real data).`);
      return [];
    }
    return s.fields ?? [];
  });

  let layout = steps.flatMap((s: Step) => (!s.review && s.layout ? s.layout : []));
  if (layout.length) {
    const covered = layoutFieldNames(layout);
    const missing = fields.filter((f) => !covered.has(f.name));
    if (missing.length) {
      warnings.push(
        `Custom step layout only covered ${covered.size} of ${fields.length} fields once merged — ` +
          `dropped it so nothing renders hidden (missing: ${missing.map((f) => f.name).join(", ")}). ` +
          `Fields render in flow order instead; re-add a layout in the JSON tab if you want custom grouping.`,
      );
      layout = [];
    }
  }
  const sections = steps.flatMap((s: Step) => {
    if (s.review || !s.sections?.length) return [];
    return s.sections.map((sec) => {
      const id = `${s.id}__${sec.id}`;
      warnings.push(`Section "${sec.id}" (in step "${s.title || s.id}") renamed to "${id}" to avoid collisions.`);
      return { ...sec, id };
    });
  });

  const next: AnyRecord = { ...(rest as FormSchema), fields };
  if (layout.length) next.layout = layout;
  if (sections.length) next.sections = sections;
  return { schema: next as unknown as FormSchema, warnings };
}

// ───────────────────── step-structure memory (single ⇄ multi) ──────────

/**
 * Remembers "which fields were in which step" (by NAME, not object — so it
 * stays valid even after fields get edited while flat) so switching between
 * single-page and multi-step is a round trip instead of a one-way trip into
 * `unwrapSteps`'s data loss. The caller persists this (e.g. to localStorage,
 * keyed by `schema.id`) and passes it back to `restoreStepSnapshot` later.
 */
export interface StepSnapshotEntry {
  id: string;
  title: string;
  review?: boolean;
  layout?: readonly LayoutRow[];
  sections?: readonly Section[];
  fieldNames: readonly string[];
}
export interface StepSnapshot {
  schemaId: string;
  savedAt: number;
  steps: readonly StepSnapshotEntry[];
}

/** capture the current step structure; null when the schema isn't stepped */
export function captureStepSnapshot(schema: FormSchema): StepSnapshot | null {
  if (!schema.steps || schema.steps.length === 0) return null;
  return {
    schemaId: schema.id,
    savedAt: Date.now(),
    steps: schema.steps.map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.review ? { review: true } : {}),
      ...(s.layout ? { layout: s.layout } : {}),
      ...(s.sections ? { sections: s.sections } : {}),
      fieldNames: (s.fields ?? []).map((f) => f.name),
    })),
  };
}

/**
 * Rebuild steps from a FLAT schema (`schema.fields`) using a prior snapshot:
 * each snapshot step reclaims the fields it remembers (by name, using their
 * CURRENT — possibly since-edited — definitions; names deleted while flat are
 * just skipped). A step's `layout`/`sections` only survive if the reclaimed
 * field set matches the snapshot's exactly (same exhaustive-layout hazard as
 * `unwrapSteps` — see its docstring); otherwise they're dropped for that step
 * so nothing renders hidden. Fields added since the snapshot was taken (not
 * claimed by any step) are appended to the last step, which also strips that
 * step's layout/sections for the same reason — or, if there are no steps at
 * all (an empty snapshot), become their own step.
 */
export function restoreStepSnapshot(schema: FormSchema, snapshot: StepSnapshot): FormSchema {
  const byName = new Map((schema.fields ?? []).map((f) => [f.name, f]));
  const claimed = new Set<string>();

  const steps: Step[] = snapshot.steps.map((entry) => {
    const fields = entry.fieldNames.map((n) => byName.get(n)).filter((f): f is Field => !!f);
    fields.forEach((f) => claimed.add(f.name));
    const exactMatch = fields.length === entry.fieldNames.length;
    const layoutSafe = exactMatch && entry.layout && layoutFieldNames(entry.layout).size === fields.length;
    const step: Step = { id: entry.id, title: entry.title, fields };
    if (entry.review) step.review = true;
    if (exactMatch && entry.sections) step.sections = entry.sections;
    if (layoutSafe) step.layout = entry.layout;
    return step;
  });

  const leftover = (schema.fields ?? []).filter((f) => !claimed.has(f.name));
  if (leftover.length) {
    if (steps.length) {
      const last = steps[steps.length - 1]!;
      steps[steps.length - 1] = { ...last, fields: [...last.fields, ...leftover], layout: undefined, sections: undefined };
    } else {
      steps.push({ id: "new-fields", title: "New fields", fields: leftover });
    }
  }

  const { fields: _f, layout: _l, sections: _s, ...rest } = schema as FormSchema & AnyRecord;
  return { ...(rest as FormSchema), steps };
}

/** does any OTHER field reference this one (conditions/computed/effects/dependsOn/rules)? */
export function findReferences(schema: FormSchema, at: FieldAt): string[] {
  const field = getField(schema, at);
  if (!field) return [];
  const mapperAt = refMapperFor(at, field.name);
  const hits: string[] = [];
  for (const { at: fAt, field: f } of allFieldsWithLoc(schema)) {
    if (sameLoc(fAt.loc, at.loc) && fAt.index === at.index) continue;
    const isDead = (ref: string) => mapperAt(fAt.loc)(ref).hit;
    const refs: string[] = [];
    for (const k of VIS_KEYS) if (f[k] !== undefined) refs.push(...extractRefs(f[k]));
    if (f.computed) refs.push(...f.computed.inputs);
    if (f.optionsSource?.dependsOn) refs.push(...f.optionsSource.dependsOn);
    for (const e of f.effects ?? []) {
      refs.push(...extractRefs(e.when));
      refs.push(...Object.keys(e.set));
    }
    if (refs.some(isDead)) hits.push(f.name);
  }
  if (at.loc.arrays.length === 0) {
    for (const r of schema.rules ?? []) {
      const rec = r as unknown as AnyRecord;
      const refs: string[] = [
        ...(Array.isArray(rec.fields) ? (rec.fields as string[]) : []),
        ...(typeof rec.field === "string" ? [rec.field] : []),
        ...(typeof rec.path === "string" ? [rec.path] : []),
        ...(rec.when !== undefined ? extractRefs(rec.when as Visibility) : []),
      ];
      if (refs.includes(field.name)) hits.push(`rule "${rec.type as string}"`);
    }
  }
  return hits;
}

/** every `field`/`$field` reference string inside a visibility tree */
function extractRefs(v: unknown): string[] {
  if (!isObj(v)) return [];
  const rec = v as AnyRecord;
  if (Array.isArray(rec.all)) return (rec.all as unknown[]).flatMap(extractRefs);
  if (Array.isArray(rec.any)) return (rec.any as unknown[]).flatMap(extractRefs);
  const refs: string[] = [];
  if (typeof rec.field === "string") refs.push(rec.field);
  for (const val of Object.values(rec)) {
    if (isObj(val) && typeof (val as AnyRecord).$field === "string") refs.push((val as AnyRecord).$field as string);
  }
  return refs;
}

/** duplicate/empty option-value guard for live editing (validateSchema also reports duplicates) */
export function checkOptionValue(
  options: readonly FieldOption[],
  index: number,
  value: string | number,
): string | null {
  if (value === "") return "Value can't be empty.";
  const dup = options.some((o, i) => i !== index && String(o.value) === String(value));
  return dup ? `"${value}" is already used by another option.` : null;
}

// ─────────────────────────── serialization ─────────────────────────────

export function parseSchemaText(text: string): FormSchema {
  const parsed = JSON.parse(text) as FormSchema;
  return parsed;
}

/** the playground's canonical formatting (2-space); structural sharing means
 * untouched nodes re-emit byte-identical */
export function serialize(schema: FormSchema): string {
  return JSON.stringify(schema, null, 2);
}

// ───────────────────────────── history ─────────────────────────────────

/** undo/redo over schema TEXT snapshots (capped) */
export function createHistory(limit = 100) {
  let past: string[] = [];
  let future: string[] = [];
  return {
    /** call BEFORE applying an edit, with the current text */
    push(current: string) {
      past.push(current);
      if (past.length > limit) past = past.slice(past.length - limit);
      future = [];
    },
    undo(current: string): string | undefined {
      const prev = past.pop();
      if (prev !== undefined) future.push(current);
      return prev;
    },
    redo(current: string): string | undefined {
      const next = future.pop();
      if (next !== undefined) past.push(current);
      return next;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    clear() {
      past = [];
      future = [];
    },
  };
}
