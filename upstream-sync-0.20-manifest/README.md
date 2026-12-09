# 0.20.2 delta manifest

Lists of the `v0.18.2 → v0.20.2` delta, split by the action the merge takes, so that no path in a
list is absent from the revision it is applied to. The five files `generate.sh` writes are generated.
Two files and one directory are not: `resolutions.tsv` is committed with its header row and
hand-appended per wave, `wave.awk` is the wave assignment, and `baselines/` holds the two pre-sync
reports W20a captures. Together they are the only judgement in the directory.

## Regenerate

```bash
bash upstream-sync-0.20-manifest/generate.sh
```

Overrides: `BASE=<rev> TARGET=<rev> OUT=<dir>`. The script refuses to run when an uncommitted change
sits on a path `apply.txt` would overwrite, and takes about 7 s. It prints
`base= target= head= apply= delete= contested= renames=` on the last line; record that line in the
sync commit message.

## What each file is

| file              | consumer                                      | meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply.txt`       | `xargs -n 100 git checkout v0.20.2 -- < file` | every path the branch left byte-identical to `v0.18.2` (modifications and additions), plus the 12 rename targets. Every path exists at `v0.20.2`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `delete.txt`      | `xargs -n 100 rm -f < file` then `git add -A` | the 38 upstream deletions the fork never touched, plus the 12 rename sources. No path here exists at `v0.20.2`, and none overlaps `apply.txt`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `contested.txt`   | the wave that owns the path                   | 248 paths: the branch diverges from `v0.18.2` on them, or upstream deletes a file the fork edited. Nothing applies these automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `contested.tsv`   | the per-file ledger                           | `path \t class \t fork churn \t upstream churn`; class is `contested` or `fork-modified-deletion`, churn is `+n-m-` from `git diff --numstat`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `renames.tsv`     | the rename step                               | `source \t target \t similarity \t fork-churn\|clean`; similarity is git's number without the `R` prefix (`097` for `R097`), the target is in `apply.txt`, the source is in `delete.txt`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `resolutions.tsv` | the wave that owns the path, then W20i        | **not generated**, committed in W20a with the header `path\twave\tresolution\tnote` and no data rows. Each wave appends one `path \t wave \t take-upstream\|keep-fork\|merge \t note` row per contested path it resolves, and diffs its rows against `wave.awk`'s slice (W20b 8, W20c 5, W20d 49, W20e 80, W20f 6, W20g 65, W20i 35). W20i needs every recorded `(path, wave)` pair to equal `wave.awk`'s output over `contested.tsv`. **Non-contested paths are not recorded** — `apply.txt` and `delete.txt` already are their resolution. A hand-added column inside a generated file is erased by the next run. |
| `wave.awk`        | every wave's ledger gate, then W20i           | **not generated**. `awk -F'\t' -f wave.awk contested.tsv` prints `path \t wave` for all 248, summing to 8 / 5 / 49 / 80 / 6 / 65 / 35 with no path unowned or owned twice. The rule lives here so the gates compare against one assignment instead of a count.                                                                                                                                                                                                                                                                                                                                                      |
| `baselines/`      | §5.1 and §5.4                                 | **not generated**. `knip-head.txt` (the pre-sync `npm run knip` report) and `binding-ids-head.txt` (86 binding ids from the `keyboard-shortcuts.ts` that W20a deletes), both captured in W20a step 0 before the checkout. `/tmp` is not evidence.                                                                                                                                                                                                                                                                                                                                                                   |

BSD `xargs` has no `-a` (it errors `invalid option -- a`), so both lists are redirected into `xargs` with
the command's own arguments before the batch. `git checkout <rev> --` stages what it writes, so the
post-apply gate compares path sets instead of reading `git status`.

`measure.mjs` prints the numbers in `upstream-sync-0.20-plan.md` §11 from git alone
(`node upstream-sync-0.20-manifest/measure.mjs`). It reads the generated lists, so regenerate first.

## Invariants (check after every regeneration)

```bash
M=upstream-sync-0.20-manifest
while read -r p; do git cat-file -e "v0.20.2:$p" 2>/dev/null || echo "MISSING $p"; done < $M/apply.txt | wc -l   # 0
while read -r p; do git cat-file -e "v0.20.2:$p" 2>/dev/null && echo "STILL THERE $p"; done < $M/delete.txt | wc -l   # 0
comm -12 $M/apply.txt $M/delete.txt | wc -l   # 0
cat $M/apply.txt $M/delete.txt $M/contested.txt | sort -u | wc -l   # 2563 = delta paths, both rename sides
```

After the apply, the same directory answers the second question — did what landed match what was asked
for? Commit everything before running it, `git status --porcelain` empty: `git add -A` in the apply
step stages the worktree, so an untracked manifest directory would add paths the manifest does not
list. `baselines/` has to be filled from the still-pre-sync tree first — W20a step 0 does that and
commits it before the checkout — otherwise §5.1 and §5.4 have nothing to compare against.

```bash
{ cat $M/apply.txt $M/delete.txt; } | sort -u > /tmp/expected.txt
git diff --name-status -M HEAD | cut -f2- | tr '\t' '\n' | sort -u > /tmp/landed.txt
diff /tmp/expected.txt /tmp/landed.txt    # no output
```

The importer sweep for the 12 renamed modules lives in `upstream-sync-0.20-plan.md` §4.3; its pre-apply
baseline is 35 distinct importer files over 7 stems (21 `apply.txt`, 5 `contested.txt`, 9 `delete.txt`).

`git checkout <rev> -- a b` aborts the whole invocation when one pathspec is unknown and applies
nothing (verified in a scratch repo: one unknown path, exit 1, the valid path untouched). That is why
deleted paths and rename sources are in `delete.txt` and not in `apply.txt`, and why `apply.txt`
contains no path that is absent at `v0.20.2`.

## Counts at `head=e5d8b4b1e`

| class                                             | count |
| ------------------------------------------------- | ----- |
| `apply.txt`                                       | 2265  |
| `delete.txt`                                      | 50    |
| `contested.txt`                                   | 248   |
| `renames.tsv`                                     | 12    |
| total paths                                       | 2563  |
| delta entries (`git diff --name-status -M` lines) | 2551  |
