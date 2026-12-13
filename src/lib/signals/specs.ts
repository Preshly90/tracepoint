/**
 * Detector specifications (roadmap §4.5).
 *
 * Every detector declares its required and optional inputs, the
 * minimum evidence it needs, when it reports "not enough data"
 * instead of "not detected", and the assumptions behind its
 * verdicts. The methodology panel renders this registry, so what
 * the product claims each check does is the same declaration the
 * coverage report is judged against.
 */

export interface DetectorSpec {
  checkId: string;
  title: string;
  /** Inputs without which the check cannot run at all. */
  requiredInputs: string[];
  /** Inputs that improve confidence when present. */
  optionalInputs: string[];
  /** Minimum evidence before any verdict is issued. */
  minimumEvidence: string;
  /** When the outcome is "not enough data" rather than "not detected". */
  unavailableWhen: string;
  /** Assumptions a reader must know to interpret the verdict. */
  assumptions: string[];
}

export const DETECTOR_SPECS: DetectorSpec[] = [
  {
    checkId: "liquidity-deterioration",
    title: "Liquidity deterioration",
    requiredInputs: ["Reported liquidity (USD)", "Price history"],
    optionalInputs: ["Historical liquidity series", "Per-pool reserve snapshots"],
    minimumEvidence:
      "A current liquidity figure plus a price history window; a trend claim needs at least two comparable liquidity observations.",
    unavailableWhen:
      "Liquidity is unreported, or no comparable earlier observation exists — the outcome is not enough data, never a clean bill of health.",
    assumptions: [
      "CoinGecko exposes only current per-pool reserves; there is no historical liquidity series unless snapshots were recorded.",
      "Aggregate liquidity is a lower bound: pools the data source does not track are not counted.",
    ],
  },
  {
    checkId: "volume-anomalies",
    title: "Volume anomalies",
    requiredInputs: ["Daily volume series"],
    optionalInputs: ["Per-pool volume history"],
    minimumEvidence:
      "Enough daily volume points to form a baseline before any spike or collapse is claimed.",
    unavailableWhen:
      "The volume series is missing or too short for a baseline.",
    assumptions: [
      "Volume is as reported by the data source; wash trading is not filtered.",
      "A spike is an observation, not evidence of manipulation by itself.",
    ],
  },
  {
    checkId: "price-liquidity-divergence",
    title: "Price–liquidity divergence",
    requiredInputs: ["Price history", "Reported liquidity (USD)"],
    optionalInputs: ["Historical liquidity series"],
    minimumEvidence:
      "Aligned price and liquidity observations over the same window.",
    unavailableWhen:
      "Price or liquidity history is missing for the window being compared.",
    assumptions: [
      "Windows are aligned on common timestamps; unmatched points are dropped, not interpolated.",
    ],
  },
  {
    checkId: "exit-impact",
    title: "Exit impact",
    requiredInputs: ["Reported liquidity (USD) or per-pool reserves"],
    optionalInputs: [
      "Per-pool fees",
      "Pool model per DEX (constant-product vs concentrated liquidity)",
      "Jupiter route quote for comparison",
    ],
    minimumEvidence:
      "At least one pool with reported reserves, or a reported aggregate liquidity figure.",
    unavailableWhen:
      "No reserves are reported, or every pool uses a concentrated-liquidity model the estimator does not support — no precise estimate is issued for unsupported CLMM pools.",
    assumptions: [
      "Constant-product model with reserves split 50/50 by value unless per-pool data says otherwise.",
      "Reserves are fixed while the simulated sale executes; other traders are not modelled.",
      "A Jupiter quote, when shown, is indicative and time-sensitive, not a guaranteed execution price.",
    ],
  },
  {
    checkId: "holder-authority",
    title: "Holder concentration and authorities",
    requiredInputs: [
      "Verified mint account (owner-checked SPL Token or Token-2022)",
      "Sampled top 10 token accounts",
    ],
    optionalInputs: ["Owner resolution for sampled token accounts"],
    minimumEvidence:
      "A mint account whose owner program is verified, plus the sampled largest token accounts.",
    unavailableWhen:
      "The mint account is missing, owned by an unsupported program, or the largest-accounts sample could not be fetched.",
    assumptions: [
      "Concentration is owner concentration among the sampled top 10 token accounts, not a definitive top-holder ranking.",
      "Accounts whose owner could not be resolved are counted as unattributed, never assumed to be distinct wallets.",
      "A revoked authority is read from the mint account; an unreadable authority is unknown, not revoked.",
    ],
  },
];

export function detectorSpec(checkId: string): DetectorSpec | null {
  return DETECTOR_SPECS.find((s) => s.checkId === checkId) ?? null;
}
