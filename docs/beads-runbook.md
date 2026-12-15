# Beads runbook

## Set up a checkout

Never run `bd init --stealth` in a checkout nested under another Beads
project. In bd 1.3.4 (GH#2159), `SaveConfigValue` writes `no-git-ops: true`
to the config file Viper already loaded. That can be the parent project's
`.beads/config.yaml` or `~/.config/bd/config.yaml`. The write turns a
comment-only template into a 17-byte file containing only that key.

After any init, check both the project `.beads/config.yaml` and
`~/.config/bd/config.yaml` for unexpected changes. Use `BD_NO_REMOTE_ADOPT=1`
to skip remote adoption. bd 1.3.4 has no `--no-adopt` flag.

## Work a slice

1. Run `bd ready` to find a slice.
2. Claim the slice and build it.
3. Run `bd close` for the slice once it lands.

A claim lease lasts five minutes by default. While a PR waits for review or
CI, renew the lease with `bd heartbeat` (alias `bd hb`) before it expires,
or lengthen the TTL. Use `bd reclaim` to recover an expired claim.

The GitHub parent issue is the delivery record. Keep slice tickets in Beads
and link each PR as part of the parent issue. Avoid the GitHub `Closes`
keyword so a single slice leaves the parent issue open.

## Keep the assigned account

Treat an account tool's recommendation as advisory. It can suggest an
account that the task did not assign, such as `codex-1`. Keep the assigned
account and do not switch accounts.
