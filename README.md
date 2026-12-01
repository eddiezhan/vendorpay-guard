# VendorPay Guard

VendorPay Guard is a fail-closed payout checkpoint for stablecoin operations.
It buys a fresh `TRANSACTION_RISK_GENERAL` result from Telegraph over x402,
turns that result into an `APPROVED` or `HOLD` decision, and stores the
challenge, payment response, Telegraph receipt, cost, latency, and decision
reasons.

This hackathon entry uses **Base Sepolia testnet USDC**. It never moves the
vendor payout and does not claim testnet traffic as production adoption.

## What it demonstrates

- One realistic vendor-payout input produces one paid Telegraph request.
- The purchased risk result controls a real application decision.
- `LOW` can be approved only when its score is within the configured
  threshold and no positive blocking signal is present.
- `MEDIUM`, `HIGH`, `CRITICAL`, `UNKNOWN`, malformed data, network errors,
  missing confirmation, and exhausted spend limits all fail closed to `HOLD`.
- An offline `UNKNOWN` fixture demonstrates the failure path without a charge.
- The server caps paid calls per process per UTC day and validates the request
  before payment.

## Run

Node.js 20 or newer is required.

```bash
npm install
cp .env.example .env
# Add a dedicated Base Sepolia test wallet private key to .env.
chmod 600 .env
LIVE_TELEGRAPH=0 npm start
```

Open `http://127.0.0.1:3000`.

To enable one or more real paid testnet requests:

```bash
set -a
source .env
set +a
LIVE_TELEGRAPH=1 npm start
```

Use Base Sepolia USDC at
`0x036CbD53842c5426634e7929541eC2318f3dCF7e`. The node advertises its exact
payment requirement in the unpaid HTTP 402 response. VendorPay Guard reads
that challenge and uses the official `@x402/*` client to sign it.

## Test

```bash
npm test
npm run check
```

## Evidence model

Each live record is labelled `live_paid_testnet` and stores:

- HTTP 402 challenge and decoded payment requirements
- HTTP 200 response and Telegraph `signal_hash`
- `PAYMENT-RESPONSE`
- decoded `X-TELEGRAPH-RECEIPT`
- payer, network, miner, cost, latency, risk result, and policy decision

The public dashboard never receives the wallet private key or payment
signature. `.env`, runtime records, and screenshots are ignored by Git.

## Customer and economics

The target customer is a stablecoin treasury or payment operator that already
reviews vendor transfers manually. A paid check costs about `$0.01` on the
testnet in this implementation. At a low seven-figure annual payout volume,
even five seconds of analyst time per transfer is materially more expensive
than the intelligence call. The product is designed to reduce review time and
prevent the most expensive error, an irreversible transfer released without a
fresh risk signal.

No customer demand is claimed. Commercial viability must be validated with
customers before production usage.

## Telegraphed limitations

- The current `TRANSACTION_RISK_GENERAL` Provider market has heterogeneous
  quality and request mappings. The application records the selected miner and
  raw result so an operator can audit which Provider answered.
- A testnet payment is not production revenue or adoption.
- The policy is a workflow control, not legal or financial advice.
- This repository does not execute vendor transfers.

## License

MIT
