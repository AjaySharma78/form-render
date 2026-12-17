/**
 * Condition-tree manipulation — PURE functions over a `Visibility` tree
 * (the shape of `visibleWhen`/`requiredWhen`/`disabledWhen`). Addressed by
 * `path: readonly number[]`: each entry indexes into the `all`/`any` children
 * array of the node one level up; `[]` addresses the tree root.
 *
 * `ConditionEditor.tsx` is a thin renderer over this module — all tree
 * surgery (add/remove/rewrap/operator changes) happens here, tested the same
 * way as `model.ts` (fixture comparison, no component-test framework needed).
 */
import type { Condition, FieldRef, Visibility } from "../types";

export const OPERATORS = [
  "is", "not", "in", "gt", "lt", "gte", "lte", "notEmpty", "isEmpty", "matches", "contains", "containsAny",
] as const;
export type OperatorKey = (typeof OPERATORS)[number];

/** operators whose value may be `{ $field }` instead of a literal */
export const FIELD_REF_CAPABLE: ReadonlySet<OperatorKey> = new Set(["is", "not", "gt", "lt", "gte", "lte"]);

type AnyRecord = Record<string, unknown>;
const isObj = (v: unknown): v is AnyRecord => typeof v === "object" && v !== null && !Array.isArray(v);
const isGroupNode = (v: Visibility): v is { all: readonly Visibility[] } | { any: readonly Visibility[] } =>
  isObj(v) && (Array.isArray((v as AnyRecord).all) || Array.isArray((v as AnyRecord).any));
const groupKeyOf = (v: { all: readonly Visibility[] } | { any: readonly Visibility[] }): "all" | "any" =>
  "all" in v ? "all" : "any";

export type ClassifiedNode =
  | { kind: "all" | "any"; children: readonly Visibility[] }
  | { kind: "leaf"; condition: Condition };

/** classify a node as a group (all/any) or a leaf condition, for recursive rendering */
export function classify(node: Visibility): ClassifiedNode {
  if (isGroupNode(node)) {
    const key = groupKeyOf(node);
    return { kind: key, children: (node as AnyRecord)[key] as readonly Visibility[] };
  }
  return { kind: "leaf", condition: node as Condition };
}

/** every operator key present on a Condition (exactly one, by construction) */
export function operatorKeyOf(cond: Condition): OperatorKey {
  for (const k of OPERATORS) if (k in cond) return k;
  throw new Error("Malformed condition — no recognized operator key.");
}

export function isFieldRefOperand(cond: Condition): boolean {
  const key = operatorKeyOf(cond);
  const v = (cond as unknown as AnyRecord)[key];
  return isObj(v) && "$field" in v;
}

// ─────────────────────────── tree navigation ────────────────────────────

export function getNode(root: Visibility | undefined, path: readonly number[]): Visibility | undefined {
  let node = root;
  for (const i of path) {
    if (!node || !isGroupNode(node)) return undefined;
    const children = (node as AnyRecord)[groupKeyOf(node)] as readonly Visibility[];
    node = children[i];
  }
  return node;
}

/**
 * Replace (or, with `next===undefined`, remove) the node at `path`. A group
 * that empties out entirely collapses to `undefined`; a group left with
 * exactly ONE child after a REMOVAL collapses to that child directly (no
 * spurious single-child wrapper survives a delete). A plain replace never
 * triggers collapse, even if the group being replaced-into happens to have
 * one child — that's the valid, transient state right after `wrapInGroup`,
 * before a sibling is added.
 */
export function setNode(root: Visibility | undefined, path: readonly number[], next: Visibility | undefined): Visibility | undefined {
  if (path.length === 0) return next;
  return setAt(root, path, next);
}

function setAt(node: Visibility | undefined, path: readonly number[], next: Visibility | undefined): Visibility | undefined {
  if (!node || !isGroupNode(node)) throw new Error("Condition path does not resolve to a group.");
  const key = groupKeyOf(node);
  const children = (node as AnyRecord)[key] as readonly Visibility[];
  const [head, ...rest] = path as [number, ...number[]];

  const updatedChild = rest.length === 0 ? next : setAt(children[head], rest, next);

  if (updatedChild === undefined) {
    const remaining = children.filter((_, i) => i !== head);
    if (remaining.length === 0) return undefined;
    if (remaining.length === 1) return remaining[0]; // collapse — this was a removal
    return { [key]: remaining } as unknown as Visibility;
  }
  const remaining = children.map((c, i) => (i === head ? updatedChild : c));
  return { [key]: remaining } as unknown as Visibility;
}

