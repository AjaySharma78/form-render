import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { htmlComponents } from "../src/adapters/html";
import { buildDefaults } from "../src/compile/defaults";
import { compileZod } from "../src/compile/zod";
import { FormRender } from "../src/components/FormRender";
import { evaluateCondition, evaluateVisibility } from "../src/engine/condition";
import { diffSchemas } from "../src/engine/diff";
import { AI_SYSTEM_PROMPT } from "../src/ai/prompt";
import type { FormSchema } from "../src/types";
import official from "../schema.json";

const schema: FormSchema = {
  id: "yn",
  version: 1,
  fields: [
    {
      name: "q1",
      type: "yesno",
      label: "Is the site safe?",
      validation: { required: { message: "Please answer" } },
    },
    { name: "why", type: "text", label: "Why not?", visibleWhen: { field: "q1", is: false } },
    { name: "optional", type: "yesno", label: "Optional" },
  ],
};

describe("yesno — values and validation", () => {
  it("starts empty (not false)", () => {
    const d = buildDefaults(schema);
    expect(d.q1).toBeUndefined();
    expect("q1" in d).toBe(true);
  });

  it("required refuses empty and accepts both true and false", () => {
    const z = compileZod(schema);
    expect(z.safeParse({}).success).toBe(false);
    expect(z.safeParse({ q1: null }).success).toBe(false);
    expect(z.safeParse({ q1: false }).success).toBe(true);
    expect(z.safeParse({ q1: true }).success).toBe(true);
  });

  it("refuses non-boolean values", () => {
    const z = compileZod(schema);
    expect(z.safeParse({ q1: "yes" }).success).toBe(false);
    expect(z.safeParse({ q1: true, optional: 0 }).success).toBe(false);
  });

  it("an optional yesno may stay empty", () => {
    expect(compileZod(schema).safeParse({ q1: true, optional: undefined }).success).toBe(true);
    expect(compileZod(schema).safeParse({ q1: true, optional: null }).success).toBe(true);
  });

  it("conditions on false do not match an empty value", () => {
    for (const empty of [undefined, null]) {
      expect(evaluateCondition({ field: "q1", is: false }, { q1: empty })).toBe(false);
      expect(evaluateVisibility({ field: "q1", is: false }, { q1: empty })).toBe(false);
    }
    expect(evaluateCondition({ field: "q1", is: false }, { q1: false })).toBe(true);
    expect(evaluateCondition({ field: "q1", isEmpty: true }, {})).toBe(true);
  });
});

describe("yesno — html adapter", () => {
  function renderForm(onSubmit = vi.fn()) {
    render(<FormRender schema={schema} components={htmlComponents} onSubmit={onSubmit} />);
    return { onSubmit, user: userEvent.setup() };
  }

  it("renders a labelled radio group with Yes and No, nothing chosen", () => {
    renderForm();
    const group = screen.getByRole("radiogroup", { name: /Is the site safe\?/ });
    const yes = screen.getAllByRole("radio", { name: "Yes" })[0];
    const no = screen.getAllByRole("radio", { name: "No" })[0];
    expect(group).toContainElement(yes);
    expect(group).toContainElement(no);
    expect(yes).not.toBeChecked();
    expect(no).not.toBeChecked();
    expect(group).toHaveAttribute("aria-required", "true");
  });

  it("blocks submit when nothing is chosen, submits false when No is chosen", async () => {
    const { user, onSubmit } = renderForm();
    await user.click(screen.getByRole("button", { name: /submit/i }));
    expect(await screen.findByText("Please answer")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    const group = screen.getByRole("radiogroup", { name: /Is the site safe\?/ });
    await user.click(group.querySelectorAll("input")[1]);
    expect(await screen.findByLabelText("Why not?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /submit/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].q1).toBe(false);
  });

  it("supports the keyboard (arrow keys move the choice)", async () => {
    const { user } = renderForm();
    const group = screen.getByRole("radiogroup", { name: /Is the site safe\?/ });
    const [yes, no] = Array.from(group.querySelectorAll("input"));
    await user.click(yes);
    expect(yes).toBeChecked();
    await user.keyboard("{ArrowRight}");
    expect(no).toBeChecked();
    expect(no).toHaveFocus();
  });
});

describe("yesno — everywhere else", () => {
  it("is listed in schema.json", () => {
    const def = (official as { definitions: Record<string, { enum?: string[] }> }).definitions.ValueFieldType;
    expect(def.enum).toContain("yesno");
  });

  it("is in the AI prompt", () => {
    expect(AI_SYSTEM_PROMPT).toMatch(/\byesno\b/);
  });

  it("diffSchemas treats switch → yesno as the same value shape (risky, not breaking)", () => {
    const a: FormSchema = { id: "d", version: 1, fields: [{ name: "q", type: "switch" }] };
    const b: FormSchema = { id: "d", version: 2, fields: [{ name: "q", type: "yesno" }] };
    const r = diffSchemas(a, b);
    expect(r.findings.find((f) => f.path === "q")?.severity).toBe("risky");
    const c: FormSchema = { id: "d", version: 2, fields: [{ name: "q", type: "text" }] };
    expect(diffSchemas(b, c).findings.find((f) => f.path === "q")?.severity).toBe("breaking");
  });
});

describe("FormRender keeps rendering schemas that worked on 2.1.0", () => {
  it("does not throw on new rule-shape problems in development (warns instead)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const legacy = {
      id: "legacy",
      version: 1,
      fields: [{ name: "a", type: "text", label: "A", validation: { required: true } }],
    } as unknown as FormSchema;
    expect(() =>
      render(<FormRender schema={legacy} components={htmlComponents} onSubmit={() => {}} />),
    ).not.toThrow();
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toMatch(/required/);
    warn.mockRestore();
  });

  it("still throws on the problems it threw on before", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: FormSchema = {
      id: "dup",
      version: 1,
      fields: [
        { name: "a", type: "text" },
        { name: "a", type: "text" },
      ],
    };
    expect(() =>
      render(<FormRender schema={broken} components={htmlComponents} onSubmit={() => {}} />),
    ).toThrow(/Duplicate field name/);
    err.mockRestore();
  });
});

describe("yesno — coerceByType", () => {
  it("maps string answers from adapters to booleans, and a cleared answer to empty", async () => {
    const { coerceByType } = await import("../src/engine/coerce");
    const f = { name: "q", type: "yesno" };
    expect(coerceByType(f, "true")).toBe(true);
    expect(coerceByType(f, "false")).toBe(false);
    expect(coerceByType(f, true)).toBe(true);
    expect(coerceByType(f, false)).toBe(false);
    expect(coerceByType(f, "")).toBeNull();
  });
});
