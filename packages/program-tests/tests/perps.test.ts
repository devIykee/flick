/**
 * Integration tests for flick_perps: the built `.so` runs inside LiteSVM, transactions are built
 * with `@flick/sdk`, and the Pyth price is a `PriceUpdateV2` account at the real canonical
 * shard-0 address, so the program's oracle checks run unchanged.
 *
 * Build first: `cargo build-sbf` in `programs/flick_perps` (writes `programs/target/deploy`).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  AccountLayout,
  ACCOUNT_SIZE,
  MINT_SIZE,
  MintLayout,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type Signer,
} from "@solana/web3.js";
import { address, getTransactionDecoder, lamports, type Address } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";

import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID as PROGRAM_ID,
  PYTH_FEED_IDS,
  buildCancelTriggersIx,
  buildClosePositionIx,
  buildDecreasePositionIx,
  buildExecuteTriggerIx,
  buildInitInsuranceIx,
  buildInitMarketRiskIx,
  buildLiquidateIx,
  buildOpenPositionIx,
  buildSetTriggersIx,
  getInsurancePda,
  getMarketPda,
  getMarketRiskPda,
  getPoolPda,
  getPositionPda,
  getTriggerOrderPda,
  getVaultPda,
} from "@flick/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const SO = resolve(here, "../../../programs/target/deploy/flick_perps.so");
/** The program as deployed on devnet before this upgrade (`solana program dump`, 2026-12-06). */
const DEPLOYED_SO = resolve(here, "../fixtures/flick_perps-devnet-2026-12-06.so");

const PYTH_RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const PYTH_PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const FEED = Buffer.from(PYTH_FEED_IDS.SOL, "hex");
const [ORACLE] = PublicKey.findProgramAddressSync(
  [Buffer.from([0, 0]), FEED],
  PYTH_PUSH_ORACLE
);
const USDC = 1_000_000;

/** LiteSVM 1.x speaks @solana/kit; the SDK speaks web3.js v1. Addresses are base58 in both. */
const a = (pk: PublicKey): Address => address(pk.toBase58());

