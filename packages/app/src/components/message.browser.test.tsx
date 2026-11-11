import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n as testI18n } from "@/i18n/i18next";
import { ToastApiProvider } from "@/contexts/toast-context";
import { UserMessage } from "./message";
import { createUserMessageExpansion } from "./user-message/expansion";
import { UserMessageExpansionContext } from "./user-message/expansion-context";

// Load translations so the trailing controls expose their real accessible names.
void testI18n;

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient;
let expansion: ReturnType<typeof createUserMessageExpansion>;
const toastApi = { show: vi.fn(), copied: vi.fn(), error: vi.fn() };

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient();
  expansion = createUserMessageExpansion();
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  container.remove();
});

function renderUserMessage(message: string) {
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ToastApiProvider api={toastApi}>
          <UserMessageExpansionContext.Provider value={expansion}>
            <UserMessage itemId="message-1" message={message} timestamp={Date.now()} />
          </UserMessageExpansionContext.Provider>
        </ToastApiProvider>
      </QueryClientProvider>,
    ),
  );
}

/** The web Markdown engine parses on a promise, so the first commit of a row can be empty. */
async function renderedBody(): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const body = container.querySelector<HTMLElement>('[data-message-text="true"]');
    if (body?.textContent) return body;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error("The user message never rendered its Markdown");
}

describe("user message body", () => {
  it("renders a typed prompt as Markdown", async () => {
    renderUserMessage(
      [
        "# heading",
        "",
        "- first",
        "- second",
        "",
        "Inline `code` and a [link](https://example.com).",
      ].join("\n"),
    );
    const body = await renderedBody();

    expect(body.querySelector("h1")?.textContent).toBe("heading");
    expect(Array.from(body.querySelectorAll("li")).map((item) => item.textContent)).toEqual([
      "first",
      "second",
    ]);
    expect(body.querySelector("p code")?.textContent).toBe("code");
    expect(body.querySelector("a")?.getAttribute("href")).toBe("https://example.com");

    // The source Markdown must not survive as literal text.
    expect(body.textContent).not.toContain("# heading");
    expect(body.textContent).not.toContain("](");
  });

  it("leaves prose that only looks like Markdown alone", async () => {
    renderUserMessage("Run 2 * 3 * 4 on snake_case_name and see C:\\temp\\x");
    const body = await renderedBody();

    expect(body.textContent).toBe("Run 2 * 3 * 4 on snake_case_name and see C:\\temp\\x");
    expect(body.querySelector("em, strong, code")).toBeNull();
  });

  it("keeps the message text marker on the node that holds the rendered text", async () => {
    renderUserMessage("**bold** root");
    const body = await renderedBody();

    expect(body.contains(body.querySelector("strong"))).toBe(true);
    expect(body.textContent).toContain("bold root");
  });
});
