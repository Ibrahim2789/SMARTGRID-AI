"""
SmartGrid AI — Supabase Auth (GoTrue) Integration Helper
Verifies Supabase Auth JWTs via /auth/v1/user and manages admin user lifecycle
operations via /auth/v1/admin/users using SUPABASE_SERVICE_ROLE_KEY.
"""

from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
from typing import Any, Dict, Optional

from app.core.config import settings
from app.database.http_pool import get_http_pool


class SupabaseAuthError(Exception):
    def __init__(self, status_code: int, message: str, code: Optional[str] = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.code = code


# Short-lived in-memory cache of verified Supabase access tokens (keyed by SHA-256)
# to avoid redundant /auth/v1/user round-trips across parallel dashboard API calls.
_TOKEN_CACHE_LOCK = threading.RLock()
_TOKEN_VERIFY_CACHE: Dict[str, tuple[float, Dict[str, Any]]] = {}
_TOKEN_CACHE_TTL_SECONDS = 15.0
_TOKEN_CACHE_MAX_ENTRIES = 512


def is_supabase_auth_configured() -> bool:
    return bool(settings.effective_supabase_url and settings.has_valid_anon_key)


def is_supabase_admin_auth_configured() -> bool:
    return bool(settings.effective_supabase_url and settings.has_valid_service_role_key)


def is_supabase_auth_required() -> bool:
    return bool(settings.is_supabase_expected)


def assert_supabase_auth_ready(*, require_admin: bool = False) -> None:
    if not is_supabase_auth_configured():
        raise SupabaseAuthError(
            503,
            (
                "Supabase Auth is required in this environment, but SUPABASE_URL or SUPABASE_ANON_KEY "
                "is missing or invalid. Custom fallback authentication is disabled."
            ),
            "supabase_auth_misconfigured",
        )
    if require_admin and not is_supabase_admin_auth_configured():
        raise SupabaseAuthError(
            503,
            "SUPABASE_SERVICE_ROLE_KEY is required for server-side Supabase Auth administration.",
            "service_role_missing",
        )


def _decode_jwt_exp(token: str) -> Optional[float]:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        payload_b64 = parts[1]
        padding = "=" * ((4 - len(payload_b64) % 4) % 4)
        raw = base64.urlsafe_b64decode((payload_b64 + padding).encode("ascii"))
        parsed = json.loads(raw.decode("utf-8"))
        exp = parsed.get("exp")
        return float(exp) if isinstance(exp, (int, float)) else None
    except Exception:
        return None


def _build_auth_headers(api_key: str, bearer_token: Optional[str] = None) -> Dict[str, str]:
    headers: Dict[str, str] = {
        "apikey": api_key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"
    elif api_key and not api_key.startswith("sb_"):
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


def _auth_request(
    method: str,
    path: str,
    *,
    api_key: str,
    bearer_token: Optional[str] = None,
    payload: Optional[Dict[str, Any]] = None,
    timeout: float = 10.0,
) -> tuple[int, Any]:
    base_url = settings.effective_supabase_url
    if not base_url:
        raise SupabaseAuthError(503, "SUPABASE_URL is not configured.", "supabase_not_configured")
    url = f"{base_url}/auth/v1/{path.lstrip('/')}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    try:
        status, _, raw_bytes = get_http_pool().request(
            method.upper(),
            url,
            headers=_build_auth_headers(api_key, bearer_token=bearer_token),
            body=data,
            timeout=timeout,
        )
        raw = raw_bytes.decode("utf-8") if raw_bytes else ""
        if status >= 400:
            parsed_err: Any = None
            try:
                parsed_err = json.loads(raw) if raw else None
            except Exception:
                parsed_err = raw or f"HTTP {status}"

            msg = ""
            err_code: Optional[str] = None
            if isinstance(parsed_err, dict):
                msg = str(
                    parsed_err.get("msg")
                    or parsed_err.get("message")
                    or parsed_err.get("error_description")
                    or parsed_err.get("error")
                    or ""
                ).strip()
                raw_code = parsed_err.get("error_code") or parsed_err.get("code")
                if raw_code is not None:
                    err_code = str(raw_code)
            if not msg:
                msg = str(parsed_err or f"Supabase Auth HTTP {status}")
            raise SupabaseAuthError(status, msg, err_code)
        parsed = json.loads(raw) if raw else {}
        return status, parsed
    except SupabaseAuthError:
        raise
    except Exception as exc:
        raise SupabaseAuthError(502, f"Unable to reach Supabase Auth service: {exc}", "auth_unreachable") from exc


def _normalize_auth_user(raw: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(raw.get("id") or "").strip(),
        "email": str(raw.get("email") or "").strip().lower(),
        "email_confirmed_at": raw.get("email_confirmed_at") or raw.get("confirmed_at"),
        "user_metadata": raw.get("user_metadata") if isinstance(raw.get("user_metadata"), dict) else {},
        "app_metadata": raw.get("app_metadata") if isinstance(raw.get("app_metadata"), dict) else {},
        "banned_until": raw.get("banned_until"),
        "created_at": raw.get("created_at"),
    }


def verify_supabase_access_token(access_token: str) -> Optional[Dict[str, Any]]:
    """
    Authoritatively verifies a Supabase Auth user JWT by querying GoTrue /auth/v1/user.
    Returns normalized user info ({id, email, email_confirmed_at, user_metadata, app_metadata})
    or None if the token is invalid/expired/revoked.
    """
    token = (access_token or "").strip()
    if not token or token.count(".") != 2 or not settings.effective_supabase_url:
        return None

    api_key = settings.supabase_anon_key if settings.has_valid_anon_key else settings.effective_supabase_key
    if not api_key:
        return None

    exp = _decode_jwt_exp(token)
    now = time.time()
    if exp is not None and exp <= now:
        return None

    cache_key = hashlib.sha256(token.encode("utf-8")).hexdigest()
    with _TOKEN_CACHE_LOCK:
        cached = _TOKEN_VERIFY_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]

    try:
        _, data = _auth_request(
            "GET",
            "user",
            api_key=api_key,
            bearer_token=token,
            timeout=8.0,
        )
    except SupabaseAuthError as err:
        if err.status_code in (400, 401, 403, 404):
            with _TOKEN_CACHE_LOCK:
                _TOKEN_VERIFY_CACHE.pop(cache_key, None)
            return None
        raise

    if not isinstance(data, dict) or not data.get("id"):
        return None

    normalized = _normalize_auth_user(data)
    ttl_until = now + _TOKEN_CACHE_TTL_SECONDS
    if exp is not None:
        ttl_until = min(ttl_until, exp)

    with _TOKEN_CACHE_LOCK:
        if len(_TOKEN_VERIFY_CACHE) >= _TOKEN_CACHE_MAX_ENTRIES:
            _TOKEN_VERIFY_CACHE.clear()
        _TOKEN_VERIFY_CACHE[cache_key] = (ttl_until, normalized)
    return normalized


def invalidate_cached_token(access_token: str) -> None:
    if not access_token:
        return
    cache_key = hashlib.sha256(access_token.strip().encode("utf-8")).hexdigest()
    with _TOKEN_CACHE_LOCK:
        _TOKEN_VERIFY_CACHE.pop(cache_key, None)


def supabase_sign_in_with_password(email: str, password: str) -> Dict[str, Any]:
    api_key = settings.supabase_anon_key if settings.has_valid_anon_key else settings.effective_supabase_key
    if not api_key:
        raise SupabaseAuthError(503, "SUPABASE_ANON_KEY is not configured.", "supabase_not_configured")
    _, data = _auth_request(
        "POST",
        "token?grant_type=password",
        api_key=api_key,
        payload={"email": email.strip().lower(), "password": password},
        timeout=10.0,
    )
    if not isinstance(data, dict) or not data.get("access_token"):
        raise SupabaseAuthError(401, "Invalid login credentials.", "invalid_credentials")
    return data


def supabase_admin_create_user(
    email: str,
    password: str,
    *,
    name: Optional[str] = None,
    email_confirm: bool = True,
    user_metadata: Optional[Dict[str, Any]] = None,
    app_metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if not is_supabase_admin_auth_configured():
        raise SupabaseAuthError(
            503,
            "SUPABASE_SERVICE_ROLE_KEY is required to provision Supabase Auth accounts from the server.",
            "service_role_missing",
        )
    meta = dict(user_metadata or {})
    if name:
        meta.setdefault("name", name)

    payload: Dict[str, Any] = {
        "email": email.strip().lower(),
        "password": password,
        "email_confirm": email_confirm,
        "user_metadata": meta,
    }
    if app_metadata:
        payload["app_metadata"] = app_metadata

    _, data = _auth_request(
        "POST",
        "admin/users",
        api_key=settings.supabase_service_role_key,
        payload=payload,
        timeout=10.0,
    )
    if not isinstance(data, dict) or not data.get("id"):
        raise SupabaseAuthError(502, "Supabase Auth did not return a user ID when creating the account.")
    return _normalize_auth_user(data)


def supabase_admin_get_user_by_id(auth_user_id: str) -> Optional[Dict[str, Any]]:
    if not auth_user_id or not is_supabase_admin_auth_configured():
        return None
    try:
        _, data = _auth_request(
            "GET",
            f"admin/users/{urllib.parse.quote(auth_user_id.strip())}",
            api_key=settings.supabase_service_role_key,
            timeout=8.0,
        )
        return _normalize_auth_user(data) if isinstance(data, dict) and data.get("id") else None
    except SupabaseAuthError as err:
        if err.status_code == 404:
            return None
        raise


def supabase_admin_update_user(
    auth_user_id: str,
    *,
    password: Optional[str] = None,
    email_confirm: Optional[bool] = None,
    user_metadata: Optional[Dict[str, Any]] = None,
    app_metadata: Optional[Dict[str, Any]] = None,
    ban_duration: Optional[str] = None,
) -> Dict[str, Any]:
    if not is_supabase_admin_auth_configured():
        raise SupabaseAuthError(
            503,
            "SUPABASE_SERVICE_ROLE_KEY is required to update Supabase Auth user credentials.",
            "service_role_missing",
        )
    payload: Dict[str, Any] = {}
    if password is not None:
        payload["password"] = password
    if email_confirm is not None:
        payload["email_confirm"] = email_confirm
    if user_metadata is not None:
        payload["user_metadata"] = user_metadata
    if app_metadata is not None:
        payload["app_metadata"] = app_metadata
    if ban_duration is not None:
        payload["ban_duration"] = ban_duration

    _, data = _auth_request(
        "PUT",
        f"admin/users/{urllib.parse.quote(auth_user_id.strip())}",
        api_key=settings.supabase_service_role_key,
        payload=payload,
        timeout=10.0,
    )
    return _normalize_auth_user(data) if isinstance(data, dict) else {"id": auth_user_id}


def supabase_admin_delete_user(auth_user_id: str) -> None:
    """Used strictly to roll back a newly created Auth user if profile insertion fails."""
    if not auth_user_id or not is_supabase_admin_auth_configured():
        return
    try:
        _auth_request(
            "DELETE",
            f"admin/users/{urllib.parse.quote(auth_user_id.strip())}",
            api_key=settings.supabase_service_role_key,
            timeout=8.0,
        )
    except Exception:
        pass
