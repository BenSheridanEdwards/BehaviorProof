<!-- behaviorproof-kit -->

# Issue tracker: GitHub

Issues and specs for this repository live as GitHub Issues on the repository in `git remote -v`. Use the `gh` CLI, or the GitHub MCP tools when `gh` is not available.

## Conventions

An issue labelled `needs-spec` is not ready to start. Fix its body first.

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels`.
- **Comment**: `gh issue comment <number> --body "..."`.
- **Labels**: `gh issue edit <number> --add-label "..."` or `--remove-label "..."`.
- **Close**: `gh issue close <number> --comment "..."`.

Infer the repository from `git remote -v`.

## Pull requests as a request surface

**PRs as a request surface: no.** Set to `yes` if this repository starts treating external PRs as feature requests; `/triage` reads this flag.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Wayfinding

Used by `/wayfinder`. The map is one issue labelled `wayfinder:map`. Child tickets are GitHub sub-issues, labelled `wayfinder:<type>`. Blocking uses GitHub issue dependencies. Claim with `gh issue edit <n> --add-assignee @me`. Resolve with a comment, then close, then add a pointer to the map's decisions.
