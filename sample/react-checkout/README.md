# React checkout sample

A small React and TypeScript app, built by Vite, with two Playwright tests. One uses `page`; the other opens its own browser context, which the recorder does not record.
`product-e2e/linked-code-record-e2e.ts` copies it into a disposable Git
repository and runs its tests in Chromium with the shipped recorder against
Vite's dev server, as the README sets it up. One pull request changes the
heading, which the payment test runs, and the gift-wrap note, which no test
runs. Vite's own modules and the React preamble are proved to be the tools',
so the recording is complete: the record names the payment test for the
heading and says no test runs the note. With the test that opens its own
context added, the recording is incomplete and makes no such claim.

Its setup is what the README asks of a user: `behaviorproof` installed, and
one line in `playwright.config.ts` that maps `@playwright/test` to the
recorder. The test file itself still imports `@playwright/test`.