function disc(name: string): Buffer {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

/** One fresh chain: pool (10 bps fee, $100k LP), SOL market 0, insurance, market risk. */
class Harness {
  svm = new LiteSVM();
  admin = Keypair.generate();
  mint = Keypair.generate().publicKey;
  now = 1_800_000_000;

  constructor(so: string = SO) {
    this.svm.addProgramFromFile(a(PROGRAM_ID), so);
    this.svm.airdrop(a(this.admin.publicKey), lamports(100_000_000_000n));
    const mintData = Buffer.alloc(MINT_SIZE);
    MintLayout.encode(
      {
        mintAuthorityOption: 1,
        mintAuthority: this.admin.publicKey,
        supply: 0n,
        decimals: 6,
        isInitialized: true,
        freezeAuthorityOption: 0,
        freezeAuthority: PublicKey.default,
      },
      mintData
    );
    this.put(this.mint, mintData, TOKEN_PROGRAM_ID, 1_000_000_000n);
    this.setClock(this.now);
    this.setPrice(100);

    const [pool] = getPoolPda();
    const [vault] = getVaultPda();
    const feeBps = Buffer.alloc(2);
    feeBps.writeUInt16LE(10);
    this.send(
      [
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: this.admin.publicKey, isSigner: true, isWritable: true },
            { pubkey: this.mint, isSigner: false, isWritable: false },
            { pubkey: pool, isSigner: false, isWritable: true },
            { pubkey: vault, isSigner: false, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([disc("initialize_pool"), feeBps]),
        }),
      ],
      [this.admin]
    );

    const adminToken = this.fund(this.admin.publicKey, 100_000);
    const amount = Buffer.alloc(8);
    amount.writeBigUInt64LE(BigInt(100_000 * USDC));
    this.send(
      [
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: this.admin.publicKey, isSigner: true, isWritable: true },
            { pubkey: pool, isSigner: false, isWritable: true },
            { pubkey: vault, isSigner: false, isWritable: true },
            { pubkey: adminToken, isSigner: false, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([disc("deposit_pool"), amount]),
        }),
      ],
      [this.admin]
    );

    // create_market(0, "SOL", feed, max_oi 50%, mm 5%, liq reward 0.5%, kappa 125, skew 1e15)
    const sym = Buffer.from("SOL");
    const args = Buffer.alloc(2 + 4 + sym.length + 32 + 2 + 2 + 2 + 8 + 8);
    let o = 0;
    o = args.writeUInt16LE(0, o);
    o = args.writeUInt32LE(sym.length, o);
    o += sym.copy(args, o);
    o += FEED.copy(args, o);
    o = args.writeUInt16LE(5_000, o);
    o = args.writeUInt16LE(500, o);
    o = args.writeUInt16LE(50, o);
    o = args.writeBigUInt64LE(125n, o);
    args.writeBigUInt64LE(1_000_000_000_000_000n, o);
    this.send(
      [
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: this.admin.publicKey, isSigner: true, isWritable: true },
            { pubkey: pool, isSigner: false, isWritable: false },
            { pubkey: getMarketPda(0)[0], isSigner: false, isWritable: true },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([disc("create_market"), args]),
        }),
      ],
      [this.admin]
    );
    if (so === SO) {
      this.send(
        [
          buildInitInsuranceIx({ payer: this.admin.publicKey }),
          buildInitMarketRiskIx({ payer: this.admin.publicKey, marketId: 0 }),
        ],
        [this.admin]
      );
    }
  }

  put(pk: PublicKey, data: Uint8Array, owner: PublicKey, lamportsAmount: bigint) {
    this.svm.setAccount({
      address: a(pk),
      data,
      executable: false,
      lamports: lamports(lamportsAmount),
      programAddress: a(owner),
      space: BigInt(data.length),
    });
  }

  data(pk: PublicKey): Buffer | null {
    const acc = this.svm.getAccount(a(pk));
    return acc.exists && acc.data.length > 0 ? Buffer.from(acc.data) : null;
  }

  setClock(unix: number) {
    this.now = unix;
    const c = this.svm.getClock();
    c.unixTimestamp = BigInt(unix);
    this.svm.setClock(c);
  }

  /** Advances the clock and publishes `usd` (conf 0.01%) as of the new time. */
  tick(seconds: number, usd: number) {
    this.setClock(this.now + seconds);
    this.setPrice(usd);
  }

  setPrice(usd: number) {
    const d = Buffer.alloc(8 + 32 + 1 + 84 + 8);
    Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]).copy(d, 0);
    d[40] = 1; // VerificationLevel::Full
    FEED.copy(d, 41);
    const raw = BigInt(Math.round(usd * 1e8));
    d.writeBigInt64LE(raw, 73);
    d.writeBigUInt64LE(raw / 10_000n, 81); // conf = 0.01%
    d.writeInt32LE(-8, 89);
    d.writeBigInt64LE(BigInt(this.now), 93);
    this.put(ORACLE, d, PYTH_RECEIVER, 10_000_000n);
  }

  /** Gives `owner` an associated USDC account holding `usd`, plus SOL for fees. */
  fund(owner: PublicKey, usd: number): PublicKey {
    this.svm.airdrop(a(owner), lamports(10_000_000_000n));
    const ata = getAssociatedTokenAddressSync(this.mint, owner, true);
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode(
      {
        mint: this.mint,
        owner,
        amount: BigInt(Math.round(usd * USDC)),
        delegateOption: 0,
        delegate: PublicKey.default,
        state: 1,
        isNativeOption: 0,
        isNative: 0n,
        delegatedAmount: 0n,
        closeAuthorityOption: 0,
        closeAuthority: PublicKey.default,
      },
      data
    );
    this.put(ata, data, TOKEN_PROGRAM_ID, 2_039_280n);
    return ata;
  }

  usdc(owner: PublicKey): number {
    const d = this.data(getAssociatedTokenAddressSync(this.mint, owner, true));
    return d ? Number(AccountLayout.decode(d).amount) / USDC : 0;
  }

  /** Sends and returns null on success, or the error string with program logs. */
  trySend(ixs: TransactionInstruction[], signers: Signer[]): string | null {
    this.svm.expireBlockhash();
    const tx = new Transaction();
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0]!.publicKey;
    tx.add(...ixs);
    tx.sign(...signers);
    const res = this.svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
    if (res instanceof FailedTransactionMetadata) {
      return `${res.err().toString()}\n${res.meta().logs().join("\n")}`;
    }
    return null;
  }

  send(ixs: TransactionInstruction[], signers: Signer[]) {
    const err = this.trySend(ixs, signers);
    assert.equal(err, null, err ?? "");
  }

  open(trader: Keypair, isLong: boolean, collateralUsd: number, leverage: number) {
    return this.trySend(
      [
        buildOpenPositionIx({
          trader: trader.publicKey,
          marketId: 0,
          isLong,
          collateralUsd,
          leverage,
          pythPriceAccount: ORACLE,
          collateralMint: this.mint,
        }),
      ],
      [trader]
    );
  }

  position(owner: PublicKey) {
    const d = this.data(getPositionPda(getMarketPda(0)[0], owner)[0]);
    if (!d) return null;
    return {
      isLong: d[72] === 1,
      collateral: Number(d.readBigUInt64LE(73)) / USDC,
      size: Number(d.readBigUInt64LE(81)) / USDC,
      leverage: d[89]!,
      entry: Number(d.readBigUInt64LE(90)) / USDC,
      openedAt: Number(d.readBigInt64LE(114)),
    };
  }

  pool() {
    const d = this.data(getPoolPda()[0])!;
    return { tvl: Number(d.readBigUInt64LE(104)) / USDC, fees: Number(d.readBigUInt64LE(114)) / USDC };
  }

  insurance() {
    const d = this.data(getInsurancePda()[0])!;
    return { balance: Number(d.readBigUInt64LE(8)) / USDC, covered: Number(d.readBigUInt64LE(16)) / USDC };
  }

  risk() {
    const d = this.data(getMarketRiskPda(getMarketPda(0)[0])[0])!;
    return { var1e18: d.readBigUInt64LE(40) + (d.readBigUInt64LE(48) << 64n), samples: d.readUInt32LE(72) };
  }
}

