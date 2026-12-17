import { useEffect, useState, type ReactNode } from "react";
import { fetchRemoteUrls } from "../api/tauri";
import type {
  GitOperation,
  MergeStrategy,
  OperationKind,
  RemoteUrlEntry,
  ResetMode,
} from "../types/git";
import { useJustGitStore, projectSettingsFor } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import type { DictKey } from "../i18n";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MERGE_CARDS: {
  strategy: MergeStrategy;
  titleKey: DictKey;
  flag: string;
  scenarioKey: DictKey;
  graphKey: DictKey;
  revKey: DictKey;
}[] = [
  {
    strategy: "ffOnly",
    titleKey: "modal.merge.card.ff.title",
    flag: "--ff-only",
    scenarioKey: "modal.merge.card.ff.scenario",
    graphKey: "modal.merge.card.ff.graph",
    revKey: "modal.merge.card.ff.rev",
  },
  {
    strategy: "noFf",
    titleKey: "modal.merge.card.noff.title",
    flag: "--no-ff",
    scenarioKey: "modal.merge.card.noff.scenario",
    graphKey: "modal.merge.card.noff.graph",
    revKey: "modal.merge.card.noff.rev",
  },
  {
    strategy: "squash",
    titleKey: "modal.merge.card.squash.title",
    flag: "--squash",
    scenarioKey: "modal.merge.card.squash.scenario",
    graphKey: "modal.merge.card.squash.graph",
    revKey: "modal.merge.card.squash.rev",
  },
];

