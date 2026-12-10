# Sync plan — `sync/0.18.2` → `v0.20.2`

Companion to `upstream-sync-plan.md` (the 0.17.4 sync, whose build/type/lint/test gates this
restores) and `upstream-changes-since-0.18.2.md` (the recon). Every figure below was measured on
`sync/0.18.2` at `e5d8b4b1e` with the command printed next to it in §11. Figures with no command are
estimates and say so.

Revision note: round 1 of review found three defects that broke W20a as written (deleted paths inside
the clean manifest, unhandled renames, no lockfile ordering), two dropped gates, and twelve
overconfident claims. The manifest is now a committed artifact (§2), the waves are re-cut (§3), and
§11 records which earlier numbers were wrong and why.

Round 2 found the manifest sound and the commands that consume it defective: `xargs -a` does not exist
in BSD userland, W20a's gate described output `git checkout` cannot produce, W20i's version gate could
never pass, §4.3's importer sweep could never fail, two fork features would land with no visible label
and no test coverage, and 67 test files had two owning waves. §3 now assigns every contested path to
exactly one wave, and every command in this plan was run on this machine (BSD `xargs`; `bash` on `PATH`
is GNU 5.3.15, `/bin/bash` is 3.2.57) before it was written down.

Round 3 closed seven gate-level defects: one path with two owning waves, a vitest gate whose unquoted
`**` read 1 of 16 keyboard files, an i18n sentence that assumed a key removal nothing
automates, a "port as-is" instruction that does not compile against upstream's helper, a postinstall
threshold that cannot fail, a §5.6 injection the harness does not have, and a `resolutions.tsv` this
plan consumed but never created. §4.1 now owns the file and each wave asserts its own rows.

Round 4 found two gates that could not do their job and six smaller defects. §5.6's 120 000 ms sat on
the closed upper edge of the **failing** band, so a check with the fix in place could never pass; it now
measures 90 000 ms against 59 000 ms and against the pre-fix worktree. §5.9 named ten of the sixteen
entries the post-merge script configures, so six could go missing while the gate reported success; all
sixteen are named. §4.5.2's under-run detector described a count the command it prints cannot produce,
`bash` on `PATH` is 5.3.15 rather than the 3.2.57 the previous revision cited, the knip and
shortcut-id baselines belonged to no wave, W20d's harness gate had no threshold, and each wave's
`resolutions.tsv` gate counted rows instead of comparing them. §3's version parenthetical said twelve
`packages/*` where there are thirteen. The wave assignment is now
`upstream-sync-0.20-manifest/wave.awk`, so every ledger gate compares against one rule.

Round 5 found three gates that could not do their job and one control nobody could run: §6's audit
would reject the four `core-actions/internal/` paths this plan itself diverges from `v0.20.2`, and §5.5
thresholded on a `daemon.log` the harness does not write, §5.1's knip diff was blind to a module whose
only consumer is its own test, and §5.6's pre-fix row presupposed a driver that does not exist at
`753947a11^`. §6 now names those four paths as a fifth category, §5.5 captures the logger stream from a
built pre-sync client, §5.1 adds a non-test importer count, and §5.6 copies one daemon-level driver into
the worktree. W20f's gate now matches its sections case, the 0.17.4 list is cited as the four-gate
subset it is, `wave.awk` gains a `core-actions/` rule, and W20h's scope drops the gitignored generated
output.

Round 6 replaced one gate half that no file in the tree could assert and closed five smaller
defects. W20d's error-record half is deleted: the fault it named cannot produce a record — the
host-allowlist middleware returns `res.status(403).json({ error: "Invalid Host header" })` and logs
nothing (`bootstrap.ts:824` at `v0.20.2`, `:757` at HEAD) — and the in-process harness has no
capturing logger, so `0 records at level >= 50` had nothing to distinguish it from a logger that was
never wired. §5.5's `records`/`clientErrors` pair became the only log artifact, and it carried a
detector probe so the empty reading meant something — round 7 replaced the client half (below).
`agent-send-slow-start.test.ts` belongs to W20d, whose gate runs it, which makes both of §6's added
gate drivers owned and run by the wave that adds them. W20h checks `git ls-files` over a gitignored
directory instead of `git status`. §4.5.1 restores the two `formatShortcut` renders W20f's gate
already demanded, W20i re-runs the lockfile check rather than a version bump that landed in
W20a/W20b, and §5.1 states which of its two halves can fail closed.

Round 7 found the round-6 replacement proofing half its own gate and two structural defects. §5.5's
client detector was wired to `error`, a level the 0.18.2 client never uses for a validation failure: it
logs those at `warn` (`daemon-client-core.ts:7799`), the same level as the `Skipped message elements…`
warn a correct 0.20.2 daemon produces, so a level-wide rule fails a passing run. The detector is now a
message-scoped filter over all four captured levels, and each half carries a probe that fires when its
wiring breaks: a `Failed to download file` record the daemon itself emits, and a
`DaemonClientTransition` record the client emits. W20g's 9 Playwright specs had no runner — vitest
excludes `e2e/**` — so gate 4b names one and its prerequisites, and §3 records that only 2 of W20e's 4
`e2e/support/helpers` files are ever executed by it. The Corrections table had a 4-cell delimiter
against a 2-cell header and one row's `||` inside a code span split it into four cells, so the table
rendered as literal paragraphs; both are fixed, and every table in the plan was re-checked cell by cell.
W20d's red-test clause is labelled a diagnostic, §6 step 3's `level >= 50` count shares a threshold with
the pre-restart window, and W20a's knip baseline is a shape test rather than `test -s`.

Round 8 found §5.5 clearing both captures across the window its detectors exist for, and a handshake
sentence that attributed the failure to the wrong mechanism. Neither array is cleared now: `records` is
gated over the slice taken before `connect()`, both probe messages are excluded by name, and a rejected
handshake is recorded as a warn that is printed rather than gated, surfacing as `connect()` never
resolving. Both `/tmp` worktrees gained a `rev-parse HEAD` assertion, the daemon-log copy moved into the
restart step it depends on, and the old-client driver loads its artifact by a computed specifier.

## 0. What we are taking

