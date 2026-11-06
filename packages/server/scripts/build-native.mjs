// Builds the macOS process-table helper the sandboxed daemon uses in place of the setuid
// /bin/ps (see native/macos-ps.c). Other platforms have nothing to build.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "darwin") {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const source = join(root, "native/macos-ps.c");
  const output = join(root, "native/paseo-ps");
  const upToDate = existsSync(output) && statSync(output).mtimeMs >= statSync(source).mtimeMs;
  if (!upToDate) {
    execFileSync("/usr/bin/clang", ["-O2", "-Wall", "-Wextra", "-o", output, source], {
      stdio: "inherit",
    });
  }
}
