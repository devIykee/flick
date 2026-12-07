import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * Bearer-token check for operator routes. `cron` (the keeper) accepts `CRON_SECRET`; `admin`
 * (the admin panel) accepts `ADMIN_SECRET`, or `CRON_SECRET` when no separate admin secret is
 * set. An unset secret authorizes nothing. Compared in constant time.
 */
export function isAuthorized(req: Request, scope: "cron" | "admin"): boolean {
  const secret = scope === "admin" ? (process.env.ADMIN_SECRET ?? process.env.CRON_SECRET) : process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}
