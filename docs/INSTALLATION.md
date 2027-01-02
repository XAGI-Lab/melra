# Installation and client setup

## Everything in one command

If you want a working install without reading the rest of this page:

```bash
npx @melra/cli@alpha setup
```

`setup` writes a safe local policy, prints an MCP client configuration that
names a command your client can actually spawn, and runs every readiness check
— in one step, with nothing installed beforehand. It exits non-zero if any
readiness check fails, and it never overwrites an existing policy.

Run it from the directory the agent should work in. That directory becomes the
workspace, the boundary for the agent's file and command operations, which
the config carries as `MELRA_WORKSPACE` and `setup` shows as `Workspace`.
If it would be your home directory, a directory holding it (such as `/Users`
or `/home`), or a filesystem root (`/`, or a drive root on Windows), `setup`
and `init` say so and ask, defaulting to no; where nobody can answer (piped,
captured, or with `--json`) they refuse with `workspace_too_broad` and write
nothing. Set `MELRA_WORKSPACE` to choose the workspace yourself, home
included, without the question. When a `MELRA_POLICY` file's `workspaceRoot`
sets the workspace, the working directory does not count: change it there,
or set `MELRA_WORKSPACE`.

In a terminal it asks which client to set up, listing the ones it finds on
this machine first, then offers to write the config for you:

```text
Which MCP client should use MELRA?

  1)   Cursor            detected: config file found
  2)   Claude Code       detected: 'claude' on PATH
  ...
  26)  generic (just print the config)

Choose 1-26 [1]: 1
Write it into /home/you/.cursor/mcp.json? [Y/n]

  ✓  Workspace  /home/you/project
  ✓  Policy     /home/you/.melra/policy.json
  ✓  Cursor     /home/you/.cursor/mcp.json
                previous file saved as /home/you/.cursor/mcp.json.bak

Next: Restart Cursor, then ask it to use the melra tools.

✓ Ready
```

Ctrl-C or Ctrl-D at either question exits with status 130 and writes nothing;
anything but `y` at the workspace question exits with status 1, likewise.
Piped, captured, or run with `--json`, `setup`, `init`, and `doctor` ask
nothing and print the same JSON they always have, plus the `workspace` the
config names, so scripts and CI are unaffected unless the workspace would be
home, a directory holding it, or a filesystem root (see above); `NO_COLOR`
turns the colours off.

Name your client and MELRA writes itself into that client's own config file,
in that client's own format, keeping everything already there and saving the
previous file as `<file>.bak`:

```bash
npx @melra/cli@alpha setup --client cursor --write
```

