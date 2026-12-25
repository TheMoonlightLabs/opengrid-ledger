# OpenGrid Ledger

Reproducible public-data verification toolkit, Cloudflare Worker API, and live dashboard for climate and energy datasets.

## Data Sources
- **UK National Grid Carbon Intensity API** (`/intensity`, `/generation`)
- **Open-Meteo Weather & Solar/Wind API** (`temperature_2m`, `wind_speed_10m`, `shortwave_radiation`)
- **World Bank Open Data API** (`EG.FEC.RNEW.ZS` renewable energy % of total final energy consumption)

## Cross-Source Verification Checks
1. `generation_mix_sum`: Verifies reported fuel percentages sum to `99.5%..100.5%`.
2. `intensity_mix_consistency`: Computes implied carbon intensity (gCO₂/kWh) from the generation mix using standard emission factors and compares against reported actual/forecast intensity.
3. `solar_radiation_sanity`: Cross-checks UK solar generation % against Open-Meteo shortwave radiation (W/m²).
4. `wind_speed_sanity`: Cross-checks UK wind generation % against Open-Meteo wind speed (km/h).
5. **Provenance**: Deterministic SHA-256 digest of normalized records.

## Quickstart (Python 3.12, zero external dependencies)
```bash
python3 -m unittest discover -s tests -v
python3 -m opengrid_ledger.cli verify --format markdown
python3 -m opengrid_ledger.cli worldbank --countries GBR;USA;DEU
```

## Cloudflare Worker API
- Live URL: `https://an-lin-opengrid-ledger.moonlightlabs.workers.dev`
- Endpoints: `/`, `/api/grid`, `/api/climate`, `/api/verify`
- Local tests: `node --test worker/test_worker.mjs`
