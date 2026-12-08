"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useWalletError } from "@/components/WalletProvider";

/**
 * Connect button for the site nav. Renders the wallet-adapter modal button
 * (which lists installed wallets, or explains that none is installed) and
 * surfaces connection errors — no wallet installed, request rejected,
 * wallet unresponsive — as a dismissible message under the button.
 * Disconnect is offered by the same button once connected.
 */
export function WalletButton() {
  const { connected, publicKey } = useWallet();
  const { error, clearError } = useWalletError();

  return (
    <div className="relative">
      <WalletMultiButton />
      {connected && publicKey ? (
        <span className="sr-only">
          Connected as {publicKey.toBase58()}
        </span>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="absolute right-0 z-50 mt-2 w-72 rounded-xl border border-signal-warn/40 bg-ink-900 p-3 text-left shadow-lg shadow-black/50"
        >
          <p className="text-sm font-semibold text-signal-warn">
            Wallet connection failed
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-mist-300">
            {error}
          </p>
          <button
            type="button"
            onClick={clearError}
            className="mt-2 min-h-9 rounded-lg border border-ink-600 px-3 text-xs font-semibold text-mist-100 hover:bg-ink-800"
          >
            Dismiss
          </button>
        </div>
      ) : null}
    </div>
  );
}
