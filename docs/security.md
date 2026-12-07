# Security, Threat Model & Audit Log

## Audit Status

- **External Audit:** None yet. Neither `flick_perps` nor `flick_resolver` has undergone a third-party audit; both are Solana devnet deployments using test collateral (`8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj`).
- **Internal Adversarial Audits:** 10 internal security passes completed during the hackathon (24 findings identified, fixed, tested and deployed on devnet — full log below), plus threat reviews of the program upgrade and of the web / operator surfaces added on 2026-12-07.
- **Underlying `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`):** MIT-licensed open-source program validated by 216+ Rust/TS/Python reference tests (52/52 Rust math unit tests re-verified locally), no third-party external audit.

---

## Trust Assumptions & Privilege Separation

| Role | Address (Devnet) | Capabilities | Restrictions |
| --- | --- | --- | --- |
| **`flick_perps` Pool Admin & Upgrade Authority** | `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2` | `create_market`, `set_market_paused`, program upgrades | **Cannot** withdraw trader collateral or LP vault funds (vault transfers occur exclusively in `close_position` to `position.owner` and `liquidate` to `liquidator`). Never stored in web/Vercel env. |
| **Dedicated Faucet Mint Authority** | `734ArKwPVRBfVZn1g513hrKPgagTUepmT6XBg9XWvGRH` | SPL `MintTokens` on devnet mock USDC (`8Z4XUC...cNiBj`) + gas SOL stipend (`0.05 SOL`) | Zero program upgrade authority; zero `flick_perps` admin authority. Rate-limited on-chain (`< 0.02 SOL` / `< $100 USDC`), fixed `$500` mint. |
| **`flick_resolver` Market Authority** | Per-market 0-byte PDA `["authority", pm_amm_market]` | Sole resolution authority on `$PREDICT` pm-AMM markets created via `create_pyth_market` | **Zero human key.** Immutable `(pyth_feed_id, strike_price, expiry_ts)`; anyone can trigger `resolve_with_pyth` at expiry. |
| **`$PREDICT` pm-AMM Upgrade Authority** | Controlled by `$PREDICT` / Spark team | Program upgrades on devnet/mainnet | External dependency disclosed in `docs/hackathon.md`. |

---

## Oracle Security (`Pyth Solana Receiver` + `Pyth Push Oracle`)

Both `flick_perps` and `flick_resolver` enforce **7 layered checks** on every oracle read:
1. **Canonical PDA Pinning (Anti-Replay):** Account key must equal `PDA([0u16, feed_id], pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT)`. Prevents attackers from spinning up custom `PriceUpdateV2` accounts loaded with 29-second-old stale Wormhole VAAs.
2. **Program Owner Check (Anti-Forgery):** Account owner must equal `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`.
3. **Discriminator & Verification Level:** Exact `PriceUpdateV2` 8-byte Anchor discriminator + `VerificationLevel::Full` (`byte 40 == 1`); rejects `Partial`.
4. **Feed ID Match:** Embedded 32-byte `feed_id` must match the market's configured feed ID.
5. **Bounded Freshness:** `-5 <= (now - publish_time) <= 30` seconds (rejects both stale prices `> 30s` and future-skewed timestamps).
6. **Confidence Width Gate:** `conf * 10_000 <= price * 100` (`conf / price <= 1%`).
7. **Post-Expiry Resolution Gate (`flick_resolver`):** `publish_time >= config.expiry_ts`, blocking pre-expiry stale-tick resolution.

---

## Adversarial Audit Log (Passes #1–#10 — All Fixed & Verified Live)

