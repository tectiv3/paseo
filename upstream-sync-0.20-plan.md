# Sync plan — `sync/0.18.2` → `v0.20.2`

Companion to `upstream-sync-plan.md` (the 0.17.4 sync) and `upstream-changes-since-0.18.2.md` (the
recon). Every number here was measured on 2026-12-09 against the current branch, not `main`.

## 0. What we are taking

|                  |                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------ |
| Target           | tag **`v0.20.2`**                                                                    |
| Base             | current `sync/0.18.2` (v0.18.2 content + fork divergence + W13's three fixes)        |
| Delta            | **417 commits, 2,551 files, +246,565 / −38,577** (711 added, 46 deleted, 12 renamed) |
| Releases crossed | v0.19.0, v0.19.1–v0.19.3, v0.20.0, v0.20.1, v0.20.2                                  |

**The apply cost, measured on this branch rather than on `main`:**

| class                            | files           | job                                                                                                |
| -------------------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| byte-identical to `v0.18.2` here | **2,303 (90%)** | `git checkout v0.20.2 --` — no judgement                                                           |
| contested (we diverge)           | **248**         | real merge: app 108, server 93, docs 10, client 3, cli 3, protocol 2, plugin 2, desktop 2, misc 25 |

Estimating from `main` instead would say 961 contested files. That is a 4× overestimate; `main` carries
divergence this branch already reconciled.

## 1. Hard floors — already satisfied, but they belong to hosts, not to the merge

| floor                         | introduced | our state                                                                                                                   |
| ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| Node ≥ 22.16.0                | 0.19.0     | casa 22.23.5 (nix), kefir 26.13.0, utgard 24.21.0 — all pass                                                                |
| Claude Code ≥ 2.1.326         | 0.20.0     | utgard 2.1.339 — passes. **Verify on casa and kefir before deploying**, it is a provider-binary requirement, not a code one |
| Relay requires protected E2EE | 0.19.0     | policy; blocks clients < 0.13.0. Only matters if the relay is used                                                          |

Behaviour changes that are **not** labelled Breaking but change semantics:
`*.localhost` service URLs removed (now `localhost:<port>`), worktree default base becomes the
remote-tracking branch, loopback origins restricted to `localhost`/`127.0.0.1`/`::1`.

## 2. Waves

Serial throughout. One wave = one commit series = one set of gates. Nothing runs concurrently in the
same checkout — that mistake cost a build and a verification run already.

| wave     | scope                                                                                                                                   | gate                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **W20a** | the 2,303 clean files: `xargs -a /tmp/clean.txt -n 100 git checkout v0.20.2 --`, plus the 46 deletions whose files have no fork history | applies clean; typecheck may be red by design — record the first 10 errors |
| **W20b** | foundation: `packages/protocol` (2), `packages/plugin` (2), `packages/client` (3) — these are what everything else compiles against     | those packages' errors reach zero                                          |
| **W20c** | `packages/server` (93) — includes 0.19's state move: host-side chat history, host-side message queue, mid-chat provider switching       | `packages/server` typechecks clean                                         |
| **W20d** | `packages/app` (108) — the largest contested set, includes `keyboard-shortcuts.ts`                                                      | repo-wide typecheck 0                                                      |
| **W20e** | the tail: cli 3, desktop 2, public-docs 10, skills, `scripts/postinstall-patches.mjs`                                                   | repo-wide lint 0                                                           |
| **W20f** | versions → 0.20.2 across 13 workspaces, regenerate lockfile, regenerate `nix/npm-deps.hash` (`./scripts/update-nix.sh`, ~8 min)         | four gates green                                                           |
| **W20g** | desktop rebuild, then runtime verification                                                                                              | see §4                                                                     |

## 3. Where the merge will actually hurt

`agent-manager.ts` is 3,651 upstream lines against 1,376 of ours, and 0.19 deliberately moved
persistence _into_ the daemon: host-side chat history, host-side message queue, mid-chat provider
switching, all on the file-based JSON model with no migrations (`docs/data-model.md`). Our fork's
divergence sits on exactly those three files — `agent-manager.ts`, `session.ts`, `delivery.ts` — so
this wave is a design reconciliation, not a textual one.

Also contested and fork-owned: `keyboard-shortcuts.ts` (upstream 1,880 lines; our churn 31 — cheap,
take theirs), `host-runtime.test.ts`, `delivery.test.ts`, `agent-manager.test.ts`.

**W13 overlap**: the branch already contains `257562197`, `66b57ed3b`, `753947a11`. The delta carries
them too, so where W20a/W20c touch those files the resolution is "take upstream" — same content,
different provenance. Expect empty-ish hunks there, not conflicts.

## 4. Verification — the part both earlier syncs skipped

Compile gates are not evidence that anything works. Each of these is a thing this session found broken
**after** every gate was green:

| check                                         | how                                                                                                                                            | why it matters                                                                       |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Fork-only modules still have live importers   | for every `*-disabled.ts` / fork-only export, `grep -rn <symbol> packages/ \| wc -l` > 1                                                       | the updater guard lost its importers and silently re-enabled auto-update             |
| Workspace package linked, not a registry copy | `node -e "console.log(require.resolve('react-native-enriched-markdown/package.json',{paths:['./packages/app']}))"` resolves inside `packages/` | a stale nightly pin produced 11 type errors and compiled against the wrong API       |
| Web/desktop shell renders                     | build the web UI, load `/`, assert no error boundary and no page errors                                                                        | `useWindowSafeAreaInsets` crashed the whole sessions shell while typecheck was green |
| Shortcut overrides survive                    | read `@paseo:keyboard-shortcut-overrides` before and after; binding ids must not lose entries (`comm -23 old new`)                             | ids have been stable since v0.15.2; a dropped id silently orphans a user's binding   |
| Agent send survives a slow start              | send while a turn runs; expect no `send_agent_message_request` timeout                                                                         | this is #11533/#11547, the bug W13 fixed                                             |
| Provider update inside the sandbox            | run an update on a sandboxed host                                                                                                              | `provider.installation.update()` runs an installer with no deadline                  |

## 5. Landing

Same shape as last time, which worked:

1. merge `sync/0.18.2` (renamed to `sync/0.20.2`) into `main` with `--no-ff`, no ancestry claim while
   the tree still lacks upstream files;
2. push `casa`, `npm ci` (lockfile changes), `build:server`, restart, then the discriminating checks
   (`daemonVersion` now reads `0.20.2`, so it finally distinguishes builds);
3. kefir: `git fetch origin && git rebase origin/main`, `npm ci`, `build:server`,
   `launchctl kickstart -k gui/502/sh.paseo.daemon` — build and restart adjacent, `level:50` checked
   across the window, because `KeepAlive` turns a stray kill into a silent relaunch;
4. rollback refs: tag `pre-upstream-sync-0.17.4` and `main` before the merge.

## 6. Out of scope

- `v0.20.2..upstream/main` — the unreleased tail adds per-agent capability tokens (schema-affecting)
  and removes the History page. Second sync, against a now-91%-clean tree.
- Any fork feature work. This branch is for syncing only.
