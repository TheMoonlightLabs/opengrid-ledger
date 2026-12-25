import test from "node:test";
import assert from "node:assert/strict";
import worker from "./index.js";

function encodeB64(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

const SAMPLE_SNAPSHOT = {
  grid: {
    intensity_actual_gco2_kwh: 158,
    generation_mix_pct: { gas: 40, wind: 40, nuclear: 20 },
  },
  climate: {
    shortwave_radiation_wm2: 120,
    wind_speed_kmh: 24,
  },
};

test("exposes /.well-known/x402 manifest with free civic endpoints and paid batch tier", async () => {
  const res = await worker.fetch(new Request("https://opengrid.test/.well-known/x402"));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.x402Version, 2);
  assert.ok(data.freeEndpoints.includes("/api/verify"));
  assert.equal(data.paidEndpoints[0].route, "POST /api/verify/batch");
});

test("POST /api/verify/batch returns 402 Payment Required when unpaid", async () => {
  const res = await worker.fetch(
    new Request("https://opengrid.test/api/verify/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshots: [SAMPLE_SNAPSHOT] }),
    })
  );
  assert.equal(res.status, 402);
  assert.ok(res.headers.get("PAYMENT-REQUIRED"));
});

test("POST /api/verify/batch unlocks via x402 PAYMENT-SIGNATURE and returns bundle SHA-256", async () => {
  const mockFetch = async (url) => {
    if (url.endsWith("/verify")) {
      return new Response(JSON.stringify({ isValid: true, payer: "0xGridBuyer" }), { status: 200 });
    }
    if (url.endsWith("/settle")) {
      return new Response(JSON.stringify({ success: true, transaction: "0xGridTx1", network: "eip155:84532" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const payHeader = encodeB64({ x402Version: 2, scheme: "exact", payload: { sig: "0x1" } });
  const res = await worker.fetch(
    new Request("https://opengrid.test/api/verify/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": payHeader },
      body: JSON.stringify({ snapshots: [SAMPLE_SNAPSHOT, SAMPLE_SNAPSHOT] }),
    }),
    {},
    null,
    mockFetch
  );
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("PAYMENT-RESPONSE"));
  const data = await res.json();
  assert.equal(data.status, "pass");
  assert.equal(data.count, 2);
  assert.equal(data.bundle_provenance_sha256.length, 64);
});

test("POST /api/verify/batch unlocks via owner-configured OPENGRID_API_KEY (Stripe/prepaid)", async () => {
  const res = await worker.fetch(
    new Request("https://opengrid.test/api/verify/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer og_key_123" },
      body: JSON.stringify({ snapshots: [SAMPLE_SNAPSHOT] }),
    }),
    { OPENGRID_API_KEY: "og_key_123" }
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.count, 1);
  assert.equal(data.reports[0].provenance_sha256.length, 64);
});
