import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { expectAgentIdle } from "../support/helpers/agent-stream";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

// A prompt the user typed as Markdown reads as Markdown in the bubble. The transcript keeps one
// plain prompt beside it as the control: that one must stay a bare paragraph.

const ARTIFACTS_DIR = path.resolve(__dirname, "../../../../artifacts");
// Proof screenshots for the bubble are opt-in: they are throwaway artifacts, not test output.
const CAPTURE = process.env.E2E_CAPTURE_USER_MARKDOWN === "1";

const CONTROL_PROMPT = "Plain control prompt with no Markdown and a plain-needle.";

// Every construct the bubble has to render, in one message that stays under the preview cap.
const MARKDOWN_PROMPT = [
  "## Heading with **bold-heading-needle**",
  "",
  "Paragraph with **bold-needle**, `inline-code-needle` and a [link-needle](https://example.com/docs).",
  "",
  "- bullet-one",
  "- bullet-two with `second-inline-code`",
  "",
  "```ts",
  'const fencedCodeNeedle = "fenced-code-needle";',
  "```",
].join("\n");

const TALL_MARKDOWN_PROMPT = [
  "### Tall markdown prompt",
  "",
  ...Array.from({ length: 24 }, (_, line) => `- tall item ${line + 1} with \`code ${line + 1}\``),
].join("\n");

// Wide blocks and an unbreakable token: the bubble has to clamp them, not grow past the column.
const WIDE_PROMPT = [
  `Wide prompt-needle with a long token: https://example.com/${"a".repeat(180)}`,
  "",
  "| column one | column two |",
  "| --- | --- |",
  `| ${"wide-cell ".repeat(3)} | tail-cell |`,
  "",
  "```ts",
  `const wideCodeNeedle = "${"wide-code ".repeat(8)}";`,
  "```",
].join("\n");

const CODE_BLOCK = '[data-paseo-markdown-tag="pre"]';

interface PreviewFrame {
  height: number;
  control: string | null;
}

declare global {
  interface Window {
    __userMarkdownFrames?: Record<string, PreviewFrame[]>;
  }
}

function userMessage(page: Page, needle: string): Locator {
  return page.getByTestId("user-message").filter({ hasText: needle });
}

function messageText(row: Locator): Locator {
  return row.locator('[data-message-text="true"]');
}

