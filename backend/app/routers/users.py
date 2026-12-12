"""University-scoped User, Role & Department Scope Management endpoints (no plaintext credentials)."""

from __future__ import annotations

import re
import uuid
from typing import Any, Dict, List, Optional

from app.core.supabase_auth import (
    SupabaseAuthError,
    is_supabase_admin_auth_configured,
    is_supabase_auth_required,
    supabase_admin_delete_user,
    supabase_admin_update_user,
)
from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    assert_institution_access,
    get_institution_meta,
    get_query_param,
    get_user_department_scope,
    insert_public_user_profile,
    invalidate_auth_cache_for_user,
    invalidate_onboarding_cache,
    map_role_to_display_role,
    normalize_system_role,
    parse_json_body,
    provision_supabase_auth_user_for_profile,
    raise_supabase_http_error,
    require_auth_user,
    require_supabase_auth_ready,
    resolve_parent_batches_for_institution,
    safe_select_optional,
    scoped_uni_id,
    update_institution_meta,
    write_audit_log,
)
from app.routers.auth import issue_user_password_token
from database import hash_password, now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["users"])

_MANAGEABLE_ROLES = {
    "university_admin",
    "admin",
    "timetable_manager",
    "department_admin",
    "faculty",
    "br",
    "student",
}


def _validate_target_role(actor_role: str, target_role: str) -> str:
    norm = normalize_system_role(target_role)
    if norm == "super_admin":
        raise HTTPException(
            status_code=403,
            detail={"error": "Super Admin privileges cannot be granted or modified from university user management."},
        )
    if norm not in _MANAGEABLE_ROLES:
        raise HTTPException(
            status_code=400,
            detail={
                "error": (
                    f"Unsupported role '{target_role}'. Allowed roles: university_admin, timetable_manager, "
                    "department_admin, faculty, br, student."
                )
            },
        )
    if actor_role not in ("super_admin", "university_admin", "admin"):
        raise HTTPException(
            status_code=403,
            detail={"error": "Only University Administrators or Super Admins can assign institutional roles."},
        )
    return norm


def _validate_department_ids(
    client: Any,
    uni_id: str,
    department_id: Optional[str],
    department_ids: Optional[List[str]],
) -> List[str]:
    valid_depts = {
        str(d["id"]): d
        for d in safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"}, select="id,name,code")
        if d.get("id")
    }
    collected: List[str] = []
    if department_id and str(department_id).strip():
        collected.append(str(department_id).strip())
    for d in department_ids or []:
        s = str(d or "").strip()
        if s and s not in collected:
            collected.append(s)
    for did in collected:
        if did not in valid_depts:
            raise HTTPException(
                status_code=400,
                detail={"error": f"Selected department '{did}' does not belong to this university."},
            )
    return collected


def _serialize_user_safe(
    client: Any,
    u: Dict[str, Any],
    meta: Dict[str, Any],
    batch_by_id: Dict[str, Dict[str, Any]],
    departments_by_id: Optional[Dict[str, Dict[str, Any]]] = None,
    instructors_by_email: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    norm_role = normalize_system_role(u.get("role"))
    primary_dept, dept_ids, dept_name = get_user_department_scope(
        client,
        u,
        meta=meta,
        departments_by_id=departments_by_id,
        instructors_by_email=instructors_by_email,
    )
    batch = batch_by_id.get(str(u.get("batch_id") or "")) or {}
    br_scopes = meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}
    return {
        "id": u["id"],
        "name": u.get("name") or "",
        "email": u.get("email") or "",
        "role": map_role_to_display_role(norm_role),
        "systemRole": norm_role,
        "institutionId": u.get("institution_id") or "",
        "institution": u.get("institution") or "",
        "departmentId": primary_dept,
        "departmentIds": dept_ids,
        "departmentName": dept_name,
        "batchId": u.get("batch_id"),
        "academicBatchId": br_scopes.get(u["id"]) or batch.get("academic_batch_id") or None,
        "batchCode": batch.get("batch_code") or batch.get("code"),
        "batchName": batch.get("name"),
        "section": u.get("section"),
        "registrationNumber": u.get("registration_number"),
        "gender": u.get("gender"),
        "isActive": bool(u.get("is_active", True)),
        "mustResetPassword": bool(u.get("must_reset_password")),
        "createdAt": u.get("created_at"),
    }


