import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  arcLength,
  buildExitImpactRows,
  countFindingsBySeverity,
  dialNeedleTip,
  donutSegments,
  exitRowSeverity,
  topHoldersShare,
  verdictDialPosition,
} from "../src/lib/infographics";
import {
  ExitImpactBars,
  HolderDonut,
  SignalSummary,
} from "../src/components/infographics";
import { baseOnchain, baseToken } from "./fixtures";
import type { Finding } from "../src/lib/signals/types";

const SAMPLE_FINDINGS: Finding[] = [
  { id: "a", severity: "high", title: "High one", summary: "s", evidence: [], uncertainty: "u" },
  { id: "b", severity: "high", title: "High two", summary: "s", evidence: [], uncertainty: "u" },
  { id: "c", severity: "watch", title: "Watch one", summary: "s", evidence: [], uncertainty: "u" },
  { id: "d", severity: "info", title: "Info one", summary: "s", evidence: [], uncertainty: "u" },
];

describe("topHoldersShare", () => {
  it("sums the listed holders' percentages", () => {
    // Fixture holders: 5 + 4 + 3 + 2 + 1 = 15%.
    assert.equal(topHoldersShare(baseOnchain().topHolders), 15);
  });

  it("returns null with no holders or no percentages", () => {
    assert.equal(topHoldersShare([]), null);
    assert.equal(
      topHoldersShare([{ address: "X", amount: "1", pct: null }]),
      null,
    );
  });

  it("clamps the sum to 0–100", () => {
    assert.equal(
      topHoldersShare([
        { address: "A", amount: "1", pct: 80 },
        { address: "B", amount: "1", pct: 40 },
      ]),
      100,
    );
  });
});

describe("donutSegments", () => {
  it("splits a share and the rest to 100", () => {
    assert.deepEqual(donutSegments(45.6), { sharePct: 45.6, restPct: 54.4 });
    assert.deepEqual(donutSegments(0), { sharePct: 0, restPct: 100 });
    assert.deepEqual(donutSegments(100), { sharePct: 100, restPct: 0 });
  });

  it("clamps out-of-range shares", () => {
    assert.deepEqual(donutSegments(150), { sharePct: 100, restPct: 0 });
    assert.deepEqual(donutSegments(-5), { sharePct: 0, restPct: 100 });
  });
});

describe("arcLength", () => {
  it("is half the circumference at fraction 0.5", () => {
    assert.ok(Math.abs(arcLength(0.5, 80) - Math.PI * 80) < 0.001);
    assert.equal(arcLength(0, 80), 0);
    assert.ok(Math.abs(arcLength(1, 80) - 2 * Math.PI * 80) < 0.001);
  });
});

describe("buildExitImpactRows", () => {
  it("reproduces the engine's 1% / 5% / 10% rows", () => {
    // Ao Oni figures from a real investigation: liquidity $11,969,
    // price $0.00009144417013, supply 953,891,718 tokens (6 decimals).
    // 5% sell ≈ $4,361 into reserve $5,984.50 → impact ≈ 42.2%.
    const result = buildExitImpactRows(
      11_969,
      0.00009144417013,
      "953891718000000",
      6,
    );
    assert.ok("rows" in result);
    assert.equal(result.rows.length, 3);
    assert.deepEqual(
      result.rows.map((r) => r.fraction),
      [0.01, 0.05, 0.1],
    );
    assert.ok(Math.abs(result.rows[0].estimatedImpactPct - 12.7) < 0.2);
    assert.ok(Math.abs(result.rows[1].estimatedImpactPct - 42.2) < 0.2);
    assert.ok(Math.abs(result.rows[2].estimatedImpactPct - 59.3) < 0.2);
    assert.ok(Math.abs(result.rows[1].sellValueUsd - 4361) < 2);
  });

  it("reports the honest reason when an input is missing", () => {
    const noLiq = buildExitImpactRows(null, 1, "1000000", 6);
    assert.ok("unavailable" in noLiq && noLiq.unavailable.includes("Liquidity was not reported"));
    const noPrice = buildExitImpactRows(1000, null, "1000000", 6);
    assert.ok("unavailable" in noPrice && noPrice.unavailable.includes("Price was not reported"));
    const noSupply = buildExitImpactRows(1000, 1, null, 6);
    assert.ok("unavailable" in noSupply && noSupply.unavailable.includes("Total supply was not reported"));
  });
});

