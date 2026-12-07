"use client";

import { useCallback, useEffect, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { useToast } from "@/components/toast";
import { useFlickWallet } from "@/components/WalletProvider";
import {
  adoptWallet,
  createPasskeyWallet,
  currentPasskeyLink,
  passkeysAvailable,
  PasskeyUnsupportedError,
  walletFromPasskey,
  type PasskeyLink,
} from "@/lib/passkey";
import { sweepWallet } from "@/lib/wallet-sweep";

/**
 * Passkey sign-in for the embedded wallet. Both flows bring the current browser wallet's funds
 * along (unless it has open positions, which cannot move), then switch the app to the
 * passkey-derived wallet.
 *
 * @param openPositions - Positions held by the current wallet; switching is refused while any are open.
 */
export function usePasskey(openPositions: number) {
  const wallet = useFlickWallet();
  const balances = useBalances();
  const toast = useToast();
  const [link, setLink] = useState<PasskeyLink | null>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLink(currentPasskeyLink());
    setSupported(passkeysAvailable());
  }, []);

  const linked = link !== null && wallet.publicKey?.toBase58() === link.address;

  const run = useCallback(
    async (mode: "create" | "sign-in") => {
      // Audit #9: open positions block the switch even with no free balance, or they would be
      // orphaned under a wallet this device no longer holds.
      if (!linked && openPositions > 0) {
        toast.show({ tone: "short", text: "close your positions first. they can't move to another wallet.", autoDismissMs: 4000 });
        return;
      }
      // Verify storage is writable before sweeping funds so private browsing can never orphan them.
      try {
        window.localStorage.setItem("__flick_probe__", "1");
        window.localStorage.removeItem("__flick_probe__");
      } catch {
        toast.show({ tone: "short", text: "this browser blocks storage. turn off private browsing.", autoDismissMs: 4000 });
        return;
      }
      const hasFunds = balances.usdc > 0 || balances.sol > 0.001;
      setBusy(true);
      try {
        const { keypair, credentialId } = mode === "create" ? await createPasskeyWallet() : await walletFromPasskey();
        if (!linked && hasFunds && wallet.publicKey && !wallet.publicKey.equals(keypair.publicKey)) {
          const pending = toast.show({ tone: "neutral", text: "moving your funds to the passkey wallet", spinner: true });
          await sweepWallet(wallet, keypair.publicKey);
          toast.hide(pending);
        }
        if (!adoptWallet(keypair, credentialId)) {
          toast.show({ tone: "short", text: "this browser blocks storage. turn off private browsing.", autoDismissMs: 4000 });
        }
      } catch (err) {
        const unsupported = err instanceof PasskeyUnsupportedError;
        const cancelled = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
        toast.show({
          tone: cancelled ? "neutral" : "short",
          text: unsupported ? err.message : cancelled ? "passkey cancelled" : "passkey failed. try again.",
          autoDismissMs: 4000,
        });
      } finally {
        setBusy(false);
      }
    },
    [linked, openPositions, toast, wallet, balances.usdc, balances.sol]
  );

  /** Forget this device's wallet; the passkey brings it back. */
  const signOut = useCallback(() => {
    try {
      window.localStorage.removeItem("flick_devnet_wallet_v1");
      window.localStorage.removeItem("flick_passkey_v1");
      window.localStorage.removeItem("flick_onboarded_v1");
    } catch {
      // Nothing stored.
    }
    window.location.reload();
  }, []);

  return { supported, linked, busy, create: () => run("create"), signIn: () => run("sign-in"), signOut };
}
