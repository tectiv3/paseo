import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Command } from "commander";
import {
  describeSandboxStatus,
  readDaemonInstance,
  readSandboxConfig,
  sandboxConfigPath,
  SANDBOX_RESTART_HINT,
} from "@getpaseo/server/daemon-control";
import { resolvePaseoHome } from "@getpaseo/server/daemon-control";
import { withOutput, type CommandOptions } from "../../output/index.js";
import { addJsonOption } from "../../utils/command-options.js";

const TEMPLATE = {
  enabled: false,
  write: ["~/code", "~/Downloads"],
  read: ["~/.gitconfig", "~/.config/git"],
  deny: [],
  allowKeychain: true,
};

export function daemonSandboxCommand(): Command {
  const sandbox = new Command("sandbox").description(
    "Inspect and edit the macOS Seatbelt sandbox policy shared by every Paseo home",
  );
  addJsonOption(
    sandbox.command("show").description("Print the sandbox policy and what the daemon runs under"),
  ).action(withOutput(runShow));
  sandbox
    .command("edit")
    .description("Edit sandbox.json in $EDITOR; applies on the next stop and start")
    .action(withOutput(runEdit));
  return sandbox;
}

async function runShow(_options: CommandOptions, _command: Command) {
  const file = sandboxConfigPath();
  const instance = await readDaemonInstance(resolvePaseoHome(process.env));
  const status = await describeSandboxStatus(instance);
  const text = await readFile(file, "utf8").catch(() => null);
  const data = {
    file,
    exists: text !== null,
    running: status.running,
    configured: status.configured,
    ...(status.restartRequired ? { note: SANDBOX_RESTART_HINT } : {}),
    config: text === null ? null : (JSON.parse(text) as unknown),
  };
  return {
    type: "single" as const,
    data,
    schema: {
      idField: () => "sandbox",
      columns: [],
      renderHuman: () =>
        [
          `file: ${file}${text === null ? " (missing: the sandbox is off)" : ""}`,
          `running: ${status.running}`,
          `configured: ${status.configured}`,
          ...(status.restartRequired ? [`note: ${SANDBOX_RESTART_HINT}`] : []),
          ...(text === null ? [] : ["", text.trimEnd()]),
        ].join("\n"),
    },
  };
}

async function runEdit(_options: CommandOptions, _command: Command) {
  if (process.env.PASEO_SANDBOX) {
    throw {
      code: "SANDBOX_EDIT_FROM_SANDBOX",
      message:
        "sandbox.json cannot be edited from inside the sandbox. Run this from a shell outside Paseo.",
    };
  }
  const file = sandboxConfigPath();
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(TEMPLATE, null, 2)}\n`, { flag: "wx" }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
  const editor = process.env.VISUAL || process.env.EDITOR || "vi";
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(`${editor} ${JSON.stringify(file)}`, { shell: true, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (exitCode) => resolve(exitCode ?? 1));
  });
  if (code !== 0) throw { code: "EDITOR_FAILED", message: `${editor} exited with ${code}` };
  const config = await readSandboxConfig(file);
  const data = {
    file,
    enabled: config.enabled,
    note: "Run `paseo daemon stop` then `paseo daemon start` to apply.",
  };
  return {
    type: "single" as const,
    data,
    schema: {
      idField: () => "sandbox",
      columns: [],
      renderHuman: () => `Saved ${file} (enabled: ${config.enabled}). ${data.note}`,
    },
  };
}
