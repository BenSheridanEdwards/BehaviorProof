# Releasing

## What a release is

BehaviorProof is developed in a private repository, the workshop. The public
repository, `BenSheridanEdwards/BehaviorProof`, gets two commits for each
release. Each is made from one workshop commit by `scripts/export-public.mjs`:
its tree is what `git archive` writes for that commit, so `export-ignore` in
`.gitattributes` decides what is public. No history, issue or pull request
moves across.

A release takes four steps:

1. **The release.** A workshop pull request bumps `version` in
   `package.json`, turns the `Unreleased` section of `CHANGELOG.md` into the
   version and its date, and leaves a fresh, empty `Unreleased` above it.
2. **The pin.** Pick R1, a commit on the workshop's `main` at or after the
   release's merge. Export it to learn P1's id (below). A second workshop pull
   request sets every pin to P1's full id: the `uses:` lines in
   `example/behaviorproof-capture.yml` and `example/behaviorproof-report.yml`,
   the README install step, the changelog and the table below. Its merge on
   `main` is R2.
3. **The export.** Export R1 as P1, then R2 as P2 with P1 as its parent.
4. **Publish and tag**, in the public repository. Push P1 and P2 to `main`,
   tag P2 `vX.Y.Z`, and the release workflow publishes the npm package from
   P2. Then move the minor tag `vX.Y` to P2.

The examples pin P1, and the tags and the npm package are P2. Two commits are
needed because a commit cannot hold its own id, and the package ships
`example/*.yml`, which `setup` copies into users' repositories. Anything that
merges on the workshop's `main` between R1 and R2 is in P2 but not in P1, so
keep that window short.

Users should pin by commit id. That is the fail-closed form: a tag can be
moved, a commit cannot.

## Export

The export runs the public guards, `test/public-tree.test.ts` and
`test/public-launch.test.ts` from the exported tree, against that tree, with
the workshop's `.private-names` beside it. It refuses to write a commit when
one fails, when the commit message matches a line of `.private-names`, and
when `--parent` is not already in the target repository. A refused export
leaves the target folder as it found it. It uses this checkout's
`node_modules` to run the guards, so install first. The export refuses a
checkout whose `.git/info/attributes` is not empty, so run it from a fresh
clone of the workshop.

In that clone, with R1 and R2 set to the full commit ids on `main`:

```bash
pnpm install --frozen-lockfile
R1=<full id of R1>
P1=$(node scripts/export-public.mjs --commit "$R1" \
  --message "BehaviorProof X.Y.Z" --repository ../public)
echo "$P1"   # the id the pin pull request sets
# when the pin pull request has merged:
git pull --ff-only
R2=<full id of R2>
P2=$(node scripts/export-public.mjs --commit "$R2" --parent "$P1" \
  --message "Pin the example workflows to X.Y.Z" --repository ../public)
git -C ../public grep -c "$P1" "$P2" -- example   # P2's examples pin P1
git -C ../public update-ref refs/heads/main "$P2"
```

In a later shell, `P2=$(git -C ../public rev-parse main)` and
`P1=$(git -C ../public rev-parse main^)` give the ids again.

`--repository` names a Git repository to write into: a bare repository's own
folder, or a work tree's top folder, never a folder inside another
repository. A folder that does not exist yet, or is empty, becomes a fresh
bare repository once every check has passed. The author and
committer are always `Ben Sheridan-Edwards` with the GitHub no-reply address
of the owner's account, and both dates are the workshop commit's committer
date, so the same inputs give the same commit id on any machine. The commit
has no trailers and no signature.

For 0.9.0, P1 has no parent. From the next release on, use a clone of the
public repository as `--repository` and give P1 its `main` as `--parent`. A
change merged only in the public repository must reach the workshop first, or
the next export leaves it out.

## Publishing to npm

The public repository publishes the `behaviorproof` package with
`.github/workflows/public-release.yml`. Pushing a `vX.Y.Z` tag there starts
it; a moving tag such as `v1.2` does not. Push each tag by name, never with
`--tags`: GitHub starts no workflow when more than three tags are pushed at
once.

```bash
git -C ../public tag v1.2.3 "$P2" && git -C ../public push origin v1.2.3
# when the package is on npm:
git -C ../public tag -f v1.2 "$P2" && git -C ../public push -f origin v1.2
```

The workflow then:

1. refuses the tag unless it is `v` and three numbers, and those numbers are
   the `version` in `package.json` at the tagged commit;
2. runs every check in `public-ci.yml` on that commit;
3. publishes with `npm publish --provenance --access public`, signed in
   through npm trusted publishing, with the `NPM_TOKEN` secret as a fallback
   when it is set.

If it refuses the tag, the log names the tag and the version. Delete the tag
(`git push origin :refs/tags/v1.2.3` and `git tag -d v1.2.3`), then tag the
commit whose `package.json` has that version. If a check fails, fix it in the
workshop and export again; nothing was published. If the publish step fails,
nothing reached npm unless the log says so; re-run the failed job once the
cause is fixed. npm never accepts the same version twice, and the workflow
does not skip a version that is already there, so never publish a version by
hand first.

