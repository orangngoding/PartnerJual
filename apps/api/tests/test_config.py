import json
import pytest

from app.config import (
    AppEnv,
    AudienceClass,
    ConfigError,
    DataClass,
    ModelMode,
    load_settings,
)


def _valid_production_env() -> dict[str, str]:
    return {
        "APP_ENV": "production",
        "RELEASE_ID": "0.2.0-rc1",
        "GIT_SHA": "abc1234",
        "PUBLIC_APP_ORIGIN": "https://app.partnerjual.example",
        "INTERNAL_API_ORIGIN": "http://127.0.0.1:8000",
        "ALLOWED_ORIGINS": "https://app.partnerjual.example",
        "DATABASE_URL": "postgresql://pj_app:supersecret_pass@db.internal:5432/partnerjual",
        "SESSION_SECRET_REF": "vault://prod/session-key-v1-9f8e7d6c",
        "ENABLE_DEMO_ROUTES": "false",
        "ENABLE_DEMO_SEED": "false",
        "DEBUG": "false",
        "PAYMENT_ADAPTERS": "xendit_live",
        "WA_ADAPTER": "whatsapp_official",
        "MODEL_MODE": "disabled",
    }


def _valid_demo_env() -> dict[str, str]:
    return {
        "APP_ENV": "demo",
        "PUBLIC_APP_ORIGIN": "https://demo.partnerjual.example",
        "ALLOWED_ORIGINS": "https://demo.partnerjual.example",
        "DATABASE_URL": "postgresql://pj_demo:demo_pass@db.demo.internal:5432/partnerjual_demo",
        "SESSION_SECRET_REF": "demo-session-secret-ref-0123456789",
        "DEMO_TTL_SECONDS": "86400",
        "PAYMENT_ADAPTERS": "simulator",
        "WA_ADAPTER": "simulator",
        "MODEL_MODE": "mock",
        "MODEL_DATA_CLASS": "synthetic",
        "MODEL_AUDIENCE": "adult_business",
    }


def test_local_defaults_are_safe_and_valid():
    settings = load_settings({})
    assert settings.app_env is AppEnv.LOCAL
    assert settings.model_mode is ModelMode.MOCK
    assert settings.model_data_class is DataClass.SYNTHETIC
    assert settings.model_audience is AudienceClass.ADULT_BUSINESS
    assert settings.payment_adapters == ("simulator",)
    assert settings.wa_adapter == "simulator"
    assert settings.enable_demo_routes is True
    assert settings.demo_ttl_seconds == 86400


def test_unknown_app_env_fails_closed():
    with pytest.raises(ConfigError, match="APP_ENV"):
        load_settings({"APP_ENV": "sandbox_unknown"})


@pytest.mark.parametrize("env_name", ["local", "ci", "demo", "staging", "production"])
def test_waha_is_forbidden_in_every_environment(env_name: str):
    base = _valid_production_env() if env_name == "production" else {}
    base.update({"APP_ENV": env_name, "WA_ADAPTER": "waha"})
    if env_name in ("demo", "staging"):
        base["DATABASE_URL"] = "postgresql://user:pass@localhost:5432/pj"
    with pytest.raises(ConfigError, match="WAHA"):
        load_settings(base)


def test_local_rejects_live_payment_or_whatsapp_adapters():
    with pytest.raises(ConfigError, match="local"):
        load_settings({"APP_ENV": "local", "PAYMENT_ADAPTERS": "xendit_live"})
    with pytest.raises(ConfigError, match="local"):
        load_settings({"APP_ENV": "local", "WA_ADAPTER": "whatsapp_official"})


def test_ci_blocks_live_model_calls_on_untrusted_pr_by_default():
    with pytest.raises(ConfigError, match="CI"):
        load_settings(
            {
                "APP_ENV": "ci",
                "MODEL_MODE": "live",
                "MODEL_PRIMARY": "openai/gpt-oss-20b",
                "GROQ_API_KEY": "gsk_test_dummy_key_not_real",
            }
        )


def test_demo_forbids_sqlite_live_adapters_excess_ttl_and_non_synthetic_data():
    env = _valid_demo_env()
    assert load_settings(env).app_env is AppEnv.DEMO

    bad_sqlite = {**env, "DATABASE_URL": "sqlite:///./sandbox-02.db"}
    with pytest.raises(ConfigError, match="SQLite"):
        load_settings(bad_sqlite)

    bad_payment = {**env, "PAYMENT_ADAPTERS": "xendit_live"}
    with pytest.raises(ConfigError, match="demo"):
        load_settings(bad_payment)

    bad_wa = {**env, "WA_ADAPTER": "whatsapp_official"}
    with pytest.raises(ConfigError, match="demo"):
        load_settings(bad_wa)

    bad_ttl = {**env, "DEMO_TTL_SECONDS": "86401"}
    with pytest.raises(ConfigError, match="DEMO_TTL_SECONDS"):
        load_settings(bad_ttl)

    bad_data_class = {**env, "MODEL_DATA_CLASS": "personal_or_secret"}
    with pytest.raises(ConfigError, match="sintetis"):
        load_settings(bad_data_class)

    bad_mode = {**env, "MODEL_MODE": "replay_as_live"}
    with pytest.raises(ConfigError, match="MODEL_MODE"):
        load_settings(bad_mode)


