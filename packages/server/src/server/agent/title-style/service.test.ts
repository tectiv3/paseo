// Ported from zwmmm/title-style (MIT License, © zwmmm).
import pino from "pino";
import { afterEach, expect, test, vi } from "vitest";

import type { AgentManager } from "../agent-manager.js";
import type { ProviderSnapshotManager } from "../provider-snapshot-manager.js";
import { WorkspaceAutoName } from "../../workspace-auto-name.js";
import {
  createPersistedWorkspaceRecord,
  type PersistedWorkspaceRecord,
  type WorkspaceRegistry,
} from "../../workspace-registry.js";
import type { WorkspaceGitService } from "../../workspace-git-service.js";
import { TitleStyleService } from "./service.js";

const logger = pino({ level: "silent" });
const ENGLISH_TITLE = "fix-login-timeout-endpoint";
const CHINESE_TITLE = "修复登录接口超时";

function workspaceRecord(): PersistedWorkspaceRecord {
  return createPersistedWorkspaceRecord({
    workspaceId: "workspace-title-style",
    projectId: "project-title-style",
    cwd: "/workspace",
    kind: "directory",
    displayName: "workspace",
    createdAt: "2026-08-08T00:00:00.000Z",
    updatedAt: "2026-08-08T00:00:00.000Z",
  });
}

function fakeWorkspaceRegistry(initial: PersistedWorkspaceRecord) {
  let workspace = initial;
  const updates: PersistedWorkspaceRecord[] = [];
  const registry = {
    get: async (_workspaceId: string) => workspace,
    update: async (
      _workspaceId: string,
      updater: (record: PersistedWorkspaceRecord) => PersistedWorkspaceRecord,
    ) => {
      workspace = updater(workspace);
      updates.push(workspace);
      return workspace;
    },
  } satisfies Pick<WorkspaceRegistry, "get" | "update">;
  return {
    registry,
    updates,
    current: () => workspace,
    setTitle: (title: string | null) => {
      workspace = { ...workspace, title };
    },
  };
}

function fakeAgentManager(firstPrompt: string | null) {
  return {
    getTimeline: () => (firstPrompt ? [{ type: "user_message", text: firstPrompt }] : []),
  } as unknown as AgentManager;
}

const providerSnapshotManager = {
  listProviders: async () => [
    {
      provider: "claude",
      enabled: true,
      models: [{ id: "claude-haiku-4-5", label: "Claude Haiku 4.5", isDefault: true }],
    },
  ],
} as unknown as ProviderSnapshotManager;

function createTitleStyle(options: {
  workspaceRegistry: Pick<WorkspaceRegistry, "get" | "update">;
  enabled: boolean;
  firstPrompt?: string | null;
  generateTitle: () => Promise<string | null>;
}) {
  const generate = vi.fn(options.generateTitle);
  const service = new TitleStyleService({
    agentManager: fakeAgentManager(options.firstPrompt ?? "fix the login timeout"),
    workspaceRegistry: options.workspaceRegistry,
    providerSnapshotManager,
    readDaemonConfig: () => ({ titleStyle: { enabled: options.enabled } }),
    logger,
    generateTitle: generate,
    promptPoll: { attempts: 1, intervalMs: 0 },
  });
  return { service, generate };
}

function createdAgent(workspaceId = "workspace-title-style") {
  return {
    id: "agent-title-style",
    workspaceId,
    parentAgentId: null,
    provider: "claude",
    cwd: "/workspace",
    title: "fix the login timeout",
    background: false,
    metadata: {},
  };
}