@router.get("/api/users")
def list_institution_users(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "institutionId", get_query_param(request, "universityId", "")))
    role_filter = get_query_param(request, "role", "").strip().lower()
    dept_filter = get_query_param(request, "departmentId", "").strip()
    search = get_query_param(request, "search", "").strip().lower()

    client = require_supabase_client()
    try:
        wave = run_parallel(
            {
                "users": lambda: client.select("users", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc"),
                "meta": lambda: get_institution_meta(client, uni_id),
                "batches": lambda: safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "departments": lambda: safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"}, select="id,name,code"),
                "instructors": lambda: safe_select_optional(client, "instructors", filters={"institution_id": f"eq.{uni_id}"}, select="email,department_id"),
            }
        )
        raw_users = wave["users"]
        meta = wave["meta"]
        batch_by_id = {b["id"]: b for b in wave["batches"] if b.get("id")}
        departments_by_id = {str(d["id"]): d for d in wave["departments"] if d.get("id")}
        instructors_by_email = {
            str(ins.get("email") or "").strip().lower(): ins
            for ins in wave["instructors"]
            if ins.get("email")
        }
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    users_out: List[Dict[str, Any]] = []
    for u in raw_users:
        dto = _serialize_user_safe(
            client,
            u,
            meta,
            batch_by_id,
            departments_by_id=departments_by_id,
            instructors_by_email=instructors_by_email,
        )
        if role_filter and role_filter != "all" and dto["systemRole"] != normalize_system_role(role_filter):
            continue
        if dept_filter and dept_filter != "all":
            if dept_filter != dto.get("departmentId") and dept_filter not in (dto.get("departmentIds") or []):
                continue
        if search:
            hay = f"{dto['name']} {dto['email']} {dto.get('departmentName') or ''} {dto.get('batchCode') or ''}".lower()
            if search not in hay:
                continue
        users_out.append(dto)

    return {"institutionId": uni_id, "users": users_out}


@router.post("/api/users", status_code=201)
async def create_institution_user(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("institutionId") or body.get("universityId") or ""))

    name = str(body.get("name") or "").strip()
    email = str(body.get("email") or "").strip().lower()
    password = str(body.get("password") or "").strip()
    target_role = _validate_target_role(normalize_system_role(auth_user.get("role")), str(body.get("systemRole") or body.get("role") or "faculty"))
    batch_id = str(body.get("batchId") or "").strip() or None
    section = str(body.get("section") or "").strip() or None
    reg_no = str(body.get("registrationNumber") or "").strip().upper() or None
    gender = str(body.get("gender") or body.get("genderRole") or "").strip().lower() or None

    if len(name) < 2 or not email or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        raise HTTPException(status_code=400, detail={"error": "Valid full name and institutional email address are required."})
    if password and len(password) < 6:
        raise HTTPException(status_code=400, detail={"error": "Password must be at least 6 characters long."})

    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        existing = client.select_one("users", filters={"email": f"ilike.{email}"}, select="id")
        if existing:
            raise HTTPException(status_code=409, detail={"error": f"An account with email '{email}' already exists."})

        dept_ids = _validate_department_ids(client, uni_id, body.get("departmentId"), body.get("departmentIds"))
        if target_role == "department_admin" and not dept_ids:
            raise HTTPException(
                status_code=400,
                detail={"error": "A Department Administrator must be assigned to at least one department."},
            )

        resolved_parent_obj: Optional[Dict[str, Any]] = None
        if batch_id or target_role == "br":
            if not batch_id:
                raise HTTPException(status_code=400, detail={"error": "A target parent batch is required for Batch Representative accounts."})
            parent_ctx = resolve_parent_batches_for_institution(client, uni_id)
            if batch_id in parent_ctx["parentById"]:
                resolved_parent_obj = parent_ctx["parentById"][batch_id]
            elif batch_id in parent_ctx["sectionToParentId"]:
                resolved_parent_obj = parent_ctx["parentById"].get(parent_ctx["sectionToParentId"][batch_id])
            if not resolved_parent_obj:
                raise HTTPException(status_code=400, detail={"error": "Selected batch does not belong to this university."})
            if target_role == "br":
                if gender not in ("male", "female"):
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "Batch Representatives must explicitly specify 'male' (Regular BR) or 'female' (Female BR)."},
                    )
                if not resolved_parent_obj.get("primaryBatchRowId"):
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "Selected parent batch must contain at least one section before assigning a BR."},
                    )
                batch_id = str(resolved_parent_obj["primaryBatchRowId"])
                sib_ids = [str(s) for s in (resolved_parent_obj.get("sectionIds") or [batch_id]) if s]
                existing_active_slots = client.select(
                    "br_assignments",
                    filters={
                        "batch_id": f"in.({','.join(sib_ids)})",
                        "gender_role": f"eq.{gender}",
                        "is_active": "eq.true",
                    },
                    select="id,user_id",
                )
                if existing_active_slots and not bool(body.get("replaceExisting")):
                    holder = client.select_one("users", filters={"id": f"eq.{existing_active_slots[0]['user_id']}"}, select="name")
                    holder_name = (holder or {}).get("name") or existing_active_slots[0]["user_id"]
                    role_lbl = "Female BR" if gender == "female" else "Regular BR"
                    raise HTTPException(
                        status_code=409,
                        detail={
                            "error": (
                                f"Batch {resolved_parent_obj['batchCode']} already has an active {role_lbl} ({holder_name}). "
                                "Enable replaceExisting or remove the existing BR first."
                            )
                        },
                    )
            elif not resolved_parent_obj.get("sectionIds"):
                raise HTTPException(status_code=400, detail={"error": "Selected batch has no valid sections."})
            elif batch_id == resolved_parent_obj.get("id"):
                batch_id = str(resolved_parent_obj["primaryBatchRowId"])

        user_id = f"user-{target_role.replace('_', '-')}-{uuid.uuid4().hex[:8]}"
        secret_pw = password or re.sub(r"[^A-Za-z0-9]", "", uuid.uuid4().hex + uuid.uuid4().hex)[:24]
        current_iso = now_iso()

        created_auth_uid = provision_supabase_auth_user_for_profile(
            email=email,
            password=secret_pw,
            name=name,
            user_metadata={"name": name, "institution_id": uni_id},
        )

        user_row: Dict[str, Any] = {
            "id": user_id,
            "name": name,
            "email": email,
            "password_hash": None if created_auth_uid else hash_password(secret_pw),
            "role": target_role,
            "gender": gender if gender in ("male", "female") else None,
            "batch_id": batch_id,
            "registration_number": reg_no,
            "section": section,
            "department_id": dept_ids[0] if dept_ids else None,
            "department_ids": dept_ids,
            "is_active": True,
            "must_reset_password": not bool(password),
            "credential_hint": None,
            "institution": inst["name"],
            "institution_id": uni_id,
            "created_at": current_iso,
        }
        if created_auth_uid:
            user_row["auth_user_id"] = created_auth_uid

        try:
            insert_public_user_profile(client, user_row)
        except Exception:
            if created_auth_uid:
                supabase_admin_delete_user(created_auth_uid)
            raise

        if dept_ids:
            update_institution_meta(
                client,
                uni_id,
                lambda meta: {
                    **meta,
                    "userScopes": {
                        **(meta.get("userScopes") if isinstance(meta.get("userScopes"), dict) else {}),
                        user_id: {"departmentId": dept_ids[0], "departmentIds": dept_ids},
                    },
                },
            )

        if target_role == "br" and batch_id and resolved_parent_obj:
            br_gender = str(gender)
            sib_ids = [str(s) for s in (resolved_parent_obj.get("sectionIds") or [batch_id]) if s]
            client.update(
                "br_assignments",
                {"batch_id": f"in.({','.join(sib_ids)})", "gender_role": f"eq.{br_gender}", "is_active": "eq.true"},
                {"is_active": False},
            )
            assign_row: Dict[str, Any] = {
                "id": f"assign-{uuid.uuid4().hex[:8]}",
                "batch_id": batch_id,
                "user_id": user_id,
                "gender_role": br_gender,
                "is_active": True,
                "assigned_by": auth_user.get("name") or "Administrator",
                "assigned_at": current_iso,
            }
            if getattr(client, "has_column", lambda _t, _c: False)("br_assignments", "academic_batch_id"):
                assign_row["academic_batch_id"] = resolved_parent_obj["id"]
            client.insert("br_assignments", assign_row)
            update_institution_meta(
                client,
                uni_id,
                lambda meta: {
                    **meta,
                    "brBatchScopes": {
                        **(meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}),
                        user_id: resolved_parent_obj["id"],
                    },
                },
            )
        elif target_role == "faculty":
            existing_prof = client.select_one(
                "instructors",
                filters={"institution_id": f"eq.{uni_id}", "email": f"ilike.{email}"},
                select="id",
            )
            if existing_prof:
                client.update(
                    "instructors",
                    {"id": f"eq.{existing_prof['id']}"},
                    {"user_id": user_id, "name": name, **({"department_id": dept_ids[0]} if dept_ids else {})},
                )
            else:
                client.insert(
                    "instructors",
                    {
                        "id": f"inst-fac-{uuid.uuid4().hex[:8]}",
                        "user_id": user_id,
                        "institution_id": uni_id,
                        "department_id": dept_ids[0] if dept_ids else None,
                        "name": name,
                        "email": email,
                        "designation": "Faculty Member",
                        "staff_role": "faculty",
                        "max_weekly_hours": 50,
                        "max_daily_classes": 3,
                        "created_at": current_iso,
                    },
                )

        invite_info = None if password else issue_user_password_token(client, user_row, purpose="invite", ttl_hours=72)
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "create",
            "user",
            user_id,
            f"Provisioned {target_role} account for '{name}' ({email})",
        )

        invalidate_onboarding_cache(uni_id)
        invalidate_auth_cache_for_user(user_id=user_id, auth_uid=created_auth_uid)
        meta = get_institution_meta(client, uni_id)
        batches = safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name")
        batch_by_id = {b["id"]: b for b in batches if b.get("id")}
        created_dto = _serialize_user_safe(client, user_row, meta, batch_by_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Account created for '{name}' ({created_dto['role']}).",
        "user": created_dto,
        "inviteSetup": invite_info,
    }


