import type { Metadata } from "next";

import { LegalPage, LegalSection } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy · flick",
  description: "How flick handles local browser key storage, public Solana blockchain data, and minimal server telemetry.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      active="privacy"
      title="Privacy Policy"
      subtitle="flick is designed to be wallet-first and privacy-respecting: no account registration, no email collection, no third-party advertising trackers."
    >
      <LegalSection title="1. Age Restriction (18+ Only)">
        <p>
          flick is strictly intended for individuals aged <strong>18 years or older</strong>. We do not knowingly collect personal
          information from anyone under the age of 18. If you are under 18, please do not access or use flick.
        </p>
      </LegalSection>

      <LegalSection title="2. Data That Stays Strictly on Your Device">
        <p>The following data is stored locally in your browser and is never transmitted to flick servers:</p>
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Embedded Wallet Keys:</strong> Your signing key is stored inside your browser&apos;s IndexedDB key vault as a
            non-extractable WebCrypto <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">Ed25519</code>{" "}
            <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">CryptoKey</code> (or non-extractable AES-256-GCM
            wrapped seed on legacy browsers). Private keys never leave your device.
          </li>
          <li>
            <strong>Passkey Metadata:</strong> Your WebAuthn credential identifier is stored locally so you can re-authenticate
            with your device&apos;s biometric authenticator (Face ID / Touch ID / Windows Hello). Biometric templates are handled
            exclusively by your device OS and are never accessible to flick.
          </li>
          <li>
            <strong>Preferences & Local Caches:</strong> Your selected color theme, slippage, priority speed, tutorial state, 18+
            acknowledgment flag, seen-card order, and feed cache are stored locally in{" "}
            <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">localStorage</code>.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Public On-Chain Blockchain Data">
        <p>
          When you sign and broadcast a transaction to Solana devnet — including opening or closing perps, trading prediction
          markets, creating markets, posting on-chain takes (SPL Memo), or claiming an on-chain{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">@username</code> — that transaction, your public wallet
          address, and its memo contents are permanently recorded on the public Solana blockchain. On-chain data cannot be edited
          or deleted by flick.
        </p>
      </LegalSection>

      <LegalSection title="4. Minimal Server & Infrastructure Processing">
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Abuse Prevention & Rate Limiting:</strong> Public write routes (such as{" "}
            <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">/api/faucet</code> and{" "}
            <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">/api/handles</code>) use ephemeral in-memory IP rate
            limiting to prevent faucet draining and spam.
          </li>
          <li>
            <strong>Optional Username Registry:</strong> If you claim a{" "}
            <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">@username</code>, your public wallet address and chosen
            handle may be indexed in our database alongside on-chain SPL Memo verification so handles stay globally unique.
          </li>
          <li>
            <strong>Third-Party Infrastructure:</strong> Requests pass through Vercel hosting, Solana RPC providers (e.g., Helius
            / Solana devnet), Pyth Hermes, and market-data/image CDNs (TheSportsDB, World, Polymarket, Panta, YouTube when you tap
            Highlights), which process standard HTTP request metadata (such as IP address and user agent) under their own privacy
            policies.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Cookies & Tracking">
        <p>
          flick does not use advertising cookies, cross-site tracking pixels, or behavioral analytics profiles. Clearing your
          browser&apos;s site data removes all locally stored preferences and your local browser wallet vault (ensure you have a
          passkey linked or private key exported before clearing site data).
        </p>
      </LegalSection>

      <LegalSection title="6. Policy Updates">
        <p>
          We may update this Privacy Policy as the application evolves. Any updates will be reflected on this page with a revised
          effective date.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
