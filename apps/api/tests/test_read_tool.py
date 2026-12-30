import json
from dataclasses import replace

import httpx
import pytest

from app.adapters.model_provider import (
    GeminiReadToolProvider,
    GroqReadToolProvider,
    MockReadToolProvider,
    ProviderToolChoice,
    RawToolCall,
)
from app.agents.read_tool import (
    READ_TOOL_SCHEMA,
    TOOL_NAME_SEARCH_CATALOG,
    ReadProbeRequest,
    ReadToolError,
    execute_read_tool_probe,
)
from app.config import AudienceClass, DataClass, load_settings
from scripts import run_read_probe


class _ScriptedProvider:
    def __init__(
        self,
        choice: ProviderToolChoice,
        *,
        provider_name: str = "mock",
        model_name: str = "mock-scripted",
        inference_mode: str = "mock_transport",
    ) -> None:
        self.choice = choice
        self.provider_name = provider_name
        self.model_name = model_name
        self.inference_mode = inference_mode
        self.calls = 0
        self.last_prompt = None
        self.output_limit = None

    def select_read_tool(self, *, prompt: str, tools: list[dict], max_output_tokens: int) -> ProviderToolChoice:
        self.calls += 1
        self.last_prompt = prompt
        self.output_limit = max_output_tokens
        return self.choice


@pytest.fixture
def catalog_choice():
    return ProviderToolChoice(
        provider="mock",
        model="mock-scripted",
        inference_mode="mock_transport",
        provider_request_id="req-catalog",
        tool_calls=(RawToolCall(name="search_catalog", raw_arguments='{"query":"AR250","max_results":1}'),),
        input_tokens=44,
        output_tokens=12,
    )


@pytest.mark.parametrize("prompt", [
    "audit@example.invalid",
    "Cek AR250 audit@example.invalid",
    "Cek stok gula aren 000000000000",
    "Cek AR250\ncatatan",
    "foto bukti pembayaran",
])
def test_unlisted_input_never_reaches_provider(catalog_choice, prompt):
    settings = load_settings({"APP_ENV": "ci", "MODEL_MODE": "mock"})
    provider = _ScriptedProvider(catalog_choice)
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(ReadProbeRequest(prompt=prompt), settings, provider)
    assert exc.value.code == "DATA_CLASS_BLOCKED"
    assert exc.value.status_code == 403
    assert prompt not in exc.value.message
    assert provider.calls == 0


def test_client_synthetic_label_cannot_override_server_data_class(catalog_choice):
    settings = load_settings({"APP_ENV": "local", "MODEL_MODE": "mock", "MODEL_DATA_CLASS": "operational"})
    provider = _ScriptedProvider(catalog_choice)
    request = ReadProbeRequest(prompt="Cek GA200", data_class=DataClass.SYNTHETIC)
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(request, settings, provider)
    assert exc.value.code == "DATA_CLASS_BLOCKED"
    assert provider.calls == 0


