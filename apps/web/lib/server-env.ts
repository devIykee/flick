import "server-only";

import { PYTH_HERMES_URL, type HermesRequestOptions } from "@flick/sdk";

/**
 * Hermes options with the server-only API key. `server-only` makes any client import of this
 * module a build error, so the key cannot reach the browser bundle.
 */
export function hermesOptions(): Pick<HermesRequestOptions, "apiKey" | "hermesUrl"> {
  const apiKey = process.env.PYTH_API_KEY;
  if (!apiKey) {
    throw new Error("PYTH_API_KEY is not set");
  }
  return { apiKey, hermesUrl: process.env.PYTH_HERMES_URL ?? PYTH_HERMES_URL };
}
