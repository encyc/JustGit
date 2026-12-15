export function copyText(text: string): void {
  try {
    const result = globalThis.navigator?.clipboard?.writeText(text);
    if (result && typeof result.catch === "function") {
      void result.catch(() => {});
    }
  } catch {
    // Clipboard API may be unavailable in tests or non-secure contexts.
  }
}