export function ModalShell({
  title,
  onClose,
  children,
  widthClass = "max-w-lg",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  widthClass?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div
        className={`bg-surface border border-subtle rounded-xl w-full ${widthClass} p-5 flex flex-col gap-4 max-h-[calc(100vh-2rem)] shadow-2xl`}
      >
        <div className="flex items-center justify-between shrink-0">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <button
            onClick={onClose}
            className="text-xs text-ink-muted hover:text-ink cursor-pointer"
          >
            {t("modal.close")}
          </button>
        </div>
        <div className="min-h-0 flex-1 flex flex-col gap-4 overflow-y-auto">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ModalFooter({
  onCancel,
  onQueue,
  onApply,
  disabled,
  applyDisabled,
}: {
  onCancel: () => void;
  onQueue: () => void;
  onApply: () => void;
  disabled: boolean;
  applyDisabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-2 pt-3 border-t border-subtle shrink-0">
      <button
        onClick={onCancel}
        className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
      >
        {t("common.cancel")}
      </button>
      <button
        onClick={onQueue}
        disabled={disabled}
        className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle disabled:opacity-40 text-ink border border-subtle transition cursor-pointer"
      >
        {t("common.addToQueue")}
      </button>
      <button
        onClick={onApply}
        disabled={disabled || applyDisabled}
        className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 disabled:opacity-40 text-canvas font-semibold transition cursor-pointer"
      >
        {t("common.applyNow")}
      </button>
    </div>
  );
}

export function MergeModal({
  isOpen,
  onClose,
  initialSourceBranch,
  initialTargetBranch,
}: ModalProps & {
  initialSourceBranch?: string | null;
  initialTargetBranch?: string | null;
}) {
  const {
    snapshot,
    activeWorktreePath,
    addOperation,
    prependOperations,
    executeNow,
  } = useJustGitStore();
  const { t } = useI18n();
  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const defaultTarget =
    branches.find((b) => b.name === currentBranch)?.name ??
    branches.find((b) => b.name === "main")?.name ??
    branches[0]?.name ??
    "";
  const defaultSource =
    branches.find((b) => b.name !== defaultTarget)?.name ?? "";
  const resolvedTarget =
    initialTargetBranch &&
    branches.some((b) => b.name === initialTargetBranch)
      ? initialTargetBranch
      : defaultTarget;
  const resolvedSource =
    initialSourceBranch &&
    initialSourceBranch !== resolvedTarget &&
    branches.some((b) => b.name === initialSourceBranch)
      ? initialSourceBranch
      : (branches.find((b) => b.name !== resolvedTarget)?.name ?? "");

  const [sourceBranch, setSourceBranch] = useState(resolvedSource);
  const [targetBranch, setTargetBranch] = useState(resolvedTarget);
  const [strategy, setStrategy] = useState<MergeStrategy>("noFf");
  const [squashMessage, setSquashMessage] = useState("");

  useEffect(() => {
    if (isOpen) {
      setTargetBranch(resolvedTarget);
      setSourceBranch(resolvedSource);
      setStrategy("noFf");
      setSquashMessage("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    defaultTarget,
    defaultSource,
    initialSourceBranch,
    initialTargetBranch,
  ]);

  if (!isOpen) return null;

  const targetInfo = branches.find((b) => b.name === targetBranch);
  const targetNotCheckedOut = !!targetInfo && !targetInfo.checkedOutIn;
  const valid =
    !!activeWorktreePath &&
    !!sourceBranch &&
    !!targetBranch &&
    sourceBranch !== targetBranch &&
    (strategy !== "squash" || squashMessage.trim().length > 0);

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: targetInfo?.checkedOutIn ?? activeWorktreePath,
      kind: {
        type: "merge",
        sourceBranch,
        targetBranch,
        strategy,
        squashMessage: strategy === "squash" ? squashMessage.trim() : null,
      },
    };
  };

  const handleQueue = () => {
    const op = buildOp();
    if (!op) return;
    addOperation(op);
    onClose();
  };

  const handleApplyNow = async () => {
    const op = buildOp();
    if (!op) return;
    await executeNow(op);
    onClose();
  };

  const handleAutoPrependSwitch = () => {
    if (!activeWorktreePath || !targetBranch) return;
    prependOperations([
      {
        id: crypto.randomUUID(),
        worktreePath: activeWorktreePath,
        kind: { type: "branchSwitch", branch: targetBranch },
      },
    ]);
  };

  return (
    <ModalShell
      title={t("modal.merge.title")}
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[11px] text-ink-muted">
            {t("modal.merge.source")}
          </span>
          <select
            value={sourceBranch}
            onChange={(e) => setSourceBranch(e.target.value)}
            className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
          >
            {branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-ink-muted">
            {t("modal.merge.target")}
          </span>
          <select
            value={targetBranch}
            onChange={(e) => setTargetBranch(e.target.value)}
            className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
          >
            {branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {targetNotCheckedOut && (
        <div className="p-2.5 rounded-md bg-wip/10 border border-wip/40 text-xs text-wip flex items-center justify-between gap-2">
          <span className="leading-relaxed">
            {t("modal.merge.targetNotCheckedOut", { branch: targetBranch })}
          </span>
          <button
            onClick={handleAutoPrependSwitch}
            className="px-2 py-1 rounded-md bg-wip/20 hover:bg-wip/30 border border-wip/40 text-wip shrink-0 cursor-pointer"
          >
            {t("modal.merge.prependSwitch")}
          </button>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2.5">
        {MERGE_CARDS.map((card) => {
          const active = strategy === card.strategy;
          return (
            <button
              key={card.strategy}
              type="button"
              onClick={() => setStrategy(card.strategy)}
              className={`text-left p-3 rounded-lg border transition cursor-pointer space-y-2 ${
                active
                  ? "bg-preview/10 border-preview text-ink"
                  : "bg-canvas/60 border-subtle hover:border-ink-dim text-ink-muted"
              }`}
            >
              <div>
                <div className="text-xs font-semibold text-ink">
                  {t(card.titleKey)}
                </div>
                <div className="text-[11px] font-mono text-preview mt-0.5">
                  {card.flag}
                </div>
              </div>
              <div className="space-y-1.5 text-[11px] leading-relaxed">
                <div>
                  <span className="text-ink-dim">
                    {t("modal.merge.label.scenario")}
                  </span>
                  <span>{t(card.scenarioKey)}</span>
                </div>
                <div>
                  <span className="text-ink-dim">
                    {t("modal.merge.label.graph")}
                  </span>
                  <span>{t(card.graphKey)}</span>
                </div>
                <div>
                  <span className="text-ink-dim">
                    {t("modal.merge.label.rev")}
                  </span>
                  <span>{t(card.revKey)}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {strategy === "squash" && (
        <div className="space-y-1">
          <label className="text-xs text-ink-muted">
            {t("modal.merge.squashLabel")}
          </label>
          <input
            value={squashMessage}
            onChange={(e) => setSquashMessage(e.target.value)}
            placeholder={t("modal.merge.squashPlaceholder")}
            className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0"
          />
        </div>
      )}

      <ModalFooter
        onCancel={onClose}
        onQueue={handleQueue}
        onApply={() => void handleApplyNow()}
        disabled={!valid}
      />
    </ModalShell>
  );
}

export function BranchCreateModal({
  isOpen,
  onClose,
  initialStartPoint,
}: ModalProps & { initialStartPoint?: string | null }) {
  const { snapshot, activeWorktreePath, addOperation, executeNow } =
    useJustGitStore();
  const { t } = useI18n();
  const defaultStart =
    snapshot?.branches.find((b) => b.isCurrent)?.name ??
    snapshot?.activeStatus.branch ??
    snapshot?.branches[0]?.name ??
    "main";
  const [name, setName] = useState("");
  const [startPoint, setStartPoint] = useState(defaultStart);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setStartPoint(
        initialStartPoint && initialStartPoint.trim().length > 0
          ? initialStartPoint
          : defaultStart
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultStart, initialStartPoint]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath &&
    name.trim().length > 0 &&
    startPoint.trim().length > 0;

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "branchCreate",
        name: name.trim(),
        startPoint: startPoint.trim(),
      },
    };
  };

  return (
    <ModalShell title={t("modal.branch.title")} onClose={onClose}>
      <div className="space-y-2.5">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("modal.branch.namePlaceholder")}
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0"
        />
        <input
          value={startPoint}
          onChange={(e) => setStartPoint(e.target.value)}
          placeholder={t("modal.branch.startPlaceholder")}
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <p className="text-[11px] text-ink-muted leading-relaxed">
          {t("modal.branch.hint")}
        </p>
      </div>
      <ModalFooter
        onCancel={onClose}
        onQueue={() => {
          const op = buildOp();
          if (!op) return;
          addOperation(op);
          onClose();
        }}
        onApply={() => {
          const op = buildOp();
          if (!op) return;
          void executeNow(op).then(onClose);
        }}
        disabled={!valid}
      />
    </ModalShell>
  );
}

export function WorktreeAddModal({
  isOpen,
  onClose,
  initialBranch,
}: ModalProps & { initialBranch?: string | null }) {
  const {
    repoPath,
    snapshot,
    settings,
    activeWorktreePath,
    addOperation,
    executeNow,
  } = useJustGitStore();
  const { t } = useI18n();
  const commonDir = snapshot?.commonDir ?? repoPath ?? "";
  const projectSettings = projectSettingsFor(settings, commonDir);
  const mainRoot =
    snapshot?.worktrees.find((w) => w.isMain)?.path ?? repoPath ?? "";
  const [path, setPath] = useState("");
  const [pathTouched, setPathTouched] = useState(false);
  const [branch, setBranch] = useState("");
  const [createBranch, setCreateBranch] = useState(true);

  const safeBranch = (branch.trim() || "new-branch").replace(/[\\/]+/g, "-");
  const derivedPath = mainRoot
    ? `${mainRoot.replace(/[\\/]+$/, "")}/${projectSettings.worktreeRoot}/${safeBranch}`
    : "";

  useEffect(() => {
    if (isOpen) {
      setBranch(initialBranch ?? "");
      setCreateBranch(!initialBranch);
      setPathTouched(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, initialBranch]);

  useEffect(() => {
    if (isOpen && !pathTouched) {
      setPath(derivedPath);
    }
  }, [isOpen, pathTouched, derivedPath]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath && path.trim().length > 0 && branch.trim().length > 0;

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "worktreeAdd",
        path: path.trim(),
        branch: branch.trim(),
        createBranch,
        startPoint: createBranch ? "HEAD" : null,
      },
    };
  };

  return (
    <ModalShell title={t("modal.worktree.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.worktree.desc")}
      </p>
      <div className="space-y-2.5">
        <input
          value={path}
          onChange={(e) => {
            setPath(e.target.value);
            setPathTouched(true);
          }}
          placeholder={t("modal.worktree.pathPlaceholder")}
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <input
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder={t("modal.worktree.branchPlaceholder")}
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            checked={createBranch}
            onChange={(e) => setCreateBranch(e.target.checked)}
            className="accent-lane-0"
          />
          <span>{t("modal.worktree.createBranch")}</span>
        </label>
      </div>
      <ModalFooter
        onCancel={onClose}
        onQueue={() => {
          const op = buildOp();
          if (!op) return;
          addOperation(op);
          onClose();
        }}
        onApply={() => {
          const op = buildOp();
          if (!op) return;
          void executeNow(op).then(onClose);
        }}
        disabled={!valid}
      />
    </ModalShell>
  );
}

const RESET_CARDS: {
  mode: ResetMode;
  titleKey: DictKey;
  flag: string;
  keepKey: DictKey;
  dropKey: DictKey;
}[] = [
  {
    mode: "soft",
    titleKey: "modal.reset.card.soft.title",
    flag: "--soft",
    keepKey: "modal.reset.card.soft.keep",
    dropKey: "modal.reset.card.soft.drop",
  },
  {
    mode: "mixed",
    titleKey: "modal.reset.card.mixed.title",
    flag: "--mixed",
    keepKey: "modal.reset.card.mixed.keep",
    dropKey: "modal.reset.card.mixed.drop",
  },
  {
    mode: "hard",
    titleKey: "modal.reset.card.hard.title",
    flag: "--hard",
    keepKey: "modal.reset.card.hard.keep",
    dropKey: "modal.reset.card.hard.drop",
  },
];

export function ResetModal({
  isOpen,
  onClose,
  initialTarget,
}: ModalProps & { initialTarget?: string | null }) {
  const { snapshot, activeWorktreePath, addOperation, executeNow } =
    useJustGitStore();
  const { t } = useI18n();
  const branch = snapshot?.activeStatus.branch ?? null;
  const [mode, setMode] = useState<ResetMode>("mixed");
  const [target, setTarget] = useState(initialTarget ?? "");

  useEffect(() => {
    if (isOpen) {
      setMode("mixed");
      setTarget(initialTarget ?? "");
    }
  }, [isOpen, initialTarget]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath && !!branch && /^[0-9a-f]{4,64}$/i.test(target.trim());

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "reset", target: target.trim(), mode },
    };
  };

  const handleQueue = () => {
    const op = buildOp();
    if (!op) return;
    addOperation(op);
    onClose();
  };

  return (
    <ModalShell title={t("modal.reset.title")} onClose={onClose} widthClass="max-w-2xl">
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.reset.body", {
          branch: branch ?? "",
          target: target.trim() ? target.trim().slice(0, 7) : "",
        })}
      </p>

      <div className="grid grid-cols-3 gap-2.5">
        {RESET_CARDS.map((card) => {
          const active = mode === card.mode;
          return (
            <button
              key={card.mode}
              type="button"
              onClick={() => setMode(card.mode)}
              data-testid={`reset-mode-${card.mode}`}
              className={`text-left p-3 rounded-lg border transition cursor-pointer space-y-2 ${
                active
                  ? "bg-preview/10 border-preview text-ink"
                  : "bg-canvas/60 border-subtle hover:border-ink-dim text-ink-muted"
              }`}
            >
              <div>
                <div className="text-xs font-semibold text-ink">
                  {t(card.titleKey)}
                </div>
                <div className="text-[11px] font-mono text-preview mt-0.5">
                  {card.flag}
                </div>
              </div>
              <div className="space-y-1.5 text-[11px] leading-relaxed">
                <div>
                  <span className="text-ink-dim">{t("modal.reset.label.keep")}</span>
                  <span>{t(card.keepKey)}</span>
                </div>
                <div>
                  <span className="text-ink-dim">{t("modal.reset.label.drop")}</span>
                  <span>{t(card.dropKey)}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {mode === "hard" && (
        <div className="p-2.5 rounded-md bg-danger/10 border border-danger/40 text-[11px] text-danger leading-relaxed">
          {t("modal.reset.hardDirtyWarning")}
        </div>
      )}

      <ModalFooter
        onCancel={onClose}
        onQueue={handleQueue}
        onApply={() => {
          const op = buildOp();
          if (!op) return;
          void executeNow(op).then(onClose);
        }}
        disabled={!valid}
      />
    </ModalShell>
  );
}

export function BranchRenameModal({
  isOpen,
  onClose,
  initialFrom,
}: ModalProps & { initialFrom?: string | null }) {
  const { activeWorktreePath, addOperation } = useJustGitStore();
  const { t } = useI18n();
  const [to, setTo] = useState(initialFrom ?? "");

  useEffect(() => {
    if (isOpen) setTo(initialFrom ?? "");
  }, [isOpen, initialFrom]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath &&
    !!initialFrom &&
    to.trim().length > 0 &&
    to.trim() !== initialFrom &&
    !to.trim().startsWith("-") &&
    !to.trim().includes("..") &&
    !/\s/.test(to.trim());

  const queue = () => {
    if (!valid || !activeWorktreePath || !initialFrom) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "branchRename", from: initialFrom, to: to.trim() },
    });
    onClose();
  };

  return (
    <ModalShell title={t("modal.rename.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.rename.body", { from: initialFrom ?? "" })}
      </p>
      <input
        value={to}
        onChange={(e) => setTo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && valid) queue();
        }}
        placeholder={t("modal.rename.placeholder")}
        data-testid="rename-input"
        className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none"
      />
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={queue}
          disabled={!valid}
          data-testid="rename-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
        >
          {t("common.addToPlan")}
        </button>
      </div>
    </ModalShell>
  );
}

export function TagModal({
  isOpen,
  onClose,
  initialTarget,
}: ModalProps & { initialTarget?: string | null }) {
  const { snapshot, activeWorktreePath, addOperation } = useJustGitStore();
  const { t } = useI18n();
  const headOid = snapshot?.activeStatus.headOid ?? null;
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [target, setTarget] = useState(initialTarget ?? headOid ?? "");

  useEffect(() => {
    if (isOpen) {
      setName("");
      setMessage("");
      setTarget(initialTarget ?? headOid ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTarget]);

  if (!isOpen) return null;

  const trimmedName = name.trim();
  const nameValid =
    trimmedName.length > 0 &&
    !trimmedName.startsWith("-") &&
    !trimmedName.includes("..") &&
    !/\s/.test(trimmedName);
  const targetValid = /^[0-9a-f]{4,64}$/i.test(target.trim());
  const valid = !!activeWorktreePath && nameValid && targetValid;

  const queue = () => {
    if (!valid || !activeWorktreePath) return;
    const text = message.trim();
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "tagCreate",
        name: trimmedName,
        target: target.trim(),
        message: text.length > 0 ? text : null,
      },
    });
    onClose();
  };

  return (
    <ModalShell title={t("modal.tag.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.tag.body")}
      </p>
      <label className="block space-y-1">
        <span className="text-[11px] text-ink-muted">
          {t("modal.tag.targetLabel")}
        </span>
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          data-testid="tag-target"
          className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono outline-none"
        />
      </label>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && valid) queue();
        }}
        placeholder={t("modal.tag.namePlaceholder")}
        data-testid="tag-name"
        autoFocus
        className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none"
      />
      <label className="block space-y-1">
        <span className="text-[11px] text-ink-muted">
          {t("modal.tag.messageLabel")}
        </span>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t("modal.tag.messagePlaceholder")}
          data-testid="tag-message"
          rows={2}
          className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none resize-y"
        />
      </label>
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={queue}
          disabled={!valid}
          data-testid="tag-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
        >
          {t("common.addToPlan")}
        </button>
      </div>
    </ModalShell>
  );
}

