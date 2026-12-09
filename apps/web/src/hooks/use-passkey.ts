"use client";

import { useCallback, useEffect, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { useToast } from "@/components/toast";
import { useFlickWallet } from "@/components/WalletProvider";
import { clearVault, isVaultWritable } from "@/lib/key-vault";
import {
  adoptImportedWallet,
  adoptWallet,
  createPasskeyWallet,
  currentPasskeyLink,
  parsePrivateKey,
  passkeysAvailable,
  PasskeyNeedsVerifyError,
  PasskeyUnsupportedError,
  walletFromPasskey,
  type PasskeyLink,
} from "@/lib/passkey";
import { sweepWallet } from "@/lib/wallet-sweep";

/**
 * Passkey sign-in & private-key recovery for the embedded wallet. Both flows bring the current
 * browser wallet's funds along (unless it has open positions, which cannot move), then switch the
 * app to the restored or newly created wallet inside the non-extractable IndexedDB key vault.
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
  const [error, setError] = useState<string | null>(null);
  const [pendingCredentialId, setPendingCredentialId] = useState<string | null>(null);

  useEffect(() => {
    setLink(currentPasskeyLink());
    setSupported(passkeysAvailable());
  }, []);

  const linked = link !== null && wallet.publicKey?.toBase58() === link.address;

  const ensureCanSwitch = useCallback(async (): Promise<boolean> => {
    // Audit #9: open positions block the switch even with no free balance, or they would be
    // orphaned under a wallet this device no longer holds.
    if (!linked && openPositions > 0) {
      const msg = "Close your open positions first — they can't move to another wallet.";
      setError(msg);
      toast.show({ tone: "short", text: msg, autoDismissMs: 4500 });
      return false;
    }
    // Verify IndexedDB vault + localStorage are writable before sweeping funds so private browsing can never orphan them.
    try {
      window.localStorage.setItem("__flick_probe__", "1");
      window.localStorage.removeItem("__flick_probe__");
      if (!(await isVaultWritable())) throw new Error("vault blocked");
      return true;
    } catch {
      const msg = "This browser blocks secure key storage. Turn off private browsing to save a wallet.";
      setError(msg);
      toast.show({ tone: "short", text: msg, autoDismissMs: 4500 });
      return false;
    }
  }, [linked, openPositions, toast]);

  const run = useCallback(
    async (mode: "create" | "sign-in", verifyCredId?: string) => {
      if (!(await ensureCanSwitch())) return;
      const hasFunds = balances.usdc > 0 || balances.sol > 0.001;
      setBusy(true);
      setError(null);
      let derivedKeypair: import("@solana/web3.js").Keypair | null = null;
      let sweeping = false;
      try {
        const { keypair, credentialId } =
          mode === "create" && !verifyCredId
            ? await createPasskeyWallet()
            : await walletFromPasskey(verifyCredId);
        derivedKeypair = keypair;
        setPendingCredentialId(null);
        if (!linked && hasFunds && wallet.publicKey && !wallet.publicKey.equals(keypair.publicKey)) {
          sweeping = true;
          const pending = toast.show({ tone: "neutral", text: "Moving your funds to the passkey wallet", spinner: true });
          try {
            await sweepWallet(wallet, keypair.publicKey);
          } finally {
            toast.hide(pending);
          }
          sweeping = false;
        }
        const ok = await adoptWallet(keypair, credentialId, mode === "sign-in");
        if (!ok) {
          const msg = "This browser blocks secure key storage. Turn off private browsing.";
          setError(msg);
          toast.show({ tone: "short", text: msg, autoDismissMs: 4500 });
        }
      } catch (err) {
        if (sweeping) {
          const { diagnoseTxError } = await import("@/lib/tx-error");
          const diag = diagnoseTxError(err, {
            domain: "sweep",
            solBalance: balances.sol,
            fallbackTitle: "Couldn't move funds to new wallet",
          });
          setError(diag.title);
          const fundAndRetrySweep = async () => {
            const funding = toast.show({ tone: "neutral", text: "claiming devnet SOL…", spinner: true });
            try {
              await wallet.fundWallet();
              toast.hide(funding);
              void run(mode, verifyCredId);
            } catch {
              toast.hide(funding);
              toast.show({
                tone: "short",
                text: "Devnet faucet is busy",
                detail: "Tap to try again.",
                action: { label: "Retry", onPress: () => void fundAndRetrySweep() },
              });
            }
          };
          toast.show({
            tone: "short",
            text: diag.title,
            detail: diag.detail,
            action: {
              label: diag.actionLabel,
              onPress: () => {
                if (diag.fixKind === "fund_sol" || diag.fixKind === "fund_usdc") {
                  void fundAndRetrySweep();
                } else {
                  void run(mode, verifyCredId);
                }
              },
            },
          });
          return;
        }
        if (err instanceof PasskeyNeedsVerifyError) {
          setPendingCredentialId(err.credentialId);
          setError(err.message);
          toast.show({ tone: "neutral", text: err.message, autoDismissMs: 5000 });
          return;
        }
        // Clear pending auto-fund flag if creation failed so reopening doesn't auto-fund the wrong wallet.
        if (mode === "create") {
          try {
            window.sessionStorage.removeItem("flick_fund_after_passkey");
          } catch {
            // Ignore.
          }
        }
        const unsupported = err instanceof PasskeyUnsupportedError;
        const cancelled = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
        const msg = unsupported
          ? err.message
          : cancelled
            ? mode === "sign-in"
              ? "No passkey found for this site (or prompt was dismissed). Try 'Continue without passkey' or import your private key."
              : "Passkey prompt was dismissed or blocked. Try again, or use 'Continue without passkey'."
            : "Passkey sign-in failed on this browser. Use 'Continue without passkey' or import your private key.";
        setError(msg);
        toast.show({
          tone: cancelled ? "neutral" : "short",
          text: msg,
          autoDismissMs: 5000,
        });
      } finally {
        derivedKeypair?.secretKey.fill(0);
        setBusy(false);
      }
    },
    [ensureCanSwitch, linked, toast, wallet, balances.usdc, balances.sol]
  );

  const importKey = useCallback(
    async (raw: string) => {
      if (!(await ensureCanSwitch())) return;
      setBusy(true);
      setError(null);
      let importedKeypair: import("@solana/web3.js").Keypair | null = null;
      let sweeping = false;
      try {
        const keypair = parsePrivateKey(raw);
        importedKeypair = keypair;
        const hasFunds = balances.usdc > 0 || balances.sol > 0.001;
        if (!linked && hasFunds && wallet.publicKey && !wallet.publicKey.equals(keypair.publicKey)) {
          sweeping = true;
          const pending = toast.show({ tone: "neutral", text: "Moving your funds to the imported wallet", spinner: true });
          try {
            await sweepWallet(wallet, keypair.publicKey);
          } finally {
            toast.hide(pending);
          }
          sweeping = false;
        }
        if (!(await adoptImportedWallet(keypair))) {
          const msg = "This browser blocks secure key storage. Turn off private browsing.";
          setError(msg);
          toast.show({ tone: "short", text: msg, autoDismissMs: 4500 });
        }
      } catch (err) {
        if (sweeping) {
          const { diagnoseTxError } = await import("@/lib/tx-error");
          const diag = diagnoseTxError(err, {
            domain: "sweep",
            solBalance: balances.sol,
            fallbackTitle: "Couldn't move funds to imported wallet",
          });
          setError(diag.title);
          const fundAndRetryImport = async () => {
            const funding = toast.show({ tone: "neutral", text: "claiming devnet SOL…", spinner: true });
            try {
              await wallet.fundWallet();
              toast.hide(funding);
              void importKey(raw);
            } catch {
              toast.hide(funding);
              toast.show({
                tone: "short",
                text: "Devnet faucet is busy",
                detail: "Tap to try again.",
                action: { label: "Retry", onPress: () => void fundAndRetryImport() },
              });
            }
          };
          toast.show({
            tone: "short",
            text: diag.title,
            detail: diag.detail,
            action: {
              label: diag.actionLabel,
              onPress: () => {
                if (diag.fixKind === "fund_sol" || diag.fixKind === "fund_usdc") {
                  void fundAndRetryImport();
                } else {
                  void importKey(raw);
                }
              },
            },
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Could not import private key.";
        setError(msg);
        toast.show({ tone: "short", text: msg, autoDismissMs: 4500 });
      } finally {
        importedKeypair?.secretKey.fill(0);
        setBusy(false);
      }
    },
    [ensureCanSwitch, linked, toast, wallet, balances.usdc, balances.sol]
  );

  /** Forget this device's wallet vault; the passkey brings it back. */
  const signOut = useCallback(() => {
    void clearVault().finally(() => {
      try {
        window.localStorage.removeItem("flick_passkey_v1");
        window.localStorage.removeItem("flick_onboarded_v1");
      } catch {
        // Nothing stored.
      }
      window.location.reload();
    });
  }, []);

  return {
    supported,
    linked,
    link,
    busy,
    error,
    pendingCredentialId,
    clearError: () => setError(null),
    create: () => run("create"),
    finishCreate: () => (pendingCredentialId ? run("create", pendingCredentialId) : run("create")),
    signIn: () => run("sign-in"),
    importKey,
    signOut,
  };
}
