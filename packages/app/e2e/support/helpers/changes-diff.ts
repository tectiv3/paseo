import { expect, type Locator, type Page } from "@playwright/test";

type DiffScope = Page | Locator;

/**
 * Every diff file starts collapsed, so anything that reads or clicks inside a body has to open it
 * first. The header toggle is the only expansion path, and clicking it on an open body would close
 * it, so the rendered `aria-expanded` decides.
 */
export async function expandDiffFile(scope: DiffScope, fileIndex = 0): Promise<void> {
  const toggle = scope.getByTestId(`diff-file-${fileIndex}-toggle`);
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(scope.getByTestId(`diff-file-${fileIndex}-body`)).toBeVisible({ timeout: 30_000 });
}

/** Collapses an open body, for tests that need a known-closed file before acting on another. */
export async function collapseDiffFile(scope: DiffScope, fileIndex = 0): Promise<void> {
  const toggle = scope.getByTestId(`diff-file-${fileIndex}-toggle`);
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  if ((await toggle.getAttribute("aria-expanded")) === "true") {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
}