/** Point a branch at an upstream ref, or stop tracking altogether. */
export function UpstreamModal({
  isOpen,
  onClose,
  branch,
}: ModalProps & { branch?: string | null }) {
  const { snapshot, activeWorktreePath, addOperation } = useJustGitStore();
  const { t } = useI18n();
  const [upstream, setUpstream] = useState("");
  const [unset, setUnset] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const current = branch
        ? snapshot?.branches.find((b) => b.name === branch)?.upstream
        : null;
      setUpstream(current ?? "");
      setUnset(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, branch]);

  if (!isOpen) return null;

  const trimmed = upstream.trim();
  const upstreamValid =
    trimmed.length > 0 &&
    !trimmed.startsWith("-") &&
    !trimmed.includes("..") &&
    !/\s/.test(trimmed);
  const valid =
    !!activeWorktreePath && !!branch && (unset || upstreamValid);

  const queue = () => {
    if (!valid || !activeWorktreePath || !branch) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "setUpstream",
        branch,
        upstream: unset ? null : trimmed,
      },
    });
    onClose();
  };

  return (
    <ModalShell title={t("modal.upstream.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.upstream.body")}
      </p>
      <input
        value={upstream}
        onChange={(e) => setUpstream(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && valid && !unset) queue();
        }}
        placeholder={t("modal.upstream.placeholder")}
        list="upstream-suggestions"
        data-testid="upstream-input"
        disabled={unset}
        autoFocus
        className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none disabled:opacity-40"
      />
      <datalist id="upstream-suggestions">
        {(snapshot?.remoteBranches ?? []).map((rb) => (
          <option key={rb.name} value={rb.name} />
        ))}
      </datalist>
      <label className="flex items-center gap-1.5 text-[12px] text-ink-muted select-none cursor-pointer">
        <input
          type="checkbox"
          checked={unset}
          onChange={(e) => setUnset(e.target.checked)}
          data-testid="upstream-unset"
          className="accent-accent cursor-pointer"
        />
        <span>{t("modal.upstream.unset")}</span>
      </label>
      {!unset && upstream.trim().length > 0 && !upstreamValid && (
        <div className="text-[11px] text-danger">{t("modal.upstream.invalid")}</div>
      )}
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={queue}
          disabled={!valid}
          data-testid="upstream-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
        >
          {t("common.addToPlan")}
        </button>
      </div>
    </ModalShell>
  );
}

