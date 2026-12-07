import type { DetailRow } from "@/lib/trade-details";

/**
 * Medium-style flat editorial key/value list: crisp hairline rules, generous vertical rhythm,
 * and Satoshi tabular numbers without heavy box chrome.
 */
export function Details({ rows }: { rows: readonly DetailRow[] }) {
  if (rows.length === 0) return null;
  return (
    <dl className="divide-y divide-border border-y border-border">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-2 py-1.25">
          <dt className="shrink-0 text-[13px] font-normal text-muted">{label}</dt>
          <dd className="min-w-0 text-right text-[14px] font-medium text-text tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
