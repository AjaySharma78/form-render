import { describe, expect, it } from "vitest";
import { compileZod } from "../src/compile/zod";
import type { FormSchema } from "../src/types";

const opts = [
  { value: "good", label: "Good" },
  { value: 2, label: "Two" },
];

function schemaWith(strict: boolean | undefined): FormSchema {
  return {
    id: "strict",
    version: 1,
    settings: strict === undefined ? undefined : { strictOptions: strict },
    fields: [
      { name: "rating", type: "select", options: [{ value: "Good", label: "Good" }] },
      { name: "pick", type: "radio", options: opts },
      { name: "tags", type: "multiselect", options: opts },
      { name: "multi", type: "select", multiple: true, options: opts },
      { name: "remote", type: "select", optionsSource: { loader: "cities" } },
      { name: "show", type: "checkbox" },
      {
        name: "hiddenPick",
        type: "select",
        options: opts,
        visibleWhen: { field: "show", is: true },
      },
      {
        name: "rows",
        type: "array",
        item: { fields: [{ name: "kind", type: "radio", options: opts }] },
      },
    ],
  };
}

const ok = (s: FormSchema, v: Record<string, unknown>) => compileZod(s).safeParse(v).success;
const paths = (s: FormSchema, v: Record<string, unknown>) => {
  const r = compileZod(s).safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
};

describe("settings.strictOptions", () => {
  it("refuses a select value that is not a declared option", () => {
    expect(ok(schemaWith(true), { rating: "Banana" })).toBe(false);
    expect(paths(schemaWith(true), { rating: "Banana" })).toEqual(["rating"]);
  });

  it("accepts declared values (string and number)", () => {
    expect(ok(schemaWith(true), { rating: "Good", pick: 2, tags: ["good", 2], multi: [2] })).toBe(true);
  });

  it("still accepts an undeclared value when strictOptions is off or absent (2.1.0 behavior)", () => {
    expect(ok(schemaWith(undefined), { rating: "Banana", pick: "x", tags: ["y"] })).toBe(true);
    expect(ok(schemaWith(false), { rating: "Banana", pick: "x", tags: ["y"] })).toBe(true);
  });

  it("applies to radio, multiselect and select+multiple", () => {
    expect(paths(schemaWith(true), { pick: "nope" })).toEqual(["pick"]);
    expect(paths(schemaWith(true), { tags: ["good", "nope"] })).toEqual(["tags"]);
    expect(paths(schemaWith(true), { multi: ["nope"] })).toEqual(["multi"]);
  });

  it("applies inside array rows", () => {
    expect(paths(schemaWith(true), { rows: [{ kind: "good" }, { kind: "nope" }] })).toEqual(["rows.1.kind"]);
  });

  it("skips fields with optionsSource", () => {
    expect(ok(schemaWith(true), { remote: "anything" })).toBe(true);
  });

  it("does not block on a hidden field", () => {
    expect(ok(schemaWith(true), { show: false, hiddenPick: "nope" })).toBe(true);
    expect(paths(schemaWith(true), { show: true, hiddenPick: "nope" })).toEqual(["hiddenPick"]);
  });

  it("empty values are not checked (required handles those)", () => {
    expect(ok(schemaWith(true), { rating: "", tags: [] })).toBe(true);
  });
});
