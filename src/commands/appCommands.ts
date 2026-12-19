import { type DictKey, translate } from "../i18n";
import type { Locale, RepoSnapshot } from "../types/git";
import type { CommandEntry } from "./model";

export interface AppCommandContext {
  locale: Locale;
  activeView: "projects" | "workspace";
  snapshot: RepoSnapshot | null;
  conflictPaused: boolean;
}

export interface AppCommandActions {
  openPalette: () => void;
  openContextHelp: () => void;
  openAllHelp: () => void;
  focusCommitMessage: () => void;
  refreshRepo: () => void;
  openNewBranch: () => void;
  openMerge: () => void;
  openCherryPick: () => void;
  openInteractiveRebase: () => void;
  openSettings: () => void;
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  goHome: () => void;
  pull: () => void;
  push: () => void;
}

/**
 * The single action catalog behind the command palette, shortcut help and
 * global keyboard dispatcher. Entries only call existing App/store actions.
 */
export function buildAppCommands(
  context: AppCommandContext,
  actions: AppCommandActions,
): CommandEntry[] {
  const tr = (key: DictKey, params?: Record<string, string | number>) =>
    translate(context.locale, key, params);
  const navigation = tr("palette.group.navigation");
  const git = tr("palette.group.git");
  const ui = tr("palette.group.interface");
  const conflictReason = tr("palette.unavailable.conflict");
  const hasRemote = (context.snapshot?.remotes?.length ?? 0) > 0;
  const onBranch = !!context.snapshot?.activeStatus.branch;

  const commands: CommandEntry[] = [
    {
      id: "command.openPalette",
      label: tr("palette.title"),
      group: navigation,
      scope: "global",
      binding: { key: "p", primary: true, shift: true },
      run: actions.openPalette,
    },
    {
      id: "help.context",
      label: tr("help.title"),
      detail: tr("palette.action.helpDetail"),
      group: navigation,
      scope: "global",
      binding: { key: "?", shift: true },
      shortcut: "?",
      run: actions.openContextHelp,
    },
    {
      id: "help.all",
      label: tr("help.titleAll"),
      detail: tr("palette.action.helpDetail"),
      group: navigation,
      scope: "global",
      binding: { key: "F1" },
      run: actions.openAllHelp,
    },
    {
      id: "workspace.settings",
      label: tr("top.settings"),
      group: ui,
      scope: "global",
      binding: { key: ",", primary: true },
      run: actions.openSettings,
    },
  ];

  if (context.activeView !== "workspace") return commands;

  const conflictBlock = context.conflictPaused ? conflictReason : undefined;
  commands.push(
    {
      id: "workspace.focusCommit",
      label: tr("palette.action.focusCommit"),
      detail: tr("palette.action.focusCommitDetail"),
      group: git,
      scope: "workspace",
      binding: { key: "c" },
      disabledReason:
        conflictBlock ??
        (!context.snapshot?.activeStatus.files.length ? tr("changes.clean") : undefined),
      run: actions.focusCommitMessage,
    },
    {
      id: "workspace.pull",
      label: tr("sidebar.pull"),
      detail: tr("sidebar.pullTitle"),
      group: git,
      scope: "workspace",
      disabledReason: conflictBlock ?? (hasRemote ? undefined : tr("sidebar.noRemote")),
      run: actions.pull,
    },
    {
      id: "workspace.push",
      label: tr("sidebar.push"),
      detail: tr("sidebar.pushTitle"),
      group: git,
      scope: "workspace",
      disabledReason:
        conflictBlock ??
        (!hasRemote
          ? tr("sidebar.noRemote")
          : onBranch
            ? undefined
            : tr("palette.unavailable.noBranch")),
      run: actions.push,
    },
    {
      id: "git.newBranch",
      label: tr("top.newBranch"),
      group: git,
      scope: "workspace",
      disabledReason: conflictBlock,
      run: actions.openNewBranch,
    },
    {
      id: "git.merge",
      label: tr("top.mergeBranch"),
      group: git,
      scope: "workspace",
      disabledReason: conflictBlock,
      run: actions.openMerge,
    },
    {
      id: "git.cherryPick",
      label: tr("top.cherryPick"),
      group: git,
      scope: "workspace",
      disabledReason: conflictBlock,
      run: actions.openCherryPick,
    },
    {
      id: "git.rebaseInteractive",
      label: tr("menu.branch.rebaseInteractive"),
      group: git,
      scope: "workspace",
      disabledReason: conflictBlock,
      run: actions.openInteractiveRebase,
    },
    {
      id: "workspace.refresh",
      label: tr("top.refresh"),
      detail: tr("top.refreshTitle"),
      group: git,
      scope: "workspace",
      binding: { key: "F5" },
      run: actions.refreshRepo,
    },
    {
      id: "view.toggleSidebar",
      label: tr("palette.action.toggleSidebar"),
      detail: tr("palette.action.toggleSidebarDetail"),
      group: ui,
      scope: "workspace",
      run: actions.toggleSidebar,
    },
    {
      id: "workspace.toggleTerminal",
      label: tr("palette.action.toggleTerminal"),
      detail: tr("palette.action.toggleTerminalDetail"),
      group: ui,
      scope: "workspace",
      binding: { key: "`", ctrl: true },
      run: actions.toggleTerminal,
    },
    {
      id: "nav.home",
      label: tr("palette.action.home"),
      detail: tr("palette.action.homeDetail"),
      group: navigation,
      scope: "workspace",
      run: actions.goHome,
    },
  );
  const groupOrder = new Map([
    [git, 0],
    [ui, 1],
    [navigation, 2],
  ]);
  return commands.sort(
    (left, right) => (groupOrder.get(left.group) ?? 99) - (groupOrder.get(right.group) ?? 99),
  );
}
