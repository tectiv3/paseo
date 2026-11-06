import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { runGitCommand, type RunGitCommand } from "../utils/run-git-command.js";
import {
  deriveProjectGroupingDisplayName,
  deriveProjectKey,
  deriveProjectKeyForCheckout,
} from "./project-key.js";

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

  describe("without a readable root commit", () => {
    const remoteUrl = "git@github.com:me/repo.git";
    const dirs: string[] = [];
    const makeDir = () => {
      const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "project-key-fallback-")));
      dirs.push(dir);
      return dir;
    };
    const makeRepo = () => {
      const dir = makeDir();
      git(dir, "init", "-b", "main");
      writeFileSync(path.join(dir, "f"), "x");
      git(dir, "add", ".");
      git(dir, "commit", "-m", "root");
      return dir;
    };
    const failingRevList: RunGitCommand = (args, options) =>
      args[0] === "rev-list"
        ? Promise.reject(new Error("simulated git failure"))
        : runGitCommand(args, options);
    afterEach(() => {
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    test("a commit-less repo keys by its remote", async () => {
      const dir = makeDir();
      git(dir, "init", "-b", "main");
      expect(
        await deriveProjectKeyForCheckout({
          rootPath: dir,
          checkout: { remoteUrl, worktreeRoot: dir, mainRepoRoot: null },
          serverId: "srv",
        }),
      ).toBe("remote:github.com/me/repo");
    });

    test("a commit-less repo without a remote keys by host and path", async () => {
      const dir = makeDir();
      git(dir, "init", "-b", "main");
      const key = await deriveProjectKeyForCheckout({
        rootPath: dir,
        checkout: { remoteUrl: null, worktreeRoot: dir, mainRepoRoot: null },
        serverId: "srv",
      });
      expect(key).toBe(
        deriveProjectKey({
          rootPath: dir,
          remoteUrl: null,
          worktreeRoot: dir,
          mainRepoRoot: null,
          serverId: "srv",
        }),
      );
      expect(key.startsWith("host:srv:")).toBe(true);
    });

    test("a shallow clone keys by its remote", async () => {
      const repo = makeRepo();
      writeFileSync(path.join(repo, "g"), "y");
      git(repo, "add", ".");
      git(repo, "commit", "-m", "second");
      const clone = path.join(makeDir(), "shallow");
      git(repo, "clone", "--depth", "1", `file://${repo}`, clone);
      expect(
        await deriveProjectKeyForCheckout({
          rootPath: clone,
          checkout: { remoteUrl, worktreeRoot: clone, mainRepoRoot: null },
          serverId: "srv",
        }),
      ).toBe("remote:github.com/me/repo");
    });

    test("a failed read keeps the persisted key, else falls back to the remote", async () => {
      const repo = makeRepo();
      const input = {
        rootPath: repo,
        checkout: { remoteUrl, worktreeRoot: repo, mainRepoRoot: null },
        serverId: "srv",
        context: { runGitCommand: failingRevList },
      };
      expect(await deriveProjectKeyForCheckout({ ...input, persistedKey: "root:persisted" })).toBe(
        "root:persisted",
      );
      expect(await deriveProjectKeyForCheckout(input)).toBe("remote:github.com/me/repo");
    });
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

describe("deriveProjectKey", () => {
  const rootPath = path.resolve("repo");
  const derive = (remoteUrl: string) =>
    deriveProjectKey({ rootPath, remoteUrl, worktreeRoot: rootPath, mainRepoRoot: null });

  test("a root commit wins over the remote and keeps the subdir suffix", () => {
    const worktreeRoot = path.resolve("host-a", "repo");
    const remoteUrl = "git@github.com:getpaseo/paseo.git";
    const base = { remoteUrl, worktreeRoot, mainRepoRoot: null, rootCommit: "abc123" };
    expect(deriveProjectKey({ ...base, rootPath: worktreeRoot })).toBe("root:abc123");
    expect(
      deriveProjectKey({ ...base, rootPath: path.join(worktreeRoot, "packages", "app") }),
    ).toBe("root:abc123#subdir:packages/app");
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

  test.each([
    "https://github.com/getpaseo/paseo.git",
    "ssh://git@github.com/getpaseo/paseo.git",
    "git@github.com:getpaseo/paseo.git",
  ])("normalizes common remote form %s", (remoteUrl) => {
    expect(derive(remoteUrl)).toBe("remote:github.com/getpaseo/paseo");
  });

  test("normalizes GitHub casing", () => {
    expect(derive("git@github.com:GetPaseo/Paseo.git")).toBe("remote:github.com/getpaseo/paseo");
  });

  test("preserves self-hosted paths and explicit ports", () => {
    expect(derive("https://git.example.com:8443/Team/App.git")).toBe(
      "remote:git.example.com:8443/Team/App",
    );
  });

  test("groups an SSH remote whether or not its default port is spelled out", () => {
    expect(derive("ssh://git@github.com:22/getpaseo/paseo.git")).toBe(
      derive("ssh://git@github.com/getpaseo/paseo.git"),
    );
  });

  test("keeps projects without a remote host-local", () => {
    const hostA = deriveProjectKey({
      rootPath,
      remoteUrl: null,
      worktreeRoot: null,
      mainRepoRoot: null,
      serverId: "host-a",
    });
    const hostB = deriveProjectKey({
      rootPath,
      remoteUrl: null,
      worktreeRoot: null,
      mainRepoRoot: null,
      serverId: "host-b",
    });
    expect(hostA).not.toBe(hostB);
  });

  test("uses one host-local key for two spellings of the same directory", () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "project-key-identity-"));
    const projectRoot = path.join(tempRoot, "project");
    const alternateRoot = path.join(tempRoot, "project-alias");
    const deriveLocalProject = (localRootPath: string) =>
      deriveProjectKey({
        rootPath: localRootPath,
        remoteUrl: null,
        worktreeRoot: null,
        mainRepoRoot: null,
        serverId: "host-a",
      });

    try {
      mkdirSync(projectRoot);
      symlinkSync(projectRoot, alternateRoot, process.platform === "win32" ? "junction" : "dir");
      expect(deriveLocalProject(alternateRoot)).toBe(deriveLocalProject(projectRoot));
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("keeps a repository root distinct from one of its subprojects", () => {
    const worktreeRoot = path.resolve("host-a", "repo");
    const remoteUrl = "git@github.com:getpaseo/paseo.git";

    expect(
      deriveProjectKey({ rootPath: worktreeRoot, remoteUrl, worktreeRoot, mainRepoRoot: null }),
    ).toBe("remote:github.com/getpaseo/paseo");
    expect(
      deriveProjectKey({
        rootPath: path.join(worktreeRoot, "packages", "app"),
        remoteUrl,
        worktreeRoot,
        mainRepoRoot: null,
      }),
    ).toBe("remote:github.com/getpaseo/paseo#subdir:packages/app");
  });

  test("groups the same subproject across different absolute checkout roots", () => {
    const remoteUrl = "git@github.com:getpaseo/paseo.git";
    const deriveSubproject = (worktreeRoot: string) =>
      deriveProjectKey({
        rootPath: path.join(worktreeRoot, "packages", "app"),
        remoteUrl,
        worktreeRoot,
        mainRepoRoot: null,
      });

    expect(deriveSubproject(path.resolve("host-a", "repo"))).toBe(
      deriveSubproject(path.resolve("host-b", "different", "repo")),
    );
  });
});

describe("deriveProjectGroupingDisplayName", () => {
  test("uses the owner and repository from a remote", () => {
    expect(
      deriveProjectGroupingDisplayName({
        rootPath: path.resolve("repo"),
        remoteUrl: "git@github.com:getpaseo/paseo.git",
        worktreeRoot: path.resolve("repo"),
      }),
    ).toBe("getpaseo/paseo");
  });

  test("uses the selected directory name without a remote", () => {
    expect(
      deriveProjectGroupingDisplayName({
        rootPath: path.resolve("acme", "app"),
        remoteUrl: null,
        worktreeRoot: null,
      }),
    ).toBe("app");
  });

  test("uses the selected subproject directory name instead of the repository remote", () => {
    const worktreeRoot = path.resolve("acme", "repo");

    expect(
      deriveProjectGroupingDisplayName({
        rootPath: path.join(worktreeRoot, "packages", "server"),
        remoteUrl: "git@github.com:acme/repo.git",
        worktreeRoot,
      }),
    ).toBe("server");
  });
});
