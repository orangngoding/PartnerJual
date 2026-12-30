"""Export or verify the deterministic PartnerJual OpenAPI contract."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

API_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = API_ROOT.parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.config import load_settings  # noqa: E402
from app.main import create_app  # noqa: E402

OPENAPI_OUTPUT_PATH = REPO_ROOT / "docs" / "api" / "openapi.json"


def build_contract_openapi() -> dict[str, Any]:
    """Generate a deterministic OpenAPI schema independent of host environment vars."""
    contract_settings = load_settings(
        {
            "APP_ENV": "local",
            "RELEASE_ID": "0.2.0",
            "GIT_SHA": "contract",
            "SCENARIO_VERSION": "kopi-v8.0",
            "POLICY_VERSION": "v1.0",
            "ENABLE_DEMO_ROUTES": "true",
            "MODEL_MODE": "mock",
        }
    )
    contract_app = create_app(settings=contract_settings)
    return contract_app.openapi()


def render_openapi_json() -> str:
    return json.dumps(build_contract_openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export or check PartnerJual OpenAPI contract.")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify committed docs/api/openapi.json matches the live FastAPI schema.",
    )
    args = parser.parse_args(argv)

    expected = render_openapi_json()
    if args.check:
        if not OPENAPI_OUTPUT_PATH.exists():
            print(f"FAIL: Kontrak OpenAPI tidak ditemukan di {OPENAPI_OUTPUT_PATH}", file=sys.stderr)
            return 1
        actual = OPENAPI_OUTPUT_PATH.read_text(encoding="utf-8")
        if actual != expected:
            print(
                "FAIL: docs/api/openapi.json berbeda dari skema FastAPI saat ini. "
                "Jalankan `python scripts/export_openapi.py` untuk memperbarui kontrak.",
                file=sys.stderr,
            )
            return 1
        print("PASS: Kontrak OpenAPI cocok dengan skema FastAPI aktif.")
        return 0

    OPENAPI_OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OPENAPI_OUTPUT_PATH.write_text(expected, encoding="utf-8", newline="\n")
    print(f"WROTE: {OPENAPI_OUTPUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
