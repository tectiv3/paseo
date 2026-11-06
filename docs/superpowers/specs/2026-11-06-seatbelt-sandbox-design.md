# Seatbelt daemon sandbox — design

Status: revised after two plan-critic passes. Scope chosen: core sandbox with minimal protection. PRs 1-3 implemented on branch `seatbelt-sandbox-impl`; PR 4 is not. macOS only.

## Goal

Run the whole Paseo daemon process tree under one macOS Seatbelt profile. That tree is the supervisor, daemon worker, terminal worker, agents, terminals, workspace scripts and server plugins.

- Reads under `$HOME` are denied except an allowlist.
- Writes are denied everywhere except an allowlist. That includes `/opt/homebrew`, `/usr/local`, `/Applications` and `/Volumes`; a project root outside `$HOME` goes in `write`.
- The user's allowlist is `~/code` and `~/Downloads` plus configured extras (caches, Xcode DerivedData).
- The sandbox config lives where no sandboxed process can change it.

Non-goals: Linux (bubblewrap), network filtering, per-agent or per-workspace profiles, denying reads outside `$HOME`, and protecting agent or Paseo config files inside allowed dirs (see Threat model).

## Threat model

Protects against an agent, or code it runs:

- reading files under `$HOME` outside the allowlist: `~/.ssh`, `~/.aws`, browser profiles, other apps' data, mail
- writing outside the allowlist
- changing the sandbox config, so the next daemon start can't be widened

Does not protect against the following. All of it goes in `docs/sandbox.md`.

- **Network:** fully allowed, including exfiltration of anything readable.
- **Escapes `(allow default)` leaves open:** `launchctl submit`, `open` / LaunchServices, `osascript` driving Terminal, connecting to unsandboxed sockets (a tmux server in `/private/tmp`, `SSH_AUTH_SOCK`, so the SSH agent still signs), and mach services, including the Keychain.
- **Code planted in allowed dirs that runs later outside the sandbox.** Every allowed dir is fully writable, including:
  - agent config: `~/.claude/settings.json` hooks, `~/.claude/plugins`, `~/.claude.json` `mcpServers`, `~/.codex/config.toml`, OpenCode `plugins/`
  - `~/.agents/skills`
  - `$PASEO_HOME` (agent records, schedules, `daemon-keypair.json`, `plugins/`, `config.json`)
  - `.git/hooks` and `.git/config` (`core.hooksPath`, `core.fsmonitor`) in allowed repos
  - shared caches: `~/.npm/_npx`, `~/.cache` (uv tools, pre-commit environments), `~/Library/Caches`
  - any toolchain dir in `write`, and anything under `~/code` that you later run outside Paseo

  An agent can also move `$PASEO_HOME` away and disrupt Paseo.

- **Unsandboxed Paseo components that act on agent input:**
  - The desktop app runs plugin client code, both from `$PASEO_HOME/plugins` and from directory sources listed in agent-writable `config.json`. That code runs unsandboxed after the next reload.
  - Browser tools, open-in-editor and `openExternal` also act on agent input. Browser upload is fixed below; the rest is audited in PR 4.
- **Entry names:** names of entries in `$HOME` and in each ancestor of an allowed path are listable. Contents are not.

Recommend toolchain dirs (`~/.bun`, `~/.cargo`, `~/Library/pnpm`) as `read`, not `write`, unless agents must install into them.

## Prior art

- `~/.local/share/cco/sandbox` (`run_macos`, lines 472-670) supplies the base rule order.
- Its Codex wrapper (`lib/agents/codex.sh:92-112`, `:213-218`) turns off Codex's own sandbox and keeps approvals when Codex runs under cco's sandbox.
- No Paseo plugin or upstream issue covers this. Plugins run inside the daemon and cannot sandbox it.

## Trust rule

The profile is a function of exactly three inputs. Agents can write to none of them:

