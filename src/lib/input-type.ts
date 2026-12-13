/**
 * Search input-type detection (roadmap §5.1). Pure and client-safe:
 * one search field accepts a ticker, a mint/wallet/program/token
 * account address, or a transaction signature, and the detected
 * type is shown before the user submits. Address classes that
 * cannot be told apart by shape (mint vs wallet vs program vs
 * token account) are classified server-side on open — the label
 * says so instead of guessing.
 */

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decoded byte length of a base58 string, or null when invalid. */
export function base58DecodedLength(value: string): number | null {
  if (value.length === 0) return null;
  let zeros = 0;
  while (zeros < value.length && value[zeros] === "1") zeros++;
  let bytes = 0;
  let acc = 0;
  // Count decoded length without materialising the bytes.
  const digits: number[] = [];
  for (const ch of value) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    let carry = idx;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] * 58;
      digits[i] = carry % 256;
      carry = Math.floor(carry / 256);
    }
    while (carry > 0) {
      digits.push(carry % 256);
      carry = Math.floor(carry / 256);
    }
  }
  bytes = digits.length;
  acc = zeros + bytes;
  // All-"1" strings decode to that many zero bytes.
  if (bytes === 0) return zeros;
  return acc;
}

export type DetectedInputType =
  | "transaction-signature"
  | "solana-address"
  | "ticker"
  | "empty";

export interface DetectedInput {
  type: DetectedInputType;
  /** User-facing label for the detected type. */
  label: string;
}

export function detectInputType(raw: string): DetectedInput {
  const value = raw.trim();
  if (value.length === 0) return { type: "empty", label: "" };
  const decoded = base58DecodedLength(value);
  if (decoded === 64) {
    return {
      type: "transaction-signature",
      label: "Detected: transaction signature — opens the transaction reconstruction.",
    };
  }
  if (decoded === 32) {
    return {
      type: "solana-address",
      label:
        "Detected: Solana address — classified on open as mint, wallet, program, token account or PDA.",
    };
  }
  return {
    type: "ticker",
    label:
      "Detected: ticker search — if several tokens match, you choose which one.",
  };
}
