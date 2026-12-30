import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import load_settings
from app.main import DependencyCheck, create_app
from scripts.export_openapi import OPENAPI_OUTPUT_PATH, build_contract_openapi


@pytest.fixture
def mock_client():
    settings = load_settings({"APP_ENV": "ci", "MODEL_MODE": "mock"})
    with TestClient(create_app(settings=settings)) as client:
        yield client


@pytest.mark.parametrize(("payload", "field", "detail"), [
    ({}, "body.prompt", "Kolom wajib diisi."),
    ({"prompt": ""}, "body.prompt", "Teks terlalu pendek."),
    ({"prompt": ["AR250"]}, "body.prompt", "Masukkan nilai berupa teks."),
    ({"prompt": "x" * 201}, "body.prompt", "Teks terlalu panjang."),
    ({"prompt": "Cek GA200", "audience": "unknown"}, "body.audience", "Pilih salah satu nilai yang tersedia."),
    ({"prompt": "Cek AR250", "audit@example.invalid": "marker"}, "body", "Kolom tambahan tidak diizinkan."),
])
def test_validation_details_are_localized_and_redacted(mock_client, payload, field, detail):
    response = mock_client.post("/v1/demo/read-probe", json=payload)
    assert response.status_code == 422
    assert response.json() == {
        "code": "VALIDATION_ERROR",
        "message": "Masukan tidak memenuhi kontrak validasi server.",
        "details": {field: detail},
        "request_id": response.headers["x-request-id"],
        "retryable": False,
    }
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(("path", "status", "code", "message"), [
    ("/v1/missing", 404, "NOT_FOUND", "Sumber daya tidak ditemukan."),
    ("/v1/demo/read-probe", 405, "METHOD_NOT_ALLOWED", "Metode permintaan tidak diizinkan."),
])
def test_http_error_messages_are_localized(mock_client, path, status, code, message):
    response = mock_client.get(path)
    assert response.status_code == status
    assert response.json()["code"] == code
    assert response.json()["message"] == message


def test_probe_replaces_sensitive_request_id_and_preserves_safe_id(mock_client):
    marker = "gsk_DO_NOT_LEAK_IN_HEALTH_111"
    for request_id in (marker, "req-catalog-123"):
        response = mock_client.post(
            "/v1/demo/read-probe",
            json={"prompt": "Cek GA200"},
            headers={"X-Request-Id": request_id},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["request_id"] == response.headers["x-request-id"]
        assert body["request_id"] and marker not in response.text
        if request_id != marker:
            assert body["request_id"] == request_id
        assert body["actor_label"] == "SIMULATOR"
        assert body["result"]["items"][0]["sku"] == "GA200"


def test_health_endpoint_returns_safe_metadata_and_no_store_headers():
    secret = "gsk_DO_NOT_LEAK_IN_HEALTH_111"
    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "openai/gpt-oss-20b",
            "GROQ_API_KEY": secret,
            "DATABASE_URL": "postgresql://pj:super_secret_pw@127.0.0.1:5432/pj",
        }
    )
    app = create_app(
        settings=settings,
        readiness_checker=lambda: DependencyCheck(status="ok", detail="Terkoneksi"),
    )
    client = TestClient(app)

    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers.get("x-request-id")

    body = resp.json()
    assert body["status"] == "ok"
    assert body["service"] == "partnerjual-api"
    assert body["app_env"] == "local"
    assert body["scenario_version"] == "kopi-v8.0"
    assert "server_time" in body

    raw = resp.text
    assert secret not in raw
    assert "super_secret_pw" not in raw


def test_ready_endpoint_returns_200_when_healthy_and_503_when_db_down_without_secret_leak():
    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "disabled",
            "DATABASE_URL": "postgresql://pj:db_secret_999@127.0.0.1:5432/pj_local",
        }
    )

    healthy_app = create_app(
        settings=settings,
        readiness_checker=lambda: DependencyCheck(status="ok", detail="Basis data siap"),
    )
    healthy_resp = TestClient(healthy_app).get("/ready")
    assert healthy_resp.status_code == 200
    assert healthy_resp.headers["cache-control"] == "no-store"
    healthy_body = healthy_resp.json()
    assert healthy_body["status"] == "ready"
    assert healthy_body["checks"]["database"]["status"] == "ok"
    assert healthy_body["checks"]["model"]["mode"] == "disabled"
    assert "db_secret_999" not in healthy_resp.text

    def failing_probe() -> DependencyCheck:
        raise RuntimeError("connection failed for postgresql://pj:db_secret_999@127.0.0.1:5432/pj_local")

    unhealthy_app = create_app(settings=settings, readiness_checker=failing_probe)
    unhealthy_resp = TestClient(unhealthy_app).get("/ready")
    assert unhealthy_resp.status_code == 503
    unhealthy_body = unhealthy_resp.json()
    assert unhealthy_body["status"] == "not_ready"
    assert unhealthy_body["checks"]["database"]["status"] == "unavailable"
    assert "db_secret_999" not in unhealthy_resp.text


