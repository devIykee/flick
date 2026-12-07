"use client";

import { ExternalLink, LogOut, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { AdminAction, AdminStatus } from "@/lib/admin-types";
import { ASSET_SYMBOLS, type AssetSymbol } from "@/lib/assets";
import { fundingLabel, usd, usdCompact, utcDateTime } from "@/lib/trade-details";

const ICON = { size: 20, strokeWidth: 1.5 } as const;
const SECRET_KEY = "flick_admin_secret";
const REFRESH_MS = 15_000;
const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
/** Base58 transaction signatures inside any result, for explorer links. */
const SIGNATURE = /\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/g;

interface LogEntry {
  at: number;
  action: string;
  ok: boolean;
  text: string;
}

const btn = "h-5 rounded-full border border-border px-2 text-body font-medium disabled:text-muted";
const input = "h-5 w-full rounded-full border border-border bg-surface px-2 text-body text-text";

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-card border border-border bg-surface p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-label font-medium text-muted uppercase">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "long" | "short" }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border py-1 last:border-b-0">
      <span className="text-body text-muted">{label}</span>
      <span className={`text-right text-body tabular-nums ${tone === "long" ? "text-long" : tone === "short" ? "text-short" : ""}`}>{value}</span>
    </div>
  );
}

function Ok({ on }: { on: boolean }) {
  return <span className={on ? "text-long" : "text-short"}>{on ? "set" : "missing"}</span>;
}

/** `YYYY-MM-DDTHH:mm` for a datetime-local input, in UTC. */
function toInputUtc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}

/**
 * The operator panel. Unlocks with the admin secret (kept in this tab's session storage only),
 * then shows server config, the keeper wallet, oracle freshness, the perp pool and markets, and
 * every resolver-backed prediction market, with actions: run the keeper, push prices, resolve,
 * add liquidity, mint test USDC to the keeper, and create a market from Pyth-derived terms.
 */
