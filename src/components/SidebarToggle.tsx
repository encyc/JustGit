import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

/** Collapses the source control sidebar to hand its width to the workspace. */
export function SidebarToggle() {
  const { sidebarOpen, setSidebarOpen } = useJustGitStore();
  const { t } = useI18n();
  const label = sidebarOpen ? t("sidebar.collapse") : t("sidebar.expand");
  return (
    <button
      type="button"
      onClick={() => setSidebarOpen(!sidebarOpen)}
      aria-pressed={sidebarOpen}
      title={label}
      aria-label={label}
      className="h-[30px] w-[30px] rounded-[7px] bg-elevated/60 border border-subtle flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated hover:border-strong transition cursor-pointer"
    >
      {sidebarOpen ? (
        <PanelLeftClose className="w-3.5 h-3.5" />
      ) : (
        <PanelLeftOpen className="w-3.5 h-3.5" />
      )}
    </button>
  );
}
