// highlight.js ships type declarations for core only; every language module is
// the same `LanguageFn` shape.
declare module "highlight.js/lib/languages/*" {
  import type { LanguageFn } from "highlight.js";
  const language: LanguageFn;
  export default language;
}
