# Upstream delta: v0.18.2 → v0.20.2

Recon for the next sync. Sources: local git objects and `CHANGELOG.md` at `v0.20.2`. No PR bodies fetched.

Baseline: `v0.18.2` = `7762ce063` (2026-11-30). Target: `v0.20.2` = `6d9c2f71d` (2026-12-08).
`upstream/main` tip at time of recon: `5375de160` (2026-12-09).

---

## 1. Releases crossed

| Tag              | Commit      | Date       | Commits since prev | Characterisation                                                                                                                                                                                                                                                       |
| ---------------- | ----------- | ---------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.18.2`        | `7762ce063` | 2026-11-30 | —                  | Baseline in this checkout                                                                                                                                                                                                                                              |
| `v0.19.0-beta.1` | `0697e1787` | 2026-12-02 | 162                | Beta cut of 0.19                                                                                                                                                                                                                                                       |
| `v0.19.0`        | `8c2c5d510` | 2026-12-03 | 39                 | **Feature release.** Host-side chat history, mid-chat provider switch, host-side message queue, service tunnels, Devices list, plugin approval prompt, CPU reductions. 2 Breaking entries. 148 PRs referenced.                                                         |
| `v0.19.1`        | `a9a803be5` | 2026-12-03 | 5                  | Patch: queue/steer semantics (default `steer`, fall back to `queue`)                                                                                                                                                                                                   |
| `v0.19.2`        | `47f784aaa` | 2026-12-05 | 8                  | Patch cluster: OpenCode/Codex skills, desktop image attachments                                                                                                                                                                                                        |
| `v0.19.3`        | `18371323b` | 2026-12-06 | 4                  | Patch: single fix (agents waking each other in a finish-notification loop)                                                                                                                                                                                             |
| `v0.20.0`        | `9859141ab` | 2026-12-07 | 213                | **Feature release.** LaTeX math on by default, workspace switcher, live daemon passwords, plugin keyboard shortcuts, frame compression + binary relay framing, startup perf (bundle −8 MiB), plugin `<AgentChat>`/`<HtmlFrame>`. 1 Breaking entry. 129 PRs referenced. |
| `v0.20.1`        | `ccec07271` | 2026-12-07 | 4                  | Patch: zod version mismatch broke Docker MCP tool listing                                                                                                                                                                                                              |
| `v0.20.2`        | `6d9c2f71d` | 2026-12-08 | 4                  | Patch: cross-provider agent creation blocked in supervised Claude modes                                                                                                                                                                                                |

Two feature releases (0.19.0, 0.20.0) with everything between them as patch clusters. No release is a pure revert or a protocol bump.

The commit column is pairwise (`prev..tag`) and sums to **439**, which is not the delta: 22 of those
commits left `v0.20.2`'s history when the 0.19 tags moved (`git merge-base --is-ancestor v0.19.2
v0.20.2` fails; `git rev-list --count v0.20.2..v0.19.2` = 15). The authoritative figure is
`git rev-list --count v0.18.2..v0.20.2` = **417**.

Per-tag churn:

```
v0.19.0:  1263 files, +109528 -19855
v0.19.2:    92 files,   +6678  -1053
v0.19.3:    38 files,   +1371    -93
v0.20.0:  1657 files, +130845 -18914
v0.20.1:    23 files,    +204   -131
v0.20.2:    30 files,    +623  -1215
```

## 2. Size

- Commits: **417**
- Files touched: **2551** (711 added, 46 deleted, 12 renamed)
- Lines: **+246,565 / −38,577** (285,142 lines of churn)
- `CHANGELOG.md` and `CHANGELOG.zh-CN.md` each +363; `package-lock.json` +255/−105.

Per package (files, insertions, deletions):

```
packages/app                              1433   +123680  -19086
packages/server                            512    +70437  -13348
packages/desktop                            80     +9253   -1934
packages/protocol                           57     +6777    -339
packages/react-native-enriched-markdown     62     +5915    -193
packages/client                             30     +4842    -273
packages/cli                                74     +4032    -406
packages/plugin                             21     +3728    -201
packages/website                            30     +2299    -739
plugins/omp-usage-source                     7     +2267      -0
public-docs/plugins                         12     +1696    -247
plugins/antigravity-provider                 5      +996      -7
plugins/claude-usage-source                  7      +931    -364
.github/workflows                           13      +793    -159
scripts/gpui.mjs                             1      +781      -0
scripts/ci-workflow.test.mjs                 1      +650     -16
plugin-examples/agent-chat                   6      +456      -0
plugin-examples/workspace-layout            10      +419      -0
```

By file type: 1656 `.ts`, 531 `.tsx`, 94 `.md`, 48 `.js`, 42 `.mjs`, 37 `.json`, 17 `.kt`, 9 `.rs`.

## 3. Breaking changes

Only two `### Breaking` sections exist between the tags (changelog line 27 = 0.20.0, line 209 = 0.19.0). No `### Removed` or `### Deprecated` sections in that range.

