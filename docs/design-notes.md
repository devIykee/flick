# Design Notes & Mathematical Foundations

Every mechanism in `flick` is grounded in peer-reviewed or published market-microstructure literature. All on-chain arithmetic uses checked fixed-point integers (`u128`/`i128` in `flick_perps`, `I80F48` in `$PREDICT` pm-AMM) with zero floating-point operations.

---

## 1. Perpetual Futures (`programs/flick_perps`)

### 1.1 Funding Rate — Ackerer, Hugonnier, Jermann (2026)

- **Paper:** D. Ackerer, J. Hugonnier, U. Jermann, *"Perpetual Futures Pricing"*, Mathematical Finance (2026), [arXiv:2310.11771](https://arxiv.org/abs/2310.11771).
- **Model:** Continuous/periodic funding paid from longs to shorts when the perpetual trades above spot:
  $$\text{funding}(t) = \kappa \cdot (P_{\text{perp}} - P_{\text{index}})$$
- **Our implementation (`programs/flick_perps/src/math.rs`):**
  - Virtual perpetual mark price is skewed by pool open-interest imbalance to drive funding incentives:
    $$P_{\text{perp}} = P_{\text{index}} \cdot \left(1 + \operatorname{clamp}\left(\frac{\text{OI}_{\text{long}} - \text{OI}_{\text{short}}}{\text{skew\_scale}},\ -5\%,\ +5\%\right)\right)$$
  - Funding intensity: $\kappa = 125\text{ bps/hr} = 0.0125\text{ hr}^{-1}$ (`kappa_bps_per_hour = 125`), accrued continuously on every state transition (`open_position`, `close_position`, `liquidate`, `accrue_funding`) normalized to a **1-hour funding interval** (`FUNDING_INTERVAL_SECS = 3600`).
  - Hourly funding rate is capped at $\pm 50\text{ bps/hr}$ (`MAX_FUNDING_RATE_BPS_PER_HOUR = 50`).
  - Example: at $+1\%$ mark-index premium, hourly funding is $0.0125 \times 1\% = 0.0125\%\text{/hr}$ ($1.25\text{ bps/hr}$), paid long $\to$ short.
- **Simplification vs. paper:** Ackerer et al. derive no-arbitrage equilibrium prices with an exogenous interest rate $r$ and continuous order-book price discovery. Because `flick_perps` uses a shared liquidity pool rather than an order book, we derive $P_{\text{perp}}$ from pool OI skew for funding accrual, assume $r = 0$ over short mobile horizons, and execute fills at adverse confidence-band index prices (see §1.3) to eliminate sandwiching.

### 1.2 Anchoring & Deviation Bounds — He, Manela, Ross, von Wachter (2022/2026)

- **Paper:** S. He, A. Manela, O. Ross, V. von Wachter, *"Fundamentals of Perpetual Futures"*, [arXiv:2212.06888](https://arxiv.org/abs/2212.06888).
- **Relevance:** Proves funding anchors perp prices to spot within trading-cost arbitrage bounds, and documents that real crypto perps deviate from parity during directional demand spikes.
- **Our implementation:** Our $\pm 5\%$ mark-skew clamp (`MAX_SKEW_BPS = 500`) and $\pm 50\text{ bps/hr}$ funding cap bound deviations during imbalanced bursts while preserving mean-reversion incentives for opposing swipes.

### 1.3 Shared-Pool Risk, Adverse Execution & OI Caps — Milionis et al. (2022/2026)

- **Paper:** J. Milionis, C. C. Moallemi, T. Roughgarden, A. L. Zhang, *"Automated Market Making and Loss-Versus-Rebalancing"*, [arXiv:2208.06046](https://arxiv.org/abs/2208.06046).
- **Relevance:** Shows that passive pool LPs suffer continuous adverse selection (LVR) whenever quoted prices lag external spot or expose a zero-spread midpoint.
- **Our implementation (hardened across 6 audit passes):**
  1. **Canonical Pyth Push Oracle PDA pinning (`pyth.rs`):** Enforces exact derivation `[0u16, feed_id]` under `pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT`, owner `rec5EK...5LtFJ`, `VerificationLevel::Full`, `-5 <= age <= 30s`, and `conf / price <= 1%` — eliminating stale-VAA replay and oracle forgery.
  2. **Adverse confidence-band execution (`compute_execution_price_with_conf`):** Longs open and shorts close at $P_{\text{index}} + \text{conf}$; shorts open and longs close at $\max(1, P_{\text{index}} - \text{conf})$. This eliminates sandwich front-running (other traders' OI cannot shift your fill price) and closes Pyth confidence-interval LVR extraction.
  3. **Hard per-market LVR OI cap:** $\text{OI}_{\text{side}} \le \text{TVL} \times \text{max\_oi\_bps\_of\_tvl} / 10{,}000$ (default `5000` bps = 50% of pool TVL per side).
  4. **Trading fee & dust floor:** `10 bps` (`0.10%`) on open and close rounded UP into pool TVL; `MIN_COLLATERAL = $1.00` blocks dust spam.
  5. **Vault solvency cap:** `close_position` caps payout at `position.collateral + pool.total_liquidity` so winning exits never lock collateral or touch other traders' margin.
- **Simplification vs. paper:** We bound pool exposure with static per-side OI caps plus Pyth's native dynamic confidence band (`± conf`) rather than custom volatility-indexed fee curves.

### 1.4 Liquidation Math (Worked Example)

- **Parameters:** `MAX_LEVERAGE = 10`, `maintenance_margin_bps = 500` (5% of notional), `liquidation_reward_bps = 50` (0.5% of notional).
- **Net-collateral sizing:** Open fee is deducted first (`net_collateral = collateral - open_fee`), and `size_notional = net_collateral * leverage`, so effective leverage is strictly $\le 10\times$ and matches the UI formula to the micro-dollar.
- **Condition:** Liquidated permissionlessly strictly on **pure Pyth index price** (never OI-skewed mark, preventing skew-hunting liquidations) when:
  $$\text{equity} = \text{net\_collateral} + \text{PnL} - \text{funding\_owed} < \text{size\_notional} \times \frac{\text{maintenance\_margin\_bps}}{10{,}000}$$
- **Entry liquidation price formula (before accrued funding):**
  - Long: $P_{\text{liq}} = P_{\text{entry}} \cdot \left(1 - \left(\frac{1}{L} - \text{MM}\right)\right)$ (rounded UP)
  - Short: $P_{\text{liq}} = P_{\text{entry}} \cdot \left(1 + \left(\frac{1}{L} - \text{MM}\right)\right)$ (rounded DOWN)
- **Worked example:** Trader swipes Long `SOL` at $P_{\text{entry}} = \$200.00$ with $\$10$ net collateral at $5\times$ leverage ($\text{notional} = \$50$):
  - Initial margin $= 1/5 = 20\%$; maintenance margin $= 5\%$; buffer $= 15\%$.
  - $P_{\text{liq, long}} = \$200 \times (1 - 0.15) = \$170.00$.
  - At $\$170.00$, $\text{PnL} = \$50 \times (-30/200) = -\$7.50$, leaving $\text{equity} = \$2.50 = 5\% \times \$50$. Any tick below $\$170.00$ triggers permissionless liquidation.
  - Liquidator receives $\min(0.5\% \times \$50, \text{equity}, \text{net\_collateral}) = \$0.25$; remaining collateral flows into pool TVL.

### 1.5 Rounding Rules (Pool-Favored)

| Quantity | Direction | Implementation |
| --- | --- | --- |
| Open / close fee | Round **UP** | `ceil_div_u128(notional * fee_bps, 10_000)` |
| Maintenance margin | Round **UP** | `ceil_div_u128(notional * mm_bps, 10_000)` |
| Trader profit (`PnL > 0`) | Round **DOWN** | integer floor division |
| Trader loss (`PnL < 0`) | Round **UP** (magnitude) | `-ceil_div_u128(|num|, entry_price)` |
| Funding owed by trader (`> 0`) | Round **UP** | `ceil_div_u128(num, 1e12)` |
| Funding received by trader (`< 0`) | Round **DOWN** (magnitude) | truncation toward zero |
| Long liquidation price | Round **UP** | `ceil_div_u128` |
| Short liquidation price | Round **DOWN** | floor division |
| Execution price (`conf` spread) | Adverse to trader | `+conf` on buy, `-conf` on sell |

### 1.6 Position Netting (upgrade)

One `Position` PDA per `(market, trader)` now holds the trader's **net** exposure, the aggregation used by most perp venues.

- **Same side.** Units held are `n / p` (notional over price), so adding `n₂` at `p₂` to `n₁` at `p₁` gives
  `entry = (n₁ + n₂) / (n₁/p₁ + n₂/p₂) = (n₁ + n₂)·p₁·p₂ / (n₁·p₂ + n₂·p₁)`.
  Rounded against the trader: up for longs, down for shorts. Example: $100 at 100 plus $200 at 200 is 1 + 1 units for $300, so entry 150.
- **Funding snapshot.** Funding owed is `size × (cumulative − snapshot)`, linear in size, so the notional-weighted average
  `snapshot = (n₁·f₁ + n₂·f₂) / (n₁ + n₂)` makes the combined position owe exactly what the two parts would. Longs round down, shorts up (both against the trader).
- **Leverage field** becomes `⌈total_notional / total_collateral⌉`, kept in 1..=10; each add is itself ≤ 10x, so the combination is too.
- **Opposite side.** The old position is settled in full (PnL, funding, close fee, insurance, payout to the trader), then the new side opens fresh with a new `opened_at`. That voids any TP/SL order set on the old position.

### 1.7 Volatility-Scaled OI Caps (upgrade) — Milionis et al. (2022); Moreira & Muir (2017); RiskMetrics (1996)

- **Why scale with variance.** Pool LVR is proportional to σ² × marginal liquidity (Milionis, Moallemi, Roughgarden, Zhang 2022, arXiv:2208.06046). Holding expected LVR constant therefore means cutting exposure in proportion to variance, the inverse-variance rule of Moreira & Muir (2017, *Journal of Finance* 72(4)).
- **Estimator.** On every oracle read (open, close, decrease, liquidate, execute_trigger):
  - `r = |p − p_last| / p_last` (simple return, capped at 100%), `Δt = min(now − t_last, 86 400 s)`;
  - `sample = r² / Δt` (variance per second, stored ×1e18);
  - `α = Δt / (τ + Δt)`, `τ = half_life / ln 2`;
  - `var ← (1 − α)·var + α·sample` (the first sample replaces `var` outright).

  RiskMetrics uses a fixed λ = 0.94 for evenly spaced days. Weighting by elapsed time keeps the estimate unbiased when on-chain trades arrive irregularly.
- **Cap.** `cap_bps = max_oi_bps_of_tvl × clamp(target_var / var, min_scale, 1)`, applied once at least 2 samples exist.
- **Defaults.** `target_var` = 100% annualized volatility = `1 / 31 536 000 s` ≈ `3.17e-8 /s` (`31 709 791 983` at 1e18). Half-life 1 h; `min_scale` 25%. With a 50% base cap, a market whose variance is twice the target gets 25%; extreme variance bottoms out at 12.5% of TVL.
- **Tests.** In `packages/program-tests`, ±5% moves every minute drive the cap from $50k to the $12.5k floor on a $100k pool. A $20k open that fits when calm is rejected; $10k still fits.

### 1.8 Insurance Fund (upgrade) — Chitra (2025)

- **Funding.** 20% of every open and close fee (`insurance_share = ⌊fee × 2000 / 10 000⌋`) is credited to `Insurance.balance` instead of `pool.total_liquidity`. The tokens stay in the vault, so the vault holds LP liquidity + insurance + traders' margin.
- **Shortfall to LPs (kind 0).** When a close or liquidation finds `collateral + pnl − funding < 0`, LPs collected less than mark-to-market. Insurance pays the shortfall into `total_liquidity`, up to its balance.
- **Winner top-up (kind 1).** A payout above `collateral + total_liquidity` is topped up from insurance before the old cap applies.
- **Layering.** Liquidate, then insurance, then LPs: the standard order before any loss socialization (Chitra 2025, "Autodeleveraging: Impossibilities and Optimization", arXiv:2512.01112). Auto-deleveraging of winners is not implemented.

### 1.9 Partial Close & TP/SL (upgrade) — Kaminski & Lo (2014)

- **Partial close.** `close_n = ⌊size × bps / 10 000⌋`, `close_c = ⌊collateral × bps / 10 000⌋`. The share is settled exactly like a full close; the remainder keeps entry and funding snapshot, and must still satisfy `equity > mm` at the index price.
- **Trigger condition.** On the Pyth index (not the conf-band fill): long when `p ≥ tp` or `p ≤ sl`; short when `p ≤ tp` or `p ≥ sl`. Execution fills at the conf-band exit like any close, so in a gap a stop fills past its level. Kaminski & Lo (2014, *Journal of Financial Markets* 18) show a stop rule limits exposure rather than guaranteeing a price, and under a random walk adds no expected return. It is a risk tool, not an edge.
- **Keeper economics.** 0.10 USDC per execution, taken from the owner's payout (capped by it), never from LPs. The app executes the owner's own orders, so they keep the reward.
- **Order lifetime (live since audit #8).** `position_opened_at` voids an order across reopens, but `unix_timestamp` has one-second resolution. Audit #7 bumped `opened_at` on a same-second flip; a full close then a reopen in the same second still left the order live. `close_position` and `liquidate` now close the order (PDA `["trigger", position]`, checked on-chain) when it is passed, so an order cannot outlive the position it was set on.

---

## 2. Prediction Markets (`$PREDICT` pm-AMM + `flick_resolver`)

### 2.1 Dynamic pm-AMM — Moallemi & Robinson (2024) and Moallemi, Robinson, Zhu (AFT 2026)

- **Papers:**
  - C. Moallemi, D. Robinson, *"pm-AMM: A Uniform AMM for Prediction Markets"*, Paradigm (Nov 2024), [paradigm.xyz/2024/11/pm-amm](https://www.paradigm.xyz/2024/11/pm-amm).
  - C. Moallemi, D. Robinson, B. Zhu, *"Uniform-Loss Automated Market Making for Prediction Markets"*, AFT 2026, [doi:10.4230/LIPIcs.AFT.2026.14](https://doi.org/10.4230/LIPIcs.AFT.2026.14) ([arXiv:2607.17428](https://arxiv.org/abs/2607.17428)).
- **Why pm-AMM fits `flick`:** Every Flick prediction card has the shape *"will asset X be above strike K at expiry T?"* — a binary option on a log-price diffusion (Gaussian score dynamics, $P_t = \Phi(Z_t / (\sigma\sqrt{T-t}))$). Under this process:
  - Constant-product AMMs and LMSR suffer exploding relative LVR at extreme probabilities ($P \to 0$ or $1$) and near expiry ($t \to T$).
  - The **dynamic pm-AMM** maintains the invariant:
    $$(y - x)\,\Phi\!\left(\frac{y - x}{L_t}\right) + L_t\,\phi\!\left(\frac{y - x}{L_t}\right) - y = 0, \qquad L_t = L_0\sqrt{T - t}$$
    with pool value $V(P, t) = L_t\,\phi(\Phi^{-1}(P))$, yielding uniform LVR across all probabilities and constant expected LVR over time ($\mathbb{E}[\text{LVR}_t] = V_0 / (2T)$, terminal expected LP wealth $\mathbb{E}[W_T] = W_0 / 2$).
  - AFT 2026 proves that uniform LVR eliminates LP timing adverse selection across price states.
- **Our integration:** `flick` trades directly against the live MIT-licensed `$PREDICT` pm-AMM on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk@0.2.0` (`I80F48` fixed-point math, 2% USDC-leg swap fee, 1:1 solvency invariant). Live implied probability $P = \Phi((y - x) / (L_0\sqrt{T-t}))$ is decoded directly from on-chain Q48 reserves in `/api/feed`.
- **Trustless Pyth oracle resolution (`programs/flick_resolver`):** Solves `$PREDICT` pm-AMM's #1 documented limitation (centralized admin resolution). `flick_resolver::create_pyth_market` atomically creates a `$PREDICT` pm-AMM market with a 0-byte System-owned `market_authority` PDA (`["authority", market]`) as sole resolution authority — zero human key and zero front-running. At expiry, anyone calls `resolve_with_pyth`, which verifies the canonical Pyth Push Oracle shard-0 PDA (`publish_time >= expiry_ts`, `-5 <= age <= 30s`, `conf <= 1%`) and CPIs into `pm_amm::resolve_market`.
- **Simplification vs. paper:** Gaussian score dynamics assumes constant volatility $\sigma$ and zero jump risk; crypto prices can gap on macro events. We document this honestly in `docs/security.md`.

### 2.1b Price & Quote on the Accrued Curve (`apps/web`)

`$PREDICT` stores reserves as of the last accrual. As `L = L₀·√(T − t)` decays, the program scales them by `L_now / L_last` before a swap. The app does the same:

- **Probability:** `x' = x·L_now/L_last`, `y' = y·L_now/L_last`, `P = Φ((y' − x')/L_now) = Φ((y − x)/L_last)`.
- **Quote:** `estimateSwapOutput(x', y', L_now, stake × (1 − 2%), side)`, minus the user's slippage (default 1%, §2.1e), becomes the swap's `minOutput`.
- **Check:** on devnet the quote matched a simulated swap's output to 0.0004% (15 921 693 vs 15 921 630 micro-shares). Unscaled reserves overstated it by about 10%, which tripped `SlippageExceeded`.

### 2.1c Resolution Pinned to Expiry (upgrade)

`resolve_with_pyth` accepts a `PriceUpdateV2` owned by the Pyth receiver with `Full` verification, the market's feed, `conf ≤ 1%` and `publish_time ∈ [expiry_ts, expiry_ts + 2 s]`. Before, it accepted whatever the canonical feed held when someone called, up to 30 s later. That let the outcome drift with timing, a form of the timing manipulation surveyed by Eskandari et al. (2021, "SoK: Oracles from the Ground Truth to Market Manipulation", arXiv:2106.00667).

- **Choice limited:** a resolver can pick only among the genuine updates published in those 2 s (Pythnet publishes about every 400 ms).
- **Data always exists:** on 20 random historical seconds, Hermes returned an update at exactly the requested second.
- **Works any time after expiry:** `packages/program-tests/scripts/resolve-at-expiry.ts` posts the historical update and resolves in one batch; `/api/keeper` does the same for every expired market on each run.

### 2.1d Market Terms — Black & Scholes (1973)

`packages/program-tests/scripts/create-markets.ts` sets each market's terms from data rather than by hand, so cards open near a fair price and LPs are not picked off at the first swipe:

- **Strike** = spot rounded to a readable step (SOL $1, BTC $500, ETH $25), so every question opens close to a coin flip.
- **σ** = annualized stdev of 24 hourly Pyth log-returns (`× √(24·365)`).
- **Opening probability** = `Φ(d₂)`, `d₂ = (ln(S/K) − σ²τ/2) / (σ√τ)` with zero rates: the risk-neutral probability of finishing above `K` under the same log-normal diffusion pm-AMM assumes (§2.1). Clamped to 5–95%, written to pm-AMM as `initial_price_bps`.

### 2.1e Trade Settings (`apps/web`)

- **Speed is a priority fee.** Solana validators order transactions by fee per compute unit, so "fast" and "turbo" add `SetComputeUnitPrice` of 10k / 100k micro-lamports per CU. At the 1M CU a prediction buy requests, turbo costs at most 0.0001 SOL. Presets follow Jupiter's Fast / Turbo / Ultra pattern rather than a free-form fee field.
- **Slippage bounds the pm-AMM fill.** The quote on the accrued curve times `1 − slippage` becomes `minOutput`; past it the program rejects the swap instead of filling worse. Default 1%, choices 0.5 / 1 / 2 / 5%.

### 2.1f Sentiment Without Swap History (`apps/web`)

pm-AMM emits no swap events (its IDL has only `LZeroSuggestion`) and an RPC cannot read past account states, so a YES-price history cannot be rebuilt. Prediction cards therefore draw the asset's own 24h Pyth line, which is what moves the probability, and sentiment counts wallets holding a non-zero YES vs NO balance. Before any flick the bar is a neutral track reading "no flicks yet" rather than an invented split.

### 2.2 LMSR Fallback Reference (Not Active)

- **Papers:** R. Hanson (2007), *"Logarithmic Market Scoring Rules for Modular Combinatorial Information Aggregation"*, Journal of Prediction Markets 1(1); H. Berg & T. Proebsting (2009), *"Hanson's Automated Market Maker"*, Journal of Prediction Markets 3(1).
- **Status:** Evaluated as fallback only. Active engine is dynamic pm-AMM.

---

## 3. Identity, Feed and Cards (`apps/web`, 2026-12-07)

### 3.1 Passkey Wallet — WebAuthn Level 3 PRF; RFC 5869; Lyastani et al. (2020)

- **Problem.** The embedded wallet lived only in one browser's `localStorage`: clearing site data or switching phones lost it.
- **Design.** WebAuthn's `prf` extension (W3C WebAuthn Level 3, §10.1.4) has the authenticator evaluate an HMAC keyed by a secret bound to the credential over a salt we choose, returning 32 bytes that are stable for that passkey. HKDF-SHA-256 (Krawczyk, RFC 5869; salt `flick devnet wallet v1`, info `flick/solana-ed25519-seed`) turns them into an Ed25519 seed. Synced passkeys (iCloud Keychain, Google Password Manager) carry the credential, so every device derives the same wallet; no server stores anything.
- **Why passkeys.** Lyastani et al. (IEEE S&P 2020, "Is FIDO2 the Kingslayer of User Authentication?") found FIDO2 passwordless login more usable than passwords, with account loss and device switching as users' main worries; synced passkeys address exactly those.
- **Migration.** Securing an existing browser wallet derives the passkey wallet and sweeps all USDC (closing the token account) and SOL into it. Perp positions are PDAs keyed by owner and cannot move, so the switch waits until they are closed.
- **Limits.** PRF needs Safari 18 / iOS 18, Chrome 116+ or Android; older browsers keep the browser-only wallet. The derived key is cached in `localStorage` like before, so the passkey adds recovery and portability, not protection against code running on the page.
- **Verified** in Chromium with a CTAP 2.1 virtual authenticator with PRF: create → funds moved → sign out → sign in → same address.

### 3.2 Feed Order — Carbonell & Goldstein (1998); Ziegler et al. (2005); Li et al. (2010)

- **Problem.** The stack replayed the inventory in a fixed loop, so every lap looked the same.
- **Relevance per card:** unseen +1; seen penalized by `exp(−age/10 min)` unless it moved since (1% on a perp, 3 points on odds: +0.8); predictions closing within 6 h up to +0.6; odds between 35% and 65% +0.2; perps up to +0.5 for a 5% 24h move; assets the user holds +0.5.
- **Diversity:** Maximal Marginal Relevance (Carbonell & Goldstein, SIGIR 1998) picks each next card by `0.7·relevance − 0.3·similarity(previous)`, similarity 1 for the same asset and 0.3 for the same kind, the topic-diversification idea of Ziegler et al. (WWW 2005).
- **Exploration:** `+0.5·U(0,1)` per card per round, the epsilon-greedy device bandit news recommenders use (Li et al., WWW 2010), so repeat rounds vary.
- **Memory:** "seen" (time and the headline number) persists in `localStorage`, so returning users lead with what moved and each repeat says how much it moved.
- **Inventory:** prediction markets on seven Pyth assets (SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE), and the keeper keeps rolling markets stocked (daily 20:00 UTC for all, next 4-hour boundary for SOL/BTC/ETH) while its SOL allows. The feed refreshes every minute.

### 3.3 Cards — Pirolli & Card (1999); Few (2006); Tufte (2006)

- **Information scent** (Pirolli & Card, Psychological Review 1999): people keep foraging where cues promise value. A prediction card now shows the live price against the strike and the gap to it, the strike as a dashed line on the chart, a live countdown, and yes / no prices in cents; that is what decides a bet.
- **Range bar:** perps show the live price inside its 24h range as a hairline and a dot, the minimal form of Few's bullet graph (2006 spec), next to the word-sized sparkline (Tufte, *Beautiful Evidence*, 2006).
- **Context chips:** "moving" (|24h| ≥ 5%) and "closing soon" (< 3 h), plus your position and live PnL on the card and "since you looked" deltas. All muted; colour stays reserved for long / short and the one accent.

### 3.4 Skip Never Tints — axis intent

- An upward skip always drifts sideways, and the green / red tint followed `x` alone, so skips flashed long or short. The tint is now multiplied by horizontal intent, `clamp01((|x| − max(0, −y)) / (0.5·commit))`, the same axis locking UIScrollView's `directionalLockEnabled` does, and a committed skip exits straight up. Tested: a 60px and a 100px sideways drift on a skip show zero tint; a sideways swipe still reaches full tint.

### 3.5 Themes — WCAG 2.2; Piepenbrock et al. (2013)

- **What.** Settings → theme: **night** (default, the spec's palette), **sky** and **butter** (from the owner's reference screenshot: pastel sky blue with white cards and a bubblegum accent; the warm yellow of its message bubble), **paper** (neutral light) and **matcha** (deep green dark). No purple, no gradients.
- **How.** Every colour is a CSS variable (`app/globals.css`); a theme overrides them on `<html data-theme>`. An inline script in `<head>` (`THEME_BOOT_SCRIPT`, `lib/themes.ts`) applies the saved theme before first paint, so a light theme never flashes dark; `SettingsProvider` follows changes and retints `theme-color` for the iOS status bar. Accent buttons use a per-theme `on-accent` text colour.
- **Contrast**, WCAG 2.2 relative luminance on the card surface:

| theme | text | muted | long | short | on-accent |
| --- | --- | --- | --- | --- | --- |
| night | 16.9 | 5.4 | 8.1 | 4.9 | 10.8 |
| sky | 14.2 | 5.7 | 4.4 | 4.8 | 7.0 |
| butter | 15.0 | 6.0 | 5.2 | 5.3 | 7.4 |
| paper | 18.9 | 5.7 | 5.0 | 4.8 | 5.1 |
| matcha | 14.7 | 6.4 | 9.3 | 5.9 | 13.9 |

  Text and muted text clear 4.5:1 (SC 1.4.3); long / short / accent text clear 3:1 for UI and large text (SC 1.4.11) and mostly 4.5:1.
- **Why light themes.** Piepenbrock, Mayr, Mund & Buchner (Ergonomics 56(7), 2013) found positive polarity (dark text on light) improved proofreading and letter recognition for younger and older adults; dark stays the default for the trading-app feel and low light.

### 3.6 Real-World Events and Partner Data

- **Why events.** Information foraging (§3.3) applies to topics as much as to numbers: a feed of only crypto price thresholds is one "patch". Football and NBA fixtures add a second patch with its own scent (teams, highlights, kickoff), and MMR treats same-sport cards as similar (0.6) so they interleave with price markets rather than cluster.
- **Opening price.** "Will HOME beat AWAY?" opens at the long-run home-win share, about 45% in football where draws exist (Pollard & Pollard, *Journal of Sports Sciences* 23(4), 2005, on long-term home advantage) and about 58% in the NBA. pm-AMM's curve then moves with trading; World's price, when available, is a better prior and is shown on the card.
- **Settlement.** No sports oracle exists on Solana devnet, so the keeper is the pm-AMM authority and settles from TheSportsDB's final score: YES on a home win, NO on a draw or away win, nothing until a final score exists (postponed matches stay open). The card and size sheet say "by flick's keeper from the final score". The program cannot stop a dishonest keeper; requiring World's Chainlink-resolved result to agree is the planned mitigation once a World key exists.
- **Video.** The top card plays the latest official highlights of either team, muted and looped, through YouTube's embed. Only one video decodes at a time, the thumbnail sits underneath, and the iframe ignores touches so swipes are unaffected.
- **Partners** (full table in [partners.md](partners.md)): pm-AMM is the trading core; World and Phoenix are reference prices from mainnet venues (World's odds on sports cards, Phoenix's mark on perp cards); Solflare is where users can take the wallet.

### 3.7 Settings Layout — Kiger (1984); Larson & Czerwinski (CHI 1998); Nielsen (progressive disclosure)

- **Broad and shallow.** Kiger (*Int. J. Man-Machine Studies* 20, 1984) found menus with more choices per level and fewer levels were faster and less error-prone than deep ones; Larson & Czerwinski (CHI 1998) found the same for web link structures, with a cost for depth that outweighs the cost of breadth up to about a dozen items. flick's settings are one level deep with five entries.
- **Grouping by task.** The five entries sit in two groups: things a trader changes (appearance, trading) and things they read (network & status, learn, about & data), so the list scans as two chunks rather than five.
- **Progressive disclosure.** Each row shows its current values, so most visits end at the list; the page behind a row holds the controls (Nielsen Norman Group, "Progressive Disclosure", 2006).
- **One way back.** The sheet's header titles the page and its chevron steps back one level, so there is never more than one back control on screen.

### 3.8 Prices on Other Venues

- **Same question, several prices.** Each venue's price is the mid of its own book or curve. `bestGap` compares the cheapest YES with the cheapest NO across venues: if together they cost at least $0.97 for a guaranteed $1, the gap is shown. The 3¢ threshold sits above the 2% fee on flick's pm-AMM and Panta's similar fee, but spreads and slippage can still erase it, and flick is on devnet; so the card says "gap", not "arbitrage".
- **Matching.** Questions are matched by word overlap after lower-casing, stripping accents and dropping filler words ("will", "beat", "the"). The score is the share of the shorter question's words the other contains; World and Panta matches need 0.7 and the best one is used, Polymarket sports matches need every word of "will HOME win" plus the kickoff date, so unrelated markets are ignored.

### 3.9 Candles — Few (2006); WCAG 2.2 SC 1.4.1

- The market view uses candles because traders read open, high, low and close at a glance there; the card keeps the sparkline, which is enough to judge direction while swiping (Few, *Information Dashboard Design*, 2006, on matching chart density to the decision).
- Rising candles are hollow and falling ones filled, the standard charting convention, so direction does not rely on colour alone (WCAG 2.2 SC 1.4.1); the greyscale screenshot checks it.

### 3.10 Text Over Images — WCAG 2.2 SC 1.4.3; Moran (Nielsen Norman Group, 2015)

- **Why a scrim.** Text over a photograph has no fixed background, so its contrast depends on the pixels behind each letter. Nielsen Norman Group's guidance ("Ensure High Contrast for Text Over Images", Kate Moran, 2015) is to put a translucent dark layer (scrim) or gradient between image and text rather than rely on picking calm photos.
- **How dark.** We size the scrim for the worst case, a pure-white pixel. Blending 65% black over white in sRGB leaves 0.35, relative luminance ≈ 0.10. Against that, white text is 7.0:1, the muted grey `#dadade` 5.0:1, long `#86efac` 5.0:1, short `#fecaca` 4.8:1 and accent `#c7d7fe` 4.9:1, all above SC 1.4.3's 4.5:1 (computed with the WCAG relative-luminance formula). Real photos are darker than white, so real contrast is higher. The gradient deepens to 78% at the top and 90% at the bottom, where the question and the size control sit.
- **Why all cards, in every theme.** The owner asked for a TikTok-like feed: full-bleed media with text on it. Cards therefore switch to their own light-on-dark palette (`.media-card`) whatever the theme; the sheets behind them keep the theme.

### 3.11 Comparing Venues — Cleveland & McGill (1984)

- Where a question has no price history, the prediction view draws flick's price and each other venue's as bars from one common baseline. Cleveland & McGill (*JASA* 79(387), 1984) ranked position along a common scale as the most accurately read encoding, ahead of length alone, angle and area. Readers can then see a gap between venues before reading a number. The percentage is printed beside each bar too.

### 3.12 Desktop Input

- Trackpads send a burst of wheel events with momentum after the fingers lift. Treating each event as a swipe would skip several cards, so wheel deltas are summed (60 px skips) and further input is ignored until the stream has been quiet for 350 ms: one gesture, one card. `deltaMode` 1 (lines, classic mouse wheels) is scaled to pixels (W3C UI Events, `WheelEvent`). Horizontal scrolling never trades, because a trade should always be a deliberate drag, key or button.

---

## 4. Social Trading Experience (`apps/web`, 2026-12-07)

Every social mechanic in `flick` is built to amplify signal and accountability while actively countering the documented harms of retail social trading feeds (herding, disposition-effect contagion, leader risk-shifting, and attention-driven overtrading). The feed itself stays quiet (TikTok model: zero comments, likes, or extra chrome on the swipe stack); social depth lives inside sheets behind the card.

### 4.1 Private Follow & Transparent Open Book — Pelster & Hofmann (2018); Heimer (2016)

- **Papers:** M. Pelster & A. Hofmann, *"About the Fear of Reputational Loss: Social Trading and the Disposition Effect"*, *Journal of Banking & Finance* 94 (2018); R. Heimer, *"Peer Pressure: Social Interaction and the Disposition Effect"*, *Review of Financial Studies* 29(11) (2016).
- **Finding:** Traders with visible follower counts hold losing positions significantly longer out of reputational fear, and social observation amplifies the disposition effect in peers.
- **Our design (`components/trader-sheet.tsx`, `hooks/use-following.ts`):** Following a wallet is strictly **private** (`localStorage` `flick_following_v1`, never exposed as a public follower count). Tapping any wallet in Holders, Feed, Takes, or Leaderboard opens `TraderSheet` showing **all** open positions (winners and losers side by side) plus average leverage — never cherry-picked highlights.

### 4.2 Anti-Herd Mirror / Fade — Apesteguia, Oechssler & Weidenholzer (2020); Barber et al. (2022)

- **Papers:** J. Apesteguia, J. Oechssler, S. Weidenholzer, *"Copy Trading"*, *Management Science* 66(12) (2020); B. Barber, X. Huang, T. Odean, C. Schwarz, *"Attention-Induced Trading and Returns: Evidence from Robinhood Users"*, *Journal of Finance* 77(6) (2022).
- **Finding:** Blind one-click copy-trading induces excessive risk-taking among leaders and herds followers into adverse entry prices; attention-grabbing rankings trigger negative-alpha chasing.
- **Our design (`components/size-sheet.tsx`, `components/trader-sheet.tsx`, `components/takes-tab.tsx`):** Every live position or take offers **both** `Mirror` and `Fade` equally. Neither executes blindly: both open `SizeSheet` at the follower's own chosen size and leverage, displaying the leader's entry context transparently so the user consciously prices the entry gap.

### 4.3 Skill-First Scoring & Bayesian-Shrunk Brier — Brier (1950); Mellers & Tetlock (2014/2015)

- **Papers:** G. W. Brier, *"Verification of Forecasts Expressed in Terms of Probability"*, *Monthly Weather Review* 78(1) (1950); B. Mellers et al., *"Identifying and Cultivating Superforecasters as a Method of Improving Probabilistic Predictions"*, *Perspectives on Psychological Science* 10(3) (2015).
- **Our design (`lib/social.ts`, `app/api/leaderboard/route.ts`, `app/api/trader/route.ts`):** Forecasters are ranked by **Bayesian-shrunk Brier Score** with $m = 3$ pseudo-observations at the $0.25$ coin-flip prior:
  $$\text{Brier}_{\text{shrunk}} = \frac{\sum_{i=1}^{N} (p_i - o_i)^2 + 3 \cdot 0.25}{N + 3}$$
  This remains a strictly proper scoring rule while preventing 1-bet luck from topping the board. Perp traders are ranked by **leverage-adjusted open ROI** (`avgROI / sqrt(avgLeverage)`), never raw dollar PnL or follower count.

### 4.4 Blind Mode & Post-Swipe Crowd Contrast — Bikhchandani et al. (1992); Dursun et al. (2026)

- **Papers:** S. Bikhchandani, D. Hirshleifer, I. Welch, *"A Theory of Fads, Fashion, Custom, and Cultural Change as Informational Cascades"*, *JPE* 100(5) (1992); A. Dursun et al. (2026) on crowd-split framing.
- **Our design (`components/settings-provider.tsx`, `components/sentiment-bar.tsx`, `hooks/use-trader.ts`):** `Settings → Trading → blind mode` hides the card's crowd split before swiping so traders form independent views without informational cascades. After committing a trade, the confirmed toast reveals crowd alignment (`"faded 68% short"` / `"with 72% crowd"`).

### 4.5 100% On-Chain Skin-in-the-Game Takes & Call Receipts (`lib/social.ts`, `app/api/og/route.tsx`)

- **Zero-DB On-Chain Takes:** Holders with an active position on a perp or prediction market can post a 140-character thesis directly to Solana with zero external database. Takes attached to a trade in `ConfirmSheet` ride inside the trade transaction as a signer-only **SPL Memo v2** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) instruction; standalone holder takes use **SPL Memo v1** (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`) with `marketKey` read-only (because Memo v2 requires every passed account to sign). `getSignaturesForAddress(marketKey)` indexes both right alongside swaps and opens, stamped with live verified position status (or `exited` once closed).
- **Deep-Linked Call Receipts:** Sharing any market or open position generates `/?card=<id>&title=...&side=...&ref=...` backed by an Edge `1200×630` OpenGraph PNG card (`/api/og`). Opening a shared link pins that exact card to slot 0 of `CardStack` with a subtle referrer chip (and `?include=<pda>` allows immediate direct-link trading on pending Mode B community markets).

---

## 5. Apple HIG Visual Craft, Decluttered Cards & Discoverable UX (`apps/web`, 2026-12-07)

Following an audit against Apple Human Interface Guidelines (iOS 18–27 / Liquid Glass, Apple Stocks, Apple Wallet) and Don Norman / NN/g discoverability principles, the interface was upgraded across four core axes:

- **4-Tier Luminance Elevation & Concentric Geometry (`app/globals.css`):** Replaced flat uniform `1px` wireframe borders with Apple dark-mode elevation tiers (`#000000` canvas → `#141416` elevated surface → `#1E1E22` inset grouped containers → `rgba(255,255,255,0.08)` fills) plus directional top-edge specular rim highlights. All nested surfaces follow mathematical concentricity (`30px` card / `34px` sheet → `20px` inset group → `14px` tile → capsules).
- **Decluttered 5-Layer Theme-Native Cards (`components/feed-card.tsx`, `components/card-backdrop.tsx`):** Every card honors all 5 themes (`night`, `sky`, `butter`, `paper`, `matcha`) with strictly 5 layers: (1) quiet top row (`category` chip + countdown/position), (2) title with quiet `›` signifier, (3) focal visual — framed `16:9` (`18px`-radius) control-free YouTube highlights (`1.75×` overscan, server-verified embeddable via oEmbed) or World/Polymarket/Panta photo window, or smooth Catmull-Rom Bezier Apple Stocks sparkline with vertical area gradient, (4) hero number + 1 calm context line, and (5) sentiment bar + single `$10 · 5x ⌄` size pill.
- **Calm Apple Stocks Detail Sheets (`components/market-sheet.tsx`, `components/prediction-sheet.tsx`):** Smooth area line chart by default (optional candles toggle on perps), 3 focused tabs (`Overview`, `Takes`, `Holders`), cohesive tinted bottom execution pills, and zero neon glow or gutter clutter.
- **Zero Hidden Navigation & Safe Execution (`components/top-bar.tsx`, `components/confirm-sheet.tsx`):**
  - `TopBar` shows Apple Wallet-style circular **`+`** (Create Market), live **USDC Balance** (direct to Wallet), and **Positions** as 1-tap Liquid Glass pills, with **Leaderboard** and **Settings** in the bottom-right of `PositionsSheet`.
  - A unified **Thumb-Zone Action Dock** (`Short · Skip · Long` / `No · Skip · Yes` with live cents) renders on both mobile and desktop alongside 120fps swipe physics.
  - **Browse first + Confirmation Gate / Instant Mode:** Visitors browse immediately with zero welcome wall (SWR edge-cached `/api/feed` + saved `localStorage` feed); every trade raises `ConfirmSheet` by default (showing stake at risk, payout/liquidation, and optional on-chain take) with an `instant` toggle in Settings for one-flick execution.
- **Native Sheet Chrome & Dynamic Island Toasts (`components/sheet.tsx`, `components/toast.tsx`, `components/wallet-view.tsx`):** Standardized `SheetHeader` with circular frosted `×` close controls, spring-animated `layoutId` Apple Segmented Controls, matte Titanium wallet balance card, and floating frosted glass pill toasts.

---

## 6. User-Created Markets & Why `$PREDICT` pm-AMM (`apps/web`, 2026-12-07)

- **Why Dynamic pm-AMM (`L_t = L_0 √(T − t)`) over CLOB, LMSR, CPMM, or Parimutuel (Moallemi & Robinson 2024):**
  - **Instant liquidity for long-tail & user-created markets:** CLOBs fail on brand-new questions with zero market makers; pm-AMM quotes continuous two-sided YES/NO prices and early **Sell** (`yesToUsdc` / `noToUsdc`) immediately from `$25` seed liquidity.
  - **Constant expected LVR across expiry:** Static `x·y = k` CPMMs expose LPs to unbounded adverse selection as binary shares converge to `$0`/`$1`. Decaying `L_t` proportionally to `√(T − t)` matches the diffusion scaling of terminal binary volatility, keeping expected LVR constant over time.
  - **Permissionless LP & native creator economics:** Unlike LMSR (subsidized loss) or parimutuel (locked until expiry, no mid-market exit), pm-AMM splits its 2% swap fee 50/50 between `PROTOCOL_DAO` and `market.authority`'s `creator_usdc` ATA — paying custom market creators **1% of every trade natively on-chain**.
- **Two-Tier Market Creation with Zero-DB On-Chain Moderation (`components/create-market-sheet.tsx`, `lib/community-markets.ts`):**
  - **Mode A (Price Target — Trustless Pyth):** Permissionless `flick_resolver::create_pyth_market` + live Black-Scholes `Φ(d₂)` preview (`/api/propose-terms`). Because Pyth settles trustlessly at expiry with zero human key, Mode A markets join the public feed automatically.
  - **Mode B (Custom Question — Creator-Settled):** Direct `$PREDICT` pm-AMM `initializeMarket` in the disjoint `5_000_000_000..5_999_999_999` namespace. Immediately tradable via direct Call Receipt links (`/?card=prediction-<pda>`) while held from the global public feed until `/admin` reviews eligibility and signs a signer-only SPL Memo v2 approval (`flick:approve:v1:<marketPda>:1|0`). Verifying the keeper signature on-chain keeps moderation 100% database-free and tamper-proof.



