// Ported from zwmmm/title-style (MIT License, © zwmmm).
import { expect, test } from "vitest";

import { buildTitlePrompt, DEFAULT_INSTRUCTIONS, extractTitle, sanitizeTitle } from "./prompt.js";

test("prompt assembly carries the instructions and the first prompt", () => {
  const prompt = buildTitlePrompt({
    instructions: "用日语生成标题",
    source: "修复登录接口超时 /api/login",
  });

  expect(prompt).toContain("用日语生成标题");
  expect(prompt).toContain("修复登录接口超时 /api/login");
  expect(prompt).toContain('只返回 JSON，格式：{"title": "…"}');
  expect(prompt).not.toContain(DEFAULT_INSTRUCTIONS);
});

test("prompt assembly falls back to the default instructions and clamps the source", () => {
  const prompt = buildTitlePrompt({ instructions: "   ", source: "x".repeat(2_000) });

  expect(prompt).toContain(DEFAULT_INSTRUCTIONS);
  expect(prompt).toContain("x".repeat(600));
  expect(prompt).not.toContain("x".repeat(601));
});

test("extractTitle reads a JSON object", () => {
  expect(extractTitle('{"title":"修复登录接口"}')).toBe("修复登录接口");
  expect(extractTitle('  {"title":"  spaced  "}  ')).toBe("spaced");
});

test("extractTitle reads a title field embedded in prose", () => {
  expect(extractTitle('Here you go: {"title": "修复登录接口"} — done.')).toBe("修复登录接口");
  expect(extractTitle('title text\n"title": "修复登录接口",\nmore')).toBe("修复登录接口");
});

test("extractTitle falls back to the first non-empty line, stripped of quotes", () => {
  expect(extractTitle("\n\n  `修复登录接口`  \nsecond line")).toBe("修复登录接口");
  expect(extractTitle('"修复登录接口"')).toBe("修复登录接口");
});

test("extractTitle returns null when there is nothing usable", () => {
  expect(extractTitle(null)).toBeNull();
  expect(extractTitle("")).toBeNull();
  expect(extractTitle("   \n\t\n")).toBeNull();
  expect(extractTitle('""')).toBeNull();
});

test("sanitizeTitle collapses whitespace and clamps to 80 characters", () => {
  expect(sanitizeTitle("修复   登录\n接口")).toBe("修复 登录 接口");
  expect(sanitizeTitle("a".repeat(200))).toHaveLength(80);
  expect(sanitizeTitle("   ")).toBeNull();
});
