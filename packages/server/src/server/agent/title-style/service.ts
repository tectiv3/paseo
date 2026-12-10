// Ported from zwmmm/title-style (MIT License, © zwmmm).
// Upstream: https://github.com/zwmmm/title-style — server/namer.ts.
import type { PluginHookAgent } from "@getpaseo/plugin/server";
import type pino from "pino";
import { z } from "zod";

import type { AgentManager } from "../agent-manager.js";
import {
  generateStructuredAgentResponseWithFallback,
  StructuredAgentResponseError,
  type StructuredGenerationProvider,
} from "../agent-response-loop.js";
import type { ProviderSnapshotManager } from "../provider-snapshot-manager.js";
import {
  resolveStructuredGenerationProviders,
  type StructuredGenerationDaemonConfig,
} from "../structured-generation-providers.js";
import type { WorkspaceRegistry } from "../../workspace-registry.js";
import { buildTitlePrompt, extractTitle, sanitizeTitle } from "./prompt.js";
import { resolveTitleStyleSettings, type TitleStyleConfig } from "./settings.js";

const GENERATOR_AGENT_TITLE = "Workspace title generator";
const GENERATE_TIMEOUT_MS = 30_000;
// A title that changed during generation within this window came from the daemon's own
// generators landing, not from a user rename.
const BUILTIN_WINDOW_MS = 60_000;
// The first prompt is delivered right after `agent.create.after`; wait for it to reach the
// in-daemon timeline instead of round-tripping the client's timeline RPC.
const DEFAULT_PROMPT_POLL = { attempts: 40, intervalMs: 250 } as const;

const TitleResponseSchema = z.object({ title: z.string() });

/** The slice of daemon config the namer reads. */
export interface TitleStyleDaemonConfig extends StructuredGenerationDaemonConfig {
  titleStyle?: TitleStyleConfig;
}

export interface GenerateTitleInput {
  providers: readonly StructuredGenerationProvider[];
  cwd: string;
  prompt: string;
}

export type GenerateTitle = (input: GenerateTitleInput) => Promise<string | null>;

export interface TitleStyleServiceOptions {
  agentManager: AgentManager;
  workspaceRegistry: Pick<WorkspaceRegistry, "get" | "update">;
  providerSnapshotManager: Pick<ProviderSnapshotManager, "listProviders">;
  readDaemonConfig: () => TitleStyleDaemonConfig | null | undefined;
  logger: pino.Logger;
  /** Test seams: the model call and the wait for the first prompt. */
  generateTitle?: GenerateTitle;
  promptPoll?: { attempts: number; intervalMs: number };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

/**
 * `agents.titleStyle.model` wins by feeding the same manual provider list the metadata generators
 * use, so an override and the default share one resolution path.
 */
function withModelOverride(
  config: TitleStyleDaemonConfig | null | undefined,
  model: string,
): StructuredGenerationDaemonConfig {
  if (!model) return config ?? {};
  const [provider, ...rest] = model.split("/");
  if (!provider) return config ?? {};
  const modelId = rest.join("/");
  return {
    metadataGeneration: {
      providers: [{ provider, ...(modelId ? { model: modelId } : {}) }],
    },
  };
}

/**
 * Renames a new workspace with a title generated from its first prompt. It is the only workspace
 * title namer when `agents.titleStyle.enabled` is set: the English auto-namer reads the same flag
 * and stays off the title, so a workspace observes exactly one rename.
 */
export class TitleStyleService {
  private readonly agentManager: AgentManager;
  private readonly workspaceRegistry: Pick<WorkspaceRegistry, "get" | "update">;
  private readonly providerSnapshotManager: Pick<ProviderSnapshotManager, "listProviders">;
  private readonly readDaemonConfig: () => TitleStyleDaemonConfig | null | undefined;
  private readonly logger: pino.Logger;
  private readonly generateTitle: GenerateTitle;
  private readonly promptPoll: { attempts: number; intervalMs: number };
  private readonly inFlight = new Set<string>();
  private readonly named = new Set<string>();
  /** The title this service last wrote, so its own write is not mistaken for a user rename. */
  private readonly written = new Map<string, string>();
  private readonly pending = new Set<Promise<void>>();
  private readonly abort = new AbortController();

  constructor(options: TitleStyleServiceOptions) {
    this.agentManager = options.agentManager;
    this.workspaceRegistry = options.workspaceRegistry;
    this.providerSnapshotManager = options.providerSnapshotManager;
    this.readDaemonConfig = options.readDaemonConfig;
    this.generateTitle = options.generateTitle ?? ((input) => this.generate(input));
    this.promptPoll = options.promptPoll ?? DEFAULT_PROMPT_POLL;
    this.logger = options.logger.child({ module: "agent", component: "title-style" });
  }

