# Changelog

## 2.2.0 (unreleased)

> **Apps that use `FormRender` must list `react`, `react-dom`,
> `react-hook-form` and `@hookform/resolvers` in their own dependencies.**
> These are now optional peer dependencies, so npm 7+ no longer installs them
> automatically. An app that relied on that auto-install fails to build with
> "Cannot find module 'react-hook-form'" (or similar) until it adds them:
> `npm i react react-dom react-hook-form @hookform/resolvers`.
> `zod` stays a required peer. This lets a server that only uses
> `schema-form-engine/core` install just `zod`.

### Changed
- `react`, `react-dom`, `react-hook-form` and `@hookform/resolvers` are marked
  optional in `peerDependenciesMeta` (see the note above).

### Added
- **`onFieldChange(name, value)` and `onFieldBlur(name, value, error)`** props
  on `FormRender`, to save each answer as it is given. Values are final (mask
  removed, type converted); row fields report their full path
  (`contacts.0.phone`); adding, removing or moving a row reports the array
  once with the whole list; `error` is the message the field shows after its
  blur validation (tested on react-hook-form 7.45.0, 7.81.0 and 7.93.0; if a
  version's blur handler returned no promise, or it rejected, `onFieldBlur`
  would still fire with the name and value). Values written by computed fields
  or effects are not reported, and answers saved for questions that later
  become hidden stay saved: see the README. Not called on mount, for defaults, for `values` changes,
  draft restores or engine-written values. The callbacks reach fields through
  a stable dispatcher, so new functions on each render re-render nothing.
  `onSubmit` stays required.
- **`schema-form-engine/core`**: a React-free entry (ESM, CJS, types, no
  `"use client"`) with `compileZod`, `validateSchema`, `buildDefaults`,
  `emptyRowFor`, `getSteps`, `allFields`, `diffSchemas`, the condition helpers,
  `getPath`/`setPath`, `coerceByType`, `applyMask`/`stripMask`, `defineSchema`
  and the types, so a server can check forms and answers without React. A test
  walks the built files and every chunk they import and fails on any import of
  `react`, `react-dom`, `react-hook-form` or `@hookform/resolvers`, and
  `npm run check:core-node` runs it in a folder where only `zod` is installed.
  The main entry exports the same names as before.
- **`schema-form-engine/builder`**: the visual builder's logic, moved from the
  docs site and published without React (ESM, CJS, types): field ops
  (add / update / move / rename with reference cascade / remove with pruning),
  step ops, single ⇄ multi-step snapshots, condition-tree ops, serialization
  and undo history. New: `duplicateField(schema, at)` puts a deep copy right
  after the original with a new unique name (`emailCopy`, `emailCopy2`, …),
  re-points self-references to the copy and adds it to an explicit layout or
  section that lists the original. Same React-import test as `core`.
- CI builds before testing, so the tests that read `dist/` (CLI, MCP over
  stdio, entry checks) run instead of being skipped.
- **`yesno` field type**: a Yes/No question whose value is `true`, `false` or
  empty (unanswered). It starts empty; `required` refuses empty and accepts both
  answers; conditions such as `{ "is": false }` never match an unanswered
  question. Rendered as a two-choice radio group by the html adapter and every
  template (shadcn, MUI, antd, Chakra, Mantine). Typed by `InferValues` as
  `boolean`, listed in `schema.json`, the AI prompt and the MCP reference, and
  treated by `diffSchemas` as the same value shape as `switch`/`checkbox`.
  `switch` and `checkbox` are unchanged.
- **`settings.strictOptions`**: refuse `select`/`radio`/`multiselect` values
  that are not a declared option (also in array rows; fields with
  `optionsSource` and hidden fields are skipped). Off by default.
- **`FieldComponentProps.required`**: field components now receive whether the
  field is currently required (for `aria-required`). Optional, additive.
- **`CompiledSchema`** type export: the declared return type of `compileZod`.
- CI runs typecheck, tests, build and the adapter check against React 18 +
  Zod 3.25 + `@hookform/resolvers` 5 and React 19 + Zod 4 +
  `@hookform/resolvers` 7, and `npm run check:zod4-types` typechecks the built
  declarations with Zod 4 and `skipLibCheck: false`.
- **Chakra UI v3 adapter** (`form-render add chakra`): full slot set — controls,
  FieldWrapper, clickable Stepper, ArrayField/ArrayItem, Review. Native date
  inputs (Chakra ships no picker; header comment covers swapping one in).
- **Mantine v8 adapter** (`form-render add mantine`): full slot set with
  `@mantine/dates` date/datetime/month/time pickers and Mantine Stepper.
- **Adapter compile harness** (`npm run check:adapters`, runs in release CI):
  every bundled template is typechecked against its REAL UI library
  (@chakra-ui/react 3, @mantine/core 8, @mui/material, antd) and the built
  engine — templates can no longer drift out of compilability.
- `docs/adapters.md` parity matrix (the acceptance contract for adapters) and
  `docs/react-native.md` (RN investigation: headless render mode targeted at v3).

### Fixed
- **Custom field types accept any value.** An unknown `type` compiled to
  `z.string()`, so a custom `photo` field holding `["id1", "id2"]` was refused.
  Now any value passes; `required` still applies (an empty list is empty),
  `minItems`/`maxItems` apply to lists and text rules to text.