def test_probe_cli_rejects_invalid_prompt_without_echo(monkeypatch, capsys):
    monkeypatch.setattr(run_read_probe.os, "environ", {"APP_ENV": "ci"})
    prompt = "audit@example.invalid " + "x" * 200
    assert run_read_probe.main(["--mode", "mock", "--prompt", prompt]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert json.loads(captured.err) == {
        "status": "blocked_or_failed", "mode": "mock", "reason": "Masukan uji tidak valid.",
    }


def test_server_rebuilds_prompt_and_enforces_exact_token_boundary(catalog_choice):
    settings = load_settings({
        "APP_ENV": "ci",
        "MODEL_MODE": "mock",
        "MODEL_MAX_INPUT_TOKENS": "44",
        "MODEL_MAX_OUTPUT_TOKENS": "12",
    })
    request = ReadProbeRequest(prompt="  cari ar250  ")
    provider = _ScriptedProvider(catalog_choice)
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(request, settings.model_copy(update={"model_max_input_tokens": 43}), provider)
    assert exc.value.code == "TOKEN_LIMIT_EXCEEDED"
    assert provider.calls == 0

    evidence = execute_read_tool_probe(request, settings, provider)
    assert provider.calls == 1
    assert provider.last_prompt == "Cek stok AR250"
    assert provider.output_limit == 12
    assert evidence.usage.total_tokens == 56
    assert evidence.actor_label == "SIMULATOR"
    assert evidence.usage.estimated_cost_idr == 0


@pytest.mark.parametrize(("limit", "budget", "code"), [
    (100, 0, "TOKEN_LIMIT_EXCEEDED"),
    (4000, 0, "BUDGET_EXCEEDED"),
    (4000, 10000, "PAID_ROUTE_BLOCKED"),
])
def test_paid_or_oversized_probe_blocked_before_io(catalog_choice, limit, budget, code):
    # Exercise provider policy using an in-memory double, without any HTTP client.
    settings = load_settings({
        "APP_ENV": "local",
        "MODEL_MODE": "live",
        "MODEL_PRIMARY": "gemini-3.5-flash-lite",
        "GEMINI_API_KEY": "AIza_dummy_test_value_not_real",
        "GEMINI_TIER": "paid",
        "MODEL_MAX_INPUT_TOKENS": str(limit),
        "MODEL_BUDGET_IDR": str(budget),
    })
    provider = _ScriptedProvider(catalog_choice, provider_name="gemini", model_name=settings.model_primary)
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, provider)
    assert exc.value.code == code
    assert exc.value.status_code == 403
    assert provider.calls == 0


@pytest.mark.parametrize(("change", "code"), [
    ({"input_tokens": 4001}, "TOKEN_LIMIT_EXCEEDED"),
    ({"output_tokens": 501}, "TOKEN_LIMIT_EXCEEDED"),
    ({"input_tokens": 0}, "TOKEN_LIMIT_EXCEEDED"),
    ({"output_tokens": 0}, "TOKEN_LIMIT_EXCEEDED"),
    ({"provider": "groq"}, "INVALID_PROVIDER"),
    ({"model": "other-model"}, "INVALID_PROVIDER"),
    ({"inference_mode": "live_model"}, "INVALID_PROVIDER"),
])
def test_untrusted_usage_or_identity_is_not_evidence(catalog_choice, change, code):
    settings = load_settings({"APP_ENV": "ci", "MODEL_MODE": "mock"})
    provider = _ScriptedProvider(replace(catalog_choice, **change))
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, provider)
    assert exc.value.code == code
    assert provider.calls == 1


def test_provider_cannot_echo_free_text_into_catalog_results(catalog_choice):
    settings = load_settings({"APP_ENV": "ci", "MODEL_MODE": "mock"})
    query = "audit@example.invalid"
    call = RawToolCall(name="search_catalog", raw_arguments=json.dumps({"query": query, "max_results": 1}))
    provider = _ScriptedProvider(replace(catalog_choice, tool_calls=(call,)))
    with pytest.raises(ReadToolError) as exc:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, provider)
    assert exc.value.code == "INVALID_TOOL_ARGS"
    assert query not in exc.value.message
    assert provider.calls == 1


def test_read_tool_schema_is_closed_and_single_read_only_tool():
    fn = READ_TOOL_SCHEMA["function"]
    assert fn["name"] == TOOL_NAME_SEARCH_CATALOG
    params = fn["parameters"]
    assert params["additionalProperties"] is False
    assert set(params["required"]) == {"query", "max_results"}
    assert params["properties"]["max_results"]["minimum"] == 1
    assert params["properties"]["max_results"]["maximum"] == 5


