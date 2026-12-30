"""Model provider adapters and deterministic mock transport for read-only tool calls."""

from __future__ import annotations

from dataclasses import dataclass
import json
import re
from typing import Any, Literal, Protocol

import httpx

from app.config import (
    AudienceClass,
    DataClass,
    ModelMode,
    Settings,
    detect_model_provider,
)

InferenceMode = Literal["live_model", "mock_transport"]

GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions"
GEMINI_GENERATE_CONTENT_TEMPLATE = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)
_MODEL_ID_PATTERN = re.compile(r"^[A-Za-z0-9._/-]{1,80}$")

SYSTEM_READ_TOOL_INSTRUCTION = (
    "Anda hanya boleh memilih tepat satu alat baca dari daftar yang diberikan. "
    "Dilarang melakukan mutasi, pembayaran, persetujuan, atau pengiriman. "
    "Gunakan argumen ringkas sesuai skema tertutup."
)


def _safe_nonneg_int(value: Any) -> int:
    return value if type(value) is int and value >= 0 else 0


class ProviderError(RuntimeError):
    """Sanitized provider transport or policy failure (never includes raw secrets)."""

    def __init__(self, code: str, message: str, status_code: int = 503) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True, slots=True)
class RawToolCall:
    name: str
    raw_arguments: str


@dataclass(frozen=True, slots=True)
class ProviderToolChoice:
    """Normalized provider output (intentionally drops any chain-of-thought/reasoning)."""

    provider: Literal["mock", "groq", "gemini"]
    model: str
    inference_mode: InferenceMode
    provider_request_id: str
    tool_calls: tuple[RawToolCall, ...]
    input_tokens: int
    output_tokens: int


class ModelProvider(Protocol):
    provider_name: Literal["mock", "groq", "gemini"]
    model_name: str
    inference_mode: InferenceMode

    def select_read_tool(
        self,
        *,
        prompt: str,
        tools: list[dict[str, Any]],
        max_output_tokens: int,
    ) -> ProviderToolChoice: ...


def check_provider_eligibility(
    *,
    provider_name: str,
    data_class: DataClass,
    audience: AudienceClass,
    gemini_tier: Literal["free", "paid"],
) -> None:
    """Enforce data-class and audience gates before provider I/O."""
    if data_class is not DataClass.SYNTHETIC:
        raise ProviderError(
            code="DATA_CLASS_BLOCKED",
            message="Uji alat baca sintetis hanya mengizinkan kelas data sintetis.",
            status_code=403,
        )
    if provider_name == "gemini":
        if audience is AudienceClass.GENERAL_WITH_MINORS:
            raise ProviderError(
                code="AUDIENCE_BLOCKED",
                message="Penyedia Gemini diblokir untuk audiens yang mencakup pengguna di bawah 18 tahun.",
                status_code=403,
            )
        if gemini_tier == "free" and data_class is not DataClass.SYNTHETIC:
            raise ProviderError(
                code="DATA_CLASS_BLOCKED",
                message="Gemini tingkat gratis tidak boleh menerima data non-sintetis.",
                status_code=403,
            )