export function AdminPanel() {
  const [secret, setSecret] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);

  const now = Math.floor(Date.now() / 1000);
  const [symbol, setSymbol] = useState<AssetSymbol>("SOL");
  const [expiry, setExpiry] = useState(() => toInputUtc(now - (now % 3600) + 24 * 3600));
  const [strike, setStrike] = useState("");
  const [liquidity, setLiquidity] = useState("100");
  const [preview, setPreview] = useState<{ question: string; openingProb: number; sigma: number; spotUsd: number } | null>(null);

  useEffect(() => {
    try {
      setSecret(window.sessionStorage.getItem(SECRET_KEY));
    } catch {
      // Storage blocked: unlock per visit.
    }
  }, []);

  const load = useCallback(async () => {
    if (!secret) return;
    try {
      const res = await fetch("/api/admin/status", { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store" });
      if (res.status === 401) {
        setSecret(null);
        setLoadError("wrong secret");
        return;
      }
      if (!res.ok) throw new Error(`status ${res.status}`);
      setStatus((await res.json()) as AdminStatus);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "failed to load");
    }
  }, [secret]);

  useEffect(() => {
    if (!secret) return;
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [secret, load]);

  const act = useCallback(
    async (body: AdminAction, label: string): Promise<Record<string, unknown> | null> => {
      if (!secret) return null;
      setBusy(label);
      try {
        const res = await fetch("/api/admin/action", {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as Record<string, unknown>;
        setLog((l) => [{ at: Date.now(), action: label, ok: res.ok && json.ok !== false, text: JSON.stringify(json, null, 2) }, ...l].slice(0, 30));
        void load();
        return json;
      } catch (err) {
        setLog((l) => [{ at: Date.now(), action: label, ok: false, text: err instanceof Error ? err.message : "failed" }, ...l]);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [secret, load]
  );

  const unlock = () => {
    const s = draft.trim();
    if (!s) return;
    try {
      window.sessionStorage.setItem(SECRET_KEY, s);
    } catch {
      // Session only.
    }
    setLoadError(null);
    setSecret(s);
  };

  const lock = () => {
    try {
      window.sessionStorage.removeItem(SECRET_KEY);
    } catch {
      // Nothing stored.
    }
    setSecret(null);
    setStatus(null);
  };

  const expiryTs = Math.floor(Date.parse(`${expiry}:00Z`) / 1000);
  const marketBody = { symbol, expiryTs, strikeUsd: strike ? Number(strike) : undefined };

  if (!secret) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-[420px] flex-col justify-center gap-2 p-3">
        <h1 className="text-title font-semibold">flick admin</h1>
        <p className="text-body text-muted">enter ADMIN_SECRET (or CRON_SECRET if no admin secret is set).</p>
        <input
          type="password"
          autoComplete="current-password"
          className={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && unlock()}
          aria-label="admin secret"
        />
        <button type="button" className="h-6 rounded-full bg-accent text-body font-semibold text-on-accent" onClick={unlock}>
          unlock
        </button>
        {loadError && <p className="text-body text-short">{loadError}</p>}
      </main>
    );
  }

  const s = status;
  return (
    <main className="mx-auto min-h-dvh max-w-[1100px] p-3 pb-6">
      <header className="mb-3 flex items-center justify-between">
        <h1 className="text-title font-semibold">flick admin</h1>
        <div className="flex items-center gap-1">
          <span className="text-body text-muted">{s ? `updated ${new Date(s.updatedAt).toLocaleTimeString()}` : "loading…"}</span>
          <button type="button" aria-label="refresh" className="flex size-5 items-center justify-center" onClick={() => void load()}>
            <RefreshCw {...ICON} />
          </button>
          <button type="button" aria-label="lock" className="flex size-5 items-center justify-center" onClick={lock}>
            <LogOut {...ICON} />
          </button>
        </div>
      </header>
      {loadError && <p className="mb-2 text-body text-short">{loadError}</p>}

      {s && (
        <div className="grid gap-2 md:grid-cols-3">
          <Card title="server config">
            <Row label="PYTH_API_KEY" value={<Ok on={s.config.pythApiKey} />} />
            <Row label="KEEPER_SECRET_KEY" value={<Ok on={s.config.keeperKey} />} />
            <Row label="CRON_SECRET" value={<Ok on={s.config.cronSecret} />} />
            <Row label="ADMIN_SECRET" value={s.config.adminSecret ? <Ok on /> : <span className="text-muted">using CRON_SECRET</span>} />
            <Row label="FAUCET_AUTHORITY" value={<Ok on={s.config.faucetAuthority} />} />
          </Card>

          <Card title="keeper wallet">
            {s.keeper ? (
              <>
                <Row
                  label="address"
                  value={
                    <a className="inline-flex items-center gap-0.5" href={explorer("address", s.keeper.address)} target="_blank" rel="noreferrer">
                      {`${s.keeper.address.slice(0, 4)}…${s.keeper.address.slice(-4)}`}
                      <ExternalLink size={14} strokeWidth={1.5} />
                    </a>
                  }
                />
                <Row label="SOL" value={s.keeper.sol.toFixed(4)} tone={s.keeper.sol < 0.06 ? "short" : undefined} />
                <Row label="USDC" value={usd(s.keeper.usdc)} />
                <p className="mt-1 text-body text-muted">pays price pushes, resolutions and new markets. creating a market needs 0.06 SOL on hand (≈0.028 is kept as rent).</p>
                <button
                  type="button"
                  className={`${btn} mt-2 w-full`}
                  disabled={busy !== null || !s.config.faucetAuthority}
                  onClick={() => void act({ action: "fund-keeper", usdc: 1000 }, "mint 1,000 USDC to keeper")}
                >
                  mint 1,000 test USDC
                </button>
              </>
            ) : (
              <p className="text-body text-short">KEEPER_SECRET_KEY not set: no keeper, price pushes or resolution.</p>
            )}
          </Card>

          <Card
            title="oracle"
            right={
              <button type="button" className={btn} disabled={busy !== null} onClick={() => void act({ action: "push-prices" }, "push prices")}>
                push now
              </button>
            }
          >
            {s.oracle.map((o) => (
              <Row
                key={o.symbol}
                label={o.symbol}
                value={`${usd(o.priceUsd)} · ${o.ageSecs}s · ${o.paused ? "paused" : "live"}`}
                tone={o.paused ? "short" : "long"}
              />
            ))}
            <p className="mt-1 text-body text-muted">trades need ≤ 30s. the app pushes while open.</p>
          </Card>

          <Card
            title="perps"
            right={
              <div className="flex gap-1">
                <button type="button" className={btn} disabled={busy !== null} onClick={() => void act({ action: "sports-next" }, "next sports market")}>
                  + sports
                </button>
                <button type="button" className={btn} disabled={busy !== null} onClick={() => void act({ action: "mirror-next" }, "next world market")}>
                  + world
                </button>
                <button type="button" className={btn} disabled={busy !== null} onClick={() => void act({ action: "run-keeper" }, "run keeper")}>
                  run keeper
                </button>
              </div>
            }
          >
            <Row label="pool tvl" value={s.perps.poolTvlUsd === null ? "—" : usd(s.perps.poolTvlUsd)} />
            <Row label="fee" value={s.perps.feeBps === null ? "—" : `${(s.perps.feeBps / 100).toFixed(2)}%`} />
            <Row label="fees collected" value={s.perps.cumulativeFeesUsd === null ? "—" : usd(s.perps.cumulativeFeesUsd)} />
            <Row label="insurance fund" value={s.perps.insuranceUsd === null ? "not initialized" : usd(s.perps.insuranceUsd)} />
            <Row label="open tp/sl orders" value={s.perps.triggerOrders} />
          </Card>

          <Card title="perp markets">
            {s.perps.markets.map((m) => (
              <div key={m.symbol} className="border-b border-border py-1 last:border-b-0">
                <div className="flex justify-between text-body">
                  <span className="font-semibold">{m.symbol}</span>
                  <span className={m.paused ? "text-short" : "text-muted"}>{m.paused ? "paused" : `${m.longCount}↑ ${m.shortCount}↓ swipes`}</span>
                </div>
                <p className="text-body text-muted tabular-nums">
                  {`oi ${usdCompact(m.longOiUsd)} / ${usdCompact(m.shortOiUsd)} · cap ${usdCompact(m.oiCapUsd)} · ${fundingLabel(m.fundingPerHour)}`}
                </p>
              </div>
            ))}
          </Card>

          <Card title="new prediction market">
            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-6 gap-1">
                {ASSET_SYMBOLS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    aria-pressed={symbol === sym}
                    className={`h-4 rounded-full text-label font-medium ${symbol === sym ? "bg-text text-bg" : "border border-border"}`}
                    onClick={() => {
                      setSymbol(sym);
                      setPreview(null);
                    }}
                  >
                    {sym}
                  </button>
                ))}
              </div>
              <label className="text-body text-muted">
                expiry (UTC)
                <input
                  type="datetime-local"
                  className={input}
                  value={expiry}
                  onChange={(e) => {
                    setExpiry(e.target.value);
                    setPreview(null);
                  }}
                />
              </label>
              <label className="text-body text-muted">
                strike (blank = spot, rounded)
                <input
                  inputMode="decimal"
                  className={input}
                  value={strike}
                  onChange={(e) => {
                    setStrike(e.target.value);
                    setPreview(null);
                  }}
                />
              </label>
              <label className="text-body text-muted">
                liquidity (USDC from keeper)
                <input inputMode="decimal" className={input} value={liquidity} onChange={(e) => setLiquidity(e.target.value)} />
              </label>
              {preview && (
                <p className="text-body">
                  {preview.question}
                  <span className="block text-muted">{`spot ${usd(preview.spotUsd)} · σ ${(preview.sigma * 100).toFixed(0)}% · opens at ${(preview.openingProb * 100).toFixed(1)}% yes`}</span>
                </p>
              )}
              <div className="flex gap-1">
                <button
                  type="button"
                  className={`${btn} flex-1`}
                  disabled={busy !== null || !Number.isFinite(expiryTs)}
                  onClick={async () => {
                    const r = await act({ action: "propose-market", ...marketBody }, "preview market");
                    const t = r?.terms as typeof preview | undefined;
                    if (t) setPreview(t);
                  }}
                >
                  preview
                </button>
                <button
                  type="button"
                  className="h-5 flex-1 rounded-full bg-accent text-body font-semibold text-on-accent disabled:opacity-50"
                  disabled={busy !== null || preview === null}
                  onClick={async () => {
                    await act({ action: "create-market", ...marketBody, liquidityUsd: Number(liquidity) }, "create market");
                    setPreview(null);
                  }}
                >
                  create
                </button>
              </div>
              <p className="text-body text-muted">min 1 hour out. settles from pyth at expiry; no admin key over the outcome.</p>
            </div>
          </Card>

          <div className="md:col-span-3">
            <Card
              title={`community markets review (${s.communityMarkets.filter((m) => m.moderation === "pending").length} pending · ${s.communityMarkets.length} total)`}
            >
              {s.communityMarkets.length === 0 ? (
                <p className="text-body text-muted">
                  no user-created custom question markets yet. when a user submits a custom question via +, it lands here for eligibility review before joining the public feed.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-body">
                    <thead className="text-label text-muted uppercase">
                      <tr>
                        <th className="py-1 font-medium">question</th>
                        <th className="font-medium">creator</th>
                        <th className="font-medium">ends (UTC)</th>
                        <th className="font-medium">yes</th>
                        <th className="font-medium">liquidity</th>
                        <th className="font-medium">feed status</th>
                        <th className="font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {s.communityMarkets.map((c) => (
                        <tr key={c.market} className="border-t border-border align-top">
                          <td className="py-1 pr-2">
                            <a className="inline-flex items-center gap-0.5" href={explorer("address", c.market)} target="_blank" rel="noreferrer">
                              {c.question}
                              <ExternalLink size={14} strokeWidth={1.5} />
                            </a>
                            <span className="block text-label text-muted">
                              {c.marketStatus === "resolved" ? `resolved (${c.winner ?? "?"})` : c.marketStatus}
                            </span>
                          </td>
                          <td className="pr-2 tabular-nums">
                            <a className="inline-flex items-center gap-0.5 text-muted" href={explorer("address", c.creator)} target="_blank" rel="noreferrer">
                              {`${c.creator.slice(0, 4)}…${c.creator.slice(-4)}`}
                              <ExternalLink size={12} strokeWidth={1.5} />
                            </a>
                          </td>
                          <td className="pr-2 tabular-nums">{utcDateTime(c.expiryTs)}</td>
                          <td className="pr-2 tabular-nums">{c.probYes === null ? "—" : `${(c.probYes * 100).toFixed(1)}%`}</td>
                          <td className="pr-2 tabular-nums">{c.liquidityUsd === null ? "—" : usd(c.liquidityUsd)}</td>
                          <td
                            className={`pr-2 font-medium ${
                              c.moderation === "approved"
                                ? "text-long"
                                : c.moderation === "pending"
                                  ? "text-accent"
                                  : "text-short"
                            }`}
                          >
                            {c.moderation === "pending" ? "pending review" : c.moderation}
                          </td>
                          <td className="py-1 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              {c.moderation !== "approved" && (
                                <button
                                  type="button"
                                  className="h-5 rounded-full bg-long px-2 text-body font-semibold text-bg disabled:opacity-50"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void act(
                                      { action: "approve-market", market: c.market, approved: true },
                                      `approve "${c.question}"`
                                    )
                                  }
                                >
                                  approve
                                </button>
                              )}
                              {c.moderation !== "hidden" && (
                                <button
                                  type="button"
                                  className={btn}
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void act(
                                      { action: "approve-market", market: c.market, approved: false },
                                      `hide "${c.question}"`
                                    )
                                  }
                                >
                                  hide
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <div className="md:col-span-3">
            <Card title={`prediction markets (${s.predictions.length})`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-body">
                  <thead className="text-label text-muted uppercase">
                    <tr>
                      <th className="py-1 font-medium">market</th>
                      <th className="font-medium">resolves (UTC)</th>
                      <th className="font-medium">status</th>
                      <th className="font-medium">yes</th>
                      <th className="font-medium">liquidity</th>
                      <th className="font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {s.predictions.map((p) => (
                      <tr key={p.market} className="border-t border-border align-top">
                        <td className="py-1 pr-2">
                          <a className="inline-flex items-center gap-0.5" href={explorer("address", p.market)} target="_blank" rel="noreferrer">
                            {p.question}
                            <ExternalLink size={14} strokeWidth={1.5} />
                          </a>
                        </td>
                        <td className="pr-2 tabular-nums">{utcDateTime(p.expiryTs)}</td>
                        <td className={`pr-2 ${p.status === "awaiting resolution" ? "text-short" : p.status === "live" ? "text-long" : "text-muted"}`}>
                          {p.status === "resolved"
                            ? `${p.winner} won · ${p.resolvedPriceUsd === null ? "" : usd(p.resolvedPriceUsd)}`
                            : p.status}
                        </td>
                        <td className="pr-2 tabular-nums">{p.probYes === null ? "—" : `${(p.probYes * 100).toFixed(1)}%`}</td>
                        <td className="pr-2 tabular-nums">{p.liquidityUsd === null ? "—" : usd(p.liquidityUsd)}</td>
                        <td className="py-1 text-right whitespace-nowrap">
                          {p.status === "awaiting resolution" && (
                            <button type="button" className={btn} disabled={busy !== null} onClick={() => void act({ action: "resolve", market: p.market }, `resolve ${p.question}`)}>
                              resolve
                            </button>
                          )}
                          {p.status === "live" && (
                            <button
                              type="button"
                              className={btn}
                              disabled={busy !== null}
                              onClick={() => void act({ action: "add-liquidity", market: p.market, liquidityUsd: 100 }, `add $100 to ${p.question}`)}
                            >
                              + $100
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="md:col-span-3">
            <Card title={busy ? `running: ${busy}…` : "action log"}>
              {log.length === 0 ? (
                <p className="text-body text-muted">actions and their transactions show here.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {log.map((e) => (
                    <li key={e.at} className="text-body">
                      <p className={e.ok ? "text-long" : "text-short"}>{`${new Date(e.at).toLocaleTimeString()} · ${e.action} · ${e.ok ? "ok" : "failed"}`}</p>
                      <div className="flex flex-wrap gap-1">
                        {[...new Set(e.text.match(SIGNATURE) ?? [])].map((sig) => (
                          <a key={sig} className="inline-flex items-center gap-0.5 text-muted underline" href={explorer("tx", sig)} target="_blank" rel="noreferrer">
                            {`${sig.slice(0, 6)}…`}
                          </a>
                        ))}
                      </div>
                      <pre className="mt-0.5 max-h-30 overflow-auto rounded-card bg-bg p-1 text-label whitespace-pre-wrap text-muted">{e.text}</pre>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </main>
  );
}