/** Records what each painted frame shows for every user row, keyed by the row's opening text. */
async function recordPreviewFrames(page: Page) {
  await page.addInitScript(() => {
    const frames: Record<string, PreviewFrame[]> = (window.__userMarkdownFrames = {});
    const sample = () => {
      for (const row of document.querySelectorAll('[data-testid="user-message"]')) {
        const body = row.querySelector('[data-message-text="true"]');
        const text = (body?.textContent ?? "").trim();
        if (text.length < 8) continue;
        const rect = row.getBoundingClientRect();
        if (rect.height === 0) continue;
        const control = [...row.querySelectorAll("*")].find(
          (node) => node.children.length === 0 && /^Show (more|less)$/.test(node.textContent ?? ""),
        );
        const frame = {
          height: Math.round(rect.height),
          control: control?.textContent ?? null,
        };
        const key = text.slice(0, 24);
        const seen = (frames[key] ??= []);
        if (JSON.stringify(seen.at(-1)) !== JSON.stringify(frame)) seen.push(frame);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function framesFor(page: Page, opening: string): Promise<PreviewFrame[]> {
  const frames = await page.evaluate(() => window.__userMarkdownFrames ?? {});
  const entry = Object.entries(frames).find(([key]) => key.startsWith(opening));
  return entry?.[1] ?? [];
}

async function captureViewport(
  page: Page,
  name: string,
  row: Locator,
  { expand }: { expand: boolean },
) {
  if (expand) {
    const showMore = row.getByRole("button", { name: "Show more" });
    if ((await showMore.count()) > 0) await showMore.click();
  }
  // A raw DOM scroll: Playwright's own scroll waits for a stable box, and the row keeps
  // measuring itself while the Markdown engine and the reveal settle.
  await row.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, name) });
}

/** Descendants whose content is wider than their own box, with the box each one gets. */
async function readHorizontalOverflow(body: Locator) {
  return body.evaluate((element) => {
    const entries: { clientWidth: number; scrollWidth: number }[] = [];
    for (const child of Array.from(element.querySelectorAll<HTMLElement>("*"))) {
      if (child.clientWidth === 0) continue;
      if (child.scrollWidth > child.clientWidth + 1) {
        entries.push({ clientWidth: child.clientWidth, scrollWidth: child.scrollWidth });
      }
    }
    return entries;
  });
}

async function expectNoHorizontalPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(overflow.documentWidth).toBeLessThanOrEqual(overflow.viewportWidth + 1);
}

/** The bubble's text container, compared with the row that owns the chat column width. */
async function readBubbleGeometry(row: Locator) {
  return row.evaluate((element) => {
    const body = element.querySelector('[data-message-text="true"]');
    if (!body) throw new Error("Expected a user message text container");
    const rowRect = element.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    return {
      rowLeft: rowRect.left,
      rowRight: rowRect.right,
      rowWidth: rowRect.width,
      bodyLeft: bodyRect.left,
      bodyRight: bodyRect.right,
      bodyWidth: bodyRect.width,
    };
  });
}

test.describe("user message Markdown", () => {
  test("renders a typed prompt as Markdown and leaves a plain prompt alone", async ({ page }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "user-markdown-",
      title: "User markdown",
      initialPrompt: CONTROL_PROMPT,
    });
    try {
      await agent.client.waitForFinish(agent.agentId, 30_000);
      await openAgentRoute(page, agent);
      await agent.client.sendAgentMessage(agent.agentId, MARKDOWN_PROMPT);
      await agent.client.waitForFinish(agent.agentId, 30_000);
      await expectAgentIdle(page);

      const row = userMessage(page, "bold-heading-needle");
      const body = messageText(row);

      if (CAPTURE) {
        for (const [width, height, name] of [
          [1280, 900, "user-markdown-1280.png"],
          [390, 844, "user-markdown-390.png"],
        ] as const) {
          await page.setViewportSize({ width, height });
          await expectAgentIdle(page);
          await captureViewport(page, name, row, { expand: true });
        }
        await page.setViewportSize({ width: 1280, height: 900 });
      }

      await expect(body.locator("h2")).toContainText("Heading with");
      await expect(body.locator("h2 strong")).toHaveText("bold-heading-needle");
      await expect(body.locator("p strong").first()).toHaveText("bold-needle");
      await expect(body.locator("ul li")).toHaveCount(2);
      await expect(body.locator("ul li").first()).toContainText("bullet-one");
      await expect(body.locator("p code").first()).toHaveText("inline-code-needle");
      await expect(body.locator("a[href='https://example.com/docs']")).toHaveText("link-needle");
      await expect(body.locator(CODE_BLOCK)).toContainText("fenced-code-needle");
      // The source Markdown must not reach the screen.
      await expect(body).not.toContainText("**bold-needle**");
      await expect(body).not.toContainText("```");

      const control = messageText(userMessage(page, "plain-needle"));
      await expect(control.locator("p")).toHaveText(CONTROL_PROMPT);
      await expect(control.locator("h2, ul, li, pre, a")).toHaveCount(0);

      await expectNoHorizontalPageOverflow(page);
    } finally {
      await agent.cleanup();
    }
  });

  test("clamps wide Markdown inside the bubble instead of widening the chat", async ({ page }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "user-markdown-wide-",
      title: "User markdown wide",
      initialPrompt: WIDE_PROMPT,
    });
    try {
      await agent.client.waitForFinish(agent.agentId, 30_000);
      await openAgentRoute(page, agent);
      await expectAgentIdle(page);

      const row = userMessage(page, "prompt-needle");
      const body = messageText(row);
      await expect(body.locator("table")).toHaveCount(1);
      await expect(body.locator(CODE_BLOCK)).toContainText("wideCodeNeedle");

      await expectNoHorizontalPageOverflow(page);

      const geometry = await readBubbleGeometry(row);
      expect(geometry.bodyLeft).toBeGreaterThanOrEqual(geometry.rowLeft - 1);
      expect(geometry.bodyRight).toBeLessThanOrEqual(geometry.rowRight + 1);
      expect(geometry.bodyWidth).toBeLessThanOrEqual(geometry.rowWidth);

      // Wide children stay inside the text container rather than pushing it out.
      const overflow = await readHorizontalOverflow(body);
      expect(overflow.every((entry) => entry.clientWidth <= geometry.bodyWidth + 1)).toBe(true);

      if (CAPTURE) await captureViewport(page, "user-markdown-wide.png", row, { expand: true });
    } finally {
      await agent.cleanup();
    }
  });

  test("a Markdown prompt taller than the preview keeps Show more and expands", async ({
    page,
  }) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "user-markdown-tall-",
      title: "User markdown tall",
      initialPrompt: TALL_MARKDOWN_PROMPT,
    });
    try {
      await agent.client.waitForFinish(agent.agentId, 30_000);
      await recordPreviewFrames(page);
      await openAgentRoute(page, agent);
      await expectAgentIdle(page);

      const row = userMessage(page, "tall item 1 ");
      const showMore = row.getByRole("button", { name: "Show more" });
      await expect(showMore).toBeVisible();
      const cap = await messageText(row).evaluate((element) => {
        let preview: Element | null = element;
        while (preview && getComputedStyle(preview).maxHeight === "none") {
          preview = preview.parentElement;
        }
        return preview ? preview.getBoundingClientRect().height : null;
      });
      expect(cap).toBeLessThanOrEqual(241);
      const collapsedRow = await row.boundingBox();
      expect(collapsedRow!.height).toBeGreaterThan(cap!);

      // The first Markdown row of a page load waits for the engine's WASM module. Measure both
      // that row and one rendered after it, so the cost of a cold engine is a fact, not a guess.
      await page.waitForTimeout(500);
      const coldFrames = await framesFor(page, "Tall markdown");
      expect(coldFrames.length).toBeGreaterThan(0);
      expect(coldFrames.some((frame) => frame.control === "Show more")).toBe(true);

      await agent.client.sendAgentMessage(
        agent.agentId,
        TALL_MARKDOWN_PROMPT.replaceAll("Tall markdown prompt", "Warm markdown prompt").replaceAll(
          "tall item",
          "warm item",
        ),
      );
      await agent.client.waitForFinish(agent.agentId, 30_000);
      await expectAgentIdle(page);
      const warmRow = userMessage(page, "warm item 1 ");
      await expect(warmRow.getByRole("button", { name: "Show more" })).toBeVisible();
      await page.waitForTimeout(500);
      const warmFrames = await framesFor(page, "Warm markdown");
      expect(warmFrames.length).toBeGreaterThan(0);
      expect(warmFrames[0]?.control).toBe("Show more");
      console.log(
        `cold frames: ${JSON.stringify(coldFrames.slice(0, 4))}\nwarm frames: ${JSON.stringify(warmFrames.slice(0, 4))}`,
      );

      if (CAPTURE) await captureViewport(page, "user-markdown-clamped.png", row, { expand: false });

      await showMore.click();
      await expect(row.getByRole("button", { name: "Show less" })).toBeVisible();
      const expandedRow = await row.boundingBox();
      expect(expandedRow!.height).toBeGreaterThan(collapsedRow!.height);
      await expect(messageText(row).locator("li").last()).toBeAttached();
    } finally {
      await agent.cleanup();
    }
  });
});
