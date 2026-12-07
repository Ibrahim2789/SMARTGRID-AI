"""Authentication, Supabase Auth synchronization, registration, university detection, and recovery endpoints."""

from __future__ import annotations

import datetime as dt
import re
import secrets
import time
import uuid
from typing import Any, Dict, Optional

from app.core.config import settings
from app.core.supabase_auth import (
    SupabaseAuthError,
    is_supabase_admin_auth_configured,
    is_supabase_auth_configured,
    is_supabase_auth_required,
    supabase_admin_create_user,
    supabase_admin_update_user,
    supabase_sign_in_with_password,
)
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    get_bearer_token,
    get_query_param,
    get_user_auth_context,
    hash_reset_token,
    insert_public_user_profile,
    is_institution_active,
    map_role_to_display_role,
    normalize_system_role,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    require_supabase_auth_ready,
    require_verified_supabase_user,
    safe_select_optional,
    update_institution_meta,
)
from database import hash_password, now_iso, verify_password
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["auth"])

_PLATFORM_TOKEN_BUCKET = "__platform__"


def issue_user_password_token(
    client: Any,
    user_row: Dict[str, Any],
    purpose: str = "reset",
    ttl_hours: int = 24,
) -> Dict[str, Any]:
    """Generate a single-use password setup/reset token stored as SHA-256 hash with expiry."""
    raw_token = secrets.token_urlsafe(24)
    token_hash = hash_reset_token(raw_token)
    bucket_id = str(user_row.get("institution_id") or "").strip() or _PLATFORM_TOKEN_BUCKET
    now_dt = dt.datetime.now(dt.timezone.utc)
    expires_at = (now_dt + dt.timedelta(hours=max(1, ttl_hours))).isoformat()

    def _mutate(meta: Dict[str, Any]) -> Dict[str, Any]:
        tokens = list(meta.get("authTokens") or []) if isinstance(meta.get("authTokens"), list) else []
        tokens = [
            t
            for t in tokens
            if isinstance(t, dict)
            and str(t.get("expiresAt") or "") > now_dt.isoformat()
            and not (t.get("userId") == user_row["id"] and t.get("purpose") == purpose)
        ]
        tokens.append(
            {
                "tokenHash": token_hash,
                "userId": user_row["id"],
                "email": str(user_row.get("email") or "").lower(),
                "purpose": purpose,
                "expiresAt": expires_at,
                "createdAt": now_dt.isoformat(),
                "usedAt": None,
            }
        )
        meta["authTokens"] = tokens[-100:]
        return meta

    update_institution_meta(client, bucket_id, _mutate)
    return {
        "token": raw_token,
        "expiresAt": expires_at,
        "purpose": purpose,
    }


def _find_and_consume_password_token(client: Any, raw_token: str) -> Optional[Dict[str, Any]]:
    token_hash = hash_reset_token(raw_token.strip())
    now_iso_str = dt.datetime.now(dt.timezone.utc).isoformat()
    try:
        rows = safe_select_optional(client, "institution_data")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    for row in rows:
        inst_id = str(row.get("institution_id") or "")
        payload = row.get("payload")
        if not isinstance(payload, dict):
            continue
        tokens = payload.get("authTokens")
        if not isinstance(tokens, list):
            continue
        for tok in tokens:
            if (
                isinstance(tok, dict)
                and tok.get("tokenHash") == token_hash
                and not tok.get("usedAt")
                and str(tok.get("expiresAt") or "") > now_iso_str
            ):

                def _mark_used(meta: Dict[str, Any]) -> Dict[str, Any]:
                    cur = list(meta.get("authTokens") or [])
                    updated_list = []
                    for item in cur:
                        if isinstance(item, dict) and item.get("tokenHash") == token_hash:
                            item = {**item, "usedAt": now_iso_str}
                        updated_list.append(item)
                    meta["authTokens"] = updated_list
                    return meta

                update_institution_meta(client, inst_id, _mark_used)
                return tok
    return None


def _validate_portal_role_access(actual_role: str, expected_portal_role: Optional[str]) -> None:
    if not expected_portal_role:
        return
    display_actual = map_role_to_display_role(actual_role)
    if expected_portal_role == "admin" and actual_role not in (
        "admin",
        "university_admin",
        "super_admin",
        "timetable_manager",
        "department_admin",
    ):
        raise HTTPException(
            status_code=403,
            detail={
                "error": (
                    f"Access denied: This account is registered as a {display_actual}, not an Administrator. "
                    f"Please use the {display_actual} Login screen."
                )
            },
        )
    if expected_portal_role == "br" and actual_role != "br":
        raise HTTPException(
            status_code=403,
            detail={
                "error": (
                    "Access denied: This account is not a designated Batch Representative (BR) account. "
                    "Only BR accounts issued by the Administrator can sign in here."
                )
            },
        )
    if expected_portal_role == "faculty" and actual_role != "faculty":
        raise HTTPException(
            status_code=403,
            detail={
                "error": (
                    f"Access denied: This account is registered as a {display_actual}, not Faculty. "
                    f"Please use the {display_actual} Login screen."
                )
            },
        )
    if expected_portal_role == "student" and actual_role != "student":
        raise HTTPException(
            status_code=403,
            detail={
                "error": f"This account is a {display_actual} account. Please use the dedicated {display_actual} Login option."
            },
        )


