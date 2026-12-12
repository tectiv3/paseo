import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Load package-local .env.test first for integration/E2E credentials, then repo-root .env fallback.
const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: path.resolve(serverRoot, ".env.test"), override: true });
dotenv.config({ path: path.resolve(serverRoot, "../.env") });

process.env.PASEO_SUPERVISED = "0";
process.env.GIT_TERMINAL_PROMPT = "0";
// A developer config with tag.gpgsign or commit.gpgsign turns every `git tag` / `git commit` into one that opens
// core.editor and waits on it, hanging the suite.
process.env.GIT_CONFIG_GLOBAL = path.resolve(serverRoot, "src/test-utils/gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_EDITOR = "true";
process.env.GIT_SSH_COMMAND = "ssh -oBatchMode=yes";
process.env.SSH_ASKPASS = "/usr/bin/false";
process.env.SSH_ASKPASS_REQUIRE = "force";
process.env.DISPLAY = process.env.DISPLAY ?? "1";
