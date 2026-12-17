// A server that checks a form and one saved answer, with no React installed.
import {
  buildDefaults,
  compileZod,
  diffSchemas,
  evaluateVisibility,
  validateSchema,
  type FormSchema,
  type FormValues,
} from "schema-form-engine/core";

export function check(schema: FormSchema, answers: FormValues): string[] {
  validateSchema(schema);
  const result = compileZod(schema).safeParse({ ...buildDefaults(schema), ...answers });
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

const schema: FormSchema = {
  id: "inspection",
  version: 1,
  settings: { strictOptions: true },
  fields: [
    { name: "safe", type: "yesno", validation: { required: { message: "Answer" } } },
    { name: "why", type: "text", visibleWhen: { field: "safe", is: false } },
  ],
};
const problems: string[] = check(schema, { safe: false });
const visible: boolean = evaluateVisibility({ field: "safe", is: false }, { safe: false });
const breaking: number = diffSchemas(schema, schema).counts.breaking;
void problems;
void visible;
void breaking;
