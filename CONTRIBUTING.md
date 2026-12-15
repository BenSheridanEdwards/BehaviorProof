# Contributing

## Licence and contributor terms

You submit contributions under the [Apache License 2.0](LICENSE).
You keep the copyright in your contribution.

Add a `Signed-off-by: Your Name <you@example.com>` line to each commit.
Use `git commit -s` to add it.
By signing off, you certify the [Developer Certificate of Origin](https://developercertificate.org/) and agree to submit your contribution under Apache 2.0.
Commits without the line are not accepted.

Issues and pull requests are welcome.
Use the [behaviour form](.github/ISSUE_TEMPLATE/behaviour.yml)
to propose a behaviour change or the [bug form](.github/ISSUE_TEMPLATE/bug.yml)
to report a bug.
For security reports, follow [SECURITY.md](SECURITY.md).
For community standards and conduct reports, see the [Code of Conduct](CODE_OF_CONDUCT.md).

## Work in the repository

[AGENTS.md](AGENTS.md) is the map for agents and humans.
Read it and follow the guidance it links before making changes.

Use Node 22.13 or later and pnpm 11.3.0, as specified in
[README.md](README.md#try-it-in-a-minute) and [package.json](package.json).
Install dependencies with:

```sh
pnpm install --frozen-lockfile
```

Run the checks in the [Definition of Done](.agents/DEFINITION_OF_DONE.md).
Follow the [conventions](.agents/CONVENTIONS.md), including British spelling
and the changelog rule. Use the repository's Biome formatting commands.

Use Conventional Commits, as defined in [commitlint.config.ts](commitlint.config.ts).
When preparing a pull request, follow the
[PR template](.github/PULL_REQUEST_TEMPLATE.md).

`npm pack` and `npm publish` drop the `prepare` script from the packed `package.json`. Do not pass `--ignore-scripts` to them, or the script stays in.