**Signing in.** 0.9.0 publishes with the `NPM_TOKEN` secret, a short-lived
npm token that may publish. Add npm's trusted publisher for the next release,
not before: npm says a new trusted publisher configuration must complete its
first successful publish within 2 days, or it expires and can no longer be
used or edited. So, for the next release, on npmjs.com add the trusted
publisher (this repository, workflow `public-release.yml`, no environment) at
most a day before tagging. Tag, see the publish succeed without the token,
then delete the `NPM_TOKEN` secret and revoke the token. `repository` in
`package.json` must name the public repository, or npm refuses the provenance
statement.

## First launch (0.9.0, done once)

The maintainer's list for the day the public repository is created. It is
done once and never again.

1. Export in the order the [Export](#export) section gives: the release pull
   request is merged (R1), P1 is exported from R1, the pin pull request sets
   P1's id and is merged (R2), and P2 is exported from R2 with P1 as its
   parent. P2's examples pin P1's id.
2. From P2's tree: install, build, `npm publish --dry-run`. This is a
   rehearsal only; nothing is published by hand.

   ```bash
   mkdir ../p2 && git -C ../public -c core.autocrlf=false archive "$P2" | tar -x -C ../p2
   (cd ../p2 && pnpm install --frozen-lockfile && pnpm run build && npm publish --dry-run)
   ```

3. Create `BenSheridanEdwards/BehaviorProof` and push P1 and P2 to `main`.
   Push no tag yet. That name is today a GitHub redirect to the private
   workshop, which once lived there. Creating the new repository ends the
   redirect for good, so first check that no workflow or remote anywhere
   still reaches the workshop through the old name. Then, from the workshop
   clone, whose `package.json` names the public repository:

   ```bash
   git -C ../public remote add origin "$(node -p 'require("./package.json").repository.replace(/^git\+/, "")')"
   git -C ../public push origin main
   ```

4. See `public-ci.yml` green on `main`. Then, in the public repository's
   branch rule for `main`, require the `Public CI` jobs by name: `verify`,
   each `test` job and `fixture`. The workshop's own `CI` workflow has jobs
   with the same names `verify` and `fixture`, which do not exist there.
5. Turn on private vulnerability reporting (`SECURITY.md` links its form),
   require approval for workflow runs from fork pull requests, and add a tag
   ruleset for `v*` so only maintainers can create or move a release tag. The
   release workflow publishes whatever commit a `v*.*.*` tag points at.
6. Add the repository secret `NPM_TOKEN`. Do not add a trusted publisher yet
   (see "Signing in" above).
7. Push the tag `v0.9.0` at P2 by name:
   `git -C ../public tag v0.9.0 "$P2" && git -C ../public push origin v0.9.0`.
   `public-release.yml` checks the tag against `package.json`, runs the
   checks, and publishes with provenance using the token. If the publish step
   fails because the secret was missing, add it and use "Re-run failed jobs".
8. When the package is on npm, push the moving tag `v0.9` at P2 by name:
   `git -C ../public tag v0.9 "$P2" && git -C ../public push origin v0.9`. It
   does not match `v*.*.*`, so it starts nothing.
9. Never publish a version by hand first: the workflow does not skip a
   version that is already on npm, so its run would go red at `npm publish`
   and change nothing.
10. For the next release, follow "Signing in" above to move from the token to
    trusted publishing.

## Releases

Releases before 0.9.0 were made in the private workshop. Their commits and
tags are in its history only, not in the public repository. 0.5.0 was never
tagged: it was never pinned or announced, and its changes ship in 0.6.0.
From 0.9.0, the release commit is P1 in the public repository, the commit the
examples pin; the tags point at P2, the commit after it.

| Version | Release commit                             |
| ------- | ------------------------------------------ |
| 0.1.0   | `1c714b4100f436e54dd8ce15ca97258f213208d1` |
| 0.2.0   | `a3dc8f16efcc55fcd72a7340e15eb98b772c70e8` |
| 0.3.0   | `c25a98a0211cf73985ed0260415d533904de3088` |
| 0.4.0   | `eedd2efb37bac75a6a29f12fcefdf6b4df600011` |
| 0.6.0   | `04fd2339c9e3e4941d1c15cecfa9276044bb84ac` |
| 0.7.0   | `a7b717728845544065bea7005c19b271ad9d692f` |
| 0.8.0   | `b57eceda1669265ec8507e5cbf59e81a9946f744` |
| 0.9.0   | `7035a854e2f0b302ec95ff7391f24e5bb72482f4` |

## Approvals

The blocking-mode sign-off is human-only on purpose.
`behaviorproof-approve.yml` requires
`github.event.sender.type == 'User'` plus repository write access, so a
checkbox ticked by an app or a bot fires the workflow and is skipped.

State 12 in [`STATES.md`](STATES.md) is that refusal, captured live: a
GitHub App ticked the box through the API, the run was skipped, and the commit
status did not move. Weakening that condition to let automation approve its
own behaviour changes would remove the only thing the gate is for.
