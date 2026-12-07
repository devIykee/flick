"use client";

import { useEffect, useState } from "react";

import type { PhoenixResponse } from "@/app/api/phoenix/route";

/** Phoenix mainnet mark prices (`/api/phoenix`), refreshed every 5 s while the page is visible. */
export function usePhoenixMarks(): PhoenixResponse {
  const [marks, setMarks] = useState<PhoenixResponse>({});
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/phoenix", { cache: "no-store" });
        if (res.ok && !stopped) setMarks((await res.json()) as PhoenixResponse);
      } catch {
        // Keep the last marks.
      }
    };
    void load();
    const t = setInterval(() => void load(), 5_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);
  return marks;
}