def test_mock_transport_executes_read_tool_and_records_safe_simulator_evidence():
    settings = load_settings({"APP_ENV": "local", "MODEL_MODE": "mock"})
    provider = MockReadToolProvider()

    evidence = execute_read_tool_probe(
        request=ReadProbeRequest(prompt="Cek stok Arabika 250g saat ini"),
        settings=settings,
        provider=provider,
        request_id="req-mock-001",
    )

    assert evidence.request_id == "req-mock-001"
    assert evidence.inference_mode == "mock_transport"
    assert evidence.actor_label == "SIMULATOR"
    assert evidence.provider == "mock"
    assert evidence.tool_name == "search_catalog"
    assert evidence.safe_input.query == "arabika"
    assert evidence.safe_input.max_results == 5
    assert evidence.safe_input.data_class == "synthetic"
    assert evidence.result.items[0].sku == "AR250"
    assert evidence.result.items[0].price_idr == 80000
    assert evidence.duration_ms >= 0
    assert evidence.usage.input_tokens > 0
    assert evidence.usage.output_tokens > 0
    assert evidence.usage.total_tokens == evidence.usage.input_tokens + evidence.usage.output_tokens
    assert evidence.usage.estimated_cost_idr == 0

    dumped = json.dumps(evidence.model_dump()).lower()
    assert "reasoning" not in dumped
    assert "thinking" not in dumped


def test_groq_wire_adapter_parses_tool_call_labels_simulator_and_drops_reasoning():
    groq_key = "gsk_DO_NOT_LEAK_GROQ_TEST_KEY_999"
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == "openai/gpt-oss-20b"
        assert body["tool_choice"] == "required"
        assert body["parallel_tool_calls"] is False
        assert body["max_completion_tokens"] == 500
        assert len(body["tools"]) == 1
        assert body["tools"][0]["function"]["name"] == "search_catalog"
        return httpx.Response(
            200,
            json={
                "id": "chatcmpl_groq_98765",
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "reasoning": "INTERNAL_CHAIN_OF_THOUGHT_MUST_NOT_BE_STORED",
                            "tool_calls": [
                                {
                                    "id": "call_01",
                                    "type": "function",
                                    "function": {
                                        "name": "search_catalog",
                                        "arguments": json.dumps({"query": "AR250", "max_results": 2}),
                                    },
                                }
                            ],
                        }
                    }
                ],
                "usage": {"prompt_tokens": 180, "completion_tokens": 28, "total_tokens": 208},
            },
        )

    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "openai/gpt-oss-20b",
            "GROQ_API_KEY": groq_key,
        }
    )
    client = httpx.Client(transport=httpx.MockTransport(handler))
    provider = GroqReadToolProvider(
        api_key=groq_key,
        model="openai/gpt-oss-20b",
        timeout_seconds=12.0,
        client=client,
    )

    evidence = execute_read_tool_probe(
        request=ReadProbeRequest(prompt="Periksa katalog AR250"),
        settings=settings,
        provider=provider,
        request_id="req-groq-001",
    )

    assert len(captured_requests) == 1
    assert str(captured_requests[0].url) == "https://api.groq.com/openai/v1/chat/completions"
    assert captured_requests[0].headers["authorization"] == f"Bearer {groq_key}"
    assert evidence.inference_mode == "mock_transport"
    assert evidence.actor_label == "SIMULATOR"
    assert evidence.provider == "groq"
    assert evidence.provider_request_id == "chatcmpl_groq_98765"
    assert evidence.usage.input_tokens == 180
    assert evidence.usage.output_tokens == 28
    assert evidence.usage.total_tokens == 208
    assert evidence.result.items[0].sku == "AR250"

    dumped = json.dumps(evidence.model_dump())
    assert groq_key not in dumped
    assert "INTERNAL_CHAIN_OF_THOUGHT_MUST_NOT_BE_STORED" not in dumped


