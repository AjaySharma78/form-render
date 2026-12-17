import { describe, expect, it } from "vitest";
import { validateSchema } from "../compile/validate";
import type { Field, FormSchema } from "../types";
import { BuilderError, ROOT, duplicateField, getField } from "./model";

const schema: FormSchema = {
  id: "dup",
  version: 1,
  layout: [["email", "phone"], ["qty"], ["contacts"]],
  sections: [{ id: "main", title: "Main", fields: ["email", "phone", "qty", "contacts"] }],
  fields: [
    {
      name: "email",
      type: "email",
      label: "Email",
      validation: { required: { message: "Required" } },
      visibleWhen: { field: "phone", notEmpty: true },
    },
    { name: "phone", type: "tel", mask: "(999) 999-9999" },
    { name: "qty", type: "number", effects: [{ when: { field: "qty", gt: 10 }, set: { phone: "" } }] },
    {
      name: "contacts",
      type: "array",
      item: {
        layout: [["cname", "kind"]],
        fields: [
          { name: "cname", type: "text" },
          { name: "kind", type: "radio", options: [{ value: "a", label: "A" }], visibleWhen: { field: "cname", notEmpty: true } },
        ],
      },
    },
  ],
};

const names = (s: FormSchema) => (s.fields ?? []).map((f) => f.name);
const without = ({ name: _n, ...rest }: Field) => rest;

describe("duplicateField", () => {
  it("puts a copy right after the original, with a new unique name and the same settings", () => {
    const out = duplicateField(schema, { loc: ROOT, index: 0 });
    expect(names(out)).toEqual(["email", "emailCopy", "phone", "qty", "contacts"]);
    const copy = getField(out, { loc: ROOT, index: 1 })!;
    expect(without(copy)).toEqual(without(schema.fields![0]!));
    validateSchema(out);
  });

  it("deep-copies: editing the copy does not touch the original", () => {
    const out = duplicateField(schema, { loc: ROOT, index: 3 });
    const copy = out.fields![4]!;
    expect(copy.item).not.toBe(schema.fields![3]!.item);
    expect(copy.item!.fields[1]!.options).not.toBe(schema.fields![3]!.item!.fields[1]!.options);
    expect(copy.item).toEqual(schema.fields![3]!.item);
  });

  it("does not change the input schema", () => {
    const before = JSON.stringify(schema);
    duplicateField(schema, { loc: ROOT, index: 0 });
    expect(JSON.stringify(schema)).toBe(before);
  });

  it("keeps names unique when duplicating again (and duplicating a copy)", () => {
    let out = duplicateField(schema, { loc: ROOT, index: 0 });
    out = duplicateField(out, { loc: ROOT, index: 0 });
    expect(names(out).slice(0, 3)).toEqual(["email", "emailCopy2", "emailCopy"]);
    out = duplicateField(out, { loc: ROOT, index: 2 });
    expect(names(out)).toContain("emailCopy3");
    validateSchema(out);
  });

  it("a self-reference follows the copy; references to other fields stay", () => {
    const out = duplicateField(schema, { loc: ROOT, index: 2 });
    const copy = out.fields![3]!;
    expect(copy.name).toBe("qtyCopy");
    expect(copy.effects).toEqual([{ when: { field: "qtyCopy", gt: 10 }, set: { phone: "" } }]);
    expect(out.fields![0]!.visibleWhen).toEqual({ field: "phone", notEmpty: true });
    expect(out.fields![2]).toBe(schema.fields![2]); // the original is untouched
    validateSchema(out);
  });

  it("adds the copy to an explicit layout (own row, right after) and to its section", () => {
    const out = duplicateField(schema, { loc: ROOT, index: 0 });
    expect(out.layout).toEqual([["email", "phone"], ["emailCopy"], ["qty"], ["contacts"]]);
    expect(out.sections![0]!.fields).toEqual(["email", "emailCopy", "phone", "qty", "contacts"]);
  });

  it("works inside array rows (names are unique per row scope) and updates the row layout", () => {
    const at = { loc: { arrays: [3] }, index: 0 };
    const out = duplicateField(schema, at);
    const row = out.fields![3]!.item!;
    expect(row.fields.map((f) => f.name)).toEqual(["cname", "cnameCopy", "kind"]);
    expect(row.layout).toEqual([["cname", "kind"], ["cnameCopy"]]);
    validateSchema(out);
  });

  it("works in steps, where names are unique across every step", () => {
    const stepped: FormSchema = {
      id: "s",
      version: 1,
      steps: [
        { id: "a", title: "A", fields: [{ name: "x", type: "text" }, { name: "xCopy", type: "text" }] },
        { id: "b", title: "B", fields: [{ name: "y", type: "text" }] },
      ],
    };
    const out = duplicateField(stepped, { loc: { step: 0, arrays: [] }, index: 0 });
    expect(out.steps![0]!.fields.map((f) => f.name)).toEqual(["x", "xCopy2", "xCopy"]);
    expect(out.steps![1]).toBe(stepped.steps![1]);
    validateSchema(out);
  });

  it("throws BuilderError when the field does not exist", () => {
    expect(() => duplicateField(schema, { loc: ROOT, index: 99 })).toThrow(BuilderError);
  });
});
