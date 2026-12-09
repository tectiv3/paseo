// Reproduces the numbers in upstream-sync-0.20-plan.md §11 from git alone.
// Run from the repo root: node upstream-sync-0.20-manifest/measure.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const BASE = process.env.BASE ?? "v0.18.2";
const TARGET = process.env.TARGET ?? "v0.20.2";
const MANIFEST = "upstream-sync-0.20-manifest";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const lines = (text) => text.split("\n").filter(Boolean);
const numstatSum = (args) =>
  lines(git("diff", "--numstat", ...args))
    .map((line) => line.split("\t"))
    .reduce(
      (acc, [add, del]) => [acc[0] + (Number(add) || 0), acc[1] + (Number(del) || 0)],
      [0, 0],
    );

const delta = lines(git("diff", "--name-status", "-M", BASE, TARGET)).map((line) =>
  line.split("\t"),
);
const statusCount = delta.reduce((acc, [status]) => {
  const kind = status[0];
  acc[kind] = (acc[kind] ?? 0) + 1;
  return acc;
}, {});
const deltaPaths = new Set(delta.flatMap(([, a, b]) => (b ? [a, b] : [a])));
const [ins, dels] = numstatSum([BASE, TARGET]);
const [forkIns, forkDels] = numstatSum([BASE, "HEAD"]);
const divergent = lines(git("diff", "--name-only", "-M", BASE, "HEAD"));
const contested = lines(readFileSync(`${MANIFEST}/contested.tsv`, "utf8")).map((line) =>
  line.split("\t"),
);

const testRows = contested.filter(([path]) => /\.(test|spec)\./.test(path));
const [testIns, testDels] = numstatSum([BASE, "HEAD", "--", ...testRows.map(([path]) => path)]);
const [allIns, allDels] = contested.reduce(
  (acc, [, , fs]) => {
    const [[add, del]] = fs.split(" ").map((part) => part.split(/[+-]/).map(Number));
    return [acc[0] + add, acc[1] + del];
  },
  [0, 0],
);

const compat = (rev) => lines(git("grep", "-l", "COMPAT(", rev, "--", "packages")).length;
const tags = new Set(
  (
    git("grep", "-h", "COMPAT(", "HEAD", "--", "packages").match(/COMPAT\([A-Za-z0-9_.-]*\)/g) ?? []
  ).map((tag) => tag.slice(7, -1)),
);

const idCount = (text) =>
  new Set(
    [...text.matchAll(/id: "([^"]+)"/g)]
      .filter((match) =>
        text
          .slice(match.index, match.index + 200)
          .split("}")[0]
          .includes("action"),
      )
      .map((match) => match[1]),
  );

const headBindings = idCount(git("show", `HEAD:packages/app/src/keyboard/keyboard-shortcuts.ts`));
const targetBindings = idCount(
  git("show", `${TARGET}:packages/app/src/core-actions/internal/bindings.ts`),
);
const shared = [...headBindings].filter((id) => targetBindings.has(id));
const localeFiles = readdirSync("packages/app/src/i18n/resources").filter((f) => f.endsWith(".ts"));
const enKeys = (
  readFileSync("packages/app/src/i18n/resources/en.ts", "utf8").match(
    /^\s{2,}[A-Za-z0-9_]+\s*:\s*("[^"]*"|`[^`]*`|'[^']*'),?\s*$/gm,
  ) ?? []
).length;
const routes = lines(git("ls-files", "packages/app/src/app")).filter((path) =>
  path.endsWith(".tsx"),
);

const rows = [
  ["delta entries", delta.length],
  [
    "delta status split",
    `A ${statusCount.A} D ${statusCount.D} M ${statusCount.M} R ${statusCount.R}`,
  ],
  ["delta paths, both rename sides", deltaPaths.size],
  ["delta lines", `+${ins} -${dels}`],
  ["branch divergence from " + BASE, `${divergent.length} files, +${forkIns} -${forkDels}`],
  ["apply.txt", lines(readFileSync(`${MANIFEST}/apply.txt`, "utf8")).length],
  ["delete.txt", lines(readFileSync(`${MANIFEST}/delete.txt`, "utf8")).length],
  ["contested.txt", lines(readFileSync(`${MANIFEST}/contested.txt`, "utf8")).length],
  ["renames.tsv", lines(readFileSync(`${MANIFEST}/renames.tsv`, "utf8")).length],
  [
    "fork-modified deletions",
    contested.filter(([, cls]) => cls === "fork-modified-deletion").length,
  ],
  ["contested test files", testRows.length],
  ["contested test churn", `${testIns + testDels} of ${allIns + allDels}`],
  [
    "keyboard + core-actions delta entries",
    delta.filter(([, a, b]) => /^packages\/app\/src\/(keyboard|core-actions)\//.test(b ?? a))
      .length,
  ],
  [
    "binding ids HEAD / " + TARGET,
    `${headBindings.size} / ${targetBindings.size}, shared ${shared.length}`,
  ],
  [
    "COMPAT carrier files HEAD / " + BASE + " / " + TARGET,
    `${compat("HEAD")} / ${compat(BASE)} / ${compat(TARGET)}`,
  ],
  ["distinct COMPAT tags at HEAD", tags.size],
  ["i18n locale files / leaf keys in en.ts", `${localeFiles.length} / ${enKeys}`],
  ["web route files", routes.length],
  ["files between main and HEAD", lines(git("diff", "--name-only", "-M", "main", "HEAD")).length],
  ["upstream commits missing from HEAD", lines(git("rev-list", "--count", "HEAD.." + BASE))[0]],
];

for (const [name, value] of rows) console.log(`${value}\t${name}`);