| # | Pass | Severity | Component | Vulnerability | Fix & Verification |
| --- | :---: | :---: | --- | --- | --- |
| 1 | #1 | **Critical** | `flick_perps` | **Self-skew round-trip vault drain:** Opening at pre-open OI and closing at pre-close OI allowed risk-free `+4.8%` profit on constant spot. | Replaced with post-trade skew (Pass #1), then upgraded to pure index + confidence-band execution (Pass #6). Unit test `round_trip_self_skew_is_never_profitable`. |
| 2 | #1 | Medium | `flick_perps` / `flick_resolver` | **Future clock-skew acceptance:** `now - publish_time` allowed negative ages (`publish_time >> now`). | Rejected `age < -5` in both programs (`29709cb`, `36a9cc9`). |
| 3 | #1 | Medium | `/api/faucet` | **Unbounded SOL/USDC faucet drain:** Repeated calls drained deployer SOL (`0.05 SOL` each). | Added on-chain balance gates (`< 0.02 SOL`, `< $100 USDC`) (`29709cb`). |
| 4 | #2 | **High** | `apps/web/src/lib/flick.ts` | **Missing YES/NO ATAs on fresh wallets:** First prediction swipe reverted with `AccountNotInitialized`. | Prepended `createAssociatedTokenAccountIdempotentInstruction` for both YES and NO mints (`36a9cc9`). |
| 5 | #2 | **High** | `apps/web/src/lib/flick.ts` | **`yesMint`/`noMint` tuple destructuring crash:** `@pm-amm/sdk` returns `PublicKey`, not `[PublicKey, bump]`. | Fixed direct `PublicKey` return usage (`36a9cc9`). |
| 6 | #2 | **High** | `apps/web/src/lib/flick.ts` | **BPF Compute Unit exhaustion (`400k CU`):** 2 ATA creations + pm-AMM Newton math exceeded `371k` remaining CU. | Raised `PM_AMM_COMPUTE_UNITS` to `1_000_000` CU; verified live on brand-new auto-wallets (`36a9cc9`). |
| 7 | #2 | Medium | `/api/feed` | **Static 50% prediction probability:** Prediction cards did not reflect live pm-AMM reserves. | Implemented exact `P = Phi((y - x) / (L_0 * sqrt(T - t)))` from on-chain Q48 reserves (`36a9cc9`). |
| 8 | #3 | **Critical** | `flick_perps` | **Winning trader close DoS on pool exhaustion:** `require!(new_tvl >= 0)` bricked `close_position` if pool TVL couldn't cover full profit, trapping trader's own collateral. | Capped payout at `position.collateral + pool.total_liquidity` so winners always exit without touching other traders' margin (`4e9be94`). |
| 9 | #3 | **High** | `flick_perps` | **Effective leverage exceeded 10x (`10.1x`):** `size_notional` was computed from gross collateral before open fee, misaligning actual vs displayed liquidation price. | Deduct `open_fee` first, then `size_notional = net_collateral * leverage` (`4e9be94`). |
| 10 | #3 | **High** | `WalletProvider.tsx` | **Rapid-swipe tx collision:** Parallel swipes mutated the same `feePayer`/ATA concurrently causing `AccountInUse` failures. | Serialized `signAndSend` via FIFO promise queue while keeping UI non-blocking (`4e9be94`). |
| 11 | #3 | Medium | `apps/web/src/lib/flick.ts` | **Missing Positions Sheet read/claim wiring:** No helper to read open perp PDAs or claim resolved winnings. | Added `fetchOpenPerpPositions` and `claimPredictionWinnings` (`4e9be94`). |
| 12 | #3 | Medium | `/api/feed` | **Static perp sentiment:** Feed did not read on-chain swipe counters. | Batch-reads `flick_perps::Market` `long_count`/`short_count` PDAs (`4e9be94`). |
| 13 | #4 | Medium | `flick_perps` | **Skew-hunting liquidations:** Evaluating liquidation PnL on OI-skewed mark price allowed attackers to push skew and force-liquidate healthy traders. | Switched `liquidate` to pure Pyth index price (`5ed3e7c`). |
| 14 | #4 | Low | `flick_perps` | **Unbounded liquidator reward invariant:** `reward` lacked explicit `.min(position.collateral)` cap. | Added `.min(position.collateral)` self-enforcing cap (`5ed3e7c`). |
| 15 | #4 | Medium | `apps/web/src/lib/flick.ts` | **Missing prediction position reader:** Positions Sheet lacked live YES/NO holdings & claimability fetch. | Added `fetchOpenPredictionPositions` (`5ed3e7c`). |
| 16 | #5 | **Critical** | `flick_resolver` | **Unownable pm-AMM authority + `register_market` front-running:** `$PREDICT` pm-AMM `initialize_market` requires `authority: Signer + Writable` (rent payer) and has no `transfer_authority`; standalone `register_market` was front-runnable with arbitrary strike price. | Replaced with atomic `create_pyth_market` using a 0-byte System-owned `market_authority` PDA (`["authority", market]`) that pays/refunds rent via CPI and binds `ResolverConfig` in one instruction. Proved live on devnet (`3afa5bd`). |
| 17 | #5 | **High** | `flick_perps` | **Missing `set_market_paused`, vault self-transfer desync, unary `-num`:** Admin lacked documented pause instruction; passing `vault` as `liquidator_token` desynced `total_liquidity`. | Added `set_market_paused`, `token_account != vault`, `position.market == market`, and `checked_neg()` (`3afa5bd`). |
| 18 | #5 | **High** | `WalletProvider.tsx` / `/api/faucet` / `/api/feed` | **iOS Safari WS confirmation hang + Private Browsing crash + caller `$10k` faucet mint + Vercel CDN stale cache & wrong prediction symbol mapping.** | Switched to 400ms HTTP `getSignatureStatuses` polling, wrapped `localStorage.setItem`, locked public faucet to fixed `$500` + 400 validation, added `force-dynamic` + `no-store` + deterministic symbol/oracle matching (`3afa5bd`). |
| 19 | #6 | **Critical** | `flick_perps` / `flick_resolver` | **29s stale-VAA oracle replay & pre-expiry resolution replay:** Attacker could post a 29s-old Wormhole VAA to a custom `PriceUpdateV2` account for time-travel perp arb or pre-expiry prediction resolution. | Pinned both programs to Pyth's canonical Push Oracle shard-0 PDA (monotonic on-chain) and enforced `publish_time >= config.expiry_ts` in `flick_resolver` (`e674a3e`). |
| 20 | #6 | **Critical** | `flick_perps` | **Sandwich front-running + Pyth confidence-band LVR + dust position spam:** Skew-priced execution let attackers sandwich trader swipes; midpoint pricing exposed up to 1% conf LVR; `collateral = 1` allowed dust spam. | Moved execution to `pyth.price ± pyth.conf` adverse confidence-band pricing (zero sandwiching, zero conf LVR), kept OI-skewed `P_perp` for Ackerer funding, enforced `MIN_COLLATERAL = $1`, and isolated faucet mint authority to `734ArK...vGRH` (`e674a3e`, `24094a5`). |
| 21 | #7 | **High** | `flick_perps` | **Same-second flip stale `TriggerOrder` hijack, underwater same-side add, & partial-close dust:** Flipping within the same `unix_timestamp` second preserved `opened_at`, letting an old opposite-side trigger close the new position; same-side adds didn't check `combined_equity > mm`; partial closes could leave `< $1` dust. | Strictly advanced `opened_at = now.max(prev + 1)` on flip, enforced `combined_equity > mm` on same-side add, and enforced `collateral >= MIN_COLLATERAL` on partial-close remainder (`c4659f0`; deployed live on devnet `3YqjNx...AoE1D`). |
| 22 | #8 | **High** | `/api/push-prices` / `/api/keeper` / `flick_perps` | **Concurrent `Response` stream reuse crash, offline TP/SL starvation on stale devnet Pyth feeds, unbounded resolution griefing, & undeployed `close_trailing_trigger`:** Returning a shared `Promise<Response>` crashed concurrent callers (`Body has already been used`); `/api/keeper` skipped all TP/SL orders when devnet Pyth was stale while users were offline; `/api/keeper` looped over arbitrary `ResolverConfig` feeds without cap; `flick_perps` `close_trailing_trigger` (`f598188`) was not yet deployed on devnet. | Extracted the shared plain-data `pushPrices()` helper (`apps/web/src/lib/price-push.ts`), refreshed stale Pyth prices before offline TP/SL execution and capped resolutions to listed feeds (`MAX_RESOLUTIONS_PER_RUN = 5`, both in `apps/web/src/lib/keeper-jobs.ts`), hardened `CRON_SECRET` / `ADMIN_SECRET` with `timingSafeEqual` (`apps/web/src/lib/admin-auth.ts`), and redeployed `flick_perps` live on devnet (`34osju...MAHQR7`). |
| 23 | #9 | **Critical** | `use-passkey.ts` / `passkey.ts` / `market-admin.ts` / `sports.ts` / `keeper-jobs.ts` / `/api/admin/action` / `world.ts` | **Passkey switch orphaning open positions & pre-sweep storage loss, weekend `sigma=0` Black-Scholes `NaN` crash, `NaN` sports score false-`NO` resolution, unpadded `atob` base64url, unbounded sports keeper loop, & admin input validation:** Switching to a passkey bypassed the `openPositions > 0` guard when `hasFunds === false` and swept funds before verifying `localStorage` writability; flat weekend equity/gold feeds produced `0/0 = NaN` crashing rolling market creation; non-numeric TheSportsDB scores resolved markets as `NO` (`NaN > NaN === false`); unpadded base64url failed strict `atob`. | Enforced `openPositions === 0` unconditionally and probed `localStorage` before `sweepWallet`; floored `sigma` & guarded `NaN` in `proposeTerms`; required non-negative integer scores & `https://` badges in `sports.ts`; padded base64url in `passkey.ts`; capped `resolveSportsMarkets` to `MAX_RESOLUTIONS_PER_RUN`; added finite/pubkey checks + `no-store` to `/api/admin/action`; guarded empty team names in `world.ts`. |
| 24 | #10 | **High** | `keeper-jobs.ts` / `/api/market` / `/api/candles` / `/api/history` / `market-activity.ts` / `external-markets.ts` | **Keeper ATA rent-drain griefing, `/api/market?pm=` concurrent RPC fan-out DoS, unbounded trade cache leak, `Number(null)===0` missing-id bypass, prototype-key bypass in `/api/candles`, & unvalidated Polymarket image/slug URLs:** `ensureCreatorFeeAccounts` paid `0.002 SOL` ATA rent for any third-party pm-AMM market authority (closeable by attacker to steal rent) without a SOL reserve check; `/api/market?pm=` lacked in-flight deduplication and `?id` defaulted `null` to `0`; `decoded`/`predictionDecoded` Maps grew unbounded; `symbol in PRODUCTS` matched prototype keys (`constructor`); Coinbase non-array responses crashed `.map()`. | Restricted `ensureCreatorFeeAccounts` to Flick's own keeper & keyless `flick_resolver` PDAs with SOL reserve check; added `predictionInflight` deduplication + explicit `id` check in `/api/market`; capped `decoded`/`predictionDecoded` caches at 2,000 + guarded `bs58.decode`; used `Object.hasOwn` + `Array.isArray` + `no-store` in `/api/candles` and `/api/history`; validated `https://` images & safe slugs in `external-markets.ts`. |

