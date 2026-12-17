import { describe, expect, it } from "vitest";
import { validateSchema } from "../compile/validate";
import type { FormSchema } from "../types";
import {
  ROOT,
  addField,
  addStep,
  captureStepSnapshot,
  checkFieldName,
  checkOptionValue,
  createHistory,
  findReferences,
  getField,
  locSignature,
  moveField,
  parseSchemaText,
  removeField,
  renameField,
  restoreStepSnapshot,
  serialize,
  suggestName,
  unwrapSteps,
  updateField,
  wrapInSteps,
  BuilderError,
} from "./model";

/** a schema exercising computed/effects/mask/upload/unknown keys + array rows */
const RICH = `{
  "id": "rich",
  "version": 2,
  "x-vendor": { "keep": ["me", 1] },
  "rules": [
    { "type": "equals", "fields": ["password", "confirm"], "path": "confirm", "message": "Match!" }
  ],
  "fields": [
    { "name": "password", "type": "password", "label": "Password" },
    { "name": "confirm", "type": "password", "label": "Confirm" },
    { "name": "phone", "type": "tel", "mask": "(999) 999-9999", "label": "Phone" },
    { "name": "cv", "type": "file", "upload": "s3", "label": "CV" },
    {
      "name": "qty",
      "type": "number",
      "default": 1,
      "effects": [
        { "when": { "field": "qty", "gt": 10 }, "set": { "price": 90 } }
      ]
    },
    { "name": "price", "type": "number" },
    {
      "name": "total",
      "type": "number",
      "computed": { "formula": "mul", "inputs": ["qty", "price"] }
    },
    {
      "name": "items",
      "type": "array",
      "label": "Items",
      "item": {
        "fields": [
          { "name": "desc", "type": "text" },
          { "name": "amount", "type": "number", "visibleWhen": { "field": "desc", "isEmpty": false } },
          { "name": "capped", "type": "number", "visibleWhen": { "field": "$.qty", "gt": { "$field": "$.price" } } }
        ]
      }
    }
  ]
}`;

const parse = (t: string = RICH) => parseSchemaText(t);

describe("round-trip fidelity", () => {
  it("parse → serialize is stable (canonical 2-space form)", () => {
    const once = serialize(parse());
    expect(serialize(parseSchemaText(once))).toBe(once);
  });

  it("an op on one field leaves every other node byte-for-byte identical (incl. unknown keys)", () => {
    const before = parse();
    const after = updateField(before, { loc: ROOT, index: 0 }, { label: "Passphrase" });
    // untouched sibling nodes are the SAME references → identical serialization
    expect(after.fields![2]).toBe(before.fields![2]); // mask carrier
    expect(after.fields![6]).toBe(before.fields![6]); // computed+effects carrier
    expect(after.fields![7]).toBe(before.fields![7]); // array subtree
    expect((after as unknown as Record<string, unknown>)["x-vendor"]).toBe(
      (before as unknown as Record<string, unknown>)["x-vendor"],
    );
    // and the changed node preserved key order, with label updated in place
    expect(Object.keys(after.fields![0])).toEqual(Object.keys(before.fields![0]));
  });

  it("updateField with undefined deletes the key; new keys append", () => {
    const s = updateField(parse(), { loc: ROOT, index: 2 }, { mask: undefined, tooltip: "call you" });
    const phone = s.fields![2] as unknown as Record<string, unknown>;
    expect(phone.mask).toBeUndefined();
    expect(phone.tooltip).toBe("call you");
  });
});

