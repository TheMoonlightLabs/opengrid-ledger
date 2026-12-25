"""Unit tests for opengrid_ledger normalization and cross-source verification."""

import unittest

from opengrid_ledger.sources import normalize_open_meteo, normalize_uk_grid
from opengrid_ledger.verify import compute_provenance_sha256, estimate_intensity_from_mix, verify_snapshot


class TestOpenGridLedger(unittest.TestCase):
    def setUp(self) -> None:
        self.intensity_raw = {
            "data": [
                {
                    "from": "2026-12-25T09:00Z",
                    "to": "2026-12-25T09:30Z",
                    "intensity": {"forecast": 50, "actual": 51, "index": "low"},
                }
            ]
        }
        self.generation_raw = {
            "data": {
                "from": "2026-12-25T09:00Z",
                "to": "2026-12-25T09:30Z",
                "generationmix": [
                    {"fuel": "biomass", "perc": 2.9},
                    {"fuel": "coal", "perc": 0},
                    {"fuel": "imports", "perc": 5.3},
                    {"fuel": "gas", "perc": 10.9},
                    {"fuel": "nuclear", "perc": 19.1},
                    {"fuel": "other", "perc": 0},
                    {"fuel": "hydro", "perc": 0},
                    {"fuel": "solar", "perc": 0.8},
                    {"fuel": "wind", "perc": 61.0},
                ],
            }
        }
        self.meteo_raw = {
            "latitude": 51.51,
            "longitude": -0.13,
            "current_units": {
                "temperature_2m": "°C",
                "wind_speed_10m": "km/h",
                "shortwave_radiation": "W/m²",
            },
            "current": {
                "time": "2026-12-25T09:30",
                "temperature_2m": 12.8,
                "wind_speed_10m": 14.4,
                "shortwave_radiation": 62.0,
            },
        }

    def test_normalize_uk_grid(self) -> None:
        grid = normalize_uk_grid(self.intensity_raw, self.generation_raw)
        self.assertEqual(grid["intensity_actual_gco2_kwh"], 51)
        self.assertEqual(grid["intensity_index"], "low")
        self.assertEqual(grid["generation_mix_pct"]["wind"], 61.0)

    def test_normalize_open_meteo(self) -> None:
        climate = normalize_open_meteo(self.meteo_raw)
        self.assertEqual(climate["temperature_c"], 12.8)
        self.assertEqual(climate["wind_speed_kmh"], 14.4)
        self.assertEqual(climate["shortwave_radiation_wm2"], 62.0)

    def test_verify_snapshot_pass(self) -> None:
        grid = normalize_uk_grid(self.intensity_raw, self.generation_raw)
        climate = normalize_open_meteo(self.meteo_raw)
        report = verify_snapshot(grid, climate)
        self.assertEqual(report["status"], "pass")
        self.assertEqual(len(report["checks"]), 4)
        self.assertTrue(all(c["status"] == "pass" for c in report["checks"]))
        self.assertEqual(len(report["provenance_sha256"]), 64)

    def test_verify_snapshot_warns_on_bad_mix_sum(self) -> None:
        grid = normalize_uk_grid(self.intensity_raw, self.generation_raw)
        grid["generation_mix_pct"]["wind"] = 10.0  # sum drops well below 99.5%
        climate = normalize_open_meteo(self.meteo_raw)
        report = verify_snapshot(grid, climate)
        self.assertEqual(report["status"], "warn")
        mix_check = next(c for c in report["checks"] if c["id"] == "generation_mix_sum")
        self.assertEqual(mix_check["status"], "warn")

    def test_provenance_hash_deterministic(self) -> None:
        a = compute_provenance_sha256({"x": 1, "y": 2})
        b = compute_provenance_sha256({"y": 2, "x": 1})
        self.assertEqual(a, b)

    def test_estimate_intensity(self) -> None:
        implied = estimate_intensity_from_mix({"gas": 50.0, "wind": 50.0})
        self.assertEqual(implied, 197.0)


if __name__ == "__main__":
    unittest.main()
