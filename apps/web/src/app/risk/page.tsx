import type { Metadata } from "next";

import { LegalPage, LegalSection } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Risk Disclosure · flick",
  description: "Key risks of leveraged perpetuals, binary prediction markets, smart contracts, oracles, and self-custody wallets on flick.",
};

export default function RiskPage() {
  return (
    <LegalPage
      active="risk"
      title="Risk Disclosure"
      subtitle="Trading leveraged perpetuals and binary prediction markets involves significant risk. Read and understand these risks before placing any trade."
    >
      <div className="rounded-[16px] border border-short/30 bg-short/8 p-2 text-[14px] leading-[21px]">
        <p className="font-bold text-short">18+ Only · High-Risk Instruments · Solana Devnet Testnet</p>
        <p className="mt-0.75 text-text/90">
          This interface is strictly for adults <strong>18+</strong>. Although flick currently runs on{" "}
          <strong>Solana devnet</strong> using worthless test USDC, the mechanics simulate high-risk financial instruments where
          you can lose 100% of your committed collateral rapidly.
        </p>
      </div>

      <LegalSection title="1. Leveraged Perpetual Futures Risks">
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Amplified Losses & Liquidation:</strong> Leverage (up to 10x) magnifies both gains and losses. If your
            position&apos;s remaining equity falls below the maintenance margin threshold, your position can be liquidated
            permissionlessly and your collateral lost.
          </li>
          <li>
            <strong>Funding Rates & Fees:</strong> Open positions pay or receive continuous funding payments based on market
            skew, plus 0.10% open/close fees, which reduce margin over time and move your liquidation price closer.
          </li>
          <li>
            <strong>Stop-Loss / Take-Profit Execution Risk:</strong> TP/SL triggers rely on live keepers and execute at the live
            oracle confidence-band price once reached. During fast gaps or RPC congestion, a stop-loss may fill worse than your
            trigger level.
          </li>
          <li>
            <strong>Liquidity Pool & Insurance Cap:</strong> Payouts come from the shared LP vault and insurance reserve. In
            extreme volatility, open-interest caps shrink dynamically and extreme winner payouts may be bounded by available pool
            liquidity.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="2. Prediction Market ($PREDICT pm-AMM) Risks">
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Total Loss on Wrong Outcome:</strong> Binary Yes/No shares settle to either $1.00 or $0.00. If your side
            loses, your shares expire worthless.
          </li>
          <li>
            <strong>Slippage & 2% AMM Fee:</strong> Swaps against the pm-AMM incur a 2% protocol/creator fee and curve price
            impact, especially in smaller pools or near expiry as implied liquidity decays.
          </li>
          <li>
            <strong>Resolution & Creator Risk:</strong> Price-target markets resolve trustlessly via Pyth Network, whereas sports
            and mirrored markets resolve via automated keepers using external APIs, and custom user-created markets resolve via
            the creator&apos;s wallet. Creator or upstream data errors can result in disputed or unexpected outcomes.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Smart Contract, Oracle & Network Risks">
        <p>
          flick&apos;s on-chain programs (<code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">flick_perps</code>,{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">flick_resolver</code>) and the underlying{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">$PREDICT</code> pm-AMM have{" "}
          <strong>not undergone a formal third-party audit</strong>. Bugs, Solana devnet outages, RPC rate limits, or stale Pyth
          oracle updates may delay or revert transactions.
        </p>
      </LegalSection>

      <LegalSection title="4. Self-Custody & Browser Key Vault Risks">
        <p>
          Browser-only wallets live inside your browser&apos;s IndexedDB key vault. Clearing browser storage, uninstalling the
          browser, or using Private Browsing without linking a Passkey or backing up your private key will permanently lose access
          to that wallet. Always link a Passkey or export your backup key if you wish to keep an account across sessions or
          devices.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
