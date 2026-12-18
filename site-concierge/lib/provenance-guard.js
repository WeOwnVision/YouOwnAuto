/**
 * ProvenanceGuard for Open Agentic Web / nsDeploy Runtimes (MIT License)
 *
 * Captures both local website_* tool receipts AND remote partner agent_result
 * spans emitted on TraceBus (avoiding runner.js's 240-char resultPreview truncation).
 * Deterministically verifies whether VINs, NHTSA campaign IDs, verdicts, and numeric
 * metrics (recalls, complaints, MPG, crash star ratings, USD prices) in the front
 * agent's final reply actually match verified tool/partner evidence from that turn.
 */

const RECALL_KEY_RE = /recall/i;
const COMPLAINT_KEY_RE = /complaint/i;
const MPG_KEY_RE = /mpg/i;
const STAR_KEY_RE = /(?:overall|front|side|rollover|safetyRating|crashRating)/i;
const PRICE_KEY_RE = /(?:price|cost|annualFuelCostUsd|askingPrice)/i;
const TOTAL_OR_RANGE_RE = /^(?:total|min|median|max)$/i;

function parseCount(raw) {
  const n = Number(String(raw || "").replaceAll(",", ""));
  return Number.isFinite(n) ? n : null;
}

function isModelYearBeforeLabel(text, matchIndex, rawNumber) {
  if (String(rawNumber).includes(",")) return false;
  const n = Number(rawNumber);
  if (!Number.isInteger(n) || n < 1980 || n > 2035) return false;
  const prefix = text.slice(Math.max(0, matchIndex - 24), matchIndex);
  return /(?:^|\b(?:the|for|from|in|of|my|these|those|all)\s+)$/i.test(prefix);
}

function collectMetricPoolsFromObject(value, keyPath, pools) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectMetricPoolsFromObject(item, keyPath, pools);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      collectMetricPoolsFromObject(v, keyPath ? `${keyPath}.${k}` : k, pools);
    }
    return;
  }
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())
        ? Number(value.trim())
        : null;
  if (num === null || !Number.isFinite(num)) return;

  const leaf = keyPath.split(".").pop() || "";
  if (/^(?:totalRecalls|recalls)$/i.test(leaf) || (TOTAL_OR_RANGE_RE.test(leaf) && RECALL_KEY_RE.test(keyPath))) {
    pools.recalls.add(num);
  }
  if (/^(?:totalComplaints|ownerComplaints|complaints)$/i.test(leaf) || (TOTAL_OR_RANGE_RE.test(leaf) && COMPLAINT_KEY_RE.test(keyPath))) {
    pools.complaints.add(num);
  }
  if (MPG_KEY_RE.test(leaf) || (TOTAL_OR_RANGE_RE.test(leaf) && MPG_KEY_RE.test(keyPath)) || (keyPath.includes("fuelEconomy") && /^(?:combined|city|highway)$/i.test(leaf))) {
    pools.mpg.add(num);
  }
  if ((STAR_KEY_RE.test(leaf) || (keyPath.includes("safetyRatings") && /^(?:overall|front|side|rollover)$/i.test(leaf))) && num >= 1 && num <= 5) {
    pools.stars.add(num);
  }
  if (PRICE_KEY_RE.test(leaf) || (TOTAL_OR_RANGE_RE.test(leaf) && PRICE_KEY_RE.test(keyPath)) || (keyPath.includes("fuelEconomy") && leaf === "annual")) {
    pools.prices.add(Math.round(num));
  }
}

export class ProvenanceGuard {
  /**
   * @param {{ frontMan?: string, topOrigin?: string }} [options]
   */
  constructor(options = {}) {
    this.frontMan = options.frontMan || "";
    this.topOrigin = options.topOrigin || "";
    this.turnReceipts = [];
    this.turnRemoteResults = [];
    this.turnToolCalls = [];
    this.lastVerification = null;
    this.listeners = new Set();
  }

  /**
   * Clear per-turn captured receipts when a new turn starts.
   */
  resetTurn() {
    this.turnReceipts = [];
    this.turnRemoteResults = [];
    this.turnToolCalls = [];
  }