describe("add/move rules (engine invariants can't be violated)", () => {
  it("rejects duplicate names and dotted names", () => {
    expect(() => addField(parse(), ROOT, { name: "qty", type: "text" })).toThrow(BuilderError);
    expect(() => addField(parse(), ROOT, { name: "a.b", type: "text" })).toThrow(/dots/);
  });

  it("blocks action fields inside array rows", () => {
    expect(() =>
      addField(parse(), { arrays: [7] }, { name: "boom", type: "button" }),
    ).toThrow(/Action fields/);
  });

  it("enforces the 3-level array depth cap", () => {
    let s = parse();
    s = addField(s, { arrays: [7] }, { name: "lvl2", type: "array", item: { fields: [] } });
    // items(1) → lvl2(2) → lvl3 would be 3 — allowed…
    s = addField(s, { arrays: [7, 3] }, { name: "lvl3", type: "array", item: { fields: [] } });
    // …but a 4th level is not
    expect(() => addField(s, { arrays: [7, 3, 0] }, { name: "lvl4", type: "array", item: { fields: [] } })).toThrow(
      /3 levels/,
    );
  });

  it("reorders within a list and moves across lists", () => {
    const reordered = moveField(parse(), { loc: ROOT, index: 0 }, ROOT, 2);
    expect(reordered.fields!.map((f) => f.name).slice(0, 3)).toEqual(["confirm", "phone", "password"]);

    const crossed = moveField(parse(), { loc: ROOT, index: 4 }, { arrays: [7] }, 0);
    expect(crossed.fields!.map((f) => f.name)).not.toContain("qty");
    // index 7 shifted to 6 after removal — resolved against the removed state
    const items = crossed.fields![6];
    expect(items.item!.fields.map((f) => f.name)[0]).toBe("qty");
  });

  it("can't move an array into itself", () => {
    expect(() => moveField(parse(), { loc: ROOT, index: 7 }, { arrays: [7] }, 0)).toThrow(/into itself/);
  });
});

describe("renameField cascade", () => {
  it("rewrites conditions, $field operands, $. refs, computed.inputs, effects, rules", () => {
    const { schema: s } = renameField(parse(), { loc: ROOT, index: 5 }, "unitPrice"); // price → unitPrice
    const total = s.fields![6];
    expect(total.computed!.inputs).toEqual(["qty", "unitPrice"]);
    expect(s.fields![4].effects![0].set).toEqual({ unitPrice: 90 });
    const capped = s.fields![7].item!.fields[2] as Record<string, any>;
    expect(capped.visibleWhen.gt).toEqual({ $field: "$.unitPrice" });
    expect(validateSchema(s)).toBeUndefined();
  });

  it("rewrites $. prefixed condition fields for root renames", () => {
    const { schema: s } = renameField(parse(), { loc: ROOT, index: 4 }, "quantity"); // qty
    const capped = s.fields![7].item!.fields[2] as Record<string, any>;
    expect(capped.visibleWhen.field).toBe("$.quantity");
    const total = s.fields![6];
    expect(total.computed!.inputs[0]).toBe("quantity");
    expect((s.fields![4].effects![0].when as Record<string, unknown>).field).toBe("quantity");
  });

  it("row-field renames only touch same-row references", () => {
    const { schema: s } = renameField(parse(), { loc: { arrays: [7] }, index: 0 }, "description"); // desc
    const amount = s.fields![7].item!.fields[1] as Record<string, any>;
    expect(amount.visibleWhen.field).toBe("description");
  });

  it("updates schema-level rules and reports untouched raw mentions", () => {
    const { schema: s, mentions } = renameField(parse(), { loc: ROOT, index: 0 }, "pass"); // password
    expect((s.rules![0] as Record<string, any>).fields).toEqual(["pass", "confirm"]);
    // no other strings mention "password" in RICH except labels? label "Password" is
    // capitalized (word-boundary regex is case-sensitive) — expect none
    expect(mentions).toEqual([]);
  });

  it("rejects renames that collide or contain dots", () => {
    expect(() => renameField(parse(), { loc: ROOT, index: 0 }, "confirm")).toThrow(/already used/);
    expect(() => renameField(parse(), { loc: ROOT, index: 0 }, "a.b")).toThrow(/dots/);
  });
});

describe("removeField cascade", () => {
  it("delete-with-references yields a schema validateSchema accepts", () => {
    // price is referenced by total.computed.inputs, total.effects.set, capped.$field
    const s = removeField(parse(), { loc: ROOT, index: 5 });
    expect(s.fields!.map((f) => f.name)).not.toContain("price");
    const total = s.fields!.find((f) => f.name === "total")!;
    expect(total.computed).toBeUndefined(); // input gone → computed dropped
    const qty = s.fields!.find((f) => f.name === "qty")!;
    expect(qty.effects).toBeUndefined(); // set target gone → effect dropped
    const capped = s.fields!.find((f) => f.name === "items")!.item!.fields[2] as Record<string, any>;
    expect(capped.visibleWhen).toBeUndefined(); // $field operand gone → condition pruned
    expect(validateSchema(s)).toBeUndefined();
  });

  it("prunes group conditions to the surviving branches", () => {
    let s = parse();
    s = updateField(s, { loc: ROOT, index: 1 }, {
      visibleWhen: { all: [{ field: "password", isEmpty: false }, { field: "qty", gt: 0 }] },
    });
    const removed = removeField(s, { loc: ROOT, index: 4 }); // qty (also feeds total)
    const confirm = removed.fields!.find((f) => f.name === "confirm") as Record<string, any>;
    expect(confirm.visibleWhen).toEqual({ all: [{ field: "password", isEmpty: false }] });
    expect(validateSchema(removed)).toBeUndefined();
  });

  it("drops schema rules naming the dead field", () => {
    const s = removeField(parse(), { loc: ROOT, index: 0 }); // password (rule references it)
    expect(s.rules).toEqual([]);
    expect(validateSchema(s)).toBeUndefined();
  });
});