def test_gemini_wire_adapter_uses_header_auth_parses_function_call_and_drops_thoughts():
    gemini_key = "AIza_DO_NOT_LEAK_GEMINI_TEST_KEY_888"
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        assert gemini_key not in str(request.url)
        assert request.headers["x-goog-api-key"] == gemini_key
        body = json.loads(request.content.decode("utf-8"))
        assert body["toolConfig"]["functionCallingConfig"]["mode"] == "ANY"
        return httpx.Response(
            200,
            headers={"x-request-id": "gem_req_54321"},
            json={
                "responseId": "gem_resp_54321",
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [
                                {"text": "SECRET_INTERNAL_THOUGHT", "thought": True},
                                {
                                    "functionCall": {
                                        "name": "search_catalog",
                                        "args": {"query": "gula", "max_results": 3},
                                    }
                                },
                            ],
                        }
                    }
                ],
                "usageMetadata": {
                    "promptTokenCount": 200,
                    "candidatesTokenCount": 24,
                    "totalTokenCount": 224,
                },
            },
        )

    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "gemini-3.5-flash-lite",
            "GEMINI_API_KEY": gemini_key,
        }
    )
    client = httpx.Client(transport=httpx.MockTransport(handler))
    provider = GeminiReadToolProvider(
        api_key=gemini_key,
        model="gemini-3.5-flash-lite",
        timeout_seconds=12.0,
        client=client,
    )

    evidence = execute_read_tool_probe(
        request=ReadProbeRequest(prompt="Cek stok gula aren"),
        settings=settings,
        provider=provider,
        request_id="req-gem-001",
    )

    assert len(captured_requests) == 1
    assert (
        str(captured_requests[0].url)
        == "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    )
    assert evidence.inference_mode == "mock_transport"
    assert evidence.actor_label == "SIMULATOR"
    assert evidence.provider == "gemini"
    assert evidence.provider_request_id == "gem_resp_54321"
    assert evidence.result.items[0].sku == "GA200"
    assert evidence.usage.estimated_cost_usd >= 0
    assert isinstance(evidence.usage.estimated_cost_idr, int)

    dumped = json.dumps(evidence.model_dump())
    assert gemini_key not in dumped
    assert "SECRET_INTERNAL_THOUGHT" not in dumped


@pytest.mark.parametrize(
    "bad_tool",
    ["approve_po", "execute_sql", "mark_paid", "dispatch_po", "send_whatsapp", "read_vault"],
)
def test_forbidden_tool_names_are_rejected_fail_closed(bad_tool: str):
    settings = load_settings({"APP_ENV": "local"})
    provider = _ScriptedProvider(
        ProviderToolChoice(
            provider="mock",
            model="mock-scripted",
            inference_mode="mock_transport",
            provider_request_id="req-bad-tool",
            tool_calls=(RawToolCall(name=bad_tool, raw_arguments='{"query":"AR250","max_results":1}'),),
            input_tokens=50,
            output_tokens=10,
        )
    )
    with pytest.raises(ReadToolError) as exc_info:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, provider)
    assert exc_info.value.code == "TOOL_NOT_ALLOWED"


def test_multiple_tool_calls_extra_args_bool_as_int_and_bad_json_are_rejected():
    settings = load_settings({"APP_ENV": "local"})

    multi_provider = _ScriptedProvider(
        ProviderToolChoice(
            provider="mock",
            model="mock-scripted",
            inference_mode="mock_transport",
            provider_request_id="req-multi",
            tool_calls=(
                RawToolCall(name="search_catalog", raw_arguments='{"query":"AR250","max_results":1}'),
                RawToolCall(name="search_catalog", raw_arguments='{"query":"GA200","max_results":1}'),
            ),
            input_tokens=50,
            output_tokens=10,
        )
    )
    with pytest.raises(ReadToolError) as exc_info:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek semua"), settings, multi_provider)
    assert exc_info.value.code == "MULTIPLE_TOOL_CALLS"

    bad_payloads = [
        '{"query":"AR250","max_results":2,"bypass_rls":true}',
        '{"query":"AR250","max_results":true}',
        '{"query":"AR250","max_results":6}',
        '{"query":"AR250","max_results":0}',
        '{"query":"","max_results":2}',
        'not-valid-json',
    ]
    for raw_args in bad_payloads:
        bad_provider = _ScriptedProvider(
            ProviderToolChoice(
                provider="mock",
                model="mock-scripted",
                inference_mode="mock_transport",
                provider_request_id="req-bad-arg",
                tool_calls=(RawToolCall(name="search_catalog", raw_arguments=raw_args),),
                input_tokens=50,
                output_tokens=10,
            )
        )
        with pytest.raises(ReadToolError) as exc_info:
            execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, bad_provider)
        assert exc_info.value.code == "INVALID_TOOL_ARGS"


