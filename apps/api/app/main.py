"""FastAPI entrypoint, root health/ready probes, error envelopes, and app factory."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import re
from typing import Literal
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
import psycopg
from pydantic import BaseModel, ConfigDict
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.adapters.model_provider import ModelProvider, ProviderError
from app.agents.read_tool import ReadToolError, safe_trace_id
from app.api.v1.router import ErrorEnvelope, build_v1_router
from app.config import ModelMode, Settings, load_settings

_SAFE_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_VALIDATION_MESSAGES = {
    "extra_forbidden": "Kolom tambahan tidak diizinkan.",
    "missing": "Kolom wajib diisi.",
    "string_type": "Masukkan nilai berupa teks.",
    "string_too_short": "Teks terlalu pendek.",
    "string_too_long": "Teks terlalu panjang.",
    "enum": "Pilih salah satu nilai yang tersedia.",
    "json_invalid": "Format JSON tidak valid.",
    "model_attributes_type": "Masukkan objek JSON.",
}
_HTTP_MESSAGES = {
    400: "Permintaan tidak valid.",
    401: "Silakan masuk kembali.",
    403: "Akses tidak diizinkan.",
    404: "Sumber daya tidak ditemukan.",
    405: "Metode permintaan tidak diizinkan.",
    409: "Data berubah. Tinjau kembali sebelum melanjutkan.",
    429: "Batas permintaan tercapai. Coba lagi nanti.",
}


class HealthResponse(BaseModel):
    """Liveness response at GET /health (no secrets or private data)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    status: Literal["ok"]
    service: Literal["partnerjual-api"]
    app_env: str
    release_id: str
    scenario_version: str
    policy_version: str
    server_time: str


class DependencyCheck(BaseModel):
    """Sanitized status of a single readiness dependency."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    status: Literal["ok", "not_configured", "unavailable"]
    detail: str


class ModelReadiness(BaseModel):
    """Non-billing readiness metadata for the configured model provider."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    mode: Literal["disabled", "mock", "live"]
    provider_ready: bool
    detail: str


