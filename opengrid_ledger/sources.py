"""Public-data fetchers and normalizers for OpenGrid Ledger."""

from __future__ import annotations

import json
import urllib.request
from typing import Any

USER_AGENT = "OpenGridLedger/0.1 (+https://github.com/TheMoonlightLabs/opengrid-ledger)"

CARBON_INTENSITY_URL = "https://api.carbonintensity.org.uk/intensity"
CARBON_GENERATION_URL = "https://api.carbonintensity.org.uk/generation"
OPEN_METEO_URL = (
    "https://api.open-meteo.com/v1/forecast"
    "?latitude={lat}&longitude={lon}"
    "&current=temperature_2m,wind_speed_10m,shortwave_radiation"
)
WORLD_BANK_URL = (
    "https://api.worldbank.org/v2/country/{countries}/indicator/{indicator}"
    "?format=json&per_page={per_page}"
)


def fetch_json(url: str, timeout: float = 15.0) -> Any:
    """Fetch JSON from a public HTTP(S) endpoint."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_uk_grid_snapshot() -> dict[str, Any]:
    """Fetch and normalize UK National Grid carbon intensity and generation mix."""
    intensity_raw = fetch_json(CARBON_INTENSITY_URL)
    generation_raw = fetch_json(CARBON_GENERATION_URL)
    return normalize_uk_grid(intensity_raw, generation_raw)


def normalize_uk_grid(intensity_raw: dict[str, Any], generation_raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize UK National Grid intensity and generation responses."""
    i_entry = (intensity_raw.get("data") or [{}])[0]
    g_data = generation_raw.get("data") or {}
    mix_list = g_data.get("generationmix") or []
    mix = {item["fuel"]: float(item["perc"]) for item in mix_list if "fuel" in item and "perc" in item}

    intensity = i_entry.get("intensity") or {}
    return {
        "source": "uk_national_grid",
        "from": i_entry.get("from") or g_data.get("from"),
        "to": i_entry.get("to") or g_data.get("to"),
        "intensity_actual_gco2_kwh": intensity.get("actual"),
        "intensity_forecast_gco2_kwh": intensity.get("forecast"),
        "intensity_index": intensity.get("index"),
        "generation_mix_pct": mix,
    }


def fetch_open_meteo(lat: float = 51.5074, lon: float = -0.1278) -> dict[str, Any]:
    """Fetch and normalize Open-Meteo current weather & solar/wind telemetry."""
    url = OPEN_METEO_URL.format(lat=lat, lon=lon)
    raw = fetch_json(url)
    return normalize_open_meteo(raw)


def normalize_open_meteo(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize Open-Meteo forecast response."""
    current = raw.get("current") or {}
    units = raw.get("current_units") or {}
    return {
        "source": "open_meteo",
        "latitude": raw.get("latitude"),
        "longitude": raw.get("longitude"),
        "time": current.get("time"),
        "temperature_c": current.get("temperature_2m"),
        "wind_speed_kmh": current.get("wind_speed_10m"),
        "shortwave_radiation_wm2": current.get("shortwave_radiation"),
        "units": {
            "temperature": units.get("temperature_2m", "°C"),
            "wind_speed": units.get("wind_speed_10m", "km/h"),
            "shortwave_radiation": units.get("shortwave_radiation", "W/m²"),
        },
    }


def fetch_world_bank_renewable(countries: str = "GBR;USA;DEU", per_page: int = 15) -> list[dict[str, Any]]:
    """Fetch World Bank renewable energy consumption (% of total final energy)."""
    url = WORLD_BANK_URL.format(countries=countries, indicator="EG.FEC.RNEW.ZS", per_page=per_page)
    raw = fetch_json(url)
    if not isinstance(raw, list) or len(raw) < 2 or not isinstance(raw[1], list):
        return []
    records = []
    for row in raw[1]:
        if row.get("value") is not None:
            records.append(
                {
                    "country_iso3": row.get("countryiso3code"),
                    "country": (row.get("country") or {}).get("value"),
                    "year": int(row["date"]),
                    "renewable_pct": float(row["value"]),
                }
            )
    return records
