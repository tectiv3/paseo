import { expect, test } from "vitest";

import {
  buildNotificationPreview,
  buildPermissionDetails,
  findLatestAssistantMessageFromTimeline,
  latestReplyFromEntries,
  stripMarkdownToText,
} from "./preview.js";

test("preview: strips Markdown, collapses whitespace, clips past 220 chars with ...", () => {
  expect(
    stripMarkdownToText("# 标题\n> 引用\n- **粗** `代码` [链接](http://x) ![图](a.png) <http://y>"),
  ).toBe("标题\n引用\n粗 代码 链接 图 http://y");
  expect(buildNotificationPreview("```ts\nconst a = 1;\n```\n\n  完成了   修改\n")).toBe(
    "const a = 1; 完成了 修改",
  );
  expect(buildNotificationPreview(null)).toBeNull();
  expect(buildNotificationPreview("  \n```\n```")).toBeNull();
  const exact = "字".repeat(220);
  expect(buildNotificationPreview(exact)).toBe(exact);
  const long = buildNotificationPreview("字".repeat(221) + "😀".repeat(5));
  expect(long).toBe("字".repeat(217) + "...");
  // Clipped by code point, so emoji are not split
  expect(buildNotificationPreview("😀".repeat(230))).toBe("😀".repeat(217) + "...");
});

test("last reply: joins the trailing assistant_message run; accepts entry.item and a bare item", () => {
  expect(
    findLatestAssistantMessageFromTimeline([
      { type: "assistant_message", text: "旧回复" },
      { type: "tool_call" },
      { type: "assistant_message", text: "新" },
      { type: "assistant_message", text: "回复" },
      { type: "reasoning", text: "想" },
    ]),
  ).toBe("新回复");
  expect(findLatestAssistantMessageFromTimeline([{ type: "user_message", text: "hi" }])).toBeNull();
  expect(
    latestReplyFromEntries([
      { item: { type: "user_message", text: "问" } },
      { item: { type: "assistant_message", text: "答**一**" } },
      { type: "assistant_message", text: "二" },
      null,
      { item: "bad" },
    ]),
  ).toBe("答**一**二");
  expect(latestReplyFromEntries([])).toBeNull();
});

test("permission details: title and description joined with - (deduplicated); otherwise name / kind, never tool input", () => {
  expect(buildPermissionDetails({ title: "运行命令", description: "npm test" })).toBe(
    "运行命令 - npm test",
  );
  expect(buildPermissionDetails({ title: "运行命令", description: " 运行命令 " })).toBe("运行命令");
  expect(buildPermissionDetails({ description: "只有描述" })).toBe("只有描述");
  expect(buildPermissionDetails({ name: " Bash ", kind: "tool" })).toBe("Bash");
  expect(buildPermissionDetails({ kind: "tool" })).toBe("tool");
  expect(buildPermissionDetails(null)).toBeNull();
});

test("preview: oversized input is clipped first, long whitespace does not stall", () => {
  const start = Date.now();
  const long = " ".repeat(200_000) + "x";
  expect(buildNotificationPreview(long)).toBeNull();
  const big = "正文".repeat(50_000);
  expect(Array.from(buildNotificationPreview(big) ?? "").length).toBe(220);
  expect(Date.now() - start).toBeLessThan(1000);
});
