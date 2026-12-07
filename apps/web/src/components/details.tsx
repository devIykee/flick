import type { DetailRow } from "@/lib/trade-details";

/**
 * iOS Inset Grouped key/value list: concentric 20px surface with subtle top sheen, crisp
 * secondary labels on left, semibold tabular values on right, and delicate inset hairlines.
 */
export function Details({ rows }: { rows: readonly DetailRow[] }) {
  if (rows.length === 0) return null;
  return (
    <dl className="inset-group divide-y divide-border px-2">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-2 py-1.25">
          <dt className="shrink-0 text-[13px] font-medium text-muted">{label}</dt>
          <dd className="min-w-0 text-right text-[14px] font-semibold text-text tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
