# The README's example

The record at the top of the repository's [README](../../README.md) comes from a real run of the current build on the sample app in [`sample/react-checkout`](../../sample/react-checkout), done with the README's commands.

- `package.before.json` and `package.json`: the app's package file before and after `npm install --save-dev behaviorproof`.
- `gitignore`: the app's `.gitignore`.
- `Checkout.tsx` and `checkout.spec.ts`: the pull request's change to the app, and to the Playwright test that checks it.
- `pr-body.md`: the pull request description.
- `make-example.sh`: makes the run again.
- `report.md`: the whole record the run wrote. `record.png` is drawn from it.
- `coverage.json`: the run's recording, as `behaviorproof coverage` writes it, laid out by the repository's formatter.

To make them again, from the repository's root, with Playwright's Chromium already installed:

```bash
pnpm pack --pack-destination <dir>
docs/readme-example/make-example.sh <dir>/behaviorproof-<version>.tgz <out>
cp <out>/report.md <out>/coverage.json docs/readme-example/
pnpm exec biome format --write docs/readme-example
BEHAVIORPROOF_CHROME=<path to Chromium> pnpm run record:render --in docs/readme-example/report.md --out docs/readme-example/record.png --height 972
```

[`test/readme-example.test.ts`](../../test/readme-example.test.ts) rebuilds the run's commits from these files and runs the built CLI on them. It checks that the README's example lines, and the whole record apart from the recording's file name and hash, are what the current build prints.
