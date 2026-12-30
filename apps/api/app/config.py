"""Fail-closed environment and runtime configuration for PartnerJual API."""

from __future__ import annotations

from collections.abc import Mapping
from enum import Enum
import math
import os
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, SecretStr


class ConfigError(ValueError):
    """Raised when environment configuration violates a safety or boundary rule."""


class AppEnv(str, Enum):
    LOCAL = "local"
    CI = "ci"
    DEMO = "demo"
    STAGING = "staging"
    PRODUCTION = "production"


class ModelMode(str, Enum):
    DISABLED = "disabled"
    MOCK = "mock"
    LIVE = "live"


class DataClass(str, Enum):
    SYNTHETIC = "synthetic"
    OPERATIONAL = "operational"
    PERSONAL_OR_SECRET = "personal_or_secret"


class AudienceClass(str, Enum):
    ADULT_BUSINESS = "adult_business"
    GENERAL_WITH_MINORS = "general_with_minors"


_KNOWN_PAYMENT_ADAPTERS = frozenset(
    {"simulator", "xendit_sandbox", "midtrans_sandbox", "xendit_live", "midtrans_live", "disabled"}
)
_LIVE_PAYMENT_ADAPTERS = frozenset({"xendit_live", "midtrans_live"})
_SANDBOX_PAYMENT_ADAPTERS = frozenset({"xendit_sandbox", "midtrans_sandbox"})

_KNOWN_WA_ADAPTERS = frozenset({"simulator", "whatsapp_sandbox", "whatsapp_official", "disabled"})
_WEAK_SECRET_MARKERS = frozenset(
    {"changeme", "dev-secret", "secret", "placeholder", "replace-me", "test-secret", "password"}
)


def detect_model_provider(model_id: str) -> Literal["groq", "gemini"]:
    normalized = model_id.strip().lower()
    if normalized.startswith("gemini"):
        return "gemini"
    return "groq"


def _clean(env: Mapping[str, str], key: str) -> str | None:
    raw = env.get(key)
    if raw is None:
        return None
    stripped = raw.strip()
    return stripped if stripped else None


def _parse_bool(env: Mapping[str, str], key: str, default: bool) -> bool:
    raw = _clean(env, key)
    if raw is None:
        return default
    lowered = raw.lower()
    if lowered in {"1", "true", "yes", "on"}:
        return True
    if lowered in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{key} harus bernilai boolean sah (true/false).")


def _parse_int(env: Mapping[str, str], key: str, default: int) -> int:
    raw = _clean(env, key)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} harus berupa bilangan bulat.") from exc


def _parse_float(env: Mapping[str, str], key: str, default: float) -> float:
    raw = _clean(env, key)
    if raw is None:
        return default
    try:
        value = float(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} harus berupa angka valid.") from exc
    if not math.isfinite(value):
        raise ConfigError(f"{key} harus berupa angka terbatas.")
    return value


def _parse_csv(env: Mapping[str, str], key: str, default: tuple[str, ...]) -> tuple[str, ...]:
    raw = _clean(env, key)
    if raw is None:
        return default
    items = tuple(part.strip() for part in raw.split(",") if part.strip())
    return items


def _is_sqlite_url(url: str) -> bool:
    lowered = url.lower()
    return (
        lowered.startswith("sqlite:")
        or lowered.endswith(".db")
        or lowered.endswith(".sqlite")
        or lowered.endswith(".sqlite3")
    )


def _is_postgres_url(url: str) -> bool:
    lowered = url.lower()
    return lowered.startswith("postgresql://") or lowered.startswith("postgres://")


def _is_weak_secret(secret: str) -> bool:
    lowered = secret.strip().lower()
    return len(lowered) < 16 or lowered in _WEAK_SECRET_MARKERS