def _assert_user_and_institution_active(client: Any, user_row: Dict[str, Any]) -> None:
    if not user_row.get("is_active", True):
        raise HTTPException(
            status_code=403,
            detail={"error": "This account has been deactivated by the University Administrator."},
        )
    actual_role = normalize_system_role(user_row.get("role"))
    inst_id = str(user_row.get("institution_id") or "").strip()
    if inst_id and actual_role != "super_admin" and not is_institution_active(client, inst_id):
        raise HTTPException(
            status_code=403,
            detail={
                "error": (
                    "This university workspace has been deactivated by the Platform Administrator. "
                    "All university records are preserved until the institution is reactivated."
                )
            },
        )


def _resolve_and_validate_student_inputs(
    client: Any,
    *,
    clean_name: str,
    clean_email: str,
    clean_reg_no: str,
    clean_batch_id: str,
    clean_custom_batch: str,
    clean_section: str,
    requested_inst_id: str,
    create_custom_batch: bool,
) -> Dict[str, Any]:
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail={"error": "Please enter your full name."})
    if not clean_email or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", clean_email):
        raise HTTPException(status_code=400, detail={"error": "Please enter a valid university or student email address."})
    if len(clean_reg_no) < 3:
        raise HTTPException(status_code=400, detail={"error": "Please enter your student registration / roll number."})
    if not clean_batch_id and not clean_custom_batch:
        raise HTTPException(status_code=400, detail={"error": "Please select or enter your academic batch."})
    if not clean_section:
        raise HTTPException(status_code=400, detail={"error": "Please select or enter your class section."})
    if not requested_inst_id:
        raise HTTPException(status_code=400, detail={"error": "Please select a registered university."})

    inst_row = client.select_one(
        "institutions",
        filters={"or": f"(id.eq.{requested_inst_id},code.ilike.{requested_inst_id})"},
    )
    if not inst_row:
        raise HTTPException(status_code=404, detail={"error": "Selected university workspace was not found."})

    resolved_inst_id = inst_row["id"]
    resolved_inst_name = inst_row["name"]
    if not is_institution_active(client, resolved_inst_id, inst_row=inst_row):
        raise HTTPException(
            status_code=403,
            detail={"error": f"{resolved_inst_name} is currently inactive. New student registrations are disabled."},
        )

    existing_email = client.select_one("users", filters={"email": f"ilike.{clean_email}"}, select="id,auth_user_id")
    if existing_email:
        raise HTTPException(
            status_code=409,
            detail={"error": f'An account with email "{clean_email}" is already registered.'},
        )

    existing_reg = client.select_one(
        "users",
        filters={"registration_number": f"ilike.{clean_reg_no}", "institution_id": f"eq.{resolved_inst_id}"},
        select="id",
    )
    if existing_reg:
        raise HTTPException(
            status_code=409,
            detail={
                "error": f'A student with registration/roll number "{clean_reg_no}" is already registered at {resolved_inst_name}.'
            },
        )

    final_batch_id = clean_batch_id
    if (final_batch_id == "__custom__" or not final_batch_id) and clean_custom_batch:
        existing_custom_batch = client.select_one(
            "batches",
            filters={"code": f"ilike.{clean_custom_batch}", "institution_id": f"eq.{resolved_inst_id}"},
            select="id,institution_id,semester",
        )
        if existing_custom_batch:
            final_batch_id = existing_custom_batch["id"]
            batch_row = existing_custom_batch
        elif create_custom_batch:
            slug = re.sub(r"[^a-z0-9]", "-", clean_custom_batch.lower())
            new_batch_id = f"batch-{slug}-{hex(int(time.time() * 1000))[2:]}"
            batch_row = {
                "id": new_batch_id,
                "code": clean_custom_batch,
                "name": f"{clean_custom_batch} Cohort",
                "department_code": "GEN",
                "year": 1,
                "semester": 1,
                "student_count": 60,
                "institution_id": resolved_inst_id,
                "created_at": now_iso(),
            }
            client.insert("batches", batch_row)
            final_batch_id = new_batch_id
        else:
            batch_row = {"id": "__custom__", "semester": 1, "institution_id": resolved_inst_id}
    else:
        batch_row = client.select_one(
            "batches",
            filters={"id": f"eq.{final_batch_id}"},
            select="id,code,name,institution_id,semester",
        )
        if not batch_row:
            raise HTTPException(status_code=400, detail={"error": "Selected academic batch was not found."})
        if batch_row.get("institution_id") and batch_row["institution_id"] != resolved_inst_id:
            raise HTTPException(
                status_code=403,
                detail={"error": "Selected batch does not belong to the chosen university workspace."},
            )

    return {
        "institution_id": resolved_inst_id,
        "institution_name": resolved_inst_name,
        "batch_id": final_batch_id,
        "batch_semester": int(batch_row.get("semester") or 1),
    }