def test_non_synthetic_data_secret_like_prompt_and_under18_gemini_block_before_provider_call():
    settings = load_settings({"APP_ENV": "local"})
    provider = _ScriptedProvider(
        ProviderToolChoice(
            provider="gemini",
            model="gemini-3.5-flash-lite",
            inference_mode="live_model",
            provider_request_id="should-not-run",
            tool_calls=(RawToolCall(name="search_catalog", raw_arguments='{"query":"AR250","max_results":1}'),),
            input_tokens=10,
            output_tokens=5,
        ),
        provider_name="gemini",
        model_name="gemini-3.5-flash-lite",
        inference_mode="live_model",
    )

    with pytest.raises(ReadToolError) as exc_data:
        execute_read_tool_probe(
            ReadProbeRequest(prompt="Cek AR250", data_class=DataClass.PERSONAL_OR_SECRET),
            settings,
            provider,
        )
    assert exc_data.value.code == "DATA_CLASS_BLOCKED"
    assert provider.calls == 0

    with pytest.raises(ReadToolError) as exc_aud:
        execute_read_tool_probe(
            ReadProbeRequest(prompt="Cek AR250", audience=AudienceClass.GENERAL_WITH_MINORS),
            settings,
            provider,
        )
    assert exc_aud.value.code == "AUDIENCE_BLOCKED"
    assert provider.calls == 0

    with pytest.raises(ReadToolError) as exc_secret:
        execute_read_tool_probe(
            ReadProbeRequest(prompt="Pakai kunci gsk_1234567890abcdef untuk cek AR250"),
            settings,
            provider,
        )
    assert exc_secret.value.code == "DATA_CLASS_BLOCKED"
    assert provider.calls == 0


def test_groq_http_error_returns_provider_unavailable_without_leaking_key():
    groq_key = "gsk_NEVER_EXPOSED_IN_ERROR_777"

    def fail_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Rate limit reached"}})

    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "openai/gpt-oss-20b",
            "GROQ_API_KEY": groq_key,
        }
    )
    provider = GroqReadToolProvider(
        api_key=groq_key,
        model="openai/gpt-oss-20b",
        timeout_seconds=12.0,
        client=httpx.Client(transport=httpx.MockTransport(fail_handler)),
    )

    with pytest.raises(ReadToolError) as exc_info:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, provider)
    assert exc_info.value.code == "PROVIDER_UNAVAILABLE"
    assert exc_info.value.status_code == 503
    assert groq_key not in exc_info.value.message


def test_malformed_provider_json_shapes_fail_closed_with_503():
    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "openai/gpt-oss-20b",
            "GROQ_API_KEY": "gsk_dummy_malformed_check_1234",
        }
    )
    groq_bad = GroqReadToolProvider(
        api_key="gsk_dummy_malformed_check_1234",
        model="openai/gpt-oss-20b",
        client=httpx.Client(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, json=["unexpected-list"]))
        ),
    )
    with pytest.raises(ReadToolError) as exc_groq:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), settings, groq_bad)
    assert exc_groq.value.code == "PROVIDER_UNAVAILABLE"
    assert exc_groq.value.status_code == 503

    gem_settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "gemini-3.5-flash-lite",
            "GEMINI_API_KEY": "AIza_dummy_malformed_check_1234",
        }
    )
    gemini_bad = GeminiReadToolProvider(
        api_key="AIza_dummy_malformed_check_1234",
        model="gemini-3.5-flash-lite",
        client=httpx.Client(
            transport=httpx.MockTransport(
                lambda req: httpx.Response(200, json={"candidates": "not-a-list"})
            )
        ),
    )
    with pytest.raises(ReadToolError) as exc_gem:
        execute_read_tool_probe(ReadProbeRequest(prompt="Cek AR250"), gem_settings, gemini_bad)
    assert exc_gem.value.code == "PROVIDER_UNAVAILABLE"
    assert exc_gem.value.status_code == 503
