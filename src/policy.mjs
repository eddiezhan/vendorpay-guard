const VALID_RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

const NEGATED_RISK_SIGNAL =
  /\b(no|not|none|clear|without|negative)\b.{0,40}\b(sanction|fraud|conflict|block|match|risk)\b/i;

const BLOCKING_RISK_SIGNAL =
  /\b(sanction(?:ed|s)?|ofac|deny(?:list|listed)|blocked|blocklist|conflict|fraud|mule|money laundering|high risk|critical)\b/i;

function normalizeSignals(signals) {
  if (!Array.isArray(signals)) {
    return [];
  }

  return signals.map((signal) => {
    if (typeof signal === "string") {
      return signal.trim();
    }
    return JSON.stringify(signal);
  });
}

export function decideVendorPayment({ response, riskThreshold = 0.35 }) {
  if (
    riskThreshold === null ||
    typeof riskThreshold !== "number" ||
    Number.isNaN(riskThreshold) ||
    riskThreshold < 0 ||
    riskThreshold > 1
  ) {
    return {
      decision: "HOLD",
      reasons: ["The configured risk threshold is invalid."],
    };
  }

  if (!response || typeof response !== "object") {
    return {
      decision: "HOLD",
      reasons: ["Telegraph returned no usable risk object."],
    };
  }

  const level =
    typeof response.risk_level === "string"
      ? response.risk_level.trim().toUpperCase()
      : "UNKNOWN";
  const score =
    typeof response.risk_score === "number" ? response.risk_score : Number.NaN;
  const signals = normalizeSignals(response.signals);

  if (!VALID_RISK_LEVELS.has(level)) {
    return {
      decision: "HOLD",
      reasons: [`Risk level ${level} is unknown, so the payout fails closed.`],
    };
  }

  if (!Number.isFinite(score) || score < 0 || score > 1) {
    return {
      decision: "HOLD",
      reasons: ["The risk score is missing or outside the 0 to 1 range."],
    };
  }

  const blockingSignals = signals.filter((signal) => {
    if (NEGATED_RISK_SIGNAL.test(signal)) {
      return false;
    }
    return BLOCKING_RISK_SIGNAL.test(signal);
  });

  if (blockingSignals.length > 0) {
    return {
      decision: "HOLD",
      reasons: [
        "At least one blocking risk signal is positive.",
        ...blockingSignals.map((signal) => `Signal: ${signal}`),
      ],
    };
  }

  if (level !== "LOW") {
    return {
      decision: "HOLD",
      reasons: [`Risk level ${level} is above the approval policy.`],
    };
  }

  if (score > riskThreshold) {
    return {
      decision: "HOLD",
      reasons: [
        `Risk score ${score.toFixed(6)} exceeds the ${riskThreshold.toFixed(2)} threshold.`,
      ],
    };
  }

  return {
    decision: "APPROVED",
    reasons: [
      `Risk level is LOW and score ${score.toFixed(6)} is within the ${riskThreshold.toFixed(2)} threshold.`,
    ],
  };
}
