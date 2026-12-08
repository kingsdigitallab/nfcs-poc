#!/bin/bash
# Installs the coding-agent policy (Claude Code managed settings + opencode managed
# config) for the mode chosen when the container was created:
#   DEVCONTAINER_AGENT_RELAXED=1  -> relaxed (bypass/auto-allow possible, see README)
#   anything else / unset         -> strict (default)
# FAILS SAFE: the image ships with the strict policy already installed, and any error
# here re-installs it. Run as root via sudo (no arguments) from postStartCommand.
set -euo pipefail

SRC=/opt/agent-policy
CLAUDE_DST=/etc/claude-code/managed-settings.json
OPENCODE_DST=/etc/opencode/opencode.json

install_policy() {   # $1 = strict | relaxed
    local tmp
    tmp=$(mktemp)
    cp "$SRC/claude.$1.json" "$tmp"
    install -o root -g root -m 644 "$tmp" "$CLAUDE_DST"
    # opencode: shared provider/settings file deep-merged with the mode's permissions.
    # Key order is kept, and opencode applies the LAST matching rule.
    jq -s '.[0] * .[1]' "$SRC/opencode.json" "$SRC/opencode.$1.json" > "$tmp"
    install -o root -g root -m 644 "$tmp" "$OPENCODE_DST"
    rm -f "$tmp"
}
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "AGENT POLICY: failed — installing strict policy" >&2; install_policy strict || true; fi' EXIT

# Read from PID 1's environment, as the firewall script does: sudo resets the
# environment, and nothing running inside the container can change PID 1's.
RELAXED=$(tr '\0' '\n' < /proc/1/environ | sed -n 's/^DEVCONTAINER_AGENT_RELAXED=//p' | head -n 1)

if [ "$RELAXED" = "1" ]; then
    MODE=relaxed
else
    MODE=strict
fi
install_policy "$MODE"
echo "AGENT POLICY: $MODE (Claude Code: $CLAUDE_DST, opencode: $OPENCODE_DST)"
if [ "$MODE" = relaxed ]; then
    echo "AGENT POLICY: relaxed — agents may run without asking. See .devcontainer/README.md"
fi
