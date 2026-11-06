# Group the same project across hosts: root-commit project key

## Problem

The same project checked out on two hosts shows as two sidebar rows. Grouping relies on
`projectKey`, derived from the git remote (`packages/server/src/server/project-key.ts`). A remote URL
is not an identity: the same repo has different URLs per machine.

| Project | Host A                                                                                  | Host B                                                                                              | Result                                            |
| ------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `paseo` | `origin` = `github.com/tectiv3/paseo` (also a `casa` remote at `casa.tail386db.ts.net`) | `origin` = `/home/ubuntu/code/git/paseo` (a filesystem path; `parseGitRemoteLocation` returns null) | `remote:github.com/…` vs `host:<serverId>:<path>` |
| `yanki` | only remote is `casa` (daemon reads only `origin`)                                      | likely a path remote                                                                                | both host-local                                   |

No remote-selection rule fixes this. The remote URL is the wrong input.

## Design

Derive the key from the repo's root commit, which every clone, mirror and bare copy shares. Checked
on the real repos: `paseo` `fee0f4fd…` and `yanki` `146ab059…` are identical in the local checkouts
and in the `casa` bare repos.

`deriveProjectKey` order:

1. `root:<sha>` from the root commit.
2. else the existing remote key (`remote:<host>/<path>`), for shallow clones and repos with no commits.
3. else the existing host-local key.

The `#subdir:<path>` suffix for projects rooted in a subdirectory of a repo stays on the root key.

### Root commit selection

- Read with `git rev-list --first-parent --max-parents=0 HEAD`. The first-parent chain is linear,
  so it has one root, and merging an unrelated history into mainline later does not change it.
- Shallow repos (`git rev-parse --is-shallow-repository`) skip it: the visible "root" is the graft
  boundary and differs per clone.
- `getRootCommit` returns null only for definite outcomes: not a git repository, unborn HEAD, or a
  shallow clone. Those fall through to the remote or host-local key. Any other git failure throws
  `RootCommitReadError`, and `deriveProjectKeyForCheckout` then keeps the persisted key (or, for a
  new project, the remote-derived key), so a transient failure never regroups a project.
- The root commit never changes for a given repository, so cache it per git common dir in the
  daemon process. Concurrent reads share one in-flight promise; null results and failures are not
  cached. This keeps large repos from paying the history walk on every reconciliation.
- Gather it with the other git facts in `checkout-git.ts` (around line 1870) as `rootCommit`, and pass
  it to every `deriveProjectKey` caller: `workspace-reconciliation-service.ts`,
  `workspace-provisioning-service.ts` (four call sites), the bootstrap paths, and the test fixture.
  Reconciliation already rewrites a changed key (`workspace-reconciliation-service.ts:414`), so
  existing records update without a migration.

### Effects to accept

- Sidebar `viewKey` equals `projectKey` for grouped projects, so every project that switches key
  loses its sidebar collapse and pin state once. Placement-keyed (ungrouped) projects are unaffected.
- A fork or mirror with an unchanged root commit groups with its upstream. This is the intended
  meaning of "same project" and is far narrower than name matching.
- A copied repo (`cp -r`) shares the root commit and groups with the original.
- Hosts on different daemon versions do not group until both are upgraded: old daemons still emit
  `remote:` keys.
- Shallow clones stay on the `remote:` key and do not group with a full clone elsewhere.
- A repo first inspected while HEAD is on an orphan branch (such as `gh-pages`) caches that branch's
  root until the daemon restarts. Rare; the cache is what keeps large repos from re-walking history.
- The legacy first-materialization bootstrap (`workspace-registry-bootstrap-legacy.ts`, a tagged
  COMPAT shim) keeps its sync remote-based key; reconciliation rewrites it to the root key.
- No app or protocol change: `projectKey` stays opaque and daemon-owned. Update the "normalized Git
  remote is the current key producer" wording in `docs/glossary.md` and `docs/data-model.md`.

## Tests

- `project-key` tests: root key wins over remote; falls back to the remote key when shallow or
  rootless; subdir suffix preserved; a failed read keeps the persisted key.
- `checkout-git` tests against a real temp repo: root commit read, merged unrelated history
  (same root regardless of HEAD), failed read throws, shallow clone, empty repo.
- Run only the changed files; `npm run typecheck` and `npm run lint` after changes, rebuilding
  `build:server` first if declarations are stale.