def test_v1_meta_and_demo_read_probe_happy_and_error_envelopes():
    settings = load_settings({"APP_ENV": "local", "MODEL_MODE": "mock"})
    client = TestClient(create_app(settings=settings))

    meta = client.get("/v1/meta")
    assert meta.status_code == 200
    assert meta.json()["read_tools"] == ["search_catalog"]
    assert meta.json()["demo_routes_enabled"] is True

    probe = client.post(
        "/v1/demo/read-probe",
        json={"prompt": "Cek stok Arabika 250g", "data_class": "synthetic", "audience": "adult_business"},
    )
    assert probe.status_code == 200
    assert probe.headers["cache-control"] == "no-store"
    data = probe.json()
    assert data["actor_label"] == "SIMULATOR"
    assert data["inference_mode"] == "mock_transport"
    assert data["tool_name"] == "search_catalog"
    assert data["result"]["items"][0]["sku"] == "AR250"

    # Extra unknown field fails closed with 422 normalized error envelope
    bad_extra = client.post(
        "/v1/demo/read-probe",
        json={"prompt": "Cek AR250", "approve_po": True},
    )
    assert bad_extra.status_code == 422
    err = bad_extra.json()
    assert err["code"] == "VALIDATION_ERROR"
    assert err["request_id"]
    assert err["retryable"] is False

    # Non-synthetic data class rejected with 403 normalized error envelope
    blocked = client.post(
        "/v1/demo/read-probe",
        json={"prompt": "Cek AR250", "data_class": "personal_or_secret"},
    )
    assert blocked.status_code == 403
    assert blocked.json()["code"] == "DATA_CLASS_BLOCKED"


def test_production_app_does_not_mount_demo_read_probe():
    prod_settings = load_settings(
        {
            "APP_ENV": "production",
            "PUBLIC_APP_ORIGIN": "https://app.partnerjual.example",
            "ALLOWED_ORIGINS": "https://app.partnerjual.example",
            "DATABASE_URL": "postgresql://pj_app:secret_pw@db.internal:5432/pj",
            "SESSION_SECRET_REF": "vault://prod/session-secret-v1-123456",
            "ENABLE_DEMO_ROUTES": "false",
            "ENABLE_DEMO_SEED": "false",
            "DEBUG": "false",
            "PAYMENT_ADAPTERS": "xendit_live",
            "WA_ADAPTER": "whatsapp_official",
            "MODEL_MODE": "disabled",
        }
    )
    client = TestClient(
        create_app(
            settings=prod_settings,
            readiness_checker=lambda: DependencyCheck(status="ok", detail="Basis data siap"),
        )
    )
    assert client.get("/health").status_code == 200
    assert client.get("/v1/meta").json()["demo_routes_enabled"] is False
    not_found = client.post("/v1/demo/read-probe", json={"prompt": "Cek AR250"})
    assert not_found.status_code == 404
    err = not_found.json()
    assert err["code"] == "NOT_FOUND"
    assert err["request_id"]
    assert err["retryable"] is False


def test_exported_openapi_contract_exists_and_matches_live_schema():
    assert OPENAPI_OUTPUT_PATH.exists(), f"Kontrak OpenAPI belum diekspor: {OPENAPI_OUTPUT_PATH}"
    committed = json.loads(OPENAPI_OUTPUT_PATH.read_text(encoding="utf-8"))
    generated = build_contract_openapi()
    assert committed == generated

    paths = committed["paths"]
    assert "/health" in paths
    assert "/ready" in paths
    assert "/v1/meta" in paths
    assert "/v1/demo/read-probe" in paths
