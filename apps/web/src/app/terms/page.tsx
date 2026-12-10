import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, LegalSection } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Terms & Conditions · flick",
  description: "Terms of Use, 18+ age eligibility, devnet experimental software notice, and jurisdictional restrictions for flick.",
};

export default function TermsPage() {
  return (
    <LegalPage
      active="terms"
      title="Terms & Conditions"
      subtitle="Please read these Terms carefully before accessing or using the flick interface. By accessing or using flick, you confirm that you are at least 18 years old and agree to be bound by these Terms."
    >
      <div className="rounded-[16px] border border-short/30 bg-short/8 p-2 text-[14px] leading-[21px]">
        <p className="font-bold text-short">Important Notice — 18+ Only & Experimental Devnet Software</p>
        <p className="mt-0.75 text-text/90">
          You must be at least <strong>18 years of age</strong> (or the legal age of majority in your jurisdiction, whichever is higher)
          to use flick. flick currently operates exclusively on <strong>Solana devnet</strong> using test mock USDC and test SOL that
          have <strong>zero real-world monetary value</strong> and cannot be redeemed for fiat currency or mainnet assets.
        </p>
      </div>

      <LegalSection title="1. Eligibility & 18+ Age Requirement">
        <p>
          By accessing, browsing, or interacting with flick, you represent and warrant that:
        </p>
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            You are at least <strong>18 years old</strong> (or older if required by the laws of your jurisdiction to enter into
            binding agreements or interact with financial/prediction-market interfaces).
          </li>
          <li>
            You have the full legal capacity and authority to accept these Terms. Minors under 18 are strictly prohibited from
            accessing or using flick.
          </li>
          <li>
            You are not located in, incorporated in, a citizen or resident of, or accessing flick from any jurisdiction subject
            to comprehensive economic sanctions (including OFAC-sanctioned territories) or any jurisdiction where interacting with
            decentralized perpetuals, derivatives, or prediction-market software is prohibited by applicable law.
          </li>
          <li>
            You will not use a VPN, proxy, or other technical means to circumvent applicable legal or jurisdictional restrictions.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="2. Nature of the Interface (Non-Custodial & Devnet)">
        <p>
          flick provides a front-end web interface to open-source smart contracts deployed on Solana devnet (including{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">flick_perps</code>,{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">flick_resolver</code>, and the{" "}
          <code className="rounded bg-fill px-0.75 py-[1px] text-[13px]">$PREDICT</code> pm-AMM protocol).
        </p>
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Non-Custodial:</strong> flick never takes custody of your private keys or assets. Embedded wallets are generated
            and stored locally in your browser&apos;s WebCrypto IndexedDB key vault or derived locally from your device passkey
            (WebAuthn PRF). You are solely responsible for securing your device, passkey, and any exported private key.
          </li>
          <li>
            <strong>No Brokerage or Exchange:</strong> flick is not a broker, dealer, exchange, custodian, clearinghouse, investment
            adviser, or fiduciary. All transactions are signed locally by your wallet and settled directly on the Solana blockchain.
          </li>
          <li>
            <strong>Experimental Devnet Status:</strong> Testnet tokens distributed via the devnet faucet have no monetary value,
            and devnet state may be reset, upgraded, or discontinued at any time without notice.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. No Financial, Investment, or Legal Advice">
        <p>
          All content displayed in flick — including market odds, implied probabilities, charts, crowd sentiment bars, leaderboard
          rankings, venue comparisons (Polymarket, World, Panta, Phoenix), and user-posted on-chain takes — is provided strictly for
          informational and educational purposes. Nothing on flick constitutes financial, investment, trading, tax, or legal advice,
          nor an offer or solicitation to buy or sell any financial instrument.
        </p>
      </LegalSection>

      <LegalSection title="4. Markets, Oracles & Settlement">
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>
            <strong>Perpetuals & Price Target Markets:</strong> Prices and trustless price-market settlements rely on Pyth Network
            oracle feeds. Oracle delays, wide confidence intervals, or network congestion may pause trading or affect execution.
          </li>
          <li>
            <strong>Sports & Mirrored Markets:</strong> Sports fixtures and mirrored third-party markets are settled by automated
            keeper jobs referencing official/upstream outcomes (TheSportsDB, World, Polymarket, Panta). Third-party data may be
            delayed, inaccurate, or revised.
          </li>
          <li>
            <strong>User-Created Custom Markets:</strong> Custom questions created by users are settled solely by the market
            creator&apos;s wallet address. flick does not guarantee the fairness, accuracy, or objectivity of user-created markets,
            and reserves the right to hide or remove markets from the public feed that violate these Terms (including illegal,
            violent, defamatory, or unsafe topics).
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Prohibited Conduct">
        <p>You agree not to:</p>
        <ul className="list-disc space-y-0.75 pl-2.5">
          <li>Use flick if you are under 18 years of age or in a restricted jurisdiction.</li>
          <li>
            Abuse, flood, or automate scraping/draining of the devnet faucet, RPC proxies, or API endpoints, or attempt to
            compromise the availability or security of flick.
          </li>
          <li>
            Create custom markets or post on-chain takes/usernames that promote violence, harassment, hate speech, illegal acts,
            impersonation, or markets on death, harm, or non-public personal information.
          </li>
          <li>Attempt to manipulate oracle feeds, exploit smart-contract bugs, or interfere with other users.</li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Assumption of Risk">
        <p>
          Leveraged perpetual contracts and binary prediction markets carry substantial risk of total loss, liquidation, smart-contract
          vulnerabilities, and oracle or network failures. Please review our full{" "}
          <Link href="/risk" className="font-semibold text-accent underline underline-offset-2">
            Risk Disclosure
          </Link>{" "}
          before trading. You acknowledge that smart contracts on flick have not undergone a formal third-party security audit.
        </p>
      </LegalSection>

      <LegalSection title="7. Disclaimers & Limitation of Liability">
        <p>
          THE FLICK INTERFACE, SMART CONTRACTS, APIS, AND ALL ASSOCIATED CONTENT ARE PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS
          AVAILABLE&rdquo; WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS
          FOR A PARTICULAR PURPOSE, ACCURACY, OR NON-INFRINGEMENT.
        </p>
        <p>
          TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE CONTRIBUTORS AND OPERATORS OF FLICK SHALL NOT BE LIABLE FOR ANY
          INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, TOKENS, PROFITS, OR
          GOODWILL ARISING FROM YOUR ACCESS TO OR USE OF FLICK, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
        </p>
      </LegalSection>

      <LegalSection title="8. Privacy & Modifications">
        <p>
          Your use of flick is also subject to our{" "}
          <Link href="/privacy" className="font-semibold text-accent underline underline-offset-2">
            Privacy Policy
          </Link>
          . We may update these Terms at any time by posting revised Terms on this page with an updated effective date. Continued
          use of flick after changes constitutes acceptance of the revised Terms.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