> **Superseded for `flick_resolver` by the 2026-12-06 upgrade (`3bXkCL...B433T`):** finding #19's canonical-PDA pin is replaced by the stricter rule `publish_time ∈ [expiry_ts, expiry_ts + 2s]`. That rejects both pre-expiry and replayed stale updates regardless of the account address. `flick_perps` keeps the canonical-PDA pin.

---

## Threat Review of the 2026-12-06 Upgrade (LIVE on Devnet)

Each item is a way the new instructions could be abused, and what stops it. Integration tests are in `packages/program-tests/tests/perps.test.ts`.

| Area | Attack considered | Defence |
| --- | --- | --- |
| `open_position` `init_if_needed` | Re-initialising someone else's position, or a leftover account from another market | PDA seeds include `market` and `trader`, so only the trader can reach their own account; an existing account must also match `owner == trader` and `market == market` |
| Netting rounding & health | Splitting one open into many small adds to round in trader's favour or adding OI while underwater | Both blends round against the trader on every add; each add pays the full open fee and enforces `combined_equity > mm` |
| Flip | Using a flip to skip the close fee/solvency cap, or same-second stale `TriggerOrder` hijack | The old side goes through `settle_portion` before the new side opens, and `opened_at` advances strictly past the prior `opened_at` |
| `MarketRisk` | Gaming the cap by trading at chosen prices | Samples use the Pyth index, never a trade price. Timing trades can only choose which Pyth prices are sampled; time-weighting stops a burst of samples from dominating, and the floor (25% of base) bounds the effect |
| `set_risk_params` | Anyone loosening the cap | Requires `pool.authority`; parameters are range-checked |
| `init_insurance` / `init_market_risk` | Front-running creation with bad parameters | Fixed PDAs, fixed defaults: the payer only funds rent and sets nothing |
| Insurance accounting | Draining insurance through repeated tiny shortfalls | Shortfalls only arise from real negative equity at the Pyth index; each covered amount is capped by the balance and emitted (`InsuranceCovered`) |
| `decrease_position` | Partially closing to extract more than a full close or leaving `< $1` dust | Both settle the same share at the same price; the remainder must stay above both `MIN_COLLATERAL` (`$1`) and maintenance margin |
| `execute_trigger` | Executing an order on a different position than it was set on (after a flip or reopen) | The order stores `position_opened_at`; execution requires it to match (`StaleTrigger`, tested) |
| `execute_trigger` | A keeper executing early, or griefing with the reward | The crossing is re-checked on-chain against fresh Pyth; the reward is a flat 0.10 USDC capped by the owner's payout, never paid by LPs |
| `execute_trigger` | Sending the payout or rents elsewhere | `owner` must equal `position.owner`, and `owner_token` must be the owner's account for the pool mint; both accounts close to `owner` |
| `resolve_with_pyth` | Posting a favourable historical update | Only updates published in `[expiry, expiry + 2s]` pass; the receiver's Wormhole verification (`Full`, owner check) makes them genuine Pyth prices |