  /**
   * Record a full untruncated local action receipt.
   *
   * @param {string} toolName
   * @param {object} args
   * @param {object} result
   */
  recordReceipt(toolName, args, result) {
    this.turnReceipts.push({
      tool: toolName,
      args,
      result,
      recordedAt: new Date().toISOString(),
    });
  }

  /**
   * Subscribe to an nsDeploy TraceBus instance to track turns, tool calls,
   * remote partner agent_result payloads (untruncated), and final front-agent replies.
   *
   * @param {EventTarget} traceBus
   * @returns {() => void} Unsubscribe callback
   */
  attachTraceBus(traceBus) {
    const handler = (event) => {
      const ev = event?.detail;
      if (!ev) return;

      if (ev.phase === "start" && ev.kind === "run") {
        this.resetTurn();
        return;
      }

      if (ev.phase === "end" && ev.kind === "tool") {
        this.turnToolCalls.push({
          tool: ev.tool,
          origin: ev.origin,
          status: ev.status || "ok",
          resultPreview: ev.resultPreview || "",
        });
        return;
      }

      if (ev.phase === "note" && ev.kind === "agent_result") {
        const isTopFrontAgent =
          this.frontMan &&
          ev.agent === this.frontMan &&
          (!this.topOrigin || !ev.origin || ev.origin === this.topOrigin);

        if (!isTopFrontAgent && ev.text) {
          // Remote partner or specialist agent result: capture full untruncated text.
          this.turnRemoteResults.push({
            agent: ev.agent || "partner",
            origin: ev.origin || "",
            network: ev.network || "",
            text: String(ev.text),
          });
          return;
        }

        if (isTopFrontAgent || !this.frontMan) {
          this.lastVerification = this.verifyResponse(ev.text || "");
          for (const cb of this.listeners) {
            try {
              cb(this.lastVerification);
            } catch {
              // Listener errors must never disrupt runtime tracing.
            }
          }
        }
      }
    };

    traceBus.addEventListener("event", handler);
    return () => traceBus.removeEventListener("event", handler);
  }

