"""Cross-source verification and provenance hashing for OpenGrid Ledger."""

from __future__ import annotations

import hashlib
import json
from typing import Any

# Standard lifecycle/direct emission factors (gCO2eq/kWh) used for sanity-checking
# reported grid carbon intensity against generation mix percentages.
EMISSION_FACTORS_GCO2_KWH: dict[str, float] = {
    "coal": 937.0,
    "gas": 394.0,
    "biomass": 120.0,
    "imports": 250.0,
    "other": 300.0,
    "nuclear": 0.0,
    "hydro": 0.0,
    "wind": 0.0,
    "solar": 0.0,
}


def compute_provenance_sha256(payload: dict[str, Any]) -> str:
    """Compute a deterministic SHA-256 digest of a normalized JSON payload."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def estimate_intensity_from_mix(mix_pct: dict[str, float]) -> float:
    """Estimate grid carbon intensity (gCO2/kWh) from generation mix percentages."""
    total = 0.0
    for fuel, pct in mix_pct.items():
        factor = EMISSION_FACTORS_GCO2_KWH.get(fuel, 0.0)
        total += (pct / 100.0) * factor
    return round(total, 2)


def verify_snapshot(grid: dict[str, Any], climate: dict[str, Any]) -> dict[str, Any]:
    """Run cross-source verification checks on normalized UK Grid + Open-Meteo data."""
    checks: list[dict[str, Any]] = []
    mix = grid.get("generation_mix_pct") or {}

    # 1. Generation mix sum check (should be ~100% +/- 0.5%)
    mix_sum = round(sum(mix.values()), 2)
    mix_ok = 99.5 <= mix_sum <= 100.5
    checks.append(
        {
            "id": "generation_mix_sum",
            "status": "pass" if mix_ok else "warn",
            "detail": f"Generation mix sums to {mix_sum}% (expected 99.5%..100.5%)",
        }
    )

    # 2. Implied vs reported carbon intensity cross-check
    implied = estimate_intensity_from_mix(mix)
    reported = grid.get("intensity_actual_gco2_kwh")
    if reported is None:
        reported = grid.get("intensity_forecast_gco2_kwh")

    if reported is not None:
        diff = round(abs(implied - float(reported)), 2)
        intensity_ok = diff <= 45.0
        checks.append(
            {
                "id": "intensity_mix_consistency",
                "status": "pass" if intensity_ok else "warn",
                "detail": f"Reported {reported} gCO2/kWh vs implied {implied} gCO2/kWh (delta={diff})",
            }
        )
    else:
        checks.append(
            {
                "id": "intensity_mix_consistency",
                "status": "warn",
                "detail": "No reported actual or forecast intensity available",
            }
        )

    # 3. Solar generation vs Open-Meteo shortwave radiation sanity check
    solar_pct = float(mix.get("solar", 0.0))
    radiation = climate.get("shortwave_radiation_wm2")
    if radiation is not None:
        solar_sane = not (solar_pct > 20.0 and float(radiation) < 5.0)
        checks.append(
            {
                "id": "solar_radiation_sanity",
                "status": "pass" if solar_sane else "warn",
                "detail": f"UK solar={solar_pct}% at London shortwave_radiation={radiation} W/m²",
            }
        )

    # 4. Wind generation vs Open-Meteo wind speed sanity check
    wind_pct = float(mix.get("wind", 0.0))
    wind_kmh = climate.get("wind_speed_kmh")
    if wind_kmh is not None:
        wind_sane = not (wind_pct > 55.0 and float(wind_kmh) < 2.0)
        checks.append(
            {
                "id": "wind_speed_sanity",
                "status": "pass" if wind_sane else "warn",
                "detail": f"UK wind={wind_pct}% at London wind_speed={wind_kmh} km/h",
            }
        )

    overall = "pass" if all(c["status"] == "pass" for c in checks) else "warn"
    core_payload = {"grid": grid, "climate": climate, "implied_intensity_gco2_kwh": implied}
    return {
        "status": overall,
        "checks": checks,
        "implied_intensity_gco2_kwh": implied,
        "provenance_sha256": compute_provenance_sha256(core_payload),
        "grid": grid,
        "climate": climate,
    }
