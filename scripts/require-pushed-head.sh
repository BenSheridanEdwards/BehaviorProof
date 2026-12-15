#!/usr/bin/env sh
# Refuse a push of any branch other than the checkout. Pre-push runs its checks
# on the working tree, so they speak only for the commit at HEAD. ADR 0013.
#
# Usage: sh scripts/require-pushed-head.sh < <git pre-push lines>
#
# Reads git's pre-push lines ("<local ref> <local sha> <remote ref> <remote
# sha>") from stdin. Deletions and non-branch refs such as tags are exempt.
set -u

head="$(git rev-parse HEAD)"
refused=false
while read -r _local_ref local_sha remote_ref _remote_sha; do
  case "$local_sha" in *[!0]*) ;; *) continue ;; esac
  case "$remote_ref" in
    refs/heads/*)
      if [ "$local_sha" != "$head" ]; then
        echo "✗ ${remote_ref#refs/heads/} is not the checkout, so the checks would not run on it." >&2
        refused=true
      fi
      ;;
  esac
done

if [ "$refused" = true ]; then
  echo "  Check out each branch above and push it from there." >&2
  exit 1
fi