const near = (a: number, b: number, eps = 0.02) => Math.abs(a - b) <= eps;

test("open, then a same-side swipe adds to the position at a blended entry", () => {
  const h = new Harness();
  const t = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  assert.equal(h.open(t, true, 10, 5), null);
  const p1 = h.position(t.publicKey)!;
  assert.ok(p1.isLong && near(p1.size, 49.75) && near(p1.collateral, 9.95));

  h.tick(10, 110);
  assert.equal(h.open(t, true, 10, 5), null);
  const p2 = h.position(t.publicKey)!;
  assert.ok(near(p2.size, 99.5), `size ${p2.size}`);
  assert.ok(near(p2.collateral, 19.9), `collateral ${p2.collateral}`);
  // Units: 49.75/100.01 + 49.75/110.011 → blended ≈ 104.79 (fills include the 0.01% conf).
  const units = 49.75 / 100.01 + 49.75 / 110.011;
  assert.ok(near(p2.entry, 99.5 / units, 0.01), `entry ${p2.entry}`);
  assert.equal(p2.openedAt, p1.openedAt, "adding keeps the original open time");
  assert.equal(p2.leverage, 5);
});

test("an opposite-side swipe settles the old position and opens the new side", () => {
  const h = new Harness();
  const t = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  assert.equal(h.open(t, true, 10, 5), null);
  h.tick(10, 105);
  const before = h.usdc(t.publicKey);
  assert.equal(h.open(t, false, 10, 2), null);
  const p = h.position(t.publicKey)!;
  assert.equal(p.isLong, false);
  assert.ok(near(p.size, 19.96), `short size ${p.size}`);
  // +5% on 5x ≈ +$2.49 PnL minus fees; payout ≈ $12.38 back, $10 paid in for the short.
  const delta = h.usdc(t.publicKey) - before;
  assert.ok(delta > 2 && delta < 2.6, `net wallet change ${delta}`);
  assert.ok(p.openedAt > 0 && h.now === p.openedAt, "flip starts a fresh open time");
});

test("partial close settles a share and keeps the rest at the same entry", () => {
  const h = new Harness();
  const t = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  assert.equal(h.open(t, true, 20, 5), null);
  const entry = h.position(t.publicKey)!.entry;
  h.tick(10, 120);
  const before = h.usdc(t.publicKey);
  h.send(
    [
      buildDecreasePositionIx({
        trader: t.publicKey,
        marketId: 0,
        closeBps: 5_000,
        pythPriceAccount: ORACLE,
        collateralMint: h.mint,
      }),
    ],
    [t]
  );
  const p = h.position(t.publicKey)!;
  // $20 at 5x pays a $0.10 fee: $19.90 collateral, $99.50 notional; half of each remains.
  assert.ok(near(p.size, 99.5 / 2) && near(p.collateral, 19.9 / 2), JSON.stringify(p));
  assert.equal(p.entry, entry);
  // Half of +20% on 5x of $19.90: PnL ≈ $9.95, plus $9.95 collateral, less the fee.
  const got = h.usdc(t.publicKey) - before;
  assert.ok(got > 19.8 && got < 19.95, `payout ${got}`);
  assert.match(
    h.trySend(
      [buildDecreasePositionIx({ trader: t.publicKey, marketId: 0, closeBps: 1, pythPriceAccount: ORACLE, collateralMint: h.mint })].map(
        (ix) => ((ix.data[8] = 0x10), (ix.data[9] = 0x27), ix) // 10_000 bps: rejected
      ),
      [t]
    ) ?? "",
    /InvalidCloseBps|0x1785|6021/
  );
});

