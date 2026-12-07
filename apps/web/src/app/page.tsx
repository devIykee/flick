import type { Metadata } from "next";

import { App } from "@/components/app";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pick(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined;
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const sp = await searchParams;
  const card = pick(sp.card);
  const title = pick(sp.title);
  if (!card || !title) return {};

  const ogParams = new URLSearchParams();
  for (const key of ["title", "kind", "side", "price", "prob", "lev", "entry", "pnl", "ref"] as const) {
    const val = pick(sp[key]);
    if (val) ogParams.set(key, val);
  }
  const side = pick(sp.side);
  const ref = pick(sp.ref);
  const shortRef = ref && ref.length >= 8 ? `${ref.slice(0, 4)}…${ref.slice(-4)}` : null;
  const pageTitle = `${title} · flick`;
  const description = shortRef && side
    ? `${shortRef} called ${side.toUpperCase()} on flick. Swipe to mirror or fade on Solana.`
    : "Swipe to trade perps and predictions on Solana. One card, one call, one flick.";
  const ogUrl = `/api/og?${ogParams.toString()}`;

  return {
    title: pageTitle,
    description,
    openGraph: {
      title: pageTitle,
      description,
      images: [{ url: ogUrl, width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      title: pageTitle,
      description,
      images: [ogUrl],
    },
  };
}

/** The only route: onboarding on a first visit, then the feed (docs/ui.md). */
export default function Page() {
  return <App />;
}
