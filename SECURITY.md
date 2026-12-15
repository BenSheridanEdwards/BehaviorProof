# Security policy

## Supported versions

Security fixes land on `main` and ship in the next release. Only the latest commit on `main` and the latest release tag are supported.

## Report a vulnerability

Report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/BenSheridanEdwards/BehaviorProof/security/advisories/new).
Do not open a public issue or pull request for a vulnerability.

If that page does not open for you, open an issue that mentions the maintainer,
[@BenSheridanEdwards](https://github.com/BenSheridanEdwards), and asks for a
private channel. Put no vulnerability details in the issue.

Use the same route for Code of Conduct reports: the private reporting form, or,
if it does not open, an issue that asks the maintainer for a private channel.
Put no details of the incident in the issue.

## What to include

- The affected commit or release tag.
- A description of the vulnerability and its likely impact.
- Steps to reproduce it, with a small example if possible.
- Any suggested fix or mitigation.

Leave passwords, tokens and other secrets out of the report.

## What to expect

The maintainer will acknowledge your report as soon as practical, review it,
and then share a fix or a decision.
They may ask for more details to help reproduce the problem.

## Accepted development risk

The maintainer accepted [picomatch GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf).
Picomatch is used by development tooling and is absent from the shipped production package's dependency graph.
The current audit has no finding for this advisory. Keep this rationale if it returns and review the risk again when a patched release ships.
