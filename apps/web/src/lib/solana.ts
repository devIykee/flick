import { Connection } from "@solana/web3.js";

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";

/** Devnet RPC endpoint. The Helius URL is public by design (NEXT_PUBLIC); its key is rate-limited, not secret. */
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;

let shared: Connection | undefined;

/** One connection per JS context so polling hooks and routes share sockets and caches. */
export function getConnection(): Connection {
  shared ??= new Connection(RPC_URL, "confirmed");
  return shared;
}
