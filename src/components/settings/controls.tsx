import type { ReactNode } from "react";

/** One settings row: label + optional hint on the left, control on the right. */
export function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0 space-y-1">
        <div className="text-xs font-medium text-ink">{label}</div>
        {hint && (
          <p className="text-[11px] text-ink-dim leading-relaxed">{hint}</p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Mutually exclusive choices rendered as a row of toggle buttons. */
export function SegmentedControl<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex gap-1">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-7 px-2.5 rounded-md text-[11px] border transition cursor-pointer ${
            value === option.value
              ? "bg-elevated border-lane-0/50 text-ink"
              : "bg-canvas border-subtle text-ink-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** On/off switch. The accessible name is `label`. */
export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative w-9 h-5 rounded-full border transition cursor-pointer ${
        checked
          ? "bg-lane-0/70 border-lane-0"
          : "bg-canvas border-subtle hover:border-ink-dim"
      }`}
    >
      <span
        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-ink transition-all ${
          checked ? "left-4.5" : "left-0.5"
        }`}
        style={{ left: checked ? 18 : 2 }}
      />
    </button>
  );
}
