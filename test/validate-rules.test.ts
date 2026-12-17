import { describe, expect, it } from "vitest";
import { validateSchema } from "../src/compile/validate";
import type { Field, FormSchema } from "../src/types";

/** Problems validateSchema reports for the given fields (empty = valid). */
function problems(fields: Field[]): string[] {
  try {
    validateSchema({ id: "v", version: 1, fields } as FormSchema);
    return [];
  } catch (e) {
    return (e as Error).message.split("\n - ").slice(1);
  }
}
const bad = (f: unknown) => problems([f as Field]);

describe("validateSchema — validation rules", () => {
  it("min: 0 (not { value, message }) is an error", () => {
    const p = bad({ name: "n", type: "number", validation: { min: 0 } });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/"n".*validation\.min/);
  });

  it("an invalid pattern is an error", () => {
    const p = bad({ name: "s", type: "text", validation: { pattern: { value: "(", message: "x" } } });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/pattern/);
  });

  it("required / email / url must be { message }", () => {
    expect(bad({ name: "a", type: "text", validation: { required: true } })[0]).toMatch(/required/);
    expect(bad({ name: "a", type: "email", validation: { email: "x" } })[0]).toMatch(/email/);
    expect(bad({ name: "a", type: "url", validation: { url: {} } })[0]).toMatch(/url/);
  });

  it("a rule without message is an error", () => {
    expect(bad({ name: "a", type: "text", validation: { minLength: { value: 2 } } })[0]).toMatch(/minLength/);
  });

  it("number rules need a finite number", () => {
    expect(bad({ name: "a", type: "text", validation: { minLength: { value: "2", message: "m" } } })).toHaveLength(1);
    expect(bad({ name: "a", type: "number", validation: { max: { value: Infinity, message: "m" } } })).toHaveLength(1);
    expect(bad({ name: "a", type: "number", validation: { max: { value: "abc", message: "m" } } })).toHaveLength(1);
    expect(bad({ name: "a", type: "multiselect", options: [{ value: 1, label: "1" }], validation: { maxItems: { value: null, message: "m" } } })).toHaveLength(1);
  });

  it("keeps text values for min/max where the types allow them", () => {
    expect(bad({ name: "d", type: "date", validation: { min: { value: "2024-01-01", message: "m" }, max: { value: "2024-12-31", message: "m" } } })).toEqual([]);
    // 2.1.0 coerced numeric strings with Number() — keep accepting them
    expect(bad({ name: "n", type: "number", validation: { min: { value: "1", message: "m" } } })).toEqual([]);
  });

  it("min above max, minLength above maxLength, minItems above maxItems", () => {
    expect(bad({ name: "a", type: "number", validation: { min: { value: 5, message: "m" }, max: { value: 1, message: "m" } } })[0]).toMatch(/min.*max/);
    expect(bad({ name: "a", type: "text", validation: { minLength: { value: 5, message: "m" }, maxLength: { value: 1, message: "m" } } })[0]).toMatch(/minLength.*maxLength/);
    expect(bad({ name: "a", type: "array", item: { fields: [{ name: "x", type: "text" }] }, validation: { minItems: { value: 3, message: "m" }, maxItems: { value: 1, message: "m" } } })[0]).toMatch(/minItems.*maxItems/);
    expect(bad({ name: "d", type: "date", validation: { min: { value: "2025-01-01", message: "m" }, max: { value: "2024-01-01", message: "m" } } })[0]).toMatch(/min.*max/);
  });

  it("choice fields need options or optionsSource", () => {
    expect(bad({ name: "a", type: "select" })[0]).toMatch(/options/);
    expect(bad({ name: "a", type: "radio", options: [] })[0]).toMatch(/options/);
    expect(bad({ name: "a", type: "multiselect" })[0]).toMatch(/options/);
    expect(bad({ name: "a", type: "select", optionsSource: { loader: "x" } })).toEqual([]);
  });

  it("duplicate option values are an error", () => {
    const p = bad({ name: "a", type: "radio", options: [{ value: "x", label: "X" }, { value: "x", label: "Y" }] });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/duplicate option value "x"/i);
  });

  it("collects every problem together, also inside array rows", () => {
    const p = problems([
      { name: "n", type: "number", validation: { min: 0 } } as unknown as Field,
      {
        name: "rows",
        type: "array",
        item: {
          fields: [
            { name: "s", type: "text", validation: { pattern: { value: "(", message: "x" } } },
            { name: "c", type: "select" },
          ],
        },
      },
    ]);
    expect(p).toHaveLength(3);
    expect(p.join("\n")).toMatch(/rows\.s/);
    expect(p.join("\n")).toMatch(/rows\.c/);
  });

  it("a correct schema still passes", () => {
    expect(
      problems([
        { name: "n", type: "number", validation: { required: { message: "r" }, min: { value: 0, message: "m" }, max: { value: 10, message: "m" } } },
        { name: "s", type: "text", validation: { pattern: { value: "^a+$", message: "p" }, minLength: { value: 1, message: "m" } } },
        { name: "c", type: "select", options: [{ value: 1, label: "1" }, { value: "1b", label: "1b" }] },
        { name: "f", type: "file", validation: { maxSize: { value: 2, message: "m" }, fileTypes: { value: [".pdf"], message: "m" } } },
      ]),
    ).toEqual([]);
  });
});
