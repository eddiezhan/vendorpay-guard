import { ExactEvmScheme } from "@x402/evm";
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";

function decodeBase64Json(value) {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function headersObject(headers) {
  return Object.fromEntries(
    [...headers.entries()].filter(([name]) => {
      const normalized = name.toLowerCase();
      return (
        normalized === "payment-required" ||
        normalized === "payment-response" ||
        normalized === "x-telegraph-receipt" ||
        normalized === "content-type"
      );
    }),
  );
}

export function createTelegraphClient({
  nodeUrl,
  privateKey,
  network,
  asset,
  maxAmountPerPayment,
}) {
  if (!privateKey) {
    throw new Error("EVM_PRIVATE_KEY is required for live paid requests.");
  }

  const account = privateKeyToAccount(privateKey);
  const observedPayments = [];

  const observingFetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 402 || response.status === 200) {
      const responseHeaders = headersObject(response.headers);
      observedPayments.push({
        status: response.status,
        headers: responseHeaders,
      });
    }
    return response;
  };

  const paidFetch = wrapFetchWithPaymentFromConfig(observingFetch, {
    schemes: [
      {
        network,
        client: new ExactEvmScheme(account),
      },
    ],
    spendControls: {
      allowedAssets: [
        {
          network,
          asset,
          maxAmountPerPayment,
        },
      ],
    },
  });

  async function buyTransactionRisk(transaction, budgetUsd) {
    observedPayments.length = 0;
    const startedAt = performance.now();
    const response = await paidFetch(`${nodeUrl}/engine/v1/ask`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        intent: "TRANSACTION_RISK_GENERAL",
        params: { transaction },
      }),
    });
    const durationMs = Math.round(performance.now() - startedAt);
    const responseText = await response.text();

    let body;
    try {
      body = JSON.parse(responseText);
    } catch {
      body = { raw_response: responseText.slice(0, 2_000) };
    }

    const challenge = observedPayments.find((entry) => entry.status === 402);
    const paidResponse = observedPayments.find((entry) => entry.status === 200);
    const receipt = decodeBase64Json(
      response.headers.get("X-TELEGRAPH-RECEIPT"),
    );
    const paymentResponse = decodeBase64Json(
      response.headers.get("PAYMENT-RESPONSE"),
    );
    const chargedUsd =
      typeof body.cost_usd === "number" ? body.cost_usd : budgetUsd;

    return {
      ok: response.ok,
      httpStatus: response.status,
      body,
      responseHeaders: headersObject(response.headers),
      challenge: challenge
        ? {
            headers: challenge.headers,
            decodedPaymentRequired: decodeBase64Json(
              challenge.headers["payment-required"],
            ),
          }
        : null,
      paymentResponse,
      paidResponseHeaders: paidResponse?.headers ?? null,
      receipt,
      chargedUsd,
      durationMs,
      payer: account.address,
      network,
      testnet: network === "eip155:84532",
    };
  }

  return {
    accountAddress: account.address,
    buyTransactionRisk,
  };
}