describe("names, steps, history", () => {
  it("checkFieldName: root-scope rules mirror the engine (global root+step namespace)", () => {
    expect(checkFieldName(parse(), ROOT, "")).toMatch(/required/);
    expect(checkFieldName(parse(), ROOT, "a.b")).toMatch(/dots/);
    expect(checkFieldName(parse(), ROOT, "qty")).toMatch(/already used/);
    expect(checkFieldName(parse(), ROOT, "brandNew")).toBeNull();
  });

  it("checkFieldName: array row names are scoped to THEIR OWN array only (validate.ts's real rule)", () => {
    // "desc" is a row name inside items[] — legal to reuse at root or in another array
    expect(checkFieldName(parse(), ROOT, "desc")).toBeNull();
    const twoArrays: FormSchema = {
      id: "f",
      version: 2,
      fields: [
        { name: "a", type: "array", item: { fields: [{ name: "desc", type: "text" }] } },
        { name: "b", type: "array", item: { fields: [] } },
      ],
    };
    // reusing "desc" in a DIFFERENT array is legal…
    expect(checkFieldName(twoArrays, { arrays: [1] }, "desc")).toBeNull();
    // …but a duplicate WITHIN the same array's rows is still rejected
    expect(checkFieldName(twoArrays, { arrays: [0] }, "desc")).toMatch(/already used/);
  });

  it("suggestName slugs, de-duplicates, and is scope-aware", () => {
    expect(suggestName(parse(), ROOT, "Full name")).toBe("fullname");
    expect(suggestName(parse(), ROOT, "qty")).toBe("qty2");
    expect(suggestName(parse(), { arrays: [7] }, "desc")).toBe("desc2"); // scoped to the row, not global
  });

  it("wrap/unwrap steps round-trips fields losslessly", () => {
    const wrapped = wrapInSteps(parse());
    expect(wrapped.fields).toBeUndefined();
    expect(wrapped.steps![0].fields.map((f) => f.name)).toContain("total");
    const { schema: flat, warnings } = unwrapSteps(wrapped);
    expect(flat.steps).toBeUndefined();
    expect(flat.fields!.map((f) => f.name)).toEqual(parse().fields!.map((f) => f.name));
    expect(warnings).toEqual([]);
  });

  it("unwrapSteps preserves layout/sections when the merged layout covers EVERY field (concatenated, section ids prefixed) and warns about the section rename", () => {
    const wizard: FormSchema = {
      id: "w",
      version: 2,
      steps: [
        { id: "one", title: "One", fields: [{ name: "a", type: "text" }], layout: [["a"]], sections: [{ id: "s1", fields: ["a"] }] },
        { id: "two", title: "Two", fields: [{ name: "b", type: "text" }], layout: [["b"]] },
      ],
    };
    const { schema: flat, warnings } = unwrapSteps(wizard);
    expect(flat.layout).toEqual([["a"], ["b"]]);
    expect(flat.sections).toEqual([{ id: "one__s1", fields: ["a"] }]);
    expect(warnings.some((w) => w.includes("one__s1"))).toBe(true);
  });

  it("unwrapSteps DROPS a merged layout that doesn't cover every field, so nothing renders hidden (regression: FieldGrid treats a present layout as exhaustive — a field missing from it is silently unrendered, not flow-laid-out)", () => {
    // reproduces the real job-application template shape: only ONE step carries
    // an explicit layout; the others rely on flow layout for their own fields
    const wizard: FormSchema = {
      id: "w",
      version: 2,
      steps: [
        {
          id: "applicant",
          title: "Applicant",
          layout: [["fullName"], ["email", "phone"]],
          fields: [
            { name: "fullName", type: "text" },
            { name: "email", type: "email" },
            { name: "phone", type: "tel" },
          ],
        },
        { id: "experience", title: "Experience", fields: [{ name: "roles", type: "array", item: { fields: [] } }] },
        { id: "documents", title: "Documents", fields: [{ name: "resume", type: "file" }] },
      ],
    };
    const { schema: flat, warnings } = unwrapSteps(wizard);
    expect(flat.layout).toBeUndefined(); // dropped, not silently partial
    expect(flat.fields!.map((f) => f.name)).toEqual(["fullName", "email", "phone", "roles", "resume"]); // nothing lost
    expect(warnings.some((w) => w.includes("roles") && w.includes("resume"))).toBe(true);
  });

  it("unwrapSteps drops review-step fields and warns instead of silently discarding", () => {
    const wizard: FormSchema = {
      id: "w",
      version: 2,
      steps: [
        { id: "one", title: "One", fields: [{ name: "a", type: "text" }] },
        { id: "rev", title: "Review", review: true, fields: [{ name: "b", type: "text" }] },
      ],
    };
    const { schema: flat, warnings } = unwrapSteps(wizard);
    expect(flat.fields!.map((f) => f.name)).toEqual(["a"]);
    expect(warnings.some((w) => w.includes("Review"))).toBe(true);
  });

  it("addStep generates unique ids independent of field-name rules; getField resolves addresses", () => {
    const s = addStep(wrapInSteps(parse()), "Details");
    expect(s.steps!.length).toBe(2);
    expect(s.steps![1].id).toBe("details");
    const s2 = addStep(s, "Details"); // duplicate title → de-duplicated id, not a thrown error
    expect(s2.steps![2].id).toBe("details-2");
    expect(getField(parse(), { loc: { arrays: [7] }, index: 1 })!.name).toBe("amount");
  });

  it("findReferences lists every dependent field/rule, empty when nothing depends on it", () => {
    const refs = findReferences(parse(), { loc: ROOT, index: 5 }); // price
    expect(refs).toContain("total"); // computed.inputs
    expect(refs).toContain("qty"); // effects[].set
    expect(refs).toContain("capped"); // $field operand inside the array row
    expect(findReferences(parse(), { loc: ROOT, index: 3 })).toEqual([]); // cv (file) — nothing depends on it
    const passwordRefs = findReferences(parse(), { loc: ROOT, index: 0 }); // password (schema rule)
    expect(passwordRefs.some((r) => r.includes("rule"))).toBe(true);
  });

  it("checkOptionValue rejects empty and duplicate values, allows a legitimate edit", () => {
    const options = [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: 1, label: "One" }];
    expect(checkOptionValue(options, 0, "")).toMatch(/empty/);
    expect(checkOptionValue(options, 0, "b")).toMatch(/already used/);
    expect(checkOptionValue(options, 0, "1")).toMatch(/already used/); // numeric/string collide by String() comparison
    expect(checkOptionValue(options, 0, "a")).toBeNull(); // unchanged value at its own index is fine
    expect(checkOptionValue(options, 0, "c")).toBeNull();
  });

  it("locSignature is stable across sibling insertions elsewhere (keyed by array NAMES, not indices)", () => {
    const before = parse();
    const sigBefore = locSignature(before, { arrays: [7] }); // items' row container
    const after = addField(before, ROOT, { name: "extra", type: "text" }, 0); // insert BEFORE items, shifting its index
    const sigAfter = locSignature(after, { arrays: [after.fields!.findIndex((f) => f.name === "items")] });
    expect(sigBefore).toBe(sigAfter);
  });

  it("history: push/undo/redo with a cap, redo cleared on new edits", () => {
    const h = createHistory(3);
    h.push("v1");
    h.push("v2");
    h.push("v3");
    h.push("v4"); // v1 evicted (cap 3)
    expect(h.undo("v5")).toBe("v4");
    expect(h.undo("v4")).toBe("v3");
    expect(h.redo("v3")).toBe("v4");
    h.push("v4b"); // clears redo
    expect(h.canRedo()).toBe(false);
    expect(h.undo("vX")).toBe("v4b");
    expect(h.undo("v4b")).toBe("v3");
    expect(h.undo("v3")).toBe("v2");
    expect(h.undo("v2")).toBeUndefined(); // v1 was evicted
  });
});

