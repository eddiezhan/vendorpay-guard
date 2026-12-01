import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decideVendorPayment } from "./policy.mjs";
import { RecordStore } from "./store.mjs";
import { createTelegraphClient } from "./telegraph-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const recordFile = path.join(__dirname, "..", "data", "records.jsonl");
const store = new RecordStore(recordFile);

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const nodeUrl = process.env.TELEGRAPH_NODE_URL ?? "https://devnode.telegraphprotocol.com";
const network = process.env.PAYMENT_NETWORK ?? "eip155:84532";
const asset =
  process.env.PAYMENT_ASSET ??
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const maxAmountPerPayment =
  process.env.MAX_AMOUNT_PER_PAYMENT ?? "10000";
const maxPaidRequestsPerDay = Number(
  process.env.MAX_PAID_REQUESTS_PER_DAY ?? "3",
);
const liveEnabled = process.env.LIVE_TELEGRAPH === "1";

let paidRequestsToday = 0;
let paidRequestDay = new Date().toISOString().slice(0, 10);
let telegraphClient = null;

if (liveEnabled) {
  telegraphClient = createTelegraphClient({
    nodeUrl,
    privateKey: process.env.EVM_PRIVATE_KEY,
    network,
    asset,
    maxAmountPerPayment,
  });
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  res.end(body);
}

function hasExactKeys(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...keys].sort().join(",")
  );
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_768) {
      throw new Error("Request body exceeds 32 KiB.");
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function resetDailyCounterIfNeeded() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== paidRequestDay) {
    paidRequestDay = today;
    paidRequestsToday = 0;
  }
}

function validateInput(input) {
  const allowedKeys = [
    "supplier",
    "transaction",
    "amountUsd",
    "budgetUsd",
    "riskThreshold",
    "confirmPayment",
    "mode",
  ];
  if (!hasExactKeys(input, allowedKeys)) {
    throw new Error("The request contains missing or unexpected fields.");
  }
  if (
    typeof input.supplier !== "string" ||
    input.supplier.trim().length < 2 ||
    input.supplier.length > 120
  ) {
    throw new Error("Supplier must be between 2 and 120 characters.");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(input.transaction)) {
    throw new Error("Transaction must be a 32-byte hexadecimal hash.");
  }
  if (!Number.isFinite(input.amountUsd) || input.amountUsd <= 0) {
    throw new Error("Vendor amount must be a positive number.");
  }
  if (!Number.isFinite(input.budgetUsd) || input.budgetUsd < 0.01) {
    throw new Error("The intelligence budget must be at least $0.01.");
  }
  if (
    !Number.isFinite(input.riskThreshold) ||
    input.riskThreshold < 0 ||
    input.riskThreshold > 1
  ) {
    throw new Error("Risk threshold must be between 0 and 1.");
  }
  if (input.mode !== "live" && input.mode !== "unknown_fixture") {
    throw new Error("Mode must be live or unknown_fixture.");
  }
}

function fixtureResponse() {
  return {
    risk_level: "UNKNOWN",
    risk_score: null,
    signals: ["Fixture demonstrates a missing production risk grade."],
    summary: "No production decision was available.",
  };
}

function safeReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") {
    return null;
  }
  return {
    receipt_hash: receipt.receipt_hash ?? null,
    payer: receipt.payer ?? null,
    miner: receipt.miner ?? null,
    intent: receipt.intent ?? null,
    amount_uusdc: receipt.amount_uusdc ?? null,
    settlement: receipt.settlement ?? null,
    chain: receipt.chain ?? null,
    tx_hash: receipt.tx_hash ?? null,
    timestamp: receipt.timestamp ?? null,
  };
}