def _create_student_profile_for_auth_user(
    client: Any,
    *,
    auth_user_id: Optional[str],
    clean_email: str,
    payload: Dict[str, Any],
    password_hash: Optional[str],
) -> Dict[str, Any]:
    if auth_user_id:
        existing_by_auth = client.select_one("users", filters={"auth_user_id": f"eq.{auth_user_id}"})
        if existing_by_auth:
            return existing_by_auth

    clean_name = str(payload.get("name") or "").strip()
    clean_reg_no = str(payload.get("registrationNumber") or payload.get("registration_number") or "").strip().upper()
    clean_batch_id = str(payload.get("batchId") or payload.get("batch_id") or "").strip()
    clean_custom_batch = str(payload.get("customBatchCode") or payload.get("custom_batch_code") or "").strip().upper()
    clean_section = str(payload.get("section") or "").strip()
    requested_inst_id = str(payload.get("institutionId") or payload.get("institution_id") or "").strip()

    resolved = _resolve_and_validate_student_inputs(
        client,
        clean_name=clean_name,
        clean_email=clean_email,
        clean_reg_no=clean_reg_no,
        clean_batch_id=clean_batch_id,
        clean_custom_batch=clean_custom_batch,
        clean_section=clean_section,
        requested_inst_id=requested_inst_id,
        create_custom_batch=True,
    )

    new_student_id = f"user-student-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()
    user_row: Dict[str, Any] = {
        "id": new_student_id,
        "name": clean_name,
        "email": clean_email,
        "password_hash": password_hash,
        "role": "student",
        "gender": None,
        "batch_id": resolved["batch_id"],
        "registration_number": clean_reg_no,
        "section": clean_section,
        "is_active": True,
        "must_reset_password": False,
        "credential_hint": None,
        "institution": resolved["institution_name"],
        "institution_id": resolved["institution_id"],
        "created_at": current_iso,
    }
    if auth_user_id:
        user_row["auth_user_id"] = auth_user_id

    insert_public_user_profile(client, user_row)
    client.insert(
        "students",
        {
            "id": f"stu-{uuid.uuid4().hex[:8]}",
            "user_id": new_student_id,
            "institution_id": resolved["institution_id"],
            "batch_id": resolved["batch_id"],
            "registration_number": clean_reg_no,
            "section": clean_section,
            "current_semester": resolved["batch_semester"],
            "created_at": current_iso,
        },
    )
    return user_row


def _create_faculty_profile_for_auth_user(
    client: Any,
    *,
    auth_user_id: Optional[str],
    clean_email: str,
    payload: Dict[str, Any],
    password_hash: Optional[str],
) -> Dict[str, Any]:
    if auth_user_id:
        existing_by_auth = client.select_one("users", filters={"auth_user_id": f"eq.{auth_user_id}"})
        if existing_by_auth:
            return existing_by_auth

    clean_name = str(payload.get("name") or "").strip()
    clean_dept = str(payload.get("department") or "Faculty Member").strip()
    requested_inst_id = str(payload.get("institutionId") or payload.get("institution_id") or "").strip()

    if len(clean_name) < 2:
        raise HTTPException(
            status_code=400,
            detail={"error": "Please enter your full name and academic title (e.g., Dr. Sarah Chen)."},
        )
    if not clean_email or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", clean_email):
        raise HTTPException(status_code=400, detail={"error": "Please enter a valid institutional faculty email address."})
    if not requested_inst_id:
        raise HTTPException(status_code=400, detail={"error": "Please select a registered university."})

    inst_row = client.select_one(
        "institutions",
        filters={"or": f"(id.eq.{requested_inst_id},code.ilike.{requested_inst_id})"},
    )
    if not inst_row:
        raise HTTPException(status_code=404, detail={"error": "Selected university workspace was not found."})
    resolved_inst_id = inst_row["id"]
    resolved_inst_name = inst_row["name"]
    if not is_institution_active(client, resolved_inst_id, inst_row=inst_row):
        raise HTTPException(
            status_code=403,
            detail={"error": f"{resolved_inst_name} is currently inactive. Faculty activation is disabled."},
        )

    existing_user = client.select_one("users", filters={"email": f"ilike.{clean_email}"}, select="id,role,auth_user_id")
    if existing_user:
        if auth_user_id:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": (
                        f'An institutional profile for "{clean_email}" already exists. '
                        "Please sign in with your credentials or ask your administrator to migrate your account."
                    )
                },
            )
        raise HTTPException(
            status_code=409,
            detail={
                "error": f'Email "{clean_email}" is already registered. Please sign in or reset your password.'
            },
        )

    faculty_user_id = f"user-faculty-{uuid.uuid4().hex[:8]}"
    user_row: Dict[str, Any] = {
        "id": faculty_user_id,
        "name": clean_name,
        "email": clean_email,
        "password_hash": password_hash,
        "role": "faculty",
        "gender": None,
        "batch_id": None,
        "registration_number": None,
        "section": clean_dept,
        "is_active": True,
        "must_reset_password": False,
        "credential_hint": None,
        "institution": resolved_inst_name,
        "institution_id": resolved_inst_id,
        "created_at": now_iso(),
    }
    if auth_user_id:
        user_row["auth_user_id"] = auth_user_id

    insert_public_user_profile(client, user_row)

    existing_inst_prof = client.select_one(
        "instructors",
        filters={"institution_id": f"eq.{resolved_inst_id}", "email": f"ilike.{clean_email}"},
        select="id",
    )
    dept_match = client.select_one(
        "departments",
        filters={"institution_id": f"eq.{resolved_inst_id}", "or": f"(code.ilike.{clean_dept},name.ilike.{clean_dept})"},
        select="id",
    )
    if existing_inst_prof:
        client.update(
            "instructors",
            {"id": f"eq.{existing_inst_prof['id']}"},
            {"user_id": faculty_user_id, "name": clean_name},
        )
    else:
        client.insert(
            "instructors",
            {
                "id": f"inst-fac-{uuid.uuid4().hex[:8]}",
                "user_id": faculty_user_id,
                "institution_id": resolved_inst_id,
                "department_id": dept_match["id"] if dept_match else None,
                "name": clean_name,
                "email": clean_email,
                "designation": "Faculty Member",
                "staff_role": "faculty",
                "max_weekly_hours": 14,
                "max_daily_classes": 3,
                "created_at": now_iso(),
            },
        )
    return user_row


