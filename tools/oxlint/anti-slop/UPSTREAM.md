# anti-slop source

Source: https://github.com/dmmulroy/anti-slop
Commit: `13909c9e07590f5a85d93c62712259fe14a883f7`

This byte-for-byte copy is complete. It landed across 14 pull requests.
The Oxlint plugin loads it for the configured anti-slop rules. The hash check
reads the vendored files without executing them.
Upstream `LICENSE` stays at the root; `src/` paths lose that prefix.
Tests (`*.test.ts`) and `src/effect/` are left out.

## Slices landed

Part 01 of 14:

- `LICENSE`: lines 1-21 of 21.
- `src/vendor/eslint-stylistic/LICENSE`: lines 1-22 of 22.
- `src/vendor/eslint-stylistic/UPSTREAM.md`: lines 1-28 of 28.

Part 02 of 14:

- `src/vendor/eslint-stylistic/padding-line-options.d.ts`: lines 1-87 of 87.
- `src/vendor/eslint-stylistic/padding-line-ast.ts`: lines 1-51 of 51.
- `src/vendor/eslint-stylistic/padding-line-between-statements.ts`: lines 1-202 of 929.

Part 03 of 14:

- `src/vendor/eslint-stylistic/padding-line-between-statements.ts`: lines 203-542 of 929.

Part 04 of 14:

- `src/vendor/eslint-stylistic/padding-line-between-statements.ts`: lines 543-882 of 929.

Part 05 of 14:

- `src/vendor/eslint-stylistic/padding-line-between-statements.ts`: lines 883-929 of 929.
- `src/shared/scope.ts`: lines 1-15 of 15.
- `src/shared/reflect-method.ts`: lines 1-24 of 24.
- `src/shared/function-parameters.ts`: lines 1-49 of 49.
- `src/shared/lexical-type-parameters.ts`: lines 1-61 of 61.
- `src/shared/array-method.ts`: lines 1-94 of 94.

Part 06 of 14:

- `src/shared/type-alias-resolution.ts`: lines 1-250 of 250.
- `src/shared/dictionary-types.ts`: lines 1-90 of 515.

Part 07 of 14:

- `src/shared/dictionary-types.ts`: lines 91-430 of 515.

Part 08 of 14:

- `src/shared/dictionary-types.ts`: lines 431-515 of 515.
- `src/rules/no-array-filter-map.ts`: lines 1-28 of 28.
- `src/rules/no-chained-type-assertions.ts`: lines 1-77 of 77.
- `src/rules/no-conditional-empty-object-spread.ts`: lines 1-49 of 49.
- `src/rules/no-known-value-widening.ts`: lines 1-101 of 415.

Part 09 of 14:

- `src/rules/no-known-value-widening.ts`: lines 102-415 of 415.

Part 10 of 14:

- `src/rules/no-module-mocking.ts`: lines 1-80 of 80.
- `src/rules/no-object-parameters.ts`: lines 1-83 of 83.
- `src/rules/no-reduce-accumulator-copy.ts`: lines 1-109 of 109.
- `src/rules/no-reflect-apply.ts`: lines 1-28 of 28.
- `src/rules/no-reflect-get.ts`: lines 1-28 of 28.

Part 11 of 14:

- `src/rules/no-runtime-typeof.ts`: lines 1-77 of 77.
- `src/rules/no-shape-in-symbol-names.ts`: lines 1-46 of 46.
- `src/rules/no-unknown-parameters.ts`: lines 1-69 of 69.
- `src/rules/no-unknown-returns.ts`: lines 1-82 of 82.
- `src/rules/no-unknown-type-aliases.ts`: lines 1-54 of 54.

Part 12 of 14:

- `src/rules/no-unsafe-dictionary-type.ts`: lines 1-154 of 154.
- `src/rules/no-widen-then-assert.ts`: lines 1-186 of 366.

Part 13 of 14:

- `src/rules/no-widen-then-assert.ts`: lines 187-366 of 366.
- `src/rules/require-readable-spacing.ts`: lines 1-80 of 80.

Part 14 of 14:

- `src/rules/require-safety-comment-for-type-assertion.ts`: lines 1-131 of 131.
- `src/index.ts`: lines 1-47 of 47.

## Verification

`MANIFEST.tsv` records each file's current SHA-256, committed line count,
upstream line count, and full upstream SHA-256. Lines count LF bytes.
All 32 vendored files are complete and match their upstream SHA-256 hashes.
Run `npm run slop:vendor:check`. It checks hashes and line counts, rejects
missing or unlisted files, and checks complete files against upstream hashes.
ESLint and Prettier exclude this tree to preserve bytes. All files here stay
under review and hash checks; only this document and the manifest are exempt.
