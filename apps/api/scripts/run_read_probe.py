"""Run one bounded synthetic read-only tool call proof and print safe JSON evidence."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

from pydantic import ValidationError

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.adapters.model_provider import build_model_provider  # noqa: E402
from app.agents.read_tool import (  # noqa: E402
    ReadProbeRequest,
    ReadToolError,
    execute_read_tool_probe,
)
from app.config import ConfigError, load_settings  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Execute PartnerJual synthetic read-tool proof.")
    parser.add_argument(
        "--mode",
        choices=("mock", "live"),
        default="mock",
        help="Transport mode: 'mock' (default offline contract) or 'live' (requires provider key).",
    )
    parser.add_argument(
        "--prompt",
        default="Cek stok Arabika 250g pada katalog sintetis",
        help="Bounded synthetic prompt (never pass real PII or secrets).",
    )
    args = parser.parse_args(argv)

    env = dict(os.environ)
    env.setdefault("APP_ENV", "local")
    env["MODEL_MODE"] = args.mode

    try:
        settings = load_settings(env)
        provider = build_model_provider(settings)
        evidence = execute_read_tool_probe(
            request=ReadProbeRequest(prompt=args.prompt),
            settings=settings,
            provider=provider,
        )
    except (ConfigError, ReadToolError, ValidationError) as exc:
        print(
            json.dumps(
                {
                    "status": "blocked_or_failed",
                    "mode": args.mode,
                    "reason": "Masukan uji tidak valid." if isinstance(exc, ValidationError) else str(exc),
                },
                indent=2,
                ensure_ascii=False,
            ),
            file=sys.stderr,
        )
        return 1

    print(json.dumps(evidence.model_dump(), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
