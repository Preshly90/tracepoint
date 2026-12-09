/**
 * Tests for shareable investigation reports (Phase 4, spec §6):
 * stable report IDs, JSON export completeness, the bounded store, and
 * verification logic (recompute matches, tamper fails, wrong network
 * fails, missing memo fails). All fixtures are invented test data.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { buildMemo } from "../src/lib/memo";
import { runAllSignals } from "../src/lib/signals/index";
import { buildFixtureInvestigation } from "../src/lib/data-source";
import { makeInput } from "./fixtures";
import {
  __clearReportStore,
  __reportStoreSize,
  buildReport,
  buildReportExport,
  checkReportIntegrity,
  getReport,
  listReports,
  reportExportFilename,
  reportIdForFingerprint,
  reportUrl,
  storeReport,
  validateReportRequest,
  MAX_STORED_REPORTS,
  REPORT_ID_PREFIX,
} from "../src/lib/reports";
import {
  fingerprintMemo,
  verifyAgainstTransaction,
  MEMO_PROGRAM_ID,
} from "../src/lib/proof";

/** A realistic memo built from the fixture investigation. */
function fixtureMemo(generatedAt = "2026-12-08T05:00:00.000Z") {
  const fixture = buildFixtureInvestigation("FIXT", generatedAt);
  const { findings, unavailable } = runAllSignals({
    token: fixture.token,
    chart: fixture.chart,
    onchain: fixture.onchain,
    series: {
      volume: fixture.volumeSeries ?? undefined,
      liquidity: fixture.liquiditySeries ?? undefined,
    },
  });
  return buildMemo({
    token: fixture.token,
    chart: fixture.chart,
    onchain: fixture.onchain,
    findings,
    unavailable,
    generatedAt,
  });
}

describe("stable report IDs", () => {
  it("same memo content → same report id (even with different key order)", async () => {
    const memo = fixtureMemo();
    const a = await buildReport({ memo });
    const reordered = JSON.parse(JSON.stringify(memo)) as typeof memo;
    // Rebuild the memo object with keys in reverse order: canonicalisation
    // must make the fingerprint — and therefore the id — identical.
    const reversed = Object.fromEntries(
      Object.entries(reordered).reverse(),
    ) as typeof memo;
    const b = await buildReport({ memo: reversed });
    assert.equal(a.id, b.id);
    assert.equal(a.fingerprint, b.fingerprint);
    assert.ok(a.id.startsWith(REPORT_ID_PREFIX));
  });

  it("changed content → different report id", async () => {
    const memo = fixtureMemo();
    const a = await buildReport({ memo });
    const changed = {
      ...memo,
      findings: [
        ...memo.findings,
        {
          id: "extra-finding",
          severity: "watch" as const,
          title: "Extra finding",
          summary: "Added after the first report.",
          evidence: [],
          uncertainty: "Test-only.",
        },
      ],
    };
    const b = await buildReport({ memo: changed });
    assert.notEqual(a.id, b.id);
    assert.notEqual(a.fingerprint, b.fingerprint);
  });

  it("reportIdForFingerprint is the first 16 hex of the fingerprint", async () => {
    const memo = fixtureMemo();
    const fingerprint = await fingerprintMemo(memo);
    assert.equal(
      reportIdForFingerprint(fingerprint),
      `${REPORT_ID_PREFIX}${fingerprint.slice(0, 16)}`,
    );
  });

  it("reportUrl is the public report path", () => {
    assert.equal(reportUrl("rpt-0123456789abcdef"), "/reports/rpt-0123456789abcdef");
  });
});

