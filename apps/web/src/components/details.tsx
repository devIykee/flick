import type { DetailRow } from "@/lib/trade-details";

/**
 * Label / value lines for the numbers behind a trade: muted label left, value right, one hairline
 * between rows. Values wrap rather than truncate, so a long rule is never cut off.
 */
export function Details({ rows }: { rows: readonly DetailRow[] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-2 py-1">
          <dt className="shrink-0 text-body text-muted">{label}</dt>
          <dd className="min-w-0 text-right text-body tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
