"""Versioned /v1 HTTP routes for foundation probes and synthetic read-tool proof."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict

from app.adapters.model_provider import ModelProvider, build_model_provider
from app.agents.read_tool import (
    ALLOWED_READ_TOOLS,
    ReadProbeRequest,
    ReadToolEvidence,
    execute_read_tool_probe,
)
from app.config import Settings


class ErrorEnvelope(BaseModel):
    """Sanitized API error contract for consistent HTTP error handling."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    code: str
    message: str
    request_id: str
    retryable: bool
    details: dict[str, str] | None = None


class MetaResponse(BaseModel):
    """Non-secret runtime & contract metadata for /v1/meta."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    app_env: str
    release_id: str
    scenario_version: str
    policy_version: str
    demo_routes_enabled: bool
    read_tools: list[str]


def build_v1_router(
    settings: Settings,
    *,
    model_provider: ModelProvider | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["v1"])

    @router.get(
        "/meta",
        response_model=MetaResponse,
        summary="Metadata kontrak API v1 yang aman",
    )
    def get_meta() -> MetaResponse:
        return MetaResponse(
            app_env=settings.app_env.value,
            release_id=settings.release_id,
            scenario_version=settings.scenario_version,
            policy_version=settings.policy_version,
            demo_routes_enabled=settings.enable_demo_routes,
            read_tools=sorted(ALLOWED_READ_TOOLS),
        )

    if settings.enable_demo_routes:
        @router.post(
            "/demo/read-probe",
            response_model=ReadToolEvidence,
            responses={
                403: {"model": ErrorEnvelope, "description": "Diblokir oleh kebijakan data/audiens/alat"},
                422: {"model": ErrorEnvelope, "description": "Masukan atau argumen alat tidak valid"},
                503: {"model": ErrorEnvelope, "description": "Penyedia model tidak tersedia atau nonaktif"},
            },
            summary="Uji satu fungsi baca sintetis (read-only A0) dengan bukti aman",
        )
        def post_demo_read_probe(payload: ReadProbeRequest, request: Request) -> ReadToolEvidence:
            provider = model_provider if model_provider is not None else build_model_provider(settings)
            req_id = getattr(request.state, "request_id", None)
            return execute_read_tool_probe(
                request=payload,
                settings=settings,
                provider=provider,
                request_id=req_id,
            )

    return router