describe("exitRowSeverity", () => {
  it("mirrors the engine thresholds", () => {
    assert.equal(exitRowSeverity(0.01, 25), "bad");
    assert.equal(exitRowSeverity(0.01, 20), "ok");
    assert.equal(exitRowSeverity(0.05, 25), "warn");
    assert.equal(exitRowSeverity(0.1, 60), "warn");
    assert.equal(exitRowSeverity(0.1, 30), "ok");
    assert.equal(exitRowSeverity(0.05, 5), "ok");
  });
});

describe("verdict dial", () => {
  it("places each verdict level at its quarter midpoint", () => {
    assert.equal(verdictDialPosition("low"), 12.5);
    assert.equal(verdictDialPosition("moderate"), 37.5);
    assert.equal(verdictDialPosition("elevated"), 62.5);
    assert.equal(verdictDialPosition("high"), 87.5);
  });

  it("puts the needle at the left, top and right ends", () => {
    const left = dialNeedleTip(0);
    assert.ok(Math.abs(left.x - 20) < 0.001 && Math.abs(left.y - 100) < 0.001);
    const top = dialNeedleTip(50);
    assert.ok(Math.abs(top.x - 100) < 0.001 && Math.abs(top.y - 20) < 0.001);
    const right = dialNeedleTip(100);
    assert.ok(Math.abs(right.x - 180) < 0.001 && Math.abs(right.y - 100) < 0.001);
  });

  it("counts findings by severity", () => {
    assert.deepEqual(countFindingsBySeverity(SAMPLE_FINDINGS), {
      high: 2,
      watch: 1,
      info: 1,
    });
    assert.deepEqual(countFindingsBySeverity([]), { high: 0, watch: 0, info: 0 });
  });
});

describe("HolderDonut rendering", () => {
  it("renders the share and the holder rows from real data", () => {
    const html = renderToStaticMarkup(
      createElement(HolderDonut, { holders: baseOnchain().topHolders }),
    );
    assert.ok(html.includes("15.0%"));
    assert.ok(html.includes("top 10 holders"));
    assert.ok(html.includes("Holder…1111"));
    assert.ok(html.includes("Rest of supply"));
  });

  it("shows the honest empty state with no holder data", () => {
    const html = renderToStaticMarkup(createElement(HolderDonut, { holders: [] }));
    assert.ok(html.includes("No holder data available"));
    assert.ok(!html.includes("<svg"));
  });

  it("shows the honest empty state without percentages", () => {
    const html = renderToStaticMarkup(
      createElement(HolderDonut, { holders: [{ address: "X", amount: "1", pct: null }] }),
    );
    assert.ok(html.includes("Holder percentages unavailable"));
  });
});

describe("ExitImpactBars rendering", () => {
  it("renders the three sell rows from real data", () => {
    const html = renderToStaticMarkup(createElement(ExitImpactBars, { token: baseToken() }));
    assert.ok(html.includes("Sell 1% of supply"));
    assert.ok(html.includes("Sell 5% of supply"));
    assert.ok(html.includes("Sell 10% of supply"));
    assert.ok(html.includes("price impact"));
    assert.ok(html.includes("Estimate only"));
  });

  it("shows the honest empty state without liquidity", () => {
    const html = renderToStaticMarkup(
      createElement(ExitImpactBars, { token: baseToken({ liquidityUsd: null }) }),
    );
    assert.ok(html.includes("Exit impact could not be estimated"));
    assert.ok(html.includes("Liquidity was not reported"));
  });
});

describe("SignalSummary rendering", () => {
  it("renders the verdict headline and the severity counts", () => {
    const html = renderToStaticMarkup(
      createElement(SignalSummary, {
        findings: SAMPLE_FINDINGS,
        verdict: {
          level: "high",
          headline: "Multiple high-severity flags — treat with caution",
          text: "Details.",
        },
      }),
    );
    assert.ok(html.includes("Multiple high-severity flags"));
    assert.ok(html.includes("2 high"));
    assert.ok(html.includes("1 watch"));
    assert.ok(html.includes("1 info"));
    assert.ok(html.includes("Risk gauge"));
  });
});
