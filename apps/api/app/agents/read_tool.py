"""Closed-schema synthetic read-only tool call validation and safe evidence recording."""

from __future__ import annotations

import json
import math
import re
import time
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError, field_validator

from app.adapters.model_provider import (
    InferenceMode,
    MockReadToolProvider,
    ModelProvider,
    ProviderError,
    SYSTEM_READ_TOOL_INSTRUCTION,
    check_provider_eligibility,
)
from app.config import AudienceClass, DataClass, ModelMode, Settings, detect_model_provider
from app.domain.synthetic_catalog import (
    SCENARIO_VERSION,
    CatalogSearchResult,
    search_synthetic_catalog,
)

TOOL_NAME_SEARCH_CATALOG = "search_catalog"
ALLOWED_READ_TOOLS = frozenset({TOOL_NAME_SEARCH_CATALOG})

# Only this diagnostic probe uses fixed fixtures. Never forward user-supplied text.
_CATALOG_TERMS = (
    "AR250", "GA200", "arabika", "kopi", "kopi arabika", "kopi arabika 250 g",
    "gula", "aren", "gula aren", "gula aren 200 g",
)
_QUERIES = {term.casefold(): term for term in _CATALOG_TERMS}
_PROBES = {
    f"{prefix}{term}".casefold(): f"Cek stok {term}"
    for term in _CATALOG_TERMS
    for prefix in ("", "Cek ", "Cari ", "Cek stok ", "Periksa katalog ")
}
_PROBES.update({
    "cek stok arabika 250g": "Cek stok Arabika 250g",
    "cek stok arabika 250g saat ini": "Cek stok Arabika 250g saat ini",
    "cek stok arabika 250g pada katalog sintetis": "Cek stok Arabika 250g pada katalog sintetis",
    "cek semua": "Cek semua",
})

READ_TOOL_SCHEMA: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": TOOL_NAME_SEARCH_CATALOG,
        "description": (
            "Cari produk pada katalog sintetis Kopi Nusantara secara baca-saja (A0). "
            "Tidak mengubah stok, keranjang, atau pesanan."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 80,
                    "description": "SKU atau kata kunci produk sintetis (mis. AR250, arabika, gula).",
                },
                "max_results": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 5,
                    "description": "Batas jumlah kandidat katalog (1 sampai 5).",
                },
            },
            "required": ["query", "max_results"],
            "additionalProperties": False,
        },
    },
}

_SAFE_TRACE_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_SECRET_LIKE_RE = re.compile(
    r"(gsk_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|sk-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._-]{8,}|postgresql://)",
    re.IGNORECASE,
)

# Reference rates for transparent cost estimation (public reference rates).
_USD_TO_IDR_REFERENCE = 16000
_GEMINI_FLASH_LITE_IN_USD_PER_M = 0.30
_GEMINI_FLASH_LITE_OUT_USD_PER_M = 2.50


class ReadToolError(RuntimeError):
    """Structured fail-closed policy or validation error for read-tool execution."""

    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class SearchCatalogArgs(BaseModel):
    """Closed-schema arguments for the single A0 read-only catalog search tool."""

    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=1, max_length=80)
    max_results: StrictInt = Field(ge=1, le=5)

    @field_validator("query")
    @classmethod
    def _validate_query(cls, value: str) -> str:
        cleaned = _QUERIES.get(value.strip().casefold())
        if not cleaned:
            raise ValueError("Kata kunci tidak valid.")
        return cleaned


