/**
 * Completes the live Solana devnet resolve -> claim E2E proof on `$PREDICT` pm-AMM
 * for our 5-minute E2E market `8JTzYeNUzadUeuJaNC8KnA9TgyLLHhkqGb6oUJbxmNLV`.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/resolve-claim-e2e.ts [marketPda]`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { PmAmmClient as PmAmmClientType } from "@pm-amm/sdk";
import { DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID } from "../src/index.js";

const require = createRequire(import.meta.url);
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk") as { PmAmmClient: typeof PmAmmClientType };

const DEFAULT_E2E_MARKET = "8JTzYeNUzadUeuJaNC8KnA9TgyLLHhkqGb6oUJbxmNLV";

async function main() {
  const marketAddress = process.argv[2] || DEFAULT_E2E_MARKET;
  const marketPda = new PublicKey(marketAddress);
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");

  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")))
  );
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), {
    commitment: "confirmed",
  });
  const pm = PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);

  const mkt = await pm.fetchMarket(marketPda);
  if (!mkt) throw new Error(`Market not found: ${marketAddress}`);

  const now = Math.floor(Date.now() / 1000);
  const endTs = Number(mkt.endTs);
  if (now < endTs) {
    const waitSecs = endTs - now + 3;
    console.log(`Waiting ${waitSecs}s for market expiry (${endTs})...`);
    await new Promise((r) => setTimeout(r, waitSecs * 1000));
  }

  if (!mkt.resolved) {
    const resolveSig = await pm.send.resolveMarket(marketPda, "yes");
    console.log("RESOLVED MARKET (YES):");
    console.log(`  https://explorer.solana.com/tx/${resolveSig}?cluster=devnet`);
  } else {
    console.log("Market already resolved.");
  }

  const claimSig = await pm.send.claimWinnings(marketPda);
  console.log("CLAIMED WINNINGS (1 YES = 1 USDC):");
  console.log(`  https://explorer.solana.com/tx/${claimSig}?cluster=devnet`);
  console.log("E2E PREDICTIONS RESOLVE -> CLAIM PASS.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
