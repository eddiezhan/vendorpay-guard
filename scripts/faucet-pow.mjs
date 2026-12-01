import { chromium } from "playwright-core";
import fs from "node:fs/promises";

const address = process.argv[2];
const stateDir = process.env.FAUCET_STATE_DIR ?? "/data/work/vendorpay-pow/state";
const intervalMs = Number(process.env.FAUCET_POLL_MS ?? 30_000);
const headless = process.env.FAUCET_HEADLESS !== "0";

if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
  throw new Error("Pass the testnet wallet address as the first argument.");
}

await fs.mkdir(stateDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  headless,
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ],
});

const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
});

page.on("console", (message) => {
  console.log(`[browser:${message.type()}] ${message.text()}`);
});
page.on("pageerror", (error) => {
  console.error(`[browser:error] ${error.stack ?? error.message}`);
});

await page.goto("https://sepolia-faucet.pk910.de/", {
  waitUntil: "domcontentloaded",
  timeout: 60_000,
});

await page.getByRole("textbox", { name: /ETH address/i }).fill(address);
await page.getByRole("button", { name: /Start Mining/i }).click();

let lastText = "";

for (;;) {
  await page.waitForTimeout(intervalMs);
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ").trim();
  const snapshotPath = `${stateDir}/faucet-${Date.now()}.png`;

  if (text !== lastText) {
    console.log(JSON.stringify({
      address,
      url: page.url(),
      title: await page.title(),
      text: text.slice(0, 12_000),
      snapshotPath,
      collectedAt: new Date().toISOString(),
    }));
    await page.screenshot({ path: snapshotPath, fullPage: true });
    lastText = text;
  }

  if (
    /Could not start session/i.test(text) ||
    /Please verify that you are not a bot/i.test(text)
  ) {
    await fs.writeFile(
      `${stateDir}/blocked.json`,
      `${JSON.stringify({ address, url: page.url(), text }, null, 2)}\n`,
      { mode: 0o600 },
    );
    console.error("[faucet] Verification or session creation blocked.");
    await page.screenshot({ path: `${stateDir}/blocked-${Date.now()}.png`, fullPage: true });
    process.exitCode = 2;
    await browser.close();
    break;
  }

  if (
    (await page.getByRole("button", { name: /^Claim/i }).count()) > 0 &&
    /SepETH/i.test(text)
  ) {
    await fs.writeFile(
      `${stateDir}/ready.json`,
      `${JSON.stringify({ address, url: page.url(), text }, null, 2)}\n`,
      { mode: 0o600 },
    );
    console.log("[faucet] Reward is ready to claim. Browser left open for audited claim.");
    await new Promise(() => {});
  }
}