class Settings(BaseModel):
    """Immutable, fail-closed runtime configuration for PartnerJual API."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    app_env: AppEnv
    release_id: str
    git_sha: str
    scenario_version: str
    policy_version: str
    public_app_origin: str
    internal_api_origin: str
    allowed_origins: tuple[str, ...]
    debug: bool
    log_level: str

    database_url: SecretStr | None
    session_secret_ref: SecretStr | None
    demo_ttl_seconds: int
    enable_demo_routes: bool
    enable_demo_seed: bool

    payment_adapters: tuple[str, ...]
    wa_adapter: str

    model_mode: ModelMode
    model_primary: str
    model_fallback: str | None
    groq_api_key: SecretStr | None
    gemini_api_key: SecretStr | None
    gemini_tier: Literal["free", "paid"]
    model_data_class: DataClass
    model_audience: AudienceClass
    model_timeout_seconds: float
    model_max_input_tokens: int
    model_max_output_tokens: int
    model_budget_idr: int
    ci_allow_live_model: bool

    def safe_public_summary(self) -> dict[str, Any]:
        return {
            "app_env": self.app_env.value,
            "release_id": self.release_id,
            "git_sha": self.git_sha,
            "scenario_version": self.scenario_version,
            "policy_version": self.policy_version,
            "demo_routes_enabled": self.enable_demo_routes,
            "model_mode": self.model_mode.value,
            "model_primary": self.model_primary,
            "model_data_class": self.model_data_class.value,
            "model_audience": self.model_audience.value,
        }

    def __repr__(self) -> str:
        return f"Settings({self.safe_public_summary()!r})"

    def __str__(self) -> str:
        return self.__repr__()


def _validate_model_guardrails(
    *,
    model_mode: ModelMode,
    model_primary: str,
    model_fallback: str | None,
    groq_api_key: str | None,
    gemini_api_key: str | None,
    gemini_tier: Literal["free", "paid"],
    model_data_class: DataClass,
    model_audience: AudienceClass,
) -> None:
    if model_mode is not ModelMode.LIVE:
        return

    candidates = [model_primary]
    if model_fallback:
        candidates.append(model_fallback)

    for candidate in candidates:
        provider = detect_model_provider(candidate)
        if provider == "groq" and not groq_api_key:
            raise ConfigError("MODEL_MODE=live dengan model Groq memerlukan GROQ_API_KEY.")
        if provider == "gemini":
            if not gemini_api_key:
                raise ConfigError("MODEL_MODE=live dengan model Gemini memerlukan GEMINI_API_KEY.")
            if model_audience is AudienceClass.GENERAL_WITH_MINORS:
                raise ConfigError(
                    "Gemini dilarang untuk aplikasi yang mencakup audiens di bawah 18 tahun."
                )
            if gemini_tier == "free" and model_data_class is not DataClass.SYNTHETIC:
                raise ConfigError(
                    "Gemini tingkat gratis hanya diizinkan untuk kelas data sintetis."
                )


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Parse and strictly validate configuration; raises ConfigError on forbidden combinations."""
    source: Mapping[str, str] = os.environ if env is None else env

    raw_env = (_clean(source, "APP_ENV") or "local").lower()
    try:
        app_env = AppEnv(raw_env)
    except ValueError as exc:
        allowed = ", ".join(e.value for e in AppEnv)
        raise ConfigError(f"APP_ENV tidak valid: '{raw_env}'. Nilai sah: {allowed}.") from exc

    raw_model_mode = (_clean(source, "MODEL_MODE") or (
        "disabled" if app_env is AppEnv.PRODUCTION else "mock"
    )).lower()
    try:
        model_mode = ModelMode(raw_model_mode)
    except ValueError as exc:
        raise ConfigError(
            f"MODEL_MODE tidak valid: '{raw_model_mode}'. Hanya disabled, mock, atau live yang diizinkan."
        ) from exc

    raw_data_class = (_clean(source, "MODEL_DATA_CLASS") or "synthetic").lower()
    try:
        model_data_class = DataClass(raw_data_class)
    except ValueError as exc:
        raise ConfigError(f"MODEL_DATA_CLASS tidak valid: '{raw_data_class}'.") from exc

    raw_audience = (_clean(source, "MODEL_AUDIENCE") or "adult_business").lower()
    try:
        model_audience = AudienceClass(raw_audience)
    except ValueError as exc:
        raise ConfigError(f"MODEL_AUDIENCE tidak valid: '{raw_audience}'.") from exc

    raw_gemini_tier = (_clean(source, "GEMINI_TIER") or "free").lower()
    if raw_gemini_tier not in {"free", "paid"}:
        raise ConfigError("GEMINI_TIER harus 'free' atau 'paid'.")
    gemini_tier: Literal["free", "paid"] = "paid" if raw_gemini_tier == "paid" else "free"

    default_payments = {
        AppEnv.LOCAL: ("simulator",),
        AppEnv.CI: ("simulator",),
        AppEnv.DEMO: ("simulator",),
        AppEnv.STAGING: ("xendit_sandbox",),
        AppEnv.PRODUCTION: ("disabled",),
    }[app_env]
    payment_adapters = tuple(
        item.lower() for item in _parse_csv(source, "PAYMENT_ADAPTERS", default_payments)
    )
    if not payment_adapters:
        raise ConfigError("PAYMENT_ADAPTERS tidak boleh kosong.")
    unknown_payments = set(payment_adapters) - _KNOWN_PAYMENT_ADAPTERS
    if unknown_payments:
        raise ConfigError(f"PAYMENT_ADAPTERS tidak dikenal: {sorted(unknown_payments)}.")

    default_wa = {
        AppEnv.LOCAL: "simulator",
        AppEnv.CI: "simulator",
        AppEnv.DEMO: "simulator",
        AppEnv.STAGING: "whatsapp_sandbox",
        AppEnv.PRODUCTION: "disabled",
    }[app_env]
    wa_adapter = (_clean(source, "WA_ADAPTER") or default_wa).lower()
    if wa_adapter == "waha":
        raise ConfigError("Adapter WAHA dilarang pada seluruh lingkungan runtime PartnerJual.")
    if wa_adapter not in _KNOWN_WA_ADAPTERS:
        raise ConfigError(f"WA_ADAPTER tidak dikenal: '{wa_adapter}'.")

    enable_demo_routes = _parse_bool(
        source,
        "ENABLE_DEMO_ROUTES",
        default=app_env in {AppEnv.LOCAL, AppEnv.CI, AppEnv.DEMO},
    )
    enable_demo_seed = _parse_bool(source, "ENABLE_DEMO_SEED", default=False)
    debug = _parse_bool(source, "DEBUG", default=False)
    allow_production_pii = _parse_bool(source, "ALLOW_PRODUCTION_PII", default=False)
    ci_allow_live_model = _parse_bool(source, "CI_ALLOW_LIVE_MODEL", default=False)

    demo_ttl_seconds = _parse_int(source, "DEMO_TTL_SECONDS", 86400)
    if not (60 <= demo_ttl_seconds <= 86400):
        raise ConfigError("DEMO_TTL_SECONDS harus berada pada rentang 60 hingga 86400 detik.")

    model_timeout_seconds = _parse_float(source, "MODEL_TIMEOUT_SECONDS", 12.0)
    if not (1.0 <= model_timeout_seconds <= 12.0):
        raise ConfigError("MODEL_TIMEOUT_SECONDS harus berada pada rentang 1 hingga 12 detik.")

    model_max_input_tokens = _parse_int(source, "MODEL_MAX_INPUT_TOKENS", 4000)
    if not (1 <= model_max_input_tokens <= 4000):
        raise ConfigError("MODEL_MAX_INPUT_TOKENS harus berada pada rentang 1 hingga 4000.")

    model_max_output_tokens = _parse_int(source, "MODEL_MAX_OUTPUT_TOKENS", 500)
    if not (1 <= model_max_output_tokens <= 500):
        raise ConfigError("MODEL_MAX_OUTPUT_TOKENS harus berada pada rentang 1 hingga 500.")

    model_budget_idr = _parse_int(source, "MODEL_BUDGET_IDR", 0)
    if model_budget_idr < 0:
        raise ConfigError("MODEL_BUDGET_IDR tidak boleh negatif.")

    database_url_raw = _clean(source, "DATABASE_URL")
    session_secret_raw = _clean(source, "SESSION_SECRET_REF")
    groq_api_key_raw = _clean(source, "GROQ_API_KEY")
    gemini_api_key_raw = _clean(source, "GEMINI_API_KEY")

    default_origins = (
        ("http://127.0.0.1:3000",) if app_env in {AppEnv.LOCAL, AppEnv.CI} else ()
    )
    allowed_origins = _parse_csv(source, "ALLOWED_ORIGINS", default_origins)

    # Environment-specific fail-closed matrices
    if app_env is AppEnv.LOCAL:
        if any(a in _LIVE_PAYMENT_ADAPTERS for a in payment_adapters):
            raise ConfigError("Lingkungan local dilarang mengaktifkan adapter pembayaran live.")
        if wa_adapter == "whatsapp_official":
            raise ConfigError("Lingkungan local dilarang mengaktifkan WhatsApp produksi.")

    elif app_env is AppEnv.CI:
        if any(a in _LIVE_PAYMENT_ADAPTERS for a in payment_adapters):
            raise ConfigError("Lingkungan CI dilarang mengaktifkan adapter pembayaran live.")
        if wa_adapter == "whatsapp_official":
            raise ConfigError("Lingkungan CI dilarang mengaktifkan WhatsApp produksi.")
        if model_mode is ModelMode.LIVE and not ci_allow_live_model:
            raise ConfigError(
                "Lingkungan CI melarang MODEL_MODE=live pada PR tak tepercaya tanpa CI_ALLOW_LIVE_MODEL=true."
            )

    elif app_env is AppEnv.DEMO:
        if not database_url_raw:
            raise ConfigError("Lingkungan demo memerlukan DATABASE_URL PostgreSQL khusus demo.")
        if _is_sqlite_url(database_url_raw) or not _is_postgres_url(database_url_raw):
            raise ConfigError("Lingkungan demo melarang SQLite; gunakan PostgreSQL demo terisolasi.")
        if any(a not in {"simulator", "disabled"} for a in payment_adapters):
            raise ConfigError("Lingkungan demo hanya mengizinkan PAYMENT_ADAPTERS simulator/disabled.")
        if wa_adapter not in {"simulator", "disabled"}:
            raise ConfigError("Lingkungan demo hanya mengizinkan WA_ADAPTER simulator/disabled.")
        if model_data_class is not DataClass.SYNTHETIC:
            raise ConfigError("Lingkungan demo hanya boleh memproses data sintetis.")
        if allow_production_pii:
            raise ConfigError("Data PII produksi dilarang pada lingkungan demo.")
        if "*" in allowed_origins:
            raise ConfigError("ALLOWED_ORIGINS tidak boleh wildcard '*' pada lingkungan demo.")

    elif app_env is AppEnv.STAGING:
        if not database_url_raw or _is_sqlite_url(database_url_raw) or not _is_postgres_url(database_url_raw):
            raise ConfigError("Lingkungan staging memerlukan DATABASE_URL PostgreSQL (bukan SQLite).")
        if any(a in _LIVE_PAYMENT_ADAPTERS for a in payment_adapters):
            raise ConfigError("Lingkungan staging dilarang memakai endpoint finansial live.")
        if wa_adapter == "whatsapp_official":
            raise ConfigError("Lingkungan staging hanya boleh memakai nomor pengujian berizin/sandbox.")
        if allow_production_pii:
            raise ConfigError("Penyalinan PII produksi dilarang di lingkungan staging.")

    elif app_env is AppEnv.PRODUCTION:
        if enable_demo_routes:
            raise ConfigError("Rute demo (ENABLE_DEMO_ROUTES) dilarang aktif di production.")
        if enable_demo_seed:
            raise ConfigError("ENABLE_DEMO_SEED (seed uji) dilarang aktif di production.")
        if debug:
            raise ConfigError("Mode DEBUG dilarang aktif di production.")
        if any(a == "simulator" or a in _SANDBOX_PAYMENT_ADAPTERS for a in payment_adapters):
            raise ConfigError("Adapter simulator/sandbox pembayaran dilarang aktif di production.")
        if wa_adapter in {"simulator", "whatsapp_sandbox"}:
            raise ConfigError("Adapter simulator/sandbox WhatsApp dilarang aktif di production.")
        if not database_url_raw:
            raise ConfigError("DATABASE_URL wajib diisi di production.")
        if _is_sqlite_url(database_url_raw) or not _is_postgres_url(database_url_raw):
            raise ConfigError("SQLite dilarang di production; wajib PostgreSQL.")
        if not session_secret_raw or _is_weak_secret(session_secret_raw):
            raise ConfigError("SESSION_SECRET_REF wajib referensi rahasia kuat pada production.")
        if (
            not allowed_origins
            or "*" in allowed_origins
            or any(
                not origin.startswith("https://")
                or "localhost" in origin.lower()
                or "127.0.0.1" in origin
                or "[::1]" in origin
                for origin in allowed_origins
            )
        ):
            raise ConfigError(
                "ALLOWED_ORIGINS pada production wajib HTTPS eksplisit tanpa wildcard atau loopback."
            )

    model_primary = _clean(source, "MODEL_PRIMARY") or "openai/gpt-oss-20b"
    model_fallback = _clean(source, "MODEL_FALLBACK")

    _validate_model_guardrails(
        model_mode=model_mode,
        model_primary=model_primary,
        model_fallback=model_fallback,
        groq_api_key=groq_api_key_raw,
        gemini_api_key=gemini_api_key_raw,
        gemini_tier=gemini_tier,
        model_data_class=model_data_class,
        model_audience=model_audience,
    )

    return Settings(
        app_env=app_env,
        release_id=_clean(source, "RELEASE_ID") or "0.2.0",
        git_sha=_clean(source, "GIT_SHA") or "dev",
        scenario_version=_clean(source, "SCENARIO_VERSION") or "kopi-v8.0",
        policy_version=_clean(source, "POLICY_VERSION") or "v1.0",
        public_app_origin=_clean(source, "PUBLIC_APP_ORIGIN") or "http://127.0.0.1:3000",
        internal_api_origin=_clean(source, "INTERNAL_API_ORIGIN") or "http://127.0.0.1:8000",
        allowed_origins=allowed_origins,
        debug=debug,
        log_level=(_clean(source, "LOG_LEVEL") or "INFO").upper(),
        database_url=SecretStr(database_url_raw) if database_url_raw else None,
        session_secret_ref=SecretStr(session_secret_raw) if session_secret_raw else None,
        demo_ttl_seconds=demo_ttl_seconds,
        enable_demo_routes=enable_demo_routes,
        enable_demo_seed=enable_demo_seed,
        payment_adapters=payment_adapters,
        wa_adapter=wa_adapter,
        model_mode=model_mode,
        model_primary=model_primary,
        model_fallback=model_fallback,
        groq_api_key=SecretStr(groq_api_key_raw) if groq_api_key_raw else None,
        gemini_api_key=SecretStr(gemini_api_key_raw) if gemini_api_key_raw else None,
        gemini_tier=gemini_tier,
        model_data_class=model_data_class,
        model_audience=model_audience,
        model_timeout_seconds=model_timeout_seconds,
        model_max_input_tokens=model_max_input_tokens,
        model_max_output_tokens=model_max_output_tokens,
        model_budget_idr=model_budget_idr,
        ci_allow_live_model=ci_allow_live_model,
    )
