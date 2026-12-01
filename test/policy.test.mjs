import assert from "node:assert/strict";
import test from "node:test";
import { decideVendorPayment } from "../src/policy.mjs";

test("approves only a low score within the threshold", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "LOW",
      risk_score: 0.12,
      signals: ["No sanctions match"],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "APPROVED");
});

test("holds an unknown result", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "UNKNOWN",
      risk_score: null,
      signals: [],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "HOLD");
});

test("holds any non-low level", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "MEDIUM",
      risk_score: 0.2,
      signals: [],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "HOLD");
});

test("holds when a positive sanctions signal is present", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "LOW",
      risk_score: 0.03,
      signals: ["OFAC sanctions match"],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "HOLD");
  assert.match(decision.reasons.join(" "), /blocking risk signal/i);
});

test("holds a score above the configured threshold", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "LOW",
      risk_score: 0.44,
      signals: [],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "HOLD");
});

test("holds malformed data", () => {
  const decision = decideVendorPayment({
    response: {
      risk_level: "LOW",
      risk_score: "0.12",
      signals: [],
    },
    riskThreshold: 0.35,
  });

  assert.equal(decision.decision, "HOLD");
});
