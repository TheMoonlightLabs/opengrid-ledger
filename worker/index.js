/**
 * OpenGrid Ledger — Cloudflare Worker API
 * Live cross-verification of UK National Grid Carbon Intensity & Open-Meteo climate data.
 */

const EMISSION_FACTORS = {
  coal: 937,
  gas: 394,
  biomass: 120,
  imports: 250,
  other: 300,
  nuclear: 0,
  hydro: 0,
  wind: 0,
  solar: 0,
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE",
  "Content-Type": "application/json; charset=utf-8",
};

const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const DEFAULT_PAY_TO = "0x000000000000000000000000000000000000dEaD";

function encodeBase64Json(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Json(b64) {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function buildBatchPaymentRequired(resourceUrl, env = {}) {
  const amount = env.X402_BATCH_AMOUNT_ATOMIC || "2000"; // $0.002 USDC
  return {
    x402Version: 2,
    error: "Payment required for POST /api/verify/batch (signed multi-snapshot provenance bundle)",
    resource: {
      url: resourceUrl,
      description: "Cross-verify 1..10 grid+climate snapshots with SHA-256 bundle provenance",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: env.X402_NETWORK || "eip155:84532",
        amount,
        maxAmountRequired: amount,
        asset: env.X402_ASSET || BASE_SEPOLIA_USDC,
        payTo: env.X402_PAY_TO || DEFAULT_PAY_TO,
        maxTimeoutSeconds: 60,
        extra: { name: "USDC", version: "2" },
      },
    ],
  };
}

export function estimateIntensityFromMix(mixPct) {
  let total = 0;
  for (const [fuel, pct] of Object.entries(mixPct || {})) {
    const factor = EMISSION_FACTORS[fuel] ?? 0;
    total += (Number(pct) / 100) * factor;
  }
  return Math.round(total * 100) / 100;
}

export function verifySnapshot(grid, climate) {
  const checks = [];
  const mix = grid.generation_mix_pct || {};
  const mixSum = Math.round(Object.values(mix).reduce((a, b) => a + Number(b), 0) * 100) / 100;
  const mixOk = mixSum >= 99.5 && mixSum <= 100.5;
  checks.push({
    id: "generation_mix_sum",
    status: mixOk ? "pass" : "warn",
    detail: `Generation mix sums to ${mixSum}% (expected 99.5%..100.5%)`,
  });

  const implied = estimateIntensityFromMix(mix);
  const reported = grid.intensity_actual_gco2_kwh ?? grid.intensity_forecast_gco2_kwh;
  if (reported !== null && reported !== undefined) {
    const diff = Math.round(Math.abs(implied - Number(reported)) * 100) / 100;
    checks.push({
      id: "intensity_mix_consistency",
      status: diff <= 45 ? "pass" : "warn",
      detail: `Reported ${reported} gCO2/kWh vs implied ${implied} gCO2/kWh (delta=${diff})`,
    });
  } else {
    checks.push({
      id: "intensity_mix_consistency",
      status: "warn",
      detail: "No reported actual or forecast intensity available",
    });
  }

  const solarPct = Number(mix.solar ?? 0);
  if (climate.shortwave_radiation_wm2 !== null && climate.shortwave_radiation_wm2 !== undefined) {
    const solarSane = !(solarPct > 20 && Number(climate.shortwave_radiation_wm2) < 5);
    checks.push({
      id: "solar_radiation_sanity",
      status: solarSane ? "pass" : "warn",
      detail: `UK solar=${solarPct}% at London shortwave_radiation=${climate.shortwave_radiation_wm2} W/m²`,
    });
  }

  const windPct = Number(mix.wind ?? 0);
  if (climate.wind_speed_kmh !== null && climate.wind_speed_kmh !== undefined) {
    const windSane = !(windPct > 55 && Number(climate.wind_speed_kmh) < 2);
    checks.push({
      id: "wind_speed_sanity",
      status: windSane ? "pass" : "warn",
      detail: `UK wind=${windPct}% at London wind_speed=${climate.wind_speed_kmh} km/h`,
    });
  }

  const status = checks.every((c) => c.status === "pass") ? "pass" : "warn";
  return { status, checks, implied_intensity_gco2_kwh: implied, grid, climate };
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "OpenGridLedger-Worker/0.1", Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Upstream ${url} returned HTTP ${res.status}`);
  }
  return res.json();
}

async function getUkGrid() {
  const [intensityRaw, generationRaw] = await Promise.all([
    fetchJson("https://api.carbonintensity.org.uk/intensity"),
    fetchJson("https://api.carbonintensity.org.uk/generation"),
  ]);
  const iEntry = (intensityRaw.data && intensityRaw.data[0]) || {};
  const gData = generationRaw.data || {};
  const mix = {};
  for (const item of gData.generationmix || []) {
    if (item.fuel !== undefined && item.perc !== undefined) {
      mix[item.fuel] = Number(item.perc);
    }
  }
  const intensity = iEntry.intensity || {};
  return {
    source: "uk_national_grid",
    from: iEntry.from || gData.from || null,
    to: iEntry.to || gData.to || null,
    intensity_actual_gco2_kwh: intensity.actual ?? null,
    intensity_forecast_gco2_kwh: intensity.forecast ?? null,
    intensity_index: intensity.index ?? null,
    generation_mix_pct: mix,
  };
}

async function getOpenMeteo(lat = 51.5074, lon = -0.1278) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,wind_speed_10m,shortwave_radiation`;
  const raw = await fetchJson(url);
  const current = raw.current || {};
  return {
    source: "open_meteo",
    latitude: raw.latitude ?? lat,
    longitude: raw.longitude ?? lon,
    time: current.time ?? null,
    temperature_c: current.temperature_2m ?? null,
    wind_speed_kmh: current.wind_speed_10m ?? null,
    shortwave_radiation_wm2: current.shortwave_radiation ?? null,
  };
}

async function sha256Hex(obj) {
  const data = new TextEncoder().encode(JSON.stringify(obj));
  const hashBuf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default {
  async fetch(request, env = {}, _ctx = null, fetchImpl = fetch) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    try {
      if (url.pathname === "/" || url.pathname === "/health") {
        return new Response(
          JSON.stringify({
            service: "opengrid-ledger",
            status: "ok",
            endpoints: [
              "/api/grid",
              "/api/climate",
              "/api/verify",
              "/api/worldbank",
              "/.well-known/x402",
              "POST /api/verify/batch",
            ],
          }),
          { status: 200, headers: CORS_HEADERS }
        );
      }

      if (request.method === "GET" && url.pathname === "/.well-known/x402") {
        const pr = buildBatchPaymentRequired(`${url.origin}/api/verify/batch`, env);
        return new Response(
          JSON.stringify({
            x402Version: 2,
            service: "opengrid-ledger",
            facilitator: env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL,
            freeEndpoints: ["/api/grid", "/api/climate", "/api/verify", "/api/worldbank"],
            paidEndpoints: [{ route: "POST /api/verify/batch", accepts: pr.accepts }],
          }),
          { status: 200, headers: CORS_HEADERS }
        );
      }

      if (request.method === "POST" && url.pathname === "/api/verify/batch") {
        const pr = buildBatchPaymentRequired(request.url, env);
        const auth = request.headers.get("Authorization") || "";
        const apiKeyOk = Boolean(env.OPENGRID_API_KEY && auth === `Bearer ${env.OPENGRID_API_KEY}`);
        let settledHeader = null;

        if (!apiKeyOk) {
          const rawPay = request.headers.get("PAYMENT-SIGNATURE") || request.headers.get("X-PAYMENT");
          if (!rawPay) {
            return new Response(JSON.stringify(pr, null, 2), {
              status: 402,
              headers: { ...CORS_HEADERS, "PAYMENT-REQUIRED": encodeBase64Json(pr) },
            });
          }
          let paymentPayload;
          try {
            paymentPayload = decodeBase64Json(rawPay);
          } catch (err) {
            return new Response(JSON.stringify({ ...pr, error: `Invalid payment header: ${err.message}` }), {
              status: 402,
              headers: { ...CORS_HEADERS, "PAYMENT-REQUIRED": encodeBase64Json(pr) },
            });
          }
          const facilitator = (env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL).replace(/\/+$/, "");
          const verRes = await fetchImpl(`${facilitator}/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              x402Version: paymentPayload.x402Version ?? 2,
              paymentPayload,
              paymentRequirements: pr.accepts[0],
            }),
          });
          const verData = await verRes.json().catch(() => ({}));
          if (!verRes.ok || !verData.isValid) {
            return new Response(
              JSON.stringify({ ...pr, error: `Payment verification failed: ${verData.invalidReason || verRes.status}` }),
              { status: 402, headers: { ...CORS_HEADERS, "PAYMENT-REQUIRED": encodeBase64Json(pr) } }
            );
          }
          const settleRes = await fetchImpl(`${facilitator}/settle`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              x402Version: paymentPayload.x402Version ?? 2,
              paymentPayload,
              paymentRequirements: pr.accepts[0],
            }),
          });
          const settleData = await settleRes.json().catch(() => ({}));
          if (!settleRes.ok || !settleData.success) {
            return new Response(
              JSON.stringify({ ok: false, error: `Settlement failed: ${settleData.errorReason || settleRes.status}` }),
              { status: 402, headers: CORS_HEADERS }
            );
          }
          settledHeader = encodeBase64Json({
            success: true,
            transaction: settleData.transaction || settleData.txHash || null,
            network: settleData.network || pr.accepts[0].network,
          });
        }

        let body;
        try {
          body = await request.json();
        } catch {
          return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers: CORS_HEADERS });
        }
        const snapshots = body?.snapshots;
        if (!Array.isArray(snapshots) || snapshots.length === 0 || snapshots.length > 10) {
          return new Response(
            JSON.stringify({ error: "Provide `snapshots` array of 1..10 `{ grid, climate }` objects" }),
            { status: 400, headers: CORS_HEADERS }
          );
        }

        const reports = [];
        for (const snap of snapshots) {
          const report = verifySnapshot(snap.grid || {}, snap.climate || {});
          report.provenance_sha256 = await sha256Hex({
            grid: report.grid,
            climate: report.climate,
            implied_intensity_gco2_kwh: report.implied_intensity_gco2_kwh,
          });
          reports.push(report);
        }
        const bundleSha256 = await sha256Hex(reports.map((r) => r.provenance_sha256));
        const headers = { ...CORS_HEADERS };
        if (settledHeader) {
          headers["PAYMENT-RESPONSE"] = settledHeader;
          headers["X-PAYMENT-RESPONSE"] = settledHeader;
        }
        return new Response(
          JSON.stringify({
            status: reports.every((r) => r.status === "pass") ? "pass" : "warn",
            count: reports.length,
            bundle_provenance_sha256: bundleSha256,
            reports,
          }),
          { status: 200, headers }
        );
      }

      if (url.pathname === "/api/grid") {
        const grid = await getUkGrid();
        return new Response(JSON.stringify(grid), { status: 200, headers: CORS_HEADERS });
      }

      if (url.pathname === "/api/climate") {
        const lat = Number(url.searchParams.get("lat") || 51.5074);
        const lon = Number(url.searchParams.get("lon") || -0.1278);
        const climate = await getOpenMeteo(lat, lon);
        return new Response(JSON.stringify(climate), { status: 200, headers: CORS_HEADERS });
      }

      if (url.pathname === "/api/verify") {
        const [grid, climate] = await Promise.all([getUkGrid(), getOpenMeteo(51.5074, -0.1278)]);
        const report = verifySnapshot(grid, climate);
        report.provenance_sha256 = await sha256Hex({
          grid: report.grid,
          climate: report.climate,
          implied_intensity_gco2_kwh: report.implied_intensity_gco2_kwh,
        });
        return new Response(JSON.stringify(report), { status: 200, headers: CORS_HEADERS });
      }

      if (url.pathname === "/api/worldbank") {
        const countries = url.searchParams.get("countries") || "GBR;USA;DEU";
        const wbUrl = `https://api.worldbank.org/v2/country/${encodeURIComponent(countries)}/indicator/EG.FEC.RNEW.ZS?format=json&per_page=15`;
        const raw = await fetchJson(wbUrl);
        const rows = Array.isArray(raw) && Array.isArray(raw[1]) ? raw[1] : [];
        const records = rows
          .filter((r) => r.value !== null && r.value !== undefined)
          .map((r) => ({
            country_iso3: r.countryiso3code,
            country: r.country?.value || null,
            year: Number(r.date),
            renewable_pct: Number(r.value),
          }));
        return new Response(JSON.stringify({ source: "world_bank", indicator: "EG.FEC.RNEW.ZS", records }), {
          status: 200,
          headers: CORS_HEADERS,
        });
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: CORS_HEADERS });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message || "Internal error" }), {
        status: 502,
        headers: CORS_HEADERS,
      });
    }
  },
};
