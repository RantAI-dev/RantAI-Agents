#!/usr/bin/env bash
# Deploy the nqrust-microvm skill into the local RantaiClaw skills directory so the
# agent loads it. Usage: deploy-nqrust-skill.sh [profile]   (default profile: "default")
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/../assets/rantaiclaw-skills/nqrust-microvm"
[ -d "$SRC" ] || { echo "skill source not found: $SRC" >&2; exit 1; }

ROOT="${RANTAICLAW_HOME:-$HOME/.rantaiclaw}"
PROFILE="${1:-${RANTAICLAW_PROFILE:-default}}"

# Candidate skills dir the loader scans (src/skills/mod.rs::load_workspace_skills).
DESTS=("$ROOT/profiles/$PROFILE/workspace/skills/nqrust-microvm")
[ -n "${RANTAICLAW_WORKSPACE:-}" ] && DESTS+=("$RANTAICLAW_WORKSPACE/skills/nqrust-microvm")

for d in "${DESTS[@]}"; do
  mkdir -p "$d"
  cp -r "$SRC/." "$d/"
  chmod +x "$d"/scripts/*.sh 2>/dev/null || true
  echo "deployed -> $d"
done
echo "Run 'rantaiclaw skills list' to confirm 'nqrust-microvm' is loaded."
