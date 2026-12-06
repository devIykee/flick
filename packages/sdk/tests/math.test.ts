import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";

import {
  computeLiquidationPrice1e6,
  computeLiquidationPriceUsd,
  computeUnrealizedPnl1e6,
  estimatePredictionMaxPayoutUsd,
  evaluatePythPrice,
  buildOpenPositionIx,
  buildClosePositionIx,
  buildResolveWithPythIx,
  getInsurancePda,
  getMarketPda,
  getMarketRiskPda,
  PYTH_FEED_IDS,
} from "../src/index.js";

describe("@flick/sdk math & oracle gates", () => {
  it("matches Rust liquidation price worked example (5x and 10x)", () => {
    assert.equal(computeLiquidationPrice1e6(200_000_000n, 5, true), 170_000_000n);
    assert.equal(computeLiquidationPrice1e6(200_000_000n, 5, false), 230_000_000n);
    assert.equal(computeLiquidationPriceUsd(200, 10, true), 190);
  });

  it("rounds unrealized PnL in favor of the pool", () => {
    assert.equal(
      computeUnrealizedPnl1e6(100_000_000n, 3_000_000n, 4_000_000n, true),
      33_333_333n
    );
    assert.equal(
      computeUnrealizedPnl1e6(100_000_000n, 3_000_000n, 2_000_000n, true),
      -33_333_334n
    );
  });

  it("enforces Pyth 30s staleness and 1% confidence gates", () => {
    const fresh = evaluatePythPrice(PYTH_FEED_IDS.SOL, "15000000000", "15000000", -8, 1000, 1025);
    assert.equal(fresh.isPaused, false);
    assert.equal(fresh.priceUsd, 150);
    assert.equal(fresh.price1e6, 150_000_000n);

    const stale = evaluatePythPrice(PYTH_FEED_IDS.SOL, "15000000000", "15000000", -8, 1000, 1031);
    assert.equal(stale.isPaused, true);
    assert.equal(stale.pauseReason, "stale");

    const wide = evaluatePythPrice(PYTH_FEED_IDS.SOL, "10000000000", "101000000", -8, 1000, 1005);
    assert.equal(wide.isPaused, true);
    assert.equal(wide.pauseReason, "confidence");
  });

  it("estimates prediction max payout net of 2% pm-AMM fee", () => {
    const payout = estimatePredictionMaxPayoutUsd(10, "yes", 0.5);
    assert.ok(Math.abs(payout - 19.6) < 1e-6);
  });

  it("builds valid open_position, close_position, and resolve_with_pyth instructions", () => {
    const trader = Keypair.generate().publicKey;
    const pyth = Keypair.generate().publicKey;
    const pmMarket = Keypair.generate().publicKey;

    const openIx = buildOpenPositionIx({
      trader,
      marketId: 0,
      isLong: true,
      collateralUsd: 10,
      leverage: 5,
      pythPriceAccount: pyth,
    });
    assert.equal(openIx.data.length, 18);
    // 9 original accounts + Insurance + MarketRisk, appended so pre-upgrade programs ignore them.
    assert.equal(openIx.keys.length, 11);
    assert.ok(openIx.keys[9]!.pubkey.equals(getInsurancePda()[0]));
    assert.ok(openIx.keys[10]!.pubkey.equals(getMarketRiskPda(getMarketPda(0)[0])[0]));

    const closeIx = buildClosePositionIx({
      trader,
      marketId: 0,
      pythPriceAccount: pyth,
    });
    assert.equal(closeIx.data.length, 8);
    // 8 fixed + insurance + market risk + the trailing TriggerOrder PDA.
    assert.equal(closeIx.keys.length, 11);

    const resolveIx = buildResolveWithPythIx(pmMarket, pyth);
    assert.equal(resolveIx.data.length, 8);
    assert.equal(resolveIx.keys.length, 5);
  });
});