def test_staging_rejects_live_financial_adapters_and_production_pii():
    valid_staging = {
        "APP_ENV": "staging",
        "DATABASE_URL": "postgresql://pj_stg:stg_pass@db.stg.internal:5432/pj_stg",
        "PAYMENT_ADAPTERS": "xendit_sandbox",
        "WA_ADAPTER": "whatsapp_sandbox",
        "ENABLE_DEMO_ROUTES": "false",
        "MODEL_MODE": "mock",
    }
    assert load_settings(valid_staging).app_env is AppEnv.STAGING

    with pytest.raises(ConfigError, match="staging"):
        load_settings({**valid_staging, "PAYMENT_ADAPTERS": "midtrans_live"})

    with pytest.raises(ConfigError, match="PII"):
        load_settings({**valid_staging, "ALLOW_PRODUCTION_PII": "true"})


def test_production_accepts_strict_config_and_rejects_demo_simulator_debug_or_weak_origin():
    valid = _valid_production_env()
    parsed = load_settings(valid)
    assert parsed.app_env is AppEnv.PRODUCTION
    assert parsed.enable_demo_routes is False

    cases = [
        ({"ENABLE_DEMO_ROUTES": "true"}, "demo"),
        ({"ENABLE_DEMO_SEED": "true"}, "seed"),
        ({"PAYMENT_ADAPTERS": "simulator"}, "simulator"),
        ({"WA_ADAPTER": "simulator"}, "simulator"),
        ({"DEBUG": "true"}, "DEBUG"),
        ({"DATABASE_URL": ""}, "DATABASE_URL"),
        ({"DATABASE_URL": "sqlite:///./prod.db"}, "SQLite"),
        ({"SESSION_SECRET_REF": "changeme"}, "SESSION_SECRET_REF"),
        ({"ALLOWED_ORIGINS": "*"}, "ALLOWED_ORIGINS"),
        ({"ALLOWED_ORIGINS": "http://localhost:3000"}, "ALLOWED_ORIGINS"),
        ({"ALLOWED_ORIGINS": "https://[::1]:3000"}, "ALLOWED_ORIGINS"),
    ]
    for override, expected_match in cases:
        with pytest.raises(ConfigError, match=expected_match):
            load_settings({**valid, **override})


def test_model_provider_audience_data_class_and_limit_guardrails():
    # Live Groq without API key fails closed
    with pytest.raises(ConfigError, match="GROQ_API_KEY"):
        load_settings(
            {
                "APP_ENV": "local",
                "MODEL_MODE": "live",
                "MODEL_PRIMARY": "openai/gpt-oss-20b",
            }
        )

    # Live Gemini without API key fails closed
    with pytest.raises(ConfigError, match="GEMINI_API_KEY"):
        load_settings(
            {
                "APP_ENV": "local",
                "MODEL_MODE": "live",
                "MODEL_PRIMARY": "gemini-3.5-flash-lite",
            }
        )

    # Gemini blocked when audience includes minors (<18) (minors policy)
    with pytest.raises(ConfigError, match="18"):
        load_settings(
            {
                "APP_ENV": "local",
                "MODEL_MODE": "live",
                "MODEL_PRIMARY": "gemini-3.5-flash-lite",
                "GEMINI_API_KEY": "AIza_dummy_test_value_not_real",
                "MODEL_AUDIENCE": "general_with_minors",
            }
        )

    # Free-tier Gemini blocked for personal/secret data class (even as fallback)
    with pytest.raises(ConfigError, match="Gemini"):
        load_settings(
            {
                "APP_ENV": "local",
                "MODEL_MODE": "live",
                "MODEL_PRIMARY": "openai/gpt-oss-20b",
                "MODEL_FALLBACK": "gemini-3.5-flash-lite",
                "GROQ_API_KEY": "gsk_dummy_test_value_not_real",
                "GEMINI_API_KEY": "AIza_dummy_test_value_not_real",
                "GEMINI_TIER": "free",
                "MODEL_DATA_CLASS": "personal_or_secret",
            }
        )

    # Numeric bounds for model requests (<=12s, <=4000 in, <=500 out, budget >= 0)
    with pytest.raises(ConfigError, match="MODEL_TIMEOUT_SECONDS"):
        load_settings({"APP_ENV": "local", "MODEL_TIMEOUT_SECONDS": "15"})
    with pytest.raises(ConfigError, match="MODEL_MAX_OUTPUT_TOKENS"):
        load_settings({"APP_ENV": "local", "MODEL_MAX_OUTPUT_TOKENS": "501"})
    with pytest.raises(ConfigError, match="MODEL_MAX_INPUT_TOKENS"):
        load_settings({"APP_ENV": "local", "MODEL_MAX_INPUT_TOKENS": "4001"})
    with pytest.raises(ConfigError, match="MODEL_BUDGET_IDR"):
        load_settings({"APP_ENV": "local", "MODEL_BUDGET_IDR": "-1"})


def test_secrets_never_leak_in_repr_str_or_public_summary():
    groq_secret = "gsk_DO_NOT_LEAK_TOKEN_987654321"
    gemini_secret = "AIza_DO_NOT_LEAK_KEY_123456789"
    db_pass = "UltraSecretDbPass_XYZ"
    session_secret = "vault://secret/session-key-DO_NOT_LEAK"

    settings = load_settings(
        {
            "APP_ENV": "local",
            "MODEL_MODE": "live",
            "MODEL_PRIMARY": "openai/gpt-oss-20b",
            "MODEL_FALLBACK": "gemini-3.5-flash-lite",
            "GROQ_API_KEY": groq_secret,
            "GEMINI_API_KEY": gemini_secret,
            "DATABASE_URL": f"postgresql://pj:{db_pass}@127.0.0.1:5432/pj_local",
            "SESSION_SECRET_REF": session_secret,
        }
    )

    serialized = "\n".join(
        [
            repr(settings),
            str(settings),
            json.dumps(settings.safe_public_summary()),
        ]
    )
    for secret in (groq_secret, gemini_secret, db_pass, session_secret):
        assert secret not in serialized
