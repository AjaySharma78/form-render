import { describe, expect, it } from "vitest";
import { compileZod } from "../src/compile/zod";
import type { FormSchema } from "../src/types";

const schema: FormSchema = {
  id: "custom",
  version: 1,
  fields: [
    { name: "photo", type: "photo" },
    { name: "photos", type: "photo", validation: { required: { message: "Add a photo" } } },
    {
      name: "gallery",
      type: "photo",
      validation: {
        minItems: { value: 2, message: "min" },
        maxItems: { value: 3, message: "max" },
      },
    },
    {
      name: "code",
      type: "barcode",
      validation: {
        minLength: { value: 3, message: "short" },
        pattern: { value: "^[0-9]+$", message: "digits" },
      },
    },
  ],
};

const z = compileZod(schema);
const messages = (v: Record<string, unknown>) => {
  const r = z.safeParse({ photos: ["a"], ...v });
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("custom (unknown) field types", () => {
  it("accept a list value", () => {
    expect(z.safeParse({ photo: ["id1", "id2"], photos: ["a"] }).success).toBe(true);
  });

  it("accept objects, numbers and booleans", () => {
    expect(messages({ photo: { id: 1 } })).toEqual([]);
    expect(messages({ photo: 42 })).toEqual([]);
    expect(messages({ photo: true })).toEqual([]);
  });

  it("required refuses an empty list and an empty value", () => {
    expect(messages({ photos: [] })).toEqual(["Add a photo"]);
    expect(messages({ photos: undefined })).toEqual(["Add a photo"]);
    expect(messages({ photos: "" })).toEqual(["Add a photo"]);
  });

  it("minItems / maxItems apply when the value is a list", () => {
    expect(messages({ gallery: ["a"] })).toEqual(["min"]);
    expect(messages({ gallery: ["a", "b", "c", "d"] })).toEqual(["max"]);
    expect(messages({ gallery: ["a", "b"] })).toEqual([]);
  });

  it("text rules apply when the value is text", () => {
    expect(messages({ code: "12" })).toContain("short");
    expect(messages({ code: "abcd" })).toEqual(["digits"]);
    expect(messages({ code: "1234" })).toEqual([]);
    // an empty optional custom text value is fine
    expect(messages({ code: "" })).toEqual([]);
  });

  it("known text types still refuse non-text", () => {
    const s = compileZod({ id: "t", version: 1, fields: [{ name: "a", type: "text" }] });
    expect(s.safeParse({ a: ["x"] }).success).toBe(false);
  });
});
