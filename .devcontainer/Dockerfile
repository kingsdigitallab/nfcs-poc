FROM mcr.microsoft.com/devcontainers/javascript-node:24-bookworm

# Tools the firewall script needs + Chromium for Puppeteer
RUN apt-get update && apt-get install -y --no-install-recommends \
      iptables ipset iproute2 dnsutils aggregate jq chromium \
 && apt-get clean && rm -rf /var/lib/apt/lists/*

# Firewall script and project domain list in a root-only folder.
COPY init-firewall.sh allowed-domains.txt /opt/firewall/
RUN chown -R root:root /opt/firewall \
 && chmod 755 /opt/firewall /opt/firewall/init-firewall.sh \
 && chmod 644 /opt/firewall/allowed-domains.txt

# Coding-agent policy (Claude Code managed settings + opencode managed config), strict
# or relaxed. Highest-precedence settings, root-owned so nothing in the container
# (agents included) can change them. Both modes turn off the claude.ai connectors (Drive,
# Gmail, Calendar, Docs), which run on Anthropic's side where the firewall cannot reach.
# The STRICT policy is installed here, so it applies even if the start-up script never runs;
# apply-agent-policy.sh swaps in the relaxed one when DEVCONTAINER_AGENT_RELAXED=1.
COPY agent-policy/ /opt/agent-policy/
RUN chown -R root:root /opt/agent-policy \
 && chmod 755 /opt/agent-policy /opt/agent-policy/apply-agent-policy.sh \
 && chmod 644 /opt/agent-policy/*.json \
 && mkdir -p /etc/claude-code /etc/opencode \
 && install -o root -g root -m 644 /opt/agent-policy/claude.strict.json /etc/claude-code/managed-settings.json \
 && jq -s '.[0] * .[1]' /opt/agent-policy/opencode.json /opt/agent-policy/opencode.strict.json \
      > /etc/opencode/opencode.json \
 && chown -R root:root /etc/claude-code /etc/opencode \
 && chmod 755 /etc/claude-code /etc/opencode && chmod 644 /etc/opencode/opencode.json

# node may run the two scripts above with sudo (no arguments), and nothing else: this
# replaces the image's unrestricted sudo rule.
RUN printf '%s\n' \
      'node ALL=(root) NOPASSWD: /opt/firewall/init-firewall.sh ""' \
      'node ALL=(root) NOPASSWD: /opt/agent-policy/apply-agent-policy.sh ""' \
      > /etc/sudoers.d/node \
 && chmod 0440 /etc/sudoers.d/node

# Folders that get a volume mounted on them must exist and belong to node first, or
# Docker creates them owned by root. Parents (.local, .config) too, for the same reason.
RUN mkdir -p /home/node/.claude \
             /home/node/.local/share/opencode \
             /home/node/.config/opencode \
 && chown -R node:node /home/node/.claude /home/node/.local /home/node/.config