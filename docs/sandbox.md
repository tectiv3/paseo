# Seatbelt sandbox

macOS only. The whole daemon process tree (supervisor, daemon worker, terminal worker, agents, terminals, workspace scripts, server plugins) runs under one `sandbox-exec` profile built from `~/.config/paseo/sandbox.json`. The sandbox is off unless that file says `"enabled": true`.

- Reads under `$HOME` are denied except an allowlist.
- Writes are denied everywhere except an allowlist. A project root outside `$HOME` goes in `write`.
- No sandboxed process can change the config.

## Threat model

Protects against an agent, or code it runs, reading files under `$HOME` outside the allowlist (`~/.ssh`, `~/.aws`, browser profiles, mail), writing outside the allowlist, and changing the sandbox config.

Does not protect against any of the following:

- **Network:** fully allowed, so anything readable can leave the machine.
- **Escapes `(allow default)` leaves open:** `launchctl submit`, `open` / LaunchServices, `osascript` driving Terminal, connecting to unsandboxed sockets (a tmux server in `/private/tmp`, `SSH_AUTH_SOCK`, so the SSH agent still signs), and mach services including the Keychain.
- **Code planted in allowed dirs that runs later outside the sandbox.** Every allowed dir is fully writable: agent config (`~/.claude/settings.json` hooks, `~/.claude.json` `mcpServers`, `~/.codex/config.toml`, OpenCode plugins), `~/.agents/skills`, `$PASEO_HOME` (including `config.json` and `plugins/`), `.git/hooks` and `.git/config` in allowed repos, shared caches (`~/.npm/_npx`, `~/.cache`, `~/Library/Caches`), and anything under `~/code` you later run outside Paseo. An agent can also move `$PASEO_HOME` away and disrupt Paseo.
- **Unsandboxed Paseo components that act on agent input:** the desktop app runs plugin client code from `$PASEO_HOME/plugins` and from directory sources in `config.json`, both agent-writable, unsandboxed after the next reload. Audited: `openExternal` only accepts http(s) URLs; browser upload copies the file from a verified inode first, so a symlink cannot leak files; open-in-editor is user-initiated but launches your editor, unsandboxed, on a workspace the agent wrote, so workspace tasks and extensions run under that editor's own trust prompt.
- **Entry names:** names in `$HOME` and in each ancestor of an allowed path are listable. Contents are not.

Prefer toolchain dirs (`~/.bun`, `~/.cargo`, `~/Library/pnpm`) in `read`, not `write`, unless agents must install into them.

## Config: `$XDG_CONFIG_HOME/paseo/sandbox.json`

One file for every Paseo home on the machine. It sits outside `$PASEO_HOME` so an agent cannot edit it. Edit it from a shell outside Paseo: `paseo daemon sandbox show|edit`. The app shows the state and the allowlists read-only in the host's Agents settings (`daemon.get_status.response.sandbox`, gated on the `sandboxStatus` feature); it never writes the file, because anything that could would hand agents a way to widen their own access.

| Field           | Default | Meaning                                                                                                        |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| `enabled`       | `false` | Launch the daemon under `sandbox-exec`. A missing file means `false`; a broken one is an error, never `false`. |
| `write`         | `[]`    | Read and write (directory = `subpath`, file = `literal`).                                                      |
| `read`          | `[]`    | Read-only: shell rc files, toolchains, `~/.ssh` or `~/.config/gh` if you accept agents reading them.           |
| `deny`          | `[]`    | Deny read and write. Emitted after every allow, so it always wins.                                             |
| `allowKeychain` | `true`  | File access to `~/Library/Keychains` and `/Library/Keychains`. Mach access stays open.                         |

Paths must be absolute or start with `~/`. Only the entry's own realpath is granted, so a symlink inside an allowed directory that points elsewhere (home-manager `~/.config/*` files are the common case) needs its target allowed separately. A shell prints `operation not permitted` for rc files not in `read`; add `~/.zshrc`, `~/.zshenv`, `~/.config/fish` and the like.

## Rules that are not obvious from the code

- **Trust rule.** The profile is a function of three inputs agents cannot write: the config file, the launcher's own environment (`HOME`, `PASEO_HOME`, `PATH`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `OPENCODE_CONFIG_DIR`, `XDG_*`), and constants in code. Nothing comes from `$PASEO_HOME/config.json`, which agents can write. The launcher refuses to start if the config file or any parent directory sits inside a `write` root, a built-in read+write dir or `$PASEO_HOME`: Seatbelt checks a rename against the renamed directory's own path, so a writable parent would let an agent move the folder and replace the file.
- **Apply with stop + start.** `paseo daemon restart` respawns only the worker, which inherits the running profile. `start`, `restart` and `status` compare the running instance's sandbox hash (from the pid lock, advisory since agents can write it) with the one `sandbox.json` would produce and warn on a difference. The hash covers the normalized config and a profile-format version, not the generated text, which depends on `PATH` and the filesystem.
- **Failure never falls back.** An unparsable config, a missing `sandbox-exec`, an unsafe config location or a profile the preflight rejects stops the start with `SANDBOX_CONFIG_INVALID`, `SANDBOX_UNAVAILABLE`, `SANDBOX_CONFIG_UNSAFE` or `SANDBOX_PROFILE_INVALID`.
- **No nesting.** `sandbox-exec` cannot nest, so starting a sandboxed daemon from inside a Paseo terminal fails with `Operation not permitted`. That includes `npm run dev`.
- **Provider state.** Each built-in provider's state dirs and binary install dirs come from `packages/server/src/sandbox/provider-sandbox-paths.ts` (see [providers.md](providers.md#sandbox-declarations)). A provider binary found inside a writable directory is ignored with a warning, because an agent could replace it. Custom provider commands are never granted; add them to `read`. Cursor, kimi, kiro and trae have no declaration.
- **Agent sandboxes are turned off.** Codex and Claude Code sandbox with Seatbelt too, which cannot nest, so every command would fail with `sandbox_apply: Operation not permitted`. Under the sandbox the daemon starts Codex with `-c sandbox_mode="danger-full-access"` (also forced in thread and turn requests; approvals are untouched) and passes Claude `sandbox: { enabled: false }` in the flag settings, which outrank user, project and local settings files. Codex's `read-only` mode is rejected. Codex mode labels still describe Codex's own sandbox.
- **No `/bin/ps` or `/usr/bin/top`.** Both are setuid root, and `sandbox-exec` refuses to exec setuid binaries even under `(allow default)`; a copy is killed by code signing. The launcher therefore reconciles `$PASEO_HOME/bin/ps` on every start (a symlink to `packages/server/native/paseo-ps`, or a shell wrapper where symlinks fail) and prepends that directory to `PATH` for every process under the sandbox: agents, terminals, workspace scripts, plugins. It answers bare `ps`, `ps aux`, `ps -ax`, `ps -A`, `ps -ef`, `ps -p <pids>`, `ps -o <columns>` for `pid ppid uid user pgid stat state tty tt time lstart start command comm args rss vsz %cpu %mem`, `ps -u <user>` and `ps -U <user>`. Any other argument exits 2 with a line pointing at `pgrep -fl`, `lsof` and `sysctl`.
  Fidelity stops where `kinfo_proc` stops: CPU time, `%cpu`, `%mem`, RSS and VSZ read `0`, because only `proc_pidinfo` carries them and it cannot see other users' processes; `STAT` comes from `p_stat`, so `I` and `U` never appear; `COMMAND` is empty for a process owned by another user, since reading argv across uids is what the setuid binary was for. Rows sort by `tty` then pid like `ps`, except on the daemon's table query, which keeps kernel order because that output is compared byte-for-byte. `npm run build:server` compiles the helper with `clang`, and the launcher refuses to start without it.
  The daemon's own process-identity queries (terminal worker identity, the managed-process ledger) never resolve `ps` through `PATH`: they run the helper at the absolute `PASEO_PS_HELPER`, because `$PASEO_HOME` is agent-writable and a PATH-resolved answer there would let an agent forge its own identity. `top` has no stand-in; use `pgrep -fl <pattern>`, `lsof`, or `sysctl`. Anything that needs another setuid binary fails the same way.
- **Terminal workers.** See [terminal-worker.md](terminal-worker.md#protocol-versions). A sandboxed daemon closes every worker it cannot show to be sandboxed, so enabling the sandbox closes existing terminals.

## Debugging

- Denials: `log stream --predicate 'sender=="Sandbox"'`.
- The profile a start would use: build it with `prepareSandboxLaunch` (`packages/server/src/sandbox/launch.ts`) and read `args[1]`.
- A start that fails prints the tail of `$PASEO_HOME/daemon.log`.
- **The macOS `dmg` target cannot run under the sandbox.** `hdiutil create` fails there with `Operation not permitted`, so `npm run build:desktop` dies after packing the app. `npm run build:desktop:app` narrows electron-builder to the `dir` target and completes; build outside the sandbox when you need the disk image. See [development.md](development.md#packaged-desktop-build).

## Tests

`seatbelt-profile.macos.test.ts` runs the real `/usr/bin/sandbox-exec` against a throwaway home and is skipped off darwin and when already sandboxed. It is in the macOS CI job's file list.
