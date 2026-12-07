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
- **Order lifetime (pending redeploy).** `position_opened_at` voids an order across reopens, but `unix_timestamp` has one-second resolution. Audit #7 bumped `opened_at` on a same-second flip; a full close then a reopen in the same second still left the order live. `close_position` and `liquidate` now close the order (PDA `["trigger", position]`, checked on-chain) when it is passed, so an order cannot outlive the position it was set on.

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
- **Quote:** `estimateSwapOutput(x', y', L_now, stake × (1 − 2%), side)`, minus 1% slippage, becomes the swap's `minOutput`.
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

### 2.1f Trade Settings (`apps/web`)

- **Speed is a priority fee.** Solana validators order transactions by fee per compute unit, so "fast" and "turbo" add `SetComputeUnitPrice` of 10k / 100k micro-lamports per CU. At the 1M CU a prediction buy requests, turbo costs at most 0.0001 SOL. Presets follow Jupiter's Fast / Turbo / Ultra pattern rather than a free-form fee field.
- **Slippage bounds the pm-AMM fill.** The quote on the accrued curve times `1 − slippage` becomes `minOutput`; past it the program rejects the swap instead of filling worse. Default 1%, choices 0.5 / 1 / 2 / 5%.

### 2.1e Sentiment Without Swap History (`apps/web`)

pm-AMM emits no swap events (its IDL has only `LZeroSuggestion`) and an RPC cannot read past account states, so a YES-price history cannot be rebuilt. Prediction cards therefore draw the asset's own 24h Pyth line, which is what moves the probability, and sentiment counts wallets holding a non-zero YES vs NO balance. Before any flick the bar is a neutral track reading "no flicks yet" rather than an invented split.

### 2.2 LMSR Fallback Reference (Not Active)

- **Papers:** R. Hanson (2007), *"Logarithmic Market Scoring Rules for Modular Combinatorial Information Aggregation"*, Journal of Prediction Markets 1(1); H. Berg & T. Proebsting (2009), *"Hanson's Automated Market Maker"*, Journal of Prediction Markets 3(1).
- **Status:** Evaluated as fallback only. Active engine is dynamic pm-AMM.
