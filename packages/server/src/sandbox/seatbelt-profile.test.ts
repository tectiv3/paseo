import { describe, expect, it } from "vitest";
import { SandboxConfigSchema, sandboxConfigHash, SandboxConfigError } from "./sandbox-config.js";
import {
  assertConfigPlacement,
  buildSeatbeltProfile,
  quoteSeatbeltString,
  type SandboxFilesystem,
  type SeatbeltProfileInput,
} from "./seatbelt-profile.js";

const HOME = "/Users/test";

function fakeFs(
  options: { files?: string[]; links?: Record<string, string> } = {},
): SandboxFilesystem {
  const files = new Set(options.files ?? []);
  const links = options.links ?? {};
  return {
    resolve: async (path) => {
      for (const [from, to] of Object.entries(links)) {
        if (path === from || path.startsWith(`${from}/`)) return to + path.slice(from.length);
      }
      return path;
    },
    kind: async (path) => (files.has(path) ? "file" : "dir"),
    symlinks: async () => [],
  };
}

function input(overrides: Partial<SeatbeltProfileInput> = {}): SeatbeltProfileInput {
  return {
    config: SandboxConfigSchema.parse({ enabled: true, write: ["~/code"], read: ["~/.zshrc"] }),
    home: HOME,
    paseoHome: `${HOME}/.paseo`,
    configFile: `${HOME}/.config/paseo/sandbox.json`,
    providers: [],
    providerBinaries: [],
    fs: fakeFs({ files: [`${HOME}/.zshrc`] }),
    ...overrides,
  };
}

async function build(overrides: Partial<SeatbeltProfileInput> = {}) {
  return buildSeatbeltProfile(input(overrides));
}

describe("buildSeatbeltProfile", () => {
  it("orders the rules so deny entries come last and the home read deny precedes its re-allows", async () => {
    const { profile } = await build({
      config: SandboxConfigSchema.parse({
        enabled: true,
        write: ["~/code"],
        deny: ["~/code/secrets"],
      }),
    });
    const lines = profile.trim().split("\n");
    expect(lines.slice(0, 3)).toEqual(["(version 1)", "(allow default)", "(deny file-write*)"]);
    expect(lines[3]).toBe(`(deny file-read* (subpath "${HOME}"))`);
    expect(lines.at(-1)).toBe(`(deny file-read* file-write* (subpath "${HOME}/code/secrets"))`);
    const denyIndex = lines.findIndex((line) => line.startsWith("(deny file-read* (subpath"));
    const writeAllow = lines.findIndex((line) => line.includes(`${HOME}/code"`));
    expect(writeAllow).toBeGreaterThan(denyIndex);
  });

  it("uses literal for files and subpath for directories", async () => {
    const { profile } = await build();
    expect(profile).toContain(`(allow file-read* (literal "${HOME}/.zshrc"))`);
    expect(profile).toContain(`(allow file-read* file-write* (subpath "${HOME}/code"))`);
  });

  it("resolves symlinks, including for paths that do not exist yet", async () => {
    const { profile } = await build({
      fs: fakeFs({ links: { [`${HOME}/code`]: "/Volumes/work/code" } }),
    });
    expect(profile).toContain(`(subpath "/Volumes/work/code")`);
    expect(profile).not.toContain(`(subpath "${HOME}/code")`);
  });

  it("lists $HOME and the ancestors of allowed paths", async () => {
    const { profile } = await build({
      config: SandboxConfigSchema.parse({ enabled: true, write: ["~/a/b/c"] }),
    });
    for (const dir of [
      HOME,
      `${HOME}/a`,
      `${HOME}/a/b`,
      `${HOME}/.config`,
      `${HOME}/.config/paseo`,
    ]) {
      expect(profile).toContain(`(allow file-read-data (literal "${dir}"))`);
    }
  });

  it("quotes backslashes and quotes", () => {
    expect(quoteSeatbeltString('/a"b\\c')).toBe('"/a\\"b\\\\c"');
  });

  it("grants the keychain only when allowed", async () => {
    const on = await build();
    const off = await build({
      config: SandboxConfigSchema.parse({ enabled: true, allowKeychain: false }),
    });
    expect(on.profile).toContain(`${HOME}/Library/Keychains`);
    expect(off.profile).not.toContain("Keychains");
  });

  it("ignores a provider binary that sits in a writable directory", async () => {
    const { profile, warnings } = await build({
      providerBinaries: [
        { command: "claude", realPath: `${HOME}/code/bin/claude`, installDirs: [] },
        {
          command: "pi",
          realPath: `${HOME}/Library/pnpm/pi`,
          installDirs: [`${HOME}/Library/pnpm`],
        },
      ],
    });
    expect(profile).not.toContain(`${HOME}/code/bin/claude`);
    expect(warnings).toHaveLength(1);
    expect(profile).toContain(`(allow file-read* (literal "${HOME}/Library/pnpm/pi"))`);
    expect(profile).toContain(`(allow file-read* (subpath "${HOME}/Library/pnpm"))`);
  });

  it("grants provider state dirs and file families", async () => {
    const { profile } = await build({
      providers: [
        {
          providerId: "claude",
          stateDirs: [`${HOME}/.claude`],
          stateFileFamilies: [`${HOME}/.claude.json`],
          command: "claude",
          binaryInstallDirs: [],
        },
      ],
    });
    expect(profile).toContain(`(allow file-read* file-write* (subpath "${HOME}/.claude"))`);
    expect(profile).toContain(`(literal "${HOME}/.claude.json")`);
    expect(profile).toContain(
      `(regex #"^${HOME.replaceAll(".", "\\.")}/\\.claude\\.json(\\.[^/]*)?(/.*)?$")`,
    );
  });

  it("hashes the normalized config, not the generated text", async () => {
    const a = await build();
    const b = await build({
      providerBinaries: [{ command: "x", realPath: "/opt/x", installDirs: [] }],
    });
    expect(a.hash).toBe(b.hash);
    const reordered = SandboxConfigSchema.parse({
      enabled: true,
      write: ["~/code"],
      read: ["~/.zshrc"],
    });
    expect(sandboxConfigHash(reordered, HOME)).toBe(a.hash);
    expect(sandboxConfigHash({ ...reordered, write: ["~/other"] }, HOME)).not.toBe(a.hash);
  });
});