@router.get("/api/auth/config")
def get_public_auth_config() -> Dict[str, Any]:
    """Returns ONLY public Supabase Auth URL and anon key (never service_role secrets)."""
    configured = is_supabase_auth_configured()
    return {
        "configured": configured,
        "supabaseUrl": settings.effective_supabase_url if configured else "",
        "supabaseAnonKey": settings.supabase_anon_key if configured else "",
    }


@router.post("/api/auth/validate-registration")
async def validate_registration_preflight(request: Request) -> Dict[str, Any]:
    """
    Validates registration inputs and institutional uniqueness BEFORE creating a Supabase Auth user,
    preventing orphaned auth.users accounts on validation or duplicate-roll-number errors.
    """
    body = await parse_json_body(request)
    reg_type = str(body.get("type") or "student").strip().lower()
    client = require_supabase_client()

    try:
        if reg_type == "student":
            attempted_role = str(body.get("role") or "").strip().lower()
            if attempted_role and attempted_role != "student":
                raise HTTPException(
                    status_code=403,
                    detail={
                        "error": (
                            "Security violation: Public registration is strictly restricted to Student accounts. "
                            "Batch Representative (BR) and Admin accounts cannot be self-registered."
                        )
                    },
                )
            _resolve_and_validate_student_inputs(
                client,
                clean_name=str(body.get("name") or "").strip(),
                clean_email=str(body.get("email") or "").strip().lower(),
                clean_reg_no=str(body.get("registrationNumber") or "").strip().upper(),
                clean_batch_id=str(body.get("batchId") or "").strip(),
                clean_custom_batch=str(body.get("customBatchCode") or "").strip().upper(),
                clean_section=str(body.get("section") or "").strip(),
                requested_inst_id=str(body.get("institutionId") or "").strip(),
                create_custom_batch=False,
            )
            return {"valid": True}

        if reg_type == "faculty":
            clean_name = str(body.get("name") or "").strip()
            clean_email = str(body.get("email") or "").strip().lower()
            requested_inst_id = str(body.get("institutionId") or "").strip()
            if len(clean_name) < 2:
                raise HTTPException(status_code=400, detail={"error": "Please enter your full name and academic title."})
            if not clean_email or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", clean_email):
                raise HTTPException(status_code=400, detail={"error": "Please enter a valid institutional faculty email address."})
            if not requested_inst_id:
                raise HTTPException(status_code=400, detail={"error": "Please select a registered university."})
            inst_row = client.select_one(
                "institutions",
                filters={"or": f"(id.eq.{requested_inst_id},code.ilike.{requested_inst_id})"},
            )
            if not inst_row:
                raise HTTPException(status_code=404, detail={"error": "Selected university workspace was not found."})
            if not is_institution_active(client, inst_row["id"], inst_row=inst_row):
                raise HTTPException(
                    status_code=403,
                    detail={"error": f"{inst_row['name']} is currently inactive. Faculty activation is disabled."},
                )
            existing_user = client.select_one("users", filters={"email": f"ilike.{clean_email}"}, select="id")
            if existing_user:
                raise HTTPException(
                    status_code=409,
                    detail={"error": f'An account with email "{clean_email}" already exists. Sign in or reset your password.'},
                )
            return {"valid": True}

        if reg_type == "university":
            name = str(body.get("name") or "").strip()
            code = str(body.get("code") or "").strip().upper()
            admin_email = str(body.get("adminEmail") or "").strip().lower()
            if not name or not code or not admin_email:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "University name, code, and administrator email are required."},
                )
            if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", admin_email):
                raise HTTPException(status_code=400, detail={"error": "Please enter a valid administrator email address."})
            all_existing_insts = client.select("institutions", select="id,name,code")
            for ex in all_existing_insts:
                if str(ex.get("code") or "").strip().upper() == code:
                    raise HTTPException(
                        status_code=409,
                        detail={"error": f"A university with short code '{code}' is already registered."},
                    )
                if str(ex.get("name") or "").strip().lower() == name.lower():
                    raise HTTPException(
                        status_code=409,
                        detail={"error": f"A university named '{name}' is already registered."},
                    )
            existing_user = client.select_one("users", filters={"email": f"ilike.{admin_email}"}, select="id")
            if existing_user:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": (
                            f"An account with registrar email '{admin_email}' already exists. "
                            "Sign in instead or use a different official email address."
                        )
                    },
                )
            return {"valid": True}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    raise HTTPException(status_code=400, detail={"error": f"Unsupported registration validation type '{reg_type}'."})


