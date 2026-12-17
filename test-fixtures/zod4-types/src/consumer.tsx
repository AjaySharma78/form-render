/**
 * A consumer app on Zod 4 + React 19 + @hookform/resolvers 7. Compiled against
 * the published declarations (node_modules/schema-form-engine → ../../dist)
 * with skipLibCheck off: any declaration that names a type Zod 4 lacks (such
 * as ZodEffects) fails here.
 */
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  FormRender,
  compileZod,
  defineSchema,
  validateSchema,
  type CompiledSchema,
  type FormValues,
  type InferValues,
} from "schema-form-engine";
import { htmlComponents } from "schema-form-engine/adapters/html";

const schema = defineSchema({
  id: "inspection",
  version: 1,
  settings: { strictOptions: true },
  fields: [
    { name: "safe", type: "yesno", label: "Is the site safe?", validation: { required: { message: "Answer" } } },
    { name: "rating", type: "select", options: [{ value: "good", label: "Good" }] },
    { name: "photos", type: "photo" },
  ],
});

validateSchema(schema);

// compileZod's declared return type is a Zod 4 ZodType
const compiled: CompiledSchema = compileZod(schema);
const asZod: z.ZodType = compiled;
void asZod;

const result = compiled.safeParse({ safe: false });
if (result.success) {
  const data: FormValues = result.data;
  void data;
} else {
  const issues: readonly z.core.$ZodIssue[] = result.error.issues;
  void issues;
}

// it plugs into react-hook-form through @hookform/resolvers 7
export function CustomForm() {
  const form = useForm<FormValues>({ resolver: zodResolver(compiled) });
  return <form onSubmit={form.handleSubmit(() => {})} />;
}

type Values = InferValues<typeof schema>;
const values: Values = { safe: false, rating: "good" };

export function App() {
  return (
    <FormRender
      schema={schema}
      components={htmlComponents}
      values={values}
      onSubmit={(v) => {
        const safe: boolean = v.safe;
        void safe;
      }}
    />
  );
}
