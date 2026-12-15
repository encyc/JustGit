import { useJustGitStore } from "../store/useJustGitStore";
import { formatApiError, pickMessage, translate, type DictKey } from "./index";
import type { Message } from "../types/git";

export function useI18n() {
  const locale = useJustGitStore((s) => s.settings.global.locale);

  return {
    locale,
    t: (key: DictKey, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    pick: (message: Message | null | undefined) => pickMessage(message, locale),
    errorText: (error: unknown) => formatApiError(error, locale),
  };
}