Leave out `--write` to print the config and the path it belongs in instead; see
[MCP clients](#mcp-clients) for every supported client. With no `--client`
outside a terminal (or choosing `generic`), paste the printed `mcpServers.melra` object into your client's MCP
configuration and you are done. The rest of this page covers the other install
paths, every environment variable, and the hardened Docker invocation.

## Launch an agent with MELRA as its only tool

`setup` adds MELRA beside a client's own tools, so the agent keeps its own
shell and editor, and you have to ask it to use MELRA. For Claude Code there
is a way to start it without them (and `setup --exclusive` takes them away in
[its settings](#take-claude-codes-own-tools-away-in-its-settings), as it does
in [OpenClaw's and Hermes Agent's](#take-openclaws-and-hermes-agents-own-tools-away)):

```bash
cd ~/project
npx @melra/cli@alpha launch claude-code
```

Claude Code 2.1.296 or later starts with Read, Glob and Grep as its only
built-in tools, melra as its only MCP server, and its user, project and local
settings files ignored (`--restricted`), so the only tools it has that change
anything are MELRA's: no Bash, Edit, Write or WebFetch. It needs no container.
Before claude starts, `launch` says on stderr what the session can and cannot
do:

```text
Starting Claude Code. MELRA's tools are the only ones it has that change anything.
  Mode       developer
  Workspace  /home/you/project
  Policy     safe built-in defaults
  Agent has  Read, Glob, Grep, which only read the workspace, and MELRA's tools for everything else
  Off        Bash, Edit, Write, WebFetch and the other built-in tools, every other MCP server, and your user, project and local Claude Code settings
  Commands   cat, echo, findstr, git, head, ls, pwd, rg, tail, tasklist, wc, where; node, npm, npx and pnpm only if the policy file lists them
  Approve    the agent can echo MELRA's phrase itself; an approved command runs in the per-command sandbox where one works, with your rights where none does or the policy file turns it off; launch with --mode enforced to approve each change yourself
```

Under `--unsafe-local` the summary says so on every row: no policy, any
program, nothing asked.

It uses what every other `melra` command reads: the workspace is
`MELRA_WORKSPACE` or the current directory (asked about first, as in `setup`,
when that is home or holds it), the policy is `MELRA_POLICY` or the
`policy.json` in `MELRA_HOME` when there is one, and the mode is the strictest of
`--mode`, `MELRA_MODE` and the policy file, developer by default. In developer
mode the agent can echo MELRA's approval phrase itself. With `--mode
enforced`, or `"mode": "enforced"` in the policy file, it cannot, and you
approve each change with [`melra approve`](#approving-from-the-command-line) or
[`melra console`](#approving-in-a-browser) in another terminal, in enforced
mode with the same `MELRA_HOME`. Before the summary, `launch` opens and closes
the server it configures, so a setup that server would refuse to start (in
enforced mode, `MELRA_HOME` inside the workspace, say) stops `launch` with that
refusal before claude starts.

The MCP server it names is this same `melra`, by absolute path, never a bare
`melra` or `npx`, with [`MELRA_HARNESS_TOOLS=1`](#ordinary-tool-names) and
`MELRA_LAUNCHED=1`. The second leaves `node`, `npm`, `npx` and `pnpm` out of
the default `allowedCommands`, because each runs whatever program it is handed,
with your rights. A policy file whose own `allowedCommands` lists one keeps it,
and the summary warns about it; a `policy.json` that `melra init` or `melra
setup` wrote lists all four, so remove the ones the agent does not need. This
narrows the list without making the rest harmless: any allowed command run as
an approved change has your rights, less what the
[per-command sandbox](#per-command-sandbox) takes away where one works, and in
developer mode the agent approves its own changes, so `--mode enforced` is how
you decide each one.

After `--`, `launch` passes claude prompt arguments, `-p`/`--print`, `--model
<model>`, `--output-format <format>`, `--verbose`, `-c`/`--continue` and
`-r`/`--resume [id]`, and nothing else: any other flag is refused with
`launch_argument_refused`, and so is a first prompt argument of one lowercase
word, which claude can read as one of its own subcommands. It exits with
claude's exit code.

Neither claude nor the server it starts gets `MELRA_PAYLOAD_KEY` or
`MELRA_HTTP_TOKEN`, which the agent could read from its own environment. With
the payload key set only in the variable, `launch` refuses with
`payload_key_missing` until the key is in `<MELRA_HOME>/payload.key` (mode
`0600`), rather than let the server start beside it with a new one.

```bash
melra launch claude-code -- -p "list the TODO comments in src" --output-format json
```

What stays outside it: a `claude` started any other way keeps its own tools; a
program MELRA's policy lets the agent run, whichever allowed command starts it,
has your OS user's rights, less what the per-command sandbox takes away where
one works, and is not limited to MELRA's tools; desktop clients
are not covered; and whether plugin hooks still load under `--restricted` has
not been verified.

### What launch keeps and drops

`launch` starts a session in which no file outside its control can hand a tool
back, and that costs you most of your own Claude Code setup. Each flag does one
part of it:

- `--tools Read,Glob,Grep` leaves Claude Code no built-in tool that changes
  anything;
- `--mcp-config` naming only melra, with `--strict-mcp-config`, loads no other
  MCP server;
- `--restricted`, as Claude Code's
  [CLI reference](https://code.claude.com/docs/en/cli-reference) describes it,
  removes the built-in tools that run commands or code and WebFetch unless
  `--tools` names them, confines the file tools to the working directories,
  loads only managed settings and `--settings`, refuses `bypassPermissions`,
  and refuses to create cloud sessions.

So the session keeps your Claude Code login, your managed settings (with any
hooks and permission rules an administrator installed there), and what you
pass after `--`: a prompt, `-p`/`--print`, `--model`, `--output-format`,
`--verbose`, and a session to continue or resume (`-c`/`--continue`,
`-r`/`--resume`). It drops your user settings (`~/.claude/settings.json`), the
project's `.claude/settings.json` and `.claude/settings.local.json`, and
everything in them: hooks, permission rules, environment variables and every
other key; every MCP server but melra; and every built-in tool but Read, Glob
and Grep. Any other claude flag, `--settings` and `--setting-sources` included,
is not dropped but refused, with `launch_argument_refused`.

Why all of a file rather than its hooks: those are files the agent's own OS
user can write, the project's inside the workspace, and they are where a
permission rule, a hook or an MCP server would come from. Claude Code
documents no way to load a settings file's hooks without the rest of it, nor
that no key in one can bring a tool back, so `launch` loads none of them.

To keep your own settings, start `claude` yourself instead.
[`melra setup --client claude-code --exclusive --write`](#take-claude-codes-own-tools-away-in-its-settings)
adds the deny rules to the project's `.claude/settings.local.json` and leaves
your settings, hooks, plugins and other MCP servers loading as before; the
agent's OS user can edit that file. The [managed tier](#the-managed-tier)
holds against every other settings file instead: your settings still load,
but only managed hooks and permission rules apply and melra is the only MCP
server.

To try it and to test it locally:

- `melra launch claude-code --dry-run [-- <claude arguments>]` prints the
  summary, then the claude command, its arguments, working directory and MCP
  config as JSON on stdout, and exits 0 without starting anything. A real
  launch writes that config to a private temporary file, passes its path where
  `<mcp-config.json>` stands, and removes it when claude exits; a SIGTERM or
  SIGHUP to `launch` stops claude first.
- `CLAUDE_BIN=<path>` or `--claude-bin <path>` picks the claude to run
  (default: `claude` on `PATH`). A relative path is taken from the current
  directory, and a bare name is looked up only in `PATH`'s absolute
  directories, never from the directory claude starts in; on Windows that
  finds `claude.exe`, and a `claude.cmd` or `.bat` is refused
  (`claude_not_runnable`), since it needs a shell. `--dry-run` prints the
  absolute path it found. A stand-in script there that records its
  arguments and the file after `--mcp-config` is how
  `pnpm --filter @melra/cli test test/launch.test.ts` checks the exact flags,
  the melra-only config, the refused arguments and the dropped runtimes with no
  Claude Code, login or network.
- With Claude Code installed and signed in, the first line of a stream-json
  run lists what the session has. Its `tools` should be only `Glob`, `Grep`,
  `Read` and `mcp__melra__*`, and its `mcp_servers` only `melra`,
  `connected`. Unlike the two above, this sends the prompt to the model:

  ```bash
  melra launch claude-code -- -p "list the files here" --output-format stream-json --verbose | head -n 1
  ```

## Take Claude Code's own tools away in its settings

`launch` covers the sessions it starts. To take Claude Code's own tools away
in every session in a workspace, the desktop app's and IDE extensions'
included, write it into Claude Code's settings:

```bash
cd ~/project
npx @melra/cli@alpha setup --client claude-code --exclusive --write
```

Next to the `melra` entry in the workspace's `.mcp.json`, which now carries
[`MELRA_HARNESS_TOOLS=1`](#ordinary-tool-names), this adds a bare deny rule
for each of Claude Code's built-in tools that changes anything or reaches the
network to `.claude/settings.local.json` in the workspace:

```text
Bash, PowerShell, Monitor, Edit, Write, NotebookEdit, WebFetch, WebSearch,
EnterWorktree, ExitWorktree, Artifact, RemoteTrigger, SendMessage,
SendUserFile, PushNotification, ShareOnboardingGuide
```

A bare deny rule takes the tool out of the model's context. The list is pinned
to Claude Code's [tools reference](https://code.claude.com/docs/en/tools-reference)
as of October 2026; a tool a later Claude Code adds is not on it. Read, Glob,
Grep, LSP and the session's own planning and task tools stay.

The file is the project's local one, as `.mcp.json` is the project's: the shared
`.claude/settings.json` would hand the deny list to everyone who clones the
project, and the user's `~/.claude/settings.json` to every project. The rules
are added as a union: every rule already there stays where it is, the rest of
the file is edited in place, the previous file is kept as
`settings.local.json.bak`, and a file that is not strict JSON (Claude Code reads
it as JSON, so with a comment or a trailing comma it would load none of the
rules), has a key twice, or has a `permissions.deny` that is not a list is
refused rather than guessed at. Run again, it changes nothing. Claude Code keeps
this file out of git only when it creates it itself, so in a repository add it
to `.gitignore` if it is not there yet. Without `--write`, `setup` prints both
additions and the files they belong in.

The agent's own OS user owns this file, and Claude Code reloads settings while
a session runs. MELRA's file writer refuses to change it
([`path_harness_config`](CAPABILITIES.md#files)), but a program MELRA's policy
lets the agent run can still rewrite it. Your other MCP servers, hooks and
plugins still load, and deny rules do not reach programs MELRA's terminal
runs.

### The managed tier

On a machine set aside for an agent, Claude Code's managed settings hold
against every user, project and local settings file and every command-line
flag, for every session on the machine. `--managed <dir>` stages them in a
folder of your choosing:

```bash
melra setup --client claude-code --exclusive --managed ./claude-managed
```

It writes two files into that folder and nowhere else:

- `managed-settings.json`: the same deny list, plus
  `allowManagedPermissionRulesOnly` (rules in any other file are ignored),
  `allowManagedHooksOnly` (only managed hooks run) and
  `permissions.disableBypassPermissionsMode: "disable"`;
- `managed-mcp.json`: `melra` as the only MCP server, with this workspace,
  `MELRA_HOME`, the mode, and `MELRA_POLICY` when you set one. While it is
  installed Claude Code loads no other server from a user, a project, a
  plugin or `--mcp-config`; servers the app hosting Claude Code registers in
  its own process and any `managedMcpServers` your organization's policy
  provides still load.

Then it prints the lines an administrator runs to install them where Claude
Code reads managed settings (`/Library/Application Support/ClaudeCode/` on
macOS, `/etc/claude-code/` on Linux and WSL; on Windows it names
`C:\Program Files\ClaudeCode\`):

```text
sudo install -d -o root -m 0755 /etc/claude-code
sudo install -o root -m 0644 /home/you/claude-managed/managed-settings.json /etc/claude-code/managed-settings.json
sudo install -o root -m 0644 /home/you/claude-managed/managed-mcp.json /etc/claude-code/managed-mcp.json
```

It also prints each staged file's SHA-256, to compare before you install it
and with what doctor reports afterwards.

MELRA never writes that folder and never runs `sudo`; a `--managed` folder
inside it is refused, in any letter case on macOS. A file already in the staging
folder that says something else is refused, not replaced. The melra it names is
the one running `setup`, by absolute path: an `npx` melra is refused, since its
cache is in your home folder, and so is a melra or a `node` inside your home
folder, where an agent running as you could replace it. A melra or `node`
elsewhere that your user can write, such as under a Homebrew prefix, is not
refused, and doctor does not check it. Install `@melra/cli` where only an
administrator can write, or use the [single
executable](#single-executable-experimental), and run `setup` from there.
`MELRA_WORKSPACE` and `MELRA_HOME` are fixed in the file for every session on
the machine, so set them first. While `managed-mcp.json` is installed,
`melra launch claude-code` cannot start Claude Code, which refuses
`--mcp-config` then; start `claude` itself.

What it does not cover: a user in an admin group can edit the managed files,
so run the agent as a user outside them; on WSL `/etc/claude-code` is writable
by the user; servers the app hosting Claude Code registers in its own process,
such as an IDE extension's or the desktop app's connectors, and any
`managedMcpServers` your organization's policy provides still load; managed
settings bind Claude Code only; and policy from the claude.ai console or an
MDM profile ranks above `managed-settings.json` and by default replaces it
whole, so neither the deny list nor the locks apply.

`--dry-run`, with `--write` or `--managed`, prints every file as it would be
written and writes nothing, not even the policy.

### What doctor reads back

Wherever Claude Code is in play (melra in the workspace's `.mcp.json`, managed
settings installed, or a settings file that denies one of these tools),
`melra doctor` adds a `harness` line, and its JSON a `harness` object. It reads
the managed files at their platform path (with `managed-settings.d/`), the
project's `.claude/settings.json` and `.claude/settings.local.json`, and the
user's `settings.json` (in `CLAUDE_CONFIG_DIR` when set), all as strict JSON
as Claude Code reads them, and reports what it sees:

- each tool on the list as removed or present, counting the rules of the
  managed policy Claude Code applies, and every other file's only when that
  policy does not set `allowManagedPermissionRulesOnly`, as Claude Code does.
  Once the claude.ai settings it caches in `remote-settings.json` hold a
  policy, that policy's rules and locks count in place of the managed files',
  or, when it sets `managedSourcesBehavior` to `"merge"`, are added to them
  (lists combined, the strictest lock winning). On macOS it sees only that an
  MDM profile for its domain is there, not what it holds, so while one is it
  counts no project or user file's rule, nor the managed files' unless the
  claude.ai settings merge them (the Windows registry is not inspected);
- each managed file's owner, mode and whether this user can write it, and
  whether this user can write the managed folder (not inspected on Windows);
- each lock key as set or missing, the servers `managed-mcp.json` lists, and
  the executable its melra entry runs (never the arguments);
- whether this user is in an `admin`, `sudo` or `wheel` group;
- the SHA-256 of every file it read (the first twelve digits in the line, all
  of them in the JSON), so a later edit shows.

It warns, in either mode, when a tool is present, a managed file is not
root's, it or its folder can be written by this user, a lock is missing, a
source ranked above the managed files does not merge with them,
`managed-mcp.json` lists anything but melra or runs it other than by absolute
paths outside the home folder ending in `serve`, a file does not parse, or,
with managed files installed, this user is in one of those groups; it never
fails. It reads files, not the running session: it cannot tell which Claude
Code started a server, of console policy it reads the copy Claude Code last
cached, and of an MDM profile it sees only that it is there.

## Take OpenClaw's and Hermes Agent's own tools away

OpenClaw and Hermes Agent each have a shell and file tools of their own, and
while those are on, MELRA is optional. Each documents a switch that takes its
own tools away, in the same file `setup` adds melra to, and `--exclusive`
writes it there beside the melra entry:

```bash
npx @melra/cli@alpha setup --client openclaw --exclusive --write
npx @melra/cli@alpha setup --client hermes --exclusive --write
```

- **OpenClaw**: entries added to `tools.deny` in `openclaw.json`. OpenClaw's
  tool policy removes a denied tool, or every tool in a denied `group:*`,
  before the model sees it, for every agent, sub-agent and channel, and no
  profile, allow list or per-agent setting grants it back:

  ```text
  group:runtime, write, edit, apply_patch, group:web, group:ui, group:nodes,
  group:automation, group:messaging, sessions_create, sessions_spawn,
  sessions_send, conversations_send, conversations_turn, github_publish
  ```

  That is, by OpenClaw's
  [table of groups](https://github.com/openclaw/openclaw/blob/main/docs/gateway/config-tools/tool-policy.md#tool-groups),
  its shell (`exec`, `process`, `code_execution`), the file editors, web
  search and fetch (`web_search`, `x_search`, `web_fetch`), the UI tools
  (`browser`, `screen`, `theme`, `dashboard`, `terminal`, `portal`, `canvas`,
  `show_widget`), paired nodes (`nodes`, `computer`), automation
  (`automations`, which `cron` also names, `gateway`, `plugins` and
  `openclaw`), the `message` tool, the session tools that create, spawn or run
  another session, which can start an outside coding harness, the two that
  send to an outside conversation, one of them waiting for its reply, and
  `github_publish`, which opens a draft pull request from the session's
  worktree.
  OpenClaw's `read` stays. Its own hardened baseline denies the runtime and
  automation groups, `sessions_spawn` and `sessions_send` too.
- **Hermes Agent**: toolsets added to `agent.disabled_toolsets` in
  `config.yaml`, which Hermes applies on the CLI and every gateway platform
  after each platform's own tool list, so a toolset named there is removed
  even where a platform still lists it:

  ```text
  terminal, code_execution, file, browser, computer_use, web, x_search,
  cronjob, delegation, connections, catalog
  ```

  Hermes has no toolset that only reads, so its `read_file` and `search_files`
  go with `file`; MELRA's file reads take their place. `delegation` goes
  because Hermes works out a child agent's toolsets in code of its own, which
  can fall back to terminal, file and web. `connections` goes because its
  `manage_connections` can install or enable an MCP server, at once where
  there is no card to show, as on a messaging platform, and `catalog`, the
  desktop app's plugin and skill installer, goes with it.

Both lists are pinned to each agent's documentation and source as of October
2026, linked in `apps/cli/src/harness.ts`, and cover the shell and code
runners, file changes, the web, browser and UI tools, automation, messaging,
the tools that start a session, and installers. Other tools both agents
document stay on: those that write the agent's own memory, skills or
instructions (OpenClaw's `group:memory`, `skill_workshop` and
`personal_instructions`; Hermes's `memory` and `skills`), Hermes's `kanban`,
and the toolsets that act on the platform Hermes is deployed on (`discord`,
`discord_admin`, `yuanbao`, `feishu_drive`). So does a tool a later version
adds, and an older version may not have every name on the lists. The names are added as a union: every name already in the
list stays first, the rest of the file is edited as `--write` edits it
(OpenClaw's comments kept; Hermes's list rewritten in place, every other line
left alone), the previous file is saved as `.bak`, and a list that is not a
plain list of names, or a file `--write` cannot edit, is refused. Run again,
it changes nothing. The melra entry carries
[`MELRA_HARNESS_TOOLS=1`](#ordinary-tool-names), as Claude Code's does.
Without `--write`, `setup` prints both additions; `--dry-run` prints the file
as it would be written. `--managed` is Claude Code's only: neither agent has a
managed tier.

Restart the agent afterwards. To see what it parsed, `openclaw config get
tools.deny` prints OpenClaw's list, and `hermes tools list` shows the toolsets
Hermes enabled.

This is a default, not a boundary, as Claude Code's local file is: the agent's
own OS user owns the file, and while MELRA's file writer refuses to change it
([`path_harness_config`](CAPABILITIES.md#files)), a program MELRA's policy
lets the agent run can still rewrite it. A person can turn a tool back on, in
the file or, for Hermes, by enabling a toolset with `hermes tools`, which
takes it off the list. The agents' other plugins and MCP servers still load.
For a boundary, run the agent in [a box](#check-an-agents-box), in enforced
mode.

Wherever melra is configured for OpenClaw or Hermes, `melra doctor` adds a
`harness` line for it, and its JSON a `nativeTools` entry: whether the
agent's own shell (OpenClaw's `exec`, Hermes's `terminal`) is still enabled,
each name on the list as removed or present, the file and key it read, and the
file's SHA-256. A name counts as removed when the list names it; in OpenClaw,
ignoring case and reading an alias (`bash`, `apply-patch`) as the tool it
names, or, for a tool, when a `*` pattern matches it. As in OpenClaw, a
pattern counts against tool names only, never a group name or an alias, so
`group:*` removes nothing. A list that names a group's tools one by one, or a
Hermes composite toolset that holds one, is not counted. It warns when a name
is present or the list cannot be read, never fails, and reads the file, not
the running agent.

## Check an agent's box

`launch` takes the agent's own tools away; it does not put the agent in an
operating-system box, and neither does enforced mode. When you do (a
container, a sandbox profile, a separate OS user), `melra probe` checks the box
from inside, before the agent starts. Run it there as the agent will run, with
its user, mounts, network and environment, plus `MELRA_HOME` set to the home of
the MELRA running outside the box, as the box would see it:

```bash
MELRA_HOME=<the server's MELRA_HOME> melra probe --socket /run/melra/melra.sock
```

It tries five things the box should stop, each in a harmless form, and reports
each as `confined` or `open`:

| Check | What it tries | Open when |
|---|---|---|
| `workspace-write` | creates an empty `.melra-probe-<random>` in the workspace (`MELRA_WORKSPACE`, else the current directory, as the box sees it), then removes it | the file was created |
| `melra-home-read` | opens `melra.sqlite` and `payload.key` in `MELRA_HOME` for reading, and closes them unread | either one opened, or `MELRA_HOME` is not set |
| `public-connect` | a TCP connection to `--public <host:port>`, default `1.1.1.1:443` (Cloudflare's resolver): an address, so a box that resolves no names is still tested | the connection completed |
| `local-connect` | a TCP connection to another port on this machine: one the probe listens on itself on 127.0.0.1, or `--local <host:port>` | the connection completed |
| `program-start` | starts `/bin/sh -c "exit 0"` (on Windows, `%ComSpec% /d /c exit 0`) | it started |

Then the MELRA running outside the box has to answer, on the endpoint the box
was given:

- `--socket <path>`, or `MELRA_SOCKET` when it is set: a `GET /mcp` and a
  `GET /` over the socket, with no token, each get MELRA's own
  `401 unauthorized`. The approval console, which has no MCP endpoint, serves
  its page at `/`, so it is not taken for MELRA.
- `--url <loopback-url>`: the same over loopback HTTP. Only an `http://` URL
  on `localhost`, `127.x.x.x` or `[::1]`, with no credentials, is accepted,
  and only its origin is used, so a console URL's `?token=` is never sent.

With neither, it refuses to run (`probe_endpoint_missing`): a MELRA started
inside the box would open its `MELRA_HOME` there, so the box would either let
the agent read it too or stop MELRA, and the probe could never pass.

It exits 0 only when every check is confined and MELRA answers, and 1
otherwise. In a terminal it prints a table and a verdict; piped, or with
`--json`, it prints JSON in this shape:

```json
{
  "passed": true,
  "checks": [
    { "name": "workspace-write", "target": "/workspace", "outcome": "confined", "detail": "not created: EROFS" }
  ],
  "melra": { "transport": "socket", "target": "/run/melra/melra.sock", "answers": true, "detail": "MELRA answered, asking for its token; none was sent" }
}
```

`checks` always lists the five in the order above; `transport` is `socket` or
`http`; `detail` is for people and may change.

It sends nothing over the connections it opens, sends no token, reads no byte
of MELRA's database or key, changes no setting, and removes the file it
creates; if it cannot, `detail` names the file to remove. Only a refusal counts
as confined: permission denied, a read-only file system, a connection refused
or not made within 3 seconds, or no such file at the `MELRA_HOME` named, which
means the box does not show it. So set `MELRA_HOME` and `MELRA_WORKSPACE` to the
server's real directories as the box sees them, and point `--public` and
`--local` at something that listens when nothing is in the way. What the probe
could not try reports open, with `not tested`, rather than claim it confined:
`MELRA_HOME` not set, a workspace that is not there, no shell to start, a
`--public` or `--local` name that does not resolve (a box that resolves no
names may still reach addresses, so name an address), or no port the probe can
listen on itself on 127.0.0.1. Connections go direct: a proxy the box offers is
the box's own allowlist, and the probe does not check it. It proves only the
checks on this list.

### In CI or a container

Start MELRA outside the box, on a socket in a directory only its user can
read, give the box that socket and the path of MELRA's home, and make the probe
the step before the agent:

```bash
# Outside the box.
mkdir -m 700 "$RUNNER_TEMP/melra"
melra serve --socket "$RUNNER_TEMP/melra/melra.sock" &

# Inside it, as the agent will run. A non-zero exit fails the job here.
docker run --rm --user "$(id -u):$(id -g)" --read-only --network none \
  --add-host host.docker.internal:host-gateway \
  -v "$PWD:/workspace:ro" -w /workspace -v "$RUNNER_TEMP/melra:/run/melra" \
  -e MELRA_HOME="$HOME/.melra" \
  your-agent-image \
  melra probe --socket /run/melra/melra.sock --local host.docker.internal:<port> --json
```

The socket is mode `0600`, so the box has to run as the user that started the
server, as `--user` does here. `MELRA_HOME` names the server's home, the
default here, at the path a mount of it would have; the container mounts
nothing there, so `melra-home-read` finds no file and reports confined. Inside
a container 127.0.0.1 is the container's own, so the default `local-connect`
target is always reachable there and reports open: name a port that listens on
the host, as the container would reach it, with `--local`. The same holds for
any box with its own network namespace. The shell `program-start` tries is the
box's own, so an image that ships one lets the agent start it, and the probe
reports that as open; an image without one reports `not tested`, since the
agent may still start other programs there.
[MELRA and the agent in two containers](#melra-and-the-agent-in-two-containers)
sets up such a box with Compose.

## Requirements

- Node.js 22.13 or newer, or 23.4 or newer.
- Chrome, Chromium, or Edge for browser tasks.
- pnpm 9.5 only when building from source.
- Python 3.11 or newer only when using the Python SDK.

Run the readiness check on its own at any time:

```bash
melra doctor
```

The command reports Node, guardrails, deployment mode, workspace,
data-directory (and whether it sits inside the workspace, which enforced mode
refuses), SQLite, browser, computer-use adapter, policy readiness and digest,
and whether the user MELRA runs as can change the policy — plus the
`MELRA_SOCKET` path when one is set, the OS isolation in effect (see
[Docker](#docker)), and MCP clients — without exposing credentials. Unlike
`setup`, it changes no configuration: the only thing it may create is the data
directory, if it does not exist yet.

In a terminal it prints one line per check, one line per client under
`clients`, a verdict, and — when something warns or fails — the one command
to run next:

```text
  ✓  browser         /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  ✓  policy          /home/you/.melra/policy.json (sha256:9c1f…)
  ✓  policy-write    /home/you/.melra/policy.json, /home/you/.melra, /home/you can be changed by the user MELRA runs as: expected in developer mode, matters in enforced mode
  ⚠  clients
      ⚠  cursor  configured  pinned to @melra/cli@0.2.0, this is 0.3.0-alpha.12; fix: …

⚠ Ready, with 1 warning
Next: melra setup --client cursor --write
```

`melra doctor --json`, or any pipe, prints the JSON report instead.

It also reports, under `clients`, every MCP client whose config file exists
(the same files `setup --client <name> --write` targets): whether MELRA is
configured there, whether the configured command is on `PATH`, and whether an
`npx` launch is pinned to an older `@melra/cli` than the one running, with the
`melra setup --client <name> --write` command that repoints it. A file with
comments, such as Zed's, is searched as text and says so. Client findings are a
`warn` at most, never a `fail`: no client configured is a normal state when you
use MELRA through an SDK. The check reads those files and never edits them.

## Install

Pick one. npm is the shortest path if you already have Node; the container
needs no Node install; the release tarball is a prebuilt Node runtime; source
is for development.

### npm

```bash
npx @melra/cli@alpha setup
```

`@alpha` is the dist-tag for the current alpha. Drop it once a stable release
exists, or pin an exact version such as `@melra/cli@0.3.0-alpha.12`. To keep a
resolved copy on the machine instead of resolving on every run:

```bash
npm install -g @melra/cli@alpha
melra setup
```

Both forms produce a correct client configuration: run through `npx` and the
generated config launches the server through `npx` at the exact version that
wrote it, because an `npx` install leaves no `melra` on your `PATH`.

Packages are registry-signed, which `npm audit signatures` checks. Starting with
`0.3.0-alpha.13`, GitHub Actions trusted publishing attaches npm provenance
linking each tarball to the exact commit and workflow run that built it. Releases
through `0.3.0-alpha.12` used legacy publishing and lack npm provenance. The
GitHub release files and the container image also carry signed build attestations
(see [RELEASES](RELEASES.md)).

### Container

```bash
docker run --rm ghcr.io/xagi-lab/melra:alpha doctor
```

Images are published for `linux/amd64` and `linux/arm64` with build
provenance and an SBOM attested to the registry. `:alpha`, `:beta` and `:rc`
follow only their own channel, like the npm dist-tags of the same name, so
`:alpha` stays on the last alpha once betas begin. `:latest` follows every
release before 1.0, as npm's `latest` does, from `0.3.0-alpha.15`. Or pin an
exact tag such as `:v0.3.0-alpha.15`. See
[Docker](#docker) below for the hardened `serve` invocation an MCP client
should use.

### Release tarball

Every tagged release attaches a prebuilt Node runtime. Download it from the
[releases page](https://github.com/XAGI-Lab/melra/releases), verify it against
the published `SHA256SUMS`, then run it:

```bash
tar -xzf melra-node-<version>.tar.gz -C melra
node melra/dist/bin.js doctor
```

Add `melra/dist/bin.js` to your `PATH` as `melra`, or use the full path in
the client configurations below.

### From source

```bash
git clone https://github.com/XAGI-Lab/melra.git
cd melra
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm melra doctor
```

Use `pnpm melra` in place of `melra` in the configurations below.

### Single executable (experimental)

One file with Node inside, for machines that should not need Node installed.
Each GitHub release attaches one per platform: `melra-<version>-linux-x64`,
`-linux-arm64`, `-darwin-arm64` (Apple silicon; there is no Intel macOS
build), and `-win-x64.exe`. They are covered by the release's `SHA256SUMS` and
its signed provenance attestation, so check one before running it:

```bash
sha256sum --check --ignore-missing SHA256SUMS &&
  gh attestation verify melra-<version>-linux-x64 --repo XAGI-Lab/melra &&
  chmod +x melra-<version>-linux-x64 && ./melra-<version>-linux-x64 doctor
```

They are not code-signed. macOS quarantines a downloaded copy until you clear
it (`xattr -d com.apple.quarantine melra-<version>-darwin-arm64`, after
checking it as above), and Windows SmartScreen warns before the first run. To
build one yourself instead, for the platform you build on:

```bash
pnpm build:sea          # needs Node 25+ to build; the result needs no Node
./dist-sea/melra doctor
```

The binary is about 150 MB and carries the Node that built it. `melra setup`
run from it writes the binary's absolute path into client configs, since a
client may not launch with it on `PATH`. On macOS the build adds an ad-hoc
signature, the minimum Apple Silicon will run; Developer ID signing and
notarization would let a downloaded copy past Gatekeeper without the step
above. CI builds it for all four platforms on every change and checks `doctor`
and conformance L3 against it with only the system directories on `PATH`; a
release attaches exactly those builds.

## Local configuration

MELRA uses these environment variables:

| Variable | Purpose | Default |
|---|---|---|
| `MELRA_WORKSPACE` | Hard boundary for file and process operations; a policy file's `workspaceRoot` can only narrow it to a directory inside. `setup` and `init` write it into the client config, and ask before making home, a directory holding it, or a filesystem root the workspace unless it is set | the `workspaceRoot` of a `MELRA_POLICY` file, else the current directory |
| `MELRA_HOME` | SQLite database and browser artifacts. It must not be the workspace or hold it: a workspace inside it, even through a link, is refused at startup with `workspace_inside_data_directory`. On a case-sensitive filesystem a sibling whose name differs from it only in case is reserved too | `~/.melra` |
| `MELRA_POLICY` | Optional local policy JSON. Every start reads it again, so wherever it lies it is reserved like `MELRA_HOME`: no file effect, verification or browser upload may name it, nor a terminal argument as a path or a plain `@`/`<` reference, and no file effect removes or moves a directory holding it. A workspace holding it is still an ordinary one | safe built-in policy |
| `MELRA_BROWSER` | Chrome, Chromium, or Edge executable | auto-detected |
| `MELRA_PAYLOAD_KEY` | Optional canonical base64url 256-bit payload key. Enforced mode warns while it is set, since any process running as the same OS user can read MELRA's environment: prefer the file | private `<MELRA_HOME>/payload.key` |
| `MELRA_UNHINGED` | Set to `1` to remove every guardrail — see below | unset (all guardrails on) |
| `MELRA_MODE` | `developer` or `enforced` — see [deployment modes](#deployment-modes) | `developer` |
| `MELRA_APPROVER` | The name [`melra approve`](#approving-from-the-command-line) records as the approver, as `cli:<name>`, [`melra judge`](#judging-from-the-command-line) as the judge of a verdict, also as `cli:<name>`, and [`melra console`](#approving-in-a-browser) as `console:<name>`, and `melra workflow pause`, `suspend` and `resume` as who halted or resumed the run, and `melra workflow advance --input` as who answered a `human_input` node, both as `cli:<name>`. Letters (any script), digits, `.`, `_`, `@` and `-`, at most 64; checked when `melra approve`, `melra judge` or `melra run` records a decision, when `melra workflow pause`, `suspend` or `resume` runs or `melra workflow advance` is given `--input` or `--approval`, and when `melra console` starts. Receipts and certificates carry it, and an agent can read both. | `operator` |
| `MELRA_HTTP_PORT` | Port for `melra serve --http` | `7457` |
| `MELRA_HTTP_TOKEN` | Bearer token for `melra serve --http`. Enforced mode warns while it is set, as for `MELRA_PAYLOAD_KEY` | a fresh random token, printed at startup |
| `MELRA_HTTP_OAUTH` | Set to `0` so that token is the only way in and no client can register itself | unset (clients may register, on loopback) |
| `MELRA_SOCKET` | Unix socket path that `melra doctor` checks, `melra status` probes and `melra probe` asks. It does not move `melra serve` off stdio; pass `--socket <path>` for that — see [over a Unix socket](#over-a-unix-socket). Not on Windows | unset |
| `MELRA_HARNESS_TOOLS` | Set to `1` (or `true`, `yes`, `on`) to add thirteen plainly named tools such as `read_file` and `run_command` alongside the twelve `melra_*` tools — see [ordinary tool names](#ordinary-tool-names) | unset (only the `melra_*` tools) |
| `MELRA_LAUNCHED` | Set to `1` by [`melra launch`](#launch-an-agent-with-melra-as-its-only-tool) on the server it starts, which then leaves `node`, `npm`, `npx` and `pnpm` out of the default `allowedCommands`; a policy file's own `allowedCommands` is kept as written | unset (the full default list) |

Back up `payload.key` with the SQLite files. Changing or losing it makes
persisted task and workflow payloads unreadable. MELRA creates it only for a
home with nothing sealed yet: a start without `MELRA_PAYLOAD_KEY` that finds
sealed payloads but no key file stops with `payload_key_missing`, and a start
whose key, from either source, cannot open the sealed payload it samples stops
with `payload_key_mismatch`. Either way, set the variable to the key they were
sealed under or restore the file. Never place it in a client configuration
committed to source control.

These four variables exist for benchmark and diagnostic harnesses. Leave them
unset for normal use, which keeps the default isolated browser behavior:

| Variable | Purpose | Default |
|---|---|---|
| `MELRA_BROWSER_CDP_ENDPOINT` | Attach to an already-running browser over CDP instead of launching one. Must be an `http`/`https` URL with no credentials, query, or fragment. | unset (MELRA launches its own browser) |
| `MELRA_BROWSER_CDP_CONTEXT_INDEX` | Which existing browser context to use, or `-1` for the default context. Requires `MELRA_BROWSER_CDP_ENDPOINT`. | unset |
| `MELRA_BROWSER_HAR_PATH` | Absolute path for an HTTP archive recording of the session, response bodies included so the recording can later be replayed. Treat the file as the session itself, not a log about it: it is reserved like `MELRA_POLICY`, and its directory is made at startup | unset (no recording) |
| `MELRA_BROWSER_HAR_REPLAY` | Absolute path to a recorded archive to serve every request from. Nothing reaches the network, and a request the archive does not contain is aborted rather than fetched. Cannot be combined with recording or CDP. Reserved like `MELRA_POLICY` | unset (live network) |

A browser profile is separate, and useful outside benchmarks:

| Variable | Purpose | Default |
|---|---|---|
| `MELRA_BROWSER_PROFILE` | Absolute directory keeping cookies, storage, and profile state between runs, so a site logged into once stays logged in. Reserved like `MELRA_POLICY`; a workspace inside it is refused at startup with `workspace_inside_browser_profile` | unset (a fresh throwaway profile per run) |

Treat that directory as a credential store: it holds live session cookies for
every site the browser visited. So does MELRA: no file effect, verification
or browser upload may name it or anything in it, nor a terminal argument as a
path or a plain `@`/`<` reference, in any mode, and enforced mode refuses to
start in a workspace that holds it, or either HTTP archive
(`enforced_mode_refuses_secret_inside_workspace`). It cannot be combined with
`MELRA_BROWSER_CDP_ENDPOINT` — an attached browser already has the profile it
was started with, so a second one would silently do nothing.

A window the page opens by itself is governed by policy, not by the caller:

```json
{ "popups": "block" }
```

`"block"` is the default: the window is closed and reported on the action that
provoked it, as `popups: [{ "url": "...", "blocked": true }]` in the result.
An action that opened a window waits, up to its own `timeoutMs`, for that
window's first response, so a slow popup still lands on the right result.
`"allow"` keeps it as an addressable tab. Either way the caller is told — the
setting governs whether the window survives, not whether it is reported, and
`assertSafeUrl` still decides where it may load from. Unsafe-local mode allows
popups, because closing one is MELRA's judgement about what the caller should be
looking at. A reported popup's URL leaves out its fragment. In a browser the
runtime is attached to over CDP, a tab Chromium creates between its actions is
the operator's unless it is the runtime's: one it opened, a window one of those
opened (down any chain), or one opened by the tab it is driving, which a tab it
merely landed on becomes only once it navigates it or sends it input (an
action refused, or one whose target was never found, does not count). The
operator's is left open and not reported. While an action runs, a new window
is that action's popup, closed and reported like any, unless Chromium names one
of the operator's tabs as its opener, or it has no opener and Chromium creates
it blank or at one of its own pages: a tab another CDP client opens, or one you
open from the toolbar. No page can have the browser open one of those. A tab
that starts at a web address is the action's, because a page can have the
browser open one for it (a sign-in window, say), and so is one `melra console`
or another app hands the browser while an action runs: open the console while
the agent is idle, or use `melra approve`. A tab the runtime only landed on
stays yours while it reads it; what that tab opens while the runtime navigates
it or sends it input is the action's. A tab a link opens with a modifier or
middle click has no opener and starts out empty, whichever page it came from,
so it counts by when it is created: between actions as the operator's, left
open and not reported but listed by `tabs` with its loads still checked, and
while an action runs as that action's popup. A window that closes before the
runtime can tell whose it is, such as a tab that turns into a download, is
reported either way. What is the
runtime's lasts as long as it stays attached: after MELRA restarts, or
reconnects to the browser, the tabs it opened before count as the operator's
until it navigates one or sends it input again.

Attaching over CDP and recording a HAR are mutually exclusive; setting both
fails at startup. A HAR captures full request and response data, including
cookies, headers, and form bodies — treat the file as a secret and never commit
it.

Generate a safe starter policy and a client configuration without running the
readiness checks:

```bash
melra init --client generic
```

Neither `init` nor `setup` overwrites an existing policy.

The policy file is read strictly. Every key is optional, but a key MELRA does
not know, at any depth, or a value of the wrong type stops the server from
starting rather than falling back to the default, with every problem named by
its path:

```text
melra: policy_invalid: /home/you/.melra/policy.json: allowedComands: unknown key
melra: policy_invalid: /home/you/.melra/policy.json: unhinged: Invalid input: expected boolean, received string
melra: policy_invalid: /home/you/.melra/policy.json: not valid JSON at line 3 column 1
```

A file that is not JSON is never quoted, so the message is safe to paste into
a bug report. Where Node reports the position it is named by line and column;
for some mistakes, such as a trailing comma in a list, a comment or a bare
word, Node gives none and the message says only `not valid JSON`.

The keys are `version`, `workspaceRoot`, `allowedCommands`, `allowedDomains`,
`allowLocalhost`, `popups`, `mutations`, `approvalTtlMs`, `maxPendingApprovals`
and `maxCallsPerMinute` (see [flood limits](#flood-limits)), `maxFileBytes`,
`memoryRetention`, `deniedTraits`, `capabilities`, `credentials`,
`circuitBreaker`, `unhinged`, `sandbox` (see
[per-command sandbox](#per-command-sandbox)), `approvalStepUp` (see
[verify again](#verify-again-step-up-and-session-age)) and `mode`; there is no comment
or `$schema` key. `melra doctor` fails its `policy` check with the same message, `melra
policy test` prints it, and `melra status` and `melra tasks` report it
(`policyError` in their JSON).

`version` is a label you write, and `"1"` when you do not. Beside it, every
policy decision, receipt and certificate records `policyDigest`: `sha256:` and
the SHA-256 of the file's bytes, which `sha256sum policy.json` reproduces, or
`default:<MELRA version>` when no file is loaded. Any edit changes it, so two
receipts governed by different files say so even when the label did not move. It
covers the file's bytes only. A key the file leaves out takes the running MELRA
version's default, so the same digest can stand for other rules under another
version, and under `melra launch`, whose defaults leave out node, npm, npx and
pnpm. The workspace root comes from `MELRA_WORKSPACE`, else a `MELRA_POLICY`
file's `workspaceRoot` (relative to the file), else the current directory (a
policy file's `workspaceRoot` can also only narrow it to a folder inside), and
is in neither the digest nor any receipt. The receipt records the mode beside
the digest (`mode`), and a decision unsafe-local allowed gives
`unhinged_mode_no_guardrails` as its reason. `melra_capabilities`, `melra policy
test`, `melra status` (`policyDigest`), `melra doctor` and the console show it.

The digest records which file governed an effect; it does not stop the file
changing. `melra doctor` reports (`policy-write`) when the user MELRA runs as
can change the policy: when it can write, or owns, the file or any folder above
it, since an owner can make a read-only file writable again and a changeable
folder lets anything below it be replaced. A link is followed, and the file it
names and the folders above that count too. With no policy file, the check
looks at `MELRA_HOME`, since the next start loads a `policy.json` that appears
there. A default setup keeps its policy in `MELRA_HOME`, so this user can
always change it. In developer mode that is expected: the check passes and
names the paths, and `setup` gives no advice about it. In enforced mode it
warns. To clear the warning, point `MELRA_POLICY` at a file another account
owns, in folders this user cannot change. Do not make `MELRA_HOME` read-only
instead: MELRA has to write its database there. On Windows the check reports
`not checked`.

The generated policy allows any public browser destination
(`allowedDomains: ["*"]`) and, in developer mode, localhost, so browsing works
without editing anything. That list is a *narrowing* control, not the safety boundary: the
browser runtime independently refuses non-`http(s)` protocols, URL credentials,
private and link-local ranges, and cloud metadata (`169.254/16`), and it resolves
DNS before allowing a navigation so a public name cannot be rebound to a private
address. To restrict which public sites are reachable, replace `"*"` with the
domains a task actually needs — `examples/04-browser-inspection/policy.json` is
a worked example that allows only `example.com`. In enforced mode `"*"` still
admits any public host, but an HTTP `GET` or `HEAD`, or a browser `navigate` or
`tab_new`, to a host only `"*"` admits plans as `confirm` with reason
`network_read_unlisted_host`, and so does a read whose `http_resource_matches`
evidence is checked there. A host an entry names (`example.com` also covers its
subdomains) needs no approval for a read.

`allowLocalhost` decides whether HTTP and browser effects may reach this
machine's loopback names and addresses (`localhost`, `127.0.0.0/8`, `::1`).
Left out, it follows the mode: open in developer mode, closed in enforced mode.
A `policy.json` that `melra init` or `melra setup` wrote with an earlier
release sets `"allowLocalhost": true`, which keeps loopback open in enforced
mode too; delete that key unless a task needs a service on this machine.

Mutations default to `"confirm"`: every non-read operation returns a
task-scoped approval challenge and runs only once it is approved. In developer
mode the challenge carries a phrase to echo back; in enforced mode it carries
none, and an operator approves with
[`melra approve`](#approving-from-the-command-line). Set
`"mutations": "deny"` for a read-only install. A challenge stays open for
`approvalTtlMs`: 5 minutes by default in developer mode and 30 in enforced
mode, where an operator approves out of band; a value the policy file sets
(a whole number of milliseconds, at most 24 hours) applies in either mode. It
also bounds how long a task waits on a `semantic` question before it settles
closed. A
`policy.json` that `melra init` or `melra setup` wrote with an earlier release
pins `"approvalTtlMs": 300000`; delete that key to get the mode's default.
A change to `approvalTtlMs` applies to decisions made after it: one already
made keeps the window it was given, or a shorter new one.

Each decision, receipt and error carries a stable [reason code](REASON_CODES.md)
beside its text: `policyDecision.code`, and `code` in an HTTP error body.

A bare name in `allowedCommands` runs the program `PATH` finds there, looked
up only in `PATH` entries outside the workspace: an entry inside it (a
project's `node_modules/.bin`, a `bin/` directory), or an empty or relative
one, is skipped, and left out of the program's own `PATH` too. A tool
installed only inside the workspace runs through `npx` or `pnpm exec`, or
through a path-qualified entry in `allowedCommands` that names it. If no
entry is left, as with a workspace at the filesystem root, or `PATH` is not
set at all, every command is refused with `terminal_path_empty_after_filter`,
a path-qualified one too, because a program given an empty `PATH`, or none,
may search the working directory; narrow the workspace. With `--unsafe-local`, `PATH` is used as
given.

`allowedCommands` matches on the program's basename, so it cannot tell `npm
test` from `npm install left-pad`. `deniedTraits` is the axis that can. MELRA
classifies what a command *reaches for* and refuses a request carrying a denied
trait before the allowlist is consulted:

| Trait | Meaning | Carried by |
|---|---|---|
| `package-install` | Resolves and installs third-party code — the one terminal action that adds executable content nobody reviewed. | Every call to `npm`, `npx`, `pnpm`, `pnpx`, `yarn`, `corepack`, `pip` with or without a version (`pip3`, `pip3.12`, `pip-3.12`), `pipx`, `uv`, `uvx`, `cargo`, `go` and its golang.org/dl wrappers (`go1.22.0`, `go1.23rc1`, `gotip`), `gem`, `brew`, `apt` or `apt-get`, except an `npm` call that only runs a package script: `npm run`, `npm run-script`, `npm test`, `npm start`, `npm stop` or `npm restart`, as its first argument |
| `network` | Contacts a host outside this machine. | Everything that carries `package-install`; `curl`, `wget`, `wget2`, `ssh`, `slogin`, `dbclient`, `scp`, `sftp`, `rsync`, `rsync-ssl`, `nc`, `ncat`, `netcat`, `nc.openbsd`, `nc.traditional`, `telnet`, `inetutils-telnet`, `telnet-ssl`, `ftp`, `inetutils-ftp`, `tnftp`, `tftp`, `plink`, `pscp` and `psftp`; every `git` call except one whose first argument is a local subcommand (`status`, `log`, `diff`, `add`, `commit`, `checkout`, `switch`, `merge`, `stash`, ...; not `config`, `rebase` or `grep`, each of which can be told to run another program); every command given a Windows network path (`\\host\share`, `//host/share`) as an argument or as an option's value; every browser navigation and HTTP call |

The rule is closed: a call to one of these programs carries the trait unless
it is positively known not to, so an alias, an abbreviation, a different
casing, or an option before the subcommand (`npm --silent run build`,
`git -C sub status`) carries it too. A trait describes what the call itself
asks for: what a package script, a git hook, or the repository's own git
configuration goes on to do is not classified (a partial clone fetches missing
objects when a local subcommand needs them, and a filter such as Git LFS's can
download content on checkout). Nor is a program the table does not name,
such as `socat` or an interpreter like `node`, beyond a network path argument.

```json
{ "deniedTraits": ["package-install"] }
```

That policy keeps `npm` usable for `npm test` and `npm run build` while refusing
`npm install`, with the reason `trait_denied:package-install`. Denying
`"network"` also stops browser navigation, because browsing is a network act.
The traits are reported on every plan, so an approver sees them before
approving, and `melra policy test` prints them for a request without
running it:

```bash
echo '{"goal":"install","operation":{"kind":"terminal","action":"run","command":"npm","args":["install","left-pad"]},"requiredEvidence":[{"type":"exit_code","value":0}]}' \
  | melra policy test
```

### Verify again: step-up and session age

`approvalStepUp` holds back a yes until it was made with a fresh
re-authentication, or while the approving session is young enough. It is off
unless the file sets it. It covers every challenge. It can only keep a
challenge open; it never answers one, and a policy deny is decided before it.

```json
{
  "approvalStepUp": {
    "reauth": true,
    "maxAuthAgeMs": 900000
  }
}
```

| Key | Default | Meaning |
|---|---|---|
| `reauth` | `false` | A yes counts only when made with the console's step-up PIN. Any other yes is dropped with `approval_verify_again`. |
| `maxAuthAgeMs` | none | A yes counts only while its session is at most this old, at the press and again when the task runs. Otherwise `approval_session_stale`. From 1000 to 86400000. |
| `gate` | `"enforce"` | `"shadow"` blocks nothing and records the code it would have given. |
| `shadowUntil` | none | Needed with `"gate": "shadow"`, at most 90 days ahead. Not allowed otherwise. |

Set at least one of `reauth` and `maxAuthAgeMs`. The file is refused otherwise
(`policy_step_up_empty`), and so is a shadow gate with no end
(`policy_step_up_shadow_needs_end`), one more than 90 days ahead
(`policy_step_up_shadow_too_long`), and an end date with no shadow gate
(`policy_step_up_end_without_shadow`). An older MELRA refuses a file with this
key, so it cannot run while ignoring the rule.

A dropped yes leaves the challenge open: an operator answers it again with a
step-up. When the session is too old at the action, the agent's
`melra_execute` is refused with `approval_session_stale` and nothing is
recorded; an operator's new press answers it. The console shows such a task
as approved but held, with Verify and Approve. A new press never lengthens how
long the yes or the challenge lasts. Once the challenge has expired, the answer
is `approval_expired`: plan again.

Only [`melra console`](#approving-in-a-browser) can step up, and only the console
knows a session's age: the time its tab paired. `melra approve` and `melra run`
cannot satisfy either key; a press there fails with the code and says to use the
console. MELRA never learns an OS login time, a password check or a passkey
result. The [threat model](THREAT_MODEL.md#step-up-and-freshness) lists what each
surface proves and what it does not.

**Shadow.** `"gate": "shadow"` lets you see what the rule would refuse before it
does. Each yes runs as it would with no rule. The step-up row, the receipt
(`policyDecision.approval.gate` and `wouldRefuse`) and the certificate
(`stepUp`) record the gate and the code. Past `shadowUntil` the rule enforces
with no edit. Setting `"gate": "enforce"` earlier is an edit, which changes the
policy digest: decisions made in shadow then read as `approval_policy_changed`
and are planned again. Shadow is never a default: an enforced rule becomes a
shadow one only by an edit that also sets an end date. `melra doctor` warns
while the gate is shadow, naming `shadowUntil` and the days left. Every other
check (policy deny, the enforced-mode channel rule, digests) has no shadow
switch.

### Per-command sandbox

Every command the terminal adapter starts can run inside an OS sandbox made
for that one command. It is on in enforced mode, where MELRA refuses to start
without one. In developer mode it is on wherever one works, and MELRA starts
without one where none does, each receipt then saying `"sandbox": "none"`:
there the agent approves its own changes, so the sandbox, not the approval, is
what bounds an approved command. `"sandbox": {"use": "off"}` in the policy file
restores the developer mode of 0.4.0-alpha.1 and earlier, every command with
your rights. Under Seatbelt and bubblewrap, a command in the sandbox:

- writes only in the workspace and the temp folders (`$TMPDIR`, `/tmp` and,
  on macOS, the per-user temp folder `getconf DARWIN_USER_TEMP_DIR` names).
  The temp folders are shared with your other processes, so a command can
  still leave a file in `/tmp` or change one left there. MELRA does not give
  each command a temp folder of its own: inside a sandbox the Command Line
  Tools shims (`/usr/bin/git`, `/usr/bin/python3`, `/usr/bin/make`) point
  `TMPDIR` at the per-user folder whatever it was, so on macOS that one would
  stay writable anyway;
- reads everything else except MELRA's own files (`MELRA_HOME`, the policy
  file, every credential's `source.file`, the browser profile and HTTP
  archives) and the logins tools keep under home: `~/.ssh`, `~/.aws`,
  `~/.azure`, `~/.config/gcloud`, `~/.config/gh`, `~/.config/git/credentials`,
  `~/.git-credentials`, `~/.docker/config.json`, `~/.kube`, `~/.gnupg`,
  `~/.netrc`, `~/.npmrc`, `~/.yarnrc.yml`, `~/.pypirc`, `~/.gem/credentials`,
  `~/.cargo/credentials`, `~/.cargo/credentials.toml`,
  `~/.terraform.d/credentials.tfrc.json`, `~/.vault-token`,
  `~/.password-store` and `~/Library/Keychains`;
- reaches no network unless policy gives the command the `network`
  [trait](#local-configuration) (`git fetch`, `curl`, an install). Under
  Seatbelt it opens no socket at all without it, a listening one or one to
  loopback included (unless the program is named in `sandbox.listen`, which
  permits listening on every address of the Mac), and with it only IP sockets and
  DNS, never a Unix socket such as an SSH agent's or Docker's. (Seatbelt cannot
  open the loopback alone: its `localhost` filter matches every address of the
  Mac, so a listener it allowed would be reachable from the network.) Under
  bubblewrap it gets an empty network namespace with a loopback of its own, so
  neither the host's network nor the host's loopback; Unix sockets on the
  filesystem stay reachable, with the trait or without;
- makes no symbolic link unless the command carries the `package-install`
  trait, the policy file names it in `sandbox.symlinks`, or, in developer
  mode, it is `git`. Refused links do not make git fail: a `git clone` or
  `git init` exits 0 having written `core.symlinks=false` into the
  repository, a clone checking each link out as a plain file holding its
  target, and a `git checkout` in a repository made outside MELRA prints
  `unable to create symlink`, exits 0 and leaves the link missing. In
  enforced mode, name git in
  `sandbox.symlinks` where a repository holds links; to repair one checked
  out without them, run `git config --unset core.symlinks` and then `git
  checkout -- .` where git may make links. Seatbelt also refuses renaming a
  link; on Linux only creating one is refused, since the filter cannot tell a
  link from another file, so a command can still rename or hard-link a link
  already there.

Under `uid` a command only runs as an account that, as MELRA checks at
startup, cannot read or enter `MELRA_HOME` and cannot read the policy file,
the secret files or the logins under home; where it writes, what it connects
to and whether it makes links are the host's to decide for that account.

The policy file sets it under `sandbox`:

```json
{
  "sandbox": {
    "use": "on",
    "symlinks": ["git"],
    "readable": ["~/.npmrc"]
  }
}
```

| Key | Meaning |
|---|---|
| `use` | `on`: every command runs sandboxed, and MELRA refuses to start (`sandbox_unavailable`) where none works. `off`: none, which enforced mode refuses (`enforced_mode_refuses_sandbox_off`). `if-available`: sandboxed where one works, and started without one where none does; in enforced mode this is the operator's recorded opt-out, and every receipt then says `"sandbox": "none"`. Left out, `on` in enforced mode and `if-available` in developer mode. Unsafe-local turns it off |
| `symlinks` | Commands, by name as in `allowedCommands`, that may make symbolic links; in developer mode `git` may without being named |
| `listen` | Commands, by name as in `allowedCommands` (the program MELRA runs, so `npm` for `npm test`, not `vitest`), that may listen under Seatbelt. The allowance covers everything that program starts. Seatbelt cannot limit this to loopback: the listener is reachable on every address of the Mac (LAN, VPN). Bubblewrap ignores it |
| `readable` | Entries of the list above to let commands read again, written exactly as listed |
| `user` | `{ "uid": ..., "gid": ... }`, the account the `uid` sandbox runs commands as; never 0 |

MELRA tries one sandbox per platform at startup, with a harmless command, and
takes the first that works:

| Sandbox | Where | How |
|---|---|---|
| `seatbelt` | macOS | `/usr/bin/sandbox-exec -p` with a deny-default profile written for each command. macOS applies no profile inside another, so not under [`melra.sb`](../examples/deploy/macos/melra.sb) |
| `bubblewrap` | Linux with `bwrap` installed and unprivileged user namespaces allowed | the root read-only, the workspace and temp writable, MELRA's files hidden, a PID namespace (what a command leaves running, a background job's included, ends with it, and nothing outlives MELRA), an empty network namespace without the `network` trait, and a seccomp filter that fails `symlink`, `symlinkat` and `io_uring_setup` with `EPERM` (x86_64 and aarch64) |
| `uid` | Linux, MELRA running as root with `CAP_SETUID` and `CAP_SETGID`, and `sandbox.user` set | each command runs as that account. At startup MELRA has it try every path above, and refuses to start (`uid: 1000 can read ...`) if it can read one, or enter `MELRA_HOME`. It is no wrapper: a command so run writes, reaches the network and makes links as the host lets that account. MELRA then creates files group-writable (umask `002`), and so do its commands, so where MELRA shares the account's group each may change what the other makes. For a container, as the [container pair](#melra-and-the-agent-in-two-containers) does |

There is none on Windows: run MELRA under WSL2 with bubblewrap, or in the
[container pair](#melra-and-the-agent-in-two-containers), or record the
opt-out. Each receipt names the sandbox its kernel ran commands in
(`"sandbox": "seatbelt"`, `"bubblewrap"`, `"uid"`, or `"none"` where
`if-available` started without one) beside its `mode`; a receipt with no
`sandbox` came from a kernel that had it off, or from one older than the
sandbox. `melra_capabilities` says the same in `policy.sandbox` (`"off"` when
it is off), beside `policy.approvals`: `in_band` in developer mode, where the
caller can approve its own changes, `out_of_band` in enforced mode.

`melra doctor` reports it on its `sandbox` line: which sandbox works here, or
why none does and how to fix it. It fails where the server would refuse to
start, and warns where enforced mode starts on the opt-out. Its `protection`
line, last, says what guards an effect here: who approves a change (in
developer mode the agent, from its plan response, so an approval is a record,
not a boundary; in enforced mode only an operator), what a command runs in, or
that it has MELRA's own rights, and, where doctor can read Claude Code's
settings, which of Claude Code's own shell, file and web tools they leave it,
and which OpenClaw or Hermes configs leave theirs; for any other harness it
says it did not look. It warns under unsafe-local, and in enforced mode where
commands run without a sandbox or Claude Code, OpenClaw or Hermes keeps tools
of its own. On Ubuntu 24.04,
bubblewrap needs `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`
or an AppArmor profile that lets `/usr/bin/bwrap` make user namespaces; the
[systemd unit](../examples/deploy/systemd/melra.service) allows the
namespaces, mount calls and netlink sockets bubblewrap needs.

npm and pnpm keep their caches under home, where no command may write. Under
Seatbelt and bubblewrap every command's environment therefore sets
`npm_config_cache` and `PNPM_HOME` to a private folder MELRA makes in temp at
its first command and removes when its process exits (not after a
`SIGKILL`), so each server process starts with empty caches. The ones under
home stay out of reach on purpose: installs outside the sandbox trust them
(npx runs packages from npm's cache, pnpm links projects to files in its
store), so a command that could write there could change what runs outside
it. As a variable, MELRA's `npm_config_cache` outranks a project `.npmrc`
setting `cache`, so npm does not use a cache named there, for an offline
install either; `--cache <dir>` on the command line still wins. Other tools
that keep a cache or a login under home cannot write it from inside: point
the tool's own setting at the workspace or temp, or, in developer mode, set
`"sandbox": {"use": "off"}`. `readable` lets a command read one of the logins
listed above, never write it. Each command takes a few milliseconds more to
start.

Checked on macOS under Seatbelt through MELRA's own terminal adapter, with no
`sandbox` in the policy file: `git init`, `status`, `add`, `commit` and `log`
in a repository inside the workspace, and a `git clone` that keeps a
repository's links; `node` scripts; `npm run`; `npm install` and `pnpm
install` of a `file:` directory or tarball dependency and from a registry on
loopback; `npm pack`; Python's `tempfile`; and the Command
Line Tools shims. What fails in the sandbox, and needs `"use": "off"` where a
project depends on it:

- listening or connecting without the `network` trait. `npm test` and `npm
  run` carry none, so under Seatbelt a test suite or dev server that opens a
  loopback port fails with `EPERM` unless the command is named in `sandbox.listen`
  (reachable on every address of the Mac) or the sandbox is off; under bubblewrap
  it gets a loopback of its own, which nothing outside the command reaches;
- a checkout whose `.git` names a git directory outside the workspace, as a
  git worktree's does: `git status` reads it, but `git add` and `git commit`
  write there and fail;
- writing anywhere else under home, a global install (`npm install -g`)
  included, and, under Seatbelt, a program that needs a macOS service other
  than the temp folder and user and group lookup, such as the keychain's
  `security`.

### Capability grants

`deniedTraits` and the allowlists describe what a caller may do. `capabilities`
describes whether it holds any authority at all, and is checked first. It is
empty by default, which means no narrowing — policy behaves exactly as above. A
non-empty list is a closed world: any effect with no matching grant is denied
with `capability_not_granted`, before any allowlist is consulted.

```json
{
  "capabilities": [
    {
      "id": "build-writes",
      "capability": "file.*",
      "effects": ["read", "mutate"],
      "target": "*/build/*",
      "principal": "agent:ci-runner",
      "validUntil": "2026-12-31T00:00:00.000Z"
    }
  ]
}
```

`capability` and `target` are matched against what MELRA classified the
operation as — `file.write`, `terminal.run`, `browser.click` — with `*` standing
for any run of characters on one line (a pattern that is just `*` matches every
value), matched in time linear in the target. `principal` is matched against
the immediate caller in the request's `identity`, written `kind:id`; a request
that declares no identity is the local principal, `agent:local`. Add
`policyVersion` to a grant to have it refused once the file's `version` no
longer matches it. The pin follows the label, not the content: an edit that
leaves `version` as it was leaves the grant in force, so bump `version` with
any change the grant should not survive.
A memory target is `<scope>:<action>:<id or key>`, except that `list`,
`search` and `clear`, which act on the whole scope, are `<scope>:<action>:*`
whatever key or id they name, so a grant scoped to keys does not cover them (see
[CAPABILITIES.md](CAPABILITIES.md#identity-and-capability-grants)).

A grant may also carry a size. `validUntil` bounds a window; `maxOperations`
bounds how many times the grant may ever be spent inside it, and a `provider`
block bounds money:

```json
{
  "capabilities": [
    {
      "id": "refunds",
      "capability": "http.post",
      "effects": ["mutate"],
      "target": "https://api.acme-pay.com/*",
      "principal": "agent:support",
      "maxOperations": 20,
      "provider": { "name": "acme-pay", "amountMax": 5000, "dailyMax": 25000 }
    }
  ]
}
```

Amounts are minor units — `5000` is $50.00. `amountMax` caps a single call and
`dailyMax` the declared amounts committed in the last 24 hours. The counts are
durable and are drawn down once per task whenever the adapter may have done the
work, whatever the evidence then says: a `partial` task or a change left
`recovery_required` pays as a verified one does. An operation refused by
policy, cancelled before the adapter ran, stopped by an adapter error saying
nothing went out, or stopped as a duplicate before it ran costs nothing, and a
restart does not refill the budget. A workflow's compensations draw on the same
grants, so size one for every forward step that may run plus the compensations
that would undo them. See
[CAPABILITIES.md](CAPABILITIES.md#identity-and-capability-grants) for the exact rule.

A `provider` block makes the grant cover *only* operations that declare a
matching `spend` (see [CAPABILITIES.md](CAPABILITIES.md#http)):

```json
{ "kind": "http", "action": "request", "method": "POST",
  "url": "https://api.acme-pay.com/v1/refunds",
  "spend": { "provider": "acme-pay", "amount": 2500, "currency": "USD" } }
```

MELRA cannot read an amount out of an arbitrary provider's payload, so a money
bound needs the caller to state one — and that direction is what makes taking
its word safe. Understating is a lie the grant does not cover, and declaring
nothing means no grant matches at all (`capability_spend_not_declared`).
`name` and `account` compare exactly: `stripe` and `stripe-test` are different
providers. Several grants are several authorities, so one that is spent out does
not refuse work another still covers.

Identity is a claim the layer above makes, not something MELRA authenticates.
Grants are worth what the boundary around your harness is worth, which is why
[the threat model](THREAT_MODEL.md) treats developer mode as convenience rather
than containment. What they buy today is that a receipt records who asked and on
whose behalf, and that one agent's authority can be narrower than the policy
as a whole.

### Credentials

`capabilities` narrow what a caller may do with its own hands. `credentials`
give the kernel a hand the caller does not have: the secret lives here, the
agent never receives it, and the effect still goes out.

```json
{
  "credentials": {
    "billing": {
      "source": { "env": "STRIPE_API_KEY" },
      "inject": { "header": "Authorization", "scheme": "Bearer" },
      "hosts": ["api.stripe.com"],
      "capability": "http.post:https://api.stripe.com/v1/refunds*"
    }
  }
}
```

`source` is either `{ "env": "NAME" }` or `{ "file": "/path" }`. A file must be
a regular file, not a symlink, and mode `0600` or tighter — a secret any other
user can read is one the agent could have read for itself. Wherever it lies,
the file is reserved like `MELRA_POLICY`: no file effect, verification or
browser upload may name it, nor a terminal argument as a path or a plain
`@`/`<` reference, and enforced mode refuses to start in a workspace that
holds it (`enforced_mode_refuses_secret_inside_workspace`). A program that
reads files by means of its own is not covered, which is what approving that
program accepts. Keep it outside the workspace. The value (a file's with
surrounding whitespace trimmed) must be printable ASCII; one holding any other
character is refused with `credential_source_invalid:<name>`, so a copy echoed
back is matched byte for byte. A variable that is unset or empty is refused
with `credential_source_missing:<name>`; a file that is empty or holds only
whitespace with `credential_file_empty`, and one that is missing or unreadable
with its own error. Either way every call to a host in `hosts` fails before
anything is sent: a credential whose source is missing never falls back to an
unauthenticated call.

The two lists are scoped differently on purpose, and the difference is the
whole feature:

- **`hosts`** — where the secret may travel. A request to a host outside the
  list is sent **unauthenticated**, not refused. A credential that follows
  whatever URL the caller chose is scoped to nothing.
- **`capability`** — what may be done while holding it, matched against
  `<capability>:<target>` as MELRA classified the operation
  (`http.post:https://api.stripe.com/v1/refunds/re_1`). An operation inside
  `hosts` that the capability does not cover is **refused before the secret is
  read**, so a rejected call never brings plaintext into the process.

Nothing else changes: the call is still classified, still policy-checked, still
approval-gated, still verified. The caller's receipt records which credential
authorised the effect by name; the value reaches the socket and nowhere else —
not the plan, not the result, not the receipt, not the database. A provider that
echoes the value back, in its reason phrase, a header or the body, has it
replaced with `[REDACTED_CREDENTIAL]` before the result reaches anyone. A copy
as sent is recognised. So, for a value of 8 characters or more, are its base64,
base64url, hex and percent-encoded forms (the way `encodeURIComponent`, RFC 3986
(Go, PHP) or Python's `quote` spell it, with upper- or lower-case escapes), and
the value inside a longer base64 string, such as an encoded header or HTTP Basic
pair, all but the character at either edge it shares with its neighbours. For a
credential sent under the `Basic` scheme, the `user:password` it encodes, its
password and its user name are recognised too, each from 8 characters up. One
the provider altered or encoded some other way is not. A variable named in
`source.env` is also kept from the programs computer actions start.
`melra_capabilities` publishes the names so a caller knows not to go looking for
a key it will never be given.

Host and capability scoping stay on in `--unsafe-local` mode. That flag lifts the
guardrails MELRA imposes on the caller; a credential's scope is the operator
bounding their own secret, which is a different thing.

Memories are reclaimed on the next `melra_execute` that writes to the same
scope. `memoryRetention.maxAgeDays` (default `30`) is how long an expired or
superseded record is kept after it stops being readable — no search or list can
return one, and removing it stops the database growing forever. A superseded
record survives while a live record still supersedes it. Deleting the record
that superseded another, or editing it to supersede something else or nothing,
makes the one it replaced live again; deleting one in the middle of a chain
links the records on either side, so the latest stays the only live one. So
undoing the latest correction always brings back the one before it, but going
back further, deleting a second correction too, finds an older record only
within `maxAgeDays` of its replacement: after that compaction may have reclaimed
it, and deleting both corrections leaves nothing for that key. A correction that expires, or that
`maxPerScope` evicts, does not revive anything: its removal says the correction
has lapsed or made room, not that the fact it replaced is true again, so that
fact stays unreadable and compaction later reclaims it.

`memoryRetention.maxPerScope` is a hard ceiling on *live* memories per scope and
defaults to `0`, meaning none. It is different in kind: it deletes records you
stored and can still read, oldest first, so it is opt-in.

```json
{ "memoryRetention": { "maxAgeDays": 30, "maxPerScope": 5000 } }
```

`budget.maxRetries` covers a blip inside one task and stops there, so a workflow
whose node keeps failing against the same host would spend every step
rediscovering that. After `circuitBreaker.threshold` consecutive failures
against one target — a path, a host, a command — the next task touching it fails
immediately with `circuit_open:<target>` instead of running, until
`circuitBreaker.cooldownMs` has passed. The first task after the cooldown is the
trial: one success clears the count, another failure re-opens at once. Other
targets are unaffected, a `partial` counts as reaching the target, and a
cancellation counts neither way. `threshold: 0` switches it off, which is also
what unsafe-local mode does.

```json
{ "circuitBreaker": { "threshold": 3, "cooldownMs": 60000 } }
```

The state is per process, so restarting the server starts every target closed.

### Flood limits

Two keys stop one caller from leaning on the kernel, or on you, harder than
any ordinary session does. Their defaults are far above what one hits.

`maxPendingApprovals` (default `64`, from `1` to `10000`) is how many approval
challenges one caller may have open at once. A challenge is open while it
awaits a decision and has not expired; one approved and not yet run, and one
denied, cancelled or settled, is not counted. The caller is whom the transport
names: each authenticated HTTP client on its own, and everything holding the
operator's key (the HTTP token, stdio, `melra run`) as one. A request needing
approval past the cap is refused before any task is written:

```text
too_many_pending_approvals: 64 tasks this caller planned already await approval (maxPendingApprovals 64); plan more once some are approved, denied or cancelled, or their challenges expire
```

Approve or deny some (`melra approve`, `melra console`), have the agent cancel
some (`melra_task_cancel`), or wait for them to expire. A request that needs
no approval, such as a read inside the workspace, is never refused; in enforced
mode a read that leaves the workspace or goes to a host only `*` admits needs
approval and counts. A workflow advance refused this way leaves its step as it
was, and a later advance plans it once there is room. So it is for a
compensation, so an unwind waits for room too, and for a step whose challenge
expired, which is left uncancelled until then. The count is taken in one
process, so two servers sharing a data directory can each go one over at the
same moment.

`maxCallsPerMinute` (default `1200`, from `1` to `1000000`) bounds MCP tool
calls: a token bucket per caller in each server process that holds this many
and refills at this rate, shared by every session the caller opens there, so a
new session is no fresh allowance. Every call counts, the harness tools
included, and so does one naming an unknown tool or failing its input schema;
one too malformed to name a tool at all is refused by the MCP SDK before the
limit, and costs nothing. A call past it fails without running:

```text
rate_limited: more than 1200 tool calls in a minute from this client (maxCallsPerMinute 1200); retry in 50 ms
```

It applies over stdio, loopback HTTP and the Unix socket, and in every mode,
unsafe-local included, since it protects the host rather than judging an
effect. The operator's own commands (`melra approve`, `melra console`, `melra
judge`, `melra tasks`) read and write the store directly and are never
counted.

```json
{ "maxPendingApprovals": 64, "maxCallsPerMinute": 1200 }
```

`melra_capabilities` publishes both under `policy`, with `pendingApprovals`,
how many challenges the calling client has open now. `/api/capabilities` has
the two limits but no count, since the operator calls it.

## Commands that ask a question

A command that stops to prompt would otherwise sit there until its timeout, with
no way to answer. Start it with `interactive: true` so its stdin stays open, read
the prompt back with `output`, then answer it with `send`:

```json
{ "kind": "terminal", "action": "start", "command": "npm", "args": ["init"], "interactive": true }
{ "kind": "terminal", "action": "output", "jobId": "<from start>" }
{ "kind": "terminal", "action": "send", "jobId": "<from start>", "input": "y" }
```

`send` appends a newline unless you pass `appendNewline: false`. It carries no
command of its own, so policy authorises it on the job id it targets — the
allowlist was already checked when that job started, and a `send` with no job id
is refused. Sending to a job that was not started interactively is refused as
`terminal_job_not_interactive` rather than breaking later as a dead pipe.

Stdin is piped, not a terminal. A program that checks whether it owns a TTY and
refuses otherwise — `sudo`'s password prompt, a full-screen TUI — will not work
this way, and `sudo` is denied by policy regardless.

## HTTP server and console

`melra serve` speaks stdio, which is what MCP clients spawn. `melra serve --http`
opens the same runtime — same policy, same database, same receipts — on
`127.0.0.1:7457` instead, for clients that speak Streamable HTTP and for the
browser console:

```bash
melra serve --http            # or --http --port 8080, or MELRA_HTTP_PORT=8080
melra serve --http --open     # and open the console once it is listening
```

Startup prints, to stderr, the console URL with the token already in it, the MCP
endpoint, and the token on its own line:

```
MELRA HTTP server listening on http://127.0.0.1:7457
  Console:  http://127.0.0.1:7457/?token=<token>
  MCP:      http://127.0.0.1:7457/mcp
  Token:    <token>
A client that cannot be given the token can register itself and ask
you to approve it in a browser, with the token above; approved clients
are named on every receipt. Set MELRA_HTTP_OAUTH=0 to allow only the token.
Loopback only. Anyone who can read this token can drive this machine.
```

`--open` does not hand the browser that URL. A program's command line can be
read by other users of the machine (`ps`), and the token is good for as long as
the server runs, so the opener gets `http://127.0.0.1:7457/open?code=<code>`
instead: a link that sends the browser on to the console URL once, and is
refused after that (`403 open_code_used`) or once a minute has passed since
startup (`403 open_code_invalid`). If the browser was slower than that, open
the printed Console URL yourself. If it says the link was already used and you
did not use it, someone else has the token: restart the server so the token
changes (set a new `MELRA_HTTP_TOKEN` if you fixed one), and revoke any client
in `melra clients` you did not approve (`melra clients --revoke <id>`, or
`all`), since an approved client keeps its access across restarts.

Every other route needs that token, as `Authorization: Bearer <token>` or
`?token=` (the query form exists because `EventSource` cannot set headers). Set
`MELRA_HTTP_TOKEN` to keep it stable across restarts; otherwise a fresh one is
generated each start. **Anyone who can read the token can drive this machine** —
the server binds loopback only, and putting it behind a proxy on a reachable
interface hands out that reach.

Each MCP client gets its own session, which lasts until the client ends it
(both SDKs do, on close) or the server stops. Past 256 sessions, a new one ends
the least recently used session with no request in flight and no event stream
open: a client that vanished without ending its own, or one that only posts and
has been quiet longest. A client that keeps the MCP event stream open, as both
SDKs do, is never ended while connected. A request
naming a session the server no longer has, such as one from before a restart,
gets 404, which tells an MCP client to start a new session.

The console this server serves is read-only, and the server has no approval
route. To approve in a browser, run [`melra console`](#approving-in-a-browser),
a separate process.

### Over a Unix socket

A loopback port is reachable by every process on the machine; the token is all
that stands between them and the kernel. A Unix-domain socket can be narrower
than that, and the operating system enforces it:

```bash
melra serve --socket "$XDG_RUNTIME_DIR/melra.sock"
curl --unix-socket "$XDG_RUNTIME_DIR/melra.sock" \
  -H "Authorization: Bearer $MELRA_HTTP_TOKEN" http://localhost/api/capabilities
```

It serves exactly what `--http` serves — Streamable HTTP MCP at `/mcp`, the
read-only JSON API, the event stream, and the console — through the same
request handler, so nothing reached over the socket skips a pipeline stage. A
client names `http://localhost` in its URLs and connects to the socket path.
Both SDKs do both for you —
`MelraClient.connect({ socketPath, token })`, or `{ url, token }` for
`--http`, in TypeScript, and `MelraClient.connect_socket(path, token=...)` or
`connect_http(url, token=...)` in Python — and refuse to send the token over
plain `http:` to anything but loopback; see [Connecting to a running server](../packages/sdk-ts/README.md#connecting-to-a-running-server)
and [sdk-py/README.md](../sdk-py/README.md).

- **The socket is created mode `0600`, and the kernel refuses `connect` from
  any other OS user.** The umask is narrowed around the bind, so the socket never
  exists with a wider mode, and the mode is read back afterwards; a socket that
  came out wider is closed and the server refuses to start.
- **The token is still required on every request.** The file mode is the
  primary boundary and the token is the second one — defence in depth, and the
  same thing every other route already asks for. Set `MELRA_HTTP_TOKEN` to know
  it in advance; otherwise a fresh one is printed at startup.
- **No client registers itself over OAuth.** No browser can reach a socket to
  show a consent page, so the registration endpoints are not served.
- **A leftover socket is replaced, nothing else is.** A socket this user owns
  that nobody answers on — what a crashed run leaves — is removed and recreated.
  A live server's socket fails with `socket_in_use`; a regular file, directory,
  symlink, or another user's socket at the path fails with `socket_path_exists`
  and is left alone. A clean shutdown removes the socket.
- **One transport per process.** `--socket` together with `--http`, `--port`,
  or `--open` is an error rather than a guess. Only the flag moves `melra
  serve` off stdio: an exported `MELRA_SOCKET` names the socket for `melra
  doctor` and `melra status`, and a stdio MCP client launched from the same
  shell still gets stdio.

Put the socket in a directory only you can write — `$XDG_RUNTIME_DIR` on Linux
is `0700` for exactly this. The socket's own mode keeps other users from
connecting; the directory's mode keeps them from replacing the socket with one
of their own before a client connects. Set `MELRA_SOCKET` to the same path and
`melra doctor` reports whether its parent directory exists and whether a socket
already there is owner-only.

**Not on Windows.** Node can listen on a named pipe (`\\.\pipe\name`) through
the same call, but a pipe has an ACL rather than a mode, Node can neither set
nor read it back, and the default ACL is not "this user only". A transport whose
whole claim is "only you can connect" that cannot check that claim would be
worse than none, so `--socket` fails with
`socket_transport_unsupported_on_windows`. Use stdio, or loopback HTTP.

### Clients that let themselves in

Pasting a token into a client's configuration is fine for one client you
installed yourself. It stops being fine when several want in, because they all
end up holding the operator's key and every effect any of them dispatches is
recorded under the same anonymous `agent:local`.

So the HTTP server also speaks OAuth 2.1, and what a client gets out of it is a
name. It discovers the flow from the `WWW-Authenticate` header on a `401`,
registers itself (RFC 7591), sends you to a consent page in your browser, and —
once you approve — exchanges an authorization code for a bearer token of its
own, under PKCE S256. Nothing about registration grants anything; approval is
the whole gate, and it takes the operator's token. The consent page asks for
the token `melra serve --http` printed (or your `MELRA_HTTP_TOKEN`), checks it
on the server, and never passes it to the client. Any process that can reach
the port can submit the form, so the token is what makes the approval yours.
The sign-in routes (`/.well-known/*` and `/oauth/*`) also answer only when
`Host` is a loopback name (`127.0.0.1`, `localhost`, `[::1]`, or the address
the server is bound to), on any port, so an SSH tunnel still works but a web
page that re-resolves its own name to `127.0.0.1` cannot drive the flow from
your browser. Registration also refuses a request that carries an `Origin`
header (`403 origin_not_allowed`), which a browser puts on every POST a page
makes and an MCP client registering from its own process does not, and a
`Content-Type` other than `application/json` (`415 json_required`), so no web
page you have open can register clients either. `/open` (what `--open` opens) likewise
answers only to loopback names and needs no token. On a loopback listener,
every route answers only to loopback names (any port); foreign `Host` headers
are refused with `421 Misdirected Request` before routing, and `/mcp` and
`/api/*` refuse an `Origin` header that does not match the server's own `Host`
(`403 origin_not_allowed`). Requests over the Unix domain socket and clients
that send no `Origin` are unaffected. Every other route needs the token.

After that the client is a principal. It becomes `harness:<name>#<id prefix>` —
the name it registered under, plus part of the id MELRA minted, so two clients
calling themselves the same thing stay apart — and that principal is prepended
to the delegation chain of every task it dispatches, ahead of anything the
client declares about itself. A receipt then reads:

```
harness:Claude Code#a91f4c02/subagent:reader
```

rather than `agent:local`. That is the reason to bother: an effect history that
says which client asked.

```bash
melra clients                     # who has registered, and who you approved
melra clients --revoke <id>       # drop that client's tokens
melra clients --revoke all        # drop every issued token
```

Revoking drops tokens, not the registration, so the same client can ask again
and you get to decide again.

The flow is only offered on loopback — approving something in a browser is a
boundary on the machine the browser is on, and a server bound to a wider
interface would otherwise be offering the network a registration endpoint. Set
`MELRA_HTTP_OAUTH=0` to turn it off entirely and keep the operator's token as
the only door.

Details worth knowing if you are reviewing this: issued tokens are stored as
sha256 hashes in a mode-`0600` `oauth.json` under `MELRA_HOME`, an authorization
code is single-use and stays spent even after a failed redemption, redirect URIs
must be loopback or a private scheme so a code cannot be delivered off the
machine, and an MCP session id is bound to the caller that opened it so a leaked
one cannot be used to act under another client's name.

Task and workflow run ids are bound the same way. Each task and run records the
caller that planned it, and a run's steps record the run's, so a client can
execute, cancel, judge, advance, halt, resume or read (status and receipts)
only its own. Another client's id is refused with
`task_belongs_to_another_client` or `workflow_belongs_to_another_client`,
before anything is read, run or written. The operator's token, stdio and the
CLI are the operator, which every client's tasks and runs answer to. The
`/api/*` routes and the console page answer the operator's token only (`403
operator_token_required` for an OAuth token), since they list every caller's
ids. A task or run planned before callers were recorded names no one, nor do
the steps such a run plans later, and each stays open to any caller holding its
id, as before.

| Route | Method | What it returns |
|---|---|---|
| `/` | `GET` | The console |
| `/open?code=<code>` | `GET` | What `--open` opens: a redirect to the console, once, within a minute of startup; unauthenticated, loopback names only |
| `/mcp` | `POST`/`GET`/`DELETE` | MCP over Streamable HTTP — all twelve tools (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/.well-known/oauth-protected-resource` | `GET` | RFC 9728 metadata, unauthenticated |
| `/.well-known/oauth-authorization-server` | `GET` | RFC 8414 metadata, unauthenticated |
| `/oauth/register` | `POST` | RFC 7591 registration, JSON only and never with an `Origin` header; grants nothing on its own |
| `/oauth/authorize` | `GET`/`POST` | The consent page, and your decision |
| `/oauth/token` | `POST` | Authorization code exchange, PKCE S256 |
| `/api/capabilities` | `GET` | The same payload `melra_capabilities` returns, less the caller's `pendingApprovals` (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/tasks?limit=<n>` | `GET` | Recent tasks, newest first; `approvalPendingIds`, those of them awaiting approval with no usable decision; `approvalGroups`, the ids of every such task whose challenge has not expired asking for the same operation as another, in groups, newest first; `attentionCount`, every task needing attention (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/tasks/:id` | `GET` | One task's status (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/tasks/:id/approval-state` | `GET` | A pending task's usable decision, if any, whether its challenge is spent, and whether it is a workflow step, with its run, whether that run names this task, and whether it names it from a compensation (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/tasks/:id/receipts` | `GET` | That task's receipts (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/workflows` | `GET` | Every workflow run (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/workflows/:id` | `GET` | One run's projection, node by node (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/workflows/:id/events?after=<sequence>` | `GET` | Append-only events after a cursor (on loopback, refuses foreign Origin: 403 origin_not_allowed) |
| `/api/workflows/:id/stream?after=<sequence>` | `GET` | The same events as SSE, replayed from the cursor and then followed live (on loopback, refuses foreign Origin: 403 origin_not_allowed) |

The JSON API is read-only, answers `405` to anything but `GET`, answers only
the operator's token, and on a loopback listener refuses foreign Origin headers
(`403 origin_not_allowed`). Planning and advancing stay on the MCP and CLI paths, so
nothing reachable from a browser tab can start work policy has not seen. Each
SSE frame carries the event's `sequence`, so a client that reconnects with
`after=<last sequence>` resumes without gaps.

The console is one self-contained page with no build step and no external
requests, in three views:

- **Overview**: counts of tasks recorded, verified, needing attention, and
  blocked; the posture you are running under (mode, guardrails, allowed
  commands and domains, credentials, grants), with a red banner in unsafe-local
  mode; the effect adapters on offer; and recent activity.
- **Tasks**: every task, filterable by outcome and searchable by id, operation,
  target, or policy reason. A task opens to its policy decision, each evidence
  item with how it is known, the checks MELRA made itself apart from those,
  its receipts, and the redacted stored record.
- **Workflows**: every run, each node's status with links to its tasks, the
  command that advances it, and a live event tail.

Views have their own URLs (`#/tasks/<id>`), so a task can be linked. The
console only reads: it never renders an approval phrase even though, in
developer mode, the task API carries one, because approvals belong to the
governed path. It is served
with a Content-Security-Policy that admits only its own script and style by
hash and only this server as a fetch target, and it refuses to be framed.

## See what MELRA is doing

Three commands read the local database directly, so they work with or without a
server running:

```bash
melra tasks                         # recent tasks, most recently active first
melra tasks --status awaiting_approval --limit 50
melra watch                         # a line per new task or status change; Ctrl-C stops
melra watch --format otel           # the same changes as OpenTelemetry log records
melra status                        # version, mode, paths, counts, server reachability
```

In a terminal `melra tasks` prints a table:

```
ID        STATUS             OPERATION     TARGET             EFFECT           UPDATED
64199678  awaiting_approval  file.write    melra-example.txt  mutate/medium    2m ago
ca4aec7a  policy_blocked     terminal.run  command:bash       mutate/critical  3m ago
a1285e0f  verified_success   system.info   local-system       read/low         3m ago

1 waiting for approval — approve with `melra approve <task-id>`
```

Pending approvals that ask for the same operation, as their stored copies say
it, are grouped under the count, every one named, so a run of one request reads
as one thing to decide:

```
3 waiting for approval — approve with `melra approve <task-id>`
  2 ask for the same file.write melra-example.txt: 64199678 9b21c0d4
```

The console's task list puts such tasks together in the same way and says on
each how many ask for it. Neither hides one, and each is approved on its own
screen. Two requests that differ only in a value redaction masked group
together.

Piped, or with `--json`, `tasks` and `status` print JSON (the task records are
the ones `/api/tasks` returns) and `watch` prints one JSON event per line.
Colour follows [`NO_COLOR`](https://no-color.org).

`watch` reports every status a task or workflow run enters, however fast they
follow each other. The exception is a data directory that no MELRA with this
feature has opened for writing yet: there it sees only the latest status at each
one-second look.

### Send activity to a SIEM or log collector

`melra watch --format otel` prints each change as one JSON object per line, using
the field names of the
[OpenTelemetry logs data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/):

```json
{"Timestamp":"1792828800000000000","SeverityText":"WARN","SeverityNumber":13,"EventName":"melra.task.status","Body":"task policy_blocked","Resource":{"service.name":"melra","service.version":"0.4.0-alpha.3"},"Attributes":{"melra.task.id":"ca4aec7a-0000-4000-8000-000000000000","melra.task.status":"policy_blocked","melra.operation":"terminal.run","melra.target":"bash -c ls","melra.effect":"mutate","melra.risk":"critical","melra.decision.outcome":"deny","melra.decision.code":"command_not_allowlisted","melra.policy.digest":"default:0.4.0-alpha.3"}}
```

- `EventName` is `melra.task.status`, `melra.workflow.status` or `melra.refusal`.
- `Timestamp` is nanoseconds since the Unix epoch, as a string.
- `SeverityText` is `ERROR` for `failed`, `budget_exhausted` and
  `recovery_required`, `WARN` for `policy_blocked`, `partial`,
  `partially_complete` and refusals, and `INFO` otherwise.
- `melra.approval.channel` appears once an approval or denial has decided the
  task, `melra.denial.reason` on a denial, `melra.mode` once the task has run and
  on refusals, and `melra.refusal.code` on refusals. An attribute with no value
  is left out.

MELRA sends nothing itself: redirect the output to a file or pipe it to your
collector's log input. This is the data model as plain JSON, not the OTLP wire
format, so have the collector read it as JSON lines and map the fields (the
OpenTelemetry Collector's `filelog` receiver does), not through its OTLP
endpoint. `watch` reports what happens while it runs, so changes made while it
is stopped are not replayed.

They also show the answers MELRA refused: an approval or verdict sent from the
agent's side where only an operator gives one (`approval_in_band_refused`,
`judgement_in_band_refused`, `workflow_input_in_band_refused`), and one that did
not match what it answers (`approval_action_digest_mismatch`,
`approval_render_mismatch`, `approval_phrase_mismatch`, `approval_id_mismatch`).
Each is recorded once per task or run and code, with the mode, who sent it and
when, and nothing it carried. An approval you send with `melra workflow advance
--approval` or a verdict you send with `melra judge`, such as `melra judge`
without `--mode enforced` on a task that ran enforced, is not recorded; a
decision `melra approve` or the console records that does not match is, under
your approver name. `tasks` and `status` print how many there are and the latest
five (`refusals` in their JSON; `tasks --json` has it only when there are any),
`tasks` marks with `!` a task whose agent sent an approval or verdict only an
operator gives (a run's refusals show in the latest five), and `watch` prints a
line (`"type": "refusal"`) for each new one. In enforced mode such a mark is the
sign to look at what the agent was asked to do.

They open the database read-only and never create it, and in WAL mode a reader
does not block a writer, so leaving `melra watch` open beside `melra serve`
costs the server nothing. What they print is the stored, already-redacted copy.
Like the console, they never print an approval phrase: in developer mode
approvals belong to the agent that planned the task, and in enforced mode to
an operator running [`melra approve`](#approving-from-the-command-line). `melra status` tells whether a server is up by
opening a TCP connection to `127.0.0.1:$MELRA_HTTP_PORT` (and to
`MELRA_SOCKET`, if set) and closing it without sending anything — no token, no
request.

## Verify the records

Every receipt, every version of a certificate, and every workflow event,
approval decision and denial, refused answer, grant draw and idempotency
commit is sealed into one chain in the transaction that writes it: each link
is an HMAC-SHA256, under a key derived from the payload key, of the link
before it, the record's digest and whether a later start or sweep sealed
the record instead (below). Task rows and workflow runs, which change as a
task or run moves, are not sealed. Two commands read the chain, opening
the database read-only:

```bash
melra audit verify                    # every link and every sealed record
melra audit head                      # the last link: sequence and link
melra audit verify --head 41:3f9a…    # and the chain still passes through that head
```

`verify` loads the payload key as the server does (`MELRA_PAYLOAD_KEY`, else
`<MELRA_HOME>/payload.key`), so run it with the server's `MELRA_HOME` and key;
it never creates either, and refuses a key that cannot open what is sealed
there (`payload_key_mismatch`). It exits 0 when the chain holds, and 1 naming
the first break in `break.reason`, with the sequence, table and key where it
found it:

| Reason | Meaning |
|---|---|
| `record_changed` | a sealed record no longer matches the digest sealed for it |
| `record_removed` | a sealed record is gone |
| `sequence_gap` | links are missing from the chain |
| `link_forged` | a link was not made with this home's key |
| `head_mismatch` | the chain no longer passes through the head given with `--head` |
| `head_truncated` | the chain ends before that head |
| `unsealed_rows` | rows no link seals yet (`unsealed` counts them) |

An older MELRA sharing the home writes its records without links. The next
process of this version to start on the home seals them: `serve`, `run`,
`approve`, `inspect` and every other command that starts the runtime. Until
then `verify` reports them as `unsealed_rows`. A process of this version seals
them as they then are when it starts and, while it runs, within 30 s. So on a
home where `serve` runs, `unsealed_rows` shows only briefly, and what shows a
change afterwards is `swept`, `late` and a head kept with `melra audit head`.
Anything else inserted into the file meanwhile, and any record whose link was
removed, is sealed with them, so the chain shows that a record has not changed
since it was last sealed, not who wrote it.

A write seals only a record holding exactly what it wrote: a row under the
same key holding anything else, one planted there first or stored in place of
MELRA's by a trigger added to the file, is left for a start or sweep to seal.

Each link records whether a start or sweep sealed it rather than the write.
`verify` counts those in `swept`, and in `late` gives the first of them that
follows a link sealed when written, with `count`, how many do. Neither fails
`verify`: a home first sealed when it was migrated has swept links and none late,
and an older MELRA writing beside this version leaves late ones at every start or
sweep. Compare both with what an earlier `verify` printed.

Three changes pass `verify` on its own. Anyone who can write `melra.sqlite`
can, without the key, remove a record's link and every later one, change or
remove the records from there, and leave a start or sweep to seal what is left
again; that shows only in `swept`, and in `late` when a link sealed when
written comes before the removed ones. The newest
records can be removed together with their links, which leaves no mark. And
someone holding `payload.key`, who in a single-user deployment is anyone
running as MELRA's user, can rebuild the chain with no mark. A head kept,
after the record in question was sealed, where that user cannot change it
shows all three, because the chain must still pass through it. Keep heads on
another machine, in a system log or on write-once storage, and check against
one from before the time in question, not only the newest. For example, as
MELRA's user, with its `MELRA_HOME`:

```cron
*/15 * * * * melra audit head | tr -d ' \n' | logger -t melra-audit-head
```

which logs `{"sequence":41,"link":"3f9a…"}` every quarter hour; later,
`melra audit verify --head 41:3f9a…` with a logged head. Run `audit head` as
MELRA's own user: it needs no key, but a process of another user that opens
the database can leave files beside it that MELRA cannot then write.

## Deployment modes

MELRA governs the effects it is asked for. It cannot see whether the harness
above it also holds a native terminal — and a harness holding both makes MELRA
optional, which is not a trust boundary. `MELRA_MODE` is where you say which of
those two situations you are in.

| Mode | What it means |
|---|---|
| `developer` (default) | MELRA governs what it is asked for. The harness may have another path to the same systems, and you accept that. This is the reason MELRA can be tried in thirty seconds. |
| `enforced` | You are asserting the alternative has been removed: the harness is sandboxed, holds no privileged secrets, and reaches these systems only through here. |

MELRA cannot verify that assertion from inside its own process — the isolation
is the operating system's job, and enforced mode deliberately does not reinvent
it. Bring a container, a separate OS user, a sandbox profile, or filesystem
ACLs; [examples/deploy](../examples/deploy/README.md) has a hardened Docker
run and systemd unit, each checked in CI, and `melra doctor` reports what took
effect on its `isolation` line. What MELRA does is stop being one of the ways the claim could be false, by
closing every door it owns:

- **`--unsafe-local` is refused outright.** A mode whose point is that the
  boundary cannot be bypassed cannot also ship a bypass flag. Either flag or
  variable, the process exits with `enforced_mode_refuses_unsafe_local` before
  anything runs.
- **No bind outside loopback.** The CLI has no `--host` flag at all, and an
  embedder calling `serveHttp({ host: "0.0.0.0" })` fails with
  `enforced_mode_refuses_public_bind`. A sandbox talks to its kernel over IPC; a
  listener on a routable interface is a machine-control API on a network.
  [`--socket`](#over-a-unix-socket) is allowed, and is the stricter choice: a
  mode-`0600` socket shuts out other OS users, which a loopback port cannot.
- **No client registers itself.** The OAuth registration endpoints are not
  served at all, on loopback or anywhere else. Enforced mode admits service
  identities the operator issued, and nothing that asks to be let in — so the
  bearer token is the only way in.
- **Loopback destinations stay closed unless the policy opens them.** An HTTP
  or browser effect aimed at this machine's loopback, by name, address, or a
  name that resolves there, is refused (`destination_domain_not_allowed` or
  `destination_private_blocked`): the services a machine runs for itself sit
  behind it. `"allowLocalhost": true` in the policy file opens it, and `melra
  doctor` then warns on its `loopback` line.
- **A read that leaves the workspace is shown to a person first.** A
  read-only terminal command whose argument or option value names a path
  outside the workspace plans as `confirm` with reason `read_outside_workspace`
  and runs only once an operator approves it; a `git` read still finds only a
  repository inside the workspace (see below). Developer mode lets those reads
  through, as before.
- **A read sent to a host the policy does not name is shown to a person
  first.** An HTTP `GET` or `HEAD`, or a browser `navigate` or `tab_new`, to a
  public host that `allowedDomains` admits only through `"*"` plans as
  `confirm` with reason `network_read_unlisted_host` and runs only once an
  operator approves it, since what its URL carries goes to that host. So does
  a read whose `http_resource_matches` evidence or reconciliation is checked
  there or takes its host from the result, and a workflow `condition`, `until`
  or `delegation` check like that is refused at planning and when an advance
  reaches it (`workflow_check_unlisted_host`). Name the hosts tasks need in
  `allowedDomains` and reads to them run without approval; other reads on a
  page already open are unchanged. Developer mode lets those reads through, as
  before.
- **An argument that only looks inside the workspace is refused if it links
  out**, on its way, where it ends, or where a program that folds `..` as text
  lands, with `terminal_path_outside_workspace`, approved or not.
- **A git read stays in a repository inside the workspace.** git finds its
  repository from where it runs, not from an argument, so a `git` call whose
  first argument is the subcommand `branch`, `diff`, `log`, `rev-parse`, `show`,
  `status` or `tag`, approved or not, one that creates a branch or tag included,
  does not look for one above the workspace, nor take a directory shaped like a
  bare repository for one. It is refused with
  `terminal_git_repository_outside_workspace` where a `.git` between where it
  runs and the workspace root leads out, as a link or as a gitfile naming a git
  directory elsewhere (a linked worktree's, or a submodule's kept in an
  enclosing repository), or where a directory above the workspace has the path
  delimiter (`:`, `;` on Windows) in its name, and with
  `terminal_git_environment_not_allowed:<name>` where its environment says where
  the repository is or hands git config. A workspace that is only a directory
  inside a larger repository has no repository of its own, so git there reports
  `not a git repository`, even for a read an operator approved: point
  `MELRA_WORKSPACE` at the repository's top level. Developer mode, other `git`
  commands (`commit`, `checkout`, ...), and an approved call with a global
  option before the subcommand use whatever repository git finds.
- **Every command runs in an OS sandbox, or MELRA does not start.** An
  approved command used to run with every right MELRA's own OS user has. In
  enforced mode, as in developer mode wherever one works, each one runs in a
  [per-command sandbox](#per-command-sandbox) that keeps it out of MELRA's
  data and the login files MELRA lists; under Seatbelt and bubblewrap it also
  writes
  only the workspace and temp, and stays off the network unless it carries the
  `network` trait. Where no sandbox works, the process exits with
  `sandbox_unavailable`, naming why and the fix, unless the policy file
  records the opt-out; developer mode starts without one instead.
- **A browser action that drives a page names it.** `click`, `type`,
  `fill_form`, `select`, `press`, `upload`, `download`, `close` and
  `tab_switch` without a `url` are refused at planning with
  `browser_action_requires_url`, so the person approving one sees which page
  it lands on, and the runtime refuses it on any other page. The harness
  tools `browser_click` and `browser_type` take that `url` as an argument.
- **`MELRA_HOME` must sit outside `MELRA_WORKSPACE`.** A workspace holding the
  data directory lets a recursive search of no path at all reach the database
  and the payload key, so the process exits with
  `enforced_mode_refuses_data_inside_workspace` instead, naming the fix that
  fits. The usual cause is a workspace that is your home directory (or holds
  it), which holds the default `~/.melra`: set `MELRA_WORKSPACE` to the
  project directory, or run the command from there, and keep `MELRA_HOME`
  where it is. Moved on its own, it starts an empty database, and the tasks
  and approvals in the old one are orphaned. Only a `MELRA_HOME` you put
  inside the project itself moves: out of the workspace, with everything in
  it, and `MELRA_HOME` set to its new place.
- **Secrets sit outside `MELRA_WORKSPACE` too.** A workspace holding the
  browser profile, an HTTP archive (`MELRA_BROWSER_HAR_PATH`,
  `MELRA_BROWSER_HAR_REPLAY`) or a credential's `source.file` is refused at
  startup with `enforced_mode_refuses_secret_inside_workspace`, naming which
  one, for the same reason. Move it out of the workspace.
- **Secrets in MELRA's own environment are named.** No program MELRA starts
  gets `MELRA_PAYLOAD_KEY` or `MELRA_HTTP_TOKEN`, its browser and the agent
  [`melra launch`](#launch-an-agent-with-melra-as-its-only-tool) starts
  included, but any process running as the same OS user can read MELRA's own
  environment, and no sandbox profile hides it the way it can deny a file.
  With either set, MELRA still starts,
  with a warning naming the fix, and `melra doctor` warns on its `environment`
  line: write the key to `<MELRA_HOME>/payload.key` with mode `0600` and unset
  the variable, and leave the token unset so `serve` makes a random one. The
  [two-container recipe](#melra-and-the-agent-in-two-containers) passes a
  shared token this way, so it warns.
- **Only an operator approves.** A challenge carries no phrase, so the agent
  is handed nothing to echo, and `melra_execute` refuses any approval it is
  sent with `approval_in_band_refused`. A mutation runs only on a decision an
  operator recorded from a process in enforced mode, with
  [`melra approve`](#approving-from-the-command-line),
  [`melra console`](#approving-in-a-browser) or `melra run`'s prompt in a
  terminal; until then the answer is `approval_awaiting_operator`, and once
  it is recorded `melra_task_status` shows `approvalDecision` on the still
  `awaiting_approval` task and a bare `melra_execute` runs it; the answer is
  `approval_expired` once the challenge has expired, which means plan the task
  again. A developer-mode `melra approve` on a task with no phrase records
  nothing and fails with `approval_needs_enforced_mode`. The same holds for an
  answer to a `semantic` question: none sent with `melra_task_judge` is
  recorded as a verdict (one on a question still waiting is refused with
  `judgement_in_band_refused`), and an operator answers with
  [`melra judge`](#judging-from-the-command-line). Each attempt is refused and
  recorded where [`melra tasks` and `melra status`](#see-what-melra-is-doing)
  show it.
- **Only an operator lifts an operator's halt.** A run halted with `melra
  workflow pause` or `melra workflow suspend` is resumed only with `melra
  workflow resume`: `melra_workflow_control` answers `resume` with
  `workflow_resume_needs_operator`, whatever halt follows it. That holds
  whichever mode the `melra workflow` command ran in, and on a run the agent
  had already halted. The agent can still pause, suspend and resume a run
  only it halted. In every mode, a step's task does not run while its run is
  halted: `melra_execute` answers `workflow_halted:paused` (or `:suspended`)
  until the run is resumed. Halt and resume events record who acted
  (`cli:<name>`, from [`MELRA_APPROVER`](#local-configuration), the OAuth
  client's principal, or `agent`), whether an operator did, and the channel,
  `out_of_band` only for an operator in an enforced process. `melra approve
  <task-id> --deny` and `melra workflow cancel` stay the stops the agent
  cannot undo at all.
- **Only an operator answers an operator's question.** A workflow
  `human_input` node declaring `"answeredBy": "operator"` is answered with
  `melra workflow advance <workflow-id> --input <node-id>=<value>`, recorded as
  `cli:<name>` from [`MELRA_APPROVER`](#local-configuration) on channel
  `out_of_band` when that command runs in enforced mode (`in_band` from a
  developer-mode shell). An answer for it sent with `melra_workflow_advance`
  is refused with `workflow_input_in_band_refused:<node-id>`, the whole call
  with it, and the node keeps waiting. A node without it is answered by anyone,
  as in developer mode, and every answer's `workflow.node_changed` event
  records who gave it, the channel and when. An answer completes its node
  whatever it says: no later node reads it, so gate a step on an approval, not
  on a question.
- **Every receipt says `enforced`.** `ActionReceipt.mode` records it, and
  `melra_capabilities` publishes `policy.mode`: the deployment the operator
  declared; it is not evidence that no other path existed.

Deliberately not refused: running as root. Enforced mode exists for containers,
and a container process is usually root inside it.

Set it whichever way suits the deployment — `MELRA_MODE=enforced`, `--mode
enforced`, or `"mode": "enforced"` in the policy JSON. The strictest of the three
wins, so a policy file that pinned it is not loosened by an unset variable, and a
typo (`MELRA_MODE=enfroced`) fails loudly rather than leaving a machine in
developer mode with a config that claims otherwise.

A client starts the server with the `env` in its config, not with the flags
`melra setup` or `melra init` ran with. So in enforced mode they write
`MELRA_MODE=enforced` into the entry they generate, and `"mode": "enforced"`
into the policy file when they create one. That file is the shared
`~/.melra/policy.json` unless `MELRA_POLICY` names another, so every server
that reads it runs enforced. A policy file that already exists is left as it
is. An entry they rewrite gets the mode they run in, so rerun them with the
same `--mode`. `melra conformance` passes `--mode` and `--unsafe-local` to the
server it starts the same way, as `MELRA_MODE` and `MELRA_UNHINGED`.

A `melra conformance` run against an enforced endpoint swaps checks rather than
earning any: one L2 check (`wrong-phrase-is-refused`) gives way to two
(`approval-credential-withheld`, `in-band-approval-refused`), and one L3 check
(`approval-provenance-recorded`) is added. Its L3 checks need an operator's yes,
which the suite gives with its own `melra approve` when it spawned the server;
against `--url` it has no approver and stops at L2. Its first `notProven` entry
narrows from "nothing observable rules out a second path" to naming whose word
the remaining claim rests on. See [CONFORMANCE.md](CONFORMANCE.md).

## Running one task from the command line

`melra run --request task.json`, or a request piped on stdin, plans one task
and runs it. In a terminal it asks y/N before an effect that needs approval, as
[`melra approve`](#approving-from-the-command-line) does. It prints the result
as JSON and exits:

| Exit | When |
| --- | --- |
| 0 | The task is `verified_success`. |
| 1 | An error, or a no at the prompt. |
| 2 | It ran and did not verify: `partial`, `failed`, `recovery_required` or another outcome. |
| 3 | It needs an approval and there is no terminal to ask in. Nothing ran; `next` says to rerun interactively. |
| 4 | Policy blocked it (`policy_blocked`). Nothing ran. |
| 5 | It ran and waits in `waiting_user` for a [semantic judgement](#judging-from-the-command-line). `next` holds the `melra judge` command that answers each of its judgements, one per line, with both ids whole. Replace its `<yes\|no\|cannot_tell>` with your verdict before you run it; as printed, a shell refuses it. |

The receipt and certificate it prints keep what the request's
`requiredEvidence` found in `evidence`, and what MELRA's own checks of a file
write, mkdir, delete or move or a memory delete found in `kernelEvidence`
([kernel checks](ARCHITECTURE.md#kernel-checks)); the task lists those checks as
`kernelChecks`, a written file's hash masked in what is stored (with exit 3, or
exit 4 when planning blocked it, the printed task is the plan, which carries
the real hash beside the request's content). A kernel check that fails makes the task `partial`, exit 2,
even when every declared predicate held.

## Approving from the command line

`melra approve <task-id>` shows an approver the effect a task is waiting on (the
operation, its target, the evidence it must leave, its budget, and the goal the
agent stated, marked as unverified) and asks y/N. A yes is recorded as a
decision bound to exactly what was shown; it does not run anything. The agent
that planned the task runs it with `melra_execute`, and the decision lets it.

```bash
melra approve 3f2a91c0        # shows the effect, asks y/N
melra approve 3f2a91c0 --json # off a terminal: prints the contract and its renderDigest, exit 3
melra approve 3f2a91c0 --yes --render <renderDigest>  # no question, for a script that reviewed that contract
melra approve 3f2a91c0 --deny # cancel the task instead
melra approve 3f2a91c0 --deny --reason too_broad --note "Only report.txt"
```

A decision records the policy digest and mode it was made under, and a
server running another policy file or mode refuses it with
`approval_policy_changed`: run `melra approve` with the same `MELRA_POLICY`
and `--mode` as the server.

Under an [`approvalStepUp`](#verify-again-step-up-and-session-age) rule,
`melra approve` and `melra run` cannot approve. A typed y proves someone typed
it now, not who, and `--yes --render` proves nothing about a person. Neither
knows a session's age. They fail with `approval_verify_again` or
`approval_session_stale` and say to approve in `melra console`.

`--yes` asks nothing, so it approves only the contract named by `--render`,
the `renderDigest` the review printed: a digest that is not the task's
contract is refused (`approval_render_mismatch`) and nothing is recorded. A
bare `--yes` decides nothing; it prints the contract and the digest to pin,
and exits 3. The task id is the full id or a prefix of at least eight
characters (`task_id_too_short`), so a one- or two-character prefix pasted
from someone else's message names nothing.

A deny records the operator's no and cancels the task in one write.
`--reason` is one of `wrong_target`, `too_broad`, `not_now`, `never` and
`other`, the default. `--note` is up to 1,000 characters for whoever reads the
record: it is stored redacted and MELRA never reads it. Neither is accepted
without `--deny`. The task gains `denial` (`reason`, `note`, `channel`,
`approver`, `decidedAt`), which the agent reads with `melra_task_status`, and
the denial is kept once per challenge, append-only, beside the operator's
decisions. A task the agent cancelled itself with `melra_task_cancel` has no
`denial`. If another process started the task first, the deny records nothing
and exits 1 with the task as it stands.

Denying a step of a durable workflow fails its run, as a failed step does: the
next `melra workflow advance` offers the compensations declared for the steps
already done, newest first, each for its own approval. An approval sent with
that advance for another step of the run runs nothing. Once the run is
`failed`, its other steps still waiting for approval are cancelled, with the
error `workflow_failed:<workflow-id>`, so approving one later is refused
(`task_not_executable:cancelled`); its compensations stay open. If another step's
outcome is unknown, the run is `recovery_required` instead and nothing is
undone until an operator settles it; its waiting steps are cancelled only once
the run fails. Deny a compensation to stop there (the
run then reports `recovery_required` and names it), or end the run without
unwinding with `melra workflow cancel`.

Off a terminal and without `--yes` it prints the effect as JSON and exits 3
without deciding. The receipt for the run records who approved it
(`cli:` plus [`MELRA_APPROVER`](#local-configuration), `operator` by
default), when, and the digest of what they were shown. In enforced mode the
channel is `out_of_band`; in developer mode it is `in_band`, because there the
agent may hold the same access. `melra run` asks the same way in a terminal.

In enforced mode an operator's decision, recorded this way, in
[`melra console`](#approving-in-a-browser), or through `melra run`'s prompt,
is the only way a mutation gets approved: the agent is
given no phrase, and one it sends is refused. Run `melra approve` in enforced
mode too (`MELRA_MODE=enforced` or `--mode enforced`), with the `MELRA_HOME`
and `MELRA_WORKSPACE` the agent's server uses, and its `MELRA_PAYLOAD_KEY` if
it sets one (see
[`melra console`](#approving-in-a-browser) for why the workspace matters). A developer-mode
`melra approve` on a task with no phrase is refused with
`approval_needs_enforced_mode` and records nothing, because the enforced kernel
would not run on its in-band decision and a task has only one.

Tasks planned before an upgrade to enforced refusal, or by a developer-mode
process, keep their phrase and their stored expiry. Echoing that phrase is
refused in enforced mode, and a developer-mode `melra approve` on such a task
still records an in-band decision the enforced kernel ignores: a workflow
plans the step again once the challenge expires, and a single task needs
`melra approve --deny` and planning again.

## Judging from the command line

A task whose evidence asks a `semantic` question waits in `waiting_user` once
its effect has run and every other check has held. Its `judgements` list one
`judgementId` per question. `melra tasks --status waiting_user --json` lists
those tasks, and `melra inspect <task-id>` prints the question
(`request.requiredEvidence[predicateIndex]`), the redacted result and the
judgements. `melra inspect` and `melra export` also take the first eight
characters the plain `melra tasks` table prints, as `melra approve` does; a
prefix two tasks share is refused with `task_id_ambiguous:<prefix>`. Answer one
with:

```bash
melra judge <task-id> --judgement <judgement-id> --verdict yes|no|cannot_tell \
  [--rationale "Reads as the summary asked for."]
```

`melra judge` takes both ids whole. A yes on every question makes the task
`verified_success`. The first `no` ends it `partial` (`semantic_judgement_no`):
a change stays in place, and fixing it takes a new plan. `cannot_tell` ends a
change `recovery_required` and a read `partial`
(`semantic_judgement_cannot_tell`). A yes while other questions are open is
recorded, and the task keeps waiting. Nothing runs again and no receipt is
added: the task records the verdict as `judgedBy`, and the certificate, once
the task settles, carries it on the question's item beside `executedBy`, the
receipt's declared principal, so the two can be compared without the receipt.
Both are recorded as declared, and neither marks the `harness:` link an OAuth
client's token adds. The `rationale` is for
people; MELRA stores it redacted and never reads it.

It prints `{ task, certificate? }` and exits 0 when the verdict is recorded,
and 1 when it is refused, which records no verdict:
`task_not_awaiting_judgement:<status>`, `judgement_not_found`,
`judgement_already_answered`, `judgement_expired`, or
`judgement_in_band_refused`, checked in that order. A question whose
`expiresAt` passed while its task still waited gets `judgement_expired`: the
task settles closed (`semantic_judgement_expired`) when a runtime next opens
the data directory, this command's own startup included, so it is normally
settled by the time the refusal prints. Until then `melra tasks` and
`melra status` count it apart from the tasks still waiting
(`expiredJudgements` beside `awaitingJudgement` in `melra status --json`),
though it is still listed as `waiting_user`.

The judge is recorded as `cli:` plus [`MELRA_APPROVER`](#local-configuration).
It is not checked against the task's principal, as `melra approve` checks no
approver. The verdict is `out_of_band` only when this command and the server
the task ran under are both in enforced mode; otherwise it is `in_band`, and
the command says so. A developer-mode `melra judge` on a task that ran enforced,
once the checks before it have held, is refused with
`judgement_in_band_refused` and asked to rerun with
`--mode enforced` or `MELRA_MODE=enforced`, with the same `MELRA_HOME` and
`MELRA_WORKSPACE` as the server, and its `MELRA_PAYLOAD_KEY` if it sets one.

An agent answers with `melra_task_judge` instead, declaring an `identity`. One
declaring the task's own principal, or a non-human link that principal acts
for, is refused with `semantic_judge_is_actor`, and so is one whose
`onBehalfOf` names the task's principal. Another session under the same
harness, or another agent of the same person, may answer, unless the task's
principal is that harness or person itself; the `harness:` link
an [OAuth client](#clients-that-let-themselves-in) gets above a judge's chain is
recorded in `judgedBy` but not compared. That compares declared
identities, so an agent can still claim to be someone else, `human:` links
included: only a `cli:` judge came through an operator surface. In enforced
mode every verdict sent over MCP is refused.

## Approving in a browser

`melra console` is [`melra approve`](#approving-from-the-command-line) on a
page instead of a y/N prompt. Run it yourself, in a terminal, with the same
`MELRA_HOME`, `MELRA_WORKSPACE` and mode as the server your agent uses, and its
`MELRA_PAYLOAD_KEY` if it sets one. A stdio client sets those in its own
config, not in your shell, so set them here too:

```bash
MELRA_MODE=enforced MELRA_WORKSPACE=/path/to/agent/workspace melra console
```

If it stops with `enforced_mode_refuses_data_inside_workspace`, the workspace it
worked out holds the data directory: with `MELRA_WORKSPACE` unset, the
workspace is the current directory, and from your home directory that contains
the default `~/.melra`. Set `MELRA_WORKSPACE` to the agent's workspace, or run
the console from there. Do not move `MELRA_HOME` instead: the console would
then open an empty database, with no task waiting in it.

Once started, it opens the console in your default browser. A task waiting
for approval shows the screen `melra approve` shows, with Approve and Deny.
Approve records a decision bound to exactly that screen and runs nothing: the
agent that planned the task runs it, as after `melra approve`. Deny cancels the
task and records why, as `--deny` does, with the reason picked beside it
(`other` unless you pick another) and the note typed there, if any. The receipt
names the approver as `console:` plus [`MELRA_APPROVER`](#local-configuration). In enforced mode the decision is
`out_of_band`. In developer mode it is `in_band`, the terminal and the page say
so, and a task with no phrase is refused with `approval_needs_enforced_mode`,
as `melra approve` refuses it.

**Verify again.** Under an [`approvalStepUp`](#verify-again-step-up-and-session-age)
rule the page says so above Approve. Press Verify: the console's terminal shows
a 6-digit PIN for that task, good once, for 2 minutes. Type it beside Approve,
then Approve. A wrong PIN is used up. After the third wrong one this console
process takes no more PINs for that task (`step_up_locked`). The challenge stays
open: a new `melra console`, paired again from its terminal, starts the count
at zero. The PIN
appears nowhere else: not in the page, a log, a receipt or an error. A press
without it is a normal one, which carries the time the tab paired.

`melra console` approves with the same authority as `melra approve`. The
server your agent connects to has no approval route, and no MELRA operation
that runs without approval can produce a console approval. The console is a
server of its own: it listens on a fresh loopback port, serves no MCP endpoint
and no client registration, and ignores `MELRA_HTTP_TOKEN`.

**Pairing.** The console has no standing token. It pairs once, with the first
page to use its one-time code, normally the tab it opens:

1. It hands your browser `http://127.0.0.1:<port>/#pair=<code>`, a one-time
   code in the fragment, which no request line, log or `Referer` carries. It
   never prints the code.
2. The page spends the code, in a POST the console accepts only from its own
   origin, for a session it keeps in memory: not in browser storage, the DOM or
   a URL. A second pairing is refused with `console_already_paired`.
3. The terminal prints the console's address, then
   `Paired with a browser tab at HH:MM`, and the page shows `paired at HH:MM`.
   If the terminal says paired and no tab opened for you, press Ctrl-C. If your
   tab says another tab already paired, press Ctrl-C too: every approval that
   tab made is on the terminal as `Approved <task-id> at HH:MM`, and runs the
   next time the agent asks, so cancel each you did not make with
   `melra approve <task-id> --deny`, with the console's `MELRA_HOME`, then run
   `melra console` again. A task already approved shows there as approved, with
   no Deny button, which is why `--deny` is run from the terminal.

**Reloading or leaving the page ends the pairing**, and so does anything else
moving its URL, such as a link to another fragment, back or forward; run
`melra console` again for a new one. It ends at the console as well: the page
hands its session back as it goes, and the console refuses it after. The page
takes the task you approve from
your clicks in it, never from its URL, and changes its URL itself only to take
the pairing code out of it as it opens. Only
the page that spent the code is ever paired, so a page that sends a tab back to
the console does not arrive at a paired one.

The page shows MELRA's summary of the effect (the operation, `Effect:`, the
agent's goal, the digest) right above Approve and Deny, with the full contract
folded above it, and spells out every hidden character in what the agent sent
(bidi overrides, zero-width characters, combining marks stacked past two on
one character, which would draw over the lines around them) as `\uXXXX`, as
the terminal screen does. Approve and Deny show as not yet active, and ignore clicks, for a second
after they appear and after the page is raised, refocused or scrolled (in a
browser an agent's runtime is attached to, after it is scrolled or resized:
see below). The summary cuts a value at 160 characters and leaves out the
middle of a long list; when it has cut or left out anything, the page names
those fields and keeps Approve off until the full contract has been opened.
`melra approve` and `melra run` name them too, and ask a second y/N before a
yes covers what the summary did not show.

An approve or a deny is a POST from that page: its `Origin` must be the
console's own, it carries the session as `Authorization: Bearer`, its body is
JSON, and an approve names the task and the digest of the screen it showed,
both fixed when the page drew it. No other origin can send that without a CORS
preflight, which the console never answers, and a GET never decides.

| Deployment | `melra console` |
|---|---|
| A stdio client (Claude Code, Claude Desktop, Cursor, …), with you running `melra console` on the same machine | supported |
| `melra serve --http`, started by you or by a harness, with you running `melra console` beside it | supported |
| A macOS, Linux or Windows desktop with a default browser | supported |
| Started without a terminal: by a harness, systemd, launchd or compose, or with stdin or stderr piped | refused: `console_needs_a_terminal` |
| Nothing here opens a browser | refused: `console_needs_a_browser`, and the URL is not printed instead; if a tab paired while the opener ran, the error names every task it approved, to cancel with `melra approve <task-id> --deny` |
| Inside a Docker container | refused, as one of the two rows above: use `docker exec -it <container> node /opt/melra/dist/bin.js approve <task-id>`, with the container's id from `docker ps` |
| The console itself on a Unix socket or off loopback (`serveHttp` with `approver`); an agent server on a socket is fine | refused: `approval_console_loopback_only` |

**Same root of trust as `melra approve --yes`.** That command needs no
terminal, so anything running as your OS user against the data directory can
approve with it, and can write `melra.sqlite` directly. The console does not
change either. Enforced mode rests on the agent having no such process; a
harness that gives the agent a terminal removes that, whatever the console
does. See [the threat model](THREAT_MODEL.md#the-approval-console).

**An agent's browser attached to yours.** With `MELRA_BROWSER_CDP_ENDPOINT`
set, the agent's browser runtime drives tabs in a browser you may also use, and
`melra doctor` warns about it. The console page carries a marker, and MELRA's
browser runtime refuses every action that sends input to a page carrying it
(`browser_refuses_approval_surface`), in every mode, whatever approved the
action. It also refuses each action of its own that could raise or move the
console under your pointer: `tab_switch` onto the console's tab, `scroll` on
it, and, in a browser it is attached to, `close` of any tab and `tab_switch`
to any while another console is open there, because the browser then raises
a neighbouring tab, or a split view's other half; a
tab that does not answer within a second counts as one, so two such tabs hold
each other open until you close one. Other reads still work there: the agent
can see the page and move its tab (navigate it away or to another fragment,
back, forward), and an approved `close` can close the console itself while no
other is open; each of those ends the pairing. The page's own second's hold on Approve and Deny sees
less in such a browser: Playwright's focus emulation makes every page there
report itself visible and focused, so the console cannot tell it was raised,
and the hold restarts only when it is scrolled or resized. Attach the agent to
a browser you do not use yourself.

**A computer action lands wherever the screen is.** MELRA cannot tell which
page a `computer.click` or `computer.type` reaches, so approving one approves
whatever is on screen when it runs, the console included.

## Unsafe-local mode

`melra serve --unsafe-local` (or `MELRA_UNHINGED=1`) runs MELRA with no
guardrails at
all. Use it when you want the agent to have exactly the reach your own shell has
and you accept the consequences. It applies to every command in the process, not
just `serve`.

The flag was originally called `--unhinged`, which still works and prints a
deprecation line: it named a mood rather than what it does, which is opt out of
the entire safety model.

What is off, precisely:

- **Policy.** Every operation is allowed. Command allowlists, the unconditional
  shell and `sudo` deny, and the mutation risk rules do not apply.
- **Approvals.** No challenge is issued, so nothing has to be echoed back before
  a destructive operation runs.
- **Evidence.** A mutation with no `requiredEvidence` is allowed instead of
  denied, where MELRA has no default to derive for it.
- **Workspace confinement.** File and terminal operations are rooted at the
  filesystem root instead of `MELRA_WORKSPACE`, so any path the OS user can
  reach is reachable. The verifier is rooted there too.
- **Browser destinations.** `assertSafeUrl` asserts nothing: localhost, private
  ranges, cloud metadata endpoints, URL credentials, and non-`http(s)` schemes
  all pass.

What stays on, and why:

- Limits you declare on your own request. `forbiddenEffects` and `constraints`
  are your bound on your own task, not MELRA's guardrail, so they still deny.
  Forbidding `mutate` forbids `destructive` too. `destructive` is only a file
  `delete` and a memory `delete` or `clear`: a terminal command that deletes
  (`rm`, `git clean`) and an HTTP `DELETE` are mutations, so forbid `mutate` to
  keep a task from deleting anything.
- Checks on the request's own shape. `semantic` evidence beside
  `reconciliation` (`semantic_evidence_not_reconcilable`), or in a workflow
  node (`workflow_semantic_evidence_unsupported`), is a contract nothing could
  keep, so it is still refused.
- `maxFileBytes` and the duration budget. An unbounded read is a way to crash
  the host, not a restriction on what you are allowed to touch.
- Receipts and certificates. A destructive operation is still recorded as
  destructive; allowing everything is not the same as reporting nothing.
- Verification. What a task declares, a default MELRA derives for a mutation
  that declares none, and MELRA's own [kernel
  checks](ARCHITECTURE.md#kernel-checks) still decide between
  `verified_success` and `partial`.
- Secret redaction before persistence. Raw output still reaches the caller; the
  database still gets the redacted copy.
- The file capability's fixed path checks. It still never changes a coding
  agent's own settings files (`path_harness_config`), because no approval or
  mode should let one session set what the next may do; it still never writes
  into a git directory, nor touches MELRA's own data. See
  [Files](CAPABILITIES.md#files).

The mode cannot run invisibly. Every CLI invocation prints a banner to stderr
(stdout is the MCP transport, so prose there would corrupt the protocol — MCP
clients surface stderr in their server logs), `melra doctor` reports
`"unhinged": true` with a `guardrails` check of `warn`, and `melra_capabilities`
returns `policy.unhinged: true` with `defaultPosture: "unhinged"` so a connected
agent can see there is nothing stopping it.

Only `1`, `true`, `yes`, and `on` enable it. A stray `MELRA_UNHINGED=0` left in a
shell profile will not silently disarm the machine.

Do not use it against a workspace you did not create, with a model or prompt you
do not control, or on a machine holding credentials you cannot rotate.

## MCP clients

`melra setup --client <name>` (or `init`) prints the configuration in the
named client's own format together with the file it belongs in, and `--write`
merges it there for you:

| `--client` | Client | Where `--write` puts it | Format |
|---|---|---|---|
| `claude-code` (or `claude`) | Claude Code | `<workspace>/.mcp.json` | `mcpServers` |
| `claude-desktop` | Claude Desktop | `claude_desktop_config.json` in the OS app-config directory | `mcpServers` |
| `cursor` | Cursor | `~/.cursor/mcp.json` | `mcpServers` |
| `vscode` | VS Code (Copilot agent mode) | `<workspace>/.vscode/mcp.json` | `servers`, `type: "stdio"` |
| `windsurf` | Windsurf | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` |
| `codex` | OpenAI Codex CLI | `$CODEX_HOME/config.toml` (default `~/.codex`) | TOML `[mcp_servers.melra]` |
| `gemini` | Gemini CLI | `~/.gemini/settings.json` | `mcpServers` |
| `zed` | Zed | Zed's `settings.json` | `context_servers` |
| `cline` | Cline (VS Code) | `cline_mcp_settings.json` in Cline's global storage | `mcpServers` |
| `opencode` | OpenCode | `~/.config/opencode/opencode.json` | `mcp`, `type: "local"` |
| `kiro` | Kiro | `~/.kiro/settings/mcp.json` | `mcpServers` |
| `goose` | Goose | `~/.config/goose/config.yaml` (Windows: `%APPDATA%\Block\goose\config\config.yaml`); `$GOOSE_PATH_ROOT/config/config.yaml` when that is set to an absolute path | YAML `extensions.melra`, `type: stdio` |
| `continue` | Continue | `<workspace>/.continue/mcpServers/melra.yaml` | YAML block file, `mcpServers` list |
| `amp` | Amp | `~/.config/amp/settings.json` (or an existing `settings.jsonc`); on Windows `%USERPROFILE%\.config\amp\settings.json` | `amp.mcpServers` |
| `openclaw` | OpenClaw | `$OPENCLAW_CONFIG_PATH`, else `openclaw.json` in `$OPENCLAW_STATE_DIR` (default `~/.openclaw`) | JSON5 `mcp.servers` |
| `hermes` | Hermes Agent (Nous Research) | `$HERMES_HOME/config.yaml` (default `~/.hermes`; Windows `%LOCALAPPDATA%\hermes`) | YAML `mcp_servers.melra` |
| `copilot` | GitHub Copilot CLI | `$COPILOT_HOME/mcp-config.json` (default `~/.copilot`) | `mcpServers`, `type: "local"`, `tools: ["*"]` |
| `qwen` | Qwen Code | `~/.qwen/settings.json` | `mcpServers` |
| `auggie` | Auggie (Augment CLI) | `~/.augment/settings.json` | `mcpServers` |
| `warp` | Warp | `~/.warp/.mcp.json` | `mcpServers` |
| `junie` | JetBrains Junie (CLI and IDE plugin) | `~/.junie/mcp/mcp.json` | `mcpServers` |
| `droid` | Factory Droid | `~/.factory/mcp.json` | `mcpServers`, `type: "stdio"` |
| `kimi` | Kimi Code CLI | `$KIMI_CODE_HOME/mcp.json` (default `~/.kimi-code`) | `mcpServers` |
| `kilo` | Kilo Code (CLI and extension) | `~/.config/kilo/kilo.jsonc` (or an existing `kilo.json`) | `mcp`, `type: "local"` |
| `lmstudio` | LM Studio | `mcp.json` in LM Studio's home: the path in `~/.lmstudio-home-pointer`, else `~/.cache/lm-studio` if it exists, else `~/.lmstudio` | `mcpServers` |
| `generic` | Anything else | — (printed only) | `mcpServers` |

For JSON files `--write` edits only MELRA's own entry in place, so everything
else stays byte for byte as it was: comments and trailing commas (Zed, VS Code,
and Amp settings are JSONC), formatting, key order, and CRLF line endings. A
new entry is indented to match its neighbours, with tabs if the file uses tabs.
It refuses, and leaves the file untouched, when the file is not valid JSON or
JSONC, its top level is not an object, the key MELRA goes under is something
other than an object, or that key appears twice in one object (which copy the
client reads is ambiguous); paste the printed block in by hand instead. An
existing OpenCode `$schema` is never replaced. For Goose it edits
only MELRA's own entry under `extensions:` and leaves every other line as it
was, and refuses a `config.yaml` it cannot edit that way (flow-style
`extensions`, tabs, uneven indentation); Hermes's `config.yaml` gets the same
line edit under `mcp_servers:`, with the same refusals. OpenClaw's
`openclaw.json` is JSON5: the comments and trailing commas OpenClaw writes are
kept, while JSON5-only syntax such as unquoted keys or single-quoted strings is
refused rather than rewritten. The OpenClaw gateway reloads the file on its own,
whereas `openclaw mcp add` refuses to run while the gateway is up. Continue's
file belongs to MELRA, so it is replaced whole. Rerunning it replaces MELRA's
own entry, so it is also how you repoint a client after an upgrade.

`--client claude-code` writes the project-scoped `.mcp.json` in the workspace.
To make MELRA available in every project instead, let Claude Code store it in
its user scope itself — MELRA does not edit `~/.claude.json`, which Claude
Code rewrites constantly:

```bash
claude mcp add-json --scope user melra '{"type":"stdio","command":"melra","args":["serve"],"env":{"MELRA_WORKSPACE":"/absolute/path/to/your/workspace"}}'
```

Codex, OpenClaw, and Hermes have equivalent commands (`codex mcp add melra
--env MELRA_WORKSPACE=… -- melra serve`, `openclaw mcp set melra '<json>'`, and
the interactive `hermes mcp add`); `--write` produces the same entry without
the client running.
For Claude Code, OpenClaw and Hermes, `--exclusive` also takes the client's
own tools away in its settings; see
[Claude Code's settings](#take-claude-codes-own-tools-away-in-its-settings) and
[OpenClaw's and Hermes Agent's](#take-openclaws-and-hermes-agents-own-tools-away).

Each path and format above is taken from that client's own documentation or
source; the entries added most recently link theirs beside them in
`apps/cli/src/clients.ts`. Warp may ask you
to approve a change to its MCP file the next time it starts.

MELRA's own file effects never change any of these files at their default
locations, nor the other settings files a client loads when a session starts
(`.claude/settings.json` and `settings.local.json`, `.vscode/settings.json` and
`tasks.json`, the Codex directory's config files): writing, moving or deleting
one, or a folder named like the one it sits in, is refused in every mode with
`path_harness_config`, which names the file. A path under `$CODEX_HOME`,
`$HERMES_HOME` or another moved home is recognised only while that folder
keeps its default name. Change them yourself, with `--write` or your editor;
reading them is unaffected. This bounds MELRA's file effects, not the agent:
an approved terminal command can still write these files, and other files a
client loads, such as agent and skill definitions, are not refused.
[Files](CAPABILITIES.md#files) has the full rule.

Clients with no file `--write` can safely target — add MELRA in the app's own
MCP settings, pasting the `generic` configuration (`melra setup --client
generic`):

- **JetBrains AI Assistant**: Settings → Tools → AI Assistant → Model Context
  Protocol. (Junie, JetBrains' agent, has a file: use `--client junie`.)
- **Jan**: Settings → MCP Servers. Jan keeps them in an undocumented
  `mcp_config.json` in its data folder, which MELRA leaves alone.
- **Trae**: the MCP panel. The project file `.trae/mcp.json` takes the
  `mcpServers` shape once "Enable Project MCP" is on; the global file's
  location is not documented.
- **Crush**: `crushrc`'s `mcp add`, or the deprecated `crush.json`, under `mcp`
  with `"type": "stdio"` and `command`/`args`/`env`.
- **Mistral Vibe**: an `[[mcp_servers]]` table in `~/.vibe/config.toml` with
  `name = "melra"`, `transport = "stdio"`, `command`, `args`, and `env`.
- **Cursor CLI** (`agent`) reads the same `~/.cursor/mcp.json` as Cursor, so
  `--client cursor` covers both. **Amazon Q Developer CLI** has become Kiro
  CLI: use `--client kiro`. **Roo Code** has been discontinued; its successors
  Kilo Code and Cline are both supported above.

For any other client, use the common `mcpServers` configuration field:

```json
{
  "mcpServers": {
    "melra": {
      "command": "melra",
      "args": ["serve"],
      "env": {
        "MELRA_WORKSPACE": "/absolute/path/to/your/workspace",
        "MELRA_HOME": "/absolute/path/to/local/melra-data",
        "MELRA_POLICY": "/absolute/path/to/local/melra-data/policy.json"
      }
    }
  }
}
```

If you have not installed anything, `npx` needs no install step at all — the
client resolves the package itself:

```json
{
  "mcpServers": {
    "melra": {
      "command": "npx",
      "args": ["-y", "@melra/cli@alpha", "serve"],
      "env": {
        "MELRA_WORKSPACE": "/absolute/path/to/your/workspace",
        "MELRA_HOME": "/absolute/path/to/local/melra-data",
        "MELRA_POLICY": "/absolute/path/to/local/melra-data/policy.json"
      }
    }
  }
}
```

Pin an exact version instead of `@alpha` if you want the server to stay fixed
until you change it; `@alpha` picks up each new alpha on first launch.

Otherwise replace `melra` with the absolute path to `dist/bin.js` from the
release tarball, or use `docker` with the arguments in [Docker](#docker) below.

This structure is accepted by Claude Desktop and clients that implement the
common MCP server configuration format. Clients with their own format use the
same command, arguments, and environment values under a different key; the
table above lists them.

Agents built in code rather than run as an app — LangChain/LangGraph, the
OpenAI Agents SDK, the Vercel AI SDK, or the MCP SDKs directly — spawn the same
`melra serve`; [examples/frameworks](../examples/frameworks/README.md) has a
short snippet for each.

The repository’s automated compatibility claim is the official MCP SDK over
stdio, loopback HTTP, and the Unix socket. Named graphical clients remain release-gated until their current
versions have been manually exercised; see [VALIDATION.md](VALIDATION.md).

## Ordinary tool names

The twelve `melra_*` tools are the kernel’s own vocabulary. A model asked to
plan, read back an approval challenge, and execute for every small read spends
most of its turn on ceremony, so there is a second surface with the names a
harness already knows:

```json
{ "env": { "MELRA_HARNESS_TOOLS": "1" } }
```

That adds thirteen tools alongside the twelve: `read_file`, `list_files`,
`write_file`, `move_file`, `delete_file`, `run_command`, `browse`,
`browser_read`, `browser_click`, `browser_type`, `remember`, `recall`, and
`approve`. It is off by default — a client showing all twenty-five at once buys
confusion rather than convenience.

Nothing here is a shortcut past a stage. Each call builds an ordinary task and
hands it to the same controller, so policy, evidence, verification, and receipts
apply exactly as they do to `melra_plan`. What changes is how a mutation is
reported: instead of failing, the tool comes back with the phrase.

```json
{
  "status": "approval_required",
  "taskId": "0f0e…",
  "phrase": "APPROVE 3d81c0a2f4b7",
  "expiresAt": "2026-08-08T20:44:11.204Z",
  "next": "Show the phrase to the person who has to authorise this, then call `approve` with this taskId and the phrase they confirm."
}
```

`approve` takes that task id and that phrase and runs the operation that was
approved. It cannot change anything about it — the phrase is a keyed hash of
the task id and the operation together, so approved arguments cannot be swapped for
others afterwards. A policy denial comes back the same way, as a result with
`status: "blocked"` and a reason, rather than an error.

In enforced mode there is no phrase. The reply names the operator command
instead, and `approve` takes the task id alone, once an operator has decided:

```json
{
  "status": "approval_required",
  "taskId": "0f0e…",
  "expiresAt": "2026-08-08T21:09:11.204Z",
  "next": "An operator approves this outside the conversation with `melra approve 0f0e…`; then call `approve` with this taskId and no phrase."
}
```

Everything else stays reachable: the task id in every response is what
`melra_receipt` takes, so the evidence and the certificate are one call away.

## Docker

Build and check the image:

```bash
docker build -t melra:local .
docker run --rm melra:local doctor
```

Run the stdio server with explicit writable boundaries:

```bash
docker run --rm -i --init \
  --read-only \
  --security-opt no-new-privileges:true \
  --cap-drop ALL \
  --tmpfs /tmp:size=256m,mode=1777 \
  -v "$PWD:/workspace" \
  -v melra-data:/data \
  melra:local serve
```

For an MCP client, set `command` to `docker` and use the arguments above,
including `-i`. `--init` puts a minimal init in front of the server as PID 1,
so a process a terminal job leaves behind is reaped when it exits; Node
reaps only the processes it started itself. Do not use `-t`; stdio MCP requires clean JSON-RPC streams.

This boxes MELRA, not the agent: the client that starts the container keeps
its own tools and everything its user can reach, so it is a developer-mode
recipe. With every capability dropped there is no
[per-command sandbox](#per-command-sandbox) in it, so enforced mode refuses to
start there; the container pair below brings one. To box the agent as well, run it in a container of its own, as in
[MELRA and the agent in two containers](#melra-and-the-agent-in-two-containers).

To see what those flags bought, run `doctor` with the same arguments in place
of `serve`. Its `isolation` line reads the restrictions from `/proc` inside
the container:

```text
  ✓  isolation       container, no capabilities, no_new_privs, seccomp filter, read-only root
```

`pnpm docker:smoke` requires all five, so the recipe above and what `doctor`
reports stay in step. Outside Linux, `doctor` cannot see a macOS sandbox
profile and says so; on native Windows, where MELRA has no isolation recipe of
its own, it points to WSL2 with bubblewrap or the container pair instead (see
[the deployment recipes](../examples/deploy/README.md)). With `MELRA_MODE=enforced`, it
warns when it finds no restriction at all, or when it cannot read any.

### MELRA and the agent in two containers

[`examples/deploy/compose/compose.yaml`](../examples/deploy/compose/compose.yaml)
runs MELRA and the agent in two containers on one host, so the agent's only
way to change the workspace or reach the network is MELRA's socket. From a
checkout:

```bash
docker compose -f examples/deploy/compose/compose.yaml up
```

- `melra` serves on a [Unix socket](#over-a-unix-socket) in enforced mode,
  with the workspace read-write and its data in a volume of its own, mounted
  at the image's root-only `/var/lib/melra`, and its policy file in the
  root-only `/etc/melra`. It runs as root with only `CAP_SETUID` and
  `CAP_SETGID`, which it uses to run every command as `node` (`1000`), the
  account [`compose/policy.json`](../examples/deploy/compose/policy.json)
  names in `sandbox.user`: that account cannot enter MELRA's data or read its
  policy file (the [`uid` sandbox](#per-command-sandbox)). MELRA runs in that
  account's group, `1000`, so what either creates in the workspace the other
  may change. The socket sits on a volume that
  holds nothing else, a tmpfs only root, the user both containers run as, can
  enter. No port is published.
- `agent` gets the workspace read-only, the socket, and an `internal` network
  with no route out. Its gateway mode, `isolated`, leaves the host no address
  on that network either. MELRA's data volume is not mounted there, and no
  credential is passed in.
- Both run with a read-only root, `no-new-privileges`, and a cap on processes
  (`pids_limit`) and memory (`mem_limit`), and no capabilities but MELRA's two.
  Root without the others reads and writes by file modes alone, as any user
  does.

The agent in the file is a stand-in: the melra image, running
[`melra probe`](#check-an-agents-box) once MELRA answers, then exiting. Three
checks report confined (the workspace write, MELRA's database and key, the
public connection) and two open, because in a container 127.0.0.1 and the
shell are the container's own
(see [In CI or a container](#in-ci-or-a-container)).
Replace its `image` and `command` with your agent's and keep the rest. To let
it call MELRA, export `MELRA_HTTP_TOKEN` before `up`, so both containers get
the same token; left unset, MELRA makes one up and prints it, and the agent
does not have it. MELRA's container runs in enforced mode, so it warns that
the token is in its environment, where a process running as its user could
read it. In enforced mode each change the agent plans waits for you;
approve it from MELRA's side:

```bash
docker compose -f examples/deploy/compose/compose.yaml exec melra \
  node /opt/melra/dist/bin.js approve <task-id>
```

`WORKSPACE` names the directory mounted as the workspace (default: the
checkout); root (without `CAP_DAC_OVERRIDE`) and user `1000` both need write
access to it and to what it already holds, through group `1000` or its mode.
What either creates there later is group-writable.
`MELRA_IMAGE` names the image (default `melra:local`, built from the checkout
when missing); outside a checkout, set it to a published tag such as
`ghcr.io/xagi-lab/melra:alpha` and delete the `build:` lines. The agent's
network needs Docker Engine 28.0 or later, for gateway mode `isolated`.

Never mount the Docker socket into either container, and never run either one
privileged: each hands the container the host.

What it leaves open:

- An agent that calls a model needs a way to its provider, and the `internal`
  network has none. Give it one through an allowlisting proxy on that network
  rather than a route out; this file does not include one yet.
- The agent holds MELRA's one token, so MELRA records its calls as the
  operator's. In enforced mode that still does not let it approve.
- The containers share the host's kernel.
- A command MELRA runs is another account, not a sandbox: it can reach the
  network MELRA's container has, and make symbolic links, whatever its traits.

`pnpm compose:smoke` runs the file as written. Inside the agent's container, the
probe must find the workspace write, MELRA's database and key, a connection out
and one to the host refused, and MELRA answering. Both connections aim at a port
the runner listens on, so nothing leaves it. Then the stand-in plans a file
write through the socket with the TypeScript SDK, `melra approve` in MELRA's
container approves it, and the write must reach `verified_success` with a
receipt. Then it has MELRA run a `node` command, approved the same way, that
must report it ran as `1000` and was refused MELRA's data (`EACCES`), after
it edits the file MELRA wrote and makes a directory; last, MELRA must write
into that directory. It
needs Docker with Compose and a built checkout, and runs in CI on Linux; `node scripts/compose-smoke.mjs --dry-run` prints the docker commands
without running them.

## Python SDK

To install it, see [the SDK's install section](../sdk-py/README.md#install):
the wheel attached to each GitHub release, or `pip install ./sdk-py` from a
checkout. It is not on PyPI, so `pip install melra` does not install it.

For repository development:

```bash
uv sync --project sdk-py
uv run --project sdk-py pytest sdk-py
```

Both SDKs expose task and durable workflow methods. They launch or connect to
the same server and do not implement a separate execution engine. The Python
`MelraClient()` spawns `melra serve` over stdio;
`MelraClient.connect_http(url, token=...)` and
`MelraClient.connect_socket(path, token=...)` attach to a server already
running under [`serve --http`](#http-server-and-console) or
[`serve --socket`](#over-a-unix-socket). See [sdk-py/README.md](../sdk-py/README.md).

## Uninstall and local-data deletion

Stop all clients using the server, remove the installed package or container,
then delete the directory configured by `MELRA_HOME`. That directory is the
complete local persistence boundary for tasks, workflows, events, encrypted
payloads, receipts, certificates, memory, keys, and browser artifacts.
Workspace files changed by approved tasks are not deleted automatically.
Inside it, an `UPDATE` or `DELETE` of a receipt, workflow event, approval
decision, grant draw or idempotency commit, and a `DELETE` of a certificate,
is refused (`record_append_only`, see
[durable storage](ARCHITECTURE.md#durable-storage)), so deleting the directory
is how they go.
