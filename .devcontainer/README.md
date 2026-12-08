# Dev container

Node 24 with Claude Code and opencode, behind an outbound firewall.

## What it does

- **Claude and opencode logins, settings and chats are kept across rebuilds** in Docker
  volumes, one set per project folder: `claude-code-config-<id>`, `opencode-data-<id>`
  (conversations and credentials) and `opencode-config-<id>` (settings and plugins). They
  are lost if a volume is deleted, or the project folder is moved or renamed.
- **Outbound network access is limited** by `init-firewall.sh`, adapted from Anthropic's
  reference (https://github.com/anthropics/claude-code/tree/main/.devcontainer). Two modes,
  as below. In both, SSH and every non-web port are blocked, DNS goes only to the container's
  resolver, IPv6 is closed, and the Docker host is unreachable.
- **The firewall fails closed.** If setup fails, the container is left with no network at all.
- **`sudo` only runs the firewall and agent-policy scripts.** Nothing in the container can
  change the firewall or the agent policy.
- **Coding agents run under a policy they cannot change** (`agent-policy/`), strict by
  default — see [Coding-agent modes](#coding-agent-modes). It is installed root-owned as
  Claude Code's managed settings (`/etc/claude-code/managed-settings.json`) and opencode's
  managed config (`/etc/opencode/opencode.json`): the highest-precedence settings, which
  no user or project setting (and no agent) can override.
- **Claude Code's claude.ai connectors are off** in both modes (Google Drive, Gmail,
  Calendar, Claude Docs). They run on Anthropic's servers, so the firewall cannot stop them
  creating or sharing documents. This applies in this container only: to remove the
  connectors everywhere, disconnect them in your claude.ai account settings.
- **`.devcontainer/` is read-only inside the container.** Edit it from the host, then rebuild.

## Firewall modes

### Locked down (default)

Web ports (80/443) only, and only to the hosts in `allowed-domains.txt` plus npm, the
Anthropic API and VS Code's marketplace. Use this for a first audit of code you do not
yet trust.

What agents can **not** do in this mode:

- **Read web pages.** Claude Code's web *search* still works because it runs on Anthropic's
  servers and search summaries give some information. But fetching a page — documentation, 
  changelogs, GitHub issues, package READMEs and so on will not work.
- **Install packages from anywhere but npm**, or reach APIs not on the list.
- **Use URL Fetch on arbitrary links** in the app (only allowlisted hosts work).

### Relaxed: `DEVCONTAINER_FIREWALL_OPEN_WEB=1`

Web ports to **any public address**. Agents can read documentation and fetch pages.
Still blocked: SSH and other ports, DNS bypass, IPv6, and web ports to private and local
networks (Docker host, your router, VPN-internal hosts) unless they are allowlisted.

Risks you accept in this mode:

- **Data can leave over HTTPS.** Anything an agent can read in the container — the
  project, a `.env` with live keys, Claude's login — can be sent to any website, for
  example hidden in a URL. The firewall no longer limits *where*.
- **Untrusted code can download more code** from anywhere.
- Use it only once you trust the code in the workspace, and keep live secrets out of the
  checkout.

## Coding-agent modes

One setting covers both Claude Code and opencode. It is independent of the firewall
modes: choose each on its own.

### Strict (default)

- Agents **ask before** editing files or running commands, except a list of read-only
  ones (`git status`/`diff`/`log`, `npm ls`/`audit`, `grep`, `cat` and so on) and the
  project's dev, build, lint, typecheck and test commands.
- Claude Code's "skip all permissions" mode (`--dangerously-skip-permissions`) is off.
- Reads and edits in `/tmp` are allowed; anywhere else outside the project asks (opencode)
  or is blocked (Claude Code).

### Relaxed: `DEVCONTAINER_AGENT_RELAXED=1`

- Claude Code's skip-permissions mode is available, and npm, npx and node commands run
  without asking. opencode allows everything without asking.
- **Still blocked in both modes:** reading `.env` files and Claude's login, editing
  `.git/hooks` or `.git/config`, `git config`, MCP servers, plugins and hooks from
  anywhere but this policy, and the claude.ai connectors. 

Risks you accept in this mode:

- **No one reviews what the agent does.** A prompt injection in the code being reviewed
  (a comment, a README, a test fixture) can make the agent run anything the container can.
- **With the open-web firewall as well, it can also send anything anywhere.** Relaxed
  agents plus `DEVCONTAINER_FIREWALL_OPEN_WEB=1` is the least protected combination; use it
  only for code you trust.

## Per-user settings

Pass them on the command line when you open VS Code, so they apply to that launch only
and never sit in your shell. Quit VS Code fully first then run **Dev Containers: Rebuild Container**:

```bash
DEVCONTAINER_FIREWALL_OPEN_WEB=1 code .                  # relaxed mode (see above)
DEVCONTAINER_FIREWALL_ALLOW_GITHUB=1 code .              # allow GitHub (HTTPS and SSH), e.g. to push
DEVCONTAINER_FIREWALL_EXTRA_DOMAINS="gitlab.com api.openai.com" code .  # extra domains, space- or comma-separated
DEVCONTAINER_AGENT_RELAXED=1 code .                      # relaxed coding-agent policy (see above)
DEVCONTAINER_OPENCODE_DISABLE_PROJECT_CONFIG=0 code .    # let opencode use the repo's own opencode config
```

Settings combine: `DEVCONTAINER_FIREWALL_ALLOW_GITHUB=1 DEVCONTAINER_AGENT_RELAXED=1 code .`

On Windows PowerShell: `$env:DEVCONTAINER_FIREWALL_OPEN_WEB=1; code .` (applies to that
terminal session).

Domains the whole project needs belong in `allowed-domains.txt` (rebuild after editing).

## Pushing to GitHub: `DEVCONTAINER_FIREWALL_ALLOW_GITHUB=1`

This opens every port to GitHub, including SSH. The container has no GitHub credentials
of its own; whatever you give it, code in the container can use. Options, safest first:

1. **Fine-grained token for this repo only** (GitHub → Settings → Developer settings →
   Fine-grained tokens): one repository, *Contents: read and write*, short expiry. Enter it
   as the password when `git push` asks. To avoid retyping, keep it in memory only:
   `git config --global credential.helper 'cache --timeout=3600'` — never `store`, which
   writes it to disk in plain text.
2. **SSH deploy key for this repo** (repo → Settings → Deploy keys, write access), loaded
   into your SSH agent with `ssh-add -c` so each use asks for approval. Needs an SSH remote
   (`git@github.com:<owner>/<repo>.git`). Avoid your personal key: it usually opens every
   repository you can access.
3. **Not recommended:** VS Code's git credential forwarding hands the container your full
   GitHub login.

Whichever you use, protect `main` on GitHub (require pull requests, block force-pushes),
so a misused credential can only push branches.

## opencode

`agent-policy/opencode.json` sets up the provider, its models and the default model, with
no key in it; the mode's permissions (`opencode.strict.json` or `opencode.relaxed.json`)
are merged into it. Sharing, update checks and the model-list download are off, and only
this provider is enabled.

By default opencode **ignores the repository's own `opencode.json`, `.opencode/` folder and
its plugins** (`OPENCODE_DISABLE_PROJECT_CONFIG`): a plugin there is code that runs as soon
as opencode starts, which matters when reviewing someone else's code. Set
`DEVCONTAINER_OPENCODE_DISABLE_PROJECT_CONFIG=0` to allow them.

opencode is pinned (`postCreateCommand`): its config handling was checked on that version,
so re-check `agent-policy/` before upgrading it.

Each person only adds their own key: run `opencode auth login`, choose **Other**, enter
the provider ID `arcai`, and paste the key. opencode stores it in plain text in
`~/.local/share/opencode/auth.json`, on the `opencode-data-<id>` volume: it survives
rebuilds, is never in the project folder (so cannot be committed), and is removed with the
volume (`docker volume rm opencode-data-<id>`).

Anything running in the container can read it, agents included. Prefer a key you can
budget-cap and revoke. Personal opencode settings go in `~/.config/opencode/opencode.jsonc`
on the config volume; the agent policy overrides them where they overlap.

## SSH agent

VS Code always forwards the host's SSH agent into the container; there is no setting to
turn it off (https://github.com/microsoft/vscode-remote-release/issues/11413). The firewall
stops a loaded key being used to log in anywhere, but code in the container can still use
it to *sign* things, such as git commits. Keep your agent empty while the container is
open (`ssh-add -l` should say it has no identities), or add keys with `ssh-add -c` so
every use needs your approval.

## VPN and DNS

With some Docker setups the container's DNS follows the host's network as it was when
Docker started. Connecting or disconnecting a VPN while Docker is running can then break
DNS in the container: reconnect, or restart your Docker engine. VPN-only hosts 
(e.g. KCL's inference API) are skipped with a warning if
they do not resolve when the container starts.

## Checks

Inside the container:

```bash
sudo -l                          # only the firewall and agent-policy scripts
curl -m 5 https://example.com    # fails when locked down, works with OPEN_WEB=1
grep -c disableBypassPermissionsMode /etc/claude-code/managed-settings.json  # 1 = strict, 0 = relaxed
opencode debug config | jq .permission.bash   # opencode's effective command rules
```

The start-up log shows `AGENT POLICY: strict` or `AGENT POLICY: relaxed`.

If npm or Claude starts failing in a long session, the service address may have changed:
run `sudo /opt/firewall/init-firewall.sh` to refresh them.