class ReadyChecks(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    database: DependencyCheck
    model: ModelReadiness


class ReadyResponse(BaseModel):
    """Readiness response at GET /ready (200 ready or 503 not_ready)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    status: Literal["ready", "not_ready"]
    service: Literal["partnerjual-api"]
    app_env: str
    release_id: str
    server_time: str
    checks: ReadyChecks


ReadinessChecker = Callable[[], DependencyCheck]


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _default_database_check(settings: Settings) -> DependencyCheck:
    if settings.database_url is None:
        return DependencyCheck(
            status="not_configured",
            detail="Basis data belum dikonfigurasi pada profil lokal/CI.",
        )
    dsn = settings.database_url.get_secret_value()
    try:
        with psycopg.connect(dsn, connect_timeout=2) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
    except Exception:
        return DependencyCheck(
            status="unavailable",
            detail="Koneksi basis data tidak tersedia.",
        )
    return DependencyCheck(status="ok", detail="Basis data siap menerima koneksi.")


def _model_readiness(settings: Settings) -> ModelReadiness:
    if settings.model_mode is ModelMode.DISABLED:
        return ModelReadiness(
            mode="disabled",
            provider_ready=False,
            detail="Inferensi model nonaktif; jalur transaksi tetap siap.",
        )
    if settings.model_mode is ModelMode.MOCK:
        return ModelReadiness(
            mode="mock",
            provider_ready=True,
            detail="Transport tiruan aktif untuk uji kontrak sintetis.",
        )
    return ModelReadiness(
        mode="live",
        provider_ready=True,
        detail="Konfigurasi penyedia model langsung tersedia di server.",
    )


def _request_id_for(request: Request) -> str:
    existing = getattr(request.state, "request_id", None)
    if isinstance(existing, str) and existing:
        return existing
    return f"req-{uuid.uuid4().hex[:12]}"


def create_app(
    *,
    settings: Settings | None = None,
    readiness_checker: ReadinessChecker | None = None,
    model_provider: ModelProvider | None = None,
) -> FastAPI:
    """Create a fail-closed configured PartnerJual FastAPI application."""
    active_settings = load_settings() if settings is None else settings
    db_checker: ReadinessChecker = (
        readiness_checker
        if readiness_checker is not None
        else (lambda: _default_database_check(active_settings))
    )

    api = FastAPI(
        title="PartnerJual API",
        version=active_settings.release_id,
        description=(
            "Kontrak API fondasi PartnerJual: probe kesehatan, konfigurasi fail-closed, "
            "dan pembuktian alat baca sintetis baca-saja."
        ),
        debug=active_settings.debug,
    )
    api.state.settings = active_settings

    @api.middleware("http")
    async def security_and_request_id_middleware(request: Request, call_next):
        incoming = (request.headers.get("x-request-id") or "").strip()
        req_id = (
            incoming if _SAFE_REQUEST_ID_RE.fullmatch(incoming) and safe_trace_id(incoming) == incoming
            else f"req-{uuid.uuid4().hex[:12]}"
        )
        request.state.request_id = req_id
        response = await call_next(request)
        response.headers["X-Request-Id"] = req_id
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @api.exception_handler(ReadToolError)
    async def handle_read_tool_error(request: Request, exc: ReadToolError) -> JSONResponse:
        envelope = ErrorEnvelope(
            code=exc.code,
            message=exc.message,
            request_id=_request_id_for(request),
            retryable=exc.status_code == 503,
        )
        return JSONResponse(status_code=exc.status_code, content=envelope.model_dump())

    @api.exception_handler(ProviderError)
    async def handle_provider_error(request: Request, exc: ProviderError) -> JSONResponse:
        envelope = ErrorEnvelope(
            code=exc.code,
            message=exc.message,
            request_id=_request_id_for(request),
            retryable=exc.status_code == 503,
        )
        return JSONResponse(status_code=exc.status_code, content=envelope.model_dump())

    @api.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details: dict[str, str] = {}
        for err in exc.errors()[:10]:
            # Never echo unknown field names, rejected values or validator messages.
            loc = err.get("loc", ())
            field = "body"
            if len(loc) == 2 and loc[0] == "body" and loc[1] in ("prompt", "audience", "data_class"):
                field = f"body.{loc[1]}"
            details[field] = _VALIDATION_MESSAGES.get(err["type"], "Nilai tidak valid.")
        envelope = ErrorEnvelope(
            code="VALIDATION_ERROR",
            message="Masukan tidak memenuhi kontrak validasi server.",
            request_id=_request_id_for(request),
            retryable=False,
            details=details or None,
        )
        return JSONResponse(status_code=422, content=envelope.model_dump())

    @api.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code_map = {
            400: "BAD_REQUEST",
            401: "UNAUTHORIZED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            405: "METHOD_NOT_ALLOWED",
            409: "CONFLICT",
            429: "RATE_LIMITED",
            503: "SERVICE_UNAVAILABLE",
        }
        envelope = ErrorEnvelope(
            code=code_map.get(exc.status_code, "HTTP_ERROR"),
            message=_HTTP_MESSAGES.get(exc.status_code, "Permintaan tidak dapat diproses."),
            request_id=_request_id_for(request),
            retryable=exc.status_code in {429, 503},
        )
        return JSONResponse(status_code=exc.status_code, content=envelope.model_dump())

    @api.get(
        "/health",
        response_model=HealthResponse,
        tags=["ops"],
        summary="Probe liveness proses API tanpa detail rahasia",
    )
    def get_health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service="partnerjual-api",
            app_env=active_settings.app_env.value,
            release_id=active_settings.release_id,
            scenario_version=active_settings.scenario_version,
            policy_version=active_settings.policy_version,
            server_time=_utc_now_iso(),
        )

    @api.get(
        "/ready",
        response_model=ReadyResponse,
        responses={503: {"model": ReadyResponse}},
        tags=["ops"],
        summary="Probe kesiapan dependensi kritis tanpa membocorkan rahasia",
    )
    def get_ready() -> JSONResponse:
        try:
            db_check = db_checker()
        except Exception:
            # Never propagate raw driver exceptions that may contain a connection string.
            db_check = DependencyCheck(
                status="unavailable",
                detail="Koneksi basis data tidak tersedia.",
            )
        model_check = _model_readiness(active_settings)
        ready = db_check.status in {"ok", "not_configured"}
        payload = ReadyResponse(
            status="ready" if ready else "not_ready",
            service="partnerjual-api",
            app_env=active_settings.app_env.value,
            release_id=active_settings.release_id,
            server_time=_utc_now_iso(),
            checks=ReadyChecks(database=db_check, model=model_check),
        )
        return JSONResponse(status_code=200 if ready else 503, content=payload.model_dump())

    api.include_router(build_v1_router(active_settings, model_provider=model_provider))
    return api


app = create_app()
