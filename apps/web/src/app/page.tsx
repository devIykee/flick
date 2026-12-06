"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import type { FeedCard } from "@/app/api/feed/route";

/**
 * Integration shell for apps/web.
 * Wire-ready against `/api/feed`, `/api/faucet`, Wallet Adapter, and `@flick/sdk`.
 * Full iOS swipe UI per `docs/ui.md` drops directly into this route.
 */
export default function HomePage() {
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const [cards, setCards] = useState<FeedCard[]>([]);

  useEffect(() => {
    fetch("/api/feed")
      .then((r) => r.json())
      .then((d: { cards?: FeedCard[] }) => setCards(d.cards ?? []))
      .catch(() => {});
  }, []);

  return (
    <main className="h-[100dvh] w-full max-w-[390px] mx-auto flex flex-col justify-between px-4 py-6 bg-[#0A0A0B] text-[#F5F5F5]">
      <header className="h-12 flex items-center justify-between">
        <span className="text-[20px] font-semibold tracking-tight">flick</span>
        <span className="text-[13px] text-[#8A8A8F] uppercase tracking-[0.04em]">
          {cards.length} markets live
        </span>
      </header>

      <section className="rounded-[24px] bg-[#141416] border border-[#232326] p-6 flex flex-col gap-4">
        <span className="text-[13px] font-medium uppercase tracking-[0.04em] text-[#8A8A8F]">
          {cards[0]?.kind === "predict" ? "PREDICT" : "PERP"}
        </span>
        <h1 className="text-[22px] font-semibold">
          {cards[0]?.title ?? "SOL"}
        </h1>
        <p className="text-[56px] font-bold tabular-nums leading-none">
          {cards[0]
            ? cards[0].kind === "perp"
              ? `$${cards[0].value.toFixed(2)}`
              : `${cards[0].value}%`
            : "--"}
        </p>
        <p className="text-[15px] text-[#8A8A8F]">
          {cards[0]?.isPaused ? "price paused" : (cards[0]?.subtitle ?? "loading feed")}
        </p>
      </section>

      <button
        type="button"
        onClick={() => setVisible(true)}
        className="w-full h-12 rounded-full bg-[#A3E635] text-[#0A0A0B] text-[15px] font-semibold"
      >
        {publicKey
          ? `${publicKey.toBase58().slice(0, 4)}...${publicKey.toBase58().slice(-4)}`
          : "connect wallet"}
      </button>
    </main>
  );
}