@router.patch("/api/users/{userId}")
async def update_institution_user(userId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    actor_role = normalize_system_role(auth_user.get("role"))
    client = require_supabase_client()

    try:
        target_user = client.select_one("users", filters={"id": f"eq.{userId}"})
        if not target_user:
            raise HTTPException(status_code=404, detail={"error": "User account not found."})
        assert_institution_access(auth_user, target_user.get("institution_id"))

        target_current_role = normalize_system_role(target_user.get("role"))
        if target_current_role == "super_admin" and actor_role != "super_admin":
            raise HTTPException(status_code=403, detail={"error": "Only Super Admin can modify a Super Admin account."})

        uni_id = str(target_user.get("institution_id") or auth_user.get("institutionId") or "")
        patch: Dict[str, Any] = {}

        if "name" in body and str(body["name"]).strip():
            patch["name"] = str(body["name"]).strip()

        next_role = target_current_role
        if "systemRole" in body or "role" in body:
            req_role_raw = body.get("systemRole") or body.get("role")
            if userId == auth_user.get("userId") and normalize_system_role(req_role_raw) != target_current_role:
                raise HTTPException(status_code=400, detail={"error": "You cannot demote or alter your own administrative role."})
            if target_current_role != "super_admin":
                next_role = _validate_target_role(actor_role, str(req_role_raw))
                patch["role"] = next_role

        if "isActive" in body:
            next_active = bool(body["isActive"])
            if userId == auth_user.get("userId") and not next_active:
                raise HTTPException(status_code=400, detail={"error": "You cannot deactivate your own active session account."})
            patch["is_active"] = next_active
            target_auth_uid = str(target_user.get("auth_user_id") or "").strip()
            if target_auth_uid and is_supabase_auth_required():
                require_supabase_auth_ready(require_admin=True)
                try:
                    supabase_admin_update_user(
                        target_auth_uid,
                        ban_duration="none" if next_active else "876000h",
                    )
                except SupabaseAuthError as err:
                    raise HTTPException(status_code=502, detail={"error": err.message})

        resolved_parent_obj: Optional[Dict[str, Any]] = None
        if "batchId" in body or next_role == "br":
            b_val = str(body.get("batchId") if "batchId" in body else (target_user.get("batch_id") or "")).strip() or None
            if b_val:
                parent_ctx = resolve_parent_batches_for_institution(client, uni_id)
                if b_val in parent_ctx["parentById"]:
                    resolved_parent_obj = parent_ctx["parentById"][b_val]
                    b_val = str(resolved_parent_obj.get("primaryBatchRowId") or "") or None
                elif b_val in parent_ctx["sectionToParentId"]:
                    resolved_parent_obj = parent_ctx["parentById"].get(parent_ctx["sectionToParentId"][b_val])
                if not resolved_parent_obj or not b_val:
                    raise HTTPException(status_code=400, detail={"error": "Selected batch does not belong to this university."})
            elif next_role == "br":
                raise HTTPException(status_code=400, detail={"error": "A parent batch assignment is required for Batch Representatives."})
            if "batchId" in body or (next_role == "br" and b_val != target_user.get("batch_id")):
                patch["batch_id"] = b_val

        if "gender" in body or "genderRole" in body:
            g_raw = str(body.get("gender") or body.get("genderRole") or "").strip().lower()
            if g_raw and g_raw not in ("male", "female"):
                raise HTTPException(status_code=400, detail={"error": "Gender must be 'male' or 'female'."})
            patch["gender"] = g_raw or None

        eff_br_gender = str(patch.get("gender") if "gender" in patch else (target_user.get("gender") or "")).strip().lower()
        if next_role == "br" and eff_br_gender not in ("male", "female"):
            raise HTTPException(
                status_code=400,
                detail={"error": "Batch Representatives must have explicit gender ('male' or 'female')."},
            )

        if "section" in body:
            patch["section"] = str(body.get("section") or "").strip() or None

        dept_updated = "departmentId" in body or "departmentIds" in body or next_role == "department_admin"
        if dept_updated:
            has_explicit_dept = "departmentId" in body or "departmentIds" in body
            if has_explicit_dept:
                dept_ids = _validate_department_ids(client, uni_id, body.get("departmentId"), body.get("departmentIds"))
            else:
                _, dept_ids, _ = get_user_department_scope(client, target_user)
            if next_role == "department_admin" and not dept_ids:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Department Administrators must be assigned to at least one authorized department."},
                )
            patch["department_id"] = dept_ids[0] if dept_ids else None
            patch["department_ids"] = dept_ids
            if uni_id:
                update_institution_meta(
                    client,
                    uni_id,
                    lambda meta: {
                        **meta,
                        "userScopes": {
                            **(meta.get("userScopes") if isinstance(meta.get("userScopes"), dict) else {}),
                            userId: {"departmentId": dept_ids[0] if dept_ids else None, "departmentIds": dept_ids},
                        },
                    },
                )

        reset_link_info = None
        if body.get("issueResetToken"):
            reset_link_info = issue_user_password_token(client, target_user, purpose="reset", ttl_hours=24)
            patch["must_reset_password"] = True
            patch["credential_hint"] = None
        elif body.get("newPassword"):
            new_pw = str(body["newPassword"]).strip()
            if len(new_pw) < 6:
                raise HTTPException(status_code=400, detail={"error": "New password must be at least 6 characters long."})
            target_auth_uid = str(target_user.get("auth_user_id") or "").strip()
            if is_supabase_auth_required():
                require_supabase_auth_ready(require_admin=True)
                if target_auth_uid:
                    try:
                        supabase_admin_update_user(target_auth_uid, password=new_pw, email_confirm=True)
                    except SupabaseAuthError as err:
                        raise HTTPException(status_code=502, detail={"error": err.message})
                else:
                    created_auth_uid = provision_supabase_auth_user_for_profile(
                        email=str(target_user["email"]).strip().lower(),
                        password=new_pw,
                        name=str(target_user.get("name") or ""),
                        user_metadata={"name": str(target_user.get("name") or ""), "institution_id": uni_id},
                    )
                    if created_auth_uid:
                        patch["auth_user_id"] = created_auth_uid
            else:
                patch["password_hash"] = hash_password(new_pw)
            patch["must_reset_password"] = True
            patch["credential_hint"] = None

        if next_role == "br" and resolved_parent_obj and eff_br_gender in ("male", "female"):
            next_active_flag = bool(patch.get("is_active", target_user.get("is_active", True)))
            eff_bid = str(patch.get("batch_id", target_user.get("batch_id") or "") or resolved_parent_obj["primaryBatchRowId"])
            sib_ids = [str(s) for s in (resolved_parent_obj.get("sectionIds") or [eff_bid]) if s]
            if next_active_flag and sib_ids:
                existing_active = client.select(
                    "br_assignments",
                    filters={
                        "batch_id": f"in.({','.join(sib_ids)})",
                        "gender_role": f"eq.{eff_br_gender}",
                        "is_active": "eq.true",
                    },
                    select="id,user_id",
                )
                other_holders = [a for a in existing_active if str(a.get("user_id") or "") != userId]
                if other_holders and not bool(body.get("replaceExisting")):
                    holder = client.select_one("users", filters={"id": f"eq.{other_holders[0]['user_id']}"}, select="name")
                    holder_name = (holder or {}).get("name") or other_holders[0]["user_id"]
                    raise HTTPException(
                        status_code=409,
                        detail={
                            "error": (
                                f"Batch {resolved_parent_obj['batchCode']} already has an active "
                                f"{'Female BR' if eff_br_gender == 'female' else 'Regular BR'} ({holder_name})."
                            )
                        },
                    )
                if patch or body.get("replaceExisting") or target_current_role != "br" or "batchId" in body or "gender" in body or "genderRole" in body or "isActive" in body:
                    client.update("br_assignments", {"user_id": f"eq.{userId}", "is_active": "eq.true"}, {"is_active": False})
                    client.update(
                        "br_assignments",
                        {"batch_id": f"in.({','.join(sib_ids)})", "gender_role": f"eq.{eff_br_gender}", "is_active": "eq.true"},
                        {"is_active": False},
                    )
                    assign_row: Dict[str, Any] = {
                        "id": f"assign-{uuid.uuid4().hex[:8]}",
                        "batch_id": eff_bid,
                        "user_id": userId,
                        "gender_role": eff_br_gender,
                        "is_active": True,
                        "assigned_by": auth_user.get("name") or "Administrator",
                        "assigned_at": now_iso(),
                    }
                    if getattr(client, "has_column", lambda _t, _c: False)("br_assignments", "academic_batch_id"):
                        assign_row["academic_batch_id"] = resolved_parent_obj["id"]
                    client.insert("br_assignments", assign_row)
                    update_institution_meta(
                        client,
                        uni_id,
                        lambda meta: {
                            **meta,
                            "brBatchScopes": {
                                **(meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}),
                                userId: resolved_parent_obj["id"],
                            },
                        },
                    )

        if patch:
            client.update("users", {"id": f"eq.{userId}"}, patch)
            if patch.get("is_active") is False or next_role != "br":
                if target_current_role == "br" or next_role != "br":
                    client.update("br_assignments", {"user_id": f"eq.{userId}", "is_active": "eq.true"}, {"is_active": False})

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "user",
            userId,
            f"Updated account settings/role for '{target_user.get('name')}'",
        )

        invalidate_onboarding_cache(uni_id)
        invalidate_auth_cache_for_user(user_id=userId, auth_uid=str(target_user.get("auth_user_id") or "") or None)
        post_wave = run_parallel(
            {
                "refreshed": lambda: client.select_one("users", filters={"id": f"eq.{userId}"}),
                "meta": lambda: get_institution_meta(client, uni_id) if uni_id else {},
                "batches": lambda: safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name") if uni_id else [],
            }
        )
        refreshed = post_wave["refreshed"] or target_user
        meta = post_wave["meta"]
        batch_by_id = {b["id"]: b for b in post_wave["batches"] if b.get("id")}
        user_dto = _serialize_user_safe(client, refreshed, meta, batch_by_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Updated account for '{user_dto['name']}'.",
        "user": user_dto,
        "resetSetup": reset_link_info,
    }
