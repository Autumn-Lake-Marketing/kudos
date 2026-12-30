/**
 * A fake of Google's Address Validation API for the e2e run (`npx tsx e2e/fake-google.ts`, started by
 * playwright.config.ts). The app asks it instead of Google only in test mode
 * (KUDOS_TEST_GOOGLE_ADDRESS_URL; src/lib/test-mode.ts), so no test address ever reaches Google. What it
 * answers depends on a word in the street (STREETS). GET /__calls lists what it was sent.
 */
import { createServer, type IncomingMessage } from "node:http";
import { GOOGLE_PORT, STREETS } from "./constants";

interface Address {
  addressLines?: string[];
  locality?: string;
  administrativeArea?: string;
  postalCode?: string;
  regionCode?: string;
}

const calls: { address: Address; key: string }[] = [];

async function readJson(request: IncomingMessage): Promise<{ address?: Address }> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { address?: Address };
  } catch {
    return {};
  }
}

const server = createServer(async (request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body));
  };
  if (request.method === "GET" && request.url === "/__health") return send(200, { ok: true });
  if (request.method === "GET" && request.url === "/__calls") return send(200, calls);
  if (request.method === "POST" && request.url === "/__reset") {
    calls.length = 0;
    return send(200, { ok: true });
  }
  if (request.method !== "POST" || request.url !== "/validate") return send(404, {});
  const { address = {} } = await readJson(request);
  calls.push({ address, key: String(request.headers["x-goog-api-key"] ?? "") });
  const street = address.addressLines?.[0] ?? "";
  const verdict = { validationGranularity: "PREMISE", addressComplete: true, possibleNextAction: "ACCEPT" };
  const postalAddress = { regionCode: "US", ...address };
  if (street.includes(STREETS.quota)) return send(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } });
  // Longer than the app waits.
  if (street.includes(STREETS.slow)) return void setTimeout(() => send(200, { result: { verdict, address: { postalAddress } } }), 6_000);
  if (street.includes(STREETS.unknown)) return send(200, { result: { verdict: { validationGranularity: "ROUTE", hasUnconfirmedComponents: true, possibleNextAction: "FIX" }, address: { postalAddress } } });
  if (street.includes(STREETS.misspelled)) {
    return send(200, {
      result: {
        verdict: { ...verdict, hasSpellCorrectedComponents: true, possibleNextAction: "CONFIRM" },
        address: { postalAddress: { ...postalAddress, addressLines: ["100 Suggested Avenue"], postalCode: `${address.postalCode?.slice(0, 5)}-4321` } },
      },
    });
  }
  return send(200, { result: { verdict, address: { postalAddress } } });
});

server.listen(GOOGLE_PORT, "127.0.0.1", () => {
  console.log(`Fake Google Address Validation on http://127.0.0.1:${GOOGLE_PORT}/validate`);
});
