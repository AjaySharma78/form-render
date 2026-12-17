// Runtime check: load the built entry with no React in node_modules.
const format = process.argv[2];
const core =
  format === "cjs"
    ? (await import("node:module")).createRequire(import.meta.url)("schema-form-engine/core")
    : await import("schema-form-engine/core");

for (const name of ["react", "react-dom", "react-hook-form", "@hookform/resolvers"]) {
  try {
    import.meta.resolve(name);
    console.error(`✖ ${name} is resolvable — the harness must not have it`);
    process.exit(1);
  } catch {}
}

const schema = {
  id: "inspection",
  version: 1,
  settings: { strictOptions: true },
  fields: [
    { name: "safe", type: "yesno", validation: { required: { message: "Answer" } } },
    { name: "rating", type: "select", options: [{ value: "good", label: "Good" }] },
  ],
};
core.validateSchema(schema);
const z = core.compileZod(schema);
const results = [
  z.safeParse({ safe: false, rating: "good" }).success === true,
  z.safeParse({ rating: "good" }).success === false,
  z.safeParse({ safe: true, rating: "Banana" }).success === false,
];
if (results.some((ok) => !ok)) {
  console.error(`✖ ${format}: unexpected validation results`, results);
  process.exit(1);
}
console.log(`✔ ${format}: core validated a form with no React installed`);