test("take-profit executes only once reached; the keeper is paid and the owner gets the rest", () => {
  const h = new Harness();
  const t = Keypair.generate();
  const keeper = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  h.fund(keeper.publicKey, 0);
  assert.equal(h.open(t, true, 10, 5), null);
  h.send([buildSetTriggersIx({ owner: t.publicKey, marketId: 0, takeProfitUsd: 130, stopLossUsd: 90 })], [t]);
  // The keeper route finds orders by this discriminator and size; keep them in sync.
  const order = h.data(getTriggerOrderPda(getPositionPda(getMarketPda(0)[0], t.publicKey)[0])[0])!;
  assert.deepEqual([...order.subarray(0, 8)], [236, 61, 42, 190, 152, 12, 106, 116]);
  assert.equal(order.length, 8 + 32 * 3 + 8 * 3 + 1);
  const exec = () =>
    h.trySend(
      [buildExecuteTriggerIx({ keeper: keeper.publicKey, owner: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })],
      [keeper]
    );
  h.tick(10, 125);
  assert.match(exec() ?? "", /TriggerNotReached|Trigger price not reached/);
  h.tick(10, 131);
  const before = h.usdc(t.publicKey);
  assert.equal(exec(), null);
  assert.equal(h.position(t.publicKey), null, "position closed");
  const orderPda = getTriggerOrderPda(getPositionPda(getMarketPda(0)[0], t.publicKey)[0])[0];
  assert.equal(h.data(orderPda), null, "order closed");
  assert.ok(near(h.usdc(keeper.publicKey), 0.1, 0.000001), "keeper reward");
  assert.ok(h.usdc(t.publicKey) - before > 24, "owner payout");
});

test("a stop-loss set on an earlier position cannot close a reopened one", () => {
  const h = new Harness();
  const t = Keypair.generate();
  const keeper = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  h.fund(keeper.publicKey, 0);
  assert.equal(h.open(t, true, 10, 5), null);
  h.send([buildSetTriggersIx({ owner: t.publicKey, marketId: 0, takeProfitUsd: 0, stopLossUsd: 99 })], [t]);
  h.tick(5, 100);
  // A client that predates the trailing TriggerOrder account leaves the order open; the
  // `position_opened_at` check is what stops it then.
  const close = buildClosePositionIx({ trader: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint });
  close.keys.pop();
  h.send([close], [t]);
  h.tick(5, 100);
  assert.equal(h.open(t, true, 10, 5), null);
  h.tick(5, 95);
  const err = h.trySend(
    [buildExecuteTriggerIx({ keeper: keeper.publicKey, owner: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })],
    [keeper]
  );
  assert.match(err ?? "", /StaleTrigger|stale/);
  h.send([buildCancelTriggersIx({ owner: t.publicKey, marketId: 0 })], [t]);
});

test("a close and reopen in the same second does not inherit the old TP/SL", () => {
  const h = new Harness();
  const t = Keypair.generate();
  const keeper = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  h.fund(keeper.publicKey, 0);
  assert.equal(h.open(t, true, 10, 5), null);
  h.send([buildSetTriggersIx({ owner: t.publicKey, marketId: 0, takeProfitUsd: 0, stopLossUsd: 99 })], [t]);
  h.tick(5, 100);
  const orderPda = getTriggerOrderPda(getPositionPda(getMarketPda(0)[0], t.publicKey)[0])[0];
  const lamportsBefore = h.svm.getBalance(a(t.publicKey)) ?? 0n;
  // Close and reopen without the clock moving: `opened_at` alone cannot tell them apart.
  h.send([buildClosePositionIx({ trader: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })], [t]);
  assert.equal(h.data(orderPda), null, "order closed with the position");
  assert.ok((h.svm.getBalance(a(t.publicKey)) ?? 0n) > lamportsBefore, "order and position rent refunded");
  assert.equal(h.open(t, true, 10, 5), null);
  h.tick(0, 95);
  const err = h.trySend(
    [buildExecuteTriggerIx({ keeper: keeper.publicKey, owner: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })],
    [keeper]
  );
  assert.notEqual(err, null, "no order left to execute");
  assert.ok(h.position(t.publicKey)?.isLong, "the reopened position is untouched");
});

