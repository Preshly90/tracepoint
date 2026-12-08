"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ConnectionProvider, WalletProvider as AdapterWalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { WalletError } from "@solana/wallet-adapter-base";
import { DEVNET_RPC_URL } from "@/lib/proof";

/**
 * Solana wallet wiring for TRACEPOINT — devnet only.
 *
 * ConnectionProvider pins the cluster to devnet (see src/lib/proof.ts).
 * Adapters: Phantom and Solflare. No wallet is ever connected silently:
 * the user picks a wallet in the modal and approves in the wallet itself.
 */

interface WalletErrorState {
  error: string | null;
  clearError: () => void;
}

const WalletErrorContext = createContext<WalletErrorState>({
  error: null,
  clearError: () => {},
});

export function useWalletError(): WalletErrorState {
  return useContext(WalletErrorContext);
}

function friendlyWalletError(error: Error): string {
  const message = error.message ?? "";
  if (
    error instanceof WalletError &&
    (error.name === "WalletNotReadyError" || /not installed|not found|not detected/i.test(message))
  ) {
    return "No Solana wallet detected in this browser. Install Phantom or Solflare, then try again.";
  }
  if (/rejected|denied|declined|cancelled|canceled/i.test(message)) {
    return "The connection request was rejected in your wallet. Nothing was connected.";
  }
  if (/timeout|timed out/i.test(message)) {
    return "The wallet did not respond in time. Check the wallet app and try again.";
  }
  return message || "The wallet connection failed. Try again.";
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);

  const endpoint = useMemo(() => DEVNET_RPC_URL, []);
  const wallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [],
  );

  const onError = useCallback((err: Error) => {
    setError(friendlyWalletError(err));
  }, []);
  const clearError = useCallback(() => setError(null), []);

  const errorState = useMemo(
    () => ({ error, clearError }),
    [error, clearError],
  );

  return (
    <ConnectionProvider endpoint={endpoint}>
      <AdapterWalletProvider wallets={wallets} autoConnect onError={onError}>
        <WalletModalProvider>
          <WalletErrorContext.Provider value={errorState}>
            {children}
          </WalletErrorContext.Provider>
        </WalletModalProvider>
      </AdapterWalletProvider>
    </ConnectionProvider>
  );
}