1. **The sandbox config file** (below). The launcher refuses to start if the file, or any of its parent directories, sits inside a `write` root, a built-in read+write dir, or `$PASEO_HOME`. Seatbelt checks a rename against the renamed directory's own path, so moving a parent folder would get around a deny on the file; this placement rules that out.
2. **The launcher's own environment:** `HOME`, `PASEO_HOME`, `PATH`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `OPENCODE_CONFIG_DIR`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`. A `CODEX_HOME` or similar set only in a `config.json` provider env isn't granted; document that.
3. **Constants and provider manifests in code.**

Nothing comes from `config.json`. Agents can write it, so for example `worktreesRoot` is never granted on its own: the default `$PASEO_HOME/worktrees` is already covered, and a custom root has to sit inside a `write` root.

While sandboxed, the launcher ignores `config.json` `log.file.path` and uses `$PASEO_HOME/daemon.log`. It prints the tail of that file on start failure.

## Config: `$XDG_CONFIG_HOME/paseo/sandbox.json` (default `~/.config/paseo/sandbox.json`)

```json
{
  "enabled": true,
  "write": ["~/code", "~/Downloads", "~/Library/Developer/Xcode/DerivedData"],
  "read": [
    "~/.gitconfig",
    "~/.config/git",
    "~/.config/fish",
    "~/.config/starship.toml",
    "~/.zshenv",
    "~/.zprofile",
    "~/.zshrc",
    "~/.zlogin"
  ],
  "deny": [],
  "allowKeychain": true
}
```

| Field           | Default | Meaning                                                                                                           |
| --------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `enabled`       | `false` | Launch the daemon under `sandbox-exec`. A missing file means `false`.                                             |
| `write`         | `[]`    | Read and write (dir = `subpath`, file = `literal`).                                                               |
| `read`          | `[]`    | Read-only. Shell rc files, toolchains, and `~/.ssh` or `~/.config/gh` if you accept agents reading them.          |
| `deny`          | `[]`    | Deny read and write. Emitted after every allow, so it always wins.                                                |
| `allowKeychain` | `true`  | File access to `~/Library/Keychains` and `/Library/Keychains`. Mach access to the Keychain stays open either way. |

- **One file for all homes.** It sits outside `$PASEO_HOME`, so every Paseo home on the machine shares it. That covers the dev checkout's `.dev/paseo-home` and the desktop's `~/.paseo`. A per-home override is a non-goal for now.
- **Readable inside the sandbox.** The profile grants a read-only `literal` on the file so `paseo daemon status` can compare it with the running profile.
- **Edited from an unsandboxed shell.** `paseo daemon sandbox show|edit`, or edit the file directly.
- **Applies on stop + start.** `paseo daemon restart` respawns only the worker, which inherits the running profile. `start` and `restart` compare the running instance's recorded hash (from the pid lock) with a freshly computed one. On a mismatch they warn and tell you to stop and start.
- **Explicit roots only.** A project outside the roots fails until you add its root and restart.

## Built-in allowlist

Each built-in provider is declared in `packages/server/src/sandbox/provider-sandbox-paths.ts`: its state dirs, with env overrides from the launcher's environment, and its binary install dirs. The declaration calls the provider's own path resolver where one exists. It is not in the protocol package's provider manifest, which clients share. Cursor, kimi, kiro and trae are not declared yet.

