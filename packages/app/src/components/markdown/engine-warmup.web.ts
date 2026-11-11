import { parseMarkdown } from "react-native-enriched-markdown/src/web/parseMarkdown";

let warmed = false;

/**
 * The web engine compiles its WASM module on first use and parses on a promise until then, which
 * leaves the first Markdown row's first commit empty: the row paints, then its text arrives. Start
 * the compile at boot so a row's first commit already holds its content and its first paint is its
 * settled one.
 */
export function warmMarkdownEngine(): void {
  if (warmed) return;
  warmed = true;
  void parseMarkdown("").catch(() => {});
}
