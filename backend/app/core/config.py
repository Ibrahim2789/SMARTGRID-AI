"""
SmartGrid AI — Core Configuration Module
Reads environment variables for Supabase PostgreSQL, JWT security, and AI Optimization defaults.
Never fabricates credentials; exposes `is_supabase_configured` so the app knows whether
external Supabase variables are supplied.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

try:
    from dotenv import load_dotenv  # type: ignore

    load_dotenv()
except ImportError:
    pass


def _clean_env(val: str) -> str:
    s = (val or "").strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        s = s[1:-1].strip()
    return s


def _is_placeholder(val: str) -> bool:
    low = _clean_env(val).lower()
    if not low:
        return True
    if low.startswith("your-") or "[your-" in low:
        return True
    return any(
        token in low
        for token in (
            "your-project-ref",
            "your-anon-key",
            "your-service-role",
            "your-supabase",
            "example.com",
            "example-key",
            "placeholder",
        )
    )


def _read_first_env(*names: str) -> str:
    first_raw = ""
    for name in names:
        val = _clean_env(os.environ.get(name, ""))
        if val and not first_raw:
            first_raw = val
        if val and not _is_placeholder(val):
            return val
    return first_raw


def _env_str(name: str, default: str) -> str:
    val = _clean_env(os.environ.get(name, ""))
    return val if val else default


def _env_int(name: str, default: int) -> int:
    val = _clean_env(os.environ.get(name, ""))
    if not val:
        return default
    try:
        return int(val)
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    val = _clean_env(os.environ.get(name, ""))
    if not val:
        return default
    try:
        return float(val)
    except ValueError:
        return default


@dataclass
class Settings:
    app_name: str = _env_str("APP_NAME", "SmartGrid AI Multi-University API")
    app_env: str = _env_str("APP_ENV", "development")
    backend_host: str = _env_str("PYTHON_BACKEND_HOST", "127.0.0.1")
    backend_port: int = _env_int("PYTHON_BACKEND_PORT", 8001)

    # Auth / JWT configuration
    jwt_secret_key: str = _env_str("SMARTGRID_AUTH_SECRET", "smartgrid-institutional-secret-key-2026")
    jwt_algorithm: str = _env_str("JWT_ALGORITHM", "HS256")
    access_token_expire_minutes: int = _env_int("ACCESS_TOKEN_EXPIRE_MINUTES", 10080)

    # Default optimization parameters
    ga_population_size: int = _env_int("GA_POPULATION_SIZE", 24)
    ga_generations: int = _env_int("GA_GENERATIONS", 40)
    ga_mutation_rate: float = _env_float("GA_MUTATION_RATE", 0.18)
    ga_crossover_rate: float = _env_float("GA_CROSSOVER_RATE", 0.85)
    sa_initial_temperature: float = _env_float("SA_INITIAL_TEMPERATURE", 120.0)
    sa_cooling_rate: float = _env_float("SA_COOLING_RATE", 0.92)
    sa_iterations: int = _env_int("SA_ITERATIONS", 80)
    tabu_tenure: int = _env_int("TABU_TENURE", 7)
    tabu_max_iterations: int = _env_int("TABU_MAX_ITERATIONS", 45)

    @property
    def supabase_url(self) -> str:
        return _read_first_env("SUPABASE_URL", "VITE_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL")

    @property
    def supabase_anon_key(self) -> str:
        return _read_first_env("SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY")

    @property
    def supabase_service_role_key(self) -> str:
        return _read_first_env(
            "SUPABASE_SERVICE_ROLE_KEY",
            "SUPABASE_SERVICE_KEY",
            "SERVICE_ROLE_KEY",
        )

    @property
    def supabase_db_url(self) -> str:
        return _read_first_env("SUPABASE_DB_URL", "DATABASE_URL")

    @property
    def effective_supabase_url(self) -> str:
        if self.supabase_url and self.supabase_url.startswith("http") and not _is_placeholder(self.supabase_url):
            return self.supabase_url.rstrip("/")
        if self.supabase_db_url and not _is_placeholder(self.supabase_db_url):
            m = re.search(r"db\.([a-z0-9]{12,32})\.supabase\.co", self.supabase_db_url)
            if m:
                return f"https://{m.group(1)}.supabase.co"
            m2 = re.search(r"postgres\.([a-z0-9]{12,32}):", self.supabase_db_url)
            if m2:
                return f"https://{m2.group(1)}.supabase.co"
        return ""

    @property
    def has_valid_anon_key(self) -> bool:
        return bool(self.supabase_anon_key and not _is_placeholder(self.supabase_anon_key))

    @property
    def has_valid_service_role_key(self) -> bool:
        return bool(self.supabase_service_role_key and not _is_placeholder(self.supabase_service_role_key))

    @property
    def effective_supabase_key(self) -> str:
        if self.has_valid_service_role_key:
            return self.supabase_service_role_key
        if self.has_valid_anon_key:
            return self.supabase_anon_key
        return ""

    @property
    def is_supabase_configured(self) -> bool:
        """Returns True only when non-placeholder Supabase HTTPS URL and API key are available."""
        return bool(self.effective_supabase_url and self.effective_supabase_key)

    @property
    def is_production(self) -> bool:
        env_candidates = (
            _env_str("APP_ENV", self.app_env),
            _env_str("NODE_ENV", ""),
            _env_str("ENVIRONMENT", ""),
            _env_str("VERCEL_ENV", ""),
            _env_str("RAILWAY_ENVIRONMENT_NAME", ""),
        )
        if any(str(e).strip().lower() in ("production", "prod") for e in env_candidates):
            return True
        req_flag = _env_str("SMARTGRID_REQUIRE_SUPABASE_AUTH", "").lower()
        return req_flag in ("1", "true", "yes", "on")

    @property
    def is_supabase_expected(self) -> bool:
        """
        True whenever Supabase is configured in any form (REST/DB URL or keys)
        OR the runtime is a production environment where custom HMAC fallback is prohibited.
        """
        return bool(
            self.is_production
            or self.is_supabase_configured
            or (self.effective_supabase_url and not _is_placeholder(self.effective_supabase_url))
            or (self.supabase_db_url and not _is_placeholder(self.supabase_db_url))
            or self.has_valid_anon_key
            or self.has_valid_service_role_key
        )


settings = Settings()