describe("report contents", () => {
  it("carries findings, evidence, methodology, limitations, coverage and fingerprint", async () => {
    const memo = fixtureMemo();
    const report = await buildReport({ memo, anchorTx: "Sig111111111111111111111111111111111111111111111111111111111111" });
    assert.equal(report.version, memo.version);
    assert.equal(report.methodologyVersion, memo.methodologyVersion);
    assert.deepEqual(report.findings, memo.findings);
    assert.deepEqual(report.evidence, memo.evidence);
    assert.equal(report.anchorTx, "Sig111111111111111111111111111111111111111111111111111111111111");
    assert.match(report.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(report.coverage.findingsCount, memo.findings.length);
    assert.equal(report.coverage.evidenceCount, memo.evidence.length);
    assert.equal(report.coverage.unavailableCount, memo.unavailable.length);
    assert.ok(report.limitations.includes(memo.disclaimer));
    assert.equal(report.token.address, memo.tokenAddress);
    assert.equal(report.generatedAt, memo.generatedAt);
  });
});

describe("JSON export", () => {
  it("contains all required fields (findings, sources, timestamps, methodology, limitations, fingerprint)", async () => {
    const memo = fixtureMemo();
    const report = await buildReport({ memo });
    const exported = buildReportExport(report, "2026-12-09T07:00:00.000Z");
    assert.equal(exported.format, "tracepoint-report");
    assert.equal(exported.formatVersion, 1);
    assert.equal(exported.exportedAt, "2026-12-09T07:00:00.000Z");
    const r = exported.report;
    assert.ok(Array.isArray(r.findings));
    assert.ok(r.findings.length > 0);
    assert.ok(Array.isArray(r.evidence));
    assert.ok(r.evidence.length > 0);
    for (const ev of r.evidence) {
      assert.equal(typeof ev.source, "string");
      assert.equal(typeof ev.capturedAt, "string");
    }
    assert.equal(typeof r.generatedAt, "string");
    assert.equal(typeof r.methodology, "string");
    assert.equal(typeof r.methodologyVersion, "string");
    assert.ok(Array.isArray(r.limitations) && r.limitations.length > 0);
    assert.match(r.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(typeof r.coverage.findingsCount, "number");
    // The export round-trips through JSON unchanged.
    assert.deepEqual(JSON.parse(JSON.stringify(exported)), exported);
  });

  it("export filename names the report id", async () => {
    const report = await buildReport({ memo: fixtureMemo() });
    assert.equal(
      reportExportFilename(report),
      `tracepoint-report-${report.id}.json`,
    );
  });
});

describe("bounded in-memory store", () => {
  beforeEach(() => {
    __clearReportStore();
  });

  it("stores and retrieves a report by id", async () => {
    const report = await buildReport({ memo: fixtureMemo() });
    storeReport(report);
    assert.deepEqual(getReport(report.id), report);
    assert.equal(__reportStoreSize(), 1);
  });

  it("returns null for an unknown id", () => {
    assert.equal(getReport("rpt-0000000000000000"), null);
  });

  it("evicts the oldest entries past the cap", async () => {
    for (let i = 0; i < MAX_STORED_REPORTS + 5; i++) {
      const memo = fixtureMemo(
        `2026-12-08T05:${String(i % 60).padStart(2, "0")}:00.000Z`,
      );
      // Vary the token address so each memo has a distinct fingerprint.
      const varied = { ...memo, tokenAddress: `${memo.tokenAddress.slice(0, -2)}${String(i).padStart(2, "0")}` };
      storeReport(await buildReport({ memo: varied }));
    }
    assert.equal(__reportStoreSize(), MAX_STORED_REPORTS);
  });

  it("listReports returns newest first", async () => {
    const older = await buildReport({ memo: fixtureMemo("2026-12-08T05:00:00.000Z") });
    const newer = await buildReport({ memo: fixtureMemo("2026-12-08T06:00:00.000Z") });
    storeReport(older);
    storeReport(newer);
    const listed = listReports();
    assert.equal(listed[0].id, newer.id);
    assert.equal(listed[1].id, older.id);
  });
});

describe("validateReportRequest", () => {
  it("accepts a memo and normalises anchorTx", () => {
    const memo = fixtureMemo();
    const result = validateReportRequest({ memo, anchorTx: "  SigABC  " });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.anchorTx, "SigABC");
  });

  it("rejects a missing memo and a malformed memo", () => {
    assert.equal(validateReportRequest({}).ok, false);
    assert.equal(validateReportRequest(null).ok, false);
    assert.equal(validateReportRequest("nope").ok, false);
    const memo = fixtureMemo();
    const { version, ...withoutVersion } = memo;
    void version;
    assert.equal(validateReportRequest({ memo: withoutVersion }).ok, false);
    assert.equal(
      validateReportRequest({ memo, anchorTx: 42 }).ok,
      false,
    );
  });
});

describe("verification logic", () => {
  it("recompute matches for an intact stored report", async () => {
    const report = await buildReport({ memo: fixtureMemo() });
    const integrity = await checkReportIntegrity(report);
    assert.equal(integrity.matches, true);
    assert.equal(integrity.recomputedFingerprint, report.fingerprint);
  });

  it("tamper fails: changing the memo after build breaks the match", async () => {
    const report = await buildReport({ memo: fixtureMemo() });
    const tampered: typeof report = {
      ...report,
      memo: {
        ...report.memo,
        findings: [
          ...report.memo.findings,
          {
            id: "forged",
            severity: "info" as const,
            title: "Forged finding",
            summary: "Inserted after the report was built.",
            evidence: [],
            uncertainty: "Test-only.",
          },
        ],
      },
    };
    const integrity = await checkReportIntegrity(tampered);
    assert.equal(integrity.matches, false);
    assert.notEqual(integrity.recomputedFingerprint, report.fingerprint);
  });

  it("tamper fails: changing the recorded fingerprint breaks the match", async () => {
    const report = await buildReport({ memo: fixtureMemo() });
    const tampered = { ...report, fingerprint: "0".repeat(64) };
    const integrity = await checkReportIntegrity(tampered);
    assert.equal(integrity.matches, false);
  });

  it("wrong network fails: a mainnet transaction never verifies", async () => {
    const memo = fixtureMemo();
    const fingerprint = await fingerprintMemo(memo);
    const mainnetTx = {
      transaction: {
        message: {
          accountKeys: [MEMO_PROGRAM_ID],
          instructions: [
            { programIdIndex: 0, data: Buffer.from(fingerprint, "utf8") },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
    const result = verifyAgainstTransaction(null, fingerprint, null, mainnetTx);
    assert.equal(result.wrongNetwork, true);
    assert.equal(result.network, "mainnet");
    assert.equal(result.match, false);
    assert.match(result.detail, /mainnet/i);
  });

  it("missing memo fails: a devnet transaction without a memo cannot anchor", async () => {
    const memo = fixtureMemo();
    const fingerprint = await fingerprintMemo(memo);
    const txWithoutMemo = {
      transaction: {
        message: { accountKeys: [], instructions: [] },
      },
      meta: { logMessages: [] },
    } as never;
    const result = verifyAgainstTransaction(txWithoutMemo, fingerprint);
    assert.equal(result.txFound, true);
    assert.equal(result.memoFound, false);
    assert.equal(result.match, false);
    assert.match(result.detail, /no Memo/i);
  });

  it("a memo that recomputes differently fails even when the chain matches", async () => {
    const memo = fixtureMemo();
    const fingerprint = await fingerprintMemo(memo);
    const otherMemo = fixtureMemo("2026-12-08T06:00:00.000Z");
    const recomputedOther = await fingerprintMemo(otherMemo);
    const tx = {
      transaction: {
        message: {
          accountKeys: [MEMO_PROGRAM_ID],
          instructions: [
            { programIdIndex: 0, data: Buffer.from(fingerprint, "utf8") },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
    const result = verifyAgainstTransaction(tx, fingerprint, recomputedOther);
    assert.equal(result.match, true);
    assert.equal(result.recomputedMatch, false);
    assert.match(result.detail, /recomputes to a different fingerprint/i);
  });

  it("an untouched memo verifies end to end (recompute + chain match)", async () => {
    const memo = fixtureMemo();
    const fingerprint = await fingerprintMemo(memo);
    const tx = {
      transaction: {
        message: {
          accountKeys: [MEMO_PROGRAM_ID],
          instructions: [
            { programIdIndex: 0, data: Buffer.from(fingerprint, "utf8") },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
    const result = verifyAgainstTransaction(tx, fingerprint, fingerprint);
    assert.equal(result.match, true);
    assert.equal(result.memoFound, true);
    assert.equal(result.network, "devnet");
    assert.equal(result.recomputedMatch, true);
  });

  it("makeInput still builds a memo the report layer accepts", () => {
    const input = makeInput();
    const { findings, unavailable } = runAllSignals(input);
    const memo = buildMemo({
      token: input.token,
      chart: [],
      onchain: input.onchain,
      findings,
      unavailable,
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.equal(validateReportRequest({ memo }).ok, true);
  });
});