@router.get("/api/auth/detect-university")
def detect_university_by_email(request: Request) -> Dict[str, Any]:
    raw_email = get_query_param(request, "email", "").strip().lower()
    if not raw_email or "@" not in raw_email:
        return {"status": "idle"}

    _, domain = raw_email.rsplit("@", 1)
    domain = domain.strip()
    if not domain or "." not in domain or domain.endswith("."):
        return {"status": "idle"}

    personal_domains = {
        "gmail.com",
        "googlemail.com",
        "yahoo.com",
        "yahoo.co.uk",
        "outlook.com",
        "hotmail.com",
        "live.com",
        "icloud.com",
        "me.com",
        "aol.com",
        "protonmail.com",
        "proton.me",
        "zoho.com",
        "yandex.com",
        "mail.com",
    }

    client = require_supabase_client()
    try:
        all_insts = client.select("institutions")
        active_insts = [i for i in all_insts if is_institution_active(client, i["id"], inst_row=i)]
        inst_by_id = {i["id"]: i for i in active_insts}

        exact_user = client.select_one(
            "users",
            filters={"email": f"ilike.{raw_email}"},
            select="institution_id,institution",
        )
        if exact_user and exact_user.get("institution_id"):
            inst = inst_by_id.get(exact_user["institution_id"])
            if inst:
                return {
                    "status": "detected",
                    "domain": domain,
                    "institutionId": exact_user["institution_id"],
                    "institutionName": inst.get("name") or exact_user.get("institution") or "Registered University",
                    "institutionCode": inst.get("code") or "UNI",
                    "campusName": inst.get("campus_name") or "Main Campus",
                }

        if domain in personal_domains:
            return {
                "status": "unsupported",
                "domain": domain,
                "message": f"@{domain} is a personal email provider, not an institutional university domain.",
            }

        domain_user = client.select_one(
            "users",
            filters={"email": f"ilike.*@{domain}"},
            select="institution_id,institution",
        )
        if domain_user and domain_user.get("institution_id"):
            inst = inst_by_id.get(domain_user["institution_id"])
            if inst:
                return {
                    "status": "detected",
                    "domain": domain,
                    "institutionId": domain_user["institution_id"],
                    "institutionName": inst.get("name") or domain_user.get("institution") or "Registered University",
                    "institutionCode": inst.get("code") or "UNI",
                    "campusName": inst.get("campus_name") or "Main Campus",
                }

        domain_prefix = domain.split(".")[0].lower()
        for inst in active_insts:
            code_lower = str(inst.get("code") or "").lower()
            if code_lower and (domain_prefix == code_lower or code_lower in domain_prefix):
                return {
                    "status": "detected",
                    "domain": domain,
                    "institutionId": inst["id"],
                    "institutionName": inst["name"],
                    "institutionCode": inst["code"],
                    "campusName": inst.get("campus_name") or "Main Campus",
                }
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "status": "unrecognized",
        "domain": domain,
        "message": f"No active workspace found for @{domain} in the institutional directory.",
    }


@router.post("/api/auth/forgot-password")
async def request_password_recovery(request: Request) -> Dict[str, Any]:
    body = await parse_json_body(request)
    email = str(body.get("email") or "").strip().lower()
    role = str(body.get("role") or "student").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(
            status_code=400,
            detail={"error": "Please enter a valid institutional email address."},
        )

    current_iso = now_iso()
    client = require_supabase_client()
    try:
        user_row = client.select_one(
            "users",
            filters={"email": f"ilike.{email}"},
            select="id,name,email,role,institution_id,institution,is_active",
        )

        if user_row and user_row.get("is_active", True):
            uni_id = user_row.get("institution_id") or ""
            inst_row = (
                client.select_one("institutions", filters={"id": f"eq.{uni_id}"}, select="name")
                if uni_id
                else None
            )
            uni_name = (inst_row or {}).get("name") or user_row.get("institution") or "your university"

            issue_user_password_token(client, user_row, purpose="recovery", ttl_hours=2)

            if uni_id:
                client.insert(
                    "notifications",
                    {
                        "institution_id": uni_id,
                        "recipient_user_id": None,
                        "recipient_role": "admin",
                        "title": f"Password Recovery Requested ({str(user_row['role']).upper()})",
                        "message": (
                            f"{user_row['name']} ({user_row['email']}) requested a password reset. "
                            "You may issue a reset link from Administration → Users & Roles."
                        ),
                        "notification_type": "preference_reminder",
                        "is_read": False,
                        "created_at": current_iso,
                    },
                )

            if user_row["role"] == "br":
                return {
                    "status": "sent",
                    "accountFound": True,
                    "role": "br",
                    "institutionName": uni_name,
                    "message": (
                        f"Batch Representative accounts are governed by {uni_name}. "
                        "A password reset request has been logged for your University Administrator, "
                        "and if email delivery is enabled, a Supabase Auth reset link has been sent."
                    ),
                }
            return {
                "status": "sent",
                "accountFound": True,
                "role": user_row["role"],
                "institutionName": uni_name,
                "message": (
                    f"Password recovery instructions for {email} have been initiated via {uni_name} identity services, "
                    "and your University Administrator has been notified."
                ),
            }
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "status": "sent",
        "accountFound": False,
        "role": role,
        "message": (
            f"If an active institutional account exists for {email}, recovery instructions have been sent. "
            "Please verify you entered your official university email address."
        ),
    }


