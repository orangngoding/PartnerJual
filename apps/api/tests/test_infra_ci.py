import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_docker_compose_is_valid_loopback_only_and_free_of_secrets():
    compose_path = REPO_ROOT / "infra" / "docker-compose.yml"
    assert compose_path.exists()
    raw = compose_path.read_text(encoding="utf-8")
    doc = yaml.safe_load(raw)

    assert "services" in doc
    assert set(doc["services"].keys()) >= {"postgres", "api"}

    pg = doc["services"]["postgres"]
    assert "healthcheck" in pg
    for mapping in pg.get("ports", []):
        assert str(mapping).startswith("127.0.0.1:"), f"Port postgres harus loopback: {mapping}"

    api = doc["services"]["api"]
    assert "healthcheck" in api
    assert api["depends_on"]["postgres"]["condition"] == "service_healthy"
    for mapping in api.get("ports", []):
        assert str(mapping).startswith("127.0.0.1:"), f"Port api harus loopback: {mapping}"

    env = api.get("environment", {})
    assert env.get("APP_ENV") == "local"
    assert env.get("MODEL_MODE") == "mock"
    assert "waha" not in raw.lower()
    assert "gsk_" not in raw
    assert "aiza" not in raw.lower()


def test_infra_env_example_has_empty_secret_placeholders_and_plan_keys():
    env_example = REPO_ROOT / "infra" / ".env.example"
    assert env_example.exists()

    parsed: dict[str, str] = {}
    for line in env_example.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        key, _, value = stripped.partition("=")
        parsed[key.strip()] = value.strip()

    required_keys = {
        "APP_ENV",
        "RELEASE_ID",
        "SCENARIO_VERSION",
        "POLICY_VERSION",
        "DATABASE_URL",
        "SESSION_SECRET_REF",
        "DEMO_TTL_SECONDS",
        "MODEL_MODE",
        "MODEL_PRIMARY",
        "MODEL_FALLBACK",
        "GROQ_API_KEY",
        "GEMINI_API_KEY",
        "MODEL_BUDGET_IDR",
        "PAYMENT_ADAPTERS",
        "WA_ADAPTER",
    }
    assert required_keys.issubset(parsed.keys())

    for secret_key in ("GROQ_API_KEY", "GEMINI_API_KEY", "SESSION_SECRET_REF", "VAULT_KEY_REF"):
        assert parsed.get(secret_key, "") == "", f"{secret_key} harus kosong pada .env.example"


def test_dockerfile_uses_non_root_user_and_locked_requirements():
    dockerfile = REPO_ROOT / "apps" / "api" / "Dockerfile"
    assert dockerfile.exists()
    content = dockerfile.read_text(encoding="utf-8")
    assert "requirements.lock" in content
    assert "USER " in content
    assert "uvicorn" in content
    assert "app.main:app" in content


def test_ci_workflow_checks_web_and_api_without_exposing_secrets_to_prs():
    ci_path = REPO_ROOT / ".github" / "workflows" / "ci.yml"
    assert ci_path.exists()
    raw = ci_path.read_text(encoding="utf-8")
    doc = yaml.safe_load(raw)

    assert doc["permissions"] == {"contents": "read"}
    assert "secrets." not in raw

    jobs = doc["jobs"]
    assert "web" in jobs and "api" in jobs
    for job, setup in (("web", "setup-node"), ("api", "setup-python")):
        actions = [step for step in jobs[job]["steps"] if "uses" in step]
        for step in actions:
            assert re.fullmatch(r"actions/[\w-]+@[0-9a-f]{40}", step["uses"])
        by_name = {step["uses"].split("@")[0]: step.get("with", {}) for step in actions}
        assert by_name["actions/checkout"]["persist-credentials"] is False
        if job == "web":
            assert by_name[f"actions/{setup}"]["node-version-file"] == ".nvmrc"
            assert (REPO_ROOT / ".nvmrc").read_text().strip() == "24"
        else:
            assert by_name[f"actions/{setup}"]["python-version"] == "3.12"

    web_steps = "\n".join(str(step.get("run", "")) for step in jobs["web"]["steps"])
    for cmd in ("npm run typecheck", "npm test", "npm run build", "npm run test:export"):
        assert cmd in web_steps

    api_steps = "\n".join(str(step.get("run", "")) for step in jobs["api"]["steps"])
    for cmd in ("requirements-dev.lock", "pip check", "pytest", "export_openapi.py --check"):
        assert cmd in api_steps
