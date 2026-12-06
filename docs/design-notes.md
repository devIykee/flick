# Design Notes & Mathematical Foundations

Every mechanism in `flick` is grounded in peer-reviewed or published market-microstructure literature. All on-chain arithmetic uses checked fixed-point integers (`u128`/`i128` in `flick_perps`, `I80F48` in `$PREDICT` pm-AMM) with zero floating-point operations.

---

## 1. Perpetual Futures (`programs/flick_perps`)

### 1.1 Funding Rate — Ackerer, Hugonnier, Jermann (2026)

- **Paper:** D. Ackerer, J. Hugonnier, U. Jermann, *"Perpetual Futures Pricing"*, Mathematical Finance (2026), [arXiv:2310.11771](https://arxiv.org/abs/2310.11771).
- **Model:** Continuous/periodic funding paid from longs to shorts when the perpetual trades above spot:
  $$\text{funding}(t) = \kappa \cdot (P_{\text{perp}} - P_{\text{index}})$$
- **Our implementation (`math.rs`):**
  - Virtual mark price is skewed by pool open-interest imbalance:
    $$P_{\text{perp}} = P_{\text{index}} \cdot \left(1 + \operatorname{clamp}\left(\frac{\text{OI}_{\text{long}} - \text{OI}_{\text{short}}}{\text{skew\_scale}},\ -5\%,\ +5\%\right)\right)$$
  - Funding intensity: $\kappa = 125\text{ bps/hr} = 0.0125\text{ hr}^{-1}$ (`kappa_bps_per_hour = 125`), accrued continuously on every instruction (`open_position`, `close_position`, `liquidate`, `accrue_funding`) normalized to a **1-hour funding interval** (`FUNDING_INTERVAL_SECS = 3600`).
  - Hourly funding rate is capped at $\pm 50\text{ bps/hr}$ (`MAX_FUNDING_RATE_BPS_PER_HOUR = 50`).
  - Example: at $+1\%$ mark-index premium, hourly funding is $0.0125 \times 1\% = 0.0125\%\text{/hr}$ ($1.25\text{ bps/hr}$), paid long $\to$ short.
- **Simplification vs. paper:** Ackerer et al. derive no-arbitrage equilibrium prices with an exogenous interest rate and continuous order-book price discovery. Because `flick_perps` uses a shared liquidity pool rather than an order book, we replace order-book mid-price with an OI-skewed virtual mark price and assume $r = 0$ over short mobile trading horizons.

### 1.2 Anchoring & Deviation Bounds — He, Manela, Ross, von Wachter (2022/2026)

- **Paper:** S. He, A. Manela, O. Ross, V. von Wachter, *"Fundamentals of Perpetual Futures"*, [arXiv:2212.06888](https://arxiv.org/abs/2212.06888).
- **Relevance:** Proves funding anchors perp prices to spot within trading-cost arbitrage bounds, and documents that real crypto perps deviate from parity during directional demand spikes.
- **Our implementation:** Our $\pm 5\%$ mark-skew clamp (`MAX_SKEW_BPS = 500`) and $\pm 50\text{ bps/hr}$ funding cap bound deviations during imbalanced devnet bursts while preserving strong mean-reversion incentives for opposing swipes.

### 1.3 Shared-Pool Risk & OI Caps — Milionis et al. (2022/2026)

- **Paper:** J. Milionis, C. C. Moallemi, T. Roughgarden, A. L. Zhang, *"Automated Market Making and Loss-Versus-Rebalancing"*, [arXiv:2208.06046](https://arxiv.org/abs/2208.06046).
- **Relevance:** Shows that passive pool LPs suffer continuous adverse selection (LVR) whenever quoted prices lag external spot.
- **Our implementation:**
  1. **Hard per-market OI cap:** `long_oi <= TVL * max_oi_bps_of_tvl / 10_000` (default `5000` bps = 50% of pool TVL per side), preventing any single market from draining the shared vault.
  2. **Pyth freshness & confidence gate:** Rejects any oracle price older than `30s` or with `conf / price > 1%`, eliminating stale-price arbitrage.
  3. **Trading fee:** `10 bps` (`0.10%`) on open and close, rounded UP into pool TVL to offset residual LVR.
- **Simplification vs. paper:** We bound pool exposure with static per-side OI caps rather than dynamic volatility-indexed spread widening.

### 1.4 Liquidation Math (Worked Example)

- **Parameters:** `MAX_LEVERAGE = 10`, `maintenance_margin_bps = 500` (5% of notional), `liquidation_reward_bps = 50` (0.5% of notional).
- **Condition:** Position is permissionlessly liquidatable when:
  $$\text{equity} = \text{collateral} + \text{PnL} - \text{funding\_owed} < \text{size\_notional} \times \frac{\text{maintenance\_margin\_bps}}{10{,}000}$$
- **Entry liquidation price formula (before accrued funding):**
  - Long: $P_{\text{liq}} = P_{\text{entry}} \cdot \left(1 - \left(\frac{1}{L} - \text{MM}\right)\right)$ (rounded UP)
  - Short: $P_{\text{liq}} = P_{\text{entry}} \cdot \left(1 + \left(\frac{1}{L} - \text{MM}\right)\right)$ (rounded DOWN)
- **Worked example:** Trader swipes Long `SOL` at $P_{\text{entry}} = \$200.00$ with $\$10$ collateral at $5\times$ leverage ($\text{notional} = \$50$, ignoring 5¢ open fee for clarity):
  - Initial margin $= 1/5 = 20\%$; maintenance margin $= 5\%$; buffer $= 15\%$.
  - $P_{\text{liq, long}} = \$200 \times (1 - 0.15) = \$170.00$.
  - At $\$170.00$, $\text{PnL} = \$50 \times (-30/200) = -\$7.50$, leaving $\text{equity} = \$2.50 = 5\% \times \$50$. Any tick below $\$170.00$ triggers permissionless liquidation.
  - Liquidator receives $\min(0.5\% \times \$50, \text{equity}) = \$0.25$; remaining collateral absorbs into the pool vault.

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

---

## 2. Prediction Markets (`$PREDICT` pm-AMM + `flick_resolver`)

### 2.1 Dynamic pm-AMM — Moallemi & Robinson (2024) and Moallemi, Robinson, Zhu (AFT 2026)

- **Papers:**
  - C. Moallemi, D. Robinson, *"pm-AMM: A Uniform AMM for Prediction Markets"*, Paradigm (Nov 2024), [paradigm.xyz/2024/11/pm-amm](https://www.paradigm.xyz/2024/11/pm-amm).
  - C. Moallemi, D. Robinson, B. Zhu, *"Uniform-Loss Automated Market Making for Prediction Markets"*, AFT 2026, [doi:10.4230/LIPIcs.AFT.2026.14](https://doi.org/10.4230/LIPIcs.AFT.2026.14) ([arXiv:2607.17428](https://arxiv.org/abs/2607.17428)).
- **Why pm-AMM fits `flick`:** Every Flick prediction card has the shape *"will asset X be above strike K at expiry T?"* — literally a binary option on a log-price diffusion (Gaussian score dynamics, $P_t = \Phi(Z_t / (\sigma\sqrt{T-t}))$). Under this process:
  - Constant-product AMMs and LMSR suffer exploding relative LVR at extreme probabilities ($P \to 0$ or $1$) and near expiry ($t \to T$).
  - The **dynamic pm-AMM** maintains the invariant:
    $$(y - x)\,\Phi\!\left(\frac{y - x}{L_t}\right) + L_t\,\phi\!\left(\frac{y - x}{L_t}\right) - y = 0, \qquad L_t = L_0\sqrt{T - t}$$
    with pool value $V(P, t) = L_t\,\phi(\Phi^{-1}(P))$, yielding uniform LVR across all probabilities and constant expected LVR over time ($\mathbb{E}[\text{LVR}_t] = V_0 / (2T)$, terminal expected LP wealth $\mathbb{E}[W_T] = W_0 / 2$).
  - AFT 2026 further proves that uniform LVR eliminates LP timing adverse selection across price states.
- **Our integration:** Rather than re-implementing pm-AMM from scratch, `flick` integrates directly against the audited-by-test-suite MIT-licensed `$PREDICT` pm-AMM deployed on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk@0.2.0` (`I80F48` fixed-point math, 2% USDC-leg swap fee, 1:1 solvency invariant).
- **Oracle resolution upgrade (`programs/flick_resolver`):** The base `$PREDICT` pm-AMM uses an admin `authority` for `resolve_market`. `flick_resolver` replaces centralized resolution with a permissionless PDA `authority` that verifies Pyth `PriceUpdateV2` (`age <= 30s`, `conf / price <= 1%`) at `now >= expiry_ts` and CPIs into `pm_amm::resolve_market`.
- **Simplification vs. paper:** Gaussian score dynamics assumes constant volatility $\sigma$ and zero jump risk; crypto prices can gap on macro events. We accept this model limitation and document it in `docs/security.md`.

### 2.2 LMSR Fallback Reference (Not Active)

- **Papers:** R. Hanson (2007), *"Logarithmic Market Scoring Rules for Modular Combinatorial Information Aggregation"*, Journal of Prediction Markets 1(1); H. Berg & T. Proebsting (2009), *"Hanson's Automated Market Maker"*, Journal of Prediction Markets 3(1).
- **Status:** Evaluated as fallback only. Active engine is dynamic pm-AMM.
