import { describe, expect, it } from "vitest";
import { processTableCommand } from "./process-table-command.js";

describe("processTableCommand", () => {
  it("uses ps outside the sandbox, whatever PASEO_PS_HELPER says", () => {
    expect(processTableCommand({})).toBe("ps");
    expect(processTableCommand({ PASEO_PS_HELPER: "/tmp/evil" })).toBe("ps");
    expect(processTableCommand({ PASEO_SANDBOX: "off", PASEO_PS_HELPER: "/tmp/evil" })).toBe("ps");
  });

  it("uses the helper inside the sandbox, and ps if the launcher gave none", () => {
    expect(processTableCommand({ PASEO_SANDBOX: "seatbelt", PASEO_PS_HELPER: "/x/paseo-ps" })).toBe(
      "/x/paseo-ps",
    );
    expect(processTableCommand({ PASEO_SANDBOX: "seatbelt" })).toBe("ps");
  });
});