  /**
   * Register a callback invoked whenever a front-agent reply is verified.
   *
   * @param {(report: object) => void} listener
   * @returns {() => void}
   */
  onVerified(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Extract verifiable automotive tokens (17-char VINs, NHTSA campaign IDs, verdict tags)
   * and metric-labeled numeric claims (recalls, complaints, MPG, star ratings, USD prices)
   * from arbitrary text.
   *
   * @param {string} text
   */
  static extractClaims(text) {
    const raw = String(text || "");
    const upper = raw.toUpperCase();
    const vins = Array.from(new Set(upper.match(/\b[A-HJ-NPR-Z0-9]{17}\b/g) || []));
    const campaigns = Array.from(new Set(upper.match(/\b\d{2}[VEC]\d{6}\b/g) || []));
    const verdicts = Array.from(
      new Set(
        upper.match(
          /\b(?:VERIFIED_CLEAN|CLAIM_MISMATCH|CAUTION_TELEMETRY|LOW_CONCERN|MODERATE_CONCERN|HIGH_CONCERN)\b/g
        ) || []
      )
    );

    const numbers = [];
    const seen = new Set();
    const pushNumber = (kind, value, snippet) => {
      if (value === null || !Number.isFinite(value)) return;
      const key = `${kind}:${value}`;
      if (seen.has(key)) return;
      seen.add(key);
      numbers.push({ kind, value, raw: snippet });
    };

    for (const re of [
      /\b(\d[\d,]*)\s+(?:[a-z-]+\s+){0,2}recalls?\b/gi,
      /\brecalls?\s*[:=]\s*(\d[\d,]*)\b/gi,
    ]) {
      for (const m of raw.matchAll(re)) {
        if (!isModelYearBeforeLabel(raw, m.index ?? 0, m[1])) {
          pushNumber("recalls", parseCount(m[1]), m[0]);
        }
      }
    }

    for (const re of [
      /\b(\d[\d,]*)\s+(?:[a-z-]+\s+){0,2}complaints?\b/gi,
      /\bcomplaints?\s*[:=]\s*(\d[\d,]*)\b/gi,
    ]) {
      for (const m of raw.matchAll(re)) {
        if (!isModelYearBeforeLabel(raw, m.index ?? 0, m[1])) {
          pushNumber("complaints", parseCount(m[1]), m[0]);
        }
      }
    }

    for (const re of [
      /\b(\d{1,3}(?:\.\d+)?)(?:\s*[-–—]\s*(\d{1,3}(?:\.\d+)?))?\s*mpg\b/gi,
      /\bmpg\s*[:=]\s*(\d{1,3}(?:\.\d+)?)(?:\s*[-–—]\s*(\d{1,3}(?:\.\d+)?))?\b/gi,
    ]) {
      for (const m of raw.matchAll(re)) {
        pushNumber("mpg", parseCount(m[1]), m[0]);
        if (m[2]) pushNumber("mpg", parseCount(m[2]), m[0]);
      }
    }

    for (const m of raw.matchAll(/\b([1-5])(?:[- ]stars?|\/5\s*stars?|\s+(?:out\s+)?of\s+5\s+stars?)\b/gi)) {
      pushNumber("stars", parseCount(m[1]), m[0]);
    }

    for (const m of raw.matchAll(/\$\s*(\d{1,3}(?:,\d{3})+|\d{3,7}(?:\.\d{2})?)(?!\d)/g)) {
      const amount = parseCount(m[1]);
      if (amount !== null && amount >= 100) {
        pushNumber("prices", Math.round(amount), m[0]);
      }
    }

    return { vins, campaigns, verdicts, numbers };
  }

  /**
   * Verify a final assistant reply against all captured local receipts,
   * remote partner agent_result texts, and valid tool spans from the current turn.
   * Excludes receipt.args and failed (ok === false) results to prevent self-confirming evidence.
   *
   * @param {string} replyText
   * @param {{ receipts?: Array, remoteResults?: Array, toolCalls?: Array }} [overrideEvidence]
   * @returns {object}
   */
  verifyResponse(replyText, overrideEvidence = null) {
    const receipts = overrideEvidence?.receipts ?? this.turnReceipts;
    const remoteResults = overrideEvidence?.remoteResults ?? this.turnRemoteResults;
    const toolCalls = overrideEvidence?.toolCalls ?? this.turnToolCalls;

    const claims = ProvenanceGuard.extractClaims(replyText);
    const tokenClaims = [...claims.vins, ...claims.campaigns, ...claims.verdicts];
    const numericClaims = claims.numbers;
    const hasClaims = tokenClaims.length > 0 || numericClaims.length > 0;

    // Exclude args and failed results (ok === false).
    const validReceipts = receipts.filter(
      (r) => r?.result && typeof r.result === "object" && r.result.ok !== false
    );
    const recordedTools = new Set(receipts.map((r) => r?.tool).filter(Boolean));
    const fallbackToolCalls = toolCalls.filter((t) => {
      if (!t || (t.status && t.status !== "ok")) return false;
      if (t.tool && recordedTools.has(t.tool)) return false;
      const preview = String(t.resultPreview || "");
      if (!preview.trim()) return false;
      try {
        const parsed = JSON.parse(preview);
        return parsed?.ok !== false;
      } catch {
        return !/"ok"\s*:\s*false/i.test(preview);
      }
    });

    const validSourcesCount =
      validReceipts.length + remoteResults.length + fallbackToolCalls.length;
    const attemptedCount = receipts.length + remoteResults.length + toolCalls.length;

    const metricPools = {
      recalls: new Set(),
      complaints: new Set(),
      mpg: new Set(),
      stars: new Set(),
      prices: new Set(),
    };

    for (const r of validReceipts) {
      collectMetricPoolsFromObject(r.result, "", metricPools);
    }
    for (const t of fallbackToolCalls) {
      try {
        collectMetricPoolsFromObject(JSON.parse(t.resultPreview), "", metricPools);
      } catch {
        // Non-JSON preview falls back to text extraction below.
        for (const num of ProvenanceGuard.extractClaims(t.resultPreview).numbers) {
          metricPools[num.kind].add(num.value);
        }
      }
    }
    for (const remote of remoteResults) {
      for (const num of ProvenanceGuard.extractClaims(remote.text).numbers) {
        metricPools[num.kind].add(num.value);
      }
    }

    const corpus = [
      ...validReceipts.map((r) => JSON.stringify(r.result)),
      ...remoteResults.map((r) => r.text),
      ...fallbackToolCalls.map((t) => `${t.tool} ${t.resultPreview}`),
    ]
      .join("\n")
      .toUpperCase();

    if (!hasClaims && attemptedCount === 0) {
      return {
        status: "NO_TOOLS_CALLED",
        summary: "Conversational reply (no vehicle identifiers or NHTSA claims asserted).",
        verifiedTokens: [],
        ungroundedTokens: [],
        verifiedNumbers: [],
        unverifiedNumbers: [],
        mismatchedMetrics: [],
        sourcesCount: 0,
      };
    }

    if (hasClaims && validSourcesCount === 0) {
      const ungroundedTokens = tokenClaims;
      const unverifiedNumbers = numericClaims;
      const status =
        attemptedCount > 0
          ? tokenClaims.length > 0
            ? "HALLUCINATION_DETECTED"
            : "UNVERIFIED_NUMBER"
          : "UNVERIFIED_CLAIMS";
      return {
        status,
        summary:
          attemptedCount > 0
            ? `Tool execution failed or returned no verified data, yet reply asserted ${tokenClaims.length + numericClaims.length} claim(s).`
            : `Reply asserted ${tokenClaims.length + numericClaims.length} claim(s) without calling any verification tool or peer node.`,
        verifiedTokens: [],
        ungroundedTokens,
        verifiedNumbers: [],
        unverifiedNumbers,
        mismatchedMetrics: [],
        sourcesCount: 0,
      };
    }

    const verifiedTokens = [];
    const ungroundedTokens = [];
    for (const token of tokenClaims) {
      if (corpus.includes(token)) verifiedTokens.push(token);
      else ungroundedTokens.push(token);
    }

    const verifiedNumbers = [];
    const unverifiedNumbers = [];
    const mismatchedMetrics = [];
    for (const claim of numericClaims) {
      const pool = metricPools[claim.kind];
      if (!pool || pool.size === 0) {
        unverifiedNumbers.push(claim);
      } else if (pool.has(claim.value)) {
        verifiedNumbers.push(claim);
      } else {
        mismatchedMetrics.push({ ...claim, expected: [...pool] });
      }
    }

    if (ungroundedTokens.length > 0) {
      return {
        status: "HALLUCINATION_DETECTED",
        summary: `Model cited ${ungroundedTokens.length} identifier(s)/verdict(s) absent from verified receipts: ${ungroundedTokens.join(", ")}.`,
        verifiedTokens,
        ungroundedTokens,
        verifiedNumbers,
        unverifiedNumbers,
        mismatchedMetrics,
        sourcesCount: validSourcesCount,
      };
    }

    if (mismatchedMetrics.length > 0) {
      return {
        status: "MISMATCHED_METRIC",
        summary: `Model contradicted verified tool data for ${mismatchedMetrics.map((m) => m.raw).join(", ")}.`,
        verifiedTokens,
        ungroundedTokens: [],
        verifiedNumbers,
        unverifiedNumbers,
        mismatchedMetrics,
        sourcesCount: validSourcesCount,
      };
    }

    if (unverifiedNumbers.length > 0) {
      return {
        status: "UNVERIFIED_NUMBER",
        summary: `Model asserted ${unverifiedNumbers.length} numeric claim(s) not present in tool receipts: ${unverifiedNumbers.map((n) => n.raw).join(", ")}.`,
        verifiedTokens,
        ungroundedTokens: [],
        verifiedNumbers,
        unverifiedNumbers,
        mismatchedMetrics: [],
        sourcesCount: validSourcesCount,
      };
    }

    const totalVerified = verifiedTokens.length + verifiedNumbers.length;
    return {
      status: "GROUNDED",
      summary:
        totalVerified > 0
          ? `All ${totalVerified} cited claim(s) verified against ${validSourcesCount} tool/peer receipt(s).`
          : `Grounded across ${validSourcesCount} tool/peer receipt(s).`,
      verifiedTokens,
      ungroundedTokens: [],
      verifiedNumbers,
      unverifiedNumbers: [],
      mismatchedMetrics: [],
      sourcesCount: validSourcesCount,
    };
  }
}