---

## Threat Review of the Web and Operator Surfaces (2026-12-07)

| Surface | Attack considered | Defence |
| --- | --- | --- |
| `/api/admin/*` | Anyone creating markets, minting, or draining the keeper | `Authorization: Bearer $ADMIN_SECRET` (falls back to `CRON_SECRET`; unset secret = locked), compared with `timingSafeEqual`; per-call caps of $10k liquidity and $50k mint; the panel keeps the secret in session storage only |
| `/api/keeper` | Spam `ResolverConfig`s or fixtures exhausting time or SOL | `CRON_SECRET`; at most 5 Pyth resolutions per run, only listed feeds; at most one market created per run; creation stops below 0.08 SOL |
| `/api/push-prices` (no auth) | Draining the keeper by calling it repeatedly | No-op while every feed is under 15 s old; at most one push per 10 s per instance; concurrent callers share one push (audit #8) |
| `/api/spot`, `/api/phoenix` (no auth) | Using flick as a free Hermes / Phoenix proxy | Fixed asset lists, no user input in the upstream URL, 2–3 s shared caches |
| Sports markets | A dishonest or buggy keeper settling the wrong way | Disclosed on every card ("by flick's keeper from the final score"); the keeper only settles after TheSportsDB reports a final score; market ids are derived from the event id and only keeper-owned markets in that range are listed, so nobody else can pose as one. Requiring World's Chainlink result to agree is the planned mitigation |
| Passkey wallet | Phishing the passkey or a different site deriving the same wallet | WebAuthn binds the credential to the site's domain (`rpId`), so another origin cannot get the PRF output; the PRF salt is fixed and the HKDF info is domain-specific |
| Wallet sweep on "secure with passkey" | Funds sent to the wrong address | The destination is the key just derived in the same call; perp positions (owner-keyed PDAs) block the switch instead of being stranded |
| Key export | Shoulder-surfing or accidental sharing | Behind an explicit reveal with a warning; copies to the clipboard, never rendered |
| Highlight video | Tracking through the embed; hijacking gestures | `youtube-nocookie.com` player, muted, top card only, `pointer-events: none` |
| Theme boot script | Script injection | Static string built at compile time from a constant map; reads only `localStorage.flick_settings_v1.theme` and checks it against that map |
| Mirrored Polymarket markets | A wrong or manipulated Polymarket result settling flick's market | Settled only once Polymarket reports the market closed with a 1 / 0 outcome; disclosed in the size sheet (rule "same outcome as polymarket's market", settled "by flick's keeper when polymarket resolves"); ids are derived from the Polymarket id and only keeper-owned markets in that range are listed. Devnet test USDC only |
| Accidental trades from a swipe | A stray flick or arrow key moving funds | Every trade needs an explicit confirm tap after the swipe; cancel sends nothing; the summary states the stake at risk and the liquidation price before signing |
| Takes (user text on-chain) | Script injection through a take | Takes are sanitized (control characters, 140-character cap) and rendered as plain text by React; they are memos, so no program executes them |
| Background keeper rounds from `/api/feed` (no auth) | Anyone draining the keeper by loading the feed | At most one round per server instance every 4 minutes; overlapping calls are dropped; every creation keeps the SOL reserve (stops below 0.08 SOL); fee-account creation is capped at 15 per round (≈ 0.03 SOL). The same work the cron already does, just started by traffic |
| `/api/history` (no auth) | Using flick as a free market-data proxy, or injecting into the upstream URL | The token must be 10–90 digits; one fixed upstream (Polymarket CLOB `prices-history`); 60 s shared cache |
| `/api/market?pm=` (no auth) | Reading arbitrary accounts, or exhausting the RPC | The address must be a pm-AMM market (else 404); public on-chain data only; 10 s cache per market, at most 200 cached; at most 8 new transactions read per call |
| `/api/market` (no auth) | Using flick as a free RPC proxy, or exhausting the RPC | Only market ids 0–2; reads public on-chain data; one shared 10 s cache with concurrent callers sharing a read; transactions are cached by signature and at most 8 new ones are read per call |
| `/api/candles` (no auth) | Using flick as a free market-data proxy | Fixed products (SOL, BTC, ETH) and timeframes, no user input in the upstream URL, 15 s shared cache |
| Venue quotes (`lib/venues.ts`) | A key leaking to the browser | `WORLD_API_KEY` and `PANTA_API_KEY` are read only in server code (`/api/feed`); neither is `NEXT_PUBLIC` |
| RPC errors shown as balances or failures | A rate-limited read showing $0 or a "failed" close that actually landed | Balance reads keep the last good value on error; confirmation polls for 45 s and reports "not confirmed yet" with the signature instead of failure |
| Third-party data (TheSportsDB, World, Phoenix, Hermes, Polymarket, Panta, Coinbase) | A bad upstream value | Shown as reference only, except TheSportsDB scores for sports settlement (above); Pyth markets never depend on them |

## Remaining Known Limitations (Honest Disclosures)

Items 1–4 and 6 below were fixed on 2026-12-06 and are **live on Solana devnet** (`flick_perps` `34osju...MAHQR7`, `Insurance`+`MarketRisk` `3peqYx...dLvZu`, `flick_resolver` `3bXkCL...B433T`). Each fix is covered by Rust unit tests and LiteSVM integration tests on the built `.so` (`packages/program-tests`).

1. **~~Single active position per `(market, trader)`~~ — fixed.** A same-side swipe adds to the position at a notional-weighted entry `(n₁+n₂)/(n₁/p₁+n₂/p₂)` and funding snapshot (exact, since funding owed is linear in size; both rounded against the trader); an opposite-side swipe settles the old position and opens the new side. This is the per-market netting most perp venues use. The PDA layout is unchanged, so no migration.
2. **~~Static LVR OI caps~~ — fixed.** `MarketRisk` keeps a time-weighted EWMA of per-second return variance (RiskMetrics 1996, adapted to irregular on-chain sampling) and scales the cap by `clamp(target_var / var, 25%, 100%)`. Pool LVR grows with σ² (Milionis, Moallemi, Roughgarden & Zhang 2022, arXiv:2208.06046), so the cap scales with inverse variance, the rule of Moreira & Muir (2017, *Journal of Finance* 72(4)).
   Remaining: the estimate only updates when someone trades, liquidates or executes a trigger; a market that is quiet on-chain while the asset is volatile keeps its last estimate.
3. **~~Jump / bad-debt risk~~ — mitigated.** An `Insurance` bucket funded by 20% of fees absorbs negative equity before LPs and tops up winners beyond LP liquidity, following the liquidate → insurance → socialize layering (Chitra 2025, "Autodeleveraging: Impossibilities and Optimization", arXiv:2512.01112).
   Remaining: once insurance is exhausted, LPs absorb the rest and winner payouts are capped as before. There is no auto-deleveraging of winners.
4. **~~Resolution spot timestamp~~ — fixed.** `resolve_with_pyth` accepts only a receiver-verified update with `publish_time ∈ [expiry_ts, expiry_ts + 2s]`. On 20 random historical seconds Hermes returned an update published at exactly the requested second (lag 0 in all 20), so the window always has data and a resolver can choose only among the few updates in those 2 s.
5. **Embedded browser wallet:** `WalletProvider` keeps an Ed25519 keypair in `localStorage` (`flick_devnet_wallet_v1`) for zero-popup trading. Since 2026-12-07 a passkey can derive it (WebAuthn PRF → HKDF), which adds recovery and cross-device use, but the derived key is still cached in `localStorage`, so code running on the page could read it. Mainnet would keep the key in a non-extractable store or an MPC / TEE signer (e.g. Turnkey or Privy).
6. **~~No partial closes or TP/SL~~ — built at the owner's request** (overriding the spec's hard cut). `decrease_position` closes 1–99.99%. `TriggerOrder` holds TP/SL; `execute_trigger` is permissionless with a 0.10 USDC keeper reward taken from the owner's payout, never from LPs. It executes at the live conf-band price, so a stop can fill past its level when the market gaps: a stop limits exposure, not the fill (Kaminski & Lo 2014, "When do stop-loss rules stop losses?", *Journal of Financial Markets* 18). Orders record the position's `opened_at` and are void after a flip or reopen.
   Remaining: execution needs a keeper. The app executes the user's own orders while open; `/api/keeper` executes everyone's when called by a scheduler.
