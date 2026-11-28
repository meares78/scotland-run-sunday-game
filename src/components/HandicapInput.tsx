"use client";

/**
 * Handicap Index box with a "+" toggle. iPhone's decimal keypad has no "+" key,
 * so plus handicaps are entered by tapping the button.
 */
export function HandicapInput({
  value, onChange, id, name, placeholder = "e.g. 12.4", compact = false,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  name?: string;
  placeholder?: string;
  compact?: boolean;
}) {
  const isPlus = value.trim().startsWith("+");
  const toggle = () => onChange(isPlus ? value.trim().slice(1) : `+${value.trim()}`);
  return (
    <div className="flex gap-2">
      <button type="button" onClick={toggle} aria-pressed={isPlus} aria-label="Plus handicap"
        className={`shrink-0 rounded-lg border px-3 text-lg font-bold ${compact ? "min-h-11" : "min-h-12"} ${isPlus ? "border-forest-700 bg-forest-700 text-white" : "border-slate/40 text-slate"}`}>
        +
      </button>
      <input className={`field min-w-0 flex-1 ${compact ? "!min-h-11 px-3" : ""}`} id={id} name={name} inputMode="decimal" placeholder={placeholder}
        value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
