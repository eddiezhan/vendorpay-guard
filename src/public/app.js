const form = document.querySelector("#check-form");
const liveButton = document.querySelector("#live-button");
const fixtureButton = document.querySelector("#fixture-button");
const resultPanel = document.querySelector("#result-panel");
const recordsElement = document.querySelector("#records");
const serverState = document.querySelector("#server-state");

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function dollars(value) {
  return typeof value === "number" ? `$${value.toFixed(2)}` : "—";
}

function shortHash(value) {
  return value ? `${value.slice(0, 10)}…${value.slice(-7)}` : "—";
}

function payload(mode) {
  return {
    supplier: form.supplier.value,
    transaction: form.transaction.value,
    amountUsd: Number(form.amountUsd.value),
    budgetUsd: Number(form.budgetUsd.value),
    riskThreshold: Number(form.riskThreshold.value),
    confirmPayment: true,
    mode,
  };
}

function setBusy(busy, activeButton) {
  liveButton.disabled = busy;
  fixtureButton.disabled = busy;
  activeButton.textContent = busy
    ? "Requesting Telegraph evidence…"
    : activeButton === liveButton
      ? "Buy risk signal · $0.01"
      : "Run UNKNOWN failure fixture";
}

function renderResult(record) {
  const decisionClass = record.decision === "APPROVED" ? "approved" : "hold";
  const response = record.response ?? {};
  const score =
    typeof response.risk_score === "number"
      ? response.risk_score.toFixed(4)
      : "UNKNOWN";
  const receiptHash =
    record.telegraph?.receipt?.receipt_hash ?? record.telegraph?.signalHash;
  const evidence =
    record.evidenceType === "live_paid_testnet"
      ? "Paid testnet receipt"
      : "Offline fixture";

  document.querySelector("#metric-decision").textContent = record.decision;
  document.querySelector("#metric-cost").textContent = dollars(record.costUsd);
  document.querySelector("#metric-latency").textContent =
    typeof record.latencyMs === "number" ? `${record.latencyMs} ms` : "—";
  document.querySelector("#metric-evidence").textContent = evidence;

  resultPanel.innerHTML = `
    <p class="eyebrow">${escapeHtml(evidence)}</p>
    <span class="decision ${decisionClass}">${escapeHtml(record.decision)}</span>
    <div class="risk-score">
      <strong>${escapeHtml(score)}</strong>
      <span>risk score</span>
    </div>
    <h2>${escapeHtml(response.risk_level ?? "No usable grade")}</h2>
    <p>${escapeHtml(response.summary ?? "Telegraph returned no summary.")}</p>
    <ul class="reason-list">
      ${record.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}
    </ul>
    <div class="result-meta">
      <div><span>Supplier</span><strong>${escapeHtml(record.supplier)}</strong></div>
      <div><span>Vendor amount</span><strong>${dollars(record.amountUsd)}</strong></div>
      <div><span>Provider</span><strong>${escapeHtml(record.telegraph?.minerName ?? "Fixture")}</strong></div>
      <div><span>Receipt / signal</span><code>${escapeHtml(shortHash(receiptHash))}</code></div>
      <div><span>Network</span><strong>${escapeHtml(record.telegraph?.network ?? "offline")}</strong></div>
    </div>
  `;
}

function renderRecords(records) {
  if (!records.length) {
    recordsElement.innerHTML =
      '<div class="empty-state">No decisions have been recorded yet.</div>';
    return;
  }

  recordsElement.innerHTML = records
    .map((record) => {
      const className = record.decision === "APPROVED" ? "approved" : "hold";
      return `
        <article class="record">
          <span class="record-decision ${className}">${escapeHtml(record.decision)}</span>
          <strong>${escapeHtml(record.supplier)}</strong>
          <span>${escapeHtml(record.response?.risk_level ?? "UNKNOWN")} · ${escapeHtml(
            typeof record.response?.risk_score === "number"
              ? record.response.risk_score.toFixed(4)
              : "no score",
          )}</span>
          <span>${escapeHtml(dollars(record.costUsd))}</span>
          <code>${escapeHtml(shortHash(record.telegraph?.receipt?.receipt_hash ?? record.telegraph?.signalHash ?? record.id))}</code>
        </article>
      `;
    })
    .join("");
}

async function refreshRecords() {
  const response = await fetch("/api/records", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Could not load records.");
  }
  renderRecords(await response.json());
}

async function run(mode, activeButton) {
  setBusy(true, activeButton);
  try {
    const response = await fetch("/api/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload(mode)),
    });
    const record = await response.json();
    if (!response.ok) {
      throw new Error(record.error ?? "Decision request failed.");
    }
    renderResult(record);
    await refreshRecords();
  } catch (error) {
    resultPanel.innerHTML = `
      <p class="eyebrow">REQUEST ERROR</p>
      <span class="decision hold">HOLD</span>
      <p>${escapeHtml(error instanceof Error ? error.message : error)}</p>
    `;
  } finally {
    setBusy(false, activeButton);
  }
}

async function loadHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const health = await response.json();
    serverState.textContent = health.liveEnabled
      ? `LIVE · ${health.payer ? shortHash(health.payer) : "key missing"}`
      : "FIXTURE ONLY";
    serverState.dataset.live = String(health.liveEnabled);
  } catch {
    serverState.textContent = "OFFLINE";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  run("live", liveButton);
});

fixtureButton.addEventListener("click", () => {
  run("unknown_fixture", fixtureButton);
});

document
  .querySelector("#refresh-button")
  .addEventListener("click", () => refreshRecords().catch(console.error));

await Promise.all([loadHealth(), refreshRecords()]);