| Access                   | Paths                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| read+write               | `$PASEO_HOME`                                                                                                                                                                                                                                                                                                                                                                                                              |
| read+write (providers)   | Claude: `$CLAUDE_CONFIG_DIR` or `~/.claude`, `~/.claude.json` and its lock and tmp regexes. Codex: `$CODEX_HOME` or `~/.codex`. Shared skills: `~/.agents`. OpenCode: `$OPENCODE_CONFIG_DIR` or its XDG config, data, cache and state dirs. Pi, OMP, Copilot and the rest: their manifest dirs.                                                                                                                            |
| read+write (shared)      | `~/.npm`, `~/.cache`, `~/Library/Caches`, `~/Library/Logs`, `/private/tmp`, `/private/var/tmp`, `/private/var/folders`                                                                                                                                                                                                                                                                                                     |
| read (provider binaries) | For each built-in provider, its default command resolved on the launcher's `PATH` and realpath'd. A hit inside a `write` root or a built-in read+write dir is ignored with a warning. Otherwise grant a `literal` on the binary plus `subpath` on the install dirs the manifest declares (e.g. `~/.local/share/claude/versions`, `~/Library/pnpm`). Custom provider `command`s are never auto-granted; add them to `read`. |
| read (sandbox config)    | `literal` on `sandbox.json`                                                                                                                                                                                                                                                                                                                                                                                                |
| read (listing only)      | `file-read-data` `literal` on `$HOME` and on each ancestor of an allowed path, so `readdir` works for pickers (tested: valid operation)                                                                                                                                                                                                                                                                                    |
| read (always)            | `~/.npmrc`, `~/.gitconfig`                                                                                                                                                                                                                                                                                                                                                                                                 |
| write (devices)          | `/dev/null`, `/dev/zero`, `/dev/random`, `/dev/urandom`, `/dev/tty`, `/dev/stdin`, `/dev/stdout`, `/dev/stderr`, `/dev/ptmx`, `subpath /dev/fd`, regex `/dev/ttys[0-9]+`                                                                                                                                                                                                                                                   |

Excluded on purpose: `~/Library/Application Support`, which holds browser profiles and other apps' data.

## Profile builder

`buildSeatbeltProfile(input) → { profile: string; hash: string }`. It is pure, with path resolution injected. Rule order (last match wins):

1. `(version 1)` `(allow default)`
2. `(deny file-write*)`
3. `(deny file-read* (subpath $HOME))`
4. `(allow file-read-metadata (subpath $HOME))`. Node `realpathSync` lstats arbitrary ancestors. Tested: symlinks under `$HOME` that point outside resolve.
5. Listing literals (`file-read-data`)
6. read+write allows: built-in, then `write`
7. read allows: built-in, then `read`
8. temp and device allows
9. Keychain block when `allowKeychain` (cco lines 649-658)
10. `deny` entries (`file-read*` + `file-write*`)

Paths:

- Expand `~`.
- If the path exists, realpath it. If not, realpath the nearest existing ancestor and append the rest. Never skip.
- Quote with `\` and `"` escaped.

`hash` comes from normalized `sandbox.json` plus a profile-format version constant, not from the generated text. The text depends on the launcher's `PATH` and the filesystem, so desktop and CLI starts would differ.

## Launch

`startDaemonInstance` (`packages/server/src/server/daemon-instance.ts:249`) is the single spawn point for the CLI (`packages/cli/src/commands/daemon/local-daemon.ts:54`) and desktop (`packages/desktop/src/daemon/daemon-manager.ts:316`). The supervisor forks its worker (`packages/server/scripts/supervisor.ts:306-326`), so respawns stay inside the sandbox.

`daemon-instance.ts` is deliberately dependency-light, and desktop main imports it. So the sandbox step lives in a separate module, `sandbox/launch.ts`. It returns `{ command, args, env } | null`, and `startDaemonInstance` takes the result as an optional input. When `sandbox.json` has `enabled: true`:

1. Fail closed: if the platform isn't `darwin` or `/usr/bin/sandbox-exec` is missing, throw `DaemonInstanceError("SANDBOX_UNAVAILABLE")`.
2. Validate the config file's placement (Trust rule). If it fails, throw `SANDBOX_CONFIG_UNSAFE`.
3. Build the profile.
4. Preflight: run `sandbox-exec -p <profile> /usr/bin/true` synchronously. On failure, throw `SANDBOX_PROFILE_INVALID` with its stderr. Background spawn uses `stdio: "ignore"`, so errors would otherwise be invisible.
5. Strip inherited `PASEO_SANDBOX*` from the env, then set `PASEO_SANDBOX=seatbelt` and `PASEO_SANDBOX_HASH=<hash>`.
6. Spawn `/usr/bin/sandbox-exec -p <profile> <command> <args>`. Passing the profile inline means there's no profile file to tamper with between check and use.
7. The daemon records the sandbox state (`seatbelt` and the hash, or `off`) in its pid-lock record. That record can be written by agents, so status is advisory. The pid lock is used only for status and the restart warning, never to choose a policy.

