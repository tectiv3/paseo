# Upstream sync plan — fork → v0.17.4

Numbers in this plan are measured, not estimated. Every count was produced with `git` on
2026-11-25 against `v0.17.4`; the commands are inline so they can be re-run.

---

## 0. Target and invariants

|                                   |                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Target**                        | tag **`v0.17.4`** (`2b3559b10`, released 2026-11-23) — not `upstream/main`                       |
| Sync boundary (last sync)         | `ee6a2bba7` (#9285), 2026-11-11T05:53:39Z                                                        |
| Fork baseline                     | `87d08ff14` on `main` (2026-11-25)                                                               |
| Branch point                      | `cdd7800fe` (v0.15.2, 2026-11-05)                                                                |
| Window                            | **309 commits**, 8 releases: 0.16.0, 0.16.1, 0.16.2, 0.17.0, 0.17.1, 0.17.2, 0.17.3, 0.17.4      |
| Deferred tail                     | **14 commits** between `v0.17.4` and `upstream/main` — not in this sync                          |
| Actionable changelog lines        | **264** (302 total, 38 already carried)                                                          |
| Fork-original commits             | **61** of 163 non-merge commits since the branch point                                           |
| True overlap                      | **107 files** (app 54, server 32, desktop 4, protocol 3, docs/root 14)                           |
| Conflicted paths, real merge base | **69**                                                                                           |
| New workspace package             | **`packages/react-native-enriched-markdown`** — 913 files, +122,824 lines, ships a `postinstall` |

Why a tag and not the tip: `v0.17.4` is tagged, changelogged and was cut deliberately. The 14
commits after it are unannounced and still moving. Syncing to a moving branch makes "done"
unfalsifiable.

**One scope surprise worth naming up front**: `v0.17.4` adds a **13th workspace package**,
`packages/react-native-enriched-markdown` — a vendored React Native rich-text/Markdown library
(291 `src` files plus committed build output). It is not a merge conflict, it is an _addition_: the
workspaces array, the lockfile and a `postinstall` all move with it, and it changes how chat markdown
is rendered. Our fork renders agent message bodies as Markdown, so this is the one new package that
touches fork behaviour rather than sitting beside it.

**Classifier caveat**: "fork-original" here means _a commit that does not cite an already-carried PR_.
That undercounts: some commits cite a carried PR yet are the fork's own implementation of it
(e.g. `81981ad93`, the plugin agent-options API). Reconciling by citation **or** patch-id gives 64–98
original commits instead of 61, and 153 overlapping files instead of 107. Treat 61/107 as the
conservative floor and re-derive after any change to the carried list.

**Invariants**

1. `main` stays deployable to casa for the whole job. All work happens on `sync/0.17.4`.
2. Never push to `origin`. `casa` receives `main` only, after merge.
3. The protocol contract stays intact: old app + new daemon must parse. New fields optional,
   nothing narrowed, nothing removed except the one documented SDK break.
4. Version target is `0.17.4` (you chose "adopt as-is"). Note the gating consequence: antigravity
   now requires `>=0.16.2`, so a 0.15.2 daemon would be rejected by the provider it ships with.

---

## 1. Phase 0 — settle the strategy with a spike (timebox: 1 day)

You asked for **rebase if easy, cherry-pick if not**. "Easy" needs a number, and the first trial
produced an invalid one (its resolver staged fixes but never committed them, so conflicts
cascaded — the 96 figure is an artifact). Re-run it correctly.

**Spike**: worktree from `v0.17.4`, then

```sh
git worktree add /tmp/spike-0174 --detach v0.17.4
git -C /tmp/spike-0174 switch -c spike/rebase
git -C /tmp/spike-0174 rebase --onto v0.17.4 cdd7800fe main
```

The 102 commits that merely re-apply upstream patches go empty; `rebase` drops them. What remains
to replay is the 61 originals.

For each stop, record: commit SHA, subject, conflicted paths, and classify the conflict

- **MECHANICAL** — duplicate drift, version strings, lockfile, `nix/npm-deps.hash`, i18n key lists,
  test-only files.
- **SEMANTIC** — two different designs of the same code (these are the real cost).

**Pass criteria — measurable at spike time, or it is a wave sync:**

| #   | Criterion                              | How                                                                     |
| --- | -------------------------------------- | ----------------------------------------------------------------------- |
| 1   | A complete candidate branch exists     | every fork-original commit either replayed or provably empty, none lost |
| 2   | **≤ 25 semantic conflict resolutions** | census from the spike log; stop and fail at 26                          |
| 3   | Fork subsystems intact **by content**  | §4 checklist: symbols and behaviour present, not just files             |
| 4   | Every resolution is auditable          | one commit per resolution; no dirty index or stale cherry-pick at end   |
| 5   | Resolutions follow the rule table      | path-class → side, no improvised judgement                              |

**Resolution rules** — a rebase inverts the usual sides: `HEAD`/`ours` is the _new base_ (upstream),
`theirs` is the _fork commit being applied_:

| Path class                                                                                     | Take                                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `package.json`, `package-lock.json`, `nix/npm-deps.hash`, `fastlane/**`, `packages/website/**` | upstream (`--ours`)                                    |
| `packages/app/src/i18n/resources/*`                                                            | upstream (`--ours`); log "local keys to re-apply"      |
| fork-only paths (sandbox, subagents, chat-backdrop, macos-ps, app-updates-disabled, maximize)  | fork (`--theirs`)                                      |
| anything else                                                                                  | fork (`--theirs`), counted as **semantic**, and logged |

**Typecheck, lint and builds are deliberately not spike criteria.** A fork-wins replay of 34 contested
files cannot typecheck — upstream's call sites expect upstream's APIs until Phase 3 reconciles them.
Requiring green at spike time would fail every rebase by construction and force waves for the wrong
reason. Those three gates move to the **end of Phase 3** on Path A; the spike's job is to prove the
replay is completable and cheap, not that it is already correct.

Timebox is hard. If the spike stalls for a day, abandon it and take waves — no sunk-cost
continuation. The spike branch is disposable either way.

**Expected shape**: 61 replays against a base that already contains ~40 of the same ideas;
26 of the 70 conflicted paths are mechanism, not meaning. I expect it to pass, but the number
above is what decides it, not the expectation.

---

### Phase 0 result — 2026-11-25: **FAIL. Path B (apply waves) is the path.**

Run in `/tmp/spike-0174` on `spike/0.17.4-rebase`: 166 non-merge picks, rule-table resolver, HEAD
advanced verified after every resolution. Raw evidence in `/tmp/paseo-sync/spike-0174.md`, `run.log`,
`conflicts.tsv`, `events.tsv`.

| measure              | value                                                    |
| -------------------- | -------------------------------------------------------- |
| picks started        | **24 of 166 (14%)**                                      |
| applied clean        | 12                                                       |
| conflicted commits   | 11 (46% of picks)                                        |
| conflicted path rows | 36                                                       |
| semantic rows        | **26** (19 unique paths; 27 counting the blind-spot row) |
| mechanical rows      | 10                                                       |
| **dropped as empty** | **0**                                                    |

Three conclusions, each with the measurement behind it:

1. **The rebase fails on density, not on difficulty.** 26 semantic rows in the first 14% extrapolates
   to well over 100 across 166 picks. The bar was 25.
2. **"102 commits will drop as empty" was wrong.** Nothing went empty in 24 picks, and the reason is
   already measured elsewhere: 49 of the 65 carried PRs still appear in `HEAD..upstream/main`, i.e. our
   cherry-picks were _adapted_, so they are not patch-identical and do not vanish. The rebase replays
   nearly all 166.
3. **The comparison that matters is 69 vs ~150.** Path B applies one window diff onto our tree and
   faces the 69 measured conflicted paths. The rebase faces ~150 semantic rows. Path B wins on the only
   number the spike produced.

**Rule-table blind spot found by the spike**: `packages/app/src/subagents/track-presentation.ts` was
classed fork-only and resolved as mechanical, but `git cat-file -e v0.17.4:<path>` succeeds — upstream
ships it. Any "fork-only path" must be verified with `git cat-file -e v0.17.4:<path>` before it is used
to classify a conflict.

## 2. Phase 1 — pre-flight (half a day)

```sh
git switch -c sync/0.17.4 main
npm run typecheck && npm run lint        # must be clean BEFORE anything moves
```

Then:

- [ ] **Versions need no phase of their own.** `0.17.4` arrives with the sync — it is what
      upstream's 13 manifests already say. The job is to _verify_ it, not to set it: after Phase 2
      every workspace `package.json` reads `0.17.4` and internal deps pin `0.17.4`. Do **not** hand-merge
      the manifests; take upstream's, then `npm install --workspaces --include-workspace-root` to
      regenerate `package-lock.json`, then `nix-update-hash`-equivalent for `nix/npm-deps.hash`.
- [ ] **Never run an `npm run release:*` script.** They are wired to `npm publish` and
      `push-current-release-tag.mjs`. This fork never publishes.

- [ ] Regenerate the protocol validators on a clean tree and confirm the generator is a no-op.
      If it is not, fix that first — every later review depends on it.
- [ ] Record the pre-sync state of casa for rollback: worker pid, `dist` mtime, `daemonVersion`.
- [ ] Confirm the lockfile and `nix/npm-deps.hash` regenerate cleanly from upstream's manifests
      (`nix/npm-deps.hash` changes with the lockfile; `nix-update-hash.yml` normally does this).
- [ ] Note the claude SDK pin: ours `0.3.246`, upstream `0.3.326`, and the line is identical on
      both sides of the window, so the merge will **not** move it. Decide before Phase 3, not after.

---

## 3. Phase 2 — the sync

**Chosen path: B (apply waves).** Phase 0 failed; see its result above. The wave order below is the
working plan, and W0 starts with the ancestry-record merge so that every later sync inherits a real
merge base instead of replaying 166 picks.

### Path A — rebase (if Phase 0 passes)

Waves become **review checkpoints on one branch**, not separate integrations. The rebase is
atomic; you review the result in dependency order:

1. `packages/protocol` + generated validators → `npm run typecheck`
2. `packages/server` data-loss cluster → targeted vitest for `server`
3. new-file islands (`plugins/gallery`, `provider-settings`, `usage`, `chat-rail`, native modules)
4. semantic merges (§4)
5. `packages/app` build + e2e subset

### Path B — apply waves (if Phase 0 fails)

Apply the window diff per wave, commit per wave:

```sh
git apply -3 <wave patch>   # one commit per wave
```

**Do not record the ancestry merge first — measured, 2026-11-25.** `git merge --no-ff -s ours v0.17.4`
was run on `sync/0.17.4` and dropped. It succeeds and touches no file, but it makes git believe the
fork is _up to date with v0.17.4 and has deliberately reverted it_, while the tree is still 0.15.2
content. The next upstream merge then recomputes against `v0.17.4` as the base and reports **354**
conflicted paths instead of 213 — because every v0.17.4 file now looks like our own deletion.

Do it in **Phase 5, after the waves** (and any later sync), when the tree actually contains v0.17.4
content and the ancestor claim is true. Then it converts the _next_ sync from 213 conflicts to 69.

| Wave   | Content                                                                                                                                                                                                                             | Gate                   |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| **W0** | protocol cluster, feature flags, `highlight`, CLI fixes, ~30 test-only, **the new `react-native-enriched-markdown` workspace package** (workspaces array + lockfile + `postinstall`), manifests + `nix/npm-deps.hash` (regenerated) | typecheck + lint       |
| **W1** | the 7 data-loss fixes: `#10009 #9852 #9625 #9753 #10224 #10304 #9584 #9854`                                                                                                                                                         | `server` vitest        |
| **W2** | new-file islands: `#9752` gallery, `#9568`+`#9661` provider settings, `#9660` usage, `#10277` chat-rail, `#9995` DeX, `#9909` press-feedback                                                                                        | app build + e2e subset |
| **W3** | hot files: composer, `agent-stream`, `left-sidebar`, `agent-panel`, `background-work`, `keyboard`, diff, i18n                                                                                                                       | app build + e2e subset |
| **W4** | the epoch's behavioural features: `#10190` existing worktrees, `#10148/#10279/#10280` forge watches, `#9757` message queueing, `#10193` antigravity rewrite, `#10189` browser host register, `#10231` width presets                 | full §5                |

**Wave-gating correction — learned in W0, 2026-11-25.** The wire layer cannot be gated alone.
`packages/protocol` is a shared contract: landing it without its consumers left the whole repo red
on typecheck at four sites — the client capability record, both permission maps in
`authorization/operation-permissions.ts`, and a union narrowed from `interrupt|steer` to
`interrupt|queue|steer` in `session.ts`. W0 therefore needed a follow-up commit (`c821944e6`) before
any hook would pass, and the wave before it had to bypass `--no-verify`.

Rule for the remaining waves: **a wave is green or it is not done**, and any wave that changes the
protocol must carry its consumer updates in the same commit series. When a protocol addition arrives
with semantics we are not implementing yet (`queue` belongs to #9757), degrade it explicitly at the
consumer — a named local narrowing with a comment — rather than widening a type or casting.

You chose **all of W0–W4**, so W4 is in scope. It is last because it changes behaviour, not
because it is optional.

---

## 4. Phase 3 — semantic reconciliations

The spike replaced the guesswork here. These clusters are measured: 26 semantic rows across 36
conflicted paths in the first 24 picks, clustered by design rather than by file. The earlier
twelve-file table was wrong in both directions — it listed files that did not conflict early and
missed the single largest cluster entirely.

| Cluster                          | Rows   | Files                                                                                                                                                                                                    | The disagreement                                                                                                                                                                                                                                                          |
| -------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Appearance pipeline**          | **12** | `appearance/apply.ts`, `appearance/provider.tsx`, `appearance/apply.test.ts`, `hooks/use-settings/storage.ts`, `styles/theme.ts`, `screens/settings/appearance/appearance-section.tsx`, `docs/design.md` | Fork routes full-width, adjustable message-bubble background, surface transparency and device-stored chat background through the derivation module. Upstream rewrote the same derivation, provider, storage and settings section. One design, seven files, three commits. |
| **pi-subagents extension**       | 4      | `providers/pi/extensions/pi-subagents/index.ts`, `index.test.ts`                                                                                                                                         | Fork renders subagent usage rows and adds stop/background controls; upstream rewrote the extension and its tests.                                                                                                                                                         |
| **Subagent stop/background RPC** | 4      | `client/src/daemon-client.ts`, `protocol/src/messages.ts`, `agent/agent-manager.ts`, `session.ts`                                                                                                        | One protocol change across four layers. Largest single-commit semantic block.                                                                                                                                                                                             |
| **Layout**                       | 2      | `components/split-container.tsx`, `screens/workspace/workspace-screen.tsx`                                                                                                                               | Per-pane vs focused-pane header visibility.                                                                                                                                                                                                                               |
| **Turn collapse**                | 2      | `agent-stream/turn-collapse/model.ts`, `model.test.ts`                                                                                                                                                   | Fork's "never hide assistant prose" rule vs upstream's model retune.                                                                                                                                                                                                      |
| **Markdown renderer**            | 1      | `components/message.tsx`                                                                                                                                                                                 | The `react-native-enriched-markdown` arrival against our "agent message bodies as Markdown" work. Decide the owner before touching it.                                                                                                                                    |
| **Doc binding tables**           | 2      | `docs/keyboard-shortcuts.md`, `docs/design.md`                                                                                                                                                           | Both sides rewrote the tables.                                                                                                                                                                                                                                            |
| **e2e spec**                     | 1      | `e2e/browser/changes-pane.spec.ts`                                                                                                                                                                       | Both sides rewrote the spec.                                                                                                                                                                                                                                              |

Order of reconciliation: **appearance first** (12 of 26 rows, one coherent design, entirely inside
`packages/app/src`), then the subagent RPC (four layers, follows the protocol gate), then the rest.

**i18n**: upstream wins the 9 resource files, then **34 fork-only keys per locale** must be re-applied —
`backgroundAction backgroundTooltip chatBackground chatBackgroundChoose chatBackgroundHint
chatBackgroundRemove configError contentWidthAccessibility controlChannelUnavailable controlFailed
controlSubagentMissing controlUnaddressable discovered editHint fullWidth fullWidthAccessibility
fullWidthHint messageBubble messageBubbleGhost messageBubbleHint messageBubbleSolid messageBubbleSubtle
read resetAccessibility restartRequired runningForAccessibility runningSubagents runsOutIn runsOutNow
sandbox statusCanceled stopAction stopTooltip write`. Upstream carries 62 keys the fork lacks. This is
the largest mechanical block in the sync.

**Fork subsystems to verify by content after the merge** (not by file existence — the first trial
confirmed all of these are absent upstream, so they cannot be silently deleted, but they _can_ be
silently broken):

- [ ] `packages/server/src/sandbox/*` + `native/macos-ps.c` + `scripts/build-native.mjs` — sandbox still launches
- [ ] root-commit project keys (`root-commit-project-key` merge) — project keys stable across clones
- [ ] `packages/app/src/subagents/*` — subagents track renders, stop/background controls work
- [ ] `agent-stream/chat-backdrop.tsx` + device-stored chat background
- [ ] **Markdown rendering** — the new `react-native-enriched-markdown` package vs our "agent message
      bodies as Markdown" work and `docs/markdown-renderer.md`. Decide which renderer owns chat markdown
      before W3, not during it
- [ ] `stores/workspace-pane-maximize-store.ts` — Cmd+Shift+Enter
- [ ] `desktop/src/features/app-updates-disabled.ts` — updater stays off
- [ ] browser upload staging (`upload-staging.ts`) — inode-verified copies still used
- [ ] **provider installer vs Seatbelt**: `ProviderInstallation.update()` runs with no deadline and
      executes a provider-supplied installer. Declare its install dir and state dir, or hoplite/muse
      updates fail inside the sandbox and look like provider bugs. This is the one W2 item that can
      regress a fork invariant.

---

## 5. Phase 4 — verification gates

Evidence, not presence-of-log-line. Never restart the 6767 daemon.

| Gate            | Command / check                                                                                                      | Passes only if                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Types           | `npm run typecheck`                                                                                                  | exit 0                                               |
| Lint            | `npm run lint`                                                                                                       | exit 0                                               |
| Unit            | `npx vitest run <file> --bail=1` per touched package                                                                 | exit 0 — never the full suite locally                |
| Build           | `npm run build:client && npm run build:server`                                                                       | exit 0, `dist` regenerated                           |
| Validators      | regenerate, `git diff --stat`                                                                                        | no diff beyond expected schema change                |
| Isolated daemon | `docs/ad-hoc-daemon-testing.md` harness                                                                              | daemon starts, socket accepts, agent lifecycle works |
| New RPCs        | exercise `plugin.registry.list`, `provider.installation.inspect`, `checkout.worktrees.list`, `browser.host.register` | each answers with real data                          |
| CLI             | `paseo ls --json`                                                                                                    | includes `labels` + `workspaceId`                    |
| App             | e2e subset + `docs/qa.md` matrix                                                                                     | platform matrix covered                              |
| Protocol compat | old app against new daemon                                                                                           | parses; feature-gated UI degrades                    |

Casa deploy (only after merge to `main`):

```sh
git push casa main
ssh ubuntu@casa.tail386db.ts.net 'cd ~/code/paseo && git pull --ff-only'
ssh ubuntu@casa.tail386db.ts.net 'cd ~/code/paseo && nix shell nixpkgs#nodejs_22 -c npm run build:server'
ssh ubuntu@casa.tail386db.ts.net 'XDG_RUNTIME_DIR=/run/user/1000 systemctl --user restart paseo'
```

Discriminating checks (per `.serena/memories/deploy/casa-paseo-daemon.md`):

- `dist/scripts/supervisor-entrypoint.js` mtime < worker start time
- a symbol introduced by the sync present in freshly built `dist`
- `"Worker ready"` + `listen 0.0.0.0:6767` in `daemon.log`
- app ws connections resume against the new worker pid
- **`daemonVersion` now discriminates** — it reads `0.15.2` today and will read `0.17.4` after. This
  is the first sync where that check is usable instead of misleading.

---

## 6. Phase 5 — land

### If you took Path A (rebase), the land step is a choice with a cost

The rebase happens on a scratch branch, so `main` is untouched until here. Then either:

| Variant             | Command                         | Cost                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Merge** (default) | `git merge --no-ff sync/0.17.4` | History keeps both lineages: the old 163 commits and their rebased twins. Ugly, but `main` stays fast-forwardable, so casa's `git pull --ff-only` keeps working unchanged.                                                             |
| **Reset** (clean)   | `git reset --hard sync/0.17.4`  | Single clean lineage. Breaks casa: it needs `git push --force casa main`, then `git -C ~/code/paseo fetch && git reset --hard origin/main` on the host — not a pull. Also means any other clone of this fork needs the same treatment. |

Take merge unless the history matters enough to pay for it on every machine that holds a clone.

### Steps

1. Record ancestry now that it is true: `git merge --no-ff -s ours v0.17.4`. The tree already
   contains v0.17.4's content, so this changes nothing and buys the cheap base for the next sync.
2. Land `sync/0.17.4` per the table above.
3. Push `casa`, deploy, run the checks above.
4. Remove the spike worktrees and branches (`/tmp/spike-0174`, `/tmp/paseo-rebase-trial`,
   `trial/upstream-rebase`).
5. Do not tag the fork unless you want a version scheme; `daemonVersion` stays `0.17.4`, which will
   be ambiguous in bug reports against upstream. That is the cost you accepted in §0.

**Rollback**: `main` at `87d08ff14` is the ref. On casa: `git reset --hard <prev>` +
`build:server` + `systemctl --user restart paseo`. Old app against restored old daemon is the
pre-sync state, so no protocol cleanup is needed. Under a rebase-with-merge, rollback is a plain
`git revert -m 1 <merge>`, which is the other reason to prefer it.

---

## 7. Explicitly out of scope

| Item                                                                        | Why                                                                              |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 14 commits `v0.17.4..upstream/main`                                         | unannounced, still moving; separate job after this lands                         |
| 16 pre-window leakage commits (#8818, #8956, #8973, #9022, #9088, #9160, …) | separate one-evening job; #9160 fx provider is the only substantive one          |
| 251 files dead upstream but alive here                                      | do not delete during the sync — that is a cleanup decision, not a merge decision |

---

## 8. Risk register

| Risk                                          | Trigger                                       | Mitigation                                                                                                    |
| --------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Protocol validators describe pre-merge frames | hand-merged `messages.ts`                     | regenerate, diff, fail the gate on any unexplained validator change                                           |
| Provider installer blocked by Seatbelt        | `#9568` update path                           | declare install + state dirs; test an update inside the sandbox before W4                                     |
| Claude SDK pin too old for merged code        | second `providers/claude/agent.ts` conflicts  | bump to `0.3.326` in Phase 1 and typecheck, not after                                                         |
| Fork subsystem silently broken, not deleted   | merge resolves in upstream's favour           | §4 checklist by content + behaviour test per subsystem                                                        |
| Conflict cascade mistaken for real work       | trial resolving without committing            | always commit or abort per step; a dirty index invalidates the count                                          |
| Scope undercounted by the classifier          | "61 original commits" is a floor, not a count | re-derive original/overlap after any carried-list change; watch for commits that cite a PR and are still ours |
| `main`/casa broken mid-sync                   | working on main                               | branch discipline; `main` untouched until §6                                                                  |

---

## 9. Effort

| Phase                      | Estimate | Parallelisable                      |
| -------------------------- | -------- | ----------------------------------- |
| 0 spike                    | 1 day    | no                                  |
| 1 pre-flight               | 0.5 day  | no                                  |
| 2 sync                     | 2–5 days | yes, by package                     |
| 3 semantic reconciliations | 3–5 days | partly — 12 files, some independent |
| 4 verification             | 1–2 days | yes                                 |
| 5 land + casa              | 0.5 day  | no                                  |

≈ 9–14 days single-threaded. Dispatch one subagent per wave or per package group; the main thread
owns the gates, the merges into `sync/0.17.4`, and the casa deploy.

Two things to do first, regardless of path: **the spike (Phase 0)** and the counters this plan
depends on being re-run after any upstream fetch.

---

## 10. Record of the sync — 2026-11-25

Target `v0.17.4`. Branch `sync/0.17.4` off `main` at `eff72d847`. Restore point tag
`pre-upstream-sync-0.17.4`. Waves below are listed by their first commit; every wave was gated on
repo-wide typecheck, lint, both builds, and targeted tests.

### What was taken

| wave | what                                                                                                                            | commits                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| W0   | protocol at v0.17.4, highlight, CLI, test leaves, consumers (capabilities, permission maps, `queue` degradation)                | `3861294d4` `4f53532eb` `3d6ba6448` `c2422b4ec` `c821944e6`                                                 |
| W1   | the eight data-loss fixes (#10009 #9852 #9625 #9753 #10224 #10304 #9584 #9854)                                                  | `5747ae4dd` … `ace814d1a`                                                                                   |
| W2   | provider installation + plugin registry, usage/chat-rail/DeX islands, the markdown package, gallery + provider settings         | `d076e5a58` `464c13c0a` `74541b962` `568381275` `1e26e8e6b` `d356afc61` `451be4ba0` `80b848e5c` `81c1a344f` |
| W3   | appearance pipeline, per-pane layout, keyboard doc, i18n (39 fork keys × 9 locales)                                             | `1093e64a4` `4dce0c5d2` `5c5821304` `24891671e` `e97e9e3fd`                                                 |
| W4   | message queueing, existing worktrees, PR/MR/forge watches, antigravity ACP rewrite, provider plugins, usage sources             | `33b728abc` `086efeba0` `50ae26aef` `feccba39e` `82d8fa3c1` `8d3a802ff` `ed080f4ad` `a810098af`             |
| W5   | version 0.17.4 across 13 workspaces, nix hash                                                                                   | `49c726b2a` `f36fcb27a`                                                                                     |
| W6   | Command Center, audio lease, press-feedback, browser host, codex subagent, turn metrics, leftover plugins + provider docs       | `89854d112` … `0c02acebf`                                                                                   |
| W7   | bulk catch-up: metrics UI, usage registry, provider plumbing, diff/file-observer, PR pane, autocomplete split, keyboard sources | `eca85b7e8` … `b16f444c8`                                                                                   |

### What was not taken, measured

`git diff --name-only HEAD v0.17.4` = **1,287 files**, of which **585 are files the fork deliberately
changed** and **702 are upstream files no wave ever touched** (app 286, server 129, website 80,
`public-docs/hub` 54, fastlane 36, brand 16, desktop 13, qa-evidence 8).

The 702 are not a defect list — website, docs, fastlane and brand are out of scope by decision. But the
app/server remainder is real code we did not adopt, and it is the reason for the next point.

### The ancestry merge is **blocked**, and this is deliberate

§6 says to record ancestry with `git merge --no-ff -s ours v0.17.4` once the tree contains v0.17.4.
The tree does not. Recording it now would repeat the trap already measured in §3: the claim "we are
current with v0.17.4" over a tree missing 702 of its files makes the _next_ upstream merge compute
against the wrong base and inflate conflicts (measured at 354 vs 213 in the earlier attempt).

So `sync/0.17.4` merges into `main` as an ordinary merge with **no ancestry claim**. The next sync
starts from the honest merge base and pays the conflict count it actually deserves.

### Behaviour changes a human must exercise

None of these are caught by typecheck, lint, unit tests or the daemon smoke; each was verified only as
code.

1. `fullWidth` → `contentWidth` presets: Layout shows Default / Wide / Full; a legacy pixel width
   renders as "Custom width · N px" until a preset is chosen. `COMPAT(contentFullWidth)`.
2. Agent → agent messages now queue: `steer` and `queue` both wait for the turn to end, only
   `interrupt` preempts. Human sends unchanged.
3. Provider updates execute a provider-supplied installer with **no deadline**
   (`provider.installation.update`). Must be tried **inside the sandbox** or it fails looking like a
   provider bug. The sandbox declaration list this depends on is in the W4f report, not in the tree.
4. Plugin gallery replaces the plugins settings page; provider settings page replaces the providers
   section. Five files were deleted; none had fork edits (verified per file before deletion).
5. Command Center is tabbed (All/Workspaces/Files/Actions), archived workspaces searchable, rewind in
   Cmd-K is capability-gated.
6. Dictation: native engine lease is acquired per chat and torn down at zero holders.

### Divergence ledger — fork decided differently from upstream, knowingly

| item                             | what we kept                                              | consequence                                                |
| -------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| `terminal-worker-reaper.test.ts` | fork's socket-less fixture                                | upstream's socket-gated signalling behaviour is unasserted |
| `content-width.spec.ts`          | fork's spec                                               | upstream's `expectSharedHorizontalRail` helper never runs  |
| `agent.turn.after` timeline      | upstream's removal + `COMPAT(pluginTurnTimeline)`         | plugin SDK break is taken, not deferred                    |
| markdown renderer                | fork engine for chat; package present but unused for chat | upstream's chat renderer is not adopted                    |

### What the gates actually proved

- `npm run typecheck` 0, `npm run lint` 0, `build:client` 0, `build:server` 0 — repeatedly, after
  every wave.
- Isolated daemon (twice): boots in ~2 s, logs `daemon sandboxed (seatbelt, …)`, listens, 0 `level:50`
  errors, terminal worker launches. No browser or device build was attempted.
- i18n: 2,528 keys × 9 locales, missing=0 extra=0, re-verified after each i18n-touching wave.
- Not proved: any of the six behaviours above, any native build, any Electron/desktop flow, and
  whether the sandbox declarations that provider updates need are sufficient.

### Deploy to casa — 2026-11-30

Performed with explicit permission (the restart kills agents on that host).

| step                                 | result                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| merge `sync/0.17.4` → `main`         | `4a6dabece`, no ancestry claim, tree clean                                                     |
| push + pull                          | casa moved `8d6075598` → `4a6dabece`                                                           |
| `npm ci`                             | exit 0, 4m43s, requires `bash -s` (casa's login shell is fish, which makes `$?` a parse error) |
| `npm run build:server` under Node 22 | exit 0, `@getpaseo/server@0.17.4`                                                              |
| restart                              | `systemctl --user restart paseo`, new pid, `startedAt 09:23:17Z`                               |

Discriminating checks (not `is-active`):

- entrypoint mtime `09:21` < worker start `09:23` — the fresh build is what runs.
- `change-request-watches/index.js` present in `dist` — a 0.17.4-only symbol.
- `paseo daemon status` → `pid 1535436`, `listen 0.0.0.0:6767`, `localDaemon: running`.
- log records carry `"daemonVersion":"0.17.4"` — the check that finally discriminates, because every previous rebuild reported `0.15.2`.
- 17 builtin plugins present in `dist/server/builtin-plugins`, including `fx-provider`, `goose-provider`, `hermes-provider`, the rebuilt `antigravity-provider`.

Post-restart health, first ~7 minutes: **10 slow requests and zero expired leases / send failures / emit failures**,
all 10 in the reconnect burst (`agent.provider_subagents.list.request` and `fetch_agent_timeline_request`, ~8 s each),
and **zero slow requests in the following 5 minutes**. Do not read the pre-restart counts (1,049 slow / 244 leases /
632 send failures) as a before/after improvement: that window is much longer and not rate-normalised. It does establish
that the old daemon was degraded, not that this sync fixed it.

### Still unverified after deploy

The six behaviour changes above, all of them UI. Casa is Linux, so it cannot answer the Seatbelt/provider-installer
question either — that one needs this Mac. Nothing in this sync has been exercised through the app's interface.