async function handleCheck(req, res) {
  const input = await readJson(req);
  validateInput(input);

  if (!input.confirmPayment) {
    return json(res, 400, {
      error: "Explicit confirmation is required before a paid request.",
    });
  }

  const baseRecord = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    supplier: input.supplier.trim(),
    transaction: input.transaction.toLowerCase(),
    amountUsd: input.amountUsd,
    budgetUsd: input.budgetUsd,
    riskThreshold: input.riskThreshold,
    mode: input.mode,
    testnet: true,
  };

  if (input.mode === "unknown_fixture") {
    const response = fixtureResponse();
    const policy = decideVendorPayment({
      response,
      riskThreshold: input.riskThreshold,
    });
    const record = await store.add({
      ...baseRecord,
      evidenceType: "offline_fixture",
      paid: false,
      costUsd: 0,
      latencyMs: 0,
      telegraph: null,
      response,
      decision: policy.decision,
      reasons: policy.reasons,
    });
    return json(res, 200, record);
  }

  if (!liveEnabled) {
    const record = await store.add({
      ...baseRecord,
      evidenceType: "configuration_refusal",
      paid: false,
      costUsd: 0,
      latencyMs: 0,
      telegraph: null,
      response: null,
      decision: "HOLD",
      reasons: [
        "Live payments are disabled. Set LIVE_TELEGRAPH=1 to opt in.",
      ],
    });
    return json(res, 200, record);
  }

  resetDailyCounterIfNeeded();
  if (paidRequestsToday >= maxPaidRequestsPerDay) {
    const record = await store.add({
      ...baseRecord,
      evidenceType: "spend_control_refusal",
      paid: false,
      costUsd: 0,
      latencyMs: 0,
      telegraph: null,
      response: null,
      decision: "HOLD",
      reasons: [
        `Daily paid-request cap ${maxPaidRequestsPerDay} has been reached.`,
      ],
    });
    return json(res, 200, record);
  }

  paidRequestsToday += 1;

  try {
    const payment = await telegraphClient.buyTransactionRisk(
      input.transaction,
      input.budgetUsd,
    );
    const response = payment.body?.result ?? null;
    const policy = decideVendorPayment({
      response,
      riskThreshold: input.riskThreshold,
    });
    const record = await store.add({
      ...baseRecord,
      evidenceType: "live_paid_testnet",
      paid: payment.httpStatus === 200 && Boolean(payment.receipt),
      costUsd: payment.chargedUsd,
      latencyMs: payment.durationMs,
      telegraph: {
        httpStatus: payment.httpStatus,
        minerId: payment.body?.miner_id ?? null,
        minerName: payment.body?.miner_name ?? null,
        intent: payment.body?.intent ?? "TRANSACTION_RISK_GENERAL",
        signalHash: payment.body?.signal_hash ?? null,
        signalUrl: payment.body?.signal_hash
          ? `${nodeUrl}/engine/v1/signal/${payment.body.signal_hash}`
          : null,
        fieldStatus: payment.body?.field_status ?? null,
        challenge402: payment.challenge,
        paymentResponse: payment.paymentResponse,
        receipt: safeReceipt(payment.receipt),
        payer: payment.payer,
        network: payment.network,
      },
      response,
      decision: policy.decision,
      reasons: payment.ok
        ? policy.reasons
        : [
            `Paid request failed with HTTP ${payment.httpStatus}.`,
            ...policy.reasons,
          ],
    });
    return json(res, 200, record);
  } catch (error) {
    const record = await store.add({
      ...baseRecord,
      evidenceType: "live_payment_error",
      paid: false,
      costUsd: 0,
      latencyMs: null,
      telegraph: null,
      response: null,
      decision: "HOLD",
      reasons: [
        "The paid Telegraph request failed before a receipt was returned.",
        error instanceof Error ? error.message : String(error),
      ],
    });
    return json(res, 200, record);
  }
}

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

async function serveStatic(res, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.resolve(publicDir, relative);
  if (!filePath.startsWith(`${publicDir}${path.sep}`) && filePath !== path.join(publicDir, "index.html")) {
    return false;
  }
  try {
    const content = await fs.readFile(filePath);
    res.writeHead(200, {
      "content-type":
        mimeTypes[path.extname(filePath)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    });
    res.end(content);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, {
        ok: true,
        liveEnabled,
        payer: telegraphClient?.accountAddress ?? null,
        network,
        maxPaidRequestsPerDay,
        paidRequestsToday,
        testnet: true,
      });
    }
    if (req.method === "GET" && url.pathname === "/api/records") {
      return json(res, 200, store.list());
    }
    if (req.method === "POST" && url.pathname === "/api/check") {
      return await handleCheck(req, res);
    }
    if (req.method === "GET" && (await serveStatic(res, url.pathname))) {
      return;
    }
    json(res, 404, { error: "Not found" });
  } catch (error) {
    json(res, 400, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

await store.load();
server.listen(port, host, () => {
  console.log(
    `VendorPay Guard listening on http://${host}:${port} (live=${liveEnabled}, testnet=true)`,
  );
});