class MockReadToolProvider:
    """Deterministic synthetic transport for offline & CI contract verification."""

    provider_name: Literal["mock", "groq", "gemini"] = "mock"
    model_name: str = "mock-read-tool-v1"
    inference_mode: InferenceMode = "mock_transport"

    @staticmethod
    def input_tokens(prompt: str) -> int:
        return max(24, len(prompt.split()) * 4 + 32)

    def select_read_tool(
        self,
        *,
        prompt: str,
        tools: list[dict[str, Any]],
        max_output_tokens: int,
    ) -> ProviderToolChoice:
        lowered = prompt.lower()
        if "ar250" in lowered:
            query = "AR250"
        elif "ga200" in lowered:
            query = "GA200"
        elif "arabika" in lowered:
            query = "arabika"
        elif "gula" in lowered or "aren" in lowered:
            query = "gula"
        elif "kopi" in lowered:
            query = "kopi"
        else:
            raise ProviderError("INVALID_TOOL_ARGS", "Pilih satu produk katalog sintetis.", 422)

        args_json = json.dumps({"query": query, "max_results": 5}, ensure_ascii=False)
        est_in = self.input_tokens(prompt)
        est_out = max(12, len(args_json) // 3)
        return ProviderToolChoice(
            provider="mock",
            model=self.model_name,
            inference_mode="mock_transport",
            provider_request_id="mock-read-call-01",
            tool_calls=(RawToolCall(name="search_catalog", raw_arguments=args_json),),
            input_tokens=est_in,
            output_tokens=est_out,
        )


class GroqReadToolProvider:
    """Strict Groq OpenAI-compatible tool-calling adapter targeting fixed HTTPS endpoint."""

    provider_name: Literal["mock", "groq", "gemini"] = "groq"
    inference_mode: InferenceMode

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_seconds: float = 12.0,
        client: httpx.Client | None = None,
    ) -> None:
        if not api_key.strip():
            raise ProviderError("PROVIDER_NOT_CONFIGURED", "GROQ_API_KEY belum tersedia.", 503)
        if not _MODEL_ID_PATTERN.match(model):
            raise ProviderError("PROVIDER_NOT_CONFIGURED", "ID model Groq tidak valid.", 400)
        self._api_key = api_key.strip()
        self.model_name = model
        self._timeout = timeout_seconds
        self._client = client
        # Only the built-in network path can attest a live call.
        self.inference_mode = "mock_transport" if client is not None else "live_model"

    def select_read_tool(
        self,
        *,
        prompt: str,
        tools: list[dict[str, Any]],
        max_output_tokens: int,
    ) -> ProviderToolChoice:
        payload = {
            "model": self.model_name,
            "messages": [
                {"role": "system", "content": SYSTEM_READ_TOOL_INSTRUCTION},
                {"role": "user", "content": prompt},
            ],
            "tools": tools,
            "tool_choice": "required",
            "parallel_tool_calls": False,
            "temperature": 0,
            "max_completion_tokens": max_output_tokens,
        }
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }
        try:
            if self._client is not None:
                resp = self._client.post(
                    GROQ_CHAT_COMPLETIONS_URL,
                    headers=headers,
                    json=payload,
                    timeout=self._timeout,
                    follow_redirects=False,
                )
            else:
                with httpx.Client(timeout=self._timeout, follow_redirects=False) as client:
                    resp = client.post(GROQ_CHAT_COMPLETIONS_URL, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE",
                "Penyedia model Groq tidak dapat dihubungi atau melebihi batas waktu.",
                503,
            ) from exc

        if resp.status_code != 200:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE",
                f"Penyedia model Groq menolak permintaan (HTTP {resp.status_code}).",
                503,
            )

        try:
            body = resp.json()
        except ValueError as exc:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Groq bukan JSON valid.", 503
            ) from exc

        if not isinstance(body, dict):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Format respons penyedia model Groq tidak valid.", 503
            )
        choices = body.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Groq tidak memuat pilihan sah.", 503
            )
        message = choices[0].get("message")
        if not isinstance(message, dict):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Groq tidak memuat pesan sah.", 503
            )
        raw_calls = message.get("tool_calls") or []
        if not isinstance(raw_calls, list):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Daftar tool_calls penyedia model Groq tidak valid.", 503
            )
        calls: list[RawToolCall] = []
        for item in raw_calls:
            if not isinstance(item, dict):
                continue
            fn = item.get("function") if isinstance(item.get("function"), dict) else {}
            calls.append(
                RawToolCall(
                    name=str(fn.get("name") or ""),
                    raw_arguments=str(fn.get("arguments") or ""),
                )
            )
        usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
        return ProviderToolChoice(
            provider="groq",
            model=self.model_name,
            inference_mode=self.inference_mode,
            provider_request_id=str(body.get("id") or resp.headers.get("x-request-id") or ""),
            tool_calls=tuple(calls),
            input_tokens=_safe_nonneg_int(usage.get("prompt_tokens")),
            output_tokens=_safe_nonneg_int(usage.get("completion_tokens")),
        )