  /** Called for every non-internal agent creation; only the first agent of a workspace names it. */
  handleAgentCreated(agent: PluginHookAgent): void {
    const workspaceId = agent.workspaceId;
    if (!workspaceId) return;
    if (this.abort.signal.aborted) return;
    if (this.inFlight.has(workspaceId) || this.named.has(workspaceId)) return;
    this.inFlight.add(workspaceId);
    const task = this.nameWorkspace(agent, workspaceId, Date.now())
      .catch((error: unknown) => {
        if (this.abort.signal.aborted) return;
        this.logger.debug(
          { err: error instanceof Error ? error : new Error(String(error)), workspaceId },
          "title-style failed",
        );
      })
      .finally(() => this.inFlight.delete(workspaceId));
    this.pending.add(task);
    void task.then(() => this.pending.delete(task));
  }

  /** Waits for in-flight namings; for tests and orderly shutdown. */
  async flush(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled(this.pending);
    }
  }

  dispose(): void {
    this.abort.abort();
    this.inFlight.clear();
    this.pending.clear();
  }

  private async nameWorkspace(
    agent: PluginHookAgent,
    workspaceId: string,
    createdAt: number,
  ): Promise<void> {
    const config = this.readDaemonConfig();
    const settings = resolveTitleStyleSettings(config);
    if (!settings.enabled) return;

    const workspace = await this.workspaceRegistry.get(workspaceId);
    if (!workspace || workspace.archivedAt) return;
    const titleAtStart = workspace.title;

    const providers = await resolveStructuredGenerationProviders({
      cwd: workspace.cwd,
      providerSnapshotManager: this.providerSnapshotManager,
      daemonConfig: withModelOverride(config, settings.model),
    });
    if (providers.length === 0) {
      this.logger.debug(
        { workspaceId },
        "title-style has no model: agents.titleStyle.model is empty and no structured generation provider is available",
      );
      return;
    }

    const source = await this.readFirstPrompt(agent, titleAtStart ?? "");
    if (!source) {
      this.logger.debug({ workspaceId }, "title-style found no prompt to name the workspace");
      return;
    }

    const prompt = buildTitlePrompt({ instructions: settings.instructions, source });
    const generated = await this.generateTitle({ providers, cwd: workspace.cwd, prompt });
    const title = sanitizeTitle(generated ?? "");
    if (!title) {
      this.logger.debug({ workspaceId }, "title-style model returned no usable title");
      return;
    }

    const current = (await this.workspaceRegistry.get(workspaceId))?.title ?? null;
    if (current === title) {
      this.named.add(workspaceId);
      return;
    }
    const untouched =
      current === titleAtStart ||
      current === agent.title ||
      current === this.written.get(workspaceId);
    const builtInLanded = Date.now() - createdAt < BUILTIN_WINDOW_MS;
    if (!untouched && !builtInLanded) {
      this.logger.debug(
        { workspaceId, current },
        "title-style skipped: the workspace was renamed while the title was generated",
      );
      return;
    }

    await this.workspaceRegistry.update(workspaceId, (record) => ({
      ...record,
      title,
      updatedAt: new Date().toISOString(),
    }));
    this.written.set(workspaceId, title);
    this.named.add(workspaceId);
  }

  private async readFirstPrompt(agent: PluginHookAgent, fallback: string): Promise<string> {
    for (let attempt = 0; attempt < this.promptPoll.attempts; attempt += 1) {
      const text = await this.firstTimelinePrompt(agent.id);
      if (text) return text;
      if (attempt === this.promptPoll.attempts - 1) break;
      await sleep(this.promptPoll.intervalMs, this.abort.signal);
    }
    return agent.title?.trim() || fallback.trim();
  }

  private async firstTimelinePrompt(agentId: string): Promise<string | null> {
    try {
      for (const item of await this.agentManager.getTimeline(agentId)) {
        if (item.type !== "user_message") continue;
        const text = item.text.trim();
        if (text) return text;
      }
    } catch {
      // The agent may already be gone; the provisional title is the seed then.
    }
    return null;
  }

  private async generate(input: GenerateTitleInput): Promise<string | null> {
    try {
      // A single request, like the plugin's: a malformed answer is recovered from the raw text
      // rather than paid for again.
      const result = await generateStructuredAgentResponseWithFallback({
        manager: this.agentManager,
        cwd: input.cwd,
        prompt: input.prompt,
        schema: TitleResponseSchema,
        schemaName: "WorkspaceTitle",
        maxRetries: 0,
        providers: input.providers,
        persistSession: false,
        timeoutMs: GENERATE_TIMEOUT_MS,
        logger: this.logger,
        // Internal and unpersisted: no workspace, no sidebar entry, nothing to archive.
        agentConfigOverrides: { title: GENERATOR_AGENT_TITLE, internal: true },
      });
      return result.title;
    } catch (error) {
      if (error instanceof StructuredAgentResponseError) {
        return extractTitle(error.lastResponse);
      }
      throw error;
    }
  }
}