### B1 — Node.js ≥ 22.16.0 required (0.19.0, #11410)

Breaks: CLI and daemon refuse to run on older Node. Manifests it: root `package.json` gains
`"engines": { "node": ">=22.16.0" }`; `packages/cli/package.json` gains the same block.
Cost for us: the nix flake's node package must be ≥ 22.16 before the server or CLI can start. Pure build-config change, no code impact, but a sync that skips it produces a daemon that will not boot.

### B2 — Relay requires protected E2EE by default (0.19.0, #11864)

Breaks: relay connections mandate protected endpoint security; apps older than 0.13.0 cannot connect through the relay at all. `CURRENT_RELAY_PROTOCOL_VERSION` stays `"2"` (`packages/protocol/src/daemon-endpoints.ts:77`), so the break is policy, not wire format. Gate is `features.routedNetworkTunnel` (new) plus the existing `requireProtectedSecurity` flag documented in `docs/relay-endpoint-security.md`.
Cost for us: only if the fork ships a client predating 0.13.0 or has its own relay config. Our tree is 0.18.2-based, so no client-side action.

### B3 — Claude Code ≥ 2.1.326 required for MCP sessions (0.20.0, #11911)

Breaks: MCP credentials moved from launch arguments to stdin; older `claude` binaries are rejected outright. Not labelled a policy break but functionally one — no shim, no fallback.
Cost for us: machine provisioning. Every host running the daemon needs a new Claude CLI. Affects docs and any pinned CLI version in our environment config.

### Behaviour changes not labelled Breaking but that change user-visible semantics