- **`validateSchema` reports broken validation rules** instead of letting them
  fail later: rules that are not `{ value, message }` (e.g. `"min": 0`, which
  made every number fail with `expected number to be <=NaN`), `required`/`email`/
  `url` that are not `{ message }`, non-finite number values, a `pattern` that
  does not compile, `min` > `max` (and `minLength`/`minItems` likewise), choice
  fields without `options` or `optionsSource`, and duplicate option values. In
  development `<FormRender>` logs these with `console.warn` rather than
  throwing, so forms that rendered on 2.1.0 keep rendering. Note that
  `form-render validate`, the MCP `validate_form_schema` tool and
  `generateFormSchema` now reject such schemas.
- **Zod 4 types**: `compileZod`'s published declaration mentioned
  `z.ZodEffects`, which Zod 4 removed. It now returns
  `CompiledSchema = z.ZodType<FormValues, any, any>`, which exists in Zod 3.25
  and Zod 4 and is accepted by `zodResolver` under both. Code that called
  Zod 3 `ZodEffects`-only methods (e.g. `.innerType()`) on the result needs a cast.
- React 19 types: `useRef` calls pass an explicit initial value.
- shadcn template: `toAccept` now takes `readonly string[]` (matches
  `Field.accept`) — caught by the new harness.

## 2.1.0 (unreleased)

### Added
- **MCP server** (`schema-form-engine/mcp` + `form-render mcp`): serve the engine
  to Claude Code / Cursor / any Model Context Protocol client over stdio. Tools:
  `validate_form_schema`, `get_schema_reference`, `list_field_types` (offline) and
  `generate_form_schema` (description and/or screenshot, provider key from env).
  `@modelcontextprotocol/sdk` is an optional peer dependency, lazy-imported.
- **Schema diffing**: `diffSchemas(a, b, { strict? })` exported from the root, and
  `form-render diff <old> <new>` with `--json`, `--strict`, `--verbose`,
  `--allow-invalid`, `--fail-on breaking|risky`. Findings are classified
  breaking / risky / cosmetic by impact on existing payloads, with a rename
  heuristic, array/step awareness, and deterministic CI-friendly output
  (exit 0/1/2).

## 2.0.1 (2026-07-15)

- Ship `MIGRATION.md` and `CHANGELOG.md` inside the npm package (the README
  linked to them, but they were missing from the tarball).
- Releases are now published from CI with npm provenance.

## 2.0.0 (2026-07-15)

The "describe it, don't build it" release. Full migration details: [MIGRATION.md](./MIGRATION.md).

### Added
- **Repeatable groups**: `type: "array"` + `item.fields`, add/remove/reorder,
  `validation.minItems`/`maxItems`, row-relative conditions (`$.` escapes to root),
  nesting to 3 levels, `ArrayField`/`ArrayItem` slots.
- **Computed fields & reactions**: `computed: { formula, inputs }` + `formulas` prop
  (per-row in arrays, whole-array inputs for totals); `effects: [{ when, set }]`;
  dev-time cycle detection.
- **Typed values**: `defineSchema`, `InferValues<typeof schema>`, `FormRender<TValues>`.
- **Async validation v2**: results survive sync re-validation, are re-checked at
  submit (blocking), expose `validating` (gates the submit button).
- **Condition operators**: `isEmpty`, `matches`, `contains`, `containsAny`, and
  field-to-field comparison `{ "$field": "other" }`.
- **Custom cross-field rules**: `{ type: "custom", validator }` + `validators` prop.
- **Uploads**: `uploaders` prop + `field.upload` — upload on selection with per-file
  progress, submit gating, automatic File→URL swap in the payload.
- **Wizard**: `onStepChange`, controlled `step`/`onStepRequest`, clickable stepper,
  `review: true` summary steps (new `Review` slot), focus management on step change.
- **Input masks** (`9`/`a`/`*` tokens), `tooltip` rendering, `settings.columns`,
  `settings.hiddenValues: "keep"`, `{value}` interpolation in messages.
- **Loader states**: `optionsState.loading`/`error` + `AbortSignal` to loaders.
- **Persistence v2**: debounced, versioned payloads, `migrateDraft`, cleared on submit.
- **AI**: `schema-form-engine/ai` (`generateFormSchema`, `AI_SYSTEM_PROMPT`),
  `npx schema-form-engine generate` / `validate`, official JSON Schema at
  `schema-form-engine/schema.json`.
- **Adapters**: MUI + Ant Design templates (`add mui` / `add antd`); a11y pass across
  the HTML adapter (`aria-invalid`, `aria-describedby`, radio-group labelling).
- `"use client"` banners on the React bundles (Next.js App Router friendly); the
  `ai` subpath ships without one (server-safe).

### Changed / Breaking
- zod peer floor `>=3.25` (Zod 4 supported; pair with resolvers ≥5 on Zod 4).
- Field names may not contain `.`; schema arrays are `readonly`-typed.
- `StepperSlotProps` gained `visited` + `onStepClick`.
- Numeric select/radio option values submit as numbers.
- Draft storage format is versioned; v1 drafts are discarded.

## 0.1.3

v1 — initial public release.
