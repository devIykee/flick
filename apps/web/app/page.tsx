import { TopBar } from "@/components/top-bar";

/** The feed route: the whole app lives on this one screen (docs/ui.md, screen b). */
export default function FeedPage() {
  return (
    <main className="h-dvh overflow-hidden">
      <TopBar />
    </main>
  );
}
