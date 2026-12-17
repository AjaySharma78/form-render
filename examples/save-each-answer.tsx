/**
 * Save each answer as it is given (onFieldChange / onFieldBlur) — the README's
 * "Saving each answer as it is given" example, kept here so it typechecks.
 */
import { useRef } from "react";
import { htmlComponents } from "../src/adapters/html";
import { FormRender } from "../src/components/FormRender";
import type { FormSchema } from "../src/types";

export function InspectionForm({ schema, inspectionId }: { schema: FormSchema; inspectionId: string }) {
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const save = (name: string, value: unknown) =>
    fetch(`/api/inspections/${inspectionId}/answers/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
    });

  return (
    <FormRender
      schema={schema}
      components={htmlComponents}
      // typing calls this on every key: save once the person pauses
      onFieldChange={(name, value) => {
        clearTimeout(pending.current.get(name));
        pending.current.set(name, setTimeout(() => save(name, value), 600));
      }}
      // leaving the field saves straight away (and cancels the pending save)
      onFieldBlur={(name, value, error) => {
        clearTimeout(pending.current.get(name));
        pending.current.delete(name);
        if (!error) void save(name, value);
      }}
      onSubmit={() => {
        void fetch(`/api/inspections/${inspectionId}/complete`, { method: "POST" });
      }}
    />
  );
}