/** `git stash branch`: the stash lands as uncommitted work on a fresh branch. */
export function StashBranchModal({
  isOpen,
  onClose,
  index,
}: ModalProps & { index: number | null }) {
  const { activeWorktreePath, addOperation } = useJustGitStore();
  const { t } = useI18n();
  const [name, setName] = useState("");

  useEffect(() => {
    if (isOpen) setName("");
  }, [isOpen]);

  if (!isOpen) return null;

  const trimmed = name.trim();
  const nameValid =
    trimmed.length > 0 &&
    !trimmed.startsWith("-") &&
    !trimmed.includes("..") &&
    !/\s/.test(trimmed);
  const valid = !!activeWorktreePath && index !== null && nameValid;

  const queue = () => {
    if (!valid || !activeWorktreePath || index === null) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "stashBranch", name: trimmed, index },
    });
    onClose();
  };

  return (
    <ModalShell title={t("modal.stashBranch.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.stashBranch.body", { index: index ?? 0 })}
      </p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && valid) queue();
        }}
        placeholder={t("modal.stashBranch.namePlaceholder")}
        data-testid="stash-branch-name"
        autoFocus
        className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none"
      />
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={queue}
          disabled={!valid}
          data-testid="stash-branch-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
        >
          {t("common.addToPlan")}
        </button>
      </div>
    </ModalShell>
  );
}