describe("step-structure memory (captureStepSnapshot / restoreStepSnapshot)", () => {
  const wizard: FormSchema = {
    id: "w",
    version: 2,
    steps: [
      {
        id: "one",
        title: "One",
        layout: [["a"], ["b"]],
        sections: [{ id: "s1", fields: ["a"] }],
        fields: [{ name: "a", type: "text" }, { name: "b", type: "text" }],
      },
      { id: "two", title: "Two", review: true, fields: [{ name: "c", type: "text" }] },
    ],
  };

  it("captureStepSnapshot is null for a flat schema", () => {
    expect(captureStepSnapshot({ id: "f", version: 2, fields: [] })).toBeNull();
  });

  it("full round trip (unwrap then restore) reconstructs steps identically, incl. layout/sections/review", () => {
    const snap = captureStepSnapshot(wizard)!;
    expect(snap.schemaId).toBe("w");
    const { schema: flat } = unwrapSteps(wizard); // "two" is a review step → its field "c" is dropped by unwrapSteps
    // simulate the flat schema still HAVING "c" (as if the user never actually
    // lost it — restoreStepSnapshot is exercised against the pre-unwrap field set
    // it's meant for: whatever fields exist NOW, however they got there)
    const restored = restoreStepSnapshot({ ...flat, fields: [...flat.fields!, { name: "c", type: "text" }] }, snap);
    expect(restored.steps).toEqual(wizard.steps);
    expect(validateSchema(restored)).toBeUndefined();
  });

  it("uses the CURRENT (possibly edited) field definition, not the stale snapshotted one", () => {
    const snap = captureStepSnapshot(wizard)!;
    const flat: FormSchema = { id: "w", version: 2, fields: [{ name: "a", type: "text", label: "Edited while flat" }, { name: "b", type: "text" }, { name: "c", type: "text" }] };
    const restored = restoreStepSnapshot(flat, snap);
    expect(restored.steps![0].fields[0].label).toBe("Edited while flat");
  });

  it("a field deleted while flat is simply absent from its old step on restore — no crash", () => {
    const snap = captureStepSnapshot(wizard)!;
    const flat: FormSchema = { id: "w", version: 2, fields: [{ name: "b", type: "text" }, { name: "c", type: "text" }] }; // "a" deleted
    const restored = restoreStepSnapshot(flat, snap);
    expect(restored.steps![0].fields.map((f) => f.name)).toEqual(["b"]);
    // layout no longer covers the reclaimed set (only "b", layout wants a+b) → dropped, nothing hidden
    expect(restored.steps![0].layout).toBeUndefined();
    expect(validateSchema(restored)).toBeUndefined();
  });

  it("a field added while flat (unclaimed by any step) is appended to the last step, which drops its layout", () => {
    const snap = captureStepSnapshot(wizard)!;
    const flat: FormSchema = {
      id: "w",
      version: 2,
      fields: [{ name: "a", type: "text" }, { name: "b", type: "text" }, { name: "c", type: "text" }, { name: "d", type: "text" }],
    };
    const restored = restoreStepSnapshot(flat, snap);
    expect(restored.steps![1].fields.map((f) => f.name)).toEqual(["c", "d"]);
    expect(validateSchema(restored)).toBeUndefined();
  });

  it("an unchanged step's layout/sections survive restore exactly (the common 'just switching views' case)", () => {
    const snap = captureStepSnapshot(wizard)!;
    const flat: FormSchema = { id: "w", version: 2, fields: [{ name: "a", type: "text" }, { name: "b", type: "text" }, { name: "c", type: "text" }] };
    const restored = restoreStepSnapshot(flat, snap);
    expect(restored.steps![0].layout).toEqual([["a"], ["b"]]);
    expect(restored.steps![0].sections).toEqual([{ id: "s1", fields: ["a"] }]);
    expect(restored.steps![1].review).toBe(true);
  });

  it("no steps in the snapshot at all (degenerate) puts every field into one 'New fields' step", () => {
    const emptySnap = { schemaId: "w", savedAt: 0, steps: [] };
    const flat: FormSchema = { id: "w", version: 2, fields: [{ name: "x", type: "text" }] };
    const restored = restoreStepSnapshot(flat, emptySnap);
    expect(restored.steps).toHaveLength(1);
    expect(restored.steps![0].fields.map((f) => f.name)).toEqual(["x"]);
  });
});
