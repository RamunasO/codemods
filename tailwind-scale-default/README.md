# tailwind-scale-default

Tailwind old pixel scale to default scale

## What It Migrates

- Scans `*.ts`, `*.tsx`, and `*.css`.
- Intended target path: `common/foundation/resources/client`.
- Converts spacing/dimension/offset utility values from old pixel-like scale to Tailwind default scale:
  - spacing: `p*`, `m*`, `gap*`, `space-*`
  - dimensions: `w-*`, `h-*`, `size-*`, `basis-*`, `min-w-*`, `min-h-*`, `max-w-*`, `max-h-*`
  - offsets/transforms: `inset-*`, `inset-x-*`, `inset-y-*`, `inset-s-*`, `inset-e-*`, `start-*`, `end-*`, `top-*`, `right-*`, `bottom-*`, `left-*`, `translate-*`, `translate-x-*`, `translate-y-*`
  - scroll spacing: `scroll-m*`, `scroll-p*`
- Converts arbitrary pixel utilities in scope (`pl-[10px] -> pl-2.5`).
- Converts `1px` in scope to `*-px` (`pl-1 -> pl-px`).
- Uses nearest `0.5` rounding with ties rounded down.
- In `.css` files, only utility tokens inside Tailwind `@apply ...;` blocks are transformed.
- Skips dynamic/non-literal segments conservatively and records counters via metrics.

## Safety Behavior

- Only static string segments are rewritten.
- Dynamic composition (`clsx` non-literal args, template `${...}` expressions) is not transformed directly.
- Pixel-native/non-spacing families such as `ring-offset-*` are excluded.

## Development

```bash
# Typecheck codemod implementation
npm run check-types

# Run fixture tests
npm test

# Validate the workflow
npx codemod@latest workflow validate -w workflow.yaml
```

## Run

Dry-run against the intended path:

```bash
npx codemod@latest workflow run \
  -w codemods/tailwind-scale-default/workflow.yaml \
  --target common/foundation/resources/client \
  --dry-run
```

Apply changes:

```bash
npx codemod@latest workflow run \
  -w codemods/tailwind-scale-default/workflow.yaml \
  --target common/foundation/resources/client
```

## Machine-readable Reporting

The codemod emits metric counters:

- `tailwind-scale-migration-file-stats`: changed vs unchanged files
- `tailwind-scale-migration-token-stats`:
  - `changed`
  - `skipped_dynamic`
  - `skipped_out_of_scope`
  - `skipped_excluded_prefix`
- `tailwind-scale-migration-skipped-files`:
  - emitted per unchanged file with skip signals
  - cardinality includes:
    - `file`: normalized file path
    - `reason`: `dynamic_values`, `out_of_scope_values`, or `excluded_prefix`

## License

UNLICENSED
