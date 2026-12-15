// Conventional Commits, checked by .husky/commit-msg. The history is read by
// people and agents alike, so its format is a gate, not a style choice.
// ADR 0013.
export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "type-enum": [
      2,
      "always",
      [
        "feat",
        "fix",
        "docs",
        "style",
        "refactor",
        "perf",
        "test",
        "build",
        "ci",
        "chore",
        "revert",
        "release",
      ],
    ],
    "subject-case": [2, "never", ["upper-case", "pascal-case", "start-case"]],
    // Bodies carry URLs and command output, so their lines may run long.
    "body-max-line-length": [0, "always", Number.POSITIVE_INFINITY],
    "footer-max-line-length": [0, "always", Number.POSITIVE_INFINITY],
  },
};
