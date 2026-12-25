"""Command-line interface for OpenGrid Ledger."""

from __future__ import annotations

import argparse
import json
import sys

from opengrid_ledger.sources import fetch_open_meteo, fetch_uk_grid_snapshot, fetch_world_bank_renewable
from opengrid_ledger.verify import verify_snapshot


def format_markdown(report: dict) -> str:
    """Format a verification report as concise Markdown."""
    grid = report["grid"]
    climate = report["climate"]
    lines = [
        f"# OpenGrid Ledger Verification Report (`{report['status'].upper()}`)",
        "",
        f"- **Window:** `{grid.get('from')}` → `{grid.get('to')}`",
        f"- **Carbon Intensity:** {grid.get('intensity_actual_gco2_kwh')} gCO2/kWh "
        f"(forecast: {grid.get('intensity_forecast_gco2_kwh')}, index: `{grid.get('intensity_index')}`)",
        f"- **Implied Intensity:** {report['implied_intensity_gco2_kwh']} gCO2/kWh",
        f"- **Open-Meteo (London):** {climate.get('temperature_c')}°C, "
        f"wind {climate.get('wind_speed_kmh')} km/h, solar {climate.get('shortwave_radiation_wm2')} W/m²",
        f"- **Provenance SHA-256:** `{report['provenance_sha256']}`",
        "",
        "## Checks",
    ]
    for chk in report["checks"]:
        lines.append(f"- [{chk['status'].upper()}] `{chk['id']}`: {chk['detail']}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="opengrid-ledger", description="Verify public climate & energy datasets.")
    sub = parser.add_subparsers(dest="command", required=True)

    v_parser = sub.add_parser("verify", help="Fetch and cross-verify UK Grid + Open-Meteo data.")
    v_parser.add_argument("--format", choices=["json", "markdown"], default="json")
    v_parser.add_argument("--lat", type=float, default=51.5074)
    v_parser.add_argument("--lon", type=float, default=-0.1278)

    wb_parser = sub.add_parser("worldbank", help="Fetch World Bank renewable energy %.")
    wb_parser.add_argument("--countries", default="GBR;USA;DEU")

    args = parser.parse_args(argv)

    if args.command == "verify":
        grid = fetch_uk_grid_snapshot()
        climate = fetch_open_meteo(lat=args.lat, lon=args.lon)
        report = verify_snapshot(grid, climate)
        if args.format == "markdown":
            print(format_markdown(report))
        else:
            print(json.dumps(report, indent=2))
        return 0

    if args.command == "worldbank":
        records = fetch_world_bank_renewable(countries=args.countries)
        print(json.dumps(records, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