**Nesting.** Starting a sandboxed daemon from inside a Paseo terminal fails, because `sandbox-exec` can't nest. Step 4 reports this as `SANDBOX_PROFILE_INVALID` with "Operation not permitted". That includes `npm run dev` from a Paseo terminal. Document it.

## Terminal workers

The terminal worker outlives the daemon and gets adopted (`docs/terminal-worker.md`). Agents reach terminals through the `send_terminal_keys` and `capture_terminal` MCP tools, and can read a worker's record and socket secret in `$PASEO_HOME`. So an unsandboxed worker is an escape whether or not the daemon adopts it.

- `TERMINAL_WORKER_PROTOCOL_VERSION` is 6. A new, non-frozen `getSandboxState` request reports the worker's sandbox state, `seatbelt` or `off`, read from its own environment at spawn. The sandboxed daemon asks on the connection it adopts and checks that `helloAck.pid` matches the record.
- A sandboxed daemon closes every worker not shown to be sandboxed: `off`, protocol 5 or older, a newer Paseo, unreachable, or a pid mismatch. If it cannot confirm such a worker gone, or cannot identify a worker, it refuses terminal requests with `TerminalWorkerSandboxError`.
- An unsandboxed daemon adopts any worker, as today.
- A hash difference between two sandboxed sides logs a warning.
- Docs: enabling the sandbox closes existing terminals.

## Daemon behavior when sandboxed

Read `PASEO_SANDBOX` once at bootstrap into a typed value passed to the providers.

**Codex** (`providers/codex-app-server-agent.ts`):

- Add `-c sandbox_mode="danger-full-access"` to the app-server spawn args (`spawnAppServer`, ~7520). `codex app-server -c/--config` exists. This covers start, resume, fork, review and turns, including the path without a mode override.
- Also force it in `buildThreadStartRequest`, `applyTurnWorkflowPolicy` and `buildCodexInnerConfig`, so a configured `sandbox_mode` can't override it.
- `approvalPolicy` and `approvalsReviewer` stay unchanged.
- The daemon-provided mode labels (`CODEX_MODES`, ~270) say "sandboxed by Paseo; Codex sandbox off".
- The `read-only` mode is rejected while sandboxed.
- Before shipping, check whether newer Codex permission settings (`sandbox_permissions` and similar) in the pinned Codex version can override `sandbox_mode`.

**Claude** (`providers/claude`):

- Set `sandbox: { enabled: false }` in the SDK options, overriding `providerOptions.sandbox` and `providerOptions.settings.sandbox`.
- Gate before shipping: test that this wins over a user `settings.json` with `sandbox.enabled: true` (`settingSources` includes `"user"`, `agent.ts:157`).

**Unchanged:** provider provisioning (terminal agent hooks, the OpenCode bridge, orchestration skills) still runs inside the daemon, because those dirs stay writable.

**Logging:** once at startup, `daemon sandboxed (seatbelt, <hash>); agent-level sandboxes disabled`.

**Status:** `paseo daemon status` reads the pid lock, so the protocol doesn't change, and prints `sandbox: seatbelt (<hash>)` or `sandbox: off`, plus "restart required" when `sandbox.json` differs. The app doesn't show it, so no `server_info.features` gate is needed.

## Desktop fix: browser upload

`resolveWorkspaceFilePaths` (`packages/desktop/src/features/browser-automation/service.ts`) realpaths the workspace root and each file and rejects a file that resolves outside the root. Chromium reads an uploaded file when the page asks, so a checked path could be swapped for a symlink to `~/.ssh/...` afterwards. `upload-staging.ts` therefore opens the file with `O_NOFOLLOW`, requires a regular file with one link, re-resolves the path to confirm it still leads to the opened inode inside the root, and copies it to a private temp directory. The page receives the copy. The fix holds with or without the sandbox.

