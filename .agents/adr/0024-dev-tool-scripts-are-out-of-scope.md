---
status: accepted
date: 2026-12-10
---
<!-- behaviorproof-local -->

# Dev tool scripts proved against the install are out of scope

## Context

Under Vite's dev server, every recording was incomplete. Vite serves its own
client at `/@vite/client`, the React plugin serves its refresh runtime at
`/@react-refresh`, and the plugin injects an inline preamble into the page.
None maps to a repository file, so each was a `not-in-head` omission, and a
recording with any omission is incomplete. The record could name tests that
ran a changed line, but never say that no test runs one. The contract also
disagreed with the trusted reader: its completeness list left `not-in-head`
out, while the reader refuses any complete file that lists an omission.

On 10 December 2026 the maintainer approved a contract change on one
condition: only code that is provably the tool's own goes out of scope, and
anything that cannot be proved, the inline script included unless it matches
exactly, keeps the recording incomplete. A false "No test runs it" is worse
than an incomplete recording.

## Decision

A script is the tool's own, and outside product scope like `node_modules`,
only when the `coverage` command proves it against the install the app's
web root resolves:

- A script served on the app's origin at a path ending `/@vite/client` must
  match a file in the installed `vite` package's `dist/client` folder, token
  by token. A script at a path ending `/@react-refresh` must match a file in
  the installed `@vitejs/plugin-react` package's `dist` folder the same way.
  Comments and whitespace are not tokens. Only the edits Vite's dev server
  makes may differ: a `__NAME__` placeholder filled with a JSON value, a
  placeholder inside a template part filled with plain text, a module
  specifier rewritten to a URL, and Vite's `__vite__injectQuery`. That last
  edit is one leading import of `injectQuery` from exactly
  `"/@vite/client"`, and the function wrapped around a dynamic import's
  argument only: directly inside `import(`, closing at that import's own `)`
  with the argument `'import'`. Any other difference keeps the script in
  scope.
- The installed packages are found from the app's web root up to the
  repository root, never above it.
- A script with no source map must equal, character for character, the
  `preambleCode` the installed `@vitejs/plugin-react` exports, with its
  `__BASE__` filled by a path.

Nothing else is out of scope by namespace: not `/@id/` virtual modules,
other plugins, or other inline scripts. A complete recording lists no
omission: `not-in-head` clears `complete` like every other reason, as the
trusted reader already requires.

The record then reads plainly for a complete recording: a file whose every
changed executable line a named test runs or no test runs gets no "can't yet
link app code" line and no "can't tell which other behaviours it reaches"
line. Two line rules make that hold for real builds. A changed line that
holds no token in the head source, a blank line or a comment, in a recorded
path of a complete recording gets no outcome instead of counting as
unavailable; the reader parses the head file itself to know, and a line with
any token stays unavailable when it has no outcome. And a
source-map entry stands at the first token in its span, up to the next entry
on its line: Vite's transform puts the entry for a statement such as
`return;` on its indentation, so before this the line had no outcome at all.

## Consequences

The most common setup, Vite's dev server with `@vitejs/plugin-react` and
Playwright, gives a complete recording, so the record can say "No test runs
these changed lines". The `coverage` command reads the installed tool files
and loads the React plugin to read its exported preamble. It runs in the
consumer's own unprivileged test job, never in the trusted report workflow.

A new Vite or plugin version that changes how it serves these scripts keeps
the recording incomplete until the proof learns the change; Vite 5 with
plugin-react 4.3 is one such pair. `@vitejs/plugin-react-swc` alone keeps it
incomplete, because the proof reads only `@vitejs/plugin-react`. With
`@vitejs/plugin-react` also installed, the SWC plugin's refresh runtime and
preamble match that package token for token, so they are proved and the
recording can be complete; that code is still the tools' own. A custom Vite
`base` keeps the recording incomplete, because app modules then map to paths
under the base, outside the repository. The `coverage` command, and
`report --coverage` given a recording folder, both load the plugin. Coverage stays advisory (ADR 0011).
