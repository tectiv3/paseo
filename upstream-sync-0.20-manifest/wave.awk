# Assigns every contested path to the one wave that resolves it.
#
# Usage: awk -F'\t' -f upstream-sync-0.20-manifest/wave.awk contested.tsv
# Output: path \t wave
#
# The assignment lives here rather than in the plan prose so that each wave's
# resolutions.tsv gate and W20i's final check compare against the same rule.
# Precedence is load-bearing: W20b's 8 paths sit inside the package buckets and
# W20f's keyboard and core-actions paths sit inside packages/app, so the narrowest
# rule runs first and test files are peeled off before their package bucket.
#
# core-actions gets its own rule ahead of the test rule because W20f owns that
# tree's re-home including its tests (§3); the generic app rule would file them
# into W20e and the test rule into W20g. No contested path lives there at this
# head, so the split is unchanged: 8/5/49/80/6/65/35 = 248.
BEGIN {
  split("package.json package-lock.json nix/npm-deps.hash scripts/postinstall-patches.mjs packages/app/package.json packages/server/package.json packages/protocol/package.json packages/website/package.json", manifestPaths, " ")
  for (i in manifestPaths) w20b[manifestPaths[i]] = 1
}
{
  path = $1
  if (path in w20b)                                  { print path "\tW20b"; next }
  if (path ~ /^packages\/app\/src\/keyboard\//)       { print path "\tW20f"; next }
  if (path ~ /^packages\/app\/src\/core-actions\//)   { print path "\tW20f"; next }
  if (path ~ /\.(test|spec)\.tsx?$/)                  { print path "\tW20g"; next }
  if (path ~ /^packages\/server\//)                   { print path "\tW20d"; next }
  if (path ~ /^packages\/app\//)                      { print path "\tW20e"; next }
  if (path ~ /^packages\/(protocol|plugin|client)\//) { print path "\tW20c"; next }
  print path "\tW20i"
}