test("liquidation closes the position's TP/SL order and refunds its rent to the owner", () => {
  const h = new Harness();
  const t = Keypair.generate();
  const liq = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  h.fund(liq.publicKey, 0);
  assert.equal(h.open(t, true, 10, 10), null);
  h.send([buildSetTriggersIx({ owner: t.publicKey, marketId: 0, takeProfitUsd: 150, stopLossUsd: 0 })], [t]);
  const orderPda = getTriggerOrderPda(getPositionPda(getMarketPda(0)[0], t.publicKey)[0])[0];
  const orderRent = h.svm.getBalance(a(orderPda)) ?? 0n;
  const ownerBefore = h.svm.getBalance(a(t.publicKey)) ?? 0n;
  h.tick(10, 90);
  h.send(
    [buildLiquidateIx({ liquidator: liq.publicKey, trader: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })],
    [liq]
  );
  assert.equal(h.position(t.publicKey), null);
  assert.equal(h.data(orderPda), null, "order closed");
  assert.equal((h.svm.getBalance(a(t.publicKey)) ?? 0n) - ownerBefore, orderRent, "owner gets the order rent");
});

test("a gap past zero equity is covered by insurance instead of LPs", () => {
  const h = new Harness();
  const whale = Keypair.generate();
  const t = Keypair.generate();
  const liq = Keypair.generate();
  h.fund(whale.publicKey, 50_000);
  h.fund(t.publicKey, 1_000);
  h.fund(liq.publicKey, 0);
  // Build up insurance from fees: open and close a large position a few times.
  for (let i = 0; i < 3; i++) {
    assert.equal(h.open(whale, true, 2_000, 10), null);
    h.tick(5, 100);
    h.send([buildClosePositionIx({ trader: whale.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })], [whale]);
    h.tick(5, 100);
  }
  const ins0 = h.insurance();
  assert.ok(ins0.balance > 15, `insurance funded by fees: ${ins0.balance}`);

  assert.equal(h.open(t, true, 100, 10), null);
  h.tick(10, 80); // -20% on 10x: equity ≈ -$100, far past zero
  const tvl0 = h.pool().tvl;
  h.send(
    [buildLiquidateIx({ liquidator: liq.publicKey, trader: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })],
    [liq]
  );
  const ins1 = h.insurance();
  const covered = ins1.covered - ins0.covered;
  assert.ok(covered > 15 && ins1.balance < ins0.balance, `covered ${covered}`);
  // LPs gain the trader's collateral plus the insurance cover.
  assert.ok(near(h.pool().tvl - tvl0, 99 + covered, 0.5), `tvl delta ${h.pool().tvl - tvl0}`);
});

test("the open-interest cap shrinks as realized volatility rises", () => {
  const h = new Harness();
  const small = Keypair.generate();
  const big = Keypair.generate();
  h.fund(small.publicKey, 1_000);
  h.fund(big.publicKey, 10_000);
  // Calm market: a $20k notional open fits the 50% x $100k = $50k base cap.
  assert.equal(h.open(big, true, 2_000, 10), null);
  h.tick(5, 100);
  h.send([buildClosePositionIx({ trader: big.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })], [big]);

  // Violent market: ±5% every minute, each swipe folds a sample into the EWMA.
  let px = 100;
  for (let i = 0; i < 6; i++) {
    px = i % 2 === 0 ? px * 1.05 : px / 1.05;
    h.tick(60, px);
    assert.equal(h.open(small, true, 1, 1), null);
  }
  const r = h.risk();
  assert.ok(r.samples >= 2, `samples ${r.samples}`);
  // Variance far above the 100%-annualized target → cap floored at 25% of base = $12.5k.
  h.tick(1, px);
  assert.match(h.open(big, true, 2_000, 10) ?? "", /OpenInterestCapExceeded|cap exceeded/);
  assert.equal(h.open(big, true, 1_000, 10), null, "a ~$10k open still fits the scaled cap");
});

test("the updated SDK still trades against the program currently deployed on devnet", () => {
  // Builders append the insurance and risk accounts; the old program ignores trailing accounts,
  // so the web app keeps working before and after the upgrade.
  const h = new Harness(DEPLOYED_SO);
  const t = Keypair.generate();
  h.fund(t.publicKey, 1_000);
  assert.equal(h.open(t, true, 10, 5), null);
  assert.ok(h.position(t.publicKey)?.isLong);
  h.tick(5, 101);
  h.send([buildClosePositionIx({ trader: t.publicKey, marketId: 0, pythPriceAccount: ORACLE, collateralMint: h.mint })], [t]);
  assert.equal(h.position(t.publicKey), null);
});
