#!/bin/bash
# The README's example, run as a newcomer runs it: the sample React app with
# an accepted behaviour catalogue on main, and one pull request that changes
# the payment message and the Playwright test that checks it.
#
# Usage, from this repository's root:
#   pnpm pack --pack-destination <dir>
#   docs/readme-example/make-example.sh <dir>/behaviorproof-<version>.tgz <out>
#
# <out> gets terminal.txt, report.md (the whole record) and coverage.json
# (the recording, as `behaviorproof coverage` writes it). README.md in this
# folder says how they are copied back. Playwright's Chromium must already be
# installed; nothing downloads a browser.
set -euo pipefail
TARBALL=$1
OUT=$2
REPO=$(cd "$(dirname "$0")/../.." && pwd)
SAMPLE=$REPO/sample/react-checkout
INPUTS=$REPO/docs/readme-example
WORK=$(mktemp -d "${TMPDIR:-/tmp}/behaviorproof-readme.XXXXXX")
# Fixed names and dates give the same commits, so test/readme-example.test.ts
# can rebuild them and read coverage.json against the same head commit.
export GIT_AUTHOR_NAME="Sample Shop" GIT_AUTHOR_EMAIL=shop@example.com
export GIT_COMMITTER_NAME="Sample Shop" GIT_COMMITTER_EMAIL=shop@example.com
export GIT_AUTHOR_DATE=2026-01-01T12:00:00Z GIT_COMMITTER_DATE=2026-01-01T12:00:00Z
unset CI GITHUB_ACTIONS PR_BODY
# No global or system Git config: signing or a hooks path set on this machine
# would refuse the commits or change their ids.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

mkdir "$WORK/shop" && cd "$WORK/shop"
cp -R "$SAMPLE/index.html" "$SAMPLE/playwright.config.ts" "$SAMPLE/vite.config.ts" "$SAMPLE/src" .
mkdir e2e && cp "$SAMPLE/e2e/checkout.spec.ts" e2e/
cp "$INPUTS/package.before.json" package.json
cp "$INPUTS/gitignore" .gitignore
git init -q -b main && git add -A && git commit -qm "Checkout"
npm install --no-audit --no-fund --silent

# The README's install step. Until the package is on npm it installs from a
# pack, and package.json gets the line the npm install writes.
npm install --no-audit --no-fund --silent --save-dev "$TARBALL"
cp "$INPUTS/package.json" package.json
git add package.json && git commit -qm "Install BehaviorProof"

# The behaviour catalogue, accepted on main as after setup.
npx behaviorproof capture --base HEAD --out "$WORK/seed.json" >/dev/null
npx behaviorproof report --capture "$WORK/seed.json" --out "$WORK/seed" >/dev/null
npx behaviorproof accept --report "$WORK/seed" >/dev/null
git add .behaviorproof/catalogue.json && git commit -qm "Accept the behaviour catalogue"

# The pull request.
git checkout -q -b thank-you
cp "$INPUTS/Checkout.tsx" src/Checkout.tsx
cp "$INPUTS/checkout.spec.ts" e2e/checkout.spec.ts
git commit -qam "Thank the guest after payment"
cp "$INPUTS/pr-body.md" pr-body.md

mkdir -p "$OUT"
{
  echo '$ npx playwright test'
  npx playwright test --reporter=line 2>&1
  echo '$ npx behaviorproof capture --out capture.json --pr-body-file pr-body.md'
  npx behaviorproof capture --out capture.json --pr-body-file pr-body.md 2>&1
  echo '$ npx behaviorproof report --capture capture.json --coverage test-results/behaviorproof-coverage'
  npx behaviorproof report --capture capture.json --coverage test-results/behaviorproof-coverage 2>&1
} >"$OUT/terminal.txt"
cp behaviorproof-report/report.md "$OUT/report.md"
npx behaviorproof coverage --out "$OUT/coverage.json" >/dev/null
echo "$WORK"
