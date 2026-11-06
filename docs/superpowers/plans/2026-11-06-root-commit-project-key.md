# Root-commit project key Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers-extended-cc:subagent-driven-development (if subagents available) or superpowers-extended-cc:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group the same repo across hosts by deriving `projectKey` from the repo's root commit instead of a per-machine remote URL.

**Architecture:** `checkout-git.ts` gains `getRootCommit` (smallest root of `HEAD`, null when shallow or empty, cached per git common dir). `project-key.ts` gains an optional `rootCommit` input that takes priority over the remote key, plus one async helper `deriveProjectKeyForCheckout` that the five live call sites use. Daemon-only: no protocol, app, or wire change.

**Tech Stack:** TypeScript, Node child-process git, vitest. Spec: `docs/superpowers/specs/2026-11-06-root-commit-project-key-design.md`.

**Test rules (CLAUDE.md):** never run a whole suite. Run single files: `npx vitest run <file> --bail=1 > /tmp/out.txt 2>&1`, then read the file. Run `npm run typecheck` and `npm run lint` after changes; `npm run build:server` first if cross-package declarations are stale.

---

## File Structure

- Modify `packages/server/src/utils/checkout-git.ts` — add exported `getRootCommit`.
- Modify `packages/server/src/utils/checkout-git.test.ts` — tests for it (append a `describe`).
- Modify `packages/server/src/server/project-key.ts` — `rootCommit` input, `deriveProjectKeyForCheckout`.
- Modify `packages/server/src/server/project-key.test.ts` — unit + real-repo tests.
- Modify `packages/server/src/server/workspace-reconciliation-service.ts` (~403) and `packages/server/src/server/session/workspace-provisioning/workspace-provisioning-service.ts` (~210, ~345, ~442, ~492) — switch to the helper.
- Modify `docs/glossary.md`, `docs/data-model.md` — key producer wording.
- Leave alone: `workspace-registry-bootstrap-legacy.ts` (sync, tagged COMPAT) and `test-fixtures/reconciliation-responsiveness.ts` (non-git).

---

### Task 1: `getRootCommit`

**Files:**

- Modify: `packages/server/src/utils/checkout-git.ts` (after `getOriginRemoteUrl`, ~line 1405)
- Test: `packages/server/src/utils/checkout-git.test.ts` (append; add `getRootCommit` to the existing import list from `./checkout-git.js`)

- [ ] **Step 1: Write the failing tests** — append at the end of `checkout-git.test.ts`:

```ts
describe("getRootCommit", () => {
  const identity = {
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...identity },
    }).trim();
  const dirs: string[] = [];
  const makeDir = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "root-commit-")));
    dirs.push(dir);
    return dir;
  };
  const makeRepo = () => {
    const dir = makeDir();
    git(dir, "init", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "a");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "root");
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("returns the root commit and is identical in a clone", async () => {
    const repo = makeRepo();
    const root = git(repo, "rev-list", "--max-parents=0", "HEAD");
    const clone = join(makeDir(), "clone");
    git(repo, "clone", repo, clone);
    expect(await getRootCommit(repo)).toBe(root);
    expect(await getRootCommit(clone)).toBe(root);
  });

  it("returns the smallest root when history has several", async () => {
    const repo = makeRepo();
    git(repo, "checkout", "--orphan", "other");
    writeFileSync(join(repo, "b.txt"), "b");
    git(repo, "add", "b.txt");
    git(repo, "commit", "-m", "second root");
    git(repo, "checkout", "main");
    git(repo, "merge", "--allow-unrelated-histories", "-m", "merge", "other");
    const roots = git(repo, "rev-list", "--max-parents=0", "HEAD").split("\n").sort();
    expect(roots).toHaveLength(2);
    expect(await getRootCommit(repo)).toBe(roots[0]);
  });

  it("returns null for a shallow clone", async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, "c.txt"), "c");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "second");
    const clone = join(makeDir(), "shallow");
    git(repo, "clone", "--depth", "1", `file://${repo}`, clone);
    expect(await getRootCommit(clone)).toBeNull();
  });

  it("returns null for a repo without commits and for a non-git directory", async () => {
    const empty = makeDir();
    git(empty, "init", "-b", "main");
    expect(await getRootCommit(empty)).toBeNull();
    expect(await getRootCommit(makeDir())).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/server/src/utils/checkout-git.test.ts -t getRootCommit --bail=1 > /tmp/out.txt 2>&1`
Expected: FAIL, `getRootCommit` is not exported.

- [ ] **Step 3: Implement** — add after `getOriginRemoteUrl` in `checkout-git.ts`:

```ts
// A root commit never changes for a repository, so cache by common dir to keep large repos from
// re-walking history on every reconciliation. Only successes are cached.
const rootCommitCache = new Map<string, string>();

/**
 * The repo's smallest root commit, identical in every clone, mirror and bare copy. Null for
 * shallow clones (the visible "root" is a per-clone graft boundary), repos without commits, and
 * non-git directories.
 */
export async function getRootCommit(
  cwd: string,
  context?: CheckoutContext,
): Promise<string | null> {
  try {
    const run = getRunGitCommand(context);
    const commonDir = await resolveGitCommonDir(cwd, context);
    const cached = commonDir ? rootCommitCache.get(commonDir) : undefined;
    if (cached) return cached;

    const shallow = await run(["rev-parse", "--is-shallow-repository"], {
      cwd,
      envOverlay: READ_ONLY_GIT_ENV,
    });
    if (shallow.stdout.trim() === "true") return null;

    const { stdout } = await run(["rev-list", "--max-parents=0", "HEAD"], {
      cwd,
      envOverlay: READ_ONLY_GIT_ENV,
    });
    const root =
      stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .sort()[0] ?? null;
    if (root && commonDir) rootCommitCache.set(commonDir, root);
    return root;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run to verify pass** — same command. Expected: PASS (4 tests).
- [ ] **Step 5: Commit** — `git add packages/server/src/utils/checkout-git.ts packages/server/src/utils/checkout-git.test.ts && git commit -m "Read a repository's root commit"`

---

### Task 2: Root key in `deriveProjectKey` plus the async helper

**Files:**

- Modify: `packages/server/src/server/project-key.ts`
- Test: `packages/server/src/server/project-key.test.ts`

- [ ] **Step 1: Write the failing tests** — add inside `describe("deriveProjectKey")` and a new describe:

```ts
test("a root commit wins over the remote and keeps the subdir suffix", () => {
  const worktreeRoot = path.resolve("host-a", "repo");
  const remoteUrl = "git@github.com:getpaseo/paseo.git";
  const base = { remoteUrl, worktreeRoot, mainRepoRoot: null, rootCommit: "abc123" };
  expect(deriveProjectKey({ ...base, rootPath: worktreeRoot })).toBe("root:abc123");
  expect(deriveProjectKey({ ...base, rootPath: path.join(worktreeRoot, "packages", "app") })).toBe(
    "root:abc123#subdir:packages/app",
  );
});

test("falls back to the remote key without a root commit", () => {
  expect(
    deriveProjectKey({
      rootPath,
      remoteUrl: "git@github.com:getpaseo/paseo.git",
      worktreeRoot: rootPath,
      mainRepoRoot: null,
      rootCommit: null,
    }),
  ).toBe("remote:github.com/getpaseo/paseo");
});
```

```ts
describe("deriveProjectKeyForCheckout", () => {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env }).trim();

  test("groups checkouts of one repo whose remotes differ per machine", async () => {
    const tempRoot = realpathSync(mkdtempSync(path.join(tmpdir(), "project-key-root-")));
    try {
      const bare = path.join(tempRoot, "bare.git");
      const hostA = path.join(tempRoot, "a");
      const hostB = path.join(tempRoot, "b");
      mkdirSync(hostA);
      git(hostA, "init", "-b", "main");
      writeFileSync(path.join(hostA, "f"), "x");
      git(hostA, "add", ".");
      git(hostA, "commit", "-m", "root");
      git(tempRoot, "clone", "--bare", hostA, bare);
      git(tempRoot, "clone", bare, hostB);
      git(hostA, "remote", "add", "origin", "git@github.com:me/repo.git");
      git(hostB, "remote", "set-url", "origin", bare);

      const keyFor = (rootPath: string, remoteUrl: string | null, serverId: string) =>
        deriveProjectKeyForCheckout({
          rootPath,
          checkout: { remoteUrl, worktreeRoot: rootPath, mainRepoRoot: null },
          serverId,
        });

      const a = await keyFor(hostA, "git@github.com:me/repo.git", "srv-a");
      const b = await keyFor(hostB, bare, "srv-b");
      expect(a).toMatch(/^root:[0-9a-f]{40}$/u);
      expect(b).toBe(a);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("keeps the remote key for a directory that is not a repository", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "project-key-nogit-"));
    try {
      expect(
        await deriveProjectKeyForCheckout({
          rootPath: dir,
          checkout: {
            remoteUrl: "git@github.com:me/repo.git",
            worktreeRoot: dir,
            mainRepoRoot: null,
          },
          serverId: "srv",
        }),
      ).toBe("remote:github.com/me/repo");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
```

Add imports: `execFileSync` from `node:child_process`, `realpathSync`/`writeFileSync` from `node:fs`, and `deriveProjectKeyForCheckout`.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/server/src/server/project-key.test.ts --bail=1 > /tmp/out.txt 2>&1`
Expected: FAIL (`rootCommit` ignored, helper missing).

- [ ] **Step 3: Implement** in `project-key.ts`:

```ts
import type { ProjectCheckoutLitePayload } from "@getpaseo/protocol/messages";
import { getRootCommit } from "../utils/checkout-git.js";
```

Add `rootCommit?: string | null;` to `deriveProjectKey`'s input, and replace the `if (remote) {` block's head with the root branch:

```ts
  if (input.rootCommit) {
    const rootKey = `root:${input.rootCommit}`;
    return selectedPath ? `${rootKey}#subdir:${selectedPath.replaceAll("\\", "/")}` : rootKey;
  }
  if (remote) {
```

Add the helper below `deriveProjectKey`:

```ts
/** The single entry point for live key derivation: reads the root commit, then derives. */
export async function deriveProjectKeyForCheckout(input: {
  rootPath: string;
  checkout: Pick<ProjectCheckoutLitePayload, "remoteUrl" | "worktreeRoot" | "mainRepoRoot">;
  serverId?: string;
}): Promise<string> {
  return deriveProjectKey({
    rootPath: input.rootPath,
    remoteUrl: input.checkout.remoteUrl,
    worktreeRoot: input.checkout.worktreeRoot,
    mainRepoRoot: input.checkout.mainRepoRoot,
    rootCommit: await getRootCommit(input.rootPath),
    serverId: input.serverId,
  });
}
```

If `checkout-git.ts` already imports `project-key.ts` transitively (circular import), run typecheck; if it fails, move `getRootCommit` into its own `utils/root-commit.ts` that takes a git runner. Expected: no cycle.

- [ ] **Step 4: Run to verify pass** — same command. Expected: PASS.
- [ ] **Step 5: Commit** — `git add packages/server/src/server/project-key.ts packages/server/src/server/project-key.test.ts && git commit -m "Derive the project key from the root commit"`

---

### Task 3: Use the helper at the live call sites

**Files:**

- Modify: `workspace-reconciliation-service.ts:403`, `workspace-provisioning-service.ts:210, 345, 442, 492` (all under `packages/server/src/server/`)

- [ ] **Step 1: Replace each call.** Pattern, using that site's own variables (`currentGit` / `checkout` / `projectCheckout`, `project.rootPath` / `rootPath` / `input.repoRoot`, `serverId`):

```ts
// before
projectKey: deriveProjectKey({ rootPath, remoteUrl: checkout.remoteUrl, worktreeRoot: checkout.worktreeRoot, mainRepoRoot: checkout.mainRepoRoot, serverId }),
// after
projectKey: await deriveProjectKeyForCheckout({ rootPath, checkout, serverId }),
```

`workspace-reconciliation-service.ts`: `const projectKey = await deriveProjectKeyForCheckout({ rootPath: project.rootPath, checkout: currentGit, serverId: this.serverId });` — confirm the enclosing function is `async`. Update the import in each file to `deriveProjectKeyForCheckout`. Every enclosing function is already awaiting `getCheckout`, so `await` is available; if one is not async, make it async and await its callers.

- [ ] **Step 2: Typecheck and lint**

Run: `npm run typecheck` and `npm run lint -- packages/server/src/server/project-key.ts packages/server/src/utils/checkout-git.ts packages/server/src/server/workspace-reconciliation-service.ts packages/server/src/server/session/workspace-provisioning/workspace-provisioning-service.ts`
Expected: no errors.

- [ ] **Step 3: Run the affected suites, one file at a time**

```
npx vitest run packages/server/src/server/workspace-reconciliation-service.test.ts --bail=1 > /tmp/out1.txt 2>&1
npx vitest run packages/server/src/server/session/workspace-provisioning/workspace-provisioning-service.test.ts --bail=1 > /tmp/out2.txt 2>&1
npx vitest run packages/server/src/server/workspace-registry.test.ts --bail=1 > /tmp/out3.txt 2>&1
```

Expected: PASS. Tests that mock `getCheckout` with fake paths get a null root commit and keep their `remote:` keys. A failure from a test that builds a real repo and asserts `remote:…` means the key is now `root:<sha>`; update that assertion to the root commit it created, and nothing else.

- [ ] **Step 4: Format and commit** — `npm run format:files -- <changed files>`, then `git add -u && git commit -m "Use the root-commit key for live project keys"`

---

### Task 4: Docs and real-data check

**Files:**

- Modify: `docs/glossary.md` (Project entry), `docs/data-model.md` (line ~9)

- [ ] **Step 1: Reword** both docs: the key producer is the repo's root commit (`root:<sha>`), then the normalized git remote for shallow or commit-less repos, then a host-local path; consumers still never parse or rederive it. Integrate into the existing sentence; do not append a paragraph. Run `npm run format:files -- docs/glossary.md docs/data-model.md`.
- [ ] **Step 2: Real-data check.** Against the dev daemon only (never restart the 6767 daemon), or with a one-off script calling `deriveProjectKeyForCheckout` on `~/code/paseo` and `~/code/yanki`. Expected: `root:fee0f4fd285d2549ddad8d265fd4df69d1740bd0` and `root:146ab0599ab707afff2ebcac71753cddadd6937a`, matching the `casa` bare repos.
- [ ] **Step 3: Commit** — `git add docs && git commit -m "Document the root-commit project key"`

After release, the production daemon rewrites keys on its next reconciliation; the other host needs the same build. Collapse and pin state resets once for projects whose key changed.