@router.post("/api/auth/reset-password")
async def reset_password_with_token(request: Request) -> Dict[str, Any]:
    """Redeem a single-use activation or password-reset token and sync password with Supabase Auth."""
    body = await parse_json_body(request)
    raw_token = str(body.get("token") or "").strip()
    new_password = str(body.get("newPassword") or body.get("password") or "").strip()
    confirm_password = str(body.get("confirmPassword") or new_password).strip()

    if not raw_token:
        raise HTTPException(status_code=400, detail={"error": "A valid reset/activation token is required."})
    if len(new_password) < 6:
        raise HTTPException(status_code=400, detail={"error": "New password must be at least 6 characters long."})
    if new_password != confirm_password:
        raise HTTPException(status_code=400, detail={"error": "Password and Confirm Password do not match."})

    if is_supabase_auth_required():
        require_supabase_auth_ready(require_admin=True)

    client = require_supabase_client()
    token_record = _find_and_consume_password_token(client, raw_token)
    if not token_record:
        raise HTTPException(
            status_code=400,
            detail={"error": "This password setup/reset link is invalid or has expired. Ask your administrator to issue a new link."},
        )

    user_id = str(token_record.get("userId") or "")
    session_payload: Optional[Dict[str, Any]] = None
    external_token: Optional[str] = None
    try:
        user_row = client.select_one("users", filters={"id": f"eq.{user_id}"})
        if not user_row or not user_row.get("is_active", True):
            raise HTTPException(status_code=403, detail={"error": "Account is unavailable or deactivated."})

        inst_id = str(user_row.get("institution_id") or "").strip()
        if inst_id and normalize_system_role(user_row.get("role")) != "super_admin":
            if not is_institution_active(client, inst_id):
                raise HTTPException(
                    status_code=403,
                    detail={"error": "This university has been deactivated. Contact Platform Support."},
                )

        updates: Dict[str, Any] = {
            "credential_hint": None,
            "must_reset_password": False,
            "is_active": True,
        }

        if is_supabase_auth_required():
            require_supabase_auth_ready(require_admin=True)
            auth_uid = str(user_row.get("auth_user_id") or "").strip()
            try:
                if auth_uid:
                    supabase_admin_update_user(auth_uid, password=new_password, email_confirm=True)
                else:
                    # Verified one-time reset token migration for legacy unlinked profile
                    created_auth = supabase_admin_create_user(
                        email=str(user_row["email"]).strip().lower(),
                        password=new_password,
                        name=str(user_row.get("name") or ""),
                        email_confirm=True,
                    )
                    updates["auth_user_id"] = created_auth["id"]
                sign_in_data = supabase_sign_in_with_password(str(user_row["email"]), new_password)
                external_token = str(sign_in_data.get("access_token") or "")
                session_payload = {
                    "access_token": external_token,
                    "refresh_token": str(sign_in_data.get("refresh_token") or ""),
                }
            except SupabaseAuthError as err:
                low_msg = (err.message or "").lower()
                if "already" in low_msg or "exists" in (err.code or "").lower():
                    raise HTTPException(
                        status_code=409,
                        detail={
                            "error": (
                                "A Supabase Auth user already exists for this email without a verified profile link. "
                                "Ask your administrator to resolve the account link."
                            )
                        },
                    )
                raise HTTPException(status_code=502, detail={"error": err.message})
        else:
            updates["password_hash"] = hash_password(new_password)

        client.update("users", {"id": f"eq.{user_id}"}, updates)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    auth_context = get_user_auth_context(user_id, external_token=external_token or None)
    return {
        "message": "Password updated successfully. You are now signed in.",
        "user": auth_context,
        "supabaseSession": session_payload,
    }


