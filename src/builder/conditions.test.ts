import { describe, expect, it } from "vitest";
import type { Condition, Visibility } from "../types";
import {
  addCondition,
  buildCondition,
  changeOperator,
  classify,
  getNode,
  isFieldRefOperand,
  operatorKeyOf,
  removeCondition,
  setNode,
  toggleOperand,
  unwrapGroup,
  updateCondition,
  wrapInGroup,
} from "./conditions";

const email: Condition = { field: "plan", is: "pro" };
const age: Condition = { field: "age", gt: 18 };
const country: Condition = { field: "country", in: ["US", "CA"] };

describe("addCondition — no spurious wrap", () => {
  it("the first condition on an empty tree becomes the tree itself", () => {
    expect(addCondition(undefined, [], email)).toEqual(email);
  });

  it("adding to an existing group appends a sibling", () => {
    const root: Visibility = { all: [email] };
    expect(addCondition(root, [], age)).toEqual({ all: [email, age] });
  });

  it("adding directly onto a bare leaf (not a group) throws — must wrap first", () => {
    expect(() => addCondition(email, [], age)).toThrow(/wrap/i);
  });

  it("adding into a nested group by path", () => {
    const root: Visibility = { all: [email, { any: [age] }] };
    const next = addCondition(root, [1], country);
    expect(next).toEqual({ all: [email, { any: [age, country] }] });
  });
});

describe("removeCondition + auto-collapse", () => {
  it("removing the root clears the whole tree", () => {
    expect(removeCondition({ all: [email, age] }, [])).toBeUndefined();
  });

  it("removing down to one sibling collapses the group away", () => {
    const root: Visibility = { all: [email, age] };
    expect(removeCondition(root, [0])).toEqual(age);
  });

  it("removing down to zero children collapses to undefined", () => {
    expect(removeCondition({ all: [email] }, [0])).toBeUndefined();
  });

  it("removing a leaf inside a nested group collapses only that nested group", () => {
    const root: Visibility = { all: [email, { any: [age, country] }] };
    const next = removeCondition(root, [1, 0]);
    expect(next).toEqual({ all: [email, country] });
  });

  it("removing the second-to-last item from a 3-sibling group keeps the group (no collapse at 2)", () => {
    const root: Visibility = { all: [email, age, country] };
    expect(removeCondition(root, [1])).toEqual({ all: [email, country] });
  });
});

describe("updateCondition / setNode — plain replace never collapses", () => {
  it("replacing the sole child of a freshly-wrapped group keeps the wrapper", () => {
    const wrapped = wrapInGroup(email, [], "all"); // {all:[email]} — valid transient single-child state
    const replaced = updateCondition(wrapped, [0], age);
    expect(replaced).toEqual({ all: [age] });
  });

  it("getNode resolves nested paths; out-of-range returns undefined", () => {
    const root: Visibility = { all: [email, { any: [age, country] }] };
    expect(getNode(root, [1, 1])).toEqual(country);
    expect(getNode(root, [1, 5])).toBeUndefined();
    expect(getNode(root, [5])).toBeUndefined();
  });

  it("setNode on a root leaf (path []) replaces the whole tree", () => {
    expect(setNode(email, [], age)).toEqual(age);
  });
});

describe("wrapInGroup / unwrapGroup — inverses", () => {
  it("wrap then unwrap a root leaf round-trips", () => {
    const wrapped = wrapInGroup(email, [], "any");
    expect(wrapped).toEqual({ any: [email] });
    expect(unwrapGroup(wrapped, [])).toEqual(email);
  });

  it("wrap then unwrap a nested leaf round-trips", () => {
    const root: Visibility = { all: [email, age] };
    const wrapped = wrapInGroup(root, [1], "any");
    expect(wrapped).toEqual({ all: [email, { any: [age] }] });
    expect(unwrapGroup(wrapped, [1])).toEqual(root);
  });

  it("unwrap refuses a group with more than one child", () => {
    expect(() => unwrapGroup({ all: [email, age] }, [])).toThrow(/exactly one/i);
  });

  it("unwrap refuses a non-group", () => {
    expect(() => unwrapGroup(email, [])).toThrow(/not a group/i);
  });
});

describe("operators — every kind builds and round-trips through classify/operatorKeyOf", () => {
  const cases: [string, Condition][] = [
    ["is", { field: "f", is: "x" }],
    ["not", { field: "f", not: "x" }],
    ["in", { field: "f", in: ["a", "b"] }],
    ["gt", { field: "f", gt: 1 }],
    ["lt", { field: "f", lt: 1 }],
    ["gte", { field: "f", gte: 1 }],
    ["lte", { field: "f", lte: 1 }],
    ["notEmpty", { field: "f", notEmpty: true }],
    ["isEmpty", { field: "f", isEmpty: true }],
    ["matches", { field: "f", matches: "^a" }],
    ["contains", { field: "f", contains: "x" }],
    ["containsAny", { field: "f", containsAny: ["x", "y"] }],
  ];
  for (const [op, cond] of cases) {
    it(`${op} builds via buildCondition and is classified as a leaf`, () => {
      expect(operatorKeyOf(cond)).toBe(op);
      expect(classify(cond)).toEqual({ kind: "leaf", condition: cond });
      const built = buildCondition("f", op as never, (cond as Record<string, unknown>)[op]);
      expect(built).toEqual(cond);
    });
  }

  it("classify recognizes all/any groups", () => {
    expect(classify({ all: [email] })).toEqual({ kind: "all", children: [email] });
    expect(classify({ any: [email] })).toEqual({ kind: "any", children: [email] });
  });

  it("changeOperator rebuilds the leaf, discarding the old operand", () => {
    const root: Visibility = { all: [age] };
    const next = changeOperator(root, [0], "age", "lt", 5);
    expect(next).toEqual({ all: [{ field: "age", lt: 5 }] });
  });
});

describe("field-ref operand toggling", () => {
  it("gt/lt/gte/lte/is/not accept a $field operand", () => {
    expect(toggleOperand(age, "field", 18, "minAge")).toEqual({ field: "age", gt: { $field: "minAge" } });
    expect(isFieldRefOperand({ field: "age", gt: { $field: "minAge" } })).toBe(true);
    expect(isFieldRefOperand(age)).toBe(false);
  });

  it("toggling back to literal restores a plain value", () => {
    const ref: Condition = { field: "age", gt: { $field: "minAge" } };
    expect(toggleOperand(ref, "literal", 21, "minAge")).toEqual({ field: "age", gt: 21 });
  });

  it("operators without field-ref support are untouched by toggleOperand", () => {
    expect(toggleOperand(country, "field", ["US"], "allowedCountries")).toEqual(country);
  });
});

describe("row-vs-root field references (the editor is expected to emit these verbatim)", () => {
  it("a bare field name and a $.-prefixed root reference are just strings the tree doesn't interpret", () => {
    const rowCond: Condition = { field: "amount", gt: 0 }; // sibling ref inside an array row
    const rootRefCond: Condition = { field: "amount", gt: { $field: "$.taxRate" } }; // escapes to root
    expect(getNode(rowCond, [])).toEqual(rowCond);
    expect((rootRefCond as { gt: { $field: string } }).gt.$field).toBe("$.taxRate");
  });
});
