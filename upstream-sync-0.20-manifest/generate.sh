#!/usr/bin/env bash
# Regenerate the 0.20.2 delta manifest. One purpose: turn the delta between two
# tags into lists that git commands can consume directly, without a path in a
# list ever being absent from the revision it is checked out against.
#
#   bash upstream-sync-0.20-manifest/generate.sh
#
# Overrides: BASE=<rev> TARGET=<rev> OUT=<dir>
#
# Outputs (paths are relative to the repo root, run from there):
#   apply.txt       checkout these from TARGET   (clean modifications, clean additions,
#                                                  rename targets)
#   delete.txt      rm these                      (upstream deletions + rename sources)
#   contested.txt   needs judgement               (fork diverges from BASE, or upstream
#                                                  deletes a file the fork edited)
#   renames.tsv     source, target, similarity, whether the source has fork churn
#   contested.tsv   path, class, fork churn, upstream churn
set -euo pipefail

BASE=${BASE:-v0.18.2}
TARGET=${TARGET:-v0.20.2}
OUT=${OUT:-$(cd "$(dirname "$0")" && pwd)}

cd "$(git rev-parse --show-toplevel)"
mkdir -p "$OUT"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Paths where HEAD differs from BASE. A delta path in this set is contested.
git diff --name-only -M "$BASE" HEAD | sort > "$tmp/divergent"
git diff --name-status -M "$BASE" "$TARGET" > "$tmp/delta"

: > "$OUT/apply.txt"
: > "$OUT/delete.txt"
: > "$OUT/contested.txt"
: > "$OUT/renames.tsv"
: > "$OUT/contested.tsv"

awk -F'\t' -v divergent="$tmp/divergent" \
  -v APPLY="$OUT/apply.txt" -v DELETE="$OUT/delete.txt" \
  -v CONTESTED="$OUT/contested.txt" -v RENAMES="$OUT/renames.tsv" '
  BEGIN { while ((getline line < divergent) > 0) fork[line] = 1 }
  {
    status = $1; sub(/[0-9]+$/, "", status)
    if (status == "R") {
      source = $2; target = $3
      print target > APPLY
      print source > DELETE
      printf "%s\t%s\t%s\t%s\n", source, target, substr($1, 2), (source in fork ? "fork-churn" : "clean") \
        > RENAMES
      next
    }
    path = $2
    if (status == "D") {
      if (path in fork) print path > CONTESTED
      else print path > DELETE
      next
    }
    if (path in fork) print path > CONTESTED
    else print path > APPLY
  }
' "$tmp/delta"

# Per-file ledger for the contested set: class, fork churn (BASE..HEAD), upstream
# churn (BASE..TARGET). Deleted-by-upstream paths report the whole file as churn
# on the target side.
while read -r path; do
  if git cat-file -e "$TARGET:$path" 2>/dev/null; then
    class=contested
    upstream=$(git diff --numstat "$BASE" "$TARGET" -- "$path" | awk '{print $1"+"$2"-"}')
  else
    class=fork-modified-deletion
    upstream="deleted"
  fi
  fork=$(git diff --numstat "$BASE" HEAD -- "$path" | awk '{print $1"+"$2"-"}')
  printf '%s\t%s\t%s\t%s\n' "$path" "$class" "${fork:-0+0-}" "${upstream:-0+0-}" >> "$OUT/contested.tsv"
done < "$OUT/contested.txt"

for f in apply delete contested; do
  sort -o "$OUT/$f.txt" "$OUT/$f.txt"
done
sort -o "$OUT/contested.tsv" "$OUT/contested.tsv"

# A checkout from TARGET overwrites the worktree, so uncommitted work on any
# apply path is a lost-edit, not a manifest bug. Refuse instead of classifying it.
git status --porcelain --untracked-files=no | cut -c4- | sort > "$tmp/dirty"
clash=$(comm -12 "$tmp/dirty" "$OUT/apply.txt")
if [ -n "$clash" ]; then
  echo "refusing: uncommitted changes on paths the manifest would overwrite:" >&2
  echo "$clash" >&2
  exit 1
fi

printf 'base=%s target=%s head=%s\n' "$BASE" "$TARGET" "$(git rev-parse --short HEAD)"
printf 'apply=%s delete=%s contested=%s renames=%s\n' \
  "$(wc -l < "$OUT/apply.txt" | tr -d ' ')" \
  "$(wc -l < "$OUT/delete.txt" | tr -d ' ')" \
  "$(wc -l < "$OUT/contested.txt" | tr -d ' ')" \
  "$(wc -l < "$OUT/renames.tsv" | tr -d ' ')"
