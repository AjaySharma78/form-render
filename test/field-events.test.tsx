import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { htmlComponents } from "../src/adapters/html";
import { FormRender } from "../src/components/FormRender";
import type { ComponentMap, FieldComponentProps, FormSchema } from "../src/types";

const schema: FormSchema = {
  id: "events",
  version: 1,
  fields: [
    { name: "name", type: "text", label: "Name", validation: { required: { message: "Name is required" } } },
    { name: "phone", type: "tel", label: "Phone", mask: "(999) 999-9999" },
    { name: "age", type: "number", label: "Age" },
    {
      name: "size",
      type: "select",
      label: "Size",
      options: [
        { value: 1, label: "Small" },
        { value: 2, label: "Large" },
      ],
    },
    { name: "safe", type: "yesno", label: "Safe?" },
    {
      name: "contacts",
      type: "array",
      label: "Contacts",
      sortable: true,
      defaultItems: 1,
      item: { fields: [{ name: "phone", type: "tel", label: "Contact phone" }] },
    },
  ],
};

function setup(extra: Partial<Parameters<typeof FormRender>[0]> = {}) {
  const onFieldChange = vi.fn();
  const onFieldBlur = vi.fn();
  const utils = render(
    <FormRender
      schema={schema}
      components={htmlComponents}
      onSubmit={vi.fn()}
      onFieldChange={onFieldChange}
      onFieldBlur={onFieldBlur}
      {...extra}
    />,
  );
  return { ...utils, onFieldChange, onFieldBlur, user: userEvent.setup() };
}
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1];

describe("onFieldChange", () => {
  it("is called after the person changes a field, with its name and value", async () => {
    const { user, onFieldChange } = setup();
    await user.type(screen.getByLabelText(/^Name/), "Ada");
    expect(onFieldChange).toHaveBeenCalledTimes(3);
    expect(last(onFieldChange)).toEqual(["name", "Ada"]);
  });

  it("gives the value with the mask removed", async () => {
    const { user, onFieldChange } = setup();
    await user.type(screen.getByLabelText("Phone"), "5551234567");
    expect(last(onFieldChange)).toEqual(["phone", "5551234567"]);
  });

  it("gives the value converted to the field's type", async () => {
    const { user, onFieldChange } = setup();
    await user.type(screen.getByLabelText("Age"), "42");
    expect(last(onFieldChange)).toEqual(["age", 42]);
    await user.clear(screen.getByLabelText("Age"));
    expect(last(onFieldChange)).toEqual(["age", undefined]);

    await user.selectOptions(screen.getByLabelText("Size"), "Large");
    expect(last(onFieldChange)).toEqual(["size", 2]);

    await user.click(screen.getAllByRole("radio", { name: "No" })[0]!);
    expect(last(onFieldChange)).toEqual(["safe", false]);
  });

  it("uses the full path inside array rows", async () => {
    const { user, onFieldChange } = setup();
    await user.type(screen.getByLabelText("Contact phone"), "7");
    expect(last(onFieldChange)).toEqual(["contacts.0.phone", "7"]);
  });

  it("adding, removing or moving a row calls it once with the array's name and the whole list", async () => {
    const { user, onFieldChange } = setup();
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(onFieldChange).toHaveBeenCalledTimes(1);
    expect(last(onFieldChange)).toEqual(["contacts", [{ phone: "" }, { phone: "" }]]);

    await user.type(screen.getAllByLabelText("Contact phone")[1]!, "9");
    onFieldChange.mockClear();
    await user.click(screen.getByRole("button", { name: "Move item 2 up" }));
    expect(onFieldChange).toHaveBeenCalledTimes(1);
    expect(last(onFieldChange)).toEqual(["contacts", [{ phone: "9" }, { phone: "" }]]);

    onFieldChange.mockClear();
    await user.click(screen.getByRole("button", { name: "Remove item 1" }));
    expect(onFieldChange).toHaveBeenCalledTimes(1);
    expect(last(onFieldChange)).toEqual(["contacts", [{ phone: "" }]]);
  });

  it("is not called on mount, for default values, or when the values prop changes", async () => {
    const onFieldChange = vi.fn();
    const onFieldBlur = vi.fn();
    const props = {
      schema,
      components: htmlComponents,
      onSubmit: vi.fn(),
      onFieldChange,
      onFieldBlur,
      defaultValues: { name: "Default" },
    };
    const { rerender } = render(<FormRender {...props} values={{ name: "First" }} />);
    rerender(<FormRender {...props} values={{ name: "Second", age: 3 }} />);
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveValue("Second"));
    expect(onFieldChange).not.toHaveBeenCalled();
    expect(onFieldBlur).not.toHaveBeenCalled();
  });

  it("is not called when a draft is restored", async () => {
    const persisted: FormSchema = { ...schema, id: "events-draft", settings: { persist: "local" } };
    localStorage.setItem(
      "form-render:events-draft",
      JSON.stringify({ __v: 1, values: { name: "From draft" } }),
    );
    const onFieldChange = vi.fn();
    render(
      <FormRender schema={persisted} components={htmlComponents} onSubmit={vi.fn()} onFieldChange={onFieldChange} />,
    );
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveValue("From draft"));
    expect(onFieldChange).not.toHaveBeenCalled();
    localStorage.clear();
  });
});