/** Register, retarget, rename or delete the repository's remotes. Every
 *  write joins the plan queue; deletion is destructive by design. */
export function RemoteManageModal({
  isOpen,
  onClose,
}: ModalProps) {
  const { repoPath, activeWorktreePath, addOperation } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [remotes, setRemotes] = useState<RemoteUrlEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  /** Edits keyed by remote: a URL draft and a rename draft. */
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen || !repoPath) return;
    let cancelled = false;
    setError(null);
    fetchRemoteUrls(repoPath)
      .then((rows) => {
        if (!cancelled) {
          setRemotes(rows);
          setUrlDrafts({});
          setRenameDrafts({});
        }
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath]);

  if (!isOpen) return null;

  const queue = (kind: OperationKind) => {
    if (!activeWorktreePath) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind,
    });
  };

  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  const nameOk =
    trimmedName.length > 0 &&
    !trimmedName.startsWith("-") &&
    !trimmedName.includes("..") &&
    !/\s/.test(trimmedName);
  const addReady = nameOk && trimmedUrl.length > 0;
  const nameTaken = (remotes ?? []).some((r) => r.name === trimmedName);

  const input =
    "bg-canvas border border-subtle focus:border-accent rounded-[2px] px-1.5 h-[24px] text-[11px] font-mono text-ink placeholder:text-ink-dim outline-none";

  return (
    <ModalShell
      title={t("modal.remote.title")}
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.remote.body")}
      </p>
      {error && <div className="text-xs text-danger px-1">{error}</div>}
      <div className="max-h-[240px] overflow-y-auto min-h-0 border border-subtle rounded-md divide-y divide-subtle/60">
        {(remotes ?? []).map((r) => (
          <div
            key={r.name}
            data-testid="remote-manage-row"
            className="px-2.5 py-2 space-y-1.5"
          >
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11.5px] text-ink font-medium w-[90px] shrink-0 truncate">
                {r.name}
              </span>
              <input
                value={urlDrafts[r.name] ?? ""}
                onChange={(e) =>
                  setUrlDrafts((prev) => ({
                    ...prev,
                    [r.name]: e.target.value,
                  }))
                }
                placeholder={r.url}
                data-testid={`remote-url-${r.name}`}
                className={`${input} flex-1 min-w-0`}
              />
              <button
                type="button"
                disabled={(urlDrafts[r.name] ?? "").trim() === ""}
                onClick={() => {
                  queue({
                    type: "remoteSetUrl",
                    name: r.name,
                    url: (urlDrafts[r.name] ?? "").trim(),
                  });
                  setUrlDrafts((prev) => ({ ...prev, [r.name]: "" }));
                }}
                className="h-[24px] px-2 rounded-[2px] bg-canvas border border-subtle hover:border-strong disabled:opacity-40 disabled:cursor-not-allowed text-[11px] text-ink cursor-pointer shrink-0"
              >
                {t("settings.repo.saveRow")}
              </button>
              <button
                type="button"
                data-testid={`remote-delete-${r.name}`}
                onClick={() => queue({ type: "remoteDelete", name: r.name })}
                className="h-[24px] px-2 rounded-[2px] text-[11px] text-ink-dim hover:text-danger cursor-pointer shrink-0"
              >
                {t("modal.remote.deleteAction")}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10.5px] text-ink-dim w-[90px] shrink-0">
                {t("modal.remote.renameTo")}
              </span>
              <input
                value={renameDrafts[r.name] ?? ""}
                onChange={(e) =>
                  setRenameDrafts((prev) => ({
                    ...prev,
                    [r.name]: e.target.value,
                  }))
                }
                className={`${input} w-[160px]`}
              />
              <button
                type="button"
                disabled={(renameDrafts[r.name] ?? "").trim() === ""}
                onClick={() => {
                  queue({
                    type: "remoteRename",
                    from: r.name,
                    to: (renameDrafts[r.name] ?? "").trim(),
                  });
                  setRenameDrafts((prev) => ({ ...prev, [r.name]: "" }));
                }}
                className="h-[24px] px-2 rounded-[2px] bg-canvas border border-subtle hover:border-strong disabled:opacity-40 disabled:cursor-not-allowed text-[11px] text-ink cursor-pointer shrink-0"
              >
                {t("modal.remote.renameAction")}
              </button>
            </div>
          </div>
        ))}
        {remotes !== null && remotes.length === 0 && (
          <div className="px-3 py-2 text-[11px] text-ink-dim">
            {t("modal.remote.empty")}
          </div>
        )}
      </div>
      <div className="space-y-1.5 border-t border-subtle pt-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] text-ink-dim w-[90px] shrink-0">
            {t("modal.remote.addName")}
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("modal.remote.addNamePlaceholder")}
            data-testid="remote-add-name"
            className={`${input} w-[160px]`}
          />
          <span className="text-[10.5px] text-ink-dim shrink-0">
            {t("modal.remote.addUrl")}
          </span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t("modal.remote.addUrlPlaceholder")}
            data-testid="remote-add-url"
            className={`${input} flex-1 min-w-0`}
          />
        </div>
        {nameTaken && (
          <div className="text-[11px] text-danger">
            {t("sim.remote.taken", { name: trimmedName })}
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!addReady}
            onClick={() => {
              queue({
                type: "remoteAdd",
                name: trimmedName,
                url: trimmedUrl,
              });
              setName("");
              setUrl("");
            }}
            data-testid="remote-add-submit"
            className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
          >
            {t("modal.remote.add")}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/** Relocate a worktree directory (`git worktree move`). */
export function WorktreeMoveModal({
  isOpen,
  onClose,
  from,
}: ModalProps & { from?: string | null }) {
  const { activeWorktreePath, addOperation } = useJustGitStore();
  const { t } = useI18n();
  const [to, setTo] = useState("");

  useEffect(() => {
    if (isOpen) setTo("");
  }, [isOpen]);

  if (!isOpen) return null;

  const trimmed = to.trim();
  const valid =
    !!activeWorktreePath &&
    !!from &&
    trimmed.length > 0 &&
    trimmed !== from;
  const queue = () => {
    if (!valid || !activeWorktreePath || !from) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "worktreeMove", from, to: trimmed },
    });
    onClose();
  };

  return (
    <ModalShell title={t("modal.worktreeMove.title")} onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed break-all">
        {t("modal.worktreeMove.body", { from: from ?? "" })}
      </p>
      <label className="block space-y-1">
        <span className="text-[11px] text-ink-muted">
          {t("modal.worktreeMove.toLabel")}
        </span>
        <input
          value={to}
          onChange={(e) => setTo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && valid) queue();
          }}
          placeholder={t("modal.worktreeMove.toPlaceholder")}
          data-testid="worktree-move-input"
          autoFocus
          className="w-full bg-canvas border border-subtle focus:border-accent rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none"
        />
      </label>
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={queue}
          disabled={!valid}
          data-testid="worktree-move-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
        >
          {t("common.addToPlan")}
        </button>
      </div>
    </ModalShell>
  );
}