describe("SandboxConfigSchema", () => {
  it("rejects relative paths, control characters and unknown keys", () => {
    expect(SandboxConfigSchema.safeParse({ write: ["code"] }).success).toBe(false);
    expect(SandboxConfigSchema.safeParse({ write: ["/a\n(allow default)"] }).success).toBe(false);
    expect(SandboxConfigSchema.safeParse({ writes: [] }).success).toBe(false);
  });
});

describe("assertConfigPlacement", () => {
  const base = {
    configFile: `${HOME}/.config/paseo/sandbox.json`,
    paseoHome: `${HOME}/.paseo`,
    providers: [],
    home: HOME,
    fs: fakeFs(),
  };

  it("accepts the default location", async () => {
    await expect(
      assertConfigPlacement({ ...base, config: SandboxConfigSchema.parse({ write: ["~/code"] }) }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["a write root that contains it", { write: ["~/.config"] }],
    ["a write root that is its parent", { write: ["~/.config/paseo"] }],
  ])("rejects %s", async (_name, config) => {
    await expect(
      assertConfigPlacement({ ...base, config: SandboxConfigSchema.parse(config) }),
    ).rejects.toMatchObject({ code: "SANDBOX_CONFIG_UNSAFE" });
  });

  it("rejects a config inside PASEO_HOME and inside a built-in writable dir", async () => {
    const config = SandboxConfigSchema.parse({});
    await expect(
      assertConfigPlacement({ ...base, config, configFile: `${HOME}/.paseo/sandbox.json` }),
    ).rejects.toBeInstanceOf(SandboxConfigError);
    await expect(
      assertConfigPlacement({ ...base, config, configFile: `${HOME}/.cache/paseo/sandbox.json` }),
    ).rejects.toBeInstanceOf(SandboxConfigError);
  });
});