describe("onFieldBlur", () => {
  it("gives the name, the final value and the current error", async () => {
    const { user, onFieldBlur } = setup();
    const nameBlurs = () => onFieldBlur.mock.calls.filter((c) => c[0] === "name");
    await user.click(screen.getByLabelText(/^Name/));
    await user.tab();
    await waitFor(() => expect(nameBlurs()).toHaveLength(1));
    expect(nameBlurs()[0]).toEqual(["name", "", "Name is required"]);

    // (clicking back into Name blurs Phone, which Tab had focused)
    await user.type(screen.getByLabelText(/^Name/), "Ada");
    await user.tab();
    await waitFor(() => expect(nameBlurs()).toHaveLength(2));
    expect(nameBlurs()[1]).toEqual(["name", "Ada", undefined]);
  });

  it("gives the unmasked, converted value and the full row path", async () => {
    const { user, onFieldBlur } = setup();
    await user.type(screen.getByLabelText("Phone"), "5551234567");
    await user.tab();
    await waitFor(() => expect(last(onFieldBlur)?.[0]).toBe("phone"));
    expect(last(onFieldBlur)).toEqual(["phone", "5551234567", undefined]);

    await user.type(screen.getByLabelText("Age"), "7");
    await user.tab();
    await waitFor(() => expect(last(onFieldBlur)?.[0]).toBe("age"));
    expect(last(onFieldBlur)).toEqual(["age", 7, undefined]);

    await user.type(screen.getByLabelText("Contact phone"), "1");
    fireEvent.blur(screen.getByLabelText("Contact phone"));
    await waitFor(() => expect(last(onFieldBlur)?.[0]).toBe("contacts.0.phone"));
    expect(last(onFieldBlur)).toEqual(["contacts.0.phone", "1", undefined]);
  });
});

describe("onFieldBlur follows the form's validateOn", () => {
  it("with validateOn onSubmit, error stays undefined until the form was submitted", async () => {
    const onFieldBlur = vi.fn();
    const s: FormSchema = { ...schema, id: "events-submit", settings: { validateOn: "onSubmit" } };
    render(<FormRender schema={s} components={htmlComponents} onSubmit={vi.fn()} onFieldBlur={onFieldBlur} />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/^Name/));
    await user.tab();
    await waitFor(() => expect(onFieldBlur).toHaveBeenCalled());
    expect(onFieldBlur.mock.calls[0]).toEqual(["name", "", undefined]);

    await user.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByText("Name is required");
    onFieldBlur.mockClear();
    await user.click(screen.getByLabelText(/^Name/));
    await user.tab();
    await waitFor(() => expect(onFieldBlur.mock.calls.some((c) => c[0] === "name")).toBe(true));
    expect(onFieldBlur.mock.calls.find((c) => c[0] === "name")).toEqual(["name", "", "Name is required"]);
  });
});

describe("field events and re-renders", () => {
  const renders: Record<string, number> = {};
  function Counting(p: FieldComponentProps<string>) {
    renders[p.field.name] = (renders[p.field.name] ?? 0) + 1;
    return <input aria-label={String(p.field.label)} value={p.value ?? ""} onChange={(e) => p.onChange(e.target.value)} onBlur={p.onBlur} />;
  }
  const comps: ComponentMap = { ...htmlComponents, text: Counting as never };
  const simple: FormSchema = {
    id: "perf-events",
    version: 1,
    fields: [
      { name: "a", type: "text", label: "A" },
      { name: "b", type: "text", label: "B" },
    ],
  };
  beforeEach(() => {
    for (const k of Object.keys(renders)) delete renders[k];
  });

  it("new callback functions on each parent render do not re-render the fields, and the latest one is called", async () => {
    const seen: string[] = [];
    let bump: () => void = () => {};
    function Parent() {
      const [n, setN] = useState(0);
      bump = () => setN((x) => x + 1);
      return (
        <FormRender
          schema={simple}
          components={comps}
          onSubmit={() => {}}
          onFieldChange={(name, value) => seen.push(`${n}:${name}=${String(value)}`)}
          onFieldBlur={() => {}}
        />
      );
    }
    render(<Parent />);
    const before = { ...renders };
    act(() => bump());
    act(() => bump());
    expect(renders).toEqual(before);

    await userEvent.setup().type(screen.getByLabelText("A"), "x");
    expect(seen).toEqual(["2:a=x"]);
    expect(renders["b"]).toBe(before["b"]);
  });
});
