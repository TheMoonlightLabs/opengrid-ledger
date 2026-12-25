import assert from "node:assert/strict";
import test from "node:test";
import worker, { estimateIntensityFromMix, verifySnapshot } from "./index.js";

test("estimateIntensityFromMix calculates expected gCO2/kWh", () => {
  const implied = estimateIntensityFromMix({ gas: 50, wind: 50 });
  assert.equal(implied, 197);
});

test("verifySnapshot passes on consistent UK grid + Open-Meteo data", () => {
  const grid = {
    intensity_actual_gco2_kwh: 51,
    intensity_forecast_gco2_kwh: 50,
    generation_mix_pct: {
      biomass: 2.9,
      coal: 0,
      imports: 5.3,
      gas: 10.9,
      nuclear: 19.1,
      other: 0,
      hydro: 0,
      solar: 0.8,
      wind: 61.0,
    },
  };
  const climate = {
    wind_speed_kmh: 14.4,
    shortwave_radiation_wm2: 62.0,
  };
  const report = verifySnapshot(grid, climate);
  assert.equal(report.status, "pass");
  assert.equal(report.checks.length, 4);
  assert.ok(report.checks.every((c) => c.status === "pass"));
});

test("worker health endpoint returns 200 JSON", async () => {
  const res = await worker.fetch(new Request("https://example.com/"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.service, "opengrid-ledger");
  assert.equal(body.status, "ok");
});