// ─────────────────────────── tree editing ops ───────────────────────────

/**
 * Add a leaf condition under the group at `groupPath` (or, when `groupPath`
 * is `[]` and there's no tree yet, make the leaf the ENTIRE tree — no
 * spurious `{all:[leaf]}` wrap around a lone condition). `groupPath` must
 * resolve to a group (or be `[]` on an empty/leaf tree); wrap a bare leaf
 * into a group first via `wrapInGroup` before adding a sibling to it.
 */
export function addCondition(root: Visibility | undefined, groupPath: readonly number[], leaf: Condition): Visibility {
  if (groupPath.length === 0) {
    if (root === undefined) return leaf;
    if (!isGroupNode(root)) {
      throw new Error("Wrap the existing condition in a group before adding a sibling.");
    }
    const key = groupKeyOf(root);
    const children = (root as AnyRecord)[key] as readonly Visibility[];
    return { [key]: [...children, leaf] } as unknown as Visibility;
  }
  const node = getNode(root, groupPath);
  if (!node || !isGroupNode(node)) throw new Error("Target is not a group.");
  const key = groupKeyOf(node);
  const children = (node as AnyRecord)[key] as readonly Visibility[];
  return setNode(root, groupPath, { [key]: [...children, leaf] } as unknown as Visibility)!;
}

/** remove the node at `path` (removing the root clears the whole tree) */
export function removeCondition(root: Visibility | undefined, path: readonly number[]): Visibility | undefined {
  if (path.length === 0) return undefined;
  return setNode(root, path, undefined);
}

/** replace the leaf condition at `path` with a whole new one */
export function updateCondition(root: Visibility | undefined, path: readonly number[], next: Condition): Visibility {
  return setNode(root, path, next)!;
}

/** rebuild a leaf with a new operator, discarding the old operator's value */
export function changeOperator(
  root: Visibility | undefined,
  path: readonly number[],
  field: string,
  op: OperatorKey,
  defaultOperand?: unknown,
): Visibility {
  return updateCondition(root, path, buildCondition(field, op, defaultOperand));
}

export function buildCondition(field: string, op: OperatorKey, operand?: unknown): Condition {
  switch (op) {
    case "is": return { field, is: (operand as string | number | boolean | FieldRef) ?? "" };
    case "not": return { field, not: (operand as string | number | boolean | FieldRef) ?? "" };
    case "in": return { field, in: (operand as readonly (string | number)[]) ?? [] };
    case "gt": return { field, gt: (operand as number | FieldRef) ?? 0 };
    case "lt": return { field, lt: (operand as number | FieldRef) ?? 0 };
    case "gte": return { field, gte: (operand as number | FieldRef) ?? 0 };
    case "lte": return { field, lte: (operand as number | FieldRef) ?? 0 };
    case "notEmpty": return { field, notEmpty: true };
    case "isEmpty": return { field, isEmpty: true };
    case "matches": return { field, matches: (operand as string) ?? "" };
    case "contains": return { field, contains: (operand as string | number) ?? "" };
    case "containsAny": return { field, containsAny: (operand as readonly (string | number)[]) ?? [] };
  }
}

/** wrap the node at `path` in a new single-child `all`/`any` group */
export function wrapInGroup(root: Visibility | undefined, path: readonly number[], kind: "all" | "any"): Visibility {
  const node = getNode(root, path);
  if (node === undefined) throw new Error("Nothing to wrap.");
  const wrapped = { [kind]: [node] } as unknown as Visibility;
  return path.length === 0 ? wrapped : setNode(root, path, wrapped)!;
}

/** inverse of wrapInGroup — only valid when the group has exactly one child */
export function unwrapGroup(root: Visibility | undefined, path: readonly number[]): Visibility | undefined {
  const node = getNode(root, path);
  if (!node || !isGroupNode(node)) throw new Error("Not a group.");
  const children = (node as AnyRecord)[groupKeyOf(node)] as readonly Visibility[];
  if (children.length !== 1) throw new Error("Can only unwrap a group with exactly one condition.");
  return path.length === 0 ? children[0] : setNode(root, path, children[0]);
}

/** switch a field-ref-capable operator's operand between a literal and `{ $field }` */
export function toggleOperand(cond: Condition, mode: "literal" | "field", literalValue: unknown, fieldName: string): Condition {
  const key = operatorKeyOf(cond);
  if (!FIELD_REF_CAPABLE.has(key)) return cond;
  const value = mode === "field" ? { $field: fieldName } : literalValue;
  return { ...cond, [key]: value } as Condition;
}