class GeminiReadToolProvider:
    """Strict Google Gemini generateContent function-calling adapter using header auth."""

    provider_name: Literal["mock", "groq", "gemini"] = "gemini"
    inference_mode: InferenceMode

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_seconds: float = 12.0,
        client: httpx.Client | None = None,
    ) -> None:
        if not api_key.strip():
            raise ProviderError("PROVIDER_NOT_CONFIGURED", "GEMINI_API_KEY belum tersedia.", 503)
        if not _MODEL_ID_PATTERN.match(model) or "/" in model:
            raise ProviderError("PROVIDER_NOT_CONFIGURED", "ID model Gemini tidak valid.", 400)
        self._api_key = api_key.strip()
        self.model_name = model
        self._timeout = timeout_seconds
        self._client = client
        self.inference_mode = "mock_transport" if client is not None else "live_model"

    def select_read_tool(
        self,
        *,
        prompt: str,
        tools: list[dict[str, Any]],
        max_output_tokens: int,
    ) -> ProviderToolChoice:
        declarations = []
        for tool in tools:
            fn = tool["function"]
            # Gemini schema uses standard JSON Schema subset without additionalProperties issues
            params = {
                "type": "OBJECT",
                "properties": {
                    k: {"type": v["type"].upper(), "description": v.get("description", "")}
                    for k, v in fn["parameters"]["properties"].items()
                },
                "required": list(fn["parameters"]["required"]),
            }
            declarations.append(
                {
                    "name": fn["name"],
                    "description": fn["description"],
                    "parameters": params,
                }
            )

        payload = {
            "systemInstruction": {"parts": [{"text": SYSTEM_READ_TOOL_INSTRUCTION}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "tools": [{"functionDeclarations": declarations}],
            "toolConfig": {
                "functionCallingConfig": {
                    "mode": "ANY",
                    "allowedFunctionNames": [d["name"] for d in declarations],
                }
            },
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": max_output_tokens,
            },
        }
        url = GEMINI_GENERATE_CONTENT_TEMPLATE.format(model=self.model_name)
        headers = {
            "x-goog-api-key": self._api_key,
            "Content-Type": "application/json",
        }
        try:
            if self._client is not None:
                resp = self._client.post(
                    url,
                    headers=headers,
                    json=payload,
                    timeout=self._timeout,
                    follow_redirects=False,
                )
            else:
                with httpx.Client(timeout=self._timeout, follow_redirects=False) as client:
                    resp = client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE",
                "Penyedia model Gemini tidak dapat dihubungi atau melebihi batas waktu.",
                503,
            ) from exc

        if resp.status_code != 200:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE",
                f"Penyedia model Gemini menolak permintaan (HTTP {resp.status_code}).",
                503,
            )

        try:
            body = resp.json()
        except ValueError as exc:
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Gemini bukan JSON valid.", 503
            ) from exc

        if not isinstance(body, dict):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Format respons penyedia model Gemini tidak valid.", 503
            )
        candidates = body.get("candidates")
        if not isinstance(candidates, list) or not candidates or not isinstance(candidates[0], dict):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Gemini tidak memuat kandidat sah.", 503
            )
        content = candidates[0].get("content")
        parts = content.get("parts") if isinstance(content, dict) else None
        if not isinstance(parts, list):
            raise ProviderError(
                "PROVIDER_UNAVAILABLE", "Respons penyedia model Gemini tidak memuat bagian sah.", 503
            )
        calls: list[RawToolCall] = []
        for part in parts:
            if not isinstance(part, dict):
                continue
            # Deliberately ignore thought/text parts; inspect functionCall only.
            if part.get("thought") is True:
                continue
            fn_call = part.get("functionCall")
            if isinstance(fn_call, dict):
                calls.append(
                    RawToolCall(
                        name=str(fn_call.get("name") or ""),
                        raw_arguments=json.dumps(fn_call.get("args", {}), ensure_ascii=False),
                    )
                )

        usage = body.get("usageMetadata") if isinstance(body.get("usageMetadata"), dict) else {}
        return ProviderToolChoice(
            provider="gemini",
            model=self.model_name,
            inference_mode=self.inference_mode,
            provider_request_id=str(
                body.get("responseId") or resp.headers.get("x-request-id") or ""
            ),
            tool_calls=tuple(calls),
            input_tokens=_safe_nonneg_int(usage.get("promptTokenCount")),
            output_tokens=_safe_nonneg_int(usage.get("candidatesTokenCount")),
        )


def build_model_provider(settings: Settings) -> ModelProvider:
    """Instantiate the configured model provider without ever inventing live claims."""
    if settings.model_mode is ModelMode.DISABLED:
        raise ProviderError(
            "PROVIDER_NOT_CONFIGURED",
            "Inferensi model dinonaktifkan pada konfigurasi saat ini.",
            503,
        )
    if settings.model_mode is ModelMode.MOCK:
        return MockReadToolProvider()

    provider_kind = detect_model_provider(settings.model_primary)
    if provider_kind == "groq":
        if settings.groq_api_key is None:
            raise ProviderError("PROVIDER_NOT_CONFIGURED", "GROQ_API_KEY tidak tersedia.", 503)
        return GroqReadToolProvider(
            api_key=settings.groq_api_key.get_secret_value(),
            model=settings.model_primary,
            timeout_seconds=settings.model_timeout_seconds,
        )
    if settings.gemini_api_key is None:
        raise ProviderError("PROVIDER_NOT_CONFIGURED", "GEMINI_API_KEY tidak tersedia.", 503)
    return GeminiReadToolProvider(
        api_key=settings.gemini_api_key.get_secret_value(),
        model=settings.model_primary,
        timeout_seconds=settings.model_timeout_seconds,
    )