function createEnglishAutoName(options: {
  workspaceRegistry: Pick<WorkspaceRegistry, "get" | "update">;
  isTitleStyleEnabled: boolean;
}) {
  const generateWorkspaceName = vi.fn(async () => ({ title: ENGLISH_TITLE, branch: null }));
  const autoName = new WorkspaceAutoName({
    agentManager: {} as AgentManager,
    workspaceRegistry: options.workspaceRegistry,
    workspaceGitService: {} as WorkspaceGitService,
    providerSnapshotManager: {} as ProviderSnapshotManager,
    readDaemonConfig: () => ({}),
    gitMutation: { notifyGitMutation: async () => {} },
    emitWorkspaceUpdateForCwd: async () => {},
    emitWorkspaceUpdateForWorkspaceId: async () => {},
    logger,
    generateWorkspaceName,
    isTitleStyleEnabled: () => options.isTitleStyleEnabled,
  });
  return { autoName, generateWorkspaceName };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

afterEach(() => {
  vi.useRealTimers();
});

test("an enabled title style is the only namer and renames the workspace once", async () => {
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  const { autoName, generateWorkspaceName } = createEnglishAutoName({
    workspaceRegistry: workspace.registry,
    isTitleStyleEnabled: true,
  });
  const { service, generate } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => CHINESE_TITLE,
  });

  autoName.scheduleForDirectory({
    workspaceId: "workspace-title-style",
    cwd: "/workspace",
    firstAgentContext: { prompt: "fix the login timeout" },
  });
  service.handleAgentCreated(createdAgent());
  await service.flush();
  await settle();

  expect(workspace.updates).toHaveLength(1);
  expect(workspace.current().title).toBe(CHINESE_TITLE);
  expect(generateWorkspaceName).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(1);
  const input = generate.mock.calls[0][0];
  expect(input.prompt).toContain("fix the login timeout");
  expect(input.cwd).toBe("/workspace");
  expect(input.providers).toEqual([{ provider: "claude", model: "claude-haiku-4-5" }]);
});

test("the English auto-name keeps the title when title style is off", async () => {
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  const { autoName, generateWorkspaceName } = createEnglishAutoName({
    workspaceRegistry: workspace.registry,
    isTitleStyleEnabled: false,
  });
  const { service, generate } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: false,
    generateTitle: async () => CHINESE_TITLE,
  });

  autoName.scheduleForDirectory({
    workspaceId: "workspace-title-style",
    cwd: "/workspace",
    firstAgentContext: { prompt: "fix the login timeout" },
  });
  service.handleAgentCreated(createdAgent());
  await service.flush();
  await settle();

  expect(workspace.updates).toHaveLength(1);
  expect(workspace.current().title).toBe(ENGLISH_TITLE);
  expect(generateWorkspaceName).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
});

test("a second agent in the same workspace does not trigger a second rename", async () => {
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  const { service, generate } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => CHINESE_TITLE,
  });

  service.handleAgentCreated(createdAgent());
  await service.flush();
  service.handleAgentCreated(createdAgent());
  await service.flush();

  expect(workspace.updates).toHaveLength(1);
  expect(generate).toHaveBeenCalledTimes(1);
});

test("a user rename during generation is respected once the built-in window has passed", async () => {
  vi.useFakeTimers();
  const startedAt = new Date("2026-08-08T00:00:00.000Z");
  vi.setSystemTime(startedAt);
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  const { service } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => {
      vi.setSystemTime(new Date(startedAt.getTime() + 61_000));
      workspace.setTitle("my own title");
      return CHINESE_TITLE;
    },
  });

  service.handleAgentCreated(createdAgent());
  await service.flush();

  expect(workspace.updates).toHaveLength(0);
  expect(workspace.current().title).toBe("my own title");
});

test("a title that changed inside the built-in window is treated as the generator landing", async () => {
  vi.useFakeTimers();
  const startedAt = new Date("2026-08-08T00:00:00.000Z");
  vi.setSystemTime(startedAt);
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  const { service } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => {
      workspace.setTitle("Provisional workspace title");
      return CHINESE_TITLE;
    },
  });

  service.handleAgentCreated(createdAgent());
  await service.flush();

  expect(workspace.updates).toHaveLength(1);
  expect(workspace.current().title).toBe(CHINESE_TITLE);
});

test("an unchanged title is not rewritten", async () => {
  const workspace = fakeWorkspaceRegistry(workspaceRecord());
  workspace.setTitle(CHINESE_TITLE);
  const { service } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => CHINESE_TITLE,
  });

  service.handleAgentCreated(createdAgent());
  await service.flush();

  expect(workspace.updates).toHaveLength(0);
});

test("an archived workspace is left alone", async () => {
  const workspace = fakeWorkspaceRegistry({
    ...workspaceRecord(),
    archivedAt: "2026-08-08T00:00:30.000Z",
  });
  const { service, generate } = createTitleStyle({
    workspaceRegistry: workspace.registry,
    enabled: true,
    generateTitle: async () => CHINESE_TITLE,
  });

  service.handleAgentCreated(createdAgent());
  await service.flush();

  expect(generate).not.toHaveBeenCalled();
  expect(workspace.updates).toHaveLength(0);
});