@router.get("/api/auth/batches-public")
def get_public_batches(request: Request) -> Dict[str, Any]:
    institution_id = get_query_param(request, "institutionId", "").strip()
    client = require_supabase_client()
    try:
        if institution_id and not is_institution_active(client, institution_id):
            return {"batches": []}
        filters = {"institution_id": f"eq.{institution_id}"} if institution_id else None
        raw = client.select(
            "batches",
            filters=filters,
            select="id,code,name,department_code,year,semester",
            order="year.desc,code.asc",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    rows = [
        {
            "id": r["id"],
            "code": r["code"],
            "name": r["name"],
            "departmentCode": r["department_code"],
            "year": r["year"],
            "semester": r["semester"],
        }
        for r in raw
    ]
    return {"batches": rows}


@router.post("/api/auth/register-student", status_code=201)
async def register_student(request: Request) -> Dict[str, Any]:
    body = await parse_json_body(request)
    attempted_role = str(body.get("role") or "").strip().lower()
    if attempted_role and attempted_role != "student":
        raise HTTPException(
            status_code=403,
            detail={
                "error": (
                    "Security violation: Public registration is strictly restricted to Student accounts. "
                    "Batch Representative (BR) and Admin accounts cannot be self-registered."
                )
            },
        )

    client = require_supabase_client()
    if is_supabase_auth_required():
        require_supabase_auth_ready()
        supa_user, token = require_verified_supabase_user(request)
        try:
            user_row = _create_student_profile_for_auth_user(
                client,
                auth_user_id=supa_user["id"],
                clean_email=supa_user["email"],
                payload=body,
                password_hash=None,
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        auth_context = get_user_auth_context(user_row["id"], external_token=token)
        return {
            "message": "Student account registered.",
            "user": auth_context,
        }

    # Local in-memory fallback when Supabase is not configured
    clean_password = str(body.get("password") or "").strip()
    clean_confirm = str(body.get("confirmPassword") or "").strip()
    if len(clean_password) < 6:
        raise HTTPException(status_code=400, detail={"error": "Password must be at least 6 characters long."})
    if clean_password != clean_confirm:
        raise HTTPException(status_code=400, detail={"error": "Password and Confirm Password do not match."})
    clean_email = str(body.get("email") or "").strip().lower()
    try:
        user_row = _create_student_profile_for_auth_user(
            client,
            auth_user_id=None,
            clean_email=clean_email,
            payload=body,
            password_hash=hash_password(clean_password),
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    auth_context = get_user_auth_context(user_row["id"])
    return {
        "message": "Student account registered.",
        "user": auth_context,
    }


@router.post("/api/auth/activate-faculty", status_code=201)
async def activate_faculty(request: Request) -> Dict[str, Any]:
    body = await parse_json_body(request)
    client = require_supabase_client()

    if is_supabase_auth_required():
        require_supabase_auth_ready()
        supa_user, token = require_verified_supabase_user(request)
        try:
            user_row = _create_faculty_profile_for_auth_user(
                client,
                auth_user_id=supa_user["id"],
                clean_email=supa_user["email"],
                payload=body,
                password_hash=None,
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        auth_context = get_user_auth_context(user_row["id"], external_token=token)
        return {
            "message": "Faculty account activated.",
            "user": auth_context,
        }

    clean_password = str(body.get("password") or "").strip()
    clean_confirm = str(body.get("confirmPassword") or "").strip()
    if len(clean_password) < 6:
        raise HTTPException(status_code=400, detail={"error": "Password must be at least 6 characters long."})
    if clean_password != clean_confirm:
        raise HTTPException(status_code=400, detail={"error": "Password and Confirm Password do not match."})
    clean_email = str(body.get("email") or "").strip().lower()
    try:
        user_row = _create_faculty_profile_for_auth_user(
            client,
            auth_user_id=None,
            clean_email=clean_email,
            payload=body,
            password_hash=hash_password(clean_password),
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    auth_context = get_user_auth_context(user_row["id"])
    return {
        "message": "Faculty account activated.",
        "user": auth_context,
    }


def _sync_or_recover_profile_for_supa_user(
    client: Any,
    supa_user: Dict[str, Any],
    token: str,
    body: Dict[str, Any],
    expected_portal_role: Optional[str] = None,
) -> tuple[Dict[str, Any], bool]:
    auth_uid = supa_user["id"]
    auth_email = supa_user["email"]
    meta = supa_user.get("user_metadata") or {}

    db_user = client.select_one("users", filters={"auth_user_id": f"eq.{auth_uid}"})
    created = False

    if not db_user:
        # Never silently auto-merge existing unlinked profiles solely by email
        unlinked_by_email = client.select_one(
            "users",
            filters={"email": f"ilike.{auth_email}"},
            select="id,auth_user_id",
        )
        if unlinked_by_email:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": (
                        f"An institutional profile for '{auth_email}' already exists without a verified "
                        "Supabase Auth link. Ask your University Administrator to migrate or reset your account."
                    ),
                    "code": "PROFILE_CONFLICT",
                },
            )

        reg_type = str(
            body.get("registrationType") or meta.get("registration_type") or ""
        ).strip().lower()

        if reg_type == "student":
            merged_payload = {
                "name": body.get("name") or meta.get("name") or "",
                "registrationNumber": body.get("registrationNumber") or meta.get("registration_number") or "",
                "batchId": body.get("batchId") or meta.get("batch_id") or "",
                "customBatchCode": body.get("customBatchCode") or meta.get("custom_batch_code") or "",
                "section": body.get("section") or meta.get("section") or "",
                "institutionId": body.get("institutionId") or meta.get("institution_id") or "",
            }
            db_user = _create_student_profile_for_auth_user(
                client,
                auth_user_id=auth_uid,
                clean_email=auth_email,
                payload=merged_payload,
                password_hash=None,
            )
            created = True
        elif reg_type == "faculty":
            merged_payload = {
                "name": body.get("name") or meta.get("name") or "",
                "department": body.get("department") or meta.get("department") or "Faculty Member",
                "institutionId": body.get("institutionId") or meta.get("institution_id") or "",
            }
            db_user = _create_faculty_profile_for_auth_user(
                client,
                auth_user_id=auth_uid,
                clean_email=auth_email,
                payload=merged_payload,
                password_hash=None,
            )
            created = True
        elif reg_type == "university_onboarding":
            from app.routers.institutions import provision_university_for_verified_auth_user

            merged_uni = {
                "name": body.get("universityName") or meta.get("university_name") or "",
                "code": body.get("universityCode") or meta.get("university_code") or "",
                "campusName": body.get("campusName") or meta.get("campus_name") or "Main Campus",
                "adminName": body.get("name") or meta.get("name") or "University Administrator",
            }
            prov = provision_university_for_verified_auth_user(
                client,
                auth_user_id=auth_uid,
                admin_email=auth_email,
                payload=merged_uni,
                password_hash=None,
            )
            db_user = prov["admin_user_row"]
            created = True
        else:
            raise HTTPException(
                status_code=404,
                detail={
                    "error": (
                        "Your Supabase Auth account is verified, but no SmartGrid AI application profile was found. "
                        "Complete your Student or Faculty registration, or contact your Administrator."
                    ),
                    "code": "PROFILE_MISSING",
                    "email": auth_email,
                },
            )

    _assert_user_and_institution_active(client, db_user)
    _validate_portal_role_access(normalize_system_role(db_user.get("role")), expected_portal_role)
    auth_context = get_user_auth_context(db_user["id"], external_token=token)
    if not auth_context:
        raise HTTPException(status_code=500, detail={"error": "Unable to load account context."})
    return auth_context, created


@router.post("/api/auth/sync-profile")
async def sync_authenticated_profile(request: Request) -> Dict[str, Any]:
    """
    Verifies the active Supabase Auth JWT and returns the linked public.users profile,
    recovering missing self-registered profiles without overwriting existing roles or institutional fields.
    """
    if not is_supabase_auth_required():
        auth_user = require_auth_user(request)
        auth_context = get_user_auth_context(auth_user["userId"], external_token=get_bearer_token(request) or None)
        return {"user": auth_context, "synced": True, "created": False}

    require_supabase_auth_ready()
    supa_user, token = require_verified_supabase_user(request)
    body = await parse_json_body(request)
    expected_portal_role = body.get("expectedPortalRole")
    client = require_supabase_client()
    try:
        auth_context, created = _sync_or_recover_profile_for_supa_user(
            client,
            supa_user,
            token,
            body,
            expected_portal_role=expected_portal_role,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"user": auth_context, "synced": True, "created": created}


@router.post("/api/auth/login")
async def login(request: Request) -> Dict[str, Any]:
    body = await parse_json_body(request)
    expected_portal_role = body.get("expectedPortalRole")
    client = require_supabase_client()

    if is_supabase_auth_required():
        require_supabase_auth_ready()
        bearer = get_bearer_token(request)
        supa_user: Optional[Dict[str, Any]] = None
        token = bearer
        if bearer:
            supa_user, token = require_verified_supabase_user(request)
        else:
            email = body.get("email")
            password = body.get("password")
            if not email or not isinstance(email, str) or not password:
                raise HTTPException(status_code=400, detail={"error": "Institutional email and password are required."})
            normalized_email = email.strip().lower()
            try:
                sign_in_data = supabase_sign_in_with_password(normalized_email, str(password))
                token = str(sign_in_data.get("access_token") or "")
                from app.core.supabase_auth import verify_supabase_access_token

                supa_user = verify_supabase_access_token(token)
            except SupabaseAuthError as err:
                # Check if an unlinked legacy profile exists to provide clear migration guidance
                legacy_row = client.select_one(
                    "users",
                    filters={"email": f"ilike.{normalized_email}"},
                    select="id,auth_user_id",
                )
                if legacy_row and not legacy_row.get("auth_user_id"):
                    raise HTTPException(
                        status_code=401,
                        detail={
                            "error": (
                                "This legacy account has not been migrated to Supabase Authentication yet. "
                                "Ask your Administrator to issue a password reset/setup link to migrate it."
                            ),
                            "code": "LEGACY_ACCOUNT_UNLINKED",
                        },
                    )
                low_msg = (err.message or "").lower()
                if "not confirmed" in low_msg:
                    raise HTTPException(
                        status_code=401,
                        detail={"error": "Please confirm your email address before signing in."},
                    )
                raise HTTPException(
                    status_code=401,
                    detail={"error": "Invalid email or password. Please check your credentials."},
                )

        if not supa_user or not token:
            raise HTTPException(status_code=401, detail={"error": "Supabase authentication failed."})

        try:
            auth_context, _ = _sync_or_recover_profile_for_supa_user(
                client,
                supa_user,
                token,
                body,
                expected_portal_role=expected_portal_role,
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        return {"user": auth_context}

    # Local fallback mode (only when external Supabase is not configured)
    email = body.get("email")
    password = body.get("password")
    if not email or not isinstance(email, str):
        raise HTTPException(status_code=400, detail={"error": "Institutional email is required."})

    normalized_email = email.strip().lower()
    try:
        user_row = client.select_one("users", filters={"email": f"ilike.{normalized_email}"})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    if not user_row:
        raise HTTPException(
            status_code=401,
            detail={"error": "No institutional account found for this email address."},
        )

    _assert_user_and_institution_active(client, user_row)
    _validate_portal_role_access(normalize_system_role(user_row.get("role")), expected_portal_role)

    if not password or not verify_password(str(password), user_row.get("password_hash") or ""):
        raise HTTPException(
            status_code=401,
            detail={"error": "Invalid email or password. Please check your credentials."},
        )

    auth_context = get_user_auth_context(user_row["id"])
    if not auth_context:
        raise HTTPException(status_code=500, detail={"error": "Unable to load account context."})

    return {"user": auth_context}


@router.get("/api/auth/me")
def get_me(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    token = get_bearer_token(request) if is_supabase_auth_required() else None
    auth_context = get_user_auth_context(auth_user["userId"], external_token=token)
    if not auth_context:
        raise HTTPException(status_code=404, detail={"error": "User not found."})
    return {"user": auth_context}


@router.patch("/api/auth/profile")
async def update_profile(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    body = await parse_json_body(request)
    clean_name = str(body.get("name") or "").strip()
    section = body.get("section")
    new_password = str(body.get("newPassword") or "").strip()

    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail={"error": "Name must be at least 2 characters long."})

    updates: Dict[str, Any] = {"name": clean_name}
    if section:
        updates["section"] = str(section).strip()

    client = require_supabase_client()
    if new_password:
        if len(new_password) < 6:
            raise HTTPException(
                status_code=400,
                detail={"error": "New password must be at least 6 characters long."},
            )
        if is_supabase_auth_required():
            require_supabase_auth_ready()
            auth_uid = str(auth_user.get("authUserId") or "").strip()
            if not auth_uid:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": (
                            "Your account is not linked to Supabase Authentication yet. "
                            "Ask your Administrator to migrate your account."
                        ),
                        "code": "LEGACY_ACCOUNT_UNLINKED",
                    },
                )
            if is_supabase_admin_auth_configured():
                try:
                    supabase_admin_update_user(auth_uid, password=new_password)
                except SupabaseAuthError as err:
                    low_msg = (err.message or "").lower()
                    low_code = (err.code or "").lower()
                    if (
                        "same_password" not in low_code
                        and "different from" not in low_msg
                        and "same password" not in low_msg
                    ):
                        raise HTTPException(status_code=502, detail={"error": err.message})
            updates["credential_hint"] = None
            updates["must_reset_password"] = False
        else:
            updates["password_hash"] = hash_password(new_password)
            updates["credential_hint"] = None
            updates["must_reset_password"] = False

    try:
        client.update("users", {"id": f"eq.{auth_user['userId']}"}, updates)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    token = get_bearer_token(request) if is_supabase_auth_required() else None
    updated = get_user_auth_context(auth_user["userId"], external_token=token)
    return {
        "message": "Account profile updated.",
        "user": updated,
    }