|                  |                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Target           | tag **`v0.20.2`** (`4174308e4`)                                                                      |
| Base             | `sync/0.18.2` at `e5d8b4b1e` (v0.18.2 content + fork divergence + W13's three fixes)                 |
| Delta            | **417 commits, 2,551 entries / 2,563 paths, +246,565 / −38,577** (711 added, 46 deleted, 12 renamed) |
| Releases crossed | v0.19.0, v0.19.1–v0.19.3, v0.20.0, v0.20.1, v0.20.2                                                  |
| Branches         | work stays on `sync/0.18.2` until §6; `main` stays deployable to casa for the whole job              |

Split by what the merge does with each path (§2 has the generator and the invariants):

| class                                 | paths | job                                                               |
| ------------------------------------- | ----- | ----------------------------------------------------------------- |
| clean — checkout from `v0.20.2`       | 2265  | `git checkout v0.20.2 --`                                         |
| delete                                | 50    | 38 upstream deletions the fork never touched + 12 rename sources  |
| contested                             | 248   | real merge, ledger in `upstream-sync-0.20-manifest/contested.tsv` |
| of which upstream deletes a fork file | 8     | the fork feature in the file has to be re-homed first (§4.2)      |

## 1. Hard floors — host requirements, not merge work

| floor                         | introduced | declared in                            | check                                             | state                                                                                                                    |
| ----------------------------- | ---------- | -------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Node ≥ 22.16.0                | 0.19.0     | root + `packages/cli` `engines`        | `nix shell nixpkgs#nodejs_22 -c node -v` per host | **not recorded** — the pinned binary has not been run; `node -v` on utgard today is `v24.21.0`, which is not the subject |
| Claude Code ≥ 2.1.326         | 0.20.0     | nothing — provider binary, no shim     | `claude --version` per host                       | utgard `2.1.339` (measured); casa/kefir unverified                                                                       |
| Relay requires protected E2EE | 0.19.0     | policy, `features.routedNetworkTunnel` | only if the relay is used                         | not used by this fork's hosts                                                                                            |

The Node floor is declared for the flake-pinned `nodejs_22`, not the system Node, so `node -v` on a
laptop measures nothing: run `nix shell nixpkgs#nodejs_22 -c node -v` and record the string. `engines`
is not enforced by npm, so a pin below 22.16.0 fails at run time inside a provider rather than at
install. Both floor commands are wave steps, not statements: **W20a records them for utgard, §6 step 5
records them for casa and kefir.** Claude Code ≥ 2.1.326 is a hard reject path (#11911) with no shim,
so an older binary is a failed deploy, not a degraded one.

Behaviour changes that carry no Breaking label and land in files this branch never touched, so no wave
owns them — §5 has a check for each:

- `*.localhost` service URLs removed; services open at `localhost:<port>` (0.19.0).
- Loopback origin matching restricted to `localhost`, `127.0.0.1`, `::1` (0.19.0).
- Worktrees without an explicit base start from the remote-tracking default branch (0.20.0).

## 2. The manifest — the load-bearing artifact

`/tmp/clean.txt` is gone. The replacement is a directory in the repo:

```bash
bash upstream-sync-0.20-manifest/generate.sh     # 7 s, refuses only paths it would overwrite, prints the counts
```

It writes `apply.txt` (2265), `delete.txt` (50), `contested.txt` (248), `contested.tsv` (per-file
ledger), `renames.tsv` (12). Two files in the same directory are not generated and survive every
run: `resolutions.tsv` (§4.1) and `wave.awk` (the §3 wave assignment as code). `baselines/` is
written once, by W20a step 0. `upstream-sync-0.20-manifest/README.md` explains each file and the four
invariants to re-check after any regeneration. `renames.tsv`'s similarity column is git's number
without the `R` prefix — `097`, `052`, `100` — so `R097` in §4.3's table is `097` in the file.

Why the old split could not be applied: the previous manifest was 2303 paths of which **38 were
`v0.20.2`-deleted and 12 were rename targets whose sources appeared in no list**. `git checkout v0.20.2
-- <unknown path>` exits 1 and applies nothing for that whole invocation (verified in a scratch repo:
one unknown path among a valid one, exit 1, valid path unchanged), so every `xargs -n 100` batch
containing a deleted path died — and the 12 rename sources would have stayed behind as orphans that
vitest still collects against v0.18.2-era modules.

### The 2,303/248 vs 2,310/241 discrepancy

Both were computed the same way — intersect the delta with `git diff --name-only v0.18.2 <head>` — at
different heads:

| measurement   | head        | divergent files | contested | clean (= 2551 − contested) |
| ------------- | ----------- | --------------- | --------- | -------------------------- |
| recon §7      | `69c0ebdb1` | 548             | 241       | 2310                       |
| previous plan | `e5d8b4b1e` | 558             | 248       | 2303                       |

`69c0ebdb1..e5d8b4b1e` adds two commits (`24045a723` restores the desktop-updater guard, `ec632378d`
the Codex timeout fix), and 10 more paths became divergent. **The 248 measurement is authoritative**:
it is the tree the merge applies to. Neither is usable as an apply list — both count deletions and
rename targets as "clean" — which is what §2's manifest fixes. The recon's 548 is correct for its own
commit; do not re-use it as a description of the branch today.

## 3. Waves

Serial. One wave = one commit series = one gate set. Nothing else runs in this checkout while a wave
is open. **Every contested path belongs to exactly one wave**, and the 248 decompose with no overlap:

| wave     | contested paths owned                                                                                                                                     | test files |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **W20b** | 8 — the five contested `package.json` (root, app, server, protocol, website), `package-lock.json`, `nix/npm-deps.hash`, `scripts/postinstall-patches.mjs` | 0          |
| **W20c** | 5 — protocol 1, plugin 2, client 2                                                                                                                        | 0          |
| **W20d** | 49 — `packages/server` src, non-test                                                                                                                      | 0          |
| **W20e** | 80 — `packages/app` outside `keyboard/`+`core-actions/`, minus `package.json`: 77 contested + 3 fork deletions                                            | 0          |
| **W20f** | 6 — `keyboard/`: 5 fork-modified deletions (one is `route-shortcut.test.ts`) + 1 contested test (`internal/sources/electron-browser.test.ts`)             | 2          |
| **W20g** | 65 — contested test files outside `keyboard/`                                                                                                             | 65         |
| **W20i** | 35 — docs 13, public-docs 12, root/config/scripts 5, cli 3, desktop 2                                                                                     | 0          |
| **sum**  | **248**                                                                                                                                                   | **67**     |

The split is `contested.tsv` bucketed by path prefix with `.test.`/`.spec.` paths peeled off into
W20f/W20g; the class column is `awk -F'\t' '{print $2}' contested.tsv | sort | uniq -c` → 240
`contested` + 8 `fork-modified-deletion`. W20d and W20e own no contested test file, so no wave re-opens a path
an earlier wave resolved. W20d's gate does add and run one test file of its own —
`daemon-e2e/agent-send-slow-start.test.ts` (§5.6) — which owns no contested path and does not enter the
248, so the arithmetic below is unchanged and `wave.awk` needs no new rule. Two of the 67 sit in W20f because the binding port has to land with the
bindings that drive it (§4.5): `keyboard/route-shortcut.test.ts` (a fork-modified deletion, one of
the 5) and `keyboard/internal/sources/electron-browser.test.ts` (contested). Those two are W20f's and
nothing else's; W20g's 65 exclude both.

`packages/app` minus `keyboard/` and `core-actions/` is 102 = 99 contested + 3 fork-modified deletions;
21 of the 99 are test files (W20g's), 1 is `packages/app/package.json` (W20b's), and the 3 are W20e's,
so W20e reads 80 = 77 + 3. `core-actions/` is W20f's including any test file under it — 0 are contested
today, which is why W20g's 65 is unaffected, but `wave.awk` carries the rule so a future regeneration
cannot file one into W20e or W20g. `packages/server` is 93 = 49 src (W20d) + 1 `package.json` (W20b) + 43 test
files (W20g). The eight W20b paths are the ones the lockfile and the postinstall gate depend on: five
manifests, the lockfile, `nix/npm-deps.hash`, and `scripts/postinstall-patches.mjs`. The earlier split
counted them in W20c/W20d/W20e/W20i while W20b's scope also claimed them, which gave those paths two
owners.

Four of W20e's 80 are `packages/app/e2e/support/helpers/` files — `agent-timeline-gate.ts`,
`onboarding.ts`, `timeline-resume.ts`, `workspace-tabs.ts`, 146 fork-churn lines between them
(`git diff --numstat v0.18.2 HEAD --` those four). Their only consumers are the browser specs, so
W20e's gates compile them and never load them: `packages/app/tsconfig.json` includes `**/*.ts` with no
`exclude` that reaches `e2e/`, so gate 2 typechecks them in W20e. Execution waits for W20g's gate 4b,
and only for two: `timeline-resume.ts` is imported by `agent-timeline-resume.spec.ts` and
`workspace-tabs.ts` by `explorer-sidebar.spec.ts`, both W20g's. `agent-timeline-gate.ts` and
`onboarding.ts` are imported only by specs this sync does not touch, so nothing in the plan runs them;
a W20e edit to either is checked by typecheck alone. Say so in the row note when W20e resolves each one.

**The four gates** (the build/types/lint/tests subset of the 0.17.4 list of ten, restored; that list's
New-RPC, `paseo ls --json` and app-matrix rows are not). A wave is done when its declared subset is
green:

1. **Build** — `npm run build:client && npm run build:server`, exit 0. Cross-package typecheck
   consumes generated `dist` declarations, so this precedes typecheck, not follows it.
2. **Types** — `npm run typecheck`, exit 0.
3. **Lint** — `npm run lint`, exit 0.
4. **Tests** — `npx vitest run <file> --bail=1` for **every touched test file vitest can load**, exit 0.
   Never the full suite locally. The 9 Playwright specs in W20g are the exception: `packages/app`'s
   vitest config excludes them (`exclude: [...configDefaults.exclude, "e2e/**"]`,
   `packages/app/vitest.config.ts:117`) and neither project's `include` reaches them (`src/**`,
   `modules/**`). `npx vitest run packages/app/e2e/browser/<spec>` therefore matches no test file, and
   nothing sets `passWithNoTests`. They run under 4b, and only in W20g.

   **4b. Playwright** — W20g's 9 `packages/app/e2e/browser/*.spec.ts`:
   `cd packages/app && npx playwright test --project=browser e2e/browser/<file>`, exit 0, one
   invocation per file. `--project=browser` is the project whose `testIgnore` excludes
   `*.real.spec.ts` (`packages/app/playwright.config.ts:43`), and all 9 are non-`.real`; the
   `real-provider` project next to it needs installed agent CLIs. Prerequisites, in order: gate 1's
   `build:client && build:server` (the specs import compiled `packages/*/dist` at run time and Playwright
   does not transform those, `playwright.config.ts:31`; `build:server` also produces the
   `cli/dist/index.js` the fixture stops daemons with, `helpers/isolated-host-daemon.ts:218`);
   `npm run build --workspace=@getpaseo/expo-two-way-audio`, which CI's Playwright job builds before the
   suite and `build:server` does not (`.github/workflows/ci.yml:456`; the app requires the workspace at
   runtime, `src/audio/audio-engine.native.ts:58` — mirror CI rather than guess which platform loads it);
   `npx playwright install chromium`
   (`ci.yml:450`, network, once per machine — the same browser W20g's two `.browser.test.*` files need
   for the vitest `browser` project). Nothing else is manual: `globalSetup` starts Metro
   (`expo start --web` on a free port, 120 s to listen, `e2e/support/global-setup.ts:160-182`) and each
   worker spawns its own daemon from source (`spawnTsx("scripts/supervisor-entrypoint.ts", ["--dev"])`,
   `helpers/isolated-host-daemon.ts:252` — the built supervisor is used only when `CI` is set and
   `dist/scripts/supervisor-entrypoint.js` exists, `:247`).

Standing gates, applied at the wave named: i18n key parity (W20e, W20f, W20i), protocol compat
(W20h, against the **post-W20d** daemon — W20d is the last wave that edits `packages/server`), and the
in-process daemon harness (W20d, W20g).

| wave     | scope                                                                                                                                                                                                                                                                                                                 | gate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **W20a** | step 0: the two baselines of §5.1 and §5.4 captured from the clean tree into `upstream-sync-0.20-manifest/baselines/` and committed with the plan and the manifest; then the three commands in the block below: 2265 checkouts, 50 deletions, `git add -A`; renames land by both lists together                       | clean worktree first (§3, below); set equality `git diff --name-status -M HEAD` == apply ∪ delete (block below); §2's four invariants; `git ls-files` over `delete.txt` = 0; §4.3 sweep has no `apply.txt` hit; §1's two floor commands recorded for utgard; `baselines/knip-head.txt` carries a knip section title or the no-issues line and no `   at` stack frame, and `baselines/binding-ids-head.txt` is 86 lines (§5.1, §5.4); `resolutions.tsv` has 0 data rows (§4.1). No build or type gate here                                                                                                                                                                     |
| **W20b** | the 5 contested `package.json` (root, app, server, protocol, website) plus `package-lock.json`, `nix/npm-deps.hash` and `scripts/postinstall-patches.mjs`; `npm install --workspaces --include-workspace-root` to regenerate the lockfile; `./scripts/update-nix.sh` for the hash; `npm ci` from empty `node_modules` | `npm ci` exit 0; `node --test scripts/postinstall-patches.test.mjs` exit 0; `npm run generate:validators --workspace=@getpaseo/protocol` does not throw `zod-aot emitter shape changed`; `./scripts/update-nix.sh --check` exit 0; §5.9's 16-entry patch check; 8 rows appended, set-equal to `wave.awk`'s W20b slice (§4.1)                                                                                                                                                                                                                                                                                                                                                  |
| **W20c** | `packages/protocol` 1 (`src/messages.ts` — its `package.json` is W20b's), `packages/plugin` 2, `packages/client` 2 (`daemon-client-core.ts`, `index.ts`) — everything else compiles against these; the client's third contested path is a test file and belongs to W20g                                               | gate 1, then `npm run typecheck --workspace=@getpaseo/protocol` 0; `npx vitest run packages/protocol/tests/validation --bail=1`; 5 rows appended, set-equal (§4.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **W20d** | `packages/server` 49 contested src paths, including 0.19's state move (host-side history, message queue, mid-chat provider switch) and `agent-manager.ts` / `session.ts` / `delivery.ts`                                                                                                                              | gates 1–3 on server; harness gate with a threshold (below); the §5.6 driver this wave adds — `npx vitest run packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts --bail=1`, one case per latency in §5.6's table, 20 iterations each, all three passing on the merged tree, 0 `send_agent_message_request` timeouts; `npx vitest run` over the server test files whose **src** this wave changes is a **diagnostic, not a gate** — those files stay at HEAD until W20g resolves them, so a red result names a src defect in the wave commit and blocks nothing here; no error-record count, §5.5 is the only log artifact; 49 rows appended, set-equal (§4.1) |
| **W20e** | `packages/app` contested outside `keyboard/`+`core-actions/`, minus test files and `package.json`: 80 entries = 77 contested + the 3 status-ring / synced-loader deletions from §4.2                                                                                                                                  | gate 1, then gates 2–4; i18n parity; web shell route check (§5.3); 80 rows appended, set-equal (§4.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **W20f** | the `keyboard/` + `core-actions/` re-home (§4.5): 6 contested paths (5 fork-modified deletions + `internal/sources/electron-browser.test.ts`), the four churn pieces, the seven ported assertions, the ported Electron-browser case, the shortcut-id migration                                                        | gate 1; §4.5.2's vitest command, whose count must read 20 before it runs (16 at HEAD); §5.4 id dump against the W20a baseline; the maximize row found in the sections case at both platform contexts, with the translated label asserted once and both rendered chords (`⇧⌘⏎` for mac, `Ctrl+Shift+⏎` for non-mac; §4.5.1); §4.2's two `COMPAT(workspaceArchiveShortcutOverride)` carriers in `bindings.ts`; 6 rows appended, set-equal (§4.1); i18n parity                                                                                                                                                                                                                   |
| **W20g** | the remaining contested test files: 65 files, 10,259 of the 10,291 fork-churn lines — 56 run under vitest (12 `packages/app/src`, 1 `packages/client`, 43 `packages/server`; 9,865 lines), 9 are Playwright specs under `packages/app/e2e/browser/` (394 lines)                                                       | gate 1, then gates 2–4; gate 4 over the 56 vitest files; gate 4b over the 9 Playwright specs, one invocation per file; no fork assertion may be deleted without naming which behaviour loses coverage; 65 rows appended, set-equal (§4.1)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **W20h** | validators (generate twice) + protocol compat + the zod-aot emitter under the new lockfile                                                                                                                                                                                                                            | generate twice → second run byte-identical; validation tests green; §5.5 old client against the post-W20d daemon, driven by `daemon-e2e/old-client-compat.test.ts`, which this wave adds and runs; `git ls-files packages/protocol/src/generated` prints exactly one path, `packages/protocol/src/generated/validation/README.md` (measured: same single line at HEAD and at `v0.20.2`) — the generated files are gitignored (`.gitignore:87-89`), so plain `git status` prints nothing for them whether generation succeeded, failed, or the output was `git add -f`'d, and only the tracked-path list can show a committed artifact                                         |
| **W20i** | verify versions (`0.20.2` across every workspace and internal pin — `apply.txt` and W20b already land them; this wave checks, it does not rewrite), then the tail (`docs`, `public-docs`, `cli`, `desktop`, root config files), then `resolutions.tsv` complete ([§4.1](#41-contested-ledger-by-package))             | version gate below: 14 of the 15 manifests at `0.20.2` (12 of the 13 `packages/*` — the 13th is `packages/workflows` — plus `plugins` + root) and `@getpaseo/workflows` at `0.1.0`; 0 internal pins left at `0.18.2`; `npm install`, then `git diff --stat package-lock.json nix/npm-deps.hash` empty, and `./scripts/update-nix.sh --check` exit 0 — both files land in W20b, so the re-run proves W20i's own paths carry no dependency change; all four gates; i18n parity; 35 rows appended, set-equal (§4.1); then every recorded `(path, wave)` pair equals `wave.awk`'s output over `contested.tsv` with no duplicate path                                              |
| **W20j** | desktop rebuild + runtime verification                                                                                                                                                                                                                                                                                | Rust toolchain present (§4.6); `npm run build:desktop:app` exit 0; §5 behavioural checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### W20a, in full

**Precondition: a clean worktree.** `git add -A` below stages everything in the index, so any
uncommitted path lands in the diff and fails the set equality it is being checked against. Commit
everything first, including the recon, the plan and the whole manifest directory:

```bash
git status --porcelain            # no output at W20a start; today it prints the 13 paths below
```

| today's path                                                                                                                                               | what it is                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `M upstream-sync-0.20-plan.md`                                                                                                                             | this revision                        |
| `M upstream-changes-since-0.18.2.md`                                                                                                                       | recon corrections from rounds 1–2    |
| `?? upstream-sync-0.20-manifest/{README.md,apply.txt,delete.txt,contested.txt,contested.tsv,renames.tsv,generate.sh,measure.mjs,resolutions.tsv,wave.awk}` | the manifest, one `??` line per file |
| `?? upstream-sync-0.20-manifest/baselines/binding-ids-head.txt`                                                                                            | written by step 0 below              |

What matters is that the list is empty before step 1, not how git groups it: an uncommitted path is
staged by `git add -A` and then appears in `/tmp/landed.txt` with no counterpart in the manifest.

**Step 0 — baselines, from the tree that is still pre-sync.** Both files live in the repo because
§5.4's old-set dump reads `keyboard-shortcuts.ts`, which the `rm -f` below deletes, and §5.1 needs a
pre-sync knip report; `/tmp` does not survive long enough to be evidence.

```bash
M=upstream-sync-0.20-manifest
mkdir -p $M/baselines
git apply $M/baselines/knip-expo-guard.patch        # without this the run dies in the expo plugin; §5.1
NO_COLOR=1 npm run knip > $M/baselines/knip-head.txt 2>&1 || true   # report is the artifact, not the exit code
awk '/^[[:space:]]*id: "/{match($0, /"[^"]*"/); id=substr($0,RSTART+1,RLENGTH-2); next} \
     /^[[:space:]]*(action|actionId): "/{if(id!=""){print id; id=""}}' \
  packages/app/src/keyboard/keyboard-shortcuts.ts | sort -u > $M/baselines/binding-ids-head.txt
wc -l < $M/baselines/binding-ids-head.txt                # 86
git add $M/baselines && git commit -m "Record pre-sync knip and binding-id baselines"
```

The `action|actionId` alternation is what lets one dump read both sides of the rewrite: HEAD's
bindings say `action:`, `v0.20.2`'s `core-actions/internal/bindings.ts` says `actionId:`.

Step 0 lands as its own commit: 2,331 guarded lines, 86 binding ids, 0 resolutions rows. The guard
stays applied to the gitignored `node_modules` file; re-apply it after any `npm ci` (§5.1).

**Step 1 — the apply itself.**

```bash
M=upstream-sync-0.20-manifest
xargs -n 100 git checkout v0.20.2 -- < $M/apply.txt   # 2265 paths, 23 invocations
xargs -n 100 rm -f              < $M/delete.txt      # 50 paths, 1 invocation
git add -A

# gate: what landed == what the manifest asked for
{ cat $M/apply.txt $M/delete.txt; } | sort -u > /tmp/expected.txt
git diff --name-status -M HEAD | cut -f2- | tr '\t' '\n' | sort -u > /tmp/landed.txt
diff /tmp/expected.txt /tmp/landed.txt               # no output
while read -r p; do git ls-files --error-unmatch "$p" 2>/dev/null; done < $M/delete.txt | wc -l   # 0

# gate: the baselines survived, and no wave has resolved a path yet
# knip's report shape, not its size: with 2>&1 a crash writes its stack trace into the same file
knip_shape='^(Unused|Unlisted|Unresolved|Unused catalog|Referenced optional|Duplicate|Exported|Exports in)'
grep -Eq "$knip_shape" $M/baselines/knip-head.txt || grep -q 'Knip found no issues' $M/baselines/knip-head.txt
! grep -q '^    at ' $M/baselines/knip-head.txt      # a partial report then a crash still fails
[ "$(awk 'END{print NR}' $M/baselines/binding-ids-head.txt)" = 86 ] && echo "86 binding ids"
awk -F'\t' 'NR>1' $M/resolutions.tsv | wc -l         # 0
```

`xargs` appends its arguments, so `v0.20.2 --` comes before the batch (BSD `xargs` has no `-a`; the
input is redirected). `git checkout <rev> -- <paths>` stages what it writes, so the gate is a path-set
comparison, not a `git status` shape: after 2265 checkouts the index differs from HEAD on every applied
path, and a rename shows as one `R` line carrying both columns, which `cut -f2-` folds into the set.

Version numbers land with the manifests (`apply.txt` carries every clean workspace `package.json` at
`0.20.2`), so W20i is verification plus the lockfile/hash re-run, not a rewrite. `packages/workflows`
is the exception: it is `0.1.0` at HEAD and at `v0.20.2`, and `scripts/sync-workspace-versions.mjs:32`
keeps it in `INDEPENDENT_VERSION_WORKSPACES`, so a gate demanding `0.20.2` everywhere cannot pass.

### W20d's harness gate, in full

`docs/ad-hoc-daemon-testing.md` names the method; the threshold has to come from the test that uses
it. `packages/server/src/server/daemon-e2e/agent-message-behaviors.test.ts` is `apply.txt`'s, so W20a
lands `v0.20.2`'s version of it: 8 tests, no platform skips, each building a real in-process daemon
through `createTestPaseoDaemon` and a fake provider runtime.

```bash
npx vitest run packages/server/src/server/daemon-e2e/agent-message-behaviors.test.ts --bail=1
```

Pass: exit 0 with 8 tests passed, which asserts the four things the gate needs — the daemon binds
(`createTestPaseoDaemon`, `:38`; it fails at `TEST_DAEMON_START_TIMEOUT_MS = 20_000`,
`test-utils/paseo-daemon.ts:77`, same line at `v0.20.2`), `fetchAgents({ subscribe: {} })` returns a
snapshot (`:66`), one prompt round-trips running (`:74`) then idle (`:199`), and nothing is skipped.

**No error-record half here.** `createTestPaseoDaemon` defaults the logger to
`pino({ level: "silent" })` (`test-utils/paseo-daemon.ts:115`) and never writes `daemon.log`, and the
fault the earlier revision named cannot produce a record in the first place: the host-allowlist
middleware answers `res.status(403).json({ error: "Invalid Host header" })` and logs nothing
(`bootstrap.ts:824` at `v0.20.2`, `:757` at HEAD), and the nearest rejection that does log is warn-level
(`bootstrap.ts:895` / `:815`, `Rejected HTTP request with invalid daemon password`). A capturing stream
over that probe reads 0 whether the logger is wired correctly or not, so the criterion had no failure
mode. Log evidence appears once, in §5.5 at W20h, where the daemon is driven by a real client and the
capture carries a probe that proves it can see an error record.

A capturing logger does exist in the tree, and it still cannot carry this. `bootstrap.smoke.test.ts` — an
`apply.txt` path, so W20a lands `v0.20.2`'s copy — builds
`pino({ level: "debug" }, { write: (line) => logLines.push(line) })` and passes it through
`createTestPaseoDaemon({ logger, mcpDebug: true })` in its `redacts Agent MCP debug request credentials
and bodies` test (`:1205`, `:1216`; the same shape at `:703`). Pointing that capture at the 403 probe
reads an empty array on a correct tree and on a broken one alike, because the probe is the fault and the
fault logs nothing; reusing the file would also add a category-3 divergence from `v0.20.2` (§6) for no
evidence. §5.5 borrows its capture style: a pino stream the test owns.

**The §5.6 driver is this wave's other test.**
`packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts` exists at neither revision: W20d
writes it, and W20d's gate runs §5.6's merged-tree row (0 ms / 59 000 ms / 90 000 ms, 20 iterations
each). §5.6 adds the two `/tmp/w13-prefix` rows by copying the same file into the pre-fix worktree;
nothing is back-ported and the file is not a contested path.

### W20i's version gate, in full

```bash
for f in package.json packages/*/package.json plugins/package.json; do
  printf '%-48s %s\n' "$f" "$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$f" | head -1)"
done | awk '{print $2}' | sort | uniq -c      # 14 x 0.20.2, 1 x 0.1.0 (packages/workflows)
grep -rn '"@getpaseo/[a-z-]*": "0\.18\.2"' package.json packages/*/package.json plugins/package.json | wc -l   # 0; 14 today
```

The two-space anchor matters: `grep -h '"version"'` on the same files also matches the root
`"version"` **script** (`npm run version:sync-internal && …`), which is how the earlier gate could be
read as passing or failing for the wrong reason. The internal-pin line is the second half of "across
every workspace and internal pin" and was never spelled out.

## 4. Where the merge actually hurts

### 4.1 Contested ledger, by package

`awk -F'\t' '{print $1,$2}' upstream-sync-0.20-manifest/contested.tsv`; fork churn per file is column 3.

| package                    | contested | note                                                                                                                |
| -------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `packages/app`             | 108       | includes 8 files upstream deletes (§4.2) and the whole keyboard rewrite                                             |
| `packages/server`          | 93        | `agent-manager.ts` + `session.ts` + `delivery.ts` are the design clash                                              |
| `docs`                     | 13        | includes `keyboard-shortcuts.md`, `design.md`, `architecture.md`, `data-model.md`                                   |
| `public-docs`              | 12        | `plugins/reference.md` (578 fork lines), `reference.zh-CN.md`                                                       |
| root/config/scripts/skills | 9         | incl. the 4 W20b paths: `package.json`, `package-lock.json`, `nix/npm-deps.hash`, `scripts/postinstall-patches.mjs` |
| `packages/cli`             | 3         | `src/commands/agent/send.ts`, `src/commands/daemon/{index,status}.ts`                                               |
| `packages/client`          | 3         | `daemon-client-core.ts` + `index.ts` (W20c), `daemon-client.test.ts` (W20g)                                         |
| `packages/protocol`        | 2         | `package.json` (W20b), `src/messages.ts` (W20c)                                                                     |
| `packages/plugin`          | 2         | `src/server/lifecycle.ts`, `src/server/provider.ts`                                                                 |
| `packages/desktop`         | 2         | `src/daemon/daemon-manager.ts`, `src/main.ts`                                                                       |
| `packages/website`         | 1         | `package.json` (W20b)                                                                                               |
| **sum**                    | **248**   | 240 `contested` + 8 `fork-modified-deletion`                                                                        |

The row set is `awk -F'\t' '{n=split($1,p,"/"); if(p[1]=="packages") print "packages/"p[2]; else if(p[1]=="docs" ||
p[1]=="public-docs") print p[1]; else print "root/config/scripts/skills"}' contested.tsv | sort | uniq -c`
— eleven buckets summing to 248, no row folding another package's paths into a note, so the column
closes without reading prose. `docs` and `public-docs` are the two top-level path prefixes;
everything outside `packages/*` is the last row. W20b's 8 paths sit inside these rows rather than on a
row of their own — root 4, app 1, server 1, protocol 1, website 1 — which is why its wave count is 8
while this table has no `W20b` row.

There is no "our divergence sits in three files" claim any more: `packages/server/src/server/agent/`
alone holds `agent-manager.ts` (585 fork lines), `agent-manager.test.ts` (1,691), `delivery.ts` (732),
`delivery.test.ts` (1,238), `session.ts` (505). Test files carry **10,291 of the 34,020 fork-churn
lines** in the contested set (30%), so they get their own wave (W20g) — except the two under
`keyboard/`, which stay with the binding re-home (W20f).

The ledger's class column is the manifest's (`contested` / `fork-modified-deletion`), not a decision.
Decisions are recorded per wave, because a resolution is judgement and the generator must stay able to
rerun over the tree: **each wave appends one row per contested path it resolves to
`upstream-sync-0.20-manifest/resolutions.tsv`**, which is committed in W20a with this header and no
data rows:

```
path	wave	resolution	note
```

`resolution` is `take-upstream`, `keep-fork` or `merge`. **Non-contested paths are not recorded.**
`apply.txt` and `delete.txt` already are the resolution for the other 2,315 paths — the mechanism that
produces them is in `generate.sh` — so duplicating them would bury 248 judgements under 2,315
mechanical rows. W20a therefore appends nothing and its gate asserts 0 data rows.

Each wave's gate compares its own rows against the assignment, not against a count: a path filed under
the wrong wave satisfies both the per-wave counts and the final set equality, because they compensate.
The assignment is `upstream-sync-0.20-manifest/wave.awk` — the §3 rule as code, so it is written once
and every gate reads the same one:

```bash
M=upstream-sync-0.20-manifest
awk -F'\t' -f $M/wave.awk $M/contested.tsv | sort > /tmp/wave.tsv      # 248 lines, path \t wave
cut -f2 /tmp/wave.tsv | sort | uniq -c                                 # 8 5 49 80 6 65 35

# per wave, run at that wave's gate (W20f shown)
awk -F'\t' '$2=="W20f"{print $1}' /tmp/wave.tsv | sort            > /tmp/W20f-expected.txt
awk -F'\t' -v w=W20f 'NR>1 && $2==w{print $1}' $M/resolutions.tsv | sort > /tmp/W20f-recorded.txt
diff /tmp/W20f-expected.txt /tmp/W20f-recorded.txt                    # empty: same paths, not the same count
tail -n +2 $M/resolutions.tsv | cut -f1 | sort | uniq -d             # empty — no path resolved twice
```

W20i then confirms rather than discovers: the whole 248-line table, both columns, against the ledger.

```bash
awk -F'\t' -f $M/wave.awk $M/contested.tsv | sort > /tmp/wave.tsv
tail -n +2 $M/resolutions.tsv | cut -f1,2 | sort | diff - /tmp/wave.tsv   # empty
```

That single comparison covers the path set, the per-wave split (`8 / 5 / 49 / 80 / 6 / 65 / 35` for
W20b, W20c, W20d, W20e, W20f, W20g, W20i — W20a, W20h and W20j own no contested path and append
nothing), and the 248 count, so none of the three can be satisfied by compensating errors. A hand-added
column inside `contested.tsv` would be erased by the next `generate.sh`, which is why the ledger does
not carry it; `generate.sh` truncates only the five files it writes and leaves `resolutions.tsv` and
`wave.awk` alone.

### 4.1.1 A clean path that stops being clean

`apply.txt` lists `agent-stream/turn-collapse/model.ts` and `model.test.ts` as clean checkouts, and the
fork's rule in that file was dropped before this sync (`f5f321bd3`, §4 of the 0.17.4 plan). The rule
came back after the checkout, in `2fa30fba9` and `adde88573`: a finished turn now folds every stretch of
work between two replies instead of everything before its last reply. Nothing in the manifest knows
that, so a re-run over those two paths restores upstream's last-reply fold and hides assistant prose
again. The contract is `docs/agent-stream-disclosure.md#the-turn-fold`; the fold's behaviour is pinned by
`agent-stream/turn-collapse/model.test.ts`, and `git grep -n findReplyBatch -- packages/app/src`
returning one hit proves the fork rule survived.

### 4.2 The 8 fork-modified deletions

All eight are upstream deletions that the fork had edited. Taking the deletion reverts a fork feature;
each one needs a destination before the file goes.

| file                                     | fork churn | fork feature it carries                                     | resolution (owner)                                                                                                                          |
| ---------------------------------------- | ---------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/status-ring/clock.ts`        | +9/−3      | `useReducedMotion` guard on the status-ring rotation clock  | **drop** (W20e): `components/indicator-motion/index.ts` already listens to `reduceMotionChanged`                                            |
| `components/status-ring/clock.web.ts`    | +8/−2      | reduced-motion + retained-panel-active guard (rAF burn)     | **drop** (W20e): `indicator-motion/loop.web.ts` drives CSS keyframes on the compositor, not a rAF loop                                      |
| `components/synced-loader.tsx`           | +8/−0      | web ticker via `setTimeout`, not a per-frame rAF loop       | **drop** (W20e): `synced-loader/index.web.tsx` runs the six opacities as compositor keyframes and `step-ticker.ts` is a `setTimeout` ticker |
| `keyboard/actions.ts`                    | +1/−0      | `workspace.pane.maximize-toggle` action id                  | add `paseo/workspace.pane.maximize-toggle` to `core-actions/internal/actions.ts`, `context: "workspace"` (W20f)                             |
| `keyboard/keyboard-action-dispatcher.ts` | +2/−0      | the same action in the dispatch union                       | absorbed by the registry: a mounted surface attaches the handler (W20f)                                                                     |
| `keyboard/keyboard-shortcuts.ts`         | +30/−1     | two bindings, a section row, a label key, `terminal: false` | four pieces, §4.5 (W20f)                                                                                                                    |
| `keyboard/route-shortcut.ts`             | +1/−0      | action → `workspace` scope mapping                          | absorbed by `actions.ts` `context: "workspace"` (W20f)                                                                                      |
| `keyboard/route-shortcut.test.ts`        | +4/−0      | the test asserting that scope row                           | rewrite as the sections case in `core-actions/internal/core-bindings.test.ts` (W20f)                                                        |

Nothing is left open. The three non-keyboard deletions are drops with a one-line reason each, and the
keyboard five carry the fork feature into `core-actions/internal/`.

Two of the three drops ride on upstream building the same fix; confirm each rather than trusting the
row. `git grep -n "reduceMotionChanged" v0.20.2 -- packages/app/src/components/indicator-motion`
returns `index.ts:13`, and `git show v0.20.2:packages/app/src/components/synced-loader/step-ticker.ts`
shows `setTimeout(tick, getSyncedLoaderStepRemainingMs(runMs))` under a docblock that says the loader
"has six frames a cycle, so it needs six wake-ups a cycle". Record each drop in the wave commit: "the
fork fixed what upstream then fixed" is the deletion that reads as lost work later.

`keyboard-shortcuts.ts` also carries `COMPAT(workspaceArchiveShortcutOverride)` on **two** bindings;
upstream ships the same tag on the same two ids in `core-actions/internal/bindings.ts`
(`worktree-archive-{cmd-shift-backspace-mac,ctrl-shift-backspace-non-mac}`). Verify, don't assume:
after W20f, `git grep -c "COMPAT(workspaceArchiveShortcutOverride)" -- packages/app/src` must report
`bindings.ts:2` and nothing else.

### 4.3 The 12 renames

Targets are in `apply.txt`, sources in `delete.txt`; nothing else creates or removes them.

| similarity | source                                                                    | target                                                             | source churn |
| ---------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------ |
| R097       | `app/src/components/synced-loader-state.test.ts`                          | `app/src/components/synced-loader/state.test.ts`                   | fork         |
| R053       | `app/src/components/synced-loader-state.ts`                               | `app/src/components/synced-loader/state.ts`                        | fork         |
| R071       | `app/src/components/adaptive-text-input.web.browser.test.tsx`             | `app/src/components/ui/text-input/text-input.web.browser.test.tsx` | clean        |
| R052       | `app/src/keyboard/keyboard-shortcuts.test.ts`                             | `app/src/core-actions/internal/core-bindings.test.ts`              | fork         |
| R071       | `app/src/keyboard/shortcut-help-search.test.ts`                           | `app/src/core-actions/internal/help-search.test.ts`                | clean        |
| R082       | `app/src/keyboard/shortcut-help-search.ts`                                | `app/src/core-actions/internal/help-search.ts`                     | clean        |
| R099       | `app/src/screens/workspace/workspace-bulk-close.test.ts`                  | `app/src/workspace-tabs/close/internal/bulk.test.ts`               | clean        |
| R096       | `app/src/screens/workspace/workspace-bulk-close.ts`                       | `app/src/workspace-tabs/close/internal/bulk.ts`                    | clean        |
| R095       | `server/src/server/agent/providers/omp/background-work-extension.test.ts` | `…/omp/integration-extension.test.ts`                              | clean        |
| R078       | `server/src/server/agent/providers/omp/background-work-extension.ts`      | `…/omp/integration-extension.ts`                                   | clean        |
| R100       | `server/src/server/directory-sync/internal/versioned-collection.test.ts`  | `server/src/server/sync/versioned-collection.test.ts`              | clean        |
| R074       | `server/src/server/directory-sync/internal/versioned-collection.ts`       | `server/src/server/sync/versioned-collection.ts`                   | clean        |

After W20a the sweep's pass criterion is: no `apply.txt` path still imports a deleted stem, no
`delete.txt` path survives, and any remaining hit is a `contested.txt` path whose wave owns the fix.
The five contested importers, measured, are the whole of that last group:

| contested importer                                                            | imports                     | wave |
| ----------------------------------------------------------------------------- | --------------------------- | ---- |
| `packages/app/src/components/synced-loader.tsx`                               | `synced-loader-state`       | W20e |
| `packages/app/src/keyboard/internal/sources/electron-browser.test.ts`         | `keyboard-shortcuts`        | W20f |
| `packages/app/src/screens/workspace/workspace-screen.tsx`                     | `workspace-bulk-close`      | W20e |
| `packages/app/src/terminal/runtime/terminal-emulator-runtime.browser.test.ts` | `keyboard-shortcuts`        | W20g |
| `packages/server/src/server/agent/providers/omp/agent.ts`                     | `background-work-extension` | W20d |

There is no "keyboard pair": of the 25 files importing the `keyboard-shortcuts` specifier, 5 are
`delete.txt` paths, 18 are `apply.txt`'s, and the two contested importers are
`internal/sources/electron-browser.test.ts` (W20f) and
`terminal/runtime/terminal-emulator-runtime.browser.test.ts` (W20g) —
`internal/sources/electron-browser.ts` itself is `apply.txt`'s. The sweep is the module specifier, not
the file name:

```bash
M=upstream-sync-0.20-manifest
cut -f1 $M/renames.tsv | while read -r s; do
  stem=${s##*/}; stem=${stem%.tsx}; stem=${stem%.ts}; stem=${stem%.test}; stem=${stem%.spec}
  rg -l --glob '!node_modules' -e "${stem}(\\.js)?[\"']" packages
done | sort -u
```

`(\\.js)?` covers the server's ESM `.js` specifiers; the quote terminator keeps
`keyboard-shortcuts` from matching `keyboard-shortcuts-store`, `-dialog` and `-section` (the
unterminated substring matches 38 files, the specifier 25). Those 25 split 18 `apply.txt`, 2
`contested.txt`, 5 `delete.txt`.

**Baseline measured before any apply** (`git status` clean apart from this plan and the manifest):
**35 distinct importer files** — 21 `apply.txt`, 5 `contested.txt`, 9 `delete.txt` (the sources importing
each other). The table below counts stem-hits, so it sums to 37 over 7 stems: two files import two of
the renamed modules and appear under two rows.

| stem                              | files | apply | contested | delete |
| --------------------------------- | ----- | ----- | --------- | ------ |
| `synced-loader-state`             | 2     | 0     | 1         | 1      |
| `adaptive-text-input.web.browser` | 0     | 0     | 0         | 0      |
| `keyboard-shortcuts`              | 25    | 18    | 2         | 5      |
| `shortcut-help-search`            | 2     | 1     | 0         | 1      |
| `workspace-bulk-close`            | 2     | 0     | 1         | 1      |
| `background-work-extension`       | 4     | 2     | 1         | 1      |
| `versioned-collection`            | 2     | 1     | 0         | 1      |

Stripping only the last extension leaves 0 hits for all six `.test` sources, which reads as a pass
without testing anything, so the strip continues through `.test`/`.spec`. `adaptive-text-input.web.browser`
is genuinely 0: a browser test nothing imports, whose only post-rename check is `git ls-files` = 0.

Resolution per fork-churn rename source, so none of the three is an unexplained loss:

| source                                 | what the fork added                | destination                                                                                                        |
| -------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `synced-loader-state.ts` (+10)         | `getSyncedLoaderMsUntilNextStep`   | renamed upstream to `getSyncedLoaderStepRemainingMs` (`synced-loader/state.ts:22`); `step-ticker.ts` is its caller |
| `synced-loader-state.test.ts` (+17/−1) | one test for that timing function  | covered upstream by `synced-loader/step-ticker.test.ts`'s wake schedule (0/159/317/475/634/792) and hold/resume    |
| `keyboard-shortcuts.test.ts` (+115)    | maximize-pane binding + help cases | ported into `core-actions/internal/core-bindings.test.ts`, which exists at `v0.20.2` and has no maximize case      |

`git ls-files` must not list any of the 12 sources after W20a; all 12 are tracked today.

### 4.4 `package.json` — all 17 in the delta, 5 contested

`git diff --name-status -M v0.18.2 v0.20.2 -- '*package.json'` crossed with the manifest.

| path                                                                                                                                                                                                  | class     | what the merge takes                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                                                                                                                        | contested | upstream's `engines`, `lockfile-lint`, `build:desktop` precompress, `gpui:*`, `release:ship` without publish; **keep** `dev:server:watch`, `build:desktop:app`, the `release:beta:*`/`promote`/`patch` wrappers; **restore** `packages/workflows` in `workspaces` and `build:workflows*` |
| `packages/app/package.json`                                                                                                                                                                           | contested | upstream's `katex`, `expo.enableMath`, `check:web-size`, `generate:lucide-icon-names`, full `test:android`; **restore** the `diff` dependency                                                                                                                                            |
| `packages/server/package.json`                                                                                                                                                                        | contested | upstream's exact pins + `repository`; keep the fork's 3 added lines                                                                                                                                                                                                                      |
| `packages/protocol/package.json`                                                                                                                                                                      | contested | upstream's scripts (all of `build`/`typecheck`/`test` run `generate:validators`); keep the fork's 4 added lines                                                                                                                                                                          |
| `packages/website/package.json`                                                                                                                                                                       | contested | upstream (fork diff is one removed line)                                                                                                                                                                                                                                                 |
| `packages/cli`, `packages/client`, `packages/plugin`, `packages/relay`, `packages/highlight`, `packages/expo-two-way-audio`, `packages/react-native-enriched-markdown`, `packages/desktop`, `plugins` | clean     | `apply.txt`                                                                                                                                                                                                                                                                              |
| `packages/app/gpui`, `packages/app/modules/paseo-compression`, `plugin-examples/agent-chat`                                                                                                           | added     | `apply.txt`                                                                                                                                                                                                                                                                              |

Two fork-side defects that the contested merge has to fix, both measured:

- `packages/workflows` is missing from `workspaces` at HEAD but present at `v0.18.2` and at `v0.20.2`;
  the directory is unchanged at both tags (19 tracked files), and `scripts/sync-workspace-versions.mjs:32`
  plus `scripts/ci-workflow.test.mjs:601` still name `@getpaseo/workflows`. Taking upstream's root
  `package.json` restores it; confirm rather than assume.
- `packages/app/src/utils/tool-call-parsers.ts:1` imports `diffArrays` from `diff`, but the fork's
  `packages/app/package.json` has no `diff` entry (`grep -c '"diff"'` = 0 at HEAD, 1 at both `v0.18.2`
  and `v0.20.2`, `"8.0.3"`). No other manifest declares it. Taking upstream's file restores the
  dependency; do not "preserve" the fork's deletion. Confirm the restore with §5.2's link check.

### 4.5 The keyboard / core-actions rewrite (W20f)

Upstream deleted `packages/app/src/keyboard/keyboard-shortcuts.ts` and re-homed the action model into
`core-actions/internal/` (`actions.ts`, `bindings.ts`, `sections.ts`, `workspace-keys.ts`,
`keyboard-shortcuts.ts`, `provider.tsx`) behind a rewritten `keyboard/` tree (76 files at `v0.20.2`
against 69 here). 67 delta entries touch the two directories; one is class `contested`
(`keyboard/internal/sources/electron-browser.test.ts`, W20f's — not W20g's, see §3) and five are
fork-modified deletions, which is why this wave is cheap to apply and expensive to get wrong.

The fork's churn in `keyboard-shortcuts.ts` is four pieces, measured with
`git diff v0.18.2 HEAD -- packages/app/src/keyboard/keyboard-shortcuts.ts`:

| #   | fork change                                                                                           | destination                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | `SHORTCUT_HELP_ROW_ORDER["tabs-panes"]` gains `"workspace-pane-maximize-toggle"`                      | a row in `sections.ts`'s `tabs-panes`, after `paseo/workspace.pane.close`: `actionId: "paseo/workspace.pane.maximize-toggle"` |
| 2   | `SHORTCUT_HELP_LABEL_KEYS["workspace-pane-maximize-toggle"] = "settings.shortcuts.help.maximizePane"` | that row's `labelKey: "workspace.tabs.actions.maximizePane"` — see below                                                      |
| 3   | two bindings, ids and combos verbatim, `when: { mac: true }` / `{ mac: false }`                       | `bindings.ts`, appended to the pane block; carried forward, not merged with the pane-focus rows                               |
| 4   | `terminal: false` on `command-center-toggle-cmd-k-mac`                                                | the same row in `bindings.ts` (`when: { mac: true, terminal: false }`)                                                        |

Piece 3 carries no `terminal` key on purpose: Ghostty and iTerm2 zoom the split that has focus, so the
chord has to arrive while a terminal owns the keyboard. That is what `focusScope: "terminal"` asserts
in the ported cases, and `evaluateWhen({ terminal: false }, terminalScope)` returning false is the
mechanism (`keyboard/internal/when.ts`). Piece 4 is the opposite case: `Cmd+K` must stay a terminal
keystroke. Upstream's `command-center-toggle-cmd-k-mac` row (`bindings.ts:405`) still ships `when: {
mac: true }`, with `terminal: false` only on the non-mac row, so piece 4 is a fork-only line to
re-apply.

**Piece 2 does not need the fork's key.** Upstream's `en.ts` has no `settings.shortcuts.help.maximizePane`
and its eight siblings lost it too, but `workspace.tabs.actions.maximizePane` exists in all nine
locale files at `v0.20.2`
(`git grep -c maximizePane v0.20.2 -- packages/app/src/i18n/resources` → 1 per locale) and upstream's
own `tabs-panes` rows already source labels from `workspace.tabs.actions.*` (`newAgent`, `newBrowser`,
`changes`, `files`). Row labels go through `translate(row.labelKey)`, so pointing the row at an existing
translated key shows "Maximize pane" in every locale and adds no key to nine files.

**All nine locale files are contested, so nothing removes the fork key automatically.**
`awk -F'\t' '$1 ~ /i18n\/resources/' upstream-sync-0.20-manifest/contested.tsv` → 9 rows (`en.ts` +
the 8 others; `plugin-gallery.ts` and `plugin-settings.ts` are not in the delta). Each carries 2
`maximizePane` hits at HEAD — `settings.shortcuts.help.maximizePane` and
`workspace.tabs.actions.maximizePane` — and 1 at `v0.20.2` (`git grep -c maximizePane v0.20.2 --
packages/app/src/i18n/resources` → 1 per file). W20e resolves all nine to upstream's content, which
removes the fork key from all nine in one step. The gate is exact key-set equality, not containment:
`packages/app/src/i18n/resources.test.ts:171-179` asserts `canonicalKeys(<locale>)`
`toEqual(canonicalKeys(en))` for `ar`, `es`, `fr`, `ja`, `ko`, `ptBR`, `ru`, `zhCN`, so keeping the key
in `en.ts` and dropping it from a locale fails the same way the reverse does. That test file is not
contested (0 fork lines), so the HEAD version of the assertion is what runs:
`cd packages/app && npx vitest run src/i18n/resources.test.ts`.

The action id changes with the re-home: `paseo/workspace.pane.maximize-toggle` in `actions.ts`
(`context: "workspace"`) and `sections.ts`. The handler lives in `screens/workspace/workspace-screen.tsx`,
which is W20e's path — it compares `action.id === "workspace.pane.maximize-toggle"` and lists the id once
more (`rg -n '"workspace\\.pane\\.maximize-toggle"' packages/app/src/screens/workspace/workspace-screen.tsx`
→ 2 lines at HEAD). **W20e flips those two strings to `paseo/…`**; the action and binding land in W20f,
so the chord is dead for the two waves between and nothing is deployed in that window. §5.4's seeded
check runs after W20f, where it is live again.

Binding ids decide whether a user's overrides survive, because the stored overrides are keyed by
binding id (`@paseo:keyboard-shortcut-overrides`, `AsyncStorage`, schema `z.record(string,
string|null)`).

| id set                                        | count                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| binding ids at HEAD (`keyboard-shortcuts.ts`) | 86                                                                                  |
| binding ids at `v0.20.2` (`bindings.ts`)      | 88                                                                                  |
| in both                                       | 84                                                                                  |
| only the fork                                 | 2 (`workspace-pane-maximize-toggle-{cmd-shift-enter-mac,ctrl-shift-enter-non-mac}`) |
| only upstream                                 | 4 (`workspace-switcher-{next,prev}-*`)                                              |

So the migration is 2 ids carried forward and 4 added — no id may be renamed. The gate is §5.4's dump,
not a `comm -23` (which would pass while a rename orphaned a binding).

### 4.5.1 The test coverage that moves with it

`keyboard/keyboard-shortcuts.test.ts` (+115) is a rename source: `rm -f`'d in W20a, replaced by
upstream's `core-actions/internal/core-bindings.test.ts` (`git cat-file -e
v0.20.2:packages/app/src/core-actions/internal/core-bindings.test.ts` succeeds, 65,390 bytes), which
has **zero** `maximize` matches. Port these into it in W20f:

| case (HEAD `keyboard-shortcuts.test.ts`)                                       | shape                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `matches Cmd+Shift+Enter to toggle pane maximize on macOS`                     | matching, `{ isMac: true }`                                                     |
| `matches Cmd+Shift+Enter while a terminal pane is focused`                     | matching, `{ isMac: true, focusScope: "terminal" }`                             |
| `matches Ctrl+Shift+Enter to toggle pane maximize on non-mac`                  | matching, `{ isMac: false, usesDesktopBindings: true }`                         |
| `matches Ctrl+Shift+Enter while a terminal pane is focused on non-mac`         | matching, `{ isMac: false, usesDesktopBindings: true, focusScope: "terminal" }` |
| `does not toggle pane maximize with Cmd+Enter (the chord carries Shift)`       | non-matching, `{ isMac: true }`                                                 |
| `does not toggle pane maximize with Ctrl+Shift+Enter on mac`                   | non-matching, `{ isMac: true }`                                                 |
| `lists the pane maximize toggle in the tabs & panes section on both platforms` | sections case, both platform contexts                                           |

`keyboard-shortcuts.test.ts` holds seven maximize assertions — six binding cases and the section row —
and all seven move, but **none ports as-is**: the two harnesses differ in the result shape, the
assertion surface and the action id.

| thing            | HEAD `keyboard-shortcuts.test.ts`                                                                                                       | `v0.20.2` `core-bindings.test.ts`                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `action` literal | `"workspace.pane.maximize-toggle"`                                                                                                      | `"paseo/workspace.pane.maximize-toggle"` — the harness does `expect(result.match?.action).toBe(input.action)` against `paseo/`-prefixed ids |
| match payload    | `result.match?.payload` (`payload?: unknown` in the input type)                                                                         | `result.match?.index` (`index?: number`); there is no `payload`                                                                             |
| `preventDefault` | asserted on `result.match?.preventDefault`, top-level `result.preventDefault` must be `false`                                           | asserted on top-level `result.preventDefault` (`?? true`)                                                                                   |
| chord state      | `result.nextChordState` deep-equals the fresh state                                                                                     | `result.chordPending` must be `false`                                                                                                       |
| sections lookup  | `buildKeyboardShortcutHelpSections({ isMac, usesDesktopBindings })` + `findRow(..., "workspace-pane-maximize-toggle")`, then `labelKey` | `sectionsFor(platform, overrides)` → `buildShortcutSections`, `findRow` matches `row.id === actionId`, then `label`                         |
| translate        | no translate surface: the case asserts `row.labelKey` directly                                                                          | `buildShortcutSections({ translate })` with the stub `key => \`t:${key}\``; the row exposes `label`, never `labelKey`                       |

Concretely, in `v0.20.2`'s `core-bindings.test.ts`: `expectShortcutResolution` takes `{ event, context,
action, index?, preventDefault?, stopPropagation? }` and asserts `result.preventDefault`,
`result.stopPropagation`, `result.chordPending === false`; `expectNoShortcutResolution` asserts
`result.match === null`, `result.preventDefault === false`, `result.chordPending === false`. The six
binding cases therefore move with `action: "paseo/workspace.pane.maximize-toggle"` and no `payload`.
The sections case joins `describe("shortcut sections")` as one `it` with two lookups,
`sectionsFor({ isMac: true, usesDesktopBindings: true })` then
`sectionsFor({ isMac: false, usesDesktopBindings: false })` — HEAD's two contexts, and the reason the
non-mac render survives the port:

| lookup  | assertions on the row found by `findRow(sections, "paseo/workspace.pane.maximize-toggle")`                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| mac     | `chord` `[["mod", "shift", "Enter"]]`; `formatShortcut(row.chord?.[0] ?? [], "mac")` === `"⇧⌘⏎"`; `label` === `"t:workspace.tabs.actions.maximizePane"` — the one translated-label assertion |
| non-mac | `chord` `[["ctrl", "shift", "Enter"]]`; `formatShortcut(row.chord?.[0] ?? [], "non-mac")` === `"Ctrl+Shift+⏎"`                                                                               |

Both renders are HEAD's assertions verbatim (`keyboard-shortcuts.test.ts:1065` and `:1072`), and
`core-bindings.test.ts` already imports `formatShortcut` (`:13`) and calls it exactly this way at `:978`,
`:1003` and `:1010`–`:1011`, so the port adds no import. A chord-array assertion alone does not cover the
renderer: `[["mod", "shift", "Enter"]]` would still satisfy `toEqual` if `formatShortcut` printed
`Cmd+Shift+Enter`, which is what the settings sheet shows.

`labelKey` is not on the row the sections builder returns, so an assertion on it cannot compile there;
asserting the label _is_ the translated string is the check that the row shows a locale string rather
than a key.

`keyboard/internal/sources/electron-browser.test.ts` is the other fork test in this wave: its 28 added
lines assert the maximize chord is published to an Electron browser pane, and it imports
`buildEffectiveBindings` from `../../keyboard-shortcuts` at HEAD versus `createRecordingCoreRegistries`
from `@/core-actions/testing` at `v0.20.2`. Re-express the case on upstream's `effectiveBindings()`
helper after piece 3 lands — it can only pass once the binding exists in `bindings.ts`.

The two `synced-loader*` rename sources need no such port: `synced-loader/step-ticker.test.ts` already
pins the wake schedule and the hold/resume behaviour the fork's added test covered (§4.3).

### 4.5.2 W20f's vitest gate, measured on this shell

Two shell facts decide whether this gate runs 20 files or 5. `bash` on `PATH` here is GNU `5.3.15`
(nix); `/bin/bash` is `3.2.57` and does not know the option at all — `/bin/bash -O globstar -c :`
prints `globstar: invalid shell option name` and expands nothing. Under either shell without the flag,
`**` is `*`. The gate therefore names the shell it needs.

```bash
command -v bash && bash --version | head -1              # /run/current-system/sw/bin/bash, 5.3.15
/bin/bash --version | head -1                            # 3.2.57 — no globstar option
```

Measured counts for the command in §3's W20f row, run from `packages/app` so its own
`vitest.config.ts` applies:

```bash
cd packages/app
bash -O globstar -c 'shopt -s nullglob; printf "%s\n" src/keyboard/**/*.test.ts src/keyboard/**/*.test.tsx src/core-actions/internal/**/*.test.ts' | wc -l
```

| tree      | globstar + nullglob | globstar, no nullglob | globstar dropped + nullglob | globstar dropped, no nullglob |
| --------- | ------------------- | --------------------- | --------------------------- | ----------------------------- |
| HEAD      | **16**              | 18 (16 + 2 literals)  | 1                           | 3 (1 match + 2 literals)      |
| post-W20f | **20**              | 20                    | 5                           | 7 (5 + 2 literals)            |

`shopt -s nullglob` is as load-bearing as the flag: with it off, a pattern that matches nothing is
passed through as a literal line, so a dropped or mistyped pattern raises the count instead of lowering
it. That is why HEAD reads 18 rather than 16 under the unflagged-glob form, and why the detector has to
be the count, not "did it run something": every under-run value here (1, 3, 5, 7) is non-zero.

Expected: **16 at HEAD**, **20 on W20f's tree** — 17 under `src/keyboard/` (16 `*.test.ts` +
`use-shortcuts.browser.test.tsx`) plus the 3 `core-actions/internal/` files. Those two numbers are the
same file set as `git ls-tree -r --name-only <rev> -- packages/app/src/keyboard
packages/app/src/core-actions` filtered to `.{test,spec}.{ts,tsx}` (16 at HEAD, 20 at `v0.20.2`, where
the 3 `core-actions/internal/` files already exist); see §11. Anything other than 20 on W20f's tree
fails.
`nullglob` hides nothing on that tree — all three patterns match there, so 20 is honest either way,
which is where the earlier revision's 20 came from. It belongs in the wrapper because the same command
read at HEAD gives 18 with it off, and because a pattern that stops matching would otherwise add a
literal line instead of subtracting a file. Re-run the count at HEAD before W20f starts: 16 is the
calibration, and a 18 there means the wrapper lost the `shopt`.

Then run it:

```bash
cd packages/app
bash -O globstar -c 'shopt -s nullglob; npx vitest run src/keyboard/**/*.test.ts src/keyboard/**/*.test.tsx src/core-actions/internal/**/*.test.ts'
```

The set includes `keyboard/internal/sources/electron-browser.test.ts` (§4.5.1's second file) and the
three `core-actions/internal/` tests, among them the rename target `core-bindings.test.ts`. Two of the
20 — `native-shortcuts.browser.test.ts` and `use-shortcuts.browser.test.tsx` — are
`*.browser.test.*`, so `vitest.config.ts`'s `src/**/*.browser.{test,spec}.{ts,tsx}` include routes them
to its `browser` project and they launch Playwright/Chromium. Two browser files in one run is one
browser-project pass, not two, but it is a real cost W20f owns; it is not avoidable, because those two
files are part of the one set the shell hands to vitest.

### 4.6 Rust toolchain before the desktop rebuild

`v0.20.2` adds two Rust trees — `packages/app/gpui/desktop` and
`packages/react-native-enriched-markdown/desktop` — plus `packages/app/gpui/rust-toolchain.toml`
(`channel = "stable"`, `profile = "minimal"`). `rustc` and `rustup` are **not on PATH** in this
checkout (`rustc --version` → command not found). Decide the toolchain source in W20j and check it
before the build:

```bash
nix shell nixpkgs#rustup -c rustup --version && nix shell nixpkgs#rustup -c rustup show
```

That resolves `rustup` from the flake's nixpkgs, not from `rust-toolchain.toml` (`channel = "stable"`),
so "toolchain present" does not pin the compiler version either: record what `rustup show` prints in
the W20j commit before building.

If the desktop rebuild is not in scope for this sync, say so in §8 rather than discovering it at
build time.

### 4.7 W13 overlap — verified, not assumed

The branch carries `257562197` (#11525), `66b57ed3b` (#11533) and `753947a11` (#11547). The previous
plan called these "empty-ish hunks". Measured instead: each commit's patch **reverse-applies cleanly
to `v0.20.2`** (offsets only, no rejects), which means upstream already contains every hunk.

```bash
git archive v0.20.2 <touched files> | tar -x -C /tmp/w13chk
git -C /tmp/w13chk apply -R --check /tmp/w13chk/<sha>.patch   # exit 0 for all three
```

| commit      | files                                                                                                     | reverse-apply |
| ----------- | --------------------------------------------------------------------------------------------------------- | ------------- |
| `257562197` | `pi/cli-runtime.ts`, `pi/cli-runtime.test.ts`                                                             | exit 0        |
| `66b57ed3b` | `pi/agent.ts`, `pi/agent.test.ts`, `pi/test-utils/fake-pi.ts`                                             | exit 0        |
| `753947a11` | `agent-prompt.ts`, `agent-prompt.test.ts`, `client/daemon-client-core.ts`, `client/daemon-client.test.ts` | exit 0        |

"Take upstream" on these files is therefore safe as far as the W13 hunks go. It does not cover the
fork's other 585 lines in `agent-manager.ts` — those are W20d's problem.

## 5. Verification — behavioural, with a method and a threshold

Compile gates are not evidence. Every check below states how it runs, the threshold and the pass
criterion. Nothing here greps for a symbol or waits for a log line.

**5.1 Fork-only guards still wired.** Method: `npm run knip` on the pre-sync tree, then again after
W20g, and diff the two reports. The pre-sync report is captured in W20a step 0, before the checkout, at
a path that outlives `/tmp`:

```bash
NO_COLOR=1 npm run knip > upstream-sync-0.20-manifest/baselines/knip-head.txt 2>&1 || true
NO_COLOR=1 npm run knip > /tmp/knip-after.txt 2>&1 || true          # after W20g
diff upstream-sync-0.20-manifest/baselines/knip-head.txt /tmp/knip-after.txt   # no line about the prefixes below
```

The report is the artifact, not the exit code, which is why neither run is gated on it. Threshold: zero
new entries whose path is one of the fork-only modules (desktop `app-updates-disabled`,
`stores/workspace-pane-maximize-store`, `agent-stream/chat-backdrop`, `subagents/*`,
`server/src/sandbox/*`) and zero new entries for their consumer modules. Pass: the diff has no line
mentioning those prefixes. A symbol count cannot pass this: an unused export is exactly what knip
reports and what a grep cannot see. W20a's gate tests the baseline's shape — a knip section title (the
names in `node_modules/knip/dist/reporters/util/util.d.ts:6`) or the `Knip found no issues` line, plus no
`   at` stack frame — because both runs redirect stderr into the report, so a crash writes a trace into
it and a crash after some sections have printed carries a title as well;
without that step both sides of the diff would be post-sync and the comparison vacuous.

**The knip diff alone cannot see the shape it was chosen for.** `knip.json` lists
`src/**/*.test.{ts,tsx}` as an _entry_ for `packages/app` and `src/**/*.test.ts`/`.test.tsx` for
`packages/server`, so a fork module that keeps its own test but loses every production importer stays
reachable from an entry and knip reports nothing. That is the 0.17.4 updater-bug shape, and two of the
modules named below ship with exactly that test (`workspace-pane-maximize-store.test.ts`,
`chat-backdrop.browser.test.tsx`; the desktop guard has no test at all). The gate therefore has a second
half — one non-test importer per prefix, counted, not grepped for a symbol:

```bash
rg -l --glob '!node_modules' -g '*.{ts,tsx}' -g '!*.test.*' -g '!*.spec.*' -e '<stem>' packages
rg -l --glob '!node_modules' -g '*.{ts,tsx}' -g '!*.test.*' -g '!*.spec.*' -e 'subagents/' packages/app/src \
  | grep -v '^packages/app/src/subagents/'      # directory prefixes: drop intra-directory imports
```

Threshold: at least one line per prefix after W20g. Measured today, on the tree W20a has not touched:

| prefix                                                  | non-test importers today                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `packages/desktop/src/features/app-updates-disabled`    | 2 — `daemon/daemon-manager.ts`, `main.ts`                                       |
| `packages/app/src/stores/workspace-pane-maximize-store` | 2 — `screens/workspace/workspace-screen.tsx`, `components/split-container.tsx`  |
| `packages/app/src/agent-stream/chat-backdrop`           | 1 — `agent-stream/view.tsx`                                                     |
| `packages/app/src/subagents/`                           | 9 outside the directory                                                         |
| `packages/server/src/sandbox/`                          | 12 outside the directory (`.ts` importers only; a `.md` hit is not an importer) |

A prefix that reads 0 has lost its production consumer even where its own test still imports it, and
that is the reading the knip diff cannot produce. **Only this half fails closed.** Both knip runs are
`|| true`: a knip crash on both sides writes two identical reports and diffs clean, and a crash on one
side is a diff no prefix matches. Read the report for shape; the count is the gate.

**knip 5.86.0 does not run on this tree unflagged.** `NO_COLOR=1 npm run knip` dies with
`TypeError: specifier.charCodeAt is not a function` out of
`node_modules/knip/dist/plugins/expo/helpers.js:23`: the expo plugin maps every entry of
`config.plugins` through `getPackageNameFromModuleSpecifier`, and `packages/app/app.config.js` passes
plugin functions (`withPasteInput`, `withAndroidScroll`, `[withAndroidAsyncStorageSize, 64]`, …)
beside the string plugins. `knip.json` is blob `7d8b822` at HEAD and at `v0.20.2`, and the plugin array
is the same at both, so the crash is upstream's and survives the sync. Step 0 captures the baseline
with the one-line guard in `upstream-sync-0.20-manifest/baselines/knip-expo-guard.patch`, applied with
`git apply` from the repo root; `node_modules` is gitignored and `npm ci` overwrites the file, so
re-apply the patch before the post-W20g run. The guarded report reads 2,331 lines over 11 sections.

**5.2 Every workspace dependency resolves into the repo.** Method: for each workspace package, for
each dependency whose name matches a workspace's `name`, resolve the link npm installs for it:
`node -e "console.log(require('fs').realpathSync('node_modules/<dep>'))"` from the repo root (npm hoists
workspace links to the root `node_modules`, so one `realpath` per dep name covers every edge).
`require.resolve('<dep>/package.json')` cannot be the method — it throws `ERR_PACKAGE_PATH_NOT_EXPORTED`
for `@getpaseo/server` (measured), and `node_modules/.pnpm` describes an install this npm workspace does
not make. Threshold: every edge prints a path under `<repo>/packages/` or `<repo>/plugins/`. Pass, the
HEAD measurement: the scan reads all 15 manifests (13 `packages/*` workspaces plus `plugins` plus the
root `package.json`), 8 of them carry workspace edges, and those 22 `dependencies`+`devDependencies`
edges over 9 dep names all resolve in-repo — 0 outside. `packages/plugin/package.json` declares 2 of
them twice (`devDependencies` and `peerDependencies`), so a scan that includes `peerDependencies`
prints 24 lines over the same 22 edges; count edges, not lines. Run after W20b and again after W20i,
because that is where `react-native-enriched-markdown` (Rust), `paseo-compression`, and the restored
`packages/workflows` entry change.

**5.3 Web shell renders.** Method: `npm run build:web --workspace=@getpaseo/app`, serve `dist` against
the dev daemon, load the route list below in a headless browser, capture console and page errors per
route. Routes: `/`, `/sessions`, `/new`, `/open-project`, `/schedules`, `/welcome`, `/settings`,
`/settings/hosts`, `/h/<serverId>`, `/settings/hosts/<serverId>`. Threshold: 0 uncaught page errors and
0 React error-boundary renders on any route; at most 2 console errors per route, all of them
`fetch`/`WebSocket` failures to hosts not present in the harness, listed explicitly. Pass: the build
also clears `npm run check:web-size --workspace=@getpaseo/app` (new in 0.20, and `deploy:web` is now
gated on it, so a bundle over budget blocks the deploy before it blocks anything else).

**5.4 Shortcut overrides survive the rewrite.** Method: dump binding ids from the W20a baseline of
`HEAD`'s `keyboard-shortcuts.ts` and from the post-W20f `core-actions/internal/bindings.ts`, then diff
both against the override store's keying (`@paseo:keyboard-shortcut-overrides`, an id → chord map).
The old set must come from the baseline: `rm -f` in W20a deletes the source file, and this check runs
after W20f.

```bash
M=upstream-sync-0.20-manifest
wc -l < $M/baselines/binding-ids-head.txt                        # 86 — captured in W20a step 0
# the new set: same awk, actionId instead of action
awk '/^[[:space:]]*id: "/{match($0, /"[^"]*"/); id=substr($0,RSTART+1,RLENGTH-2); next} \
     /^[[:space:]]*(action|actionId): "/{if(id!=""){print id; id=""}}' \
  packages/app/src/core-actions/internal/bindings.ts | sort -u > /tmp/ids-new.txt
wc -l < /tmp/ids-new.txt                                         # 88 before W20f's two lines, 90 after
comm -23 $M/baselines/binding-ids-head.txt /tmp/ids-new.txt      # empty after W20f
comm -13 $M/baselines/binding-ids-head.txt /tmp/ids-new.txt      # the 4 workspace-switcher-* ids
```

| step                              | expectation                                                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id dump, old set                  | 86 ids, from `$M/baselines/binding-ids-head.txt`                                                                                                                           |
| id dump, new set                  | 88 upstream ids + the 2 fork maximize ids = 90                                                                                                                             |
| old − new, before W20f's bindings | exactly the 2 `workspace-pane-maximize-toggle-*` ids (measured) — an empty reading here means the baseline was taken after the file was deleted, not that nothing was lost |
| old − new, after W20f             | empty — every id that could key a stored override still exists                                                                                                             |
| new − old                         | exactly the 4 `workspace-switcher-*` ids (`next`/`prev` × web/desktop)                                                                                                     |
| alias table                       | empty by construction; if any id is renamed, write old→new here and migrate the store on first read                                                                        |
| behaviour on a seeded store       | seed `{"workspace-pane-maximize-toggle-cmd-shift-enter-mac":"Cmd+Alt+M"}`, reload, assert the settings sheet shows the override and the chord fires: 1 of 1                |

Pass: all rows hold. Fail on a rename even though the chord still works — the orphaned entry is silent
in the UI and only shows up when the user opens the shortcuts sheet.

**5.5 Protocol compat.** Artifact: the pre-sync `@getpaseo/client`'s `DaemonClient` — the codec variant
that validates every inbound frame (the config comment reads "`DaemonClient` defaults to strict Zod/AOT
validation", against `DaemonClientCore`'s zero-Zod envelope parsing,
`packages/client/src/daemon-client-core.ts:487`, same line at `v0.18.2`), so frames the 0.20.2 daemon
sends are parsed against the 0.18.2 schemas and a frame that does not parse is logged instead of
applied. The level is **warn**:
`this.logger.warn({ msgType, error: parsed.error.message }, "Message validation failed")` at `:7799`
(`v0.18.2`). A correlated response also rejects its waiter at `:7801`
(`rejectWaitersForRequestId`), so a bad response surfaces as a thrown call; an unsolicited frame leaves
only the warn. Built from the branch's pre-sync head, named the way §5.6 names `/tmp/w13-prefix`:

```bash
git worktree add /tmp/w18-client e5d8b4b1e            # the tree W20a has not touched
[ "$(git -C /tmp/w18-client rev-parse HEAD)" = e5d8b4b1e6b69cd7112fae1c3ee87be259224fce ] \
  && echo "w18-client at the pre-sync head"   # `add` fails on an existing path; reuse measures another commit
cd /tmp/w18-client && npm ci && npm run build --workspace=@getpaseo/client
# artifact: /tmp/w18-client/packages/client/dist/daemon-client.js   (build = protocol, relay, then tsc)
```

The artifact is `daemon-client.js`, not `index.js`: `index.js` imports the class but does not re-export
it, and `daemon-client.js` is what the package's `./internal/daemon-client` export points at.

Driver: `packages/server/src/server/daemon-e2e/old-client-compat.test.ts`, a file W20h adds (§6's
third category). It imports `createTestPaseoDaemon` and `pino` from the post-sync tree and hands the
client the two things the old client accepts: `webSocketFactory: (url, options) => new WebSocket(url,
options?.protocols)` and a capturing `Logger` — `{ debug, info, warn, error }`,
`daemon-client-core.ts:225` at `v0.18.2`. The default logger maps `warn` to `console.warn` (`:235`) and
`error` to `console.error` (`:236`); validation failures arrive on the `warn` call, so the capture keeps
the level and the message of every call. The client class itself loads from `PASEO_OLD_CLIENT` (default
the artifact above) through a computed specifier, `await import(pathToFileURL(artifact).href)`: a static
import of `/tmp/w18-client/…` names a module the repo does not contain, and `npm run typecheck` rejects
the file as unresolvable before any gate can run it. The daemon side is the post-W20d daemon with a
capturing stream:

```ts
const records: Array<{ level: number } & Record<string, unknown>> = [];
const daemon = await createTestPaseoDaemon({
  logger: pino({ level: "debug" }, { write: (line) => records.push(JSON.parse(line)) }),
});
```

```ts
type ClientLogEntry = { level: "debug" | "info" | "warn" | "error"; msg: string | undefined };
const clientLog: ClientLogEntry[] = [];
const capture = (level: ClientLogEntry["level"]) => (_obj: object, msg?: string) => {
  clientLog.push({ level, msg });
};
const client = new OldDaemonClient({
  url: `ws://127.0.0.1:${daemon.port}/ws`,
  clientId: "clid_old_client_1", // required by the config (`daemon-client-core.ts:455`)
  webSocketFactory,
  logger: {
    debug: capture("debug"),
    info: capture("info"),
    warn: capture("warn"),
    error: capture("error"),
  },
});
```

Observation points, both arrays in the driver — no file: (1) `records` gains no entry at `level >= 50`
outside the two probe messages, counted over the slice taken immediately before `connect()`; (2)
`clientLog` must contain no entry whose `msg` is `"Message validation failed"`. Neither array is cleared
at any point — a clear deletes the connect window both detectors exist for. The client filter is by
message, not by level, because
`"Skipped message elements this client does not recognize"` (`:7760`) is also a `warn` and is the
expected outcome of a 0.18.2 client meeting a 0.20.2 daemon: it fires for each new field the older
schema tolerates. A level-wide "no warns" rule fails a correct pass. Skipped-elements entries are
printed as pass evidence, not gated. There is no `daemon.log` to count: `createTestPaseoDaemon` defaults
its logger to `pino({ level: "silent" })` and takes an override only through `options.logger`
(`test-utils/paseo-daemon.ts:115` and `:28`, identical at HEAD and `v0.20.2`), so a count over that file
is unobservable by construction. The stream replaces it.

```ts
const PROBE_MESSAGES = new Set(["log-capture probe", "Failed to download file"]);
const baseline = records.length; // immediately before connect()
const unexpected = () =>
  records.slice(baseline).filter((r) => r.level >= 50 && !PROBE_MESSAGES.has(String(r.msg)));
```

The snapshot sits before `connect()` and nothing truncates the array, so `unexpected()` covers the whole
connect window plus the two probes, while records emitted during startup stay readable and outside the
gate.

**Each capture is proven before it is trusted, one probe per half.**

(a) _The stream reaches pino._ Write one record through the instance handed to `createTestPaseoDaemon`
— `logger.error({ probe: "log-capture" }, "log-capture probe")` — then await a tick
(`await new Promise((resolve) => setImmediate(resolve))`) and assert
`records.filter((record) => record.level >= 50 && record.msg === "log-capture probe")` has length 1.
The record stays in the array: it sits before `baseline`, and the name set excludes it either way. The
message term matters: a daemon that logged an error while starting is not the probe, and counting only
`level` would read that as a detection. pino writes to the supplied stream, so an unwired or
wrongly-filtered stream fails on the probe instead of passing the empty reading after it; without this,
"0 records" is also what a logger nobody connected prints. This proves the pino-to-stream edge and
nothing else: the record never passes through the daemon.

(b) _The daemon writes through the logger it was handed._ With the client connected, make the daemon
emit an error record through the same instance. Issue a token with the old client's
`requestDownloadToken(cwd, path)` for a file created in a fresh temp dir
(`file_download_token_request`, dispatched at `session.ts:3826`; the token is issued at
`packages/server/src/server/session/files/workspace-files-session.ts:494`), delete that file, then
``fetch(`http://127.0.0.1:${daemon.port}/api/files/download?token=…`)``. `open()` throws, the handler logs
`logger.error({ err }, "Failed to download file")` (`bootstrap.ts:970` at `v0.20.2`, `:887` at HEAD) and
the response is 404. Assert the 404 **and**
`records.filter((record) => record.level >= 50 && record.msg === "Failed to download file")` has length

1. The record needs no clear: it is one of the two excluded names, and a startup error unrelated to the
   probe sits before `baseline`, so it stays readable without failing the gate — daemon startup belongs to
   W20d's harness gate and §6 step 3. This is the edge (a) cannot see: the record is produced inside the
   daemon, so it fails if `createTestPaseoDaemon` stops passing `options.logger` to `createPaseoDaemon`
   (`test-utils/paseo-daemon.ts:115`, `:28`). The route is bearer-free — `/api/files/download` is in
   `SELF_AUTHENTICATING_ROUTES` (`auth.ts:153`) — so no password is configured for the probe.

(c) _The client writes into the injected logger._ After `connect()`, assert `clientLog` contains at least
one entry with `msg === "DaemonClientTransition"` — the connection-state transition the client logs at
debug (`daemon-client-core.ts:8044` at `v0.18.2`). `clientLog` is not cleared either; the gate is a
message filter, so the transition entry cannot contaminate it. Without this, the empty `"Message
validation failed"` filter is also what a logger the client never received prints.

Order: probe (a), `baseline = records.length`, then `connect()`, then (c), then (b), then
`fetchAgents({ subscribe: {} })` and one terminal. Threshold: all three calls resolve with payloads the
0.18.2 schemas accept, `unexpected()` is empty, and `clientLog` has 0 entries with `msg === "Message
validation failed"`. Pass: the old client reaches the sessions list and opens the terminal, and every
feature it does not know degrades behind its `features.*` flag rather than throwing. Each empty reading
has a probe that fires when its wiring breaks: (c) shows the client holds the logger — a frame that does
not parse lands as a `"Message validation failed"` warn on it — and (b) shows `records` was fed from
inside the daemon. A daemon that rejects the old handshake leaves nothing in `unexpected()`: every
deliberate rejection path logs at warn, level 40, below the gated `level >= 50` (`websocket-server.ts:1227`
disallowed host, `:1236` origin, `:1269` invalid daemon password, `:1833` missing hello, `:2200`
protocol version, `:2212` empty clientId, at `v0.20.2`), so the rejection is printed, not gated. A throw
out of hello handling is the exception and logs at error (`:2354`, `:3544`), which lands in
`unexpected()` and fails the gate — the loudest outcome, not a silent one. The
failure surfaces as `connect()` never resolving — the promise is resolved only from the
`HELLO_SERVER_INFO` branch (`daemon-client-core.ts:8269` at `v0.18.2`) — so the "all three calls
resolve" threshold catches it by timing out. The recon's verdict (20 additive RPCs, 10 additive flags,
3 widening field changes) predicts the pass; the check is what proves it.

The daemon state is fixed after W20d because W20d is the last wave that edits `packages/server`;
W20c touches protocol, plugin and client only, so "post-W20c daemon" named a daemon that had not
changed yet. The check itself runs in W20h, which is where the regenerated validators are ready.

**5.6 Agent send survives a slow provider start.** Method: the `fake-pi` harness
(`packages/server/src/server/agent/providers/pi/test-utils/fake-pi.ts`) driven through the in-process
daemon harness, so the real `DaemonClient.sendAgentMessage` deadline is in play. There is no latency
parameter to configure: hold the prompt with `holdNextPrompt()` (`fake-pi.ts:252`; `:242` at
`v0.20.2`), send, then `vi.useFakeTimers()` + `await vi.advanceTimersByTimeAsync(<latency>)` +
`answerHeldPrompt()` (`fake-pi.ts:266`; `:256` at `v0.20.2`) — the same shape
`cli-runtime.test.ts:394` uses at the provider layer (`:396` at `v0.20.2`, with the 120 s advance at
`:405`/`:407`). Latencies **0 ms** (baseline), **59 000 ms** (negative control) and **90 000 ms**
(the discriminating one), 20 iterations each.

The latency has to be named against a constant. Three bounds sit in the chain, plus the provider budget
the old bound violated (same values at HEAD and at `v0.20.2`; line numbers are given for both because
§5.6 runs after the merge):

| constant                             | value     | where (HEAD / `v0.20.2`)                      | what it bounds                                                                                                                                                                             |
| ------------------------------------ | --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DEFAULT_PI_RPC_TIMEOUT_MS`          | `60_000`  | `pi/agent.ts:158` / `:143`                    | the pi provider's default control-plane request; `prompt()` escapes it by passing `JSONL_RPC_NO_TIMEOUT` (`null`, `jsonl-rpc-process.ts:15`) at `cli-runtime.ts:140`                       |
| `AGENT_RUN_START_TIMEOUT_MS`         | `120_000` | `server/agent/agent-prompt.ts:333` / `:386`   | the daemon's bound on a run reaching "started" after dispatch; `753947a11` (W13's #11547) raised it from `60_000`                                                                          |
| `SLOWEST_PROVIDER_STARTUP_BUDGET_MS` | `90_000`  | `server/agent/agent-prompt.test.ts:22`        | the slowest provider startup budget the pre-fix 60 s bound violated; the fix's own test asserts the outer bound sits above it                                                              |
| `SEND_AGENT_MESSAGE_TIMEOUT_MS`      | `150_000` | `client/daemon-client-core.ts:1213` / `:1446` | the client's deadline for `send_agent_message_request`, added by the same commit; before it, `sendAgentMessage` fell back to `DEFAULT_SESSION_RPC_TIMEOUT_MS = 60_000` (`:1211` / `:1444`) |

For a single latency L against the pre-fix tree the bounds are 60 000 (daemon run-start **and** the
client's default), so the regions are:

| L (ms)         | pre-fix tree                                                   | merged tree       | discriminates? |
| -------------- | -------------------------------------------------------------- | ----------------- | -------------- |
| 0              | passes                                                         | passes            | no — baseline  |
| 59 000         | passes — below both 60 000 bounds                              | passes            | no — control   |
| **90 000**     | **fails**: run-start abort at 60 000, client default pre-empts | passes at 120 000 | **yes**        |
| 120 000 and up | fails                                                          | fails at 120 000  | no — outside   |

The discriminating band is therefore the open interval (60 000, 120 000), not a point: every value in
it separates the two trees, and both endpoints fail with the fix present — 120 000 is the closed upper
edge of the **failing** region, so a check at 120 000 can never pass and would be loosened by the first
implementer to run it. 90 000 is the interior point that names a referent: `SLOWEST_PROVIDER_STARTUP_BUDGET_MS`,
the budget the old 60 s bound cut off, with 30 s to each boundary.

Threshold: 0 `send_agent_message_request` timeouts and 0 dropped turns across all 60 iterations, and
the 90 s case must resolve with the ack carrying the same `requestId` the fake recorded (the assertion
`cli-runtime.test.ts:394` / `:396` makes one layer down). Pass criterion:

| run                                                         | 0 ms | 59 000 ms | 90 000 ms |
| ----------------------------------------------------------- | ---- | --------- | --------- |
| merged tree (this branch)                                   | pass | pass      | **pass**  |
| pre-fix tree, `git worktree add /tmp/w13-prefix 753947a11^` | pass | pass      | **fail**  |

The pre-fix run is the negative control that proves the harness can see the bug at all; without it, a
90 s pass only says the harness ran. 59 000 is the second control: it sits below every bound, so if it
fails on either tree the harness is measuring something other than the timeout chain. Run the pre-fix
worktree from `/tmp/w13-prefix` after `npm ci` there — it needs its own install, and it must not reuse
this checkout's `node_modules`.

**The driver reaches the pre-fix tree by copy, with no back-ported import.** It is one file,
`packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts`, written by W20d (§6's third
category): W20d's gate runs the merged-tree row of the table above, and this check adds the two
`/tmp/w13-prefix` rows. Every module it imports exists at `753947a11^` at the same relative path with the same export
name: `../test-utils/paseo-daemon.js` (`createTestPaseoDaemon`, `logger` option at `:28`),
`../test-utils/daemon-client.js` (`DaemonClient`, a subclass of `@getpaseo/client`'s, so that tree's
60 s session default is the deadline in play), `../agent/providers/pi/agent.js` (`PiRpcAgentClient` at
`:2764`, `runtime` option) and `../agent/providers/pi/test-utils/fake-pi.js` (`FakePi`, `latestSession()`
`:109`, `holdNextPrompt()` `:242`, `answerHeldPrompt()` `:256`). The pre-fix row is produced by:

```bash
DRIVER=$PWD/packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts
git worktree add /tmp/w13-prefix 753947a11^
[ "$(git -C /tmp/w13-prefix rev-parse HEAD)" = "$(git rev-parse 753947a11^)" ] \
  && echo "w13-prefix at the pre-fix commit"   # `add` fails on an existing path; reuse measures another commit
cp "$DRIVER" /tmp/w13-prefix/packages/server/src/server/daemon-e2e/
cd /tmp/w13-prefix && npm ci
npx vitest run packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts --bail=1
```

The pre-fix daemon takes an injected pi client — `pi-rewind.real.e2e.test.ts:485` at that revision reads
`agentClients: { pi: new PiRpcAgentClient({ logger }) }` into `createTestPaseoDaemon` — so nothing else
is wired. Two things the driver must not use: `createTestAgentClients()` (its fake set has no `pi`
member at either revision, so the daemon would route to a real binary) and `cli-runtime.test.ts`'s case at
`:396` (120 000 advanced at `:407`) as the control — it has no daemon and no client in the path, so it
exercises neither bound and passes on both trees.

This is #11533/#11547, the bug W13 fixed; the patches are verified present at `v0.20.2` (§4.7), so a
failure here means the merge broke the call path, not the fix.

**5.7 Provider update inside the sandbox.** Method: on this Mac (single-user, `docs/sandbox.md`
configuration), run `provider.installation.update` for one provider whose installer writes outside
`~/.paseo`. Threshold: completes within a 10-minute deadline, or fails with an explicit deadline error.
Pass: the failure is never a sandbox denial (`sandbox-exec: deny file-write`), and the declared install
and state dirs in `docs/sandbox.md` are sufficient without widening them.

**5.8 Behaviour breaks that land in clean files.** Method: exercise each on a deployed or dev daemon
through the app. `.localhost` service URL → open a workspace service and read the URL the app opens
(expect `localhost:<port>`); loopback origin → connect from `127.0.0.1` and from a tailnet address
(expect the first accepted, the second rejected); worktree base → create a worktree with no explicit
base in a repo with a stale local `main` (expect it to branch from `origin/main`). Threshold: one
observation each. Pass: observed behaviour matches the recon, or the deviation is recorded here as a
fork decision.

**5.9 Postinstall and lockfile.** Method: `rm -rf node_modules && npm ci`, then
`node --test scripts/postinstall-patches.test.mjs` (the test exists at HEAD and at `v0.20.2`, and
`.github/workflows/ci.yml:154` runs it), then measure the patch list. The file W20b lands configures
**16** entries with **16** patch files — HEAD configures 11 with 15, ten of which can ever apply.

| check                | HEAD (before W20b)                                                                       | post-W20b (`v0.20.2`'s file)               |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------ |
| configured entries   | 11                                                                                       | 16                                         |
| entries present      | 10 — the 11th is structurally absent, see the HEAD note                                  | 16, all real install paths in the lockfile |
| patch files          | 15                                                                                       | 16                                         |
| patch files consumed | 10 — `@gorhom+portal`, `mermaid`, `node-pty`, `react-dom`, `react-native` match no entry | 16 — every prefix matches exactly one file |

Measured with `grep -c 'nodeModulesPath:'`, `ls patches | wc -l`, and the two `node -e` checks below
at both revisions.

**Threshold: all sixteen post-W20b entries print `PRESENT`, and all sixteen patch files are consumed.**
The previous revision named only the ten entries that exist today, so six could be missing — including
both nested additions — while the gate reported success. Not one of the sixteen is structurally absent,
so there is no exempt row: each path is a real install location in `v0.20.2`'s `package-lock.json`, and
each already exists in this checkout at the lockfile's version (`installed=` column, measured today).
The four nested paths are the ones a hoist would move; if one prints `ABSENT`, the merge changed module
resolution and the lockfile — not the threshold — is what gets fixed.

| #   | `nodeModulesPath`                                   | expected  | patch file                                         | lockfile / installed |
| --- | --------------------------------------------------- | --------- | -------------------------------------------------- | -------------------- |
| 1   | `node_modules/expo-modules-core`                    | `PRESENT` | `expo-modules-core+57.0.23.patch`                  | 57.0.23              |
| 2   | `node_modules/react-native-unistyles`               | `PRESENT` | `react-native-unistyles+3.2.4.patch`               | 3.2.4                |
| 3   | `node_modules/@gorhom/portal`                       | `PRESENT` | `@gorhom+portal+1.0.14.patch`                      | 1.0.14               |
| 4   | `node_modules/react-dom`                            | `PRESENT` | `react-dom+19.2.3.patch`                           | 19.2.3               |
| 5   | `node_modules/react-native-reanimated`              | `PRESENT` | `react-native-reanimated+4.5.5.patch`              | 4.5.5                |
| 6   | `node_modules/@legendapp/list`                      | `PRESENT` | `@legendapp+list+3.7.1.patch`                      | 3.7.1                |
| 7   | `node_modules/react-native-draggable-flatlist`      | `PRESENT` | `react-native-draggable-flatlist+4.0.3.patch`      | 4.0.3                |
| 8   | `node_modules/react-native-gesture-handler`         | `PRESENT` | `react-native-gesture-handler+2.32.0.patch`        | 2.32.0               |
| 9   | `node_modules/@gorhom/bottom-sheet`                 | `PRESENT` | `@gorhom+bottom-sheet+5.2.14.patch`                | 5.2.14               |
| 10  | `packages/app/node_modules/react-native-svg`        | `PRESENT` | `react-native-svg+15.15.4.patch`                   | 15.15.4              |
| 11  | `packages/app/node_modules/lucide-react-native`     | `PRESENT` | `lucide-react-native+1.50.0.patch`                 | 1.50.0               |
| 12  | `node_modules/react-native`                         | `PRESENT` | `react-native+0.86.3.patch`                        | 0.86.3               |
| 13  | `node_modules/@mattermost/react-native-paste-input` | `PRESENT` | `@mattermost+react-native-paste-input+2.0.1.patch` | 2.0.1                |
| 14  | `node_modules/mermaid`                              | `PRESENT` | `mermaid+11.16.0.patch`                            | 11.16.0              |
| 15  | `packages/server/node_modules/@opencode-ai/sdk`     | `PRESENT` | `@opencode-ai+sdk+1.14.46.patch`                   | 1.14.46              |
| 16  | `packages/server/node_modules/node-pty`             | `PRESENT` | `node-pty+1.2.0-beta.15.patch`                     | 1.2.0-beta.15        |

```bash
# presence: 16 PRESENT, 0 ABSENT
grep -c 'nodeModulesPath:' scripts/postinstall-patches.mjs      # 16
node -e 'const fs=require("fs");const s=fs.readFileSync("scripts/postinstall-patches.mjs","utf8");for(const m of s.matchAll(/nodeModulesPath:\s*"([^"]+)"/g))console.log((fs.existsSync(m[1])?"PRESENT ":"ABSENT  ")+m[1])' | sort > /tmp/patched.txt
grep -c '^PRESENT' /tmp/patched.txt    # 16
grep -c '^ABSENT'  /tmp/patched.txt    # 0

# consumption: every prefix matches exactly one patch file, and no file is left over
node -e '
const fs=require("fs");
const src=fs.readFileSync("scripts/postinstall-patches.mjs","utf8");
const files=fs.readdirSync("patches").filter(f=>f.endsWith(".patch"));
const entries=[...src.matchAll(/nodeModulesPath:\s*"([^"]+)",\s*\n\s*patchPrefix:\s*"([^"]+)"/g)];
const used=new Set();
for(const [,p,pre] of entries){const m=files.filter(f=>f.startsWith(pre));if(m.length!==1)console.log("PREFIX",pre,m.length);m.forEach(f=>used.add(f));}
console.log("entries",entries.length,"files",files.length,"consumed",used.size,"unconsumed",files.length-used.size);
'   # entries 16 files 16 consumed 16 unconsumed 0, no PREFIX line
```

`startsWith` is the script's own test (`patchFiles.filter(file => file.startsWith(patchPrefix))`), and
it matters: `lucide-react-native+1.50.0.patch` _contains_ `react-native+`, so a substring match counts
the `react-native` entry twice (measured: 2 files for that prefix by substring, 1 by prefix) and would
hide a genuinely orphaned patch.

`npm ci` output is the other half of the gate: it must contain neither
`postinstall-patches: removed … because its patch did not apply` nor
`postinstall-patches: patch-package failed to spawn`, the script's only two failure strings, each of
which ends in `process.exit(1)` (lines 122–128 and 151 at HEAD; 179–185 and 208 after W20b). There is no
"patch target missing" string, which is why the earlier threshold passed vacuously. The skip at
`files.length === 0 → continue` (line 108; 165 after the merge) and the early exit at
`installedPackages.length === 0` (line 96; 153 after the merge) are why consumption is counted rather
than assumed.

**HEAD context, before W20b replaces the file.** HEAD's eleven entries include
`packages/app/node_modules/react-native-enriched-markdown`, which is **structurally absent**: the root
`node_modules/react-native-enriched-markdown` is a symlink to `../packages/react-native-enriched-markdown`,
an in-repo workspace, so npm never installs a copy under `packages/app/node_modules/` and 11/11 is
unreachable at any commit. That entry has no patch file, so the script would skip it at
`files.length === 0`. It is also the reason 15 patch files are configured against only 10 usable
entries at HEAD, and the reason the consumption check above prints
`PREFIX react-native-enriched-markdown+ 0` when it is run against HEAD's script — one `PREFIX` line
whose count is 0. None of this carries into W20b: `v0.20.2`'s file drops that entry, which is why the
post-W20b table above has sixteen honest `PRESENT` rows, no `PREFIX` line and no exemption.

## 6. Landing

### Step 0 — rollback refs, before anything touches `main`

```bash
git tag pre-upstream-sync-0.20.2 main          # new name; the 0.17.4 restore point already exists
git rev-parse pre-upstream-sync-0.20.2 main     # same sha
git push casa pre-upstream-sync-0.20.2
```

Triggers for using it: casa's daemon fails to start twice from a fresh `build:server`; any §5 check
that regresses a fork feature with no fix in sight; a data-loss symptom in host-side chat history or
the message queue (0.19 moved persistence — `docs/data-model.md` has no migrations, so a bad write is
not recoverable by rolling back the code).

Procedure: `git reset --hard pre-upstream-sync-0.20.2` on `main`, `git push --force casa main`, then on
casa `git fetch && git reset --hard origin/main && npm ci && npm run build:server && systemctl --user
restart paseo`. Pre-sync app with pre-sync daemon is the pre-sync state, so no protocol cleanup. If the
merge landed with `--no-ff`, prefer `git revert -m 1 <merge>` — it keeps `main` fast-forwardable for
casa's `git pull --ff-only`.

### The ancestry question — decided, with the audit that justifies it

`v0.18.2` is not an ancestor of this branch — `git rev-list --count HEAD..v0.18.2` = 653 upstream
commits missing, `git rev-list --count v0.18.2..HEAD` = 248 fork-only commits present — so this is a
third replay unless ancestry is recorded. Recording it early is the measured trap from
0.17.4: `git merge -s ours` over a tree that still lacks upstream files makes the next merge compute
against the wrong base.

Decision: record it at the end of W20i, and only if this audit passes.

```bash
git diff --name-status v0.20.2 > /tmp/completeness.txt
wc -l /tmp/completeness.txt     # every line must be justified as fork-intentional
```

The audit is complete when each remaining path is one of: a fork-only addition (sandbox, subagents,
chat-backdrop, pane-maximize store, updater-disabled, W13 fixes), a fork divergence recorded in
`contested.tsv`, a path this sync diverged from `v0.20.2` to carry a fork feature (§4.2/§4.5
destinations, and any file a wave adds to run a gate), a `COMPAT(` carrier, or an out-of-scope path
listed in §8. Any path that is neither blocks the ancestry merge — not the landing.

The third category exists because the sync itself diverges `apply.txt` files from `v0.20.2`: four are
`apply=1, contested=0`, so no `contested.tsv` row can ever carry them, and `git diff --name-status
v0.20.2` lists every one. They are the only expected third-category members that come from `apply.txt`:

| path (all under `packages/app/src/core-actions/internal/`) | carried fork content                                                                               | source                |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------- |
| `bindings.ts`                                              | the two maximize bindings, `terminal: false` on `command-center-toggle-cmd-k-mac`, 2 `COMPAT(...)` | §4.5 pieces 3–4, §4.2 |
| `sections.ts`                                              | the `tabs-panes` row with `labelKey: "workspace.tabs.actions.maximizePane"`                        | §4.5 pieces 1–2       |
| `actions.ts`                                               | `paseo/workspace.pane.maximize-toggle`, `context: "workspace"`                                     | §4.2                  |
| `core-bindings.test.ts`                                    | the seven ported assertions                                                                        | §4.5.1, §4.3's R052   |

The rest of the category is the paths this plan adds and no upstream revision has. Each one names the
wave that adds it and the gate that runs it, because an added file with no owner is a file that first
compiles after the plan is finished:

| added path                                                                   | added by | run by                                                                 |
| ---------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------- |
| `packages/server/src/server/daemon-e2e/agent-send-slow-start.test.ts` (§5.6) | W20d     | W20d's gate (merged-tree row); §5.6 for the two `/tmp/w13-prefix` rows |
| `packages/server/src/server/daemon-e2e/old-client-compat.test.ts` (§5.5)     | W20h     | W20h's gate                                                            |
| `upstream-sync-0.20-manifest/` — 12 paths, counted below                     | W20a     | W20a's gate reads them (§5.1, §5.4)                                    |

Twelve is the count after W20a step 0: `ls -1 upstream-sync-0.20-manifest` = 10 entries today
(`README.md`, `apply.txt`, `contested.tsv`, `contested.txt`, `delete.txt`, `generate.sh`, `measure.mjs`,
`renames.tsv`, `resolutions.tsv`, `wave.awk`), plus the one file already in `baselines/`, plus
`knip-head.txt` written by step 0. Nothing else in the audit is an added file.

Measured today: `grep -cx <path> upstream-sync-0.20-manifest/apply.txt` = 1 and `contested.txt` = 0 for
all four, and the diff lists them (`D` today — present at `v0.20.2`, absent at HEAD; `M` after W20f
modifies what W20a applied). Any other `M` under `core-actions/`, or any path in the four that the
audit cannot place, is unexplained and blocks. Then:

```bash
git merge --no-ff -s ours v0.20.2   # tree already contains its content; buys the next sync a real base
```

If the audit cannot be completed, land without the ancestry claim and write the reason here. What
must not happen is repeating 0.17.4's 702 untaken upstream files: the manifest applies the whole delta
this time, so the expected output is the five categories above and nothing else — checkable, because the
third category's members are named (four diverged `apply.txt` files, two added test files, the manifest
directory) and the other four are set predicates over `contested.tsv`, `COMPAT(` and §8.

### Steps

1. Merge `sync/0.18.2` (renamed `sync/0.20.2`) into `main`: `git merge --no-ff sync/0.20.2`. `main` is an
   ancestor of the branch (`git rev-list --count HEAD..main` = 0, 21 commits behind), so nothing can
   conflict and the merge commit's tree **is** the sync tree — 2,094 paths differ from `main` today
   (554 A / 1,522 M / 16 D / 2 R, from `git diff --name-status -M main HEAD`). "Tree unchanged" belongs
   to the `-s ours` ancestry merge above, which writes a commit without taking content; step 1 delivers
   all 2,094 paths, which is why step 2 has something to deploy.
2. `git push casa main`; on casa `git pull --ff-only`, `npm ci`, `bash -s` for the build (its login
   shell is fish), `npm run build:server`, then `cp $PASEO_HOME/daemon.log /tmp/daemon-before.log` and
   only then `systemctl --user restart paseo`. The copy belongs here, not in step 3: taken after the
   restart it compares the file to itself and `comm -13` reads empty.
3. Discriminating checks: `dist/scripts/supervisor-entrypoint.js` mtime earlier than the worker start
   time; a 0.20.2-only module present in `dist` (pick one from `apply.txt` under
   `packages/server/src`); `paseo daemon status` reports the new pid and `listen 0.0.0.0:6767`; and
   **zero `msg` values at `level >= 50` that the pre-restart window did not already carry** — threshold
   0 new, because a threshold of "each one named" accepts every outcome. Step 2 took the copy, so this
   step only diffs the distinct messages:

   ```bash
   l50() { node -e 'const fs=require("fs");const s=new Set();for(const l of fs.readFileSync(process.argv[1],"utf8").split("\n")){try{const r=JSON.parse(l);if((r.level??0)>=50)s.add(r.msg??"<none>")}catch{}}for(const m of [...s].sort())console.log(m)' "$1"; }
   l50 /tmp/daemon-before.log > /tmp/l50-before.txt && l50 $PASEO_HOME/daemon.log > /tmp/l50-after.txt
   comm -13 /tmp/l50-before.txt /tmp/l50-after.txt    # empty; anything printed stops the deploy here
   ```

   The comparison is what makes 0 honest: a casa daemon with a pre-existing provider error keeps that
   error in both windows and passes, while a merged-daemon startup failure appears only after. Both
   windows parse the pino JSON directly, so rotation or truncation on restart changes nothing — the
   sets are compared, not offsets. `daemonVersion` now reads `0.20.2` — that distinguishes
   this build from the pre-sync build, not from an upstream 0.20.2 build.

4. kefir: `git fetch origin && git rebase origin/main`, `npm ci`, `npm run build:server`,
   `launchctl kickstart -k gui/502/sh.paseo.daemon`, build and restart adjacent, because `KeepAlive`
   turns a stray kill into a silent relaunch.
5. Run §5 against the deployed daemons where the check names a host, and against the in-process
   harness everywhere else. The 0.17.4 sync never exercised the UI; do not repeat that. Record §1's two
   floor commands here for casa and kefir — `nix shell nixpkgs#nodejs_22 -c node -v` and
   `claude --version` — and write the strings into §1 rather than "verified".

The casa and kefir commands in steps 2–4 (`systemctl --user restart paseo`, `bash -s`,
`launchctl kickstart -k gui/502/sh.paseo.daemon`, the `git rebase origin/main`) are **unverified
until they run**: they were written from prior syncs, not from a session on either host in this one. If
one differs, the deploy stops there and the difference goes into this section.

## 7. `COMPAT(` backlog after the merge

Measured: **232 tracked files** under `packages/` carry a `COMPAT(` marker at HEAD, 238 at `v0.18.2`,
258 at `v0.20.2` (`git grep -l "COMPAT(" <rev> -- packages | wc -l`). Distinct tag names at HEAD: 314.

The merge does not create the backlog; it grows it by upstream's 10 new tags (`agentMessageQueue`,
`daemonToolsConfig`, `pluginRegistryScorecards`, `providerSwitching`, `routedNetworkTunnel`,
`timelineRewindOperations`, `workspaceScriptTunnels`, `frameCodecs`, `connectedClients`,
`daemonPasswordManagement`) and by any shim whose carrier file the fork deletes. After W20i:

- `git grep -c "COMPAT(" -- packages | sort -t: -k2 -rn | head -20` to record the top carriers.
- Every tag whose carrier is a file in `delete.txt` is re-homed or dropped with a note; the only one
  measured is `COMPAT(workspaceArchiveShortcutOverride)` (§4.2).
- Fixing the 314 tags is not this sync. Record the number in the commit message so the next one has a
  baseline; do not start the cleanup mid-merge.

## 8. Out of scope

| item                                                                | why                                                                                                                                                                          |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.20.2..upstream/main` (83 commits)                               | no changelog, still moving; includes per-agent capability tokens and the History-page removal. Its clean-apply rate is unmeasured — do not project this delta's rate onto it |
| CI workflow rewrites (`.github/workflows`, 13 files, one contested) | taken only where `apply.txt` includes them; no GitHub-side verification this sync                                                                                            |
| Fork feature work                                                   | this branch syncs; feature work waits                                                                                                                                        |
| Fastlane / store metadata                                           | `apply.txt` only, no store interaction                                                                                                                                       |
| Desktop shipping (signing, notarization)                            | W20j builds; it does not ship                                                                                                                                                |

## 9. Risk register

| risk                                                                          | trigger                                                         | mitigation                                                                                                                                                                                          |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A skipped upstream modification leaves a file at v0.18.2 and compiles         | stale or partial manifest                                       | regenerate with §2's script; re-run the four invariants; the 2563-path union is the check                                                                                                           |
| A deleted-path batch silently aborts and 50 files survive                     | `xargs git checkout` over a list containing deletions           | deletions never enter `apply.txt` (§2); `git ls-files <delete paths>` = 0 after W20a                                                                                                                |
| Orphaned rename source keeps an old test passing against dead modules         | rename sources not deleted                                      | `delete.txt` carries all 12; `rg` importer sweep in §4.3                                                                                                                                            |
| Lockfile regenerated after a typecheck gate, so every failure is misdiagnosed | lockfile work deferred past W20b                                | W20b runs before any type gate; `npm ci` from empty `node_modules` is its gate                                                                                                                      |
| `zod-aot` emitter patch stops applying after the zod bump                     | new lockfile, `generate:validators` throws                      | W20b gate; the script throws `zod-aot emitter shape changed` rather than emitting quietly                                                                                                           |
| Protocol validators describe pre-merge frames                                 | hand-merged `messages.ts`                                       | W20h: generate twice, second run byte-identical; validation tests; old-client compat (§5.5)                                                                                                         |
| A fork fix silently reverts on a contested file                               | "take upstream" on `agent-manager.ts`, `delivery.ts`            | W13 verified by reverse-apply (§4.7); per-file ledger; §5.6 send test                                                                                                                               |
| Shortcut overrides orphaned by the action-model rewrite                       | id rename in `bindings.ts`                                      | §5.4 id dump + alias table; a rename fails the gate even if the chord works                                                                                                                         |
| Fork-authored tests assert behaviour the merged source no longer has          | "take upstream" on 67 test files                                | one owner per test file (§3); W20d runs them as a diagnostic, W20g resolves them; deleting an assertion requires naming the behaviour that loses coverage                                           |
| A fork shortcut lands invisible or unported                                   | `keyboard-shortcuts.ts` re-homed without its label or its tests | §4.5's four pieces + §4.5.1's seven assertions are W20f's gate; the row must render in all 9 locales                                                                                                |
| An importer survives a rename and resolves to nothing                         | rename source deleted, importer not moved                       | §4.3's sweep with the measured 37-file baseline; any `apply.txt` hit is a manifest bug, any `contested.txt` hit names its wave                                                                      |
| A wave gate passes over a list that never ran                                 | `xargs`/set-equality gate misread                               | W20a's `diff /tmp/expected.txt /tmp/landed.txt` compares 2,563 paths, not output shape                                                                                                              |
| A wave resolves contested paths without recording them                        | `resolutions.tsv` rows lag the wave that owns them              | each wave's gate diffs its own rows against `wave.awk`'s slice (§4.1: 8 / 5 / 49 / 80 / 6 / 65 / 35); W20i's whole-table comparison is confirmation, and a path filed under the wrong wave fails it |
| One contested path is resolved twice by two waves                             | scope overlap between waves                                     | §3 names one owner per path — the lockfile, hash, postinstall script and 5 manifests are W20b's, which is what the earlier split left ambiguous; `uniq -d` on column 1 fails a duplicate            |
| Fork guard loses its importers (0.17.4's updater bug)                         | resolution in upstream's favour                                 | §5.1 knip baseline diff **and** the per-prefix non-test importer count, not a symbol grep                                                                                                           |
| Postinstall patches silently stop applying                                    | contested `postinstall-patches.mjs`, new lockfile               | §5.9 `npm ci` from empty tree + `postinstall-patches.test.mjs`                                                                                                                                      |
| Version floors met by accident                                                | host Node not flake-pinned                                      | §1 checks the nix-pinned binary, not `node -v`; Claude CLI check is a named step with a command                                                                                                     |
| Desktop rebuild blocked by missing Rust                                       | `rustc` absent today                                            | §4.6 decides the toolchain source before W20j                                                                                                                                                       |
| `main`/casa broken mid-sync                                                   | work on `main`                                                  | branch discipline; step 0 rollback tag; `main` untouched until §6                                                                                                                                   |

## 10. Effort

Estimate, not measurement — no wave here has been timed.

| wave                                  | estimate                                                                         | note                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| W20a manifest apply / delete / rename | 0.5 d                                                                            | mechanical, one commit                                                          |
| W20b package.json + lockfile + npm ci | 1 d                                                                              | 5 contested manifests + lockfile + hash + postinstall script, one full `npm ci` |
| W20c protocol / plugin / client       | 1.5 d                                                                            | consumers move with the protocol                                                |
| W20d server contested + state move    | 4–5 d                                                                            | 49 src files, three of them a design reconciliation                             |
| W20e app contested (non-keyboard)     | 2–3 d                                                                            | 80 entries, i18n parity included                                                |
| W20f keyboard / core-actions rewrite  | 2 d                                                                              | 6 contested paths, the four churn pieces, 7 ported assertions, id dump          |
| W20g fork-authored tests              | 3 d                                                                              | 65 files, 10,259 fork lines; 9 of them under Playwright                         |
| W20h validators + protocol compat     | 0.5 d                                                                            | mostly verification                                                             |
| W20i versions + tail                  | 1 d                                                                              | cli/desktop/docs/public-docs, 35 rows                                           |
| W20j desktop build + runtime checks   | 1–2 d                                                                            | depends on the Rust toolchain decision                                          |
| §6 land + casa + kefir                | 0.5 d                                                                            |                                                                                 |
| **total**                             | **17–20 d** single-threaded; waves are parallelisable by package once W20b lands |                                                                                 |

## 11. Measurements — command and value

Run on `sync/0.18.2` at `e5d8b4b1e`. `BASE=v0.18.2 TARGET=v0.20.2`.

```bash
node upstream-sync-0.20-manifest/measure.mjs      # prints every row of this table, 20 s
bash upstream-sync-0.20-manifest/generate.sh      # prints base/target/head and the four counts
```

| figure                                                   | value                                                                                                                                                                      | how                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| delta entries / status split                             | 2551 (711 A, 46 D, 1782 M, 12 R)                                                                                                                                           | `git diff --name-status -M $BASE $TARGET`                                                                                                                                                                                                          |
| delta paths, both rename sides                           | 2563                                                                                                                                                                       | same, reading columns 2 and 3                                                                                                                                                                                                                      |
| delta lines                                              | +246,565 / −38,577                                                                                                                                                         | `git diff --numstat $BASE $TARGET`, summed                                                                                                                                                                                                         |
| branch divergence from `$BASE`                           | 558 files, +20,772 / −30,839                                                                                                                                               | `git diff --numstat $BASE HEAD`, counted and summed                                                                                                                                                                                                |
| apply / delete / contested / renames                     | 2265 / 50 / 248 / 12                                                                                                                                                       | `bash upstream-sync-0.20-manifest/generate.sh`                                                                                                                                                                                                     |
| fork-modified deletions                                  | 8                                                                                                                                                                          | column 2 of `contested.tsv` = `fork-modified-deletion`                                                                                                                                                                                             |
| contested test files                                     | 67 files, 10,291 of 34,020 churn lines                                                                                                                                     | `contested.tsv` filtered on `.{test,spec}.`, `git diff --numstat $BASE HEAD --` those paths                                                                                                                                                        |
| keyboard + core-actions delta entries                    | 67 (30 A / 25 M / 9 D / 3 R)                                                                                                                                               | `git diff --name-status -M $BASE $TARGET -- packages/app/src/keyboard packages/app/src/core-actions`                                                                                                                                               |
| binding ids: HEAD / `$TARGET` / shared                   | 86 / 88 / 84                                                                                                                                                               | `id:` fields adjacent to `action`/`actionId` in `keyboard-shortcuts.ts`, `bindings.ts`                                                                                                                                                             |
| `COMPAT(` carrier files: HEAD / `$BASE` / `$TARGET`      | 232 / 238 / 258                                                                                                                                                            | `git grep -l "COMPAT(" <rev> -- packages`, line count                                                                                                                                                                                              |
| distinct `COMPAT(` tags at HEAD                          | 314                                                                                                                                                                        | `git grep -h "COMPAT(" HEAD -- packages`, tags extracted, deduplicated                                                                                                                                                                             |
| i18n resource files / leaf keys in `en.ts`               | 11 files (9 locales) / 2650                                                                                                                                                | `ls packages/app/src/i18n/resources`; leaf-key line count in `en.ts`                                                                                                                                                                               |
| web route files                                          | 28                                                                                                                                                                         | `git ls-files packages/app/src/app`, `.tsx` entries                                                                                                                                                                                                |
| Rust on PATH                                             | absent                                                                                                                                                                     | `rustc --version` → command not found                                                                                                                                                                                                              |
| `checkout` with one unknown pathspec                     | aborts, applies nothing                                                                                                                                                    | scratch repo: one unknown path among a valid one, exit 1, valid path unchanged                                                                                                                                                                     |
| wave split of the 248                                    | 8 / 5 / 49 / 80 / 6 / 65 / 35, 0 unowned, 0 duplicated                                                                                                                     | `awk -F'\t' -f upstream-sync-0.20-manifest/wave.awk upstream-sync-0.20-manifest/contested.tsv`, bucketed by column 2 (§4.1)                                                                                                                        |
| fork-only module non-test importers at HEAD              | 2, 2, 1, 9, 12 over the five prefixes                                                                                                                                      | the two `rg -l` forms in §5.1, `-g '!*.test.*' -g '!*.spec.*'`, directory prefixes filtered to outside themselves (§5.1)                                                                                                                           |
| knip baseline at HEAD, guarded                           | 2,331 lines, 11 sections: 54 unused files, 8 unused deps, 5 unused devDeps, 614 unused exports, 1,504 unused exported types                                                | `NO_COLOR=1 npm run knip > upstream-sync-0.20-manifest/baselines/knip-head.txt 2>&1 \|\| true`, after `git apply upstream-sync-0.20-manifest/baselines/knip-expo-guard.patch`; `wc -l` and `grep -cE '^[A-Z][A-Za-z ()]+ \([0-9]+\)$'` (§5.1)      |
| §6 audit, third-category members                         | 4 paths, `apply=1 contested=0` each                                                                                                                                        | `grep -cx <path> upstream-sync-0.20-manifest/{apply,contested}.txt`; `git diff --name-status v0.20.2 -- packages/app/src/core-actions/internal` (§6)                                                                                               |
| workspace dep edges resolving in-repo                    | 22 edges over 9 dep names; 8 of 15 manifests carry one                                                                                                                     | per-manifest scan of `dependencies`+`devDependencies` (+2 `peerDependencies` duplicates in `packages/plugin`, so 24 lines) (§5.2)                                                                                                                  |
| `npm ci` postinstall failure paths                       | 2 (`removed … did not apply`, `failed to spawn`)                                                                                                                           | `rg -n 'console\.error' scripts/postinstall-patches.mjs`; lines 123, 151 at HEAD (179, 208 at `v0.20.2`)                                                                                                                                           |
| patch files / entries / present / consumed, HEAD         | 15 / 11 / 10 / 10                                                                                                                                                          | `ls patches`, `nodeModulesPath:` in `scripts/postinstall-patches.mjs`, `fs.existsSync` each, `startsWith` prefix match each (§5.9)                                                                                                                 |
| patch files / entries / present / consumed, `v0.20.2`    | 16 / 16 / 16 / 16, no unconsumed file                                                                                                                                      | same commands against `git show v0.20.2:scripts/postinstall-patches.mjs` and `git ls-tree v0.20.2 patches/` (§5.9)                                                                                                                                 |
| post-W20b patched paths present in this checkout         | 16 of 16 `PRESENT`, each at the lockfile's version                                                                                                                         | `fs.existsSync` loop, `node -e` version read, `packages` keys in `git show v0.20.2:package-lock.json` (§5.9)                                                                                                                                       |
| shell: `bash` on `PATH` / `/bin/bash`                    | GNU 5.3.15 / 3.2.57; `-O globstar` rejected by 3.2.57                                                                                                                      | `bash --version`; `/bin/bash -O globstar -c :` → `globstar: invalid shell option name` (§4.5.2)                                                                                                                                                    |
| §4.5.2 gate count, globstar + nullglob                   | 16 at HEAD, 20 on W20f's tree                                                                                                                                              | the three-pattern `printf` in §4.5.2, against the worktree and a `git archive v0.20.2 packages/app/src/keyboard packages/app/src/core-actions` tree in `/tmp`                                                                                      |
| §4.5.2 gate count, globstar dropped                      | 1 (HEAD) / 5 (W20f's tree) with `nullglob`; 3 / 7 without                                                                                                                  | the same command under `bash` without `-O globstar` (§4.5.2)                                                                                                                                                                                       |
| `AGENT_RUN_START_TIMEOUT_MS` history                     | `60_000` → `120_000`                                                                                                                                                       | `git show 753947a11 -- packages/server/src/server/agent/agent-prompt.ts` (§5.6)                                                                                                                                                                    |
| binding ids HEAD / `v0.20.2`                             | 86 / 88; old−new = the 2 fork maximize ids, new−old = 4 `workspace-switcher-*`                                                                                             | the `id:` + `action\|actionId` awk in §5.4 + `comm` (§5.4)                                                                                                                                                                                         |
| keyboard + core-actions test files                       | 16 at HEAD, 20 at `v0.20.2` (17 keyboard + 3 `core-actions/internal`)                                                                                                      | `git ls-tree -r --name-only <rev> -- packages/app/src/keyboard packages/app/src/core-actions`, `.{test,spec}.{ts,tsx}` filtered (§4.5.2)                                                                                                           |
| W20d's harness file                                      | 8 tests, no platform skips; start bound `20_000` ms                                                                                                                        | `git show v0.20.2:packages/server/src/server/daemon-e2e/agent-message-behaviors.test.ts` + `grep -c '^test('`; `test-utils/paseo-daemon.ts:77` (§3)                                                                                                |
| 403 host probe → error record                            | 0 at every level: the middleware returns the response and logs nothing                                                                                                     | `grep -n 'Invalid Host header\|Rejected HTTP request\|Failed to download file' packages/server/src/server/bootstrap.ts` → 757 / 815 / 887; the same grep on `git show v0.20.2:packages/server/src/server/bootstrap.ts` → 824 / 895 / 970 (§3, §11) |
| daemon-emitted error record (§5.5 probe b)               | 1 per request: `GET /api/files/download` with a token whose file is gone logs `Failed to download file` and answers 404                                                    | `git show v0.20.2:packages/server/src/server/bootstrap.ts \| grep -n 'Failed to download file\|DownloadTokenStore'` → 970 / 745; `git show v0.20.2:packages/server/src/server/auth.ts \| grep -n SELF_AUTHENTICATING_ROUTES` → 153 (§5.5)          |
| client validation-failure level                          | `warn` at `v0.18.2`, msg `Message validation failed`; default logger maps `warn`→`console.warn` (`:235`); the client also logs `DaemonClientTransition` at debug (`:8044`) | `git show v0.18.2:packages/client/src/daemon-client-core.ts \| grep -n 'Message validation failed\|console.warn\|DaemonClientTransition\|Skipped message elements'` → 7799 / 235 / 8044 / 7760 (§5.5)                                              |
| W20g's Playwright share                                  | 9 of 65 files, 394 of 10,259 churn lines; the other 56 run under vitest                                                                                                    | `awk -F'\t' -f upstream-sync-0.20-manifest/wave.awk upstream-sync-0.20-manifest/contested.tsv \| awk -F'\t' '$2=="W20g"{print $1}'`, then `grep '/e2e/browser/'; git diff --numstat v0.18.2 HEAD --` those 9 (§3)                                  |
| `e2e/support/helpers` contested churn                    | 4 files, 146 lines; 2 of them imported by a W20g spec                                                                                                                      | `git diff --numstat v0.18.2 HEAD -- packages/app/e2e/support/helpers/{agent-timeline-gate,onboarding,timeline-resume,workspace-tabs}.ts`; `grep -rl 'helpers/<stem>'` the 9 (§3)                                                                   |
| tracked paths under `packages/protocol/src/generated`    | 1 — `validation/README.md`, at HEAD and at `v0.20.2`                                                                                                                       | `git ls-files packages/protocol/src/generated`; `git ls-tree -r --name-only v0.20.2 -- packages/protocol/src/generated` (§3)                                                                                                                       |
| `formatShortcut` in `core-bindings.test.ts` at `v0.20.2` | imported at `:13`; called at `:978`, `:1003`, `:1010`–`:1011`                                                                                                              | `git show v0.20.2:packages/app/src/core-actions/internal/core-bindings.test.ts \| grep -n 'expect(formatShortcut'` (§4.5.1)                                                                                                                        |
| manifest directory                                       | 10 files + `baselines/binding-ids-head.txt`; 12 paths after W20a step 0                                                                                                    | `ls -1 upstream-sync-0.20-manifest upstream-sync-0.20-manifest/baselines` (§6)                                                                                                                                                                     |
| i18n locale files with 2 / 1 `maximizePane` hits         | 9 at HEAD / 9 at `v0.20.2`                                                                                                                                                 | `git grep -c maximizePane <rev> -- packages/app/src/i18n/resources` (§4.5)                                                                                                                                                                         |
| rename importer baseline, 7 stems                        | 35 distinct files: 21 apply, 5 contested, 9 delete; 37 stem-hits                                                                                                           | the `rg` sweep in §4.3, run before W20a                                                                                                                                                                                                            |
| internal `@getpaseo` pins at `0.18.2`                    | 14                                                                                                                                                                         | `grep -rn '"@getpaseo/[a-z-]*": "0\.18\.2"'` over the 15 manifests (§3)                                                                                                                                                                            |
| workspace versions HEAD → target                         | 14 × 0.18.2 + 1 × 0.1.0 → 14 × 0.20.2 + 1 × 0.1.0                                                                                                                          | the `sed` loop in §3; `packages/workflows` is `0.1.0` at both tags                                                                                                                                                                                 |
| `main` ↔ HEAD                                            | 2,094 paths (554 A / 1,522 M / 16 D / 2 R); `main` is an ancestor, 0 commits ahead of the base                                                                             | `git diff --name-status -M main HEAD`, `git rev-list --count HEAD..main` (§6 step 1)                                                                                                                                                               |
| `claude --version` on this host                          | 2.1.339                                                                                                                                                                    | `claude --version` (§1)                                                                                                                                                                                                                            |
| `node -v` on this host                                   | v24.21.0 — not the floor's subject                                                                                                                                         | `node -v` (§1)                                                                                                                                                                                                                                     |
| nodes in `nix shell nixpkgs#nodejs_22 -c node -v`        | unrecorded                                                                                                                                                                 | not run: needs the flake's nixpkgs, offline (§1)                                                                                                                                                                                                   |
| recon per-release commit column                          | sums to 439, 22 above the real 417                                                                                                                                         | pairwise `prev..tag`; `v0.19.x` tags are not ancestors of `v0.20.2` (`git merge-base --is-ancestor v0.19.2 v0.20.2` fails; `git rev-list --count v0.20.2..v0.19.2` = 15)                                                                           |

Corrections to earlier figures, kept here so they are not re-derived:

| earlier claim                                                                      | what the measurement shows                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "clean.txt is 2303 clean files, apply with `git checkout`"                         | 2303 included 38 deleted paths and 12 rename targets; `apply.txt` is 2265 and contains no deleted path                                                                                                                                                                                                                                                                                                                                         |
| "deletions have no fork history"                                                   | 8 of 46 are fork-modified (§4.2)                                                                                                                                                                                                                                                                                                                                                                                                               |
| "our divergence sits on exactly three files"                                       | `packages/server/src/server/agent/` alone holds five files with 4,000+ fork lines (§4.1)                                                                                                                                                                                                                                                                                                                                                       |
| "`keyboard-shortcuts.ts`: upstream 1,880 lines, cheap, take theirs"                | the file does not exist at `v0.20.2`; its model moved to `core-actions/internal/` (§4.5)                                                                                                                                                                                                                                                                                                                                                       |
| "contested 241 / clean 2310"                                                       | correct for `69c0ebdb1`; 248 / 2303 is correct for `e5d8b4b1e` (§2)                                                                                                                                                                                                                                                                                                                                                                            |
| "W13 overlap: empty-ish hunks, take upstream"                                      | verified by reverse-apply, not assumed (§4.7)                                                                                                                                                                                                                                                                                                                                                                                                  |
| "`daemonVersion` distinguishes builds"                                             | it distinguishes pre-sync from post-sync; an upstream 0.20.2 build reads the same string (§6 step 3)                                                                                                                                                                                                                                                                                                                                           |
| "next sync is against a now-91%-clean tree"                                        | 91% is this delta's rate on this branch; the 83-commit tail's rate is unmeasured (§8)                                                                                                                                                                                                                                                                                                                                                          |
| "estimating from `main` overcounts because `main` carries reconciled divergence"   | `main` differs from this branch by 2,094 files (`git diff --name-only -M main HEAD`), so intersecting with `main`'s divergence counts files this branch never carried                                                                                                                                                                                                                                                                          |
| "`xargs -a apply.txt -n 100 git checkout …`"                                       | BSD `xargs` rejects `-a` (`xargs: invalid option -- a`, measured); stdin redirect + `xargs -n 100 cmd -- args`                                                                                                                                                                                                                                                                                                                                 |
| "W20a's gate is `git status` showing only the 50 deletions"                        | `git checkout <rev> --` stages every applied path; the gate is path-set equality over 2,563 paths (§3)                                                                                                                                                                                                                                                                                                                                         |
| "W20e: 100 entries plus 3 deletions"                                               | 102 − 21 test files − `package.json` = 80 = 77 contested + 3 fork-modified deletions (§3)                                                                                                                                                                                                                                                                                                                                                      |
| "W20e/W20d own the test files"                                                     | they own none; W20g owns 65, W20f 2, and the counts still sum to 248 (§3)                                                                                                                                                                                                                                                                                                                                                                      |
| "W20i: every workspace at `0.20.2`"                                                | `packages/workflows` is `0.1.0` at both tags and `INDEPENDENT_VERSION_WORKSPACES` keeps it there (§3)                                                                                                                                                                                                                                                                                                                                          |
| "§4.3: `rg -l \"$(basename $s)\"` returns nothing after the apply"                 | it returns 0 **before** the apply too, for all six `.test` sources; the specifier sweep with the 35-file baseline is §4.3                                                                                                                                                                                                                                                                                                                      |
| "§5.2: `require.resolve('<dep>/package.json')`"                                    | `ERR_PACKAGE_PATH_NOT_EXPORTED` for `@getpaseo/server`; realpath the `node_modules` link instead (§5.2)                                                                                                                                                                                                                                                                                                                                        |
| "§5.9: 0 'patch target missing' warnings"                                          | the script has no such message; its failures are exit 1 with `removed … did not apply` or `failed to spawn` (§5.9)                                                                                                                                                                                                                                                                                                                             |
| "§5.5: against the post-W20c daemon"                                               | W20c touches no server file; the daemon state is post-W20d (§5.5)                                                                                                                                                                                                                                                                                                                                                                              |
| "§6 step 1: merge `--no-ff`, tree unchanged"                                       | `main` is an ancestor, so the merge commit's tree is the sync tree — 2,094 paths change (§6 step 1)                                                                                                                                                                                                                                                                                                                                            |
| "one `COMPAT(workspaceArchiveShortcutOverride)` carrier after W20f"                | two, on two bindings, at HEAD and at `v0.20.2` (§4.2)                                                                                                                                                                                                                                                                                                                                                                                          |
| "the fork's `settings.shortcuts.help.maximizePane` must be added to 9 locales"     | `workspace.tabs.actions.maximizePane` already exists in all 9 at `v0.20.2`; the row points there (§4.5)                                                                                                                                                                                                                                                                                                                                        |
| "`renames.tsv` similarity renders `R097` but stores `097`"                         | nothing is stripped: the file carries git's number without the `R`, three digits for all 12 rows (`052`…`100`), which is `R052`…`R100` with the prefix removed (§2)                                                                                                                                                                                                                                                                            |
| "recon: 237 fork commits"                                                          | `git rev-list --count v0.18.2..HEAD` = 248 at `e5d8b4b1e`                                                                                                                                                                                                                                                                                                                                                                                      |
| "`electron-browser.test.ts` is W20g's"                                             | W20f's: it is the one contested path under `keyboard/`, and its 28 fork lines drive the binding W20f lands (§3, §4.3, §4.5)                                                                                                                                                                                                                                                                                                                    |
| "the six binding cases port as-is"                                                 | the harnesses differ in result shape, assertion surface and action id; the cases need `action: "paseo/workspace.pane.maximize-toggle"` and no `payload` (§4.5.1)                                                                                                                                                                                                                                                                               |
| "§5.6: preflight latency 0 / 2 / 8 s, identical at 8 s as at 0 ms"                 | `fake-pi` has `holdNextPrompt()`/`answerHeldPrompt()` and no latency parameter; 8 s is below every timeout in the chain, and 120,000 ms is the closed upper edge of the failing band, so it can never pass. Use 90,000 ms — `SLOWEST_PROVIDER_STARTUP_BUDGET_MS`, inside the open band (60 000, 120 000) — with 59,000 ms and the `753947a11^` worktree as controls (§5.6)                                                                     |
| "§5.6: 59 s is the negative control because the pre-fix tree differs there"        | it does not: on the pre-fix tree 59 000 is below both 60 000 bounds (the daemon's run-start bound and the client's then-default), so it passes there too. The pair inverts only at 90 000: fail before `753947a11`, pass after. 59 000's job is to show the 90 000 pass is the bound moving, not the harness accepting any latency (§5.6)                                                                                                      |
| "§4.5.2: the gate under-runs to 1 file when globstar is dropped"                   | 1 is the repo-rooted single-pattern probe at HEAD. The three-pattern gate reads 3 at HEAD (1 match + 2 literal patterns) and 7 on W20f's tree (5 + 2) with `nullglob` off; with `nullglob` on, 1 and 5. The count in the script is 16 at HEAD and 20 post-W20f (§4.5.2)                                                                                                                                                                        |
| "§4.5.2: bash here is 3.2.57"                                                      | `bash` on `PATH` is GNU 5.3.15 (nix); `/bin/bash` is 3.2.57 and rejects `-O globstar` outright, so a gate written for 3.2 cannot use the flag at all (§4.5.2)                                                                                                                                                                                                                                                                                  |
| "§5.9: after `npm ci` at least one patched package must be present"                | names the exact sixteen post-W20b entries, all `PRESENT`; the unmatched-patch-file check is the detector. The structurally-absent eleventh entry is HEAD's, before W20b (§5.9)                                                                                                                                                                                                                                                                 |
| "§4.1: `resolutions.tsv` is validated by W20i"                                     | the file did not exist; it is created in W20a with a header, and each wave diffs its own rows against `wave.awk` (§4.1)                                                                                                                                                                                                                                                                                                                        |
| "§3: 14 workspaces at `0.20.2`"                                                    | 14 manifests — 13 under `packages/*` (12 of them at `0.20.2`, `packages/workflows` at `0.1.0`) — plus `plugins` and the root `package.json`; the `workspaces` field lists 13 directories at HEAD, 12 of them under `packages/*` (§3, §5.2)                                                                                                                                                                                                     |
| "§3: 12 `packages/*` manifests"                                                    | 13: `packages/*/package.json` measured = 13, plus `plugins` and root = 15 (§3)                                                                                                                                                                                                                                                                                                                                                                 |
| "§4.1: `packages/cli` 3, `packages/client` 3, `packages/protocol` 2, ..."          | each package now gets its own row, so the column sums to 248 without reading a note (§4.1)                                                                                                                                                                                                                                                                                                                                                     |
| "§5.1: the knip diff catches a lost fork guard"                                    | it cannot: `knip.json` makes `src/**/*.test.{ts,tsx}` an entry for `packages/app` and `src/**/*.test.ts(x)` for `packages/server`, so a module whose only consumer is its own test stays reachable and reports nothing. The gate adds a per-prefix non-test importer count (§5.1)                                                                                                                                                              |
| "§6: the ancestry audit passes after a correct sync"                               | not as written: the sync itself diverges four `apply.txt` paths from `v0.20.2` (`core-actions/internal/{bindings,sections,actions,core-bindings.test}.ts`), and `contested.tsv` is generated from HEAD's divergence, so no row can carry them. They are the audit's third category, named (§6)                                                                                                                                                 |
| "§5.5: 0 parse failures in the daemon log"                                         | the in-process harness writes no `daemon.log` — `createTestPaseoDaemon` defaults to `pino({ level: "silent" })` and takes an override only via `options.logger` (`test-utils/paseo-daemon.ts:115`, `:28`). Capture the stream; the client side is a message-scoped filter on its injected `Logger` — 0 entries whose `msg` is `"Message validation failed"` — not the `error` level (§5.5)                                                     |
| "§5.6: `cli-runtime.test.ts`'s 120 s case is the pre-fix control"                  | it is a provider-layer test with no daemon and no client, so it exercises neither 60 s bound and passes on both trees. The driver is a daemon-level test file copied into `/tmp/w13-prefix`, whose imports all exist there (§5.6)                                                                                                                                                                                                              |
| "W20d: 0 records at `level >= 50` plus exactly 1 for the 403 host probe"           | the probe produces 0 at every level. `bootstrap.ts:824` (`:757` at HEAD) answers `403 {"error":"Invalid Host header"}` with no logger call, and the rejection that does log is warn-level (`:895` / `:815`). The criterion is deleted; §5.5's capture carries the log evidence and its own probe (§3, §5.5)                                                                                                                                    |
| "§6: the plan adds two gate drivers, so §6's third category has two members"       | the count held, the ownership did not: `agent-send-slow-start.test.ts` was added by no wave and first compiled after the plan was finished. W20d adds and runs it; `old-client-compat.test.ts` is W20h's. The category also carries the 12 manifest paths, which the earlier enumeration left to category 1 (§6)                                                                                                                               |
| "§5.1: the knip diff and the importer count are two halves of one gate"            | only the count fails closed: both knip runs are `\|\| true`, so a crash on both sides writes two identical reports and diffs clean. The diff is a report to read (§5.1)                                                                                                                                                                                                                                                                        |
| "§3 W20i: `npm install` and `update-nix.sh --check` re-run after the version bump" | the bump lands in W20a (`apply.txt`) and W20b (`npm install`); W20i has no version to write. It re-runs both to prove its own paths changed no dependency, and the check is an empty `git diff --stat` over `package-lock.json nix/npm-deps.hash` (§3)                                                                                                                                                                                         |
| "§3 W20h: `git status` over the gitignored generated directory is the check"       | that clause cannot fail: `.gitignore:87-89` hides every generated file, so the tree is clean whether generation succeeded, failed, or the output was `git add -f`'d. The predicate is `git ls-files`, which must print only `validation/README.md` (§3)                                                                                                                                                                                        |
| "§5.5: a schema mismatch reaches the client's `logger.error`"                      | it reaches `warn` (`v0.18.2:7799`); `consoleLogger` maps `warn` to `console.warn` (`:235`). A correlated response also rejects its waiter (`:7801`), so only an unsolicited frame leaves just the record. The driver captures all four levels and filters by `msg`, because the expected `"Skipped message elements…"` warn (`:7760`) shares the level (§5.5)                                                                                  |
| "§5.5: a probe written through the test's logger proves the daemon logs into it"   | it proves pino→stream only. The daemon-emitted record — `GET /api/files/download` with a token whose file is gone → `logger.error("Failed to download file")` (`bootstrap.ts:970` / `:887`) and 404 — is the step that fails when `createTestPaseoDaemon` stops passing `options.logger` (§5.5)                                                                                                                                                |
| "§3 W20g: gate 4 runs all 65 touched test files under vitest"                      | vitest cannot load the 9 `e2e/browser/*.spec.ts`: `packages/app/vitest.config.ts:117` excludes `e2e/**`, and both projects include only `src/**` and `modules/**`. Gate 4 covers the other 56; gate 4b runs the 9 with `npx playwright test --project=browser`, after `build:server`, the audio workspace build and `playwright install chromium` (§3)                                                                                         |
| "§3 W20d: a red server test must be named, so the clause is a gate"                | it accepts every outcome. It is labelled a diagnostic: those test files stay at HEAD until W20g resolves them, so a red result names a src defect and blocks nothing (§3)                                                                                                                                                                                                                                                                      |
| "W20a: a non-empty knip baseline is enough"                                        | `test -s` passes on a crash, because both runs redirect stderr into the report. The gate tests the report's shape — a knip section title (`node_modules/knip/dist/reporters/util/util.d.ts:6`) or `Knip found no issues`, and no stack-trace line (§5.1)                                                                                                                                                                                       |
| "§6 step 3: the `level:50` count across the restart window"                        | no threshold. It now reads 0 new `msg` values at `level >= 50` against the pre-restart window (`comm -13` over distinct messages), so a pre-existing provider error passes and a merged-daemon startup failure does not (§6)                                                                                                                                                                                                                   |
| "§5.5: both captures are cleared after their probes"                               | the clears deleted the connect window both detectors exist for: the client enters `CONNECT_REQUEST` before the socket opens (`v0.18.2:1725`) and the daemon is still admitting it, so every `level >= 50` record from that window went with the clear. `records` is now gated over a snapshot taken before `connect()` with both probe messages excluded by name, and neither array is cleared (§5.5)                                          |
| "§5.5: a daemon that rejects the old handshake lands in `records`"                 | every deliberate rejection path logs at warn — level 40, below the gated `level >= 50` — so the rejection is printed, not gated; a throw out of hello handling logs at error (`:2354`, `:3544`) and is therefore gated (`websocket-server.ts:1227`, `:1236`, `:1269`, `:1833`, `:2200`, `:2212` at `v0.20.2`). The failure surfaces as `connect()` never resolving, which the "all three calls resolve" threshold catches by timing out (§5.5) |
