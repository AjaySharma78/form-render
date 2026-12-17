/**
 * Some react-hook-form versions could return nothing (or a rejecting promise)
 * from the Controller's field.onBlur. onFieldBlur must still be called with
 * the name and value, and nothing may crash.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ blurReturns: "nothing" as "nothing" | "rejection" }));

vi.mock("react-hook-form", async (importOriginal) => {
  const rhf = await importOriginal<typeof import("react-hook-form")>();
  const Controller = ((props: Parameters<typeof rhf.Controller>[0]) => (
    <rhf.Controller
      {...props}
      render={(arg) =>
        props.render({
          ...arg,
          field: {
            ...arg.field,
            onBlur: (() => {
              void (arg.field.onBlur as () => unknown)();
              return mode.blurReturns === "nothing" ? undefined : Promise.reject(new Error("x"));
            }) as typeof arg.field.onBlur,
          },
        })
      }
    />
  )) as typeof rhf.Controller;
  return { ...rhf, Controller };
});

const { FormRender } = await import("../src/components/FormRender");
const { htmlComponents } = await import("../src/adapters/html");

const schema = {
  id: "no-promise",
  version: 1,
  fields: [{ name: "age", type: "number", label: "Age" }],
};

describe("onFieldBlur when field.onBlur returns no promise", () => {
  for (const kind of ["nothing", "rejection"] as const) {
    it(`still reports name and value (field.onBlur returns ${kind})`, async () => {
      mode.blurReturns = kind;
      const onFieldBlur = vi.fn();
      const errors = vi.spyOn(console, "error");
      render(<FormRender schema={schema} components={htmlComponents} onSubmit={vi.fn()} onFieldBlur={onFieldBlur} />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("Age"), "5");
      await user.tab();
      await waitFor(() => expect(onFieldBlur).toHaveBeenCalledTimes(1));
      expect(onFieldBlur.mock.calls[0]?.slice(0, 2)).toEqual(["age", 5]);
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });
  }
});
