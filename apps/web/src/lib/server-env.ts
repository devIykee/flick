import "server-only";

import { PYTH_HERMES_URL } from "@flick/sdk";

/**
 * Hermes settings for 24h history, or null when no key is configured. `server-only` makes any
 * client import of this module a build error, so the key cannot reach the browser bundle.
 */
export function hermesConfig(): { url: string; apiKey: string } | null {
  const apiKey = process.env.PYTH_API_KEY;
  return apiKey ? { url: process.env.PYTH_HERMES_URL ?? PYTH_HERMES_URL, apiKey } : null;
}