class ReadProbeRequest(BaseModel):
    """Bounded synthetic input for proving a read-only tool selection."""

    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=1, max_length=200)
    data_class: DataClass = DataClass.SYNTHETIC
    audience: AudienceClass = AudienceClass.ADULT_BUSINESS

    @field_validator("prompt")
    @classmethod
    def _validate_prompt(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or _CONTROL_CHAR_RE.search(cleaned):
            raise ValueError("Prompt sintetis tidak valid.")
        return cleaned


class TokenUsageEvidence(BaseModel):
    """Safe token & cost telemetry (integer IDR + rounded USD reference)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    estimated_cost_idr: int
    pricing_basis: str


class SafeReadInput(BaseModel):
    """Closed-schema safe synthetic input recorded in read-tool evidence."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    query: str
    max_results: int
    data_class: Literal["synthetic"]


class ReadToolEvidence(BaseModel):
    """Auditable read-tool execution evidence without secrets or internal model reasoning."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    request_id: str
    actor_label: Literal["MODEL", "SIMULATOR"]
    inference_mode: InferenceMode
    provider: Literal["mock", "groq", "gemini"]
    model: str
    provider_request_id: str
    tool_name: Literal["search_catalog"]
    safe_input: SafeReadInput
    result: CatalogSearchResult
    duration_ms: int
    usage: TokenUsageEvidence
    scenario_version: str
    policy_version: str


def safe_trace_id(raw: str) -> str:
    candidate = raw.strip()
    if _SAFE_TRACE_RE.fullmatch(candidate) and not _SECRET_LIKE_RE.search(candidate):
        return candidate
    return "id-unavailable"


def _estimate_usage(
    *,
    provider: Literal["mock", "groq", "gemini"],
    gemini_tier: Literal["free", "paid"],
    input_tokens: int,
    output_tokens: int,
) -> TokenUsageEvidence:
    safe_in = max(0, input_tokens)
    safe_out = max(0, output_tokens)
    total = safe_in + safe_out

    if provider == "mock":
        return TokenUsageEvidence(
            input_tokens=safe_in,
            output_tokens=safe_out,
            total_tokens=total,
            estimated_cost_usd=0.0,
            estimated_cost_idr=0,
            pricing_basis="mock-transport-zero-cost",
        )
    if provider == "groq":
        return TokenUsageEvidence(
            input_tokens=safe_in,
            output_tokens=safe_out,
            total_tokens=total,
            estimated_cost_usd=0.0,
            estimated_cost_idr=0,
            pricing_basis="groq-free-tier-reference-0",
        )

    usd = (
        safe_in * _GEMINI_FLASH_LITE_IN_USD_PER_M + safe_out * _GEMINI_FLASH_LITE_OUT_USD_PER_M
    ) / 1_000_000.0
    if gemini_tier == "free":
        return TokenUsageEvidence(
            input_tokens=safe_in,
            output_tokens=safe_out,
            total_tokens=total,
            estimated_cost_usd=0.0,
            estimated_cost_idr=0,
            pricing_basis="gemini-free-tier-reference-0",
        )
    return TokenUsageEvidence(
        input_tokens=safe_in,
        output_tokens=safe_out,
        total_tokens=total,
        estimated_cost_usd=round(usd, 8),
        estimated_cost_idr=math.ceil(usd * _USD_TO_IDR_REFERENCE),
        pricing_basis="gemini-standard-ref",
    )


def _preflight(prompt: str, settings: Settings, provider: ModelProvider) -> None:
    if settings.model_mode is ModelMode.DISABLED:
        raise ReadToolError("PROVIDER_NOT_CONFIGURED", "Inferensi model dinonaktifkan.", 503)
    if settings.model_mode is ModelMode.MOCK:
        if provider.provider_name != "mock" or provider.inference_mode != "mock_transport":
            raise ReadToolError("PROVIDER_BLOCKED", "Mode simulasi hanya menerima penyedia tiruan.", 403)
        input_bound = MockReadToolProvider.input_tokens(prompt)
    else:
        if (
            provider.provider_name != detect_model_provider(settings.model_primary)
            or provider.model_name != settings.model_primary
            or provider.model_name not in {"openai/gpt-oss-20b", "gemini-3.5-flash-lite"}
        ):
            raise ReadToolError("PROVIDER_BLOCKED", "Penyedia atau model berbeda dari konfigurasi.", 403)
        # Conservative UTF-8 envelope including instructions, schema and framing.
        # Provider-reported usage is checked separately before accepting evidence.
        payload = json.dumps([SYSTEM_READ_TOOL_INSTRUCTION, prompt, READ_TOOL_SCHEMA])
        input_bound = len(payload.encode("utf-8")) + 256
    if input_bound > settings.model_max_input_tokens:
        raise ReadToolError("TOKEN_LIMIT_EXCEEDED", "Batas token masukan terlampaui.", 403)

    ceiling = _estimate_usage(
        provider=provider.provider_name,
        gemini_tier=settings.gemini_tier,
        input_tokens=settings.model_max_input_tokens,
        output_tokens=settings.model_max_output_tokens,
    )
    if ceiling.estimated_cost_idr > settings.model_budget_idr:
        raise ReadToolError("BUDGET_EXCEEDED", "Anggaran tidak mencukupi untuk uji ini.", 403)
    if ceiling.estimated_cost_idr > 0:
        raise ReadToolError("PAID_ROUTE_BLOCKED", "Uji katalog hanya mengizinkan jalur tanpa biaya.", 403)


def execute_read_tool_probe(
    request: ReadProbeRequest,
    settings: Settings,
    provider: ModelProvider,
    *,
    request_id: str | None = None,
) -> ReadToolEvidence:
    """Validate policy, request one closed-schema read tool call, validate args, and record safe evidence."""
    req_id = safe_trace_id(request_id) if request_id else f"req-{uuid.uuid4().hex[:12]}"

    # Match an entire known request and rebuild it from server-side fixtures.
    prompt = _PROBES.get(request.prompt.casefold())
    if not prompt or settings.model_data_class is not DataClass.SYNTHETIC:
        raise ReadToolError(
            code="DATA_CLASS_BLOCKED",
            message="Gunakan contoh katalog sintetis seperti Cek AR250 atau Cek GA200.",
            status_code=403,
        )

    # Gate 2: Enforce data-class and audience eligibility for the chosen provider.
    try:
        check_provider_eligibility(
            provider_name=provider.provider_name,
            data_class=request.data_class,
            audience=(
                AudienceClass.GENERAL_WITH_MINORS
                if AudienceClass.GENERAL_WITH_MINORS in (settings.model_audience, request.audience)
                else AudienceClass.ADULT_BUSINESS
            ),
            gemini_tier=settings.gemini_tier,
        )
    except ProviderError as exc:
        raise ReadToolError(exc.code, exc.message, exc.status_code) from exc

    _preflight(prompt, settings, provider)
    started = time.perf_counter()
    try:
        choice = provider.select_read_tool(
            prompt=prompt,
            tools=[READ_TOOL_SCHEMA],
            max_output_tokens=settings.model_max_output_tokens,
        )
    except ProviderError as exc:
        raise ReadToolError(exc.code, exc.message, exc.status_code) from exc
    elapsed_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    if (
        choice.provider != provider.provider_name
        or choice.model != provider.model_name
        or choice.inference_mode != provider.inference_mode
    ):
        raise ReadToolError("INVALID_PROVIDER", "Identitas hasil model tidak cocok.", 503)
    if not (
        0 < choice.input_tokens <= settings.model_max_input_tokens
        and 0 < choice.output_tokens <= settings.model_max_output_tokens
    ):
        raise ReadToolError("TOKEN_LIMIT_EXCEEDED", "Penggunaan token tidak sah atau melebihi batas.", 403)

    # Gate 3: Exactly one allowed read-only tool call.
    if len(choice.tool_calls) == 0:
        raise ReadToolError(
            code="TOOL_NOT_ALLOWED",
            message="Model tidak memilih alat baca yang terdaftar.",
            status_code=422,
        )
    if len(choice.tool_calls) > 1:
        raise ReadToolError(
            code="MULTIPLE_TOOL_CALLS",
            message="Hanya satu panggilan alat baca yang diizinkan pada pembuktian ini.",
            status_code=422,
        )

    selected = choice.tool_calls[0]
    if selected.name not in ALLOWED_READ_TOOLS:
        raise ReadToolError(
            code="TOOL_NOT_ALLOWED",
            message="Alat yang dipilih model tidak berada pada daftar alat baca yang diizinkan.",
            status_code=403,
        )

    # Gate 4: Strict closed-schema JSON & Pydantic validation of arguments.
    try:
        parsed_raw = json.loads(selected.raw_arguments)
    except ValueError as exc:
        raise ReadToolError(
            code="INVALID_TOOL_ARGS",
            message="Argumen alat dari model bukan JSON valid.",
            status_code=422,
        ) from exc

    if not isinstance(parsed_raw, dict):
        raise ReadToolError(
            code="INVALID_TOOL_ARGS",
            message="Argumen alat dari model harus berupa objek JSON.",
            status_code=422,
        )

    try:
        args = SearchCatalogArgs.model_validate(parsed_raw)
    except ValidationError as exc:
        raise ReadToolError(
            code="INVALID_TOOL_ARGS",
            message="Argumen alat melanggar skema tertutup yang diizinkan.",
            status_code=422,
        ) from exc

    # Step 5: Execute deterministic pure read-only domain function.
    catalog_result = search_synthetic_catalog(args.query, max_results=args.max_results)

    # Label MODEL strictly for real live_model responses; mock transport stays SIMULATOR (strict model provenance).
    actor_label: Literal["MODEL", "SIMULATOR"] = (
        "MODEL" if choice.inference_mode == "live_model" else "SIMULATOR"
    )
    usage = _estimate_usage(
        provider="mock" if choice.inference_mode == "mock_transport" else choice.provider,
        gemini_tier=settings.gemini_tier,
        input_tokens=choice.input_tokens,
        output_tokens=choice.output_tokens,
    )

    return ReadToolEvidence(
        request_id=req_id,
        actor_label=actor_label,
        inference_mode=choice.inference_mode,
        provider=choice.provider,
        model=choice.model,
        provider_request_id=safe_trace_id(choice.provider_request_id),
        tool_name=TOOL_NAME_SEARCH_CATALOG,
        safe_input=SafeReadInput(
            query=args.query,
            max_results=args.max_results,
            data_class="synthetic",
        ),
        result=catalog_result,
        duration_ms=elapsed_ms,
        usage=usage,
        scenario_version=SCENARIO_VERSION,
        policy_version=settings.policy_version,
    )