- `*.localhost` service URLs **removed**; workspace services now open at `localhost:<port>` (0.19.0, #11490). Anything in our fork that constructs `*.localhost` links breaks.
- Worktrees without an explicit base branch now start from and compare against the remote-tracking default branch instead of the local branch (0.20.0, #12128).
- Archiving keeps a worktree with uncommitted changes unless removal is confirmed (0.19.0, #11430).
- `.worktreeinclude` no longer copies local files into worktrees for **fork** PRs (0.19.0, #11709, security).
- Loopback origin matching restricted to `localhost`, `127.0.0.1`, `::1` (0.19.0, #11686). Our dev setup uses `.dev/` home and possibly other host aliases — worth checking.

### COMPAT shims present at `v0.20.2`

258 files under `packages/` carry at least one `COMPAT(` marker. New tags introduced in this delta (i.e. shims we inherit):
`COMPAT(agentMessageQueue)` (`packages/app/src/agent-queue/model.ts:43`), `COMPAT(daemonToolsConfig)`, `COMPAT(pluginRegistryScorecards)`, `COMPAT(providerSwitching)`, `COMPAT(routedNetworkTunnel)`, `COMPAT(timelineRewindOperations)`, `COMPAT(workspaceScriptTunnels)`, `COMPAT(frameCodecs)`, `COMPAT(connectedClients)`, `COMPAT(daemonPasswordManagement)`.
Each corresponds 1:1 with a new `features.*` flag, so every breaking-capable surface above has a feature gate on the app side. The two hard breaks (B1 Node, B3 Claude CLI version) have **no** shim — they are version floors.

## 4. Protocol surface delta

`packages/protocol/src/messages.ts`: 8802 → 9207 lines, +424/−19.

### RPC names

Literal `type:` discriminants in `messages.ts`: **540 → 560**. **+20 added, 0 removed.**

Added:

```
agent.provider.switch.request            agent.provider.switch.response
agent.queue.promote.request              agent.queue.promote.response
agent.queue.withdraw.request             agent.queue.withdraw.response
agent.timeline.rewind
daemon.auth.password.set.request         daemon.auth.password.set.response
workspace.script.tunnel.open.request     workspace.script.tunnel.open.response
workspace.script.tunnel.close.request    workspace.script.tunnel.close.response
```

plus non-RPC discriminants `agent_message`, `agent_notification`, `not_fetched`, `provider_switch`, `queue`, `user`.

All six new request/response pairs use the dotted namespace + direction-suffix convention from `docs/rpc-namespacing.md`. No new flat RPC names.

### `server_info.features.*`

**126 → 136 flags. 10 added, 0 removed.**

```
agentMessageQueue        connectedClients          daemonPasswordManagement
daemonToolsConfig        frameCodecs               pluginRegistryScorecards
providerSwitching        routedNetworkTunnel       timelineRewindOperations
workspaceScriptTunnels
```

`daemonToolsConfig` is tagged `added in v0.18.2` and is absent from the 0.18.2 file — it landed after the tag was cut.

### Removed / narrowed schema fields

Only three field definitions disappear from `messages.ts`, and all three **widen**:

| v0.18.2                                                                           | v0.20.2                                                                                          | Verdict                                                                                    |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `WSHelloMessageSchema.clientType: z.enum(["mobile","browser","cli","mcp","hub"])` | `clientType: WSClientTypeSchema` (`packages/protocol/src/daemon-clients.ts:4`, same five values) | Refactor, not narrowed. Same object also gains optional `hostLink: z.boolean().optional()` |
| `WSHelloRejectedMessageSchema.reason: z.enum([...])`                              | `reason: z.string().min(1)` + exported `KNOWN_HELLO_REJECTED_REASONS`                            | Widened (enum → open string)                                                               |
| `WSHelloRejectedMessageSchema.accepts: z.array(z.literal("password"))`            | `accepts: z.array(z.string().min(1)).optional()`                                                 | Widened, and now optional                                                                  |

`WSHelloRejectedMessageSchema` also gains optional `message: z.string().optional()`.

New module-level validation coverage: `packages/protocol/tests/validation/evolvability.test.ts` (+217), `ws-outbound.test.ts` (+85), and `packages/protocol/src/messages.wire-compat.test.ts`.

New transport surface, additive: `frame-transport.ts`, `node-frame-codec.ts`, `web-frame-codec.ts` (+152), `chunked-transport.ts`, `binary-frames/` (demux, diff, file-transfer, host-route, plugin, terminal). `CURRENT_RELAY_PROTOCOL_VERSION` unchanged at `"2"`.

**Protocol contract verdict: holds.** 20 additive RPCs, 10 additive feature flags, three field changes all in the widening direction, zero narrowed or removed fields, zero removed RPC names, no protocol version bump. An old client can still parse a new daemon and vice versa.

## 5. New subsystems and packages

No new directory under `packages/` — the package list is unchanged (`app cli client desktop expo-two-way-audio highlight plugin protocol react-native-enriched-markdown relay server website workflows`).

- **`packages/app/gpui/` — new, 69 files, +20,773 lines.** Rust/GPUI desktop renderer: `desktop/build.rs`, `desktop/src/main.rs`, `desktop/src/services.rs`, `desktop/examples/markdown_bench.rs`, plus TS tests and a websocket regression fixture. Driven by new root scripts `gpui:install`, `gpui:bundle`, `build:gpui`, `dev:gpui` (`scripts/gpui.mjs`, +781).
- **`packages/react-native-enriched-markdown/desktop/` — new Rust renderer**, 13 files, +5,063 (`src/render.rs`, `layout.rs`, `model.rs`, `interaction.rs`, `lib.rs`).
- **`packages/app/modules/paseo-compression` — new native module** (Android gradle target `:paseo-compression` in `packages/app/package.json` `test:android`). Backs the 0.20.0 frame-compression work.
- **`plugins/omp-usage-source` — new plugin**, 7 files, +2,267. The only new plugin; `plugins/` gained no other directory.
- **`packages/website`** gains light/dark theming and a docs/product split in the unreleased tail, +2,299/−739 within the tagged range.
- **`CHANGELOG.zh-CN.md`** is a new 363-line file (localised changelog), and `fastlane/metadata` gains 28 files (store listing).

### npm dependency delta

`packages/server/package.json`: **all runtime deps converted from `^` ranges to exact pins** (#12113). `express ^4.18.2 → 4.22.1`, `dotenv ^17.2.3 → 17.3.1`, and the rest pinned to the lockfile version. New dep: `@silvia-odwyer/photon-node 0.3.4`. New `repository` block.

`packages/cli/package.json`: same pinning (`zod ^4.4.3 → 4.4.3`, `ws ^8.14.2 → 8.20.0`, etc.), new `engines.node >=22.16.0`, new `repository` block.

`packages/app/package.json`: new dep `katex ^0.16.47`; `expo.enableMath` flips `false → true`; new scripts `check:web-size`, `generate:lucide-icon-names`, `test:e2e:agent-update-cost`; `deploy:web` now gated on the bundle-size check.

Root `package.json`: new dev dep `lockfile-lint 5.1.1`; `build:desktop` now runs `scripts/precompress-assets.mjs` over the export; `release:ship` no longer chains `release:publish`; new `engines.node >=22.16.0`.

`packages/desktop/package.json`: no diff within the tagged range.

## 6. Danger list

Two bases, because they disagree by an order of magnitude and the choice changes the answer.

**Basis A — the brief's definition** (`git diff --name-only main v0.18.2`): `main` diverges from `v0.18.2` on **2477 files / 290,306 lines** (227 fork commits; merge-base `cdd7800fed`). Intersected with the 2551-file delta → **961 overlapping files (954 with numstat)**. Those carry **110,780 of the 285,142 upstream-churn lines (39%)**.

Top 20 by upstream churn — `(upstream churn, fork churn on main, path)`:

```
3651   1376  packages/server/src/server/agent/agent-manager.ts
2953   3012  packages/server/src/server/agent/agent-manager.test.ts
2154   1242  packages/server/src/server/agent/agent-messages/delivery.test.ts
1880     31  packages/app/src/keyboard/keyboard-shortcuts.ts
1451   1310  packages/app/src/runtime/host-runtime.test.ts
1436   1745  packages/plugin/src/server/acp.test.ts
1358    768  packages/server/src/server/agent/agent-messages/delivery.ts
1300   1371  packages/server/src/server/session.ts
1200    311  packages/server/src/server/agent/finish-subscriptions/finish-subscriptions.test.ts
1082     63  packages/app/src/composer/index.tsx
1041    334  packages/app/src/screens/workspace/workspace-screen.tsx
1017    447  packages/server/src/server/plugins/usage-sources/index.ts
1002     12  packages/app/src/hosts/add-host/internal/add-host-modal.tsx
 984   1037  packages/server/src/server/plugins/usage-sources/index.test.ts
 976     45  packages/app/src/plugins/gallery/plugin-page.tsx
 938   1092  packages/client/src/daemon-client.test.ts
 936    446  packages/server/src/server/websocket-server.ts
 893    578  public-docs/plugins/reference.md
 888    649  packages/server/src/server/session.test.ts
 859   8543  packages/client/src/daemon-client-core.ts
```

**Basis B — the operative branch.** `sync/0.18.2` (`69c0ebdb1`) diverges from `v0.18.2` on only **548 files / +20,027 −30,811**, and only **2089 files** separate `main` from `sync/0.18.2`. On this basis the overlap is **241 files**, and the ranking shifts: the clients stop mattering and the server agent stack dominates.

> Both numbers move with the head, which is now `e5d8b4b1e`: **558 files** divergent and **248** contested there, so 2,303 delta files are clean rather than 2,310. `69c0ebdb1` is where this section was measured; use 558/248/2,303 for the branch as it stands (`bash upstream-sync-0.20-manifest/generate.sh`).

```
3651    585  packages/server/src/server/agent/agent-manager.ts
2953   1691  packages/server/src/server/agent/agent-manager.test.ts
2154   1238  packages/server/src/server/agent/agent-messages/delivery.test.ts
1880     31  packages/app/src/keyboard/keyboard-shortcuts.ts
1358    732  packages/server/src/server/agent/agent-messages/delivery.ts
1300    505  packages/server/src/server/session.ts
1082     23  packages/app/src/composer/index.tsx
1041     90  packages/app/src/screens/workspace/workspace-screen.tsx
 936    109  packages/server/src/server/websocket-server.ts
 893    578  public-docs/plugins/reference.md
 859     43  packages/client/src/daemon-client-core.ts
 805    264  packages/app/src/components/message.tsx
 783    565  packages/server/src/server/agent/providers/codex-app-server-agent.test.ts
 746    431  public-docs/plugins/reference.zh-CN.md
 701   1033  packages/server/src/server/agent/mcp-server.test.ts
```

Two files deserve separate mention regardless of basis:

- `packages/client/src/daemon-client-core.ts` — upstream rewrote 859 lines; our fork rewrote **8,543**. This is a genuine rewrite-versus-rewrite collision, not a merge.
- `packages/app/src/keyboard/keyboard-shortcuts.ts` — upstream +1,880 (plugin shortcuts + Command Center sub-lists) against 31 lines of fork churn. The file **does not exist at `v0.20.2`**: the action model moved to `core-actions/internal/` (`bindings.ts`, `sections.ts`, `actions.ts`) behind a rewritten `keyboard/` tree, so the fork's 31 lines are four separate re-homes rather than a re-apply (see `upstream-sync-0.20-plan.md` §4.5).

**Ancestry note.** `v0.18.2` is **not** an ancestor of `sync/0.18.2`: 653 upstream commits are missing from the sync branch and it carries **248** fork commits of its own (`git rev-list --count v0.18.2..HEAD` at `e5d8b4b1e`; an earlier draft of this note read 237, measured at an older head). Prior syncs were squash/replay, not merges. The next one will be too — `git merge v0.20.2` is not available as a strategy.

## 7. What is cheap

Measured against `main` (the brief's basis):

- **1590 of 2551 delta files (62%) are byte-identical** in our tree to `v0.18.2` and will take the upstream change cleanly.

Measured against `sync/0.18.2` (the branch that will actually do the work):

- **2,303 of 2,551 delta files (90%) are byte-identical** to `v0.18.2` at `e5d8b4b1e` — clean apply. (At `69c0ebdb1`: 2,310 and 91%.)
- **248 files** are the real work at `e5d8b4b1e` (241 at `69c0ebdb1`).

The gap between 62% and 90% is the point: `main` is a 290k-line divergence from the sync base, but the sync branch is only 558 files / ~51k lines away from `v0.18.2` at `e5d8b4b1e`. Cost should be estimated on the sync branch, not on `main`.

## 8. Unreleased tail (`v0.20.2..upstream/main`)

**83 commits.** Mixed, leaning features.

Security / correctness fixes:

- `6c7b2ae12` bind `/mcp/agents` callers with per-agent capability tokens (#12599)
- `ca3dd34d3` hold parent permission notices while a plugin can answer them (#12625)
- `91a0e0c49` fix Codex interrupt protocol, escalate second Stop to process kill (#12505)
- `1a50483a8` route Paseo tools through OpenCode v2 permission checks (#12447)
- `68f2ec9a8` structured error codes for failed agent creation (#12485)

Features:

- `39d771230` preapprove tools or refuse prompts on every agent provider (#12531)
- `879f0391e` fold the sidebar into Pinned / Workspaces / Archived, ungrouped arrangement (#12255)
- `39340edf8` bounded, queryable MCP workspace and agent discovery (#12224)
- `a433a6ebb` plugin `client.addChatFooterItem` (#12336); `6d068ad56` plugin notifications in agent tools (#12587); `c21a12a18` subscription handlers return cleanup (#12585)
- `3a007968a` **Remove the History page** (#12583) — a deletion, not a feature
- `db2098a65` / `c107054f3` / `4410b0515` / `2da61477c` heartbeat and waiting-state UI (#12611, #12654, #12252, #12569)
- `172e3482c`, `f6dce26d5`, `0c7039ad2` website restructure (#12520, #12522, #12513)
- `e6e678202` retire `paseo-loop` skills (#12475)

Batch structure: website/UI polish, plugin API growth, and a permission-model tightening (`#12599`, `#12531`). No new Breaking entries, no protocol removals visible in the commit subjects. Nothing here looks like a hotfix that we must wait for before syncing to v0.20.2; it reads as another feature increment with a second wave of sidebar/heartbeat UI on top of 0.20.0.

## 9. Recommendation

**Sync to `v0.20.2` now. Target the tag, not `upstream/main`** — the 83 unreleased commits are unbudgeted churn with no changelog entry and no fixed point.

Three things make it urgent:

1. **The cost is still small and it is measured on the right branch.** `sync/0.18.2` is 558 files from `v0.18.2` at `e5d8b4b1e`; 2,303 of 2,551 delta files apply byte-clean. That ~90% clean-apply rate is a wasting asset — every fork feature added before the sync converts a cheap file into an overlap file. Only 248 files are real work today.
2. **0.19.0 changed where state lives, and our divergence compounds against it.** Host-side chat history, host-side message queue, and mid-chat provider switching (#11410, #11424, #11566, #11740) move persistence into the daemon under the file-based JSON model with no migrations (`docs/data-model.md`). The longer the fork carries its own `session.ts` / `agent-manager.ts` / `delivery.ts` divergence, the more fork-authored state has to be reconciled against a persistence layer that did not exist at 0.18.2. Those three files are already top-3 on the danger list.
3. **Two version floors need work anyway, independent of feature work.** Node ≥ 22.16.0 (0.19.0) and Claude Code ≥ 2.1.326 (0.20.0) are hard rejections with no shim. They land in the nix flake and in host provisioning whether we sync this month or next, and they block nothing else once done.

Two reasons to hesitate, both weak:

- The unreleased tail adds a schema-affecting security change (`#12599` per-agent capability tokens) and removes the History page. Syncing to v0.20.2 means syncing again soon for those. That is a second sync against a ~90%-clean tree, not a blocker — and that rate is unmeasured for the 83-commit tail (`upstream-sync-0.20-plan.md` §8).
- The `main`-basis danger list looks catastrophic (961 overlap files, 290k fork churn). It is not the number that governs. Re-run the estimate on `sync/0.18.2`.

The one thing to decide before starting: **ancestry.** `v0.18.2` is not an ancestor of `sync/0.18.2`, so this is a third replay, not a merge. If the sync is going to stay a replay forever, the danger list above is a permanent tax that grows with every fork commit. Establishing ancestry (land upstream history, replay fork work as a small patch series) costs more up front and stops the tax from compounding.

---

### Caveats on this report

- The brief specified `main` as the fork baseline; `main` and `sync/0.18.2` differ by 2,089 files. Both bases are reported. Sections 6 and 7 are the ones affected.
- The `features.*` flag count and RPC count come from a regex over `messages.ts` (`z.literal("…")` and top-level key extraction on the `features` object). Both are directional, not exhaustive — `features` sub-objects nested more than two levels deep are not counted.
- Breaking-change extraction is changelog-driven. A behavioural break with no changelog entry would be missed; the `.localhost` service-URL removal and the worktree base-branch change were caught only because they are mentioned in passing under `Improved` / `Changed`.
- Nothing here was verified by building or running anything. All numbers are `git diff`/`git log` output.