## Delivery

One design, four PRs, each shippable alone:

1. Desktop browser-upload realpath fix.
2. Terminal-worker protocol 6 with sandbox state, and the close policy (inert until 4 sets `PASEO_SANDBOX`).
3. Provider manifest declarations: state dirs, env overrides, binary install dirs.
4. The `sandbox/` module (config, builder, launch), the `startDaemonInstance` hookup, Codex and Claude overrides, `paseo daemon sandbox show|edit`, status, `docs/sandbox.md`, and the desktop audit of the other agent-input paths.

## Testing

- **Unit** (`sandbox/seatbelt-profile.test.ts`):
  - rule order: `deny` comes last
  - quoting, `~` handling, nearest-ancestor resolution
  - the Keychain toggle
  - a `PATH` hit inside a write root is ignored
  - a custom `worktreesRoot` isn't granted
  - the hash is stable across different `PATH`s
  - config placement inside a write root or `$PASEO_HOME` → `SANDBOX_CONFIG_UNSAFE`
- **macOS integration** (real `/usr/bin/sandbox-exec`, temp `HOME`). Assertions:
  - reads outside the allowlist are denied, inside are allowed
  - a `read` path can't be written
  - a `deny` inside a `write` root wins
  - `sandbox.json` can be read, can't be written, and its parent folder can't be renamed
  - a binary under a granted install dir runs
  - a symlink under `$HOME` that points outside resolves
  - `readdir($HOME)` works
  - hard-linking a denied file into a write root fails

  Skipped on non-darwin and when already sandboxed. Added to the macOS CI job's file list (`.github/workflows/ci.yml:283-307`).

- **Launch** (`sandbox/launch.test.ts`, `daemon-instance`):
  - non-darwin → `SANDBOX_UNAVAILABLE`
  - an invalid profile → `SANDBOX_PROFILE_INVALID` with stderr
  - a valid one spawns via `sandbox-exec -p`
  - `PASEO_SANDBOX*` is stripped from inherited env
  - a hash mismatch with a running instance warns
- **Terminal worker:** a sandboxed daemon closes an `off` or v5 worker, and an unsandboxed one adopts it.
- **Providers:**
  - Codex app-server args include the override
  - thread start keeps `approvalPolicy`
  - `read-only` is rejected while sandboxed
  - Claude options have `sandbox.enabled: false` even with the user settings file enabling it
- **Real-binary e2e (local, macOS):** a Claude and a Codex session each complete a turn in a sandboxed daemon.
- **Desktop:** a symlinked upload that leaves the workspace is rejected, and a workspace under `/var` → `/private/var` is not falsely rejected.
- **Manual smoke:** a terminal opens cleanly under fish and zsh with the example `read` entries.

## Docs

New `docs/sandbox.md` covers:

- the threat model
- the `sandbox.json` reference and location
- the Trust rule's placement check
- stop + start to apply
- enabling closes existing terminals
- the nesting rule
- debugging with `log stream --predicate 'sender=="Sandbox"'`

It links to `docs/terminal-worker.md` and `docs/providers.md` rather than repeating them. `docs/terminal-worker.md` gains the protocol-6 adoption rule, and `docs/providers.md` gains the manifest declarations. Add a row to the CLAUDE.md docs table and a link from SECURITY.md. Delete this spec once `docs/sandbox.md` lands.

## Open risks

- `sandbox-exec` is deprecated by Apple. It still works, and Chrome, Claude Code and Codex use it.
- Untested:
  - the Claude SDK sandbox override against a settings-file sandbox (ship gate)
  - Codex permission settings overriding `sandbox_mode` (ship gate)
  - whether `connect()` to unix sockets under `$HOME` (1Password, gpg-agent) is subject to file-read rules
  - whether the desktop daemon (Electron as node) needs anything under `~/Library/Application Support/Paseo`
  - what privileges plugin client code has in the desktop renderer, which decides how serious the plugin gap is
- One `sandbox.json` for all homes: a dev home and the production home can't differ.
