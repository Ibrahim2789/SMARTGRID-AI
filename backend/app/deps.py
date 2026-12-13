"""
Shared request parsing, Supabase HTTP error translation, authentication/RBAC guards,
voting enrichment, and optimization catalog loading helpers for SmartGrid AI routers.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import uuid
from collections import defaultdict
from typing import Any, Callable, Dict, List, NoReturn, Optional, Set, Tuple

from app.core.config import settings
from app.core.supabase_auth import (
    SupabaseAuthError,
    assert_supabase_auth_ready,
    is_supabase_admin_auth_configured,
    is_supabase_auth_configured,
    is_supabase_auth_required,
    supabase_admin_create_user,
    verify_supabase_access_token,
)
from app.database.http_pool import CACHE_MISS, TTLCache, run_parallel, submit_background
from app.database.supabase import SupabaseQueryError, require_supabase_client
from database import now_iso, sign_auth_token, verify_auth_token
from fastapi_compat import HTTPException, Request

SUPER_ADMIN_ROLES: List[str] = ["super_admin"]
ADMIN_ROLES: List[str] = ["admin", "university_admin", "super_admin"]
CATALOG_MANAGER_ROLES: List[str] = ["admin", "university_admin", "super_admin", "timetable_manager"]
DEPARTMENT_SCOPED_MANAGER_ROLES: List[str] = [
    "admin",
    "university_admin",
    "super_admin",
    "timetable_manager",
    "department_admin",
]
FACULTY_ROLES: List[str] = ["faculty"]

ONBOARDING_STAGES: List[Dict[str, str]] = [
    {"key": "institutional_info", "label": "Institutional Information"},
    {"key": "university_admin", "label": "University Administrator Assignment"},
    {"key": "academic_structure", "label": "Academic Structure & Timings"},
    {"key": "departments", "label": "Department Configuration"},
    {"key": "programs_cohorts", "label": "Programs & Cohorts"},
    {"key": "rooms_labs", "label": "Rooms & Laboratories"},
    {"key": "academic_terms", "label": "Academic Terms"},
    {"key": "staff_faculty", "label": "Staff & Faculty Setup"},
    {"key": "course_catalog", "label": "Course Catalog Setup"},
    {"key": "readiness_review", "label": "Initial Readiness Review"},
]

SYSTEM_META_KEYS: Set[str] = {"institutionStatus", "onboardingState", "userScopes", "authTokens"}

_PLACEHOLDER_TERM_IDS = {"term-default", "term-default-1", "term-spring-2026"}
_PLACEHOLDER_BUILDING_IDS = {"bld-main"}


def normalize_system_role(role: Optional[str]) -> str:
    clean = str(role or "student").strip().lower().replace("-", "_").replace(" ", "_")
    if clean in ("instructor", "faculty", "teacher"):
        return "faculty"
    if clean in ("department_admin", "dept_admin", "hod", "chair"):
        return "department_admin"
    if clean in ("university_admin", "uni_admin"):
        return "university_admin"
    if clean in ("super_admin", "superadmin"):
        return "super_admin"
    if clean in ("timetable_manager", "scheduler"):
        return "timetable_manager"
    if clean in ("registrar", "admin"):
        return "admin"
    return clean or "student"


def sanitize_term_id(raw_term_id: Any, valid_term_ids: Optional[Set[str]] = None) -> Optional[str]:
    val = str(raw_term_id or "").strip()
    if not val:
        return None
    if valid_term_ids is not None:
        return val if val in valid_term_ids else None
    if val.lower() in _PLACEHOLDER_TERM_IDS:
        return None
    return val


def sanitize_building_id(
    raw_building_id: Any,
    institution_id: str = "",
    valid_building_ids: Optional[Set[str]] = None,
) -> Optional[str]:
    val = str(raw_building_id or "").strip()
    if not val or val.lower() in _PLACEHOLDER_BUILDING_IDS:
        return None
    if institution_id and val == f"bld-{institution_id}":
        return None
    if valid_building_ids is not None:
        return val if val in valid_building_ids else None
    return val


def strip_synthetic_session_suffix(session_id: Any) -> str:
    return re.sub(r"(?:__(?:m\d+|syn_\d+)|_m\d+)$", "", str(session_id or "").strip())


def _canonical_course_credit_split(course: Dict[str, Any]) -> Tuple[str, int, int]:
    raw_ct = str(course.get("course_type") or course.get("courseType") or "").strip().lower()
    is_ext = raw_ct in ("extended_lecture", "extended lecture", "extended", "ext_lecture")
    lec_cr_raw = course.get("lecture_credit_hours") if course.get("lecture_credit_hours") is not None else course.get("lectureCredits")
    lab_cr_raw = course.get("lab_credit_hours") if course.get("lab_credit_hours") is not None else course.get("labCredits")
    lec_h_raw = int(course.get("lecture_hours_per_week") or course.get("lectureHours") or 0)
    lab_h_raw = int(course.get("lab_hours_per_week") or course.get("labHours") or 0)
    cr_total = int(course.get("credit_hours") or course.get("creditHours") or 0)

    if is_ext:
        lec_cr = max(
            1,
            int(lec_cr_raw)
            if (lec_cr_raw is not None and int(lec_cr_raw) > 0)
            else (cr_total or (round(lec_h_raw / 3) if lec_h_raw > 0 else 1)),
        )
        return "extended_lecture", lec_cr, 0

    if lab_cr_raw is not None:
        lab_cr = max(0, int(lab_cr_raw))
    elif raw_ct == "lab":
        lab_cr = max(1, cr_total or (round(lab_h_raw / 3) if lab_h_raw > 0 else 1))
    elif lab_h_raw > 0:
        lab_cr = max(1, round(lab_h_raw / 3))
    elif raw_ct == "lecture_lab":
        lab_cr = 1
    else:
        lab_cr = 0

    if raw_ct == "lab" and lec_cr_raw is None:
        lec_cr = 0
    elif lec_cr_raw is not None:
        lec_cr = max(0, int(lec_cr_raw))
    elif cr_total > 0:
        lec_cr = max(0, cr_total - lab_cr)
    elif lec_h_raw > 0:
        lec_cr = lec_h_raw
    else:
        lec_cr = 0

    if lec_cr == 0 and lab_cr == 0:
        cr = max(1, cr_total or 3)
        if raw_ct == "lab":
            lab_cr = cr
        else:
            lec_cr = cr

    if raw_ct in ("lecture", "lab", "lecture_lab"):
        ctype = raw_ct
    elif lec_cr > 0 and lab_cr > 0:
        ctype = "lecture_lab"
    elif lab_cr > 0:
        ctype = "lab"
    else:
        ctype = "lecture"
    return ctype, lec_cr, lab_cr


def deduplicate_extended_lecture_sessions(
    sessions_rows: List[Dict[str, Any]],
    course_by_id: Dict[str, Dict[str, Any]],
    elective_groups_by_id: Optional[Dict[str, Dict[str, Any]]] = None,
    default_batch_id: str = "",
) -> List[Dict[str, Any]]:
    """Collapse stale duplicate/legacy course_sessions rows for extended_lecture and standard lecture/lab courses in memory."""
    if not sessions_rows:
        return []
    from app.optimization.constraints import normalize_base_section_code

    eg_map = elective_groups_by_id or {}
    buckets: Dict[Tuple[str, str, str, str, str], List[Dict[str, Any]]] = defaultdict(list)
    bucket_order: List[Tuple[str, Optional[Tuple[str, str, str, str, str]], Optional[Dict[str, Any]]]] = []
    seen_buckets: Set[Tuple[str, str, str, str, str]] = set()

    for s in sessions_rows:
        cid = str(s.get("course_id") or "")
        c = course_by_id.get(cid)
        if not c:
            bucket_order.append(("raw", None, s))
            continue

        ctype, lec_cr, lab_cr = _canonical_course_credit_split(c)
        s_eg_id = str(s.get("elective_group_id") or "").strip() or None
        eg_obj = eg_map.get(s_eg_id) if s_eg_id else None
        s_batch_id = f"eg::{s_eg_id}" if s_eg_id else str(s.get("batch_id") or default_batch_id)
        s_sec_code = str((eg_obj or {}).get("group_code") or s.get("section_code") or "A")
        base_sec = normalize_base_section_code(s_sec_code)
        s_term_id = str(s.get("term_id") or (eg_obj or {}).get("term_id") or "").strip()

        raw_comp = str(s.get("component_type") or "").strip().lower()
        raw_stype = str(s.get("session_type") or "").strip().lower()
        if ctype == "extended_lecture":
            comp_group = "extended_lecture"
        elif raw_comp == "lab" or raw_stype == "lab":
            if ctype == "lecture" and lab_cr == 0:
                continue
            comp_group = "lab"
        elif raw_comp == "tutorial" or "tutorial" in raw_stype:
            comp_group = "tutorial"
        else:
            if ctype == "lab" and lec_cr == 0:
                # Legacy lab row stored with lecture/Theory session_type -> treat as lab bucket
                comp_group = "lab"
            else:
                comp_group = "lecture"

        bkey = (s_term_id, cid, s_batch_id, base_sec, comp_group)
        buckets[bkey].append(s)
        if bkey not in seen_buckets:
            seen_buckets.add(bkey)
            bucket_order.append(("bucket", bkey, None))

    resolved_buckets: Dict[Tuple[str, str, str, str, str], List[Dict[str, Any]]] = {}
    for bkey, rows in buckets.items():
        cid = bkey[1]
        comp_group = bkey[4]
        c = course_by_id.get(cid) or {}
        ctype, lec_cr, lab_cr = _canonical_course_credit_split(c)

        if comp_group == "extended_lecture":
            expected_credits = max(1, lec_cr)
            expected_mins = expected_credits * 180
            non_lab = [
                r
                for r in rows
                if str(r.get("component_type") or "").lower() != "lab"
                and str(r.get("session_type") or "").lower() != "lab"
            ]
            pool = non_lab if non_lab else list(rows)
            if len(pool) > 1:
                total_mins = sum(
                    max(1, int(r.get("sessions_per_week") or 1)) * max(30, int(r.get("duration_minutes") or 180))
                    for r in pool
                )
                if total_mins > expected_mins:
                    def _pref_key_ext(r: Dict[str, Any]) -> Tuple[int, int, int, str, str]:
                        comp = str(r.get("component_type") or "").lower()
                        stype = str(r.get("session_type") or "").lower()
                        is_ext = 1 if (comp == "extended_lecture" or "extended" in stype) else 0
                        has_inst = 1 if str(r.get("instructor_id") or "").strip() else 0
                        has_slot = 1 if (r.get("assigned_day") and r.get("assigned_start_time")) else 0
                        ts = str(r.get("updated_at") or r.get("created_at") or "")
                        return (is_ext, has_inst, has_slot, ts, str(r.get("id") or ""))

                    best = dict(max(pool, key=_pref_key_ext))
                    best["merged_source_session_ids"] = [str(r.get("id")) for r in rows if r.get("id")]
                    if not str(best.get("instructor_id") or "").strip():
                        fallback_inst = next(
                            (str(r.get("instructor_id") or "").strip() for r in rows if str(r.get("instructor_id") or "").strip()),
                            "",
                        )
                        if fallback_inst:
                            best["instructor_id"] = fallback_inst
                    pool = [best]

            normalized_pool: List[Dict[str, Any]] = []
            for r in pool:
                nr = dict(r)
                nr["session_type"] = "Extended Lecture"
                nr["component_type"] = "extended_lecture"
                nr["required_room_type"] = "lecture"
                nr["lab_engineer_id"] = None
                nr["assigned_lab_id"] = None
                dur = int(nr.get("duration_minutes") or 0)
                spw = int(nr.get("sessions_per_week") or 0)
                if dur < 120 or dur > 240 or spw <= 0 or (len(pool) == 1 and spw * dur != expected_mins):
                    nr["duration_minutes"] = 180
                    nr["sessions_per_week"] = expected_credits
                    nr["span_slots"] = 3
                    nr["is_atomic_session"] = False
                else:
                    nr["span_slots"] = max(3, int(nr.get("span_slots") or 3))
                normalized_pool.append(nr)
            resolved_buckets[bkey] = normalized_pool
            continue

        is_lab = comp_group == "lab"
        is_tutorial = comp_group == "tutorial"
        exp_cr = max(1, lab_cr if is_lab else (max(int(r.get("sessions_per_week") or 1) for r in rows) if is_tutorial else lec_cr))
        unit_dur = 180 if is_lab else 50
        expected_mins = exp_cr * unit_dur
        pool = list(rows)
        if len(pool) > 1:
            total_periods = sum(max(1, int(r.get("sessions_per_week") or 1)) for r in pool)
            total_mins = sum(
                max(1, int(r.get("sessions_per_week") or 1)) * max(30, int(r.get("duration_minutes") or unit_dur))
                for r in pool
            )
            exceeds = (total_mins > expected_mins) if is_lab else (total_periods > exp_cr or total_mins > expected_mins + 15)
            if exceeds:
                def _pref_key_std(r: Dict[str, Any]) -> Tuple[int, int, int, int, int, str, str]:
                    comp = str(r.get("component_type") or "").lower()
                    is_canon = 1 if comp == comp_group else 0
                    spw = int(r.get("sessions_per_week") or 0)
                    exact_spw = 1 if spw == exp_cr else 0
                    has_primary = 1 if (
                        str(r.get("lab_engineer_id") or "").strip()
                        if is_lab
                        else str(r.get("instructor_id") or "").strip()
                    ) else 0
                    has_any = 1 if (str(r.get("instructor_id") or "").strip() or str(r.get("lab_engineer_id") or "").strip()) else 0
                    has_slot = 1 if (r.get("assigned_day") and r.get("assigned_start_time")) else 0
                    ts = str(r.get("updated_at") or r.get("created_at") or "")
                    return (is_canon, has_primary, has_any, exact_spw, has_slot, ts, str(r.get("id") or ""))

                best = dict(max(pool, key=_pref_key_std))
                best["merged_source_session_ids"] = [str(r.get("id")) for r in rows if r.get("id")]
                if not str(best.get("instructor_id") or "").strip():
                    fallback_inst = next(
                        (str(r.get("instructor_id") or "").strip() for r in rows if str(r.get("instructor_id") or "").strip()),
                        "",
                    )
                    if fallback_inst:
                        best["instructor_id"] = fallback_inst
                if is_lab:
                    if not str(best.get("lab_engineer_id") or "").strip():
                        fallback_eng = next(
                            (str(r.get("lab_engineer_id") or "").strip() for r in rows if str(r.get("lab_engineer_id") or "").strip()),
                            "",
                        )
                        if fallback_eng:
                            best["lab_engineer_id"] = fallback_eng
                    if not str(best.get("assigned_lab_id") or "").strip():
                        fallback_lab = next(
                            (str(r.get("assigned_lab_id") or "").strip() for r in rows if str(r.get("assigned_lab_id") or "").strip()),
                            "",
                        )
                        if fallback_lab:
                            best["assigned_lab_id"] = fallback_lab
                pool = [best]

        normalized_std: List[Dict[str, Any]] = []
        for r in pool:
            nr = dict(r)
            if comp_group == "lecture" and not is_lab and lec_cr > 0 and len(pool) == 1:
                nr["sessions_per_week"] = lec_cr
                raw_d = int(nr.get("duration_minutes") or 50)
                if raw_d < 30 or raw_d > 65:
                    nr["duration_minutes"] = 50
                nr["is_atomic_session"] = False
            normalized_std.append(nr)
        resolved_buckets[bkey] = normalized_std

    output: List[Dict[str, Any]] = []
    for kind, bkey, raw_row in bucket_order:
        if kind == "raw" and raw_row is not None:
            output.append(raw_row)
        elif kind == "bucket" and bkey is not None:
            output.extend(resolved_buckets.get(bkey, []))
    return output


def scoped_uni_id(auth_user: Dict[str, Any], requested_uni_id: str = "") -> str:
    user_inst = str(auth_user.get("institutionId") or "").strip()
    role = normalize_system_role(auth_user.get("role"))
    req = str(requested_uni_id or "").strip()
    if req and role != "super_admin" and user_inst and req != user_inst:
        raise HTTPException(
            status_code=403,
            detail={"error": "Access denied: Cross-institution data access is prohibited."},
        )
    target = req or user_inst
    if not target:
        raise HTTPException(status_code=400, detail={"error": "University / institution context is required."})
    return target


def assert_institution_access(auth_user: Dict[str, Any], record_inst_id: Optional[str]) -> None:
    role = normalize_system_role(auth_user.get("role"))
    if role == "super_admin":
        return
    user_inst = str(auth_user.get("institutionId") or "").strip()
    rec_inst = str(record_inst_id or "").strip()
    if rec_inst and user_inst and rec_inst != user_inst:
        raise HTTPException(
            status_code=403,
            detail={"error": "Access denied: Resource belongs to another university."},
        )


def is_department_admin(auth_user: Dict[str, Any]) -> bool:
    return normalize_system_role(auth_user.get("role")) == "department_admin"


def get_authorized_department_ids(auth_user: Dict[str, Any]) -> List[str]:
    depts: List[str] = []
    primary = str(auth_user.get("departmentId") or "").strip()
    if primary:
        depts.append(primary)
    for item in auth_user.get("departmentIds") or []:
        s = str(item or "").strip()
        if s and s not in depts:
            depts.append(s)
    return depts


def assert_department_access(
    auth_user: Dict[str, Any],
    target_department_id: Optional[str],
    resource_label: str = "resource",
) -> None:
    if not is_department_admin(auth_user):
        return
    authorized = set(get_authorized_department_ids(auth_user))
    if not authorized:
        raise HTTPException(
            status_code=403,
            detail={"error": "Your Department Administrator account is not assigned to any authorized department."},
        )
    target = str(target_department_id or "").strip()
    if not target or target not in authorized:
        raise HTTPException(
            status_code=403,
            detail={
                "error": f"Access denied: Department Administrators can only manage {resource_label} within their authorized department."
            },
        )


def enforce_department_scope_on_generation(
    auth_user: Dict[str, Any],
    scope_body: Optional[Dict[str, Any]],
    client: Any = None,
    uni_id: str = "",
) -> Dict[str, Any]:
    body = dict(scope_body or {})
    if not is_department_admin(auth_user):
        return body

    authorized = get_authorized_department_ids(auth_user)
    if not authorized:
        raise HTTPException(
            status_code=403,
            detail={"error": "Your Department Administrator account has no assigned department scope."},
        )

    scope_in = dict(body.get("scope") or {}) if isinstance(body.get("scope"), dict) else {}
    req_mode = str(scope_in.get("mode") or body.get("mode") or "").strip().lower()
    req_dept = str(scope_in.get("departmentId") or body.get("departmentId") or "").strip()
    if req_mode == "whole_university":
        raise HTTPException(
            status_code=403,
            detail={"error": "Department Administrators cannot run Whole-University scheduling."},
        )
    if req_dept and req_dept != "all" and req_dept not in authorized:
        raise HTTPException(
            status_code=403,
            detail={"error": "Access denied: Cannot schedule or validate resources outside your assigned department."},
        )

    target_dept_id = req_dept if (req_dept and req_dept in authorized) else authorized[0]

    # Verify any custom batchIds belong to authorized department
    req_batch_ids = scope_in.get("batchIds") or body.get("batchIds") or []
    if req_batch_ids and client is not None and uni_id:
        fetched = run_parallel(
            {
                "depts": lambda: safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"}),
                "progs": lambda: safe_select_optional(client, "academic_programs", filters={"institution_id": f"eq.{uni_id}"}),
                "batches": lambda: safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"}),
            }
        )
        db_depts = fetched["depts"]
        db_progs = fetched["progs"]
        db_batches = fetched["batches"]
        batch_map = {str(b.get("id")): b for b in db_batches if b.get("id")}
        for bid in req_batch_ids:
            b_row = batch_map.get(str(bid))
            if not b_row or resolve_batch_department_id(b_row, db_depts, db_progs) != target_dept_id:
                raise HTTPException(
                    status_code=403,
                    detail={"error": f"Access denied: Batch '{bid}' is outside your assigned department."},
                )

    scope_in["mode"] = "department_wise"
    scope_in["departmentId"] = target_dept_id
    body["scope"] = scope_in
    body["departmentId"] = target_dept_id
    return body


def is_missing_table_error(err: SupabaseQueryError) -> bool:
    msg = (err.message or "").lower()
    return (
        err.status_code == 404
        or "pgrst205" in msg
        or "could not find the table" in msg
        or "does not exist" in msg
    )


def safe_select_optional(
    client: Any,
    table: str,
    filters: Optional[Dict[str, str]] = None,
    select: str = "*",
    order: Optional[str] = None,
    limit: Optional[int] = None,
) -> List[Dict[str, Any]]:
    try:
        if limit is not None:
            return client.select(table, filters=filters, select=select, order=order, limit=limit)
        return client.select(table, filters=filters, select=select, order=order)
    except SupabaseQueryError as err:
        if is_missing_table_error(err):
            return []
        raise


def safe_insert_optional(
    client: Any,
    table: str,
    rows: Any,
    upsert: bool = False,
    on_conflict: Optional[str] = None,
) -> List[Dict[str, Any]]:
    try:
        return client.insert(table, rows, upsert=upsert, on_conflict=on_conflict)
    except SupabaseQueryError as err:
        if is_missing_table_error(err):
            return []
        raise


def safe_delete_optional(
    client: Any,
    table: str,
    filters: Dict[str, str],
) -> None:
    try:
        client.delete(table, filters)
    except SupabaseQueryError as err:
        if is_missing_table_error(err):
            return
        raise


_INST_META_CACHE = TTLCache(default_ttl=20.0, max_entries=512)
_INST_ROW_CACHE = TTLCache(default_ttl=15.0, max_entries=512)
_ONBOARDING_CACHE = TTLCache(default_ttl=20.0, max_entries=512)
_AUTH_CTX_CACHE = TTLCache(default_ttl=10.0, max_entries=1024)


def invalidate_onboarding_cache(institution_id: Optional[str] = None) -> None:
    if institution_id:
        _ONBOARDING_CACHE.invalidate(f"ob:{institution_id}")
    else:
        _ONBOARDING_CACHE.clear()


def invalidate_institution_cache(institution_id: Optional[str] = None) -> None:
    if institution_id:
        _INST_META_CACHE.invalidate(f"meta:{institution_id}")
        _INST_ROW_CACHE.invalidate(f"inst:{institution_id}")
        _ONBOARDING_CACHE.invalidate(f"ob:{institution_id}")
        _AUTH_CTX_CACHE.invalidate_prefix(f"u_inst:{institution_id}:")
        # Fallback for entries stored under u:<key> associated with any institution
        _AUTH_CTX_CACHE.clear()
    else:
        _INST_META_CACHE.clear()
        _INST_ROW_CACHE.clear()
        _ONBOARDING_CACHE.clear()
        _AUTH_CTX_CACHE.clear()


def invalidate_auth_cache_for_user(user_id: Optional[str] = None, auth_uid: Optional[str] = None) -> None:
    if auth_uid:
        _AUTH_CTX_CACHE.invalidate(f"uid:{auth_uid}")
    if user_id:
        _AUTH_CTX_CACHE.invalidate(f"uid:{user_id}")
    if not auth_uid and not user_id:
        _AUTH_CTX_CACHE.clear()


def get_institution_row_cached(client: Any, institution_id: str) -> Optional[Dict[str, Any]]:
    if not institution_id or client is None:
        return None
    cache_key = f"inst:{institution_id}"
    cached = _INST_ROW_CACHE.get(cache_key)
    if cached is not CACHE_MISS:
        return dict(cached) if isinstance(cached, dict) else None
    try:
        row = client.select_one("institutions", filters={"id": f"eq.{institution_id}"})
    except SupabaseQueryError:
        row = None
    _INST_ROW_CACHE.set(cache_key, row)
    return dict(row) if isinstance(row, dict) else None


def write_audit_log(
    client: Any,
    institution_id: str,
    auth_user: Dict[str, Any],
    action: str,
    entity_type: str,
    entity_id: str,
    summary: str,
    previous_value: Optional[str] = None,
    new_value: Optional[str] = None,
) -> None:
    if not institution_id or client is None:
        return
    row = {
        "id": f"aud-{uuid.uuid4().hex[:10]}",
        "institution_id": institution_id,
        "user_id": auth_user.get("userId"),
        "user_name": auth_user.get("name") or "Administrator",
        "action": action,
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "summary": summary,
        "previous_value": previous_value,
        "new_value": new_value,
        "created_at": now_iso(),
    }
    submit_background(safe_insert_optional, client, "audit_logs", row)


def safe_json_loads(raw: Any, default: Any) -> Any:
    if isinstance(raw, (list, dict)):
        return raw
    if not raw or not isinstance(raw, str):
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def hash_reset_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def get_institution_meta(client: Any, institution_id: str, *, use_cache: bool = True) -> Dict[str, Any]:
    if not institution_id or client is None:
        return {}
    cache_key = f"meta:{institution_id}"
    if use_cache:
        cached = _INST_META_CACHE.get(cache_key)
        if cached is not CACHE_MISS:
            return dict(cached)
    try:
        row = client.select_one("institution_data", filters={"institution_id": f"eq.{institution_id}"})
        payload = (row or {}).get("payload")
        if isinstance(payload, dict):
            result = dict(payload)
        else:
            parsed = safe_json_loads(payload, {})
            result = dict(parsed) if isinstance(parsed, dict) else {}
        _INST_META_CACHE.set(cache_key, result)
        return dict(result)
    except SupabaseQueryError:
        return {}


def update_institution_meta(
    client: Any,
    institution_id: str,
    mutator: Callable[[Dict[str, Any]], Dict[str, Any]],
) -> Dict[str, Any]:
    current = get_institution_meta(client, institution_id, use_cache=False)
    updated = mutator(dict(current))
    safe_insert_optional(
        client,
        "institution_data",
        {
            "institution_id": institution_id,
            "payload": updated,
            "updated_at": now_iso(),
        },
        upsert=True,
        on_conflict="institution_id",
    )
    _INST_META_CACHE.set(f"meta:{institution_id}", dict(updated))
    invalidate_onboarding_cache(institution_id)
    return updated


def is_institution_active(
    client: Any,
    institution_id: str,
    inst_row: Optional[Dict[str, Any]] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> bool:
    if not institution_id:
        return True
    row = inst_row if inst_row is not None else get_institution_row_cached(client, institution_id)
    if row and row.get("is_active") is not None:
        return bool(row.get("is_active"))
    m = meta if meta is not None else get_institution_meta(client, institution_id)
    status_obj = m.get("institutionStatus") if isinstance(m.get("institutionStatus"), dict) else {}
    if "isActive" in status_obj:
        return bool(status_obj["isActive"])
    return True


def compute_onboarding_status(
    client: Any,
    institution_id: str,
    inst_row: Optional[Dict[str, Any]] = None,
    meta: Optional[Dict[str, Any]] = None,
    preloaded: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    use_cache: bool = True,
) -> Dict[str, Any]:
    """Evaluate persisted 10-stage university onboarding readiness from real DB state."""
    if institution_id and use_cache and preloaded is None:
        cached = _ONBOARDING_CACHE.get(f"ob:{institution_id}")
        if cached is not CACHE_MISS:
            return dict(cached)

    preload = preloaded or {}
    parallel_tasks: Dict[str, Callable[[], Any]] = {}
    if inst_row is None and client is not None and institution_id:
        parallel_tasks["inst_row"] = lambda: get_institution_row_cached(client, institution_id)
    if meta is None and client is not None and institution_id:
        parallel_tasks["meta"] = lambda: get_institution_meta(client, institution_id)

    table_selects = {
        "departments": ("departments", "id"),
        "academic_programs": ("academic_programs", "id"),
        "batches": ("batches", "id"),
        "classrooms": ("classrooms", "id"),
        "laboratories": ("laboratories", "id"),
        "semesters": ("semesters", "id,status,is_active"),
        "instructors": ("instructors", "id"),
        "courses": ("courses", "id"),
        "users": ("users", "id,role,is_active"),
    }
    for key, (tbl, sel) in table_selects.items():
        if key not in preload:
            parallel_tasks[key] = (
                lambda t=tbl, s=sel: safe_select_optional(client, t, filters={"institution_id": f"eq.{institution_id}"}, select=s)
            )

    fetched = run_parallel(parallel_tasks) if parallel_tasks else {}
    row = (inst_row if inst_row is not None else fetched.get("inst_row")) or {}
    m = meta if meta is not None else (fetched.get("meta") or {})
    ob_meta = dict(m.get("onboardingState") or {}) if isinstance(m.get("onboardingState"), dict) else {}

    depts = preload["departments"] if "departments" in preload else fetched.get("departments", [])
    progs = preload["academic_programs"] if "academic_programs" in preload else fetched.get("academic_programs", [])
    batches = preload["batches"] if "batches" in preload else fetched.get("batches", [])
    rooms = preload["classrooms"] if "classrooms" in preload else fetched.get("classrooms", [])
    labs = preload["laboratories"] if "laboratories" in preload else fetched.get("laboratories", [])
    sems = preload["semesters"] if "semesters" in preload else fetched.get("semesters", [])
    instructors = preload["instructors"] if "instructors" in preload else fetched.get("instructors", [])
    courses = preload["courses"] if "courses" in preload else fetched.get("courses", [])
    users = preload["users"] if "users" in preload else fetched.get("users", [])

    admin_users = [
        u for u in users
        if normalize_system_role(u.get("role")) in ("admin", "university_admin", "super_admin")
        and bool(u.get("is_active", True))
    ]
    active_terms = [
        s for s in sems
        if s.get("status") == "active" or bool(s.get("is_active"))
    ]

    day_start = str(row.get("day_start_time") or "09:00")
    day_end = str(row.get("day_end_time") or "17:00")
    period_len = int(row.get("period_length_minutes") or 50)
    working_days_raw = row.get("working_days") or "Mon,Tue,Wed,Thu,Fri"
    working_days = [d.strip() for d in str(working_days_raw).split(",") if d.strip()] if not isinstance(working_days_raw, list) else working_days_raw
    structure_explicit = bool(ob_meta.get("academicStructureConfigured")) or bool(
        row.get("day_start_time") and row.get("day_end_time") and len(working_days) >= 1 and 20 <= period_len <= 180 and day_start < day_end
    )

    stage_checks = {
        "institutional_info": {
            "complete": bool(str(row.get("name") or "").strip() and str(row.get("code") or "").strip()),
            "missing": ([] if str(row.get("name") or "").strip() and str(row.get("code") or "").strip() else ["University name and code are required."]),
        },
        "university_admin": {
            "complete": len(admin_users) >= 1,
            "missing": ([] if len(admin_users) >= 1 else ["At least one active University Administrator account is required."]),
        },
        "academic_structure": {
            "complete": structure_explicit and day_start < day_end and len(working_days) >= 1,
            "missing": ([] if (structure_explicit and day_start < day_end and len(working_days) >= 1) else ["Configure working days, start/end hours, and period duration."]),
        },
        "departments": {
            "complete": len(depts) >= 1,
            "missing": ([] if len(depts) >= 1 else ["Add at least one academic department."]),
        },
        "programs_cohorts": {
            "complete": len(batches) >= 1,
            "missing": (
                []
                if len(batches) >= 1
                else ["Add at least one program/cohort batch."]
            ),
        },
        "rooms_labs": {
            "complete": (len(rooms) + len(labs)) >= 1,
            "missing": ([] if (len(rooms) + len(labs)) >= 1 else ["Add at least one lecture room or laboratory."]),
        },
        "academic_terms": {
            "complete": len(sems) >= 1 and (len(active_terms) >= 1 or bool(ob_meta.get("termsReviewed"))),
            "missing": ([] if len(sems) >= 1 else ["Configure at least one active academic term/semester."]),
        },
        "staff_faculty": {
            "complete": len(instructors) >= 1,
            "missing": ([] if len(instructors) >= 1 else ["Add at least one faculty instructor or lab engineer."]),
        },
        "course_catalog": {
            "complete": len(courses) >= 1,
            "missing": ([] if len(courses) >= 1 else ["Add at least one course to the catalog."]),
        },
    }

    all_prereqs_ready = all(v["complete"] for v in stage_checks.values())

    # Legacy compatibility: pre-existing active operational universities without an explicit
    # incomplete onboardingState flag remain scheduling-ready if baseline data exists.
    explicit_flag = ob_meta.get("completed")
    if row.get("onboarding_completed") is not None:
        is_completed = bool(row.get("onboarding_completed")) and all_prereqs_ready
    elif explicit_flag is False:
        is_completed = False
    elif explicit_flag is True:
        is_completed = all_prereqs_ready
    else:
        is_completed = (
            len(depts) >= 1
            and len(batches) >= 1
            and (len(rooms) + len(labs)) >= 1
            and len(courses) >= 1
            and len(admin_users) >= 1
        )

    stage_checks["readiness_review"] = {
        "complete": bool(is_completed and all_prereqs_ready),
        "missing": ([] if (is_completed and all_prereqs_ready) else ["Complete all prerequisite stages and confirm Readiness Review."]),
    }

    steps_out: List[Dict[str, Any]] = []
    completed_count = 0
    first_incomplete_idx = len(ONBOARDING_STAGES) - 1
    found_incomplete = False
    for idx, st in enumerate(ONBOARDING_STAGES):
        chk = stage_checks[st["key"]]
        if chk["complete"]:
            completed_count += 1
        elif not found_incomplete:
            first_incomplete_idx = idx
            found_incomplete = True
        steps_out.append(
            {
                "index": idx + 1,
                "key": st["key"],
                "label": st["label"],
                "complete": chk["complete"],
                "missing": chk["missing"],
            }
        )

    saved_step = int(ob_meta.get("currentStep") or (first_incomplete_idx + 1))
    current_step = max(1, min(len(ONBOARDING_STAGES), saved_step))
    missing_items = [msg for st in steps_out for msg in st["missing"] if st["key"] != "readiness_review"]

    result = {
        "institutionId": institution_id,
        "completed": bool(is_completed),
        "readyToComplete": all_prereqs_ready,
        "currentStep": current_step,
        "completedStepsCount": completed_count,
        "totalSteps": len(ONBOARDING_STAGES),
        "steps": steps_out,
        "missingRequirements": missing_items,
        "counts": {
            "admins": len(admin_users),
            "departments": len(depts),
            "programs": len(progs),
            "batches": len(batches),
            "rooms": len(rooms),
            "labs": len(labs),
            "terms": len(sems),
            "instructors": len(instructors),
            "courses": len(courses),
        },
        "updatedAt": ob_meta.get("updatedAt"),
        "completedAt": ob_meta.get("completedAt"),
    }
    if institution_id:
        _ONBOARDING_CACHE.set(f"ob:{institution_id}", result)
    return result


def require_scheduling_ready_institution(client: Any, institution_id: str) -> Dict[str, Any]:
    if not institution_id:
        raise HTTPException(status_code=400, detail={"error": "Institution context is required."})
    fetched = run_parallel(
        {
            "inst": lambda: get_institution_row_cached(client, institution_id),
            "meta": lambda: get_institution_meta(client, institution_id),
        }
    )
    inst_row = fetched["inst"]
    if not inst_row:
        raise HTTPException(status_code=404, detail={"error": "University not found."})
    meta = fetched["meta"]
    if not is_institution_active(client, institution_id, inst_row=inst_row, meta=meta):
        raise HTTPException(
            status_code=403,
            detail={"error": "This university is currently deactivated. Operational scheduling is disabled until reactivated."},
        )
    ob = compute_onboarding_status(client, institution_id, inst_row=inst_row, meta=meta)
    if not ob["completed"]:
        raise HTTPException(
            status_code=422,
            detail={
                "error": (
                    "University onboarding is incomplete. Finish all required setup steps and complete the "
                    "Initial Readiness Review before running timetable generation or publishing."
                ),
                "onboarding": ob,
            },
        )
    return ob


def get_user_department_scope(
    client: Any,
    user_row: Dict[str, Any],
    meta: Optional[Dict[str, Any]] = None,
    departments_by_id: Optional[Dict[str, Dict[str, Any]]] = None,
    instructors_by_email: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Tuple[Optional[str], List[str], Optional[str]]:
    inst_id = str(user_row.get("institution_id") or "").strip()
    m = meta if meta is not None else (get_institution_meta(client, inst_id) if inst_id else {})
    user_scopes = (m.get("userScopes") or {}) if isinstance(m.get("userScopes"), dict) else {}
    scoped_rec = user_scopes.get(str(user_row.get("id") or "")) if isinstance(user_scopes, dict) else {}
    if not isinstance(scoped_rec, dict):
        scoped_rec = {}

    dept_ids: List[str] = []
    primary = str(user_row.get("department_id") or scoped_rec.get("departmentId") or "").strip()
    if primary:
        dept_ids.append(primary)
    raw_list = user_row.get("department_ids") or scoped_rec.get("departmentIds") or []
    if isinstance(raw_list, list):
        for item in raw_list:
            s = str(item or "").strip()
            if s and s not in dept_ids:
                dept_ids.append(s)

    email_key = str(user_row.get("email") or "").strip().lower()
    if not dept_ids and inst_id and email_key:
        if instructors_by_email is not None:
            inst_match = instructors_by_email.get(email_key)
        elif client is not None:
            inst_match = client.select_one(
                "instructors",
                filters={"institution_id": f"eq.{inst_id}", "email": f"ilike.{email_key}"},
                select="department_id",
            )
        else:
            inst_match = None
        if inst_match and inst_match.get("department_id"):
            did = str(inst_match["department_id"]).strip()
            if did:
                dept_ids.append(did)

    primary_id = dept_ids[0] if dept_ids else None
    dept_name = None
    if primary_id and inst_id:
        if departments_by_id is not None:
            d_row = departments_by_id.get(primary_id)
        elif client is not None:
            d_row = client.select_one(
                "departments",
                filters={"id": f"eq.{primary_id}", "institution_id": f"eq.{inst_id}"},
                select="name,code",
            )
        else:
            d_row = None
        if d_row:
            dept_name = f"{d_row.get('name') or ''} ({d_row.get('code') or ''})".strip()
    return primary_id, dept_ids, dept_name


def raise_supabase_http_error(err: SupabaseQueryError) -> NoReturn:
    from app.core.config import settings

    msg = err.message or "Supabase database operation failed."
    low = msg.lower()
    if err.status_code in (401, 403) and (
        "row-level security" in low
        or "permission denied" in low
        or "invalid api key" in low
        or "jwt" in low
        or not settings.has_valid_service_role_key
    ):
        if not settings.has_valid_service_role_key:
            detail_msg = (
                "Supabase database operation blocked: SUPABASE_SERVICE_ROLE_KEY is missing or still set to a placeholder "
                "in environment secrets. Set your real Supabase service_role secret key and refresh."
            )
        else:
            detail_msg = (
                f"Supabase rejected this database operation ({msg}). "
                "Verify SUPABASE_SERVICE_ROLE_KEY matches this Supabase project and schema permissions are granted."
            )
        raise HTTPException(
            status_code=503,
            detail={"error": detail_msg},
        )
    status = err.status_code if 400 <= err.status_code < 600 else 500
    raise HTTPException(status_code=status, detail={"error": msg})


def map_role_to_display_role(role: str) -> str:
    norm = normalize_system_role(role)
    if norm == "super_admin":
        return "Super Admin"
    if norm == "university_admin":
        return "University Admin"
    if norm == "department_admin":
        return "Department Admin"
    if norm in ("admin", "timetable_manager"):
        return "Registrar"
    if norm == "br":
        return "BR"
    if norm == "student":
        return "Student"
    if norm == "faculty":
        return "Faculty"
    return "Student"


async def parse_json_body(request: Request) -> Dict[str, Any]:
    try:
        data = await request.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def get_header(request: Request, key: str) -> str:
    headers = getattr(request, "headers", {}) or {}
    if hasattr(headers, "get"):
        val = headers.get(key) or headers.get(key.lower())
        if val:
            return str(val)
    return ""


def get_query_param(request: Request, key: str, default: str = "") -> str:
    qp = getattr(request, "query_params", {}) or {}
    if hasattr(qp, "get"):
        val = qp.get(key)
        if val is not None:
            return str(val)
    return default


def get_bearer_token(request: Request) -> str:
    auth_header = get_header(request, "authorization")
    if not auth_header or not auth_header.startswith("Bearer "):
        return ""
    return auth_header[7:].strip()


def require_supabase_auth_ready(require_admin: bool = False) -> None:
    try:
        assert_supabase_auth_ready(require_admin=require_admin)
    except SupabaseAuthError as err:
        raise HTTPException(status_code=503, detail={"error": err.message})


def require_verified_supabase_user(request: Request) -> Tuple[Dict[str, Any], str]:
    require_supabase_auth_ready()
    token = get_bearer_token(request)
    if not token:
        raise HTTPException(
            status_code=401,
            detail={"error": "Supabase Auth access token is required. Please sign in or sign up again."},
        )
    try:
        supa_user = verify_supabase_access_token(token)
    except SupabaseAuthError as err:
        raise HTTPException(status_code=503, detail={"error": err.message})
    if not supa_user or not supa_user.get("id"):
        raise HTTPException(
            status_code=401,
            detail={"error": "Invalid or expired Supabase Auth session. Please sign in again."},
        )
    return supa_user, token


def insert_public_user_profile(client: Any, user_row: Dict[str, Any]) -> None:
    try:
        client.insert("users", user_row)
    except SupabaseQueryError as err:
        msg = (err.message or "").lower()
        if "password_hash" in msg and ("not-null" in msg or "null value" in msg):
            fallback_row = {**user_row, "password_hash": "supabase_auth_managed"}
            client.insert("users", fallback_row)
            return
        raise


def provision_supabase_auth_user_for_profile(
    email: str,
    password: str,
    name: str,
    user_metadata: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    if is_supabase_admin_auth_configured():
        try:
            created = supabase_admin_create_user(
                email=email,
                password=password,
                name=name,
                email_confirm=True,
                user_metadata=user_metadata,
            )
            return created["id"]
        except SupabaseAuthError as err:
            low_msg = (err.message or "").lower()
            low_code = (err.code or "").lower()
            if (
                err.status_code == 422
                or "already" in low_msg
                or "exists" in low_code
                or "email_exists" in low_code
            ):
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": f"An account with email '{email}' already exists in Supabase Authentication."
                    },
                )
            status = err.status_code if 400 <= err.status_code < 500 else 502
            raise HTTPException(status_code=status, detail={"error": err.message})
    if is_supabase_auth_required():
        raise HTTPException(
            status_code=503,
            detail={
                "error": (
                    "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to provision Supabase Auth users "
                    "from the server. Configure both secrets in environment settings."
                )
            },
        )
    return None


def _build_user_auth_context_from_row(
    client: Any,
    user: Dict[str, Any],
    external_token: Optional[str] = None,
) -> Dict[str, Any]:
    inst_id = str(user.get("institution_id") or "").strip()

    tasks: Dict[str, Callable[[], Any]] = {}
    if user.get("batch_id"):
        tasks["user_batch"] = lambda: client.select_one(
            "batches",
            filters={"id": f"eq.{user['batch_id']}"},
            select="id,code,name,department_code",
        )
    if user.get("role") == "br":
        tasks["br_row"] = lambda: client.select_one(
            "br_assignments",
            filters={"user_id": f"eq.{user['id']}", "is_active": "eq.true"},
            select="id,batch_id,gender_role",
        )
    if inst_id:
        tasks["inst_row"] = lambda: get_institution_row_cached(client, inst_id)
        tasks["meta"] = lambda: get_institution_meta(client, inst_id)

    fetched = run_parallel(tasks) if tasks else {}
    batch_map: Dict[str, Dict[str, Any]] = {}
    b_row = fetched.get("user_batch")
    if b_row:
        batch_map[b_row["id"]] = b_row

    br_assignment: Optional[Dict[str, Any]] = None
    br_row = fetched.get("br_row")
    if br_row:
        if br_row["batch_id"] not in batch_map:
            b_row2 = client.select_one(
                "batches",
                filters={"id": f"eq.{br_row['batch_id']}"},
                select="id,code,name,department_code",
            )
            if b_row2:
                batch_map[b_row2["id"]] = b_row2
        b_info = batch_map.get(br_row["batch_id"], {})
        br_assignment = {
            **br_row,
            "batch_code": b_info.get("code"),
            "batch_name": b_info.get("name"),
            "department_code": b_info.get("department_code"),
        }

    user_batch = batch_map.get(user.get("batch_id") or "", {})
    effective_batch_id = br_assignment["batch_id"] if br_assignment else user.get("batch_id")
    effective_batch_code = br_assignment["batch_code"] if br_assignment else user_batch.get("code")
    effective_batch_name = br_assignment["batch_name"] if br_assignment else user_batch.get("name")
    effective_br_gender = br_assignment["gender_role"] if br_assignment else None

    inst_row = fetched.get("inst_row")
    meta = fetched.get("meta") or {}
    inst_active = is_institution_active(client, inst_id, inst_row=inst_row, meta=meta) if inst_id else True
    post_tasks: Dict[str, Callable[[], Any]] = {
        "scope": lambda: get_user_department_scope(client, user, meta=meta),
    }
    if inst_id:
        post_tasks["ob"] = lambda: compute_onboarding_status(client, inst_id, inst_row=inst_row, meta=meta)
    post = run_parallel(post_tasks)
    ob_status = post.get("ob", {"completed": True})
    primary_dept_id, dept_ids, dept_name = post["scope"]

    parent_ctx = None
    if inst_id and effective_batch_id:
        parent_ctx = resolve_parent_batches_for_institution(client, inst_id, meta=meta)
    resolved_ab_id = ""
    resolved_ab_name = effective_batch_name
    resolved_sections: List[Dict[str, Any]] = []
    if parent_ctx and effective_batch_id:
        p_id = parent_ctx["sectionToParentId"].get(str(effective_batch_id))
        if not p_id and canonical_role == "br":
            br_scopes = meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}
            p_id = str(br_scopes.get(user["id"]) or "")
        if not p_id and str(effective_batch_id) in parent_ctx["parentById"]:
            p_id = str(effective_batch_id)
        if p_id and p_id in parent_ctx["parentById"]:
            p_obj = parent_ctx["parentById"][p_id]
            resolved_ab_id = p_id
            effective_batch_code = p_obj.get("batchCode") or effective_batch_code
            resolved_ab_name = p_obj.get("name") or effective_batch_name
            effective_batch_name = resolved_ab_name
            resolved_sections = [
                {"id": s["id"], "code": s["code"], "section": s["section"], "name": s["name"]}
                for s in (p_obj.get("sections") or [])
            ]

    canonical_role = normalize_system_role(user.get("role"))
    if external_token:
        token = external_token
    elif is_supabase_auth_required():
        token = ""
    else:
        token = sign_auth_token(
            {
                "userId": user["id"],
                "authUserId": user.get("auth_user_id"),
                "email": user["email"],
                "name": user["name"],
                "role": canonical_role,
                "institutionId": inst_id,
                "departmentId": primary_dept_id,
                "departmentIds": dept_ids,
                "batchId": effective_batch_id,
                "academicBatchId": resolved_ab_id or None,
                "brGenderRole": effective_br_gender,
            }
        )

    return {
        "id": user["id"],
        "authUserId": user.get("auth_user_id") or None,
        "name": user["name"],
        "email": user["email"],
        "role": map_role_to_display_role(canonical_role),
        "systemRole": canonical_role,
        "institution": (inst_row or {}).get("name") or user.get("institution") or "",
        "institutionId": inst_id,
        "institutionActive": inst_active,
        "onboardingCompleted": bool(ob_status.get("completed", True)),
        "departmentId": primary_dept_id,
        "departmentIds": dept_ids,
        "departmentName": dept_name,
        "batchId": effective_batch_id,
        "academicBatchId": resolved_ab_id or None,
        "batchCode": effective_batch_code,
        "batchName": effective_batch_name,
        "batchSections": resolved_sections,
        "brGenderRole": effective_br_gender,
        "gender": user.get("gender") or None,
        "registrationNumber": user.get("registration_number") or None,
        "section": user.get("section") or None,
        "isActive": bool(user.get("is_active")),
        "mustResetPassword": bool(user.get("must_reset_password")),
        "token": token,
    }


def get_user_auth_context(
    user_id: str,
    external_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    client = require_supabase_client()
    try:
        user = client.select_one("users", filters={"id": f"eq.{user_id}"})
        if not user:
            return None
        return _build_user_auth_context_from_row(client, user, external_token=external_token)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)


def get_user_auth_context_by_auth_uid(
    auth_user_id: str,
    external_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if not auth_user_id:
        return None
    client = require_supabase_client()
    try:
        user = client.select_one("users", filters={"auth_user_id": f"eq.{auth_user_id}"})
        if not user:
            return None
        return _build_user_auth_context_from_row(client, user, external_token=external_token)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)


def require_auth_user(request: Request, allowed_roles: Optional[List[str]] = None) -> Dict[str, Any]:
    token = get_bearer_token(request)
    if not token:
        raise HTTPException(status_code=401, detail={"error": "Authentication required. Please sign in."})

    client = require_supabase_client()
    payload: Dict[str, Any]
    db_user: Optional[Dict[str, Any]] = None
    cache_uid_key = ""

    if is_supabase_auth_required():
        require_supabase_auth_ready()
        try:
            supa_user = verify_supabase_access_token(token)
        except SupabaseAuthError as err:
            raise HTTPException(status_code=503, detail={"error": err.message})

        if not supa_user or not supa_user.get("id"):
            raise HTTPException(
                status_code=401,
                detail={"error": "Invalid or expired authentication session. Please sign in again."},
            )

        auth_uid = supa_user["id"]
        cache_uid_key = f"uid:{auth_uid}"
        cached_ctx = _AUTH_CTX_CACHE.get(cache_uid_key)
        if cached_ctx is not CACHE_MISS:
            payload = dict(cached_ctx)
            inst_id = str(payload.get("institutionId") or "").strip()
            if inst_id and payload.get("role") != "super_admin":
                if not is_institution_active(client, inst_id):
                    raise HTTPException(
                        status_code=403,
                        detail={
                            "error": "This university has been deactivated by the Platform Administrator. Access is temporarily suspended."
                        },
                    )
            normalized_allowed = {normalize_system_role(r) for r in (allowed_roles or [])}
            if normalized_allowed and payload["role"] not in normalized_allowed:
                raise HTTPException(
                    status_code=403,
                    detail={
                        "error": f"Access denied. Required role: {' or '.join(allowed_roles)}. Your current role is {payload['role']}."
                    },
                )
            return payload

        try:
            db_user = client.select_one("users", filters={"auth_user_id": f"eq.{auth_uid}"})
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

        if not db_user:
            raise HTTPException(
                status_code=404,
                detail={
                    "error": "Your Supabase Auth account does not have a synced SmartGrid AI application profile yet.",
                    "code": "PROFILE_MISSING",
                },
            )
        payload = {
            "userId": db_user["id"],
            "authUserId": auth_uid,
            "email": db_user.get("email") or supa_user.get("email") or "",
        }
    else:
        verified = verify_auth_token(token)
        if not verified:
            raise HTTPException(status_code=401, detail={"error": "Invalid or expired authentication session."})
        payload = verified
        uid = str(payload.get("userId") or "")
        cache_uid_key = f"uid:{uid}" if uid else ""
        if cache_uid_key:
            cached_ctx = _AUTH_CTX_CACHE.get(cache_uid_key)
            if cached_ctx is not CACHE_MISS:
                out_payload = dict(cached_ctx)
                inst_id = str(out_payload.get("institutionId") or "").strip()
                if inst_id and out_payload.get("role") != "super_admin":
                    if not is_institution_active(client, inst_id):
                        raise HTTPException(
                            status_code=403,
                            detail={
                                "error": "This university has been deactivated by the Platform Administrator. Access is temporarily suspended."
                            },
                        )
                normalized_allowed = {normalize_system_role(r) for r in (allowed_roles or [])}
                if normalized_allowed and out_payload["role"] not in normalized_allowed:
                    raise HTTPException(
                        status_code=403,
                        detail={
                            "error": f"Access denied. Required role: {' or '.join(allowed_roles)}. Your current role is {out_payload['role']}."
                        },
                    )
                return out_payload
        try:
            db_user = client.select_one("users", filters={"id": f"eq.{uid}"})
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

    try:
        if not db_user or not db_user.get("is_active"):
            raise HTTPException(
                status_code=403,
                detail={"error": "Your account has been deactivated by the Administrator. Please contact the Registrar."},
            )

        canonical_role = normalize_system_role(db_user.get("role"))
        inst_id = str(db_user.get("institution_id") or payload.get("institutionId") or "").strip()

        ctx_tasks: Dict[str, Callable[[], Any]] = {}
        if inst_id:
            ctx_tasks["meta"] = lambda: get_institution_meta(client, inst_id)
            if canonical_role != "super_admin":
                ctx_tasks["inst_row"] = lambda: get_institution_row_cached(client, inst_id)
        if canonical_role == "br":
            ctx_tasks["br_assign"] = lambda: client.select_one(
                "br_assignments",
                filters={"user_id": f"eq.{db_user['id']}", "is_active": "eq.true"},
                select="batch_id,gender_role",
            )
        ctx_fetched = run_parallel(ctx_tasks) if ctx_tasks else {}
        meta = ctx_fetched.get("meta") or {}

        if inst_id and canonical_role != "super_admin":
            if not is_institution_active(client, inst_id, inst_row=ctx_fetched.get("inst_row"), meta=meta):
                raise HTTPException(
                    status_code=403,
                    detail={
                        "error": "This university has been deactivated by the Platform Administrator. Access is temporarily suspended."
                    },
                )

        if canonical_role == "br":
            active_assign = ctx_fetched.get("br_assign")
            payload["batchId"] = active_assign["batch_id"] if active_assign else None
            payload["brGenderRole"] = active_assign["gender_role"] if active_assign else None
        else:
            payload["batchId"] = db_user.get("batch_id")

        eff_bid = payload.get("batchId")
        if inst_id and eff_bid:
            p_ctx = resolve_parent_batches_for_institution(client, inst_id, meta=meta)
            ab_id = p_ctx["sectionToParentId"].get(str(eff_bid))
            if not ab_id and canonical_role == "br":
                br_scopes = meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}
                ab_id = str(br_scopes.get(db_user["id"]) or "")
            if not ab_id and str(eff_bid) in p_ctx["parentById"]:
                ab_id = str(eff_bid)
            payload["academicBatchId"] = ab_id or None
            if ab_id and ab_id in p_ctx["parentById"]:
                p_obj = p_ctx["parentById"][ab_id]
                payload["batchCode"] = p_obj.get("batchCode")
                payload["batchSectionIds"] = list(p_obj.get("sectionIds") or [])
        else:
            payload["academicBatchId"] = None

        primary_dept_id, dept_ids, dept_name = get_user_department_scope(client, db_user, meta=meta)
        payload["role"] = canonical_role
        payload["name"] = db_user["name"]
        payload["email"] = db_user.get("email") or payload.get("email") or ""
        payload["institutionId"] = inst_id
        payload["departmentId"] = primary_dept_id
        payload["departmentIds"] = dept_ids
        payload["departmentName"] = dept_name
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    if cache_uid_key:
        _AUTH_CTX_CACHE.set(cache_uid_key, dict(payload))
    if db_user.get("id"):
        _AUTH_CTX_CACHE.set(f"uid:{db_user['id']}", dict(payload))

    normalized_allowed = {normalize_system_role(r) for r in (allowed_roles or [])}
    if normalized_allowed and payload["role"] not in normalized_allowed:
        raise HTTPException(
            status_code=403,
            detail={
                "error": f"Access denied. Required role: {' or '.join(allowed_roles)}. Your current role is {payload['role']}."
            },
        )

    return dict(payload)


def build_enriched_polls_for_user(
    auth_user: Dict[str, Any],
    poll_id: Optional[str] = None,
    preloaded: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    from app.optimization.preference_aggregator import normalize_poll_category

    current_iso = now_iso()
    user_inst_id = auth_user.get("institutionId") or ""
    role = normalize_system_role(auth_user.get("role"))
    client = require_supabase_client()
    preload = preloaded or {}

    try:
        poll_filters: Dict[str, str] = {"institution_id": f"eq.{user_inst_id}"}
        if poll_id:
            poll_filters["id"] = f"eq.{poll_id}"

        meta_cat_filter = f"eq.poll_meta:{poll_id}" if poll_id else "like.poll_meta:%"
        wave1_tasks: Dict[str, Callable[[], Any]] = {
            "polls": lambda: client.select("polls", filters=poll_filters, order="created_at.desc"),
            "meta_rows": lambda: client.select(
                "feedback",
                filters={"institution_id": f"eq.{user_inst_id}", "category": meta_cat_filter},
                order="created_at.desc",
            ),
        }
        if "batches" not in preload:
            wave1_tasks["batches"] = lambda: client.select(
                "batches",
                filters={"institution_id": f"eq.{user_inst_id}"},
            )
        if "departments" not in preload:
            wave1_tasks["departments"] = lambda: safe_select_optional(
                client, "departments", filters={"institution_id": f"eq.{user_inst_id}"}
            )
        if "academic_programs" not in preload:
            wave1_tasks["academic_programs"] = lambda: safe_select_optional(
                client, "academic_programs", filters={"institution_id": f"eq.{user_inst_id}"}
            )
        if "academic_batches" not in preload:
            wave1_tasks["academic_batches"] = lambda: safe_select_optional(
                client, "academic_batches", filters={"institution_id": f"eq.{user_inst_id}"}
            )
        if "inst_meta" not in preload and user_inst_id:
            wave1_tasks["inst_meta"] = lambda: get_institution_meta(client, user_inst_id)
        if role == "br" and "br_assignments" not in preload:
            my_user_id = auth_user.get("userId")
            wave1_tasks["br_assignments"] = lambda: client.select(
                "br_assignments",
                filters={"user_id": f"eq.{my_user_id}", "is_active": "eq.true"},
            )

        wave1 = run_parallel(wave1_tasks)
        all_inst_polls = wave1["polls"]
        batches = preload["batches"] if "batches" in preload else wave1["batches"]
        depts_list = preload["departments"] if "departments" in preload else wave1.get("departments", [])
        progs_list = preload["academic_programs"] if "academic_programs" in preload else wave1.get("academic_programs", [])
        ab_list = preload["academic_batches"] if "academic_batches" in preload else wave1.get("academic_batches", [])
        inst_meta = preload["inst_meta"] if "inst_meta" in preload else wave1.get("inst_meta", {})

        parent_ctx = preload.get("parent_ctx") or resolve_parent_batches_for_institution(
            client,
            user_inst_id,
            meta=inst_meta,
            batches=batches,
            academic_batches=ab_list,
            programs=progs_list,
            departments=depts_list,
        )
        section_to_parent = parent_ctx["sectionToParentId"]
        parent_by_id = parent_ctx["parentById"]

        # Auto-close expired published polls cleanly
        expired_poll_ids = [
            str(p["id"])
            for p in all_inst_polls
            if p.get("status") == "Published" and p.get("end_at") and str(p["end_at"]) < current_iso
        ]
        if expired_poll_ids:
            for p in all_inst_polls:
                if str(p.get("id")) in expired_poll_ids:
                    p["status"] = "Closed"
                    p["closed_at"] = current_iso
                    p["updated_at"] = current_iso

            def _close_expired_bg() -> None:
                try:
                    client.update(
                        "polls",
                        {"id": f"in.({','.join(expired_poll_ids)})", "status": "eq.Published"},
                        {"status": "Closed", "closed_at": current_iso, "updated_at": current_iso},
                    )
                except SupabaseQueryError as close_err:
                    if close_err.status_code not in (401, 403):
                        pass

            submit_background(_close_expired_bg)

        meta_by_poll: Dict[str, Dict[str, Any]] = {}
        if all_inst_polls:
            meta_rows = wave1["meta_rows"]
            for mr in meta_rows:
                cat = str(mr.get("category") or "")
                pid = cat.split("poll_meta:", 1)[1] if cat.startswith("poll_meta:") else ""
                parsed = safe_json_loads(mr.get("comment"), None)
                if pid and isinstance(parsed, dict) and pid not in meta_by_poll:
                    meta_by_poll[pid] = parsed
            for p in all_inst_polls:
                m = meta_by_poll.get(p["id"])
                if m:
                    for k in (
                        "poll_category",
                        "target_batch_ids",
                        "optimizer_approval_status",
                        "optimizer_rejection_reason",
                        "term_id",
                        "expires_at",
                        "academic_batch_id",
                        "correction_note",
                        "workflow_status",
                    ):
                        if p.get(k) is None and m.get(k) is not None:
                            p[k] = m[k]

        def _poll_parent_ab_id(poll_row: Dict[str, Any]) -> str:
            explicit_ab = str(poll_row.get("academic_batch_id") or "").strip()
            if explicit_ab and explicit_ab in parent_by_id:
                return explicit_ab
            raw_bid = str(poll_row.get("batch_id") or "").strip()
            return section_to_parent.get(raw_bid) or explicit_ab or raw_bid

        if role == "student":
            my_stu_bid = str(auth_user.get("batchId") or "").strip()
            my_stu_ab = section_to_parent.get(my_stu_bid) or str(auth_user.get("academicBatchId") or "").strip()
            raw_polls = []
            for p in all_inst_polls:
                if p.get("status") not in ("Published", "Closed"):
                    continue
                t_scope = p.get("target_scope") or "submitting_batch"
                p_ab = _poll_parent_ab_id(p)
                t_bids = {str(x) for x in (p.get("target_batch_ids") or []) if x}
                t_ab_ids = {section_to_parent.get(x, x) for x in t_bids}
                if (
                    t_scope == "all_batches"
                    or (my_stu_ab and (p_ab == my_stu_ab or my_stu_ab in t_ab_ids))
                    or (my_stu_bid and (str(p.get("batch_id") or "") == my_stu_bid or my_stu_bid in t_bids))
                ):
                    raw_polls.append(p)
        elif role == "faculty":
            raw_polls = [p for p in all_inst_polls if p.get("status") in ("Published", "Closed")]
        elif role == "br":
            my_batch_id = str(auth_user.get("batchId") or "").strip()
            my_user_id = auth_user.get("userId")
            br_assign_rows = preload.get("br_assignments") if "br_assignments" in preload else wave1.get("br_assignments", [])
            my_br_batches = {str(r["batch_id"]) for r in br_assign_rows if r.get("batch_id")}
            if my_batch_id:
                my_br_batches.add(my_batch_id)
            my_br_abs: Set[str] = {section_to_parent.get(bid, bid) for bid in my_br_batches}
            for r in br_assign_rows:
                if r.get("academic_batch_id"):
                    my_br_abs.add(str(r["academic_batch_id"]))
            if auth_user.get("academicBatchId"):
                my_br_abs.add(str(auth_user["academicBatchId"]))
            br_scopes = inst_meta.get("brBatchScopes") if isinstance(inst_meta.get("brBatchScopes"), dict) else {}
            if my_user_id and br_scopes.get(my_user_id):
                my_br_abs.add(str(br_scopes[my_user_id]))
            raw_polls = [
                p
                for p in all_inst_polls
                if _poll_parent_ab_id(p) in my_br_abs
                or str(p.get("batch_id") or "") in my_br_batches
                or p.get("submitted_by_user_id") == my_user_id
            ]
        elif role == "department_admin":
            auth_depts = set(get_authorized_department_ids(auth_user))
            dept_batch_ids = {
                str(b["id"])
                for b in batches
                if b.get("id") and resolve_batch_department_id(b, depts_list, progs_list) in auth_depts
            }
            dept_ab_ids = {
                pid
                for pid, p_obj in parent_by_id.items()
                if str(p_obj.get("departmentId") or "") in auth_depts
            }
            raw_polls = [
                p
                for p in all_inst_polls
                if _poll_parent_ab_id(p) in dept_ab_ids
                or str(p.get("batch_id") or "") in dept_batch_ids
                or any(str(tb) in dept_batch_ids or str(tb) in dept_ab_ids for tb in (p.get("target_batch_ids") or []))
            ]
        else:
            raw_polls = all_inst_polls

        if not raw_polls:
            return []

        batch_by_id = {b["id"]: b for b in batches}
        poll_ids_filter = f"in.({','.join(p['id'] for p in raw_polls)})"
        wave2 = run_parallel(
            {
                "options": lambda: client.select(
                    "poll_options",
                    filters={"poll_id": poll_ids_filter},
                    order="sort_order.asc",
                ),
                "votes": lambda: client.select(
                    "poll_votes",
                    filters={"poll_id": poll_ids_filter},
                    select="poll_id,option_id,student_user_id,batch_id,created_at",
                ),
            }
        )
        all_options = wave2["options"]
        all_votes = wave2["votes"]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    vote_counts_map: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    batch_votes_map: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    user_vote_map: Dict[str, Dict[str, Any]] = {}
    my_uid = auth_user.get("userId")

    for v in all_votes:
        p_id = v["poll_id"]
        vote_counts_map[p_id][v["option_id"]] += 1
        batch_votes_map[p_id][v["batch_id"]] += 1
        if v.get("student_user_id") == my_uid:
            user_vote_map[p_id] = v

    enriched_polls: List[Dict[str, Any]] = []

    for poll in raw_polls:
        p_id = poll["id"]
        p_meta = meta_by_poll.get(p_id) or {}
        p_ab_id = _poll_parent_ab_id(poll)
        parent_info = parent_by_id.get(p_ab_id, {})
        batch_info = batch_by_id.get(poll.get("batch_id") or "", {})
        options_for_poll = [o for o in all_options if o["poll_id"] == p_id]
        option_counts = vote_counts_map.get(p_id, {})
        total_votes = sum(option_counts.values())

        opt_key_by_id = p_meta.get("option_keys_by_id") if isinstance(p_meta.get("option_keys_by_id"), dict) else {}
        opt_key_list = p_meta.get("option_key_list") if isinstance(p_meta.get("option_key_list"), list) else []

        my_vote = user_vote_map.get(p_id)
        has_voted = bool(my_vote)

        start_at = poll.get("start_at")
        end_at = poll.get("end_at")
        db_status = poll.get("status")
        eff_status = (
            "Needs Correction"
            if (p_meta.get("workflow_status") == "Needs Correction" and db_status == "Rejected")
            else db_status
        )
        correction_note = (
            poll.get("correction_note")
            or p_meta.get("correction_note")
            or (poll.get("rejection_reason") if eff_status == "Needs Correction" else None)
        )

        is_upcoming = eff_status == "Published" and bool(start_at and start_at > current_iso)
        is_expired = eff_status == "Closed" or (eff_status == "Published" and bool(end_at and end_at < current_iso))
        is_active_window = eff_status == "Published" and not is_upcoming and not is_expired

        can_view_results = False
        visibility = poll.get("result_visibility")
        my_stu_ab = section_to_parent.get(str(auth_user.get("batchId") or "")) or str(auth_user.get("academicBatchId") or "")
        if role in DEPARTMENT_SCOPED_MANAGER_ROLES:
            can_view_results = True
        elif role == "br":
            can_view_results = (
                visibility == "always"
                or is_expired
                or eff_status == "Closed"
                or poll.get("submitted_by_user_id") == my_uid
                or p_ab_id == my_stu_ab
                or poll.get("batch_id") == auth_user.get("batchId")
            )
        else:
            if visibility == "always":
                can_view_results = True
            elif visibility == "after_vote":
                can_view_results = has_voted or is_expired or eff_status == "Closed"
            elif visibility == "after_close":
                can_view_results = is_expired or eff_status == "Closed"

        enriched_options = []
        for idx_o, opt in enumerate(options_for_poll):
            votes = int(option_counts.get(opt["id"], 0))
            percentage = round((votes / total_votes) * 100, 1) if total_votes > 0 else 0
            opt_key = (
                opt.get("option_key")
                or opt_key_by_id.get(opt["id"])
                or (opt_key_list[idx_o] if idx_o < len(opt_key_list) else None)
            )
            enriched_options.append(
                {
                    "id": opt["id"],
                    "label": opt["label"],
                    "optionKey": opt_key,
                    "sortOrder": opt["sort_order"],
                    "votes": votes if can_view_results else None,
                    "percentage": percentage if can_view_results else None,
                }
            )

        eligible_student_count = int(parent_info.get("studentCount") or batch_info.get("student_count") or 0)
        participation_rate = (
            min(100.0, round((total_votes / max(1, eligible_student_count)) * 100.0, 1))
            if eligible_student_count > 0
            else 0.0
        )

        batch_breakdown = []
        if role in CATALOG_MANAGER_ROLES or can_view_results:
            sec_list = parent_info.get("sections") or []
            if sec_list:
                for sec_obj in sec_list:
                    sec_id = sec_obj["id"]
                    v_cast = batch_votes_map.get(p_id, {}).get(sec_id, 0)
                    st_count = int(sec_obj.get("studentCount") or 0)
                    p_rate = min(100.0, round((v_cast / st_count) * 100, 1)) if st_count > 0 else 0
                    batch_breakdown.append(
                        {
                            "batchId": sec_id,
                            "batchCode": sec_obj.get("code") or sec_id,
                            "batchName": f"Section {sec_obj.get('section') or sec_obj.get('code')}",
                            "section": sec_obj.get("section") or "",
                            "studentCount": st_count,
                            "votesCast": v_cast,
                            "participationRate": p_rate,
                        }
                    )
            else:
                for b_id, v_cast in batch_votes_map.get(p_id, {}).items():
                    b_obj = batch_by_id.get(b_id, {})
                    st_count = int(b_obj.get("student_count") or 0)
                    p_rate = min(100.0, round((v_cast / st_count) * 100, 1)) if st_count > 0 else 0
                    batch_breakdown.append(
                        {
                            "batchId": b_id,
                            "batchCode": b_obj.get("code") or b_id,
                            "batchName": b_obj.get("name") or b_id,
                            "section": b_obj.get("section") or "",
                            "studentCount": st_count,
                            "votesCast": v_cast,
                            "participationRate": p_rate,
                        }
                    )

        raw_cat = poll.get("poll_category") or "general_suggestion"
        norm_cat = normalize_poll_category(raw_cat)
        optimizer_eligible = norm_cat != "general_suggestion"
        sections_included = [
            str(s.get("section") or s.get("code") or "")
            for s in (parent_info.get("sections") or [])
            if (s.get("section") or s.get("code"))
        ]

        enriched_polls.append(
            {
                "id": p_id,
                "title": poll["title"],
                "description": poll["description"],
                "batchId": poll["batch_id"],
                "academicBatchId": p_ab_id or None,
                "batchCode": parent_info.get("batchCode") or batch_info.get("code") or poll["batch_id"],
                "batchName": parent_info.get("name") or batch_info.get("name") or poll["batch_id"],
                "programId": parent_info.get("programId") or batch_info.get("program_id") or None,
                "programCode": parent_info.get("programCode") or None,
                "programName": parent_info.get("programName") or None,
                "departmentId": parent_info.get("departmentId") or batch_info.get("department_id") or None,
                "departmentCode": parent_info.get("departmentCode") or batch_info.get("department_code") or "GEN",
                "sectionsIncluded": sections_included,
                "eligibleStudentCount": eligible_student_count,
                "participationRate": participation_rate if can_view_results else None,
                "targetScope": poll["target_scope"],
                "targetBatchIds": poll.get("target_batch_ids") or [],
                "pollCategory": raw_cat,
                "normalizedCategory": norm_cat,
                "optimizerEligible": optimizer_eligible,
                "optimizerApprovalStatus": poll.get("optimizer_approval_status") or "pending_review",
                "optimizerRejectionReason": poll.get("optimizer_rejection_reason"),
                "submittedByUserId": poll["submitted_by_user_id"],
                "submittedByName": poll["submitted_by_name"],
                "brGenderRole": poll["br_gender_role"],
                "status": eff_status,
                "rejectionReason": poll.get("rejection_reason") if role in (*DEPARTMENT_SCOPED_MANAGER_ROLES, "br") else None,
                "correctionNote": correction_note if role in (*DEPARTMENT_SCOPED_MANAGER_ROLES, "br") else None,
                "resultVisibility": visibility,
                "startAt": start_at,
                "endAt": end_at,
                "publishedAt": poll.get("published_at"),
                "closedAt": poll.get("closed_at"),
                "expiresAt": poll.get("expires_at"),
                "termId": poll.get("term_id"),
                "sectionCode": None,
                "createdAt": poll["created_at"],
                "updatedAt": poll["updated_at"],
                "isUpcoming": is_upcoming,
                "isExpired": is_expired,
                "isActiveVotingWindow": is_active_window,
                "hasVoted": has_voted,
                "myVotedOptionId": my_vote["option_id"] if my_vote else None,
                "myVotedAt": my_vote["created_at"] if my_vote else None,
                "canViewResults": can_view_results,
                "totalVotes": total_votes,
                "options": enriched_options,
                "batchBreakdown": batch_breakdown,
            }
        )

    return enriched_polls


def _strip_degree_prefix(code: str) -> str:
    clean = str(code or "").strip().upper()
    for prefix in ("BS-", "BE-", "MS-", "ME-", "PHD-", "BSC-", "MSC-", "BS", "BE", "MS", "ME", "PHD", "BSC", "MSC"):
        if clean.startswith(prefix) and len(clean) > len(prefix):
            return clean[len(prefix):].lstrip("-")
    return clean


def resolve_program_for_batch(
    batch: Dict[str, Any],
    programs: Optional[List[Dict[str, Any]]] = None,
    dept_id: str = "",
) -> Optional[Dict[str, Any]]:
    if not programs:
        return None
    prog_by_id = {str(p.get("id") or ""): p for p in programs if p.get("id")}
    explicit_prog_id = str(batch.get("program_id") or batch.get("programId") or "").strip()
    if explicit_prog_id and explicit_prog_id in prog_by_id:
        p = prog_by_id[explicit_prog_id]
        p_dept = str(p.get("department_id") or "")
        if not dept_id or not p_dept or p_dept == dept_id:
            return p

    scoped_progs = (
        [p for p in programs if str(p.get("department_id") or "") == dept_id]
        if dept_id
        else list(programs)
    )
    if not scoped_progs:
        scoped_progs = list(programs)

    prog_code_hint = str(batch.get("program_code") or batch.get("programCode") or "").strip().upper()
    dept_code_hint = str(batch.get("department_code") or batch.get("departmentCode") or "").strip().upper()
    b_code_parts = [p.strip().upper() for p in str(batch.get("code") or "").replace("_", "-").split("-") if p.strip()]

    def _find_unique_program_match(candidates: List[str], progs_pool: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        for tok in candidates:
            if not tok:
                continue
            exact = [p for p in progs_pool if str(p.get("code") or "").strip().upper() == tok]
            if len(exact) == 1:
                return exact[0]
        for tok in candidates:
            if not tok:
                continue
            stripped_tok = _strip_degree_prefix(tok)
            if not stripped_tok:
                continue
            stripped_matches = [
                p for p in progs_pool
                if _strip_degree_prefix(str(p.get("code") or "").strip().upper()) == stripped_tok
            ]
            if len(stripped_matches) == 1:
                return stripped_matches[0]
        return None

    # 1. Explicit programCode field
    if prog_code_hint:
        matched = _find_unique_program_match([prog_code_hint], scoped_progs)
        if matched:
            return matched

    # 2. Inner/meaningful batch code segments (e.g. '2K25-CS-B' -> 'CS', ignoring year/section first)
    inner_tokens = b_code_parts[1:-1] if len(b_code_parts) >= 3 else (b_code_parts[1:] if len(b_code_parts) == 2 else b_code_parts)
    matched = _find_unique_program_match(inner_tokens + [p for p in b_code_parts if p not in inner_tokens], scoped_progs)
    if matched:
        return matched

    # 3. Legacy batch.department_code hint matching program code (e.g. 'BSCS' or 'CS' -> 'BS-CS')
    if dept_code_hint and dept_code_hint not in ("GEN", ""):
        matched = _find_unique_program_match([dept_code_hint], scoped_progs)
        if matched:
            return matched

    # 4. Only auto-select when the department has a single unique program
    if dept_id and len(scoped_progs) == 1:
        return scoped_progs[0]
    return None


def resolve_batch_department_id(
    batch: Dict[str, Any],
    departments: List[Dict[str, Any]],
    programs: Optional[List[Dict[str, Any]]] = None,
) -> str:
    if not departments:
        return ""
    dept_by_id = {str(d.get("id") or ""): d for d in departments if d.get("id")}
    dept_by_code = {str(d.get("code") or "").strip().upper(): d for d in departments if d.get("code")}
    prog_dept_by_id = {
        str(p.get("id") or ""): str(p.get("department_id") or "")
        for p in (programs or [])
        if p.get("id") and p.get("department_id")
    }

    # 1. Explicit valid department_id FK takes highest priority
    explicit_dept_id = str(batch.get("department_id") or batch.get("departmentId") or "").strip()
    if explicit_dept_id and explicit_dept_id in dept_by_id:
        return explicit_dept_id

    # 2. Authoritative program_id -> academic_programs.department_id link
    prog_id = str(batch.get("program_id") or batch.get("programId") or "").strip()
    if prog_id and prog_id in prog_dept_by_id and prog_dept_by_id[prog_id] in dept_by_id:
        return prog_dept_by_id[prog_id]

    b_dept_code = str(batch.get("department_code") or batch.get("departmentCode") or "").strip().upper()
    b_prog_code = str(batch.get("program_code") or batch.get("programCode") or "").strip().upper()
    b_code_parts = [p for p in str(batch.get("code") or "").upper().replace("_", "-").split("-") if p]

    # 3. Explicit exact department code match
    if b_dept_code and b_dept_code in dept_by_code:
        return str(dept_by_code[b_dept_code]["id"])

    # 4. Exact batch code token match against department codes
    for part in b_code_parts:
        if part in dept_by_code:
            return str(dept_by_code[part]["id"])

    # 5. Match programCode / departmentCode / batch code tokens via academic_programs -> department_id
    if programs:
        inferred_prog = resolve_program_for_batch(
            {"code": batch.get("code"), "program_code": b_prog_code, "department_code": b_dept_code},
            programs,
            dept_id="",
        )
        if inferred_prog:
            p_dept = str(inferred_prog.get("department_id") or "")
            if p_dept in dept_by_id:
                return p_dept

    # 6. Legacy degree-prefix equivalence ONLY when no program match resolved it AND stripped match is unique
    stripped_dept = _strip_degree_prefix(b_dept_code)
    if stripped_dept and stripped_dept not in ("GEN", ""):
        prefix_matches = [
            str(d["id"])
            for d in departments
            if _strip_degree_prefix(str(d.get("code") or "").strip().upper()) == stripped_dept
        ]
        if len(prefix_matches) == 1:
            return prefix_matches[0]

    # 7. Single-department fallback when batch code is GEN/blank
    if len(departments) == 1 and b_dept_code in ("", "GEN"):
        return str(departments[0]["id"])
    return ""


def _deterministic_parent_batch_slug(program_id: str, batch_code: str) -> str:
    p_slug = re.sub(r"[^a-z0-9]+", "-", (program_id or "gen").lower()).strip("-")[:18]
    b_slug = re.sub(r"[^a-z0-9]+", "-", (batch_code or "batch").lower()).strip("-")[:16]
    return f"abat-{p_slug}-{b_slug}"


def resolve_parent_batches_for_institution(
    client: Any,
    institution_id: str,
    *,
    meta: Optional[Dict[str, Any]] = None,
    batches: Optional[List[Dict[str, Any]]] = None,
    academic_batches: Optional[List[Dict[str, Any]]] = None,
    programs: Optional[List[Dict[str, Any]]] = None,
    departments: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Deterministically resolves parent academic batches (University -> Dept -> Program -> Batch -> Section)
    across explicit `academic_batches`, `institution_data.academicBatches`, and child `batches` section rows.
    """
    if not institution_id:
        return {
            "parentBatches": [],
            "parentById": {},
            "sectionToParentId": {},
            "sectionIdsByParentId": {},
        }

    tasks: Dict[str, Callable[[], Any]] = {}
    if meta is None:
        tasks["meta"] = lambda: get_institution_meta(client, institution_id)
    if batches is None:
        tasks["batches"] = lambda: client.select(
            "batches",
            filters={"institution_id": f"eq.{institution_id}"},
            order="code.asc",
        )
    if academic_batches is None:
        tasks["academic_batches"] = lambda: safe_select_optional(
            client,
            "academic_batches",
            filters={"institution_id": f"eq.{institution_id}"},
            order="batch_code.asc",
        )
    if programs is None:
        tasks["programs"] = lambda: safe_select_optional(
            client, "academic_programs", filters={"institution_id": f"eq.{institution_id}"}
        )
    if departments is None:
        tasks["departments"] = lambda: safe_select_optional(
            client, "departments", filters={"institution_id": f"eq.{institution_id}"}
        )
    fetched = run_parallel(tasks) if tasks else {}

    eff_meta = meta if meta is not None else fetched.get("meta", {})
    eff_batches = batches if batches is not None else fetched.get("batches", [])
    eff_db_ab = academic_batches if academic_batches is not None else fetched.get("academic_batches", [])
    eff_progs = programs if programs is not None else fetched.get("programs", [])
    eff_depts = departments if departments is not None else fetched.get("departments", [])
    meta_ab = eff_meta.get("academicBatches") if isinstance(eff_meta.get("academicBatches"), list) else []

    dept_by_id = {str(d.get("id") or ""): d for d in eff_depts if d.get("id")}
    prog_by_id = {str(p.get("id") or ""): p for p in eff_progs if p.get("id")}

    parent_by_id: Dict[str, Dict[str, Any]] = {}
    key_index: Dict[Tuple[str, str], str] = {}
    code_only_index: Dict[str, Optional[str]] = {}

    def _register_parent(row: Dict[str, Any]) -> Optional[str]:
        rid = str(row.get("id") or "").strip()
        bcode = str(row.get("batch_code") or row.get("batchCode") or "").strip().upper()
        if not rid or not bcode:
            return None
        pid = str(row.get("program_id") or row.get("programId") or "").strip()
        did = str(row.get("department_id") or row.get("departmentId") or "").strip()
        p_obj = prog_by_id.get(pid, {})
        if not did and p_obj.get("department_id"):
            did = str(p_obj["department_id"])
        d_obj = dept_by_id.get(did, {})
        p_code = str(p_obj.get("code") or "").strip().upper()
        d_code = str(d_obj.get("code") or row.get("department_code") or row.get("departmentCode") or p_code or "GEN").strip().upper()
        raw_name = str(row.get("name") or bcode).strip()
        if p_code and raw_name.upper() == bcode and p_code not in raw_name.upper():
            display_name = f"{p_code} {bcode}"
        else:
            display_name = raw_name

        if rid not in parent_by_id:
            parent_by_id[rid] = {
                "id": rid,
                "institutionId": institution_id,
                "departmentId": did,
                "departmentCode": d_code,
                "programId": pid,
                "programCode": p_code,
                "programName": str(p_obj.get("name") or ""),
                "termId": str(row.get("term_id") or row.get("termId") or ""),
                "batchCode": bcode,
                "name": display_name,
                "year": int(row.get("year") or 1),
                "semester": int(row.get("semester") or 1),
                "academicYear": int(row.get("academic_year") or row.get("academicYear") or 2026),
                "primaryBatchRowId": "",
                "sectionIds": [],
                "sections": [],
                "studentCount": 0,
            }
        key_index[(pid, bcode)] = rid
        if bcode in code_only_index and code_only_index[bcode] != rid:
            code_only_index[bcode] = None
        else:
            code_only_index[bcode] = rid
        return rid

    for r in eff_db_ab:
        _register_parent(r)
    for r in meta_ab:
        if isinstance(r, dict):
            _register_parent(r)

    section_to_parent: Dict[str, str] = {}
    section_ids_by_parent: Dict[str, List[str]] = defaultdict(list)

    for b in sorted(eff_batches, key=lambda row: (str(row.get("code") or ""), str(row.get("section") or ""), str(row.get("id") or ""))):
        sec_id = str(b.get("id") or "").strip()
        if not sec_id:
            continue
        r_dept = resolve_batch_department_id(b, eff_depts, eff_progs)
        r_prog = resolve_program_for_batch(b, eff_progs, r_dept)
        pid = str(b.get("program_id") or b.get("programId") or (r_prog or {}).get("id") or "").strip()
        raw_code = str(b.get("code") or "").strip().upper()
        bcode = str(b.get("batch_code") or b.get("batchCode") or (raw_code.rsplit("-", 1)[0] if "-" in raw_code else raw_code)).strip().upper()
        if not bcode:
            bcode = raw_code or sec_id.upper()

        ab_id = str(b.get("academic_batch_id") or b.get("academicBatchId") or "").strip()
        resolved_parent_id = ""
        if ab_id and ab_id in parent_by_id:
            resolved_parent_id = ab_id
        elif (pid, bcode) in key_index:
            resolved_parent_id = key_index[(pid, bcode)]
        elif not pid and bcode in code_only_index and code_only_index[bcode]:
            resolved_parent_id = str(code_only_index[bcode])
        else:
            resolved_parent_id = ab_id or _deterministic_parent_batch_slug(pid or r_dept or "gen", bcode)
            _register_parent(
                {
                    "id": resolved_parent_id,
                    "department_id": r_dept,
                    "department_code": b.get("department_code") or (dept_by_id.get(r_dept, {}) or {}).get("code") or "GEN",
                    "program_id": pid,
                    "term_id": b.get("term_id") or "",
                    "batch_code": bcode,
                    "name": bcode,
                    "year": int(b.get("year") or 1),
                    "semester": int(b.get("semester") or 1),
                    "academic_year": int(b.get("academic_year") or 2026),
                }
            )

        p_entry = parent_by_id[resolved_parent_id]
        sec_label = str(b.get("section") or (raw_code.rsplit("-", 1)[1] if "-" in raw_code else "A")).strip().upper()
        st_count = max(0, int(b.get("student_count") or 0))
        if not p_entry["primaryBatchRowId"]:
            p_entry["primaryBatchRowId"] = sec_id
        if sec_id not in p_entry["sectionIds"]:
            p_entry["sectionIds"].append(sec_id)
            p_entry["sections"].append(
                {
                    "id": sec_id,
                    "code": raw_code or sec_id,
                    "name": str(b.get("name") or raw_code or sec_id),
                    "section": sec_label,
                    "studentCount": st_count,
                    "semester": int(b.get("semester") or p_entry["semester"] or 1),
                    "termId": str(b.get("term_id") or p_entry["termId"] or ""),
                }
            )
            p_entry["studentCount"] += st_count
        section_to_parent[sec_id] = resolved_parent_id
        if sec_id not in section_ids_by_parent[resolved_parent_id]:
            section_ids_by_parent[resolved_parent_id].append(sec_id)

    parent_list = sorted(
        parent_by_id.values(),
        key=lambda p: (-int(p.get("year") or 1), str(p.get("programCode") or ""), str(p.get("batchCode") or "")),
    )
    return {
        "parentBatches": parent_list,
        "parentById": parent_by_id,
        "sectionToParentId": section_to_parent,
        "sectionIdsByParentId": dict(section_ids_by_parent),
    }


def resolve_matching_batches_for_course(
    course: Dict[str, Any],
    batches: List[Dict[str, Any]],
    departments: List[Dict[str, Any]],
    programs: Optional[List[Dict[str, Any]]] = None,
    enrolled_batch_ids: Optional[Set[str] | List[str]] = None,
    academic_batches: Optional[List[Dict[str, Any]]] = None,
    term_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if not batches:
        return []

    ab_list = academic_batches or []
    ab_by_id: Dict[str, Dict[str, Any]] = {
        str(a.get("id") or ""): a for a in ab_list if a.get("id")
    }
    ab_by_prog_code: Dict[Tuple[str, str], Dict[str, Any]] = {}
    ab_by_code_unique: Dict[str, Optional[Dict[str, Any]]] = {}
    for a in ab_list:
        b_code_a = str(a.get("batch_code") or a.get("batchCode") or "").strip().upper()
        p_id_a = str(a.get("program_id") or a.get("programId") or "").strip()
        if b_code_a:
            ab_by_prog_code[(p_id_a, b_code_a)] = a
            if b_code_a in ab_by_code_unique:
                ab_by_code_unique[b_code_a] = None
            else:
                ab_by_code_unique[b_code_a] = a

    def _section_batch_code(b: Dict[str, Any]) -> str:
        raw_bc = str(b.get("batch_code") or b.get("batchCode") or "").strip().upper()
        if raw_bc:
            return raw_bc
        code_str = str(b.get("code") or "").strip().upper()
        return code_str.split("-")[0].strip() if "-" in code_str else code_str

    def _parent_ab(b: Dict[str, Any], eff_prog_hint: str = "") -> Optional[Dict[str, Any]]:
        ab_id = str(b.get("academic_batch_id") or b.get("academicBatchId") or "").strip()
        if ab_id and ab_id in ab_by_id:
            return ab_by_id[ab_id]
        bc = _section_batch_code(b)
        if not bc:
            return None
        pid = eff_prog_hint or str(b.get("program_id") or b.get("programId") or "").strip()
        if (pid, bc) in ab_by_prog_code:
            return ab_by_prog_code[(pid, bc)]
        if not pid and bc in ab_by_code_unique and ab_by_code_unique[bc] is not None:
            return ab_by_code_unique[bc]
        return None

    def _effective_section_meta(b: Dict[str, Any]) -> Tuple[str, str, int, str]:
        base_dept = resolve_batch_department_id(b, departments, programs)
        raw_prog = str(b.get("program_id") or b.get("programId") or "").strip()
        if not raw_prog and programs:
            inferred_p = resolve_program_for_batch(b, programs, base_dept)
            raw_prog = str((inferred_p or {}).get("id") or "")
        parent = _parent_ab(b, raw_prog)
        eff_prog = raw_prog or (str(parent.get("program_id") or parent.get("programId") or "").strip() if parent else "")
        eff_dept = (
            (str(parent.get("department_id") or parent.get("departmentId") or "").strip() if parent else "")
            or base_dept
        )
        if not eff_dept and eff_prog and programs:
            p_obj = next((p for p in programs if str(p.get("id") or "") == eff_prog), None)
            if p_obj and p_obj.get("department_id"):
                eff_dept = str(p_obj["department_id"])

        raw_ab_sem = (parent.get("semester") if parent else None)
        raw_b_sem = b.get("semester")
        sem_val = 0
        for cand_sem in (raw_ab_sem, raw_b_sem):
            if cand_sem not in (None, "", 0, "0") and str(cand_sem).strip().isdigit():
                sem_val = int(cand_sem)
                break

        eff_term = str(
            (parent.get("term_id") or parent.get("termId") if parent else "")
            or b.get("term_id")
            or b.get("termId")
            or ""
        ).strip()
        return eff_dept, eff_prog, sem_val, eff_term

    explicit_batch_id = str(course.get("assigned_batch_id") or course.get("assignedBatchId") or "").strip()
    if explicit_batch_id:
        explicit_batch = next((b for b in batches if str(b.get("id") or "") == explicit_batch_id), None)
        if explicit_batch:
            return [explicit_batch]
        if explicit_batch_id in ab_by_id:
            ab_row = ab_by_id[explicit_batch_id]
            ab_code = str(ab_row.get("batch_code") or ab_row.get("batchCode") or "").strip().upper()
            ab_prog = str(ab_row.get("program_id") or ab_row.get("programId") or "").strip()
            linked_sections = [
                b for b in batches
                if str(b.get("academic_batch_id") or b.get("academicBatchId") or "").strip() == explicit_batch_id
                or (
                    ab_code
                    and _section_batch_code(b) == ab_code
                    and (not ab_prog or _effective_section_meta(b)[1] == ab_prog)
                )
            ]
            if linked_sections:
                return linked_sections

    candidate_batches = list(batches)
    if enrolled_batch_ids:
        enr_set = {str(bid) for bid in enrolled_batch_ids if bid}
        if enr_set:
            enr_matched = [b for b in candidate_batches if str(b.get("id") or "") in enr_set]
            if enr_matched:
                return enr_matched

    meta_cache: Dict[str, Tuple[str, str, int, str]] = {
        str(b.get("id") or idx): _effective_section_meta(b)
        for idx, b in enumerate(candidate_batches)
    }

    def _meta(b: Dict[str, Any], idx: int) -> Tuple[str, str, int, str]:
        return meta_cache[str(b.get("id") or idx)]

    course_dept_id = str(course.get("department_id") or course.get("departmentId") or "").strip()
    course_prog_id = str(course.get("program_id") or course.get("programId") or "").strip()

    if not course_dept_id and not course_prog_id:
        indexed_matched = list(enumerate(candidate_batches))
    elif course_prog_id:
        # Strict program resolution first, respecting department only when compatible
        indexed_matched = [
            (idx, b) for idx, b in enumerate(candidate_batches)
            if _meta(b, idx)[1] == course_prog_id
        ]
        if not indexed_matched:
            any_prog_annotated = any(_meta(b, idx)[1] for idx, b in enumerate(candidate_batches))
            if any_prog_annotated or (programs and len(programs) > 1):
                return []
            if course_dept_id:
                indexed_matched = [
                    (idx, b) for idx, b in enumerate(candidate_batches)
                    if _meta(b, idx)[0] == course_dept_id
                ]
    else:
        indexed_matched = [
            (idx, b) for idx, b in enumerate(candidate_batches)
            if _meta(b, idx)[0] == course_dept_id
        ]
        if not indexed_matched:
            if len(departments) <= 1:
                indexed_matched = list(enumerate(candidate_batches))
            else:
                any_dept_matched = any(_meta(b, idx)[0] for idx, b in enumerate(candidate_batches))
                indexed_matched = list(enumerate(candidate_batches)) if not any_dept_matched else []

    if not indexed_matched:
        return []

    raw_course_sem = course.get("semester_number") if course.get("semester_number") is not None else course.get("semester")
    if raw_course_sem not in (None, "", 0, "0"):
        try:
            course_sem = int(raw_course_sem)
        except (TypeError, ValueError):
            course_sem = 0
        if course_sem > 0:
            with_sem = [(idx, b) for idx, b in indexed_matched if _meta(b, idx)[2] > 0]
            if with_sem:
                sem_matched = [(idx, b) for idx, b in with_sem if _meta(b, idx)[2] == course_sem]
                if not sem_matched:
                    return []
                indexed_matched = sem_matched

    req_term_id = str(term_id or course.get("term_id") or course.get("termId") or "").strip()
    if req_term_id and indexed_matched:
        exact_term = [(idx, b) for idx, b in indexed_matched if _meta(b, idx)[3] == req_term_id]
        if exact_term:
            unpinned = [(idx, b) for idx, b in indexed_matched if not _meta(b, idx)[3]]
            indexed_matched = exact_term + unpinned

    return [b for _, b in indexed_matched]


def normalize_generation_scope(
    university_id: str,
    body: Optional[Dict[str, Any]],
    inst_row: Dict[str, Any],
    db_departments: List[Dict[str, Any]],
    db_batches: List[Dict[str, Any]],
    db_semesters: List[Dict[str, Any]],
    db_programs: Optional[List[Dict[str, Any]]] = None,
    allow_empty_batches: bool = False,
) -> Dict[str, Any]:
    raw_body = body or {}
    scope_in = raw_body.get("scope") if isinstance(raw_body.get("scope"), dict) else {}

    def _pick(key: str, *alts: str) -> Any:
        if key in scope_in and scope_in[key] is not None:
            return scope_in[key]
        for a in alts:
            if a in scope_in and scope_in[a] is not None:
                return scope_in[a]
        if key in raw_body and raw_body[key] is not None:
            return raw_body[key]
        for a in alts:
            if a in raw_body and raw_body[a] is not None:
                return raw_body[a]
        return None

    dept_by_id = {str(d.get("id") or ""): d for d in db_departments if d.get("id")}
    dept_by_code = {str(d.get("code") or "").strip().upper(): d for d in db_departments if d.get("code")}
    batch_by_id = {str(b.get("id") or ""): b for b in db_batches if b.get("id")}
    valid_sem_ids = {str(s.get("id") or "") for s in db_semesters if s.get("id")}

    # Resolve requested or active academic term IDs
    raw_term_ids = _pick("termIds")
    raw_single_term = _pick("termId", "semesterId")
    req_term_ids: List[str] = []
    if isinstance(raw_term_ids, list):
        req_term_ids = [str(t).strip() for t in raw_term_ids if str(t or "").strip()]
    elif raw_single_term and str(raw_single_term).strip():
        req_term_ids = [str(raw_single_term).strip()]

    term_ids: List[str] = []
    if req_term_ids:
        if valid_sem_ids:
            term_ids = [t for t in req_term_ids if t in valid_sem_ids]
            if not term_ids:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "None of the selected academic terms belong to this university."},
                )
        else:
            term_ids = req_term_ids
    else:
        inst_active_terms = safe_json_loads(inst_row.get("active_term_ids"), [])
        if isinstance(inst_active_terms, list) and inst_active_terms:
            term_ids = [
                str(t).strip()
                for t in inst_active_terms
                if str(t or "").strip() and (not valid_sem_ids or str(t).strip() in valid_sem_ids)
            ]
        if not term_ids and db_semesters:
            active_sems = [
                str(s["id"])
                for s in db_semesters
                if s.get("id") and (s.get("status") == "active" or bool(s.get("is_active")))
            ]
            if active_sems:
                term_ids = active_sems
            else:
                non_archived = [str(s["id"]) for s in db_semesters if s.get("id") and s.get("status") != "archived"]
                term_ids = non_archived[:1] if non_archived else [str(db_semesters[0]["id"])]

    raw_dept_id = str(_pick("departmentId") or "").strip()
    raw_dept_code = str(_pick("departmentCode") or "").strip().upper()
    if raw_dept_id == "all":
        raw_dept_id = ""
    if not raw_dept_id and raw_dept_code and raw_dept_code in dept_by_code:
        raw_dept_id = str(dept_by_code[raw_dept_code]["id"])

    raw_prog_explicit = _pick("programIdsExplicit")
    raw_prog_ids = _pick("programIds")
    raw_single_prog = _pick("programId")
    req_prog_ids: List[str] = []
    if isinstance(raw_prog_ids, list):
        req_prog_ids = [str(p).strip() for p in raw_prog_ids if str(p or "").strip()]
    elif raw_single_prog and str(raw_single_prog).strip():
        req_prog_ids = [str(raw_single_prog).strip()]

    raw_batch_ids = _pick("batchIds", "studentGroupIds")
    req_batch_ids: List[str] = []
    if isinstance(raw_batch_ids, list):
        req_batch_ids = [str(b).strip() for b in raw_batch_ids if str(b or "").strip()]

    raw_mode = str(_pick("mode", "scopeType") or "").strip().lower()
    if not raw_mode:
        if req_batch_ids:
            raw_mode = "custom_cohorts"
        elif raw_dept_id:
            raw_mode = "department_wise"
        else:
            raw_mode = "whole_university"

    if raw_mode not in ("whole_university", "department_wise", "custom_cohorts"):
        raise HTTPException(
            status_code=400,
            detail={"error": f"Unsupported generation scope mode '{raw_mode}'. Allowed modes: whole_university, department_wise, custom_cohorts."},
        )

    if raw_prog_explicit is not None:
        explicit_prog_filter = bool(raw_prog_explicit) and bool(req_prog_ids)
    elif bool(req_batch_ids):
        # Persisted/round-tripped scopes include inferred programIds alongside batchIds;
        # do not treat inferred programIds as an exclusion filter that drops batches without program_id.
        explicit_prog_filter = False
    else:
        explicit_prog_filter = bool(req_prog_ids)

    term_set = set(term_ids)

    def _batch_in_term(b: Dict[str, Any]) -> bool:
        if not term_set:
            return True
        b_term = str(b.get("term_id") or b.get("termId") or "").strip()
        if not b_term:
            return True
        return b_term in term_set

    if raw_mode == "department_wise":
        if not raw_dept_id or (dept_by_id and raw_dept_id not in dept_by_id):
            raise HTTPException(
                status_code=400,
                detail={"error": "A valid departmentId is required for department_wise generation scope."},
            )
        scoped_batches = [
            b for b in db_batches
            if _batch_in_term(b)
            and resolve_batch_department_id(b, db_departments, db_programs) == raw_dept_id
            and (
                not explicit_prog_filter
                or str(b.get("program_id") or "") in req_prog_ids
            )
            and (not req_batch_ids or str(b.get("id") or "") in req_batch_ids)
        ]
    elif raw_mode == "custom_cohorts":
        if req_batch_ids:
            invalid_bids = [bid for bid in req_batch_ids if bid not in batch_by_id]
            if invalid_bids and not allow_empty_batches:
                raise HTTPException(
                    status_code=400,
                    detail={"error": f"Selected batch/cohort IDs not found in this university: {', '.join(invalid_bids)}"},
                )
            scoped_batches = [
                batch_by_id[bid]
                for bid in req_batch_ids
                if bid in batch_by_id and _batch_in_term(batch_by_id[bid])
            ]
        elif req_prog_ids:
            scoped_batches = [
                b for b in db_batches
                if _batch_in_term(b) and str(b.get("program_id") or "") in req_prog_ids
            ]
        else:
            raise HTTPException(
                status_code=400,
                detail={"error": "custom_cohorts scope requires at least one batchId or programId."},
            )
    else:
        scoped_batches = [
            b for b in db_batches
            if _batch_in_term(b)
            and (
                not explicit_prog_filter
                or str(b.get("program_id") or "") in req_prog_ids
            )
            and (not req_batch_ids or str(b.get("id") or "") in req_batch_ids)
        ]

    scoped_batch_ids = [str(b["id"]) for b in scoped_batches if b.get("id")]
    if not explicit_prog_filter:
        inferred_progs = []
        for b in scoped_batches:
            pid = str(b.get("program_id") or "").strip()
            if pid and pid not in inferred_progs:
                inferred_progs.append(pid)
        req_prog_ids = inferred_progs

    return {
        "mode": raw_mode,
        "termIds": term_ids,
        "primaryTermId": term_ids[0] if term_ids else None,
        "departmentId": raw_dept_id or None,
        "programIds": req_prog_ids,
        "programIdsExplicit": explicit_prog_filter,
        "batchIds": scoped_batch_ids,
    }


def collect_cross_scope_published_locks(
    client: Any,
    university_id: str,
    scope: Dict[str, Any],
    time_config: Any,
    scoped_batch_ids: Set[str],
    scoped_session_ids: Set[str],
    exclude_version_id: Optional[str] = None,
    elective_members_by_group: Optional[Dict[str, List[str]]] = None,
    elective_students_by_batch: Optional[Dict[str, Set[str]]] = None,
    elective_group_by_session: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """
    Collect occupied instructor/lab-engineer/room/student slots and workload counts from sibling
    PUBLISHED timetable versions in overlapping terms whose entries belong outside the
    active generation scope.
    """
    if not university_id or client is None:
        return {
            "unavailable_instructor_slots": {},
            "unavailable_room_slots": {},
            "unavailable_cohort_slots": {},
            "instructor_weekly_hours": {},
            "locked_version_ids": [],
            "locked_entry_count": 0,
        }

    from app.optimization.constraints import parse_time_to_minutes

    try:
        pub_versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{university_id}", "status": "eq.published"},
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    term_set = set(scope.get("termIds") or [])
    sibling_ver_ids: List[str] = []
    for v in pub_versions:
        vid = str(v.get("id") or "")
        if not vid or (exclude_version_id and vid == exclude_version_id):
            continue
        v_sem = str(v.get("semester_id") or "").strip()
        if term_set and v_sem and v_sem not in term_set:
            continue
        sibling_ver_ids.append(vid)

    if not sibling_ver_ids:
        return {
            "unavailable_instructor_slots": {},
            "unavailable_room_slots": {},
            "unavailable_cohort_slots": {},
            "instructor_weekly_hours": {},
            "locked_version_ids": [],
            "locked_entry_count": 0,
        }

    try:
        pub_entries = client.select(
            "timetable_entries",
            filters={"timetable_version_id": f"in.({','.join(sibling_ver_ids)})"},
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    unavail_inst: Dict[str, List[str]] = defaultdict(list)
    unavail_room: Dict[str, List[str]] = defaultdict(list)
    unavail_cohort: Dict[str, List[str]] = defaultdict(list)
    inst_weekly_mins: Dict[str, int] = defaultdict(int)
    locked_entry_count = 0
    eg_members = elective_members_by_group or {}
    eg_stu_by_batch = elective_students_by_batch or {}
    eg_by_sess = elective_group_by_session or {}

    sibling_ver_set = set(sibling_ver_ids)
    for e in pub_entries:
        if str(e.get("timetable_version_id") or "") not in sibling_ver_set:
            continue
        e_batch = str(e.get("batch_id") or "").strip()
        e_sess = strip_synthetic_session_suffix(e.get("course_session_id"))
        e_eg_id = str(e.get("elective_group_id") or eg_by_sess.get(e_sess) or "").strip()
        # Entries inside the active scope are being re-optimized in this run unless pinned
        if (e_batch and e_batch in scoped_batch_ids) or (e_sess and e_sess in scoped_session_ids):
            continue

        day = str(e.get("day_of_week") or "").strip()[:3].capitalize()
        s_raw = str(e.get("start_time") or "").strip()
        if not day or not s_raw:
            continue
        e_raw = str(e.get("end_time") or "").strip()
        try:
            s_min = parse_time_to_minutes(s_raw)
        except Exception:
            continue
        dur_mins = int(e.get("duration_minutes") or (180 if e.get("is_lab") else 50))
        try:
            e_min = parse_time_to_minutes(e_raw) if e_raw else (s_min + dur_mins)
        except Exception:
            e_min = s_min + dur_mins
        if e_min <= s_min:
            e_min = s_min + max(30, dur_mins)

        # Expand entry interval across all covered TimeSlotConfig slots on that day
        day_slots = time_config.get_day_slots(day) if time_config else []
        slot_tokens = [
            f"{day}-{sl.start_time}"
            for sl in day_slots
            if sl.start_min < e_min and sl.end_min > s_min
        ]
        fallback_tok = f"{day}-{s_raw[:5]}"
        if fallback_tok not in slot_tokens:
            slot_tokens.append(fallback_tok)

        locked_entry_count += 1
        inst_id = str(e.get("instructor_id") or "").strip()
        eng_id = str(e.get("lab_engineer_id") or "").strip()
        room_id = str(e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id") or "").strip()

        if inst_id:
            for tok in slot_tokens:
                if tok not in unavail_inst[inst_id]:
                    unavail_inst[inst_id].append(tok)
            inst_weekly_mins[inst_id] += max(0, e_min - s_min)
        if eng_id and eng_id != inst_id:
            for tok in slot_tokens:
                if tok not in unavail_inst[eng_id]:
                    unavail_inst[eng_id].append(tok)
            inst_weekly_mins[eng_id] += max(0, e_min - s_min)
        if room_id:
            for tok in slot_tokens:
                if tok not in unavail_room[room_id]:
                    unavail_room[room_id].append(tok)

        if e_eg_id and e_eg_id in eg_members:
            for sid in eg_members[e_eg_id]:
                c_key = f"stu::{sid}"
                for tok in slot_tokens:
                    if tok not in unavail_cohort[c_key]:
                        unavail_cohort[c_key].append(tok)
        elif e_batch and e_batch in eg_stu_by_batch:
            for sid in eg_stu_by_batch[e_batch]:
                c_key = f"stu::{sid}"
                for tok in slot_tokens:
                    if tok not in unavail_cohort[c_key]:
                        unavail_cohort[c_key].append(tok)

    inst_weekly_hours = {iid: round(mins / 60.0, 2) for iid, mins in inst_weekly_mins.items()}
    return {
        "unavailable_instructor_slots": dict(unavail_inst),
        "unavailable_room_slots": dict(unavail_room),
        "unavailable_cohort_slots": dict(unavail_cohort),
        "instructor_weekly_hours": inst_weekly_hours,
        "locked_version_ids": sibling_ver_ids,
        "locked_entry_count": locked_entry_count,
    }


def build_component_instructor_resolver(
    courses: List[Dict[str, Any]],
    sessions: List[Dict[str, Any]],
    elective_groups: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Build a read-only resolver for faculty instructors across lecture and lab components.

    Resolution precedence (never substituting lab_engineer_id for instructor_id):
      1. Explicit instructor_id already on the session or timetable entry.
      2. Sibling lecture / extended_lecture course_session instructor_id for the same offering
         (course_id, term_id, batch_id or eg::<id>, normalized base section code).
      3. Elective group's instructor_id (when part of an elective group).
      4. Course's assigned_instructor_id (when explicitly configured on the course).
    """
    from app.optimization.constraints import normalize_base_section_code

    course_by_id: Dict[str, Dict[str, Any]] = {}
    course_by_code: Dict[str, Dict[str, Any]] = {}
    for c in courses or []:
        cid = str(c.get("id") or "").strip()
        if cid:
            course_by_id[cid] = c
        ccode = str(c.get("code") or "").strip().upper()
        if ccode:
            course_by_code[ccode] = c

    eg_by_id: Dict[str, Dict[str, Any]] = {
        str(g.get("id") or "").strip(): g
        for g in (elective_groups or [])
        if g.get("id")
    }
    session_by_id: Dict[str, Dict[str, Any]] = {
        str(s.get("id") or "").strip(): s
        for s in (sessions or [])
        if s.get("id")
    }

    lec_by_term_offering: Dict[Tuple[str, str, str, str], str] = {}
    lec_by_offering_candidates: Dict[Tuple[str, str, str], Set[str]] = defaultdict(set)
    lec_by_course_group_candidates: Dict[Tuple[str, str], Set[str]] = defaultdict(set)

    for s in sessions or []:
        s_inst = str(s.get("instructor_id") or "").strip()
        if not s_inst:
            continue
        cid = str(s.get("course_id") or "").strip()
        if not cid:
            continue
        raw_st = str(s.get("session_type") or "").strip().lower()
        raw_ct = str(s.get("component_type") or "").strip().lower()
        is_ext = raw_ct == "extended_lecture" or "extended" in raw_st
        is_lab = (not is_ext) and (raw_ct == "lab" or raw_st == "lab")
        if is_lab:
            continue
        eg_id = str(s.get("elective_group_id") or "").strip()
        eg_obj = eg_by_id.get(eg_id) if eg_id else None
        group_key = f"eg::{eg_id}" if eg_id else str(s.get("batch_id") or "").strip()
        sec_code = str((eg_obj or {}).get("group_code") or s.get("section_code") or "A")
        base_sec = normalize_base_section_code(sec_code)
        term_id = str(s.get("term_id") or (eg_obj or {}).get("term_id") or "").strip()
        if term_id and (cid, term_id, group_key, base_sec) not in lec_by_term_offering:
            lec_by_term_offering[(cid, term_id, group_key, base_sec)] = s_inst
        lec_by_offering_candidates[(cid, group_key, base_sec)].add(s_inst)
        if group_key:
            lec_by_course_group_candidates[(cid, group_key)].add(s_inst)

    lec_by_offering = {
        k: next(iter(v))
        for k, v in lec_by_offering_candidates.items()
        if len(v) == 1
    }
    lec_by_course_group = {
        k: next(iter(v))
        for k, v in lec_by_course_group_candidates.items()
        if len(v) == 1
    }

    return {
        "course_by_id": course_by_id,
        "course_by_code": course_by_code,
        "eg_by_id": eg_by_id,
        "session_by_id": session_by_id,
        "lec_by_term_offering": lec_by_term_offering,
        "lec_by_offering": lec_by_offering,
        "lec_by_course_group": lec_by_course_group,
    }


def resolve_session_or_entry_instructor_id(
    item: Dict[str, Any],
    resolver: Dict[str, Any],
    *,
    term_id: str = "",
) -> str:
    """Resolve faculty instructor_id non-destructively without ever substituting lab_engineer_id."""
    from app.optimization.constraints import normalize_base_section_code

    explicit = str(item.get("instructor_id") or item.get("instructorId") or "").strip()
    if explicit:
        return explicit

    cs_raw = str(item.get("course_session_id") or item.get("sectionId") or "").strip()
    cs_id = strip_synthetic_session_suffix(cs_raw) if cs_raw else ""
    sess = resolver["session_by_id"].get(cs_raw) or resolver["session_by_id"].get(cs_id) or {}
    sess_explicit = str(sess.get("instructor_id") or "").strip()
    if sess_explicit:
        return sess_explicit

    eg_id = str(
        item.get("elective_group_id")
        or item.get("electiveGroupId")
        or sess.get("elective_group_id")
        or ""
    ).strip()
    raw_batch = str(item.get("batch_id") or item.get("batchId") or sess.get("batch_id") or "").strip()
    if not eg_id and raw_batch.startswith("eg::"):
        eg_id = raw_batch[4:].strip()
    eg_obj = resolver["eg_by_id"].get(eg_id) if eg_id else None

    c_id = str(item.get("course_id") or item.get("courseId") or sess.get("course_id") or "").strip()
    c_code = str(item.get("course_code") or item.get("courseCode") or "").strip().upper()
    course = resolver["course_by_id"].get(c_id) or resolver["course_by_code"].get(c_code) or {}
    if not c_id and course.get("id"):
        c_id = str(course["id"]).strip()

    group_key = f"eg::{eg_id}" if eg_id else raw_batch
    raw_sec = str(
        (eg_obj or {}).get("group_code")
        or item.get("section_code")
        or item.get("sectionCode")
        or sess.get("section_code")
        or "A"
    )
    base_sec = normalize_base_section_code(raw_sec)
    eff_term = str(
        item.get("term_id")
        or item.get("termId")
        or sess.get("term_id")
        or (eg_obj or {}).get("term_id")
        or term_id
        or ""
    ).strip()

    if c_id:
        if eff_term:
            hit = resolver["lec_by_term_offering"].get((c_id, eff_term, group_key, base_sec))
            if hit:
                return hit
        hit = resolver["lec_by_offering"].get((c_id, group_key, base_sec))
        if hit:
            return hit
        if group_key:
            hit = resolver["lec_by_course_group"].get((c_id, group_key))
            if hit:
                return hit

    if eg_obj:
        eg_inst = str(eg_obj.get("instructor_id") or "").strip()
        if eg_inst:
            return eg_inst

    return str(course.get("assigned_instructor_id") or "").strip()


def load_university_optimization_inputs(
    university_id: str,
    override_body: Optional[Dict[str, Any]] = None,
    client: Optional[Any] = None,
    allow_payload_overrides: bool = False,
    exclude_version_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Loads courses, course_sessions, classrooms, laboratories, room_equipment_capacities,
    instructors, batches/student_groups, preferences, availability, and TimeSlotConfig
    for the given university_id from Supabase PostgreSQL.

    When allow_payload_overrides=False (authoritative generation/validation), request catalog
    arrays (courses/sections/classrooms/studentGroups/instructors) are ignored and strict
    canonical scope + term filtering + cross-scope published locks are enforced from DB.
    """
    from app.optimization.constraints import TimeSlotConfig, normalize_base_section_code
    from app.optimization.fitness import OptimizationWeights

    body = override_body or {}
    if client is None:
        client = require_supabase_client()

    def _select_for_uni(table: str, filters: Dict[str, str], order: Optional[str] = None) -> List[Dict[str, Any]]:
        if not university_id:
            return []
        try:
            return client.select(table, filters=filters, order=order)
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

    try:
        if university_id:
            fetched = run_parallel(
                {
                    "inst_row": lambda: get_institution_row_cached(client, university_id),
                    "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{university_id}"}, order="code.asc"),
                    "sessions": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{university_id}"}, order="created_at.asc"),
                    "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{university_id}"}, order="name.asc"),
                    "labs": lambda: client.select("laboratories", filters={"institution_id": f"eq.{university_id}"}, order="name.asc"),
                    "equip": lambda: client.select("room_equipment_capacities", filters={"institution_id": f"eq.{university_id}"}),
                    "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{university_id}"}, order="code.asc"),
                    "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{university_id}"}, order="name.asc"),
                    "departments": lambda: client.select("departments", filters={"institution_id": f"eq.{university_id}"}, order="code.asc"),
                    "programs": lambda: client.select("academic_programs", filters={"institution_id": f"eq.{university_id}"}),
                    "semesters": lambda: client.select("semesters", filters={"institution_id": f"eq.{university_id}"}),
                    "enrollments": lambda: client.select("course_enrollments", filters={"institution_id": f"eq.{university_id}"}),
                    "student_prefs": lambda: client.select("student_preferences", filters={"institution_id": f"eq.{university_id}"}),
                    "inst_prefs": lambda: client.select("instructor_preferences", filters={"institution_id": f"eq.{university_id}"}),
                    "inst_avails": lambda: client.select("instructor_availability", filters={"institution_id": f"eq.{university_id}"}),
                    "constraints": lambda: client.select("scheduling_constraints", filters={"institution_id": f"eq.{university_id}"}),
                    "elective_groups": lambda: safe_select_optional(client, "elective_groups", filters={"institution_id": f"eq.{university_id}"}),
                    "elective_group_members": lambda: safe_select_optional(client, "elective_group_members", filters={"institution_id": f"eq.{university_id}"}),
                    "audit_logs": lambda: safe_select_optional(
                        client,
                        "audit_logs",
                        filters={"institution_id": f"eq.{university_id}"},
                        order="created_at.desc",
                        limit=100,
                    ),
                    "student_users": lambda: safe_select_optional(
                        client,
                        "users",
                        filters={"institution_id": f"eq.{university_id}", "role": "in.(student,br)"},
                        select="id,batch_id,role,is_active",
                    ),
                }
            )
            inst_row = fetched["inst_row"] or {}
            db_courses = fetched["courses"]
            db_sessions = fetched["sessions"]
            db_classrooms = fetched["classrooms"]
            db_labs = fetched["labs"]
            db_equip = fetched["equip"]
            db_batches = fetched["batches"]
            db_instructors = fetched["instructors"]
            db_departments = fetched["departments"]
            db_programs = fetched["programs"]
            db_semesters = fetched["semesters"]
            db_enrollments = fetched["enrollments"]
            raw_student_prefs = fetched["student_prefs"]
            db_inst_prefs = fetched["inst_prefs"]
            db_inst_avails = fetched["inst_avails"]
            db_constraints = fetched["constraints"]
            db_elective_groups = fetched["elective_groups"]
            db_elective_members = fetched["elective_group_members"]
            db_audit_logs = fetched["audit_logs"]
            db_student_users = fetched["student_users"]
        else:
            inst_row = {}
            db_courses = db_sessions = db_classrooms = db_labs = db_equip = []
            db_batches = db_instructors = db_departments = db_programs = db_semesters = []
            db_enrollments = raw_student_prefs = db_inst_prefs = db_inst_avails = db_constraints = []
            db_elective_groups = db_elective_members = db_audit_logs = db_student_users = []
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    # Compute canonical generation scope (for stateless overrides without DB batches, allow empty)
    has_stateless_catalog = allow_payload_overrides and any(
        isinstance(body.get(k), list) and len(body.get(k) or []) > 0
        for k in ("courses", "sections", "classrooms", "studentGroups", "instructors")
    )
    scope = normalize_generation_scope(
        university_id=university_id,
        body=body,
        inst_row=inst_row,
        db_departments=db_departments,
        db_batches=db_batches,
        db_semesters=db_semesters,
        db_programs=db_programs,
        allow_empty_batches=has_stateless_catalog,
    )
    scoped_batch_ids: Set[str] = set(scope["batchIds"])
    scoped_term_set: Set[str] = set(scope["termIds"])

    # Filter enrollments to active scope (when scope has batches)
    enrolled_batches_by_course: Dict[str, Set[str]] = defaultdict(set)
    for enr in db_enrollments:
        cid = str(enr.get("course_id") or "")
        bid = str(enr.get("batch_id") or "")
        if not cid or not bid:
            continue
        if scoped_batch_ids and bid not in scoped_batch_ids:
            continue
        enrolled_batches_by_course[cid].add(bid)

    raw_student_prefs = raw_student_prefs if university_id else []
    manual_by_batch: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for sp in raw_student_prefs:
        b_id = str(sp.get("batch_id") or sp.get("batchId") or "").strip()
        if not b_id:
            continue
        if scoped_batch_ids and b_id not in scoped_batch_ids:
            continue
        ui = safe_json_loads(sp.get("ui_preferences"), {})
        if not isinstance(ui, dict):
            ui = {}
        by_term = ui.get("byTerm") if isinstance(ui.get("byTerm"), dict) else {}

        slices: List[Dict[str, Any]] = []
        if by_term:
            if scoped_term_set:
                for t_id in scoped_term_set:
                    s_obj = by_term.get(t_id)
                    if isinstance(s_obj, dict) and s_obj.get("hasPreferences"):
                        slices.append(s_obj)
            elif ui.get("activeTermId") and isinstance(by_term.get(ui["activeTermId"]), dict):
                s_obj = by_term[ui["activeTermId"]]
                if s_obj.get("hasPreferences"):
                    slices.append(s_obj)
            elif isinstance(by_term.get("default"), dict) and by_term["default"].get("hasPreferences"):
                slices.append(by_term["default"])
        elif "hasPreferences" in ui:
            if ui.get("hasPreferences"):
                slices.append(ui)
        else:
            # Legacy row written directly without ui_preferences metadata
            slices.append(
                {
                    "preferredTimeWindow": sp.get("preferred_time_window"),
                    "avoidEarly8am": sp.get("avoid_early_8am"),
                    "avoidLateAfter4pm": sp.get("avoid_late_after_4pm"),
                    "maxAcceptableGapMinutes": sp.get("max_acceptable_gap_minutes"),
                    "maxDailyLectures": sp.get("max_daily_lectures"),
                    "preferredFreeDay": sp.get("preferred_free_day"),
                    "preferredLabWindow": sp.get("preferred_lab_window"),
                    "breakSchedulePreference": sp.get("break_schedule_preference"),
                    "preferCompactSchedule": sp.get("prefer_compact_schedule"),
                    "preferredDays": sp.get("preferred_days"),
                }
            )

        for sl in slices:
            manual_by_batch[b_id].append(sl)

    def _mode_or_none(vals: List[Any]) -> Any:
        filtered = [v for v in vals if v is not None and v != ""]
        if not filtered:
            return None
        counts: Dict[Any, int] = defaultdict(int)
        for v in filtered:
            counts[v] += 1
        return max(counts.keys(), key=lambda k: (counts[k], str(k)))

    def _bool_majority_or_none(vals: List[Any]) -> Optional[bool]:
        filtered = [bool(v) for v in vals if v is not None]
        if not filtered:
            return None
        true_c = sum(1 for v in filtered if v)
        false_c = len(filtered) - true_c
        if true_c == false_c:
            return None
        return true_c > false_c

    def _avg_int_or_none(vals: List[Any]) -> Optional[int]:
        filtered = [int(v) for v in vals if v is not None]
        if not filtered:
            return None
        return round(sum(filtered) / len(filtered))

    def _days_majority_or_none(vals: List[Any]) -> Optional[List[str]]:
        lists = [v for v in vals if isinstance(v, list) and len(v) > 0]
        if not lists:
            return None
        counts: Dict[str, int] = defaultdict(int)
        for lst in lists:
            for d in {str(x).strip()[:3].capitalize() for x in lst if str(x).strip()}:
                counts[d] += 1
        threshold = max(1, (len(lists) + 1) // 2)
        order = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
        picked = [d for d in order if counts.get(d, 0) >= threshold]
        return picked or None

    consolidated_by_batch: Dict[str, Dict[str, Any]] = {}
    for b_id, sl_list in manual_by_batch.items():
        agg_manual = {
            "batch_id": b_id,
            "institution_id": university_id,
            "preferred_time_window": _mode_or_none([s.get("preferredTimeWindow") for s in sl_list]),
            "avoid_early_8am": _bool_majority_or_none([s.get("avoidEarly8am") for s in sl_list]),
            "avoid_late_after_4pm": _bool_majority_or_none([s.get("avoidLateAfter4pm") for s in sl_list]),
            "prefer_compact_schedule": _bool_majority_or_none([s.get("preferCompactSchedule") for s in sl_list]),
            "max_acceptable_gap_minutes": _avg_int_or_none([s.get("maxAcceptableGapMinutes") for s in sl_list]),
            "max_daily_lectures": _avg_int_or_none([s.get("maxDailyLectures") for s in sl_list]),
            "preferred_lab_window": _mode_or_none([s.get("preferredLabWindow") for s in sl_list]),
            "preferred_days": _days_majority_or_none([s.get("preferredDays") for s in sl_list]),
            "preferred_free_day": _mode_or_none([s.get("preferredFreeDay") for s in sl_list]),
            "break_schedule_preference": _mode_or_none([s.get("breakSchedulePreference") for s in sl_list]),
            "preferenceStrength": 0.65,
            "categoryStrengths": {},
            "source": "student_preferences",
        }
        has_any = any(
            agg_manual.get(k) is not None
            for k in (
                "preferred_time_window",
                "avoid_early_8am",
                "avoid_late_after_4pm",
                "prefer_compact_schedule",
                "max_acceptable_gap_minutes",
                "max_daily_lectures",
                "preferred_lab_window",
                "preferred_days",
                "preferred_free_day",
                "break_schedule_preference",
            )
        )
        if has_any:
            consolidated_by_batch[b_id] = agg_manual

    # Integrate approved BR voting preferences if enabled in institution settings or body override
    use_voting = bool(
        body["useVotingPreferences"]
        if "useVotingPreferences" in body
        else inst_row.get("use_voting_preferences", True)
    )
    inf_weight = float(
        body["votingPreferenceInfluence"]
        if "votingPreferenceInfluence" in body and body["votingPreferenceInfluence"] is not None
        else (inst_row.get("voting_preference_influence") if inst_row.get("voting_preference_influence") is not None else 0.65)
    )
    low_thresh = float(
        body["lowParticipationThreshold"]
        if "lowParticipationThreshold" in body and body["lowParticipationThreshold"] is not None
        else (inst_row.get("low_participation_threshold") if inst_row.get("low_participation_threshold") is not None else 25.0)
    )
    raw_inc_polls = body.get("includedPollIds") if isinstance(body.get("includedPollIds"), list) else None
    included_poll_ids: Optional[Set[str]] = (
        {str(x).strip() for x in raw_inc_polls if str(x).strip()}
        if raw_inc_polls is not None
        else None
    )
    raw_exc_polls = body.get("excludedPollIds") if isinstance(body.get("excludedPollIds"), list) else None
    excluded_poll_ids: Optional[Set[str]] = (
        {str(x).strip() for x in raw_exc_polls if str(x).strip()}
        if raw_exc_polls is not None
        else None
    )
    voting_traceability: List[Dict[str, Any]] = []
    voting_excluded: List[Dict[str, Any]] = []
    voting_config: Dict[str, Any] = {
        "useVotingPreferences": use_voting,
        "votingPreferenceInfluence": inf_weight,
        "lowParticipationThreshold": low_thresh,
        "includedPollIds": sorted(included_poll_ids) if included_poll_ids is not None else None,
        "excludedPollIds": sorted(excluded_poll_ids) if excluded_poll_ids is not None else None,
    }

    if use_voting and university_id and inf_weight > 0.0:
        from app.optimization.preference_aggregator import aggregate_approved_voting_preferences
        try:
            agg_res = aggregate_approved_voting_preferences(
                university_id,
                inf_weight,
                low_thresh,
                client=client,
                scoped_batch_ids=scoped_batch_ids if db_batches else None,
                scoped_term_ids=scoped_term_set if scoped_term_set else None,
                included_poll_ids=included_poll_ids,
                excluded_poll_ids=excluded_poll_ids,
                raise_on_error=True,
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        batch_prefs_map = agg_res.get("batchPreferences", {})
        voting_traceability = list(agg_res.get("traceability") or [])
        voting_excluded = list(agg_res.get("excluded") or [])
        voting_config["conflicts"] = list(agg_res.get("conflicts") or [])
        voting_config["lowParticipationAlerts"] = list(agg_res.get("lowParticipationAlerts") or [])
        if batch_prefs_map:
            for b_id, prefs in batch_prefs_map.items():
                if b_id in consolidated_by_batch:
                    existing = consolidated_by_batch[b_id]
                    cats = prefs.get("categoryStrengths") or {}
                    merged_cats = {**(existing.get("categoryStrengths") or {}), **cats}
                    if "preferred_lecture_timing" in cats or "alternative_scheduling" in cats:
                        for k in ("preferred_time_window", "avoid_early_8am", "avoid_late_after_4pm", "preferred_days"):
                            if prefs.get(k) is not None:
                                existing[k] = prefs[k]
                    if "preferred_free_day" in cats and prefs.get("preferred_free_day") is not None:
                        existing["preferred_free_day"] = prefs["preferred_free_day"]
                    if "lab_timing_preferences" in cats and prefs.get("preferred_lab_window") is not None:
                        existing["preferred_lab_window"] = prefs["preferred_lab_window"]
                    if "daily_compactness" in cats:
                        for k in ("daily_compactness_mode", "prefer_compact_schedule", "max_acceptable_gap_minutes"):
                            if prefs.get(k) is not None:
                                existing[k] = prefs[k]
                    if "workload_distribution" in cats:
                        for k in ("workload_distribution_mode", "max_daily_lectures"):
                            if prefs.get(k) is not None:
                                existing[k] = prefs[k]
                    if "break_schedule_preference" in cats:
                        for k in ("break_schedule_preference", "prefer_compact_schedule", "max_acceptable_gap_minutes"):
                            if prefs.get(k) is not None:
                                existing[k] = prefs[k]
                    existing["academic_batch_id"] = prefs.get("academic_batch_id")
                    existing["preferenceStrength"] = max(float(existing.get("preferenceStrength") or 0.0), float(prefs.get("preferenceStrength") or 0.0))
                    existing["categoryStrengths"] = merged_cats
                    existing["source"] = "manual+voting_poll"
                else:
                    consolidated_by_batch[b_id] = {
                        "batch_id": b_id,
                        "institution_id": university_id,
                        **prefs,
                    }

    db_student_prefs = list(consolidated_by_batch.values())

    def _norm_rule_key(row: Dict[str, Any]) -> str:
        raw = str(row.get("rule_code") or row.get("code") or row.get("rule_name") or row.get("name") or "").strip().lower()
        return raw.replace("-", "_").replace(" ", "_")

    constraints_config: Dict[str, Any] = {
        "respect_instructor_unavailability": True,
        "enforce_instructor_max_weekly_hours": False,
        "enforce_instructor_max_daily_classes": False,
        "enforce_instructor_max_consecutive_hours": False,
        "enforce_student_max_daily_lectures": False,
        "prevent_same_day_duplicate_course": True,
        "enforce_continuous_labs": True,
        "enforce_midday_break": True,
        "enforce_friday_policy": True,
        "max_continuous_minutes": 240,
        "max_daily_lectures": 5,
        "softRules": {},
    }
    for row in db_constraints:
        r_key = _norm_rule_key(row)
        if not r_key:
            continue
        is_enabled = bool(row.get("is_enabled", row.get("enabled", True)))
        r_kind = str(row.get("constraint_type") or row.get("type") or row.get("category") or "soft").strip().lower()
        r_weight = float(row.get("weight") if row.get("weight") is not None else 50.0)
        constraints_config["softRules"][r_key] = {
            "enabled": is_enabled,
            "weight": r_weight,
            "kind": r_kind,
        }
        val_raw = row.get("threshold") or row.get("value") or row.get("max_value")
        if "max_weekly_hours" in r_key or ("instructor" in r_key and "weekly" in r_key):
            constraints_config["enforce_instructor_max_weekly_hours"] = is_enabled and r_kind == "hard"
        elif "max_daily_classes" in r_key or ("instructor" in r_key and "daily" in r_key):
            constraints_config["enforce_instructor_max_daily_classes"] = is_enabled and r_kind == "hard"
        elif "max_consecutive" in r_key or "consecutive_teaching" in r_key or "back_to_back" in r_key:
            constraints_config["enforce_instructor_max_consecutive_hours"] = is_enabled and r_kind == "hard"
            if val_raw is not None:
                try:
                    constraints_config["max_continuous_minutes"] = max(60, int(float(val_raw) * 60)) if float(val_raw) <= 12 else int(float(val_raw))
                except Exception:
                    pass
        elif "student" in r_key and "daily" in r_key:
            constraints_config["enforce_student_max_daily_lectures"] = is_enabled and r_kind == "hard"
            if val_raw is not None:
                try:
                    constraints_config["max_daily_lectures"] = max(1, int(val_raw))
                except Exception:
                    pass
        elif "unavailability" in r_key:
            constraints_config["respect_instructor_unavailability"] = is_enabled
        elif "same_day" in r_key or "duplicate_course" in r_key:
            constraints_config["prevent_same_day_duplicate_course"] = is_enabled
        elif "continuous_lab" in r_key:
            constraints_config["enforce_continuous_labs"] = is_enabled
        elif "midday" in r_key or "lunch_break" in r_key:
            constraints_config["enforce_midday_break"] = is_enabled
        elif "friday" in r_key or "jummah" in r_key:
            constraints_config["enforce_friday_policy"] = is_enabled

    if isinstance(body.get("constraintsConfig"), dict):
        for ck, cv in body["constraintsConfig"].items():
            constraints_config[ck] = cv

    equip_by_room: Dict[str, List[str]] = defaultdict(list)
    for eq in db_equip:
        eq_room_id = eq.get("classroom_id") or eq.get("laboratory_id") or eq.get("room_id")
        if eq_room_id and eq.get("equipment_name"):
            equip_by_room[str(eq_room_id)].append(eq["equipment_name"])

    unavail_inst: Dict[str, List[str]] = defaultdict(list)
    for av in db_inst_avails:
        if not av.get("is_available", True) and av.get("instructor_id"):
            unavail_inst[str(av["instructor_id"])].append(f"{av['day_of_week']}-{av['start_time']}")

    # Merge institution TimeSlotConfig with optional request-body timeStructure/timeConfig override
    ts_override = body.get("timeStructure") or body.get("timeConfig") or {}
    working_days_raw = ts_override.get("workingDays") or inst_row.get("working_days") or "Mon,Tue,Wed,Thu,Fri"
    if isinstance(working_days_raw, list):
        working_days = [str(d).strip() for d in working_days_raw if str(d).strip()]
    else:
        working_days = [d.strip() for d in str(working_days_raw).split(",") if d.strip()]

    custom_breaks_raw = inst_row.get("custom_breaks")
    if isinstance(custom_breaks_raw, str):
        custom_breaks_list = safe_json_loads(custom_breaks_raw, [])
    elif isinstance(custom_breaks_raw, list):
        custom_breaks_list = custom_breaks_raw
    else:
        custom_breaks_list = []

    merged_ts: Dict[str, Any] = {
        "workingDays": working_days or ["Mon", "Tue", "Wed", "Thu", "Fri"],
        "dayStartTime": ts_override.get("dayStartTime") or str(inst_row.get("day_start_time") or "09:00"),
        "dayEndTime": ts_override.get("dayEndTime") or str(inst_row.get("day_end_time") or "17:00"),
        "periodLengthMinutes": int(ts_override.get("periodLengthMinutes") or inst_row.get("period_length_minutes") or 50),
        "shortBreakMinutes": int(
            ts_override["shortBreakMinutes"]
            if "shortBreakMinutes" in ts_override
            else (inst_row.get("short_break_minutes") if inst_row.get("short_break_minutes") is not None else 10)
        ),
        "shortBreakEnabled": ts_override.get("shortBreakEnabled", True),
        "middayBreakEnabled": bool(ts_override.get("middayBreakEnabled", inst_row.get("midday_break_enabled", True))),
        "middayBreakStart": ts_override.get("middayBreakStart")
        or ts_override.get("middayBreakStartTime")
        or str(inst_row.get("midday_break_start") or "13:00"),
        "middayBreakDuration": int(
            ts_override.get("middayBreakDuration")
            or ts_override.get("middayBreakDurationMinutes")
            or inst_row.get("midday_break_duration")
            or 60
        ),
        "labDurationMinutes": int(ts_override.get("labDurationMinutes") or inst_row.get("lab_duration_minutes") or 180),
        "labSplitAllowed": bool(ts_override.get("labSplitAllowed", inst_row.get("lab_split_allowed", False))),
        "extendedLectureSplitAllowed": bool(
            ts_override["extendedLectureSplitAllowed"]
            if "extendedLectureSplitAllowed" in ts_override
            else (
                inst_row.get("extended_lecture_split_allowed")
                if inst_row.get("extended_lecture_split_allowed") is not None
                else (
                    (get_institution_meta(client, university_id).get("timeStructure") or {}).get("extendedLectureSplitAllowed", False)
                    if university_id
                    else False
                )
            )
        ),
        "extendedLectureSessionDurations": (
            ts_override["extendedLectureSessionDurations"]
            if "extendedLectureSessionDurations" in ts_override
            else (
                inst_row.get("extended_lecture_session_durations")
                if inst_row.get("extended_lecture_session_durations") is not None
                else (
                    (get_institution_meta(client, university_id).get("timeStructure") or {}).get("extendedLectureSessionDurations", [180])
                    if university_id
                    else [180]
                )
            )
        ),
        "fridayEnabled": bool(
            ts_override["fridayEnabled"]
            if "fridayEnabled" in ts_override
            else inst_row.get("friday_enabled", "Fri" in working_days)
        ),
        "fridayMode": ts_override.get("fridayMode") or inst_row.get("friday_mode") or "jummah_break",
        "fridayStartTime": ts_override.get("fridayStartTime") or inst_row.get("friday_start_time"),
        "fridayEndTime": ts_override.get("fridayEndTime") or inst_row.get("friday_end_time"),
        "fridayBreakStart": ts_override.get("fridayBreakStart")
        or ts_override.get("fridayBreakStartTime")
        or inst_row.get("friday_break_start")
        or "13:00",
        "fridayBreakEnd": ts_override.get("fridayBreakEnd")
        or ts_override.get("fridayBreakEndTime")
        or ts_override.get("fridayAfternoonStartTime")
        or inst_row.get("friday_break_end")
        or "14:30",
        "fridayClosingTime": ts_override.get("fridayClosingTime") or inst_row.get("friday_closing_time") or "13:00",
        "fridayCompressionScope": ts_override.get("fridayCompressionScope")
        or inst_row.get("friday_compression_scope")
        or "none",
        "fridayPeriodLength": int(
            ts_override.get("fridayPeriodLengthMinutes")
            or ts_override.get("fridayPeriodLength")
            or inst_row.get("friday_period_length")
            or 40
        ),
        "fridayShortBreak": int(
            ts_override["fridayShortBreakMinutes"]
            if "fridayShortBreakMinutes" in ts_override
            else inst_row.get("friday_short_break", 5)
        ),
        "fridayAllowedBatches": ts_override.get("fridayAllowedBatches")
        if ts_override.get("fridayAllowedBatches") is not None
        else (inst_row.get("friday_allowed_batches") or []),
        "fridayAllowedDepartments": ts_override.get("fridayAllowedDepartments")
        if ts_override.get("fridayAllowedDepartments") is not None
        else (inst_row.get("friday_allowed_departments") or []),
        "breaks": ts_override.get("breaks")
        if ts_override.get("breaks") is not None
        else (custom_breaks_list if isinstance(custom_breaks_list, list) else []),
    }
    time_config = TimeSlotConfig.from_dict(merged_ts)

    # Index active elective groups & student memberships for scheduling & student-level conflict isolation
    student_home_batch: Dict[str, str] = {}
    for su in db_student_users:
        if su.get("is_active") is False:
            continue
        uid = str(su.get("id") or "").strip()
        bid = str(su.get("batch_id") or "").strip()
        if uid and bid:
            student_home_batch[uid] = bid

    course_dept_map: Dict[str, str] = {
        str(c["id"]): str(c.get("department_id") or "").strip()
        for c in db_courses
        if c.get("id")
    }
    elective_groups_by_id: Dict[str, Dict[str, Any]] = {}
    for eg in db_elective_groups:
        eg_id = str(eg.get("id") or "").strip()
        if not eg_id or not bool(eg.get("is_active", True)):
            continue
        eg_term = str(eg.get("term_id") or "").strip()
        if scoped_term_set and eg_term and eg_term not in scoped_term_set:
            continue
        elective_groups_by_id[eg_id] = eg

    members_by_group: Dict[str, List[str]] = defaultdict(list)
    home_batches_by_group: Dict[str, Set[str]] = defaultdict(set)
    elective_students_by_batch: Dict[str, Set[str]] = defaultdict(set)
    for m in db_elective_members:
        eg_id = str(m.get("elective_group_id") or "").strip()
        sid = str(m.get("student_id") or "").strip()
        if not eg_id or not sid or eg_id not in elective_groups_by_id:
            continue
        if sid not in members_by_group[eg_id]:
            members_by_group[eg_id].append(sid)
        hb = str(m.get("home_batch_id") or student_home_batch.get(sid) or "").strip()
        if hb:
            home_batches_by_group[eg_id].add(hb)
            elective_students_by_batch[hb].add(sid)

    elective_group_by_session: Dict[str, str] = {}
    for s in db_sessions:
        sid = str(s.get("id") or "").strip()
        eg_id = str(s.get("elective_group_id") or "").strip()
        if sid and eg_id:
            elective_group_by_session[sid] = eg_id

    # Filter batches & sessions to canonical scope + active term(s)
    scoped_batches = [b for b in db_batches if str(b.get("id") or "") in scoped_batch_ids] if db_batches else []
    batch_by_id = {b["id"]: b for b in scoped_batches}
    default_batch_id = scoped_batches[0]["id"] if scoped_batches else ""
    scoped_dept_id = scope.get("departmentId")

    def _elective_group_in_scope(eg: Dict[str, Any]) -> bool:
        eg_id = str(eg.get("id") or "").strip()
        if eg_id not in elective_groups_by_id:
            return False
        if not scoped_batch_ids:
            return len(db_batches) == 0
        if scope.get("mode") == "whole_university":
            return True
        eg_dept = str(eg.get("department_id") or course_dept_map.get(str(eg.get("course_id") or ""), "")).strip()
        if scope.get("mode") == "department_wise" and scoped_dept_id and eg_dept == scoped_dept_id:
            return True
        if any(hb in scoped_batch_ids for hb in home_batches_by_group.get(eg_id, set())):
            return True
        return False

    def _session_in_scope(s: Dict[str, Any]) -> bool:
        s_term = str(s.get("term_id") or "").strip()
        if scoped_term_set and s_term and s_term not in scoped_term_set:
            return False
        s_eg_id = str(s.get("elective_group_id") or "").strip()
        if s_eg_id:
            eg_obj = elective_groups_by_id.get(s_eg_id)
            return bool(eg_obj and _elective_group_in_scope(eg_obj))
        if not scoped_batch_ids:
            return len(db_batches) == 0
        s_bid = str(s.get("batch_id") or "").strip()
        if s_bid in scoped_batch_ids:
            return True
        shared = s.get("shared_group_ids") or []
        if isinstance(shared, list) and any(str(gid) in scoped_batch_ids for gid in shared):
            return True
        return False

    scoped_db_sessions = [s for s in db_sessions if _session_in_scope(s)]
    scoped_session_ids: Set[str] = {str(s["id"]) for s in scoped_db_sessions if s.get("id")}

    # Collect cross-scope published locks from sibling published versions in overlapping terms
    cross_locks = collect_cross_scope_published_locks(
        client=client,
        university_id=university_id,
        scope=scope,
        time_config=time_config,
        scoped_batch_ids=scoped_batch_ids,
        scoped_session_ids=scoped_session_ids,
        exclude_version_id=exclude_version_id,
        elective_members_by_group=members_by_group,
        elective_students_by_batch=elective_students_by_batch,
        elective_group_by_session=elective_group_by_session,
    )
    constraints_config["unavailable_cohort_slots"] = dict(cross_locks.get("unavailable_cohort_slots") or {})
    for iid, toks in (cross_locks.get("unavailable_instructor_slots") or {}).items():
        for tok in toks:
            if tok not in unavail_inst[iid]:
                unavail_inst[iid].append(tok)
    unavail_room: Dict[str, List[str]] = defaultdict(list)
    for rid, toks in (cross_locks.get("unavailable_room_slots") or {}).items():
        for tok in toks:
            if tok not in unavail_room[rid]:
                unavail_room[rid].append(tok)

    sessions_by_course: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for s in scoped_db_sessions:
        if s.get("course_id"):
            sessions_by_course[s["course_id"]].append(s)

    in_scope_eg_by_course: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for eg in elective_groups_by_id.values():
        if _elective_group_in_scope(eg):
            in_scope_eg_by_course[str(eg.get("course_id") or "")].append(eg)

    force_reschedule_all = bool(body.get("forceRescheduleAll", False))
    lab_dur_cfg = int(ts_override.get("labDurationMinutes") or inst_row.get("lab_duration_minutes") or 180)
    period_len_cfg = int(ts_override.get("periodLengthMinutes") or inst_row.get("period_length_minutes") or 50)

    normalized_courses: List[Dict[str, Any]] = []
    default_sections: List[Dict[str, Any]] = []
    referenced_instructor_ids: Set[str] = set()
    deleted_course_ids: Set[str] = set()
    for log in db_audit_logs:
        if log.get("action") == "delete" and log.get("entity_type") == "assignment":
            ent = str(log.get("entity_id") or "")
            for part in ent.split(","):
                segs = part.strip().split("::")
                if len(segs) >= 2 and segs[1]:
                    deleted_course_ids.add(segs[1])

    for c in db_courses:
        raw_c_sessions = sessions_by_course.get(c["id"], [])
        c_sessions = deduplicate_extended_lecture_sessions(
            raw_c_sessions,
            {c["id"]: c},
            elective_groups_by_id=elective_groups_by_id,
            default_batch_id=default_batch_id,
        )
        c_egs = in_scope_eg_by_course.get(c["id"], [])
        # Keep courses that have in-scope sessions/elective groups OR match scoped batches
        target_batches = resolve_matching_batches_for_course(
            c,
            scoped_batches,
            db_departments,
            db_programs,
            enrolled_batch_ids=enrolled_batches_by_course.get(c["id"]),
        )
        c_dept = str(c.get("department_id") or "").strip()
        in_scope_course = bool(c_sessions) or bool(c_egs) or bool(target_batches) or (
            scope["mode"] == "whole_university" and (not scoped_dept_id or c_dept == scoped_dept_id)
        )
        if not in_scope_course:
            continue

        req_eq = c.get("required_equipment") if isinstance(c.get("required_equipment"), list) else safe_json_loads(c.get("required_equipment"), [])
        course_type, lec_cr, lab_cr = _canonical_course_credit_split(c)
        is_pure_lab = course_type == "lab"
        is_ext_course = course_type == "extended_lecture"
        lec_hrs = (lec_cr * 3) if is_ext_course else lec_cr
        lab_hrs = 0 if is_ext_course else (lab_cr * 3)
        legacy_ctype = "Lab" if is_pure_lab else ("Extended Lecture" if is_ext_course else "Theory")
        assigned_inst_id = c.get("assigned_instructor_id") or ""
        assigned_lab_eng_id = "" if is_ext_course else (c.get("assigned_lab_engineer_id") or "")
        if assigned_inst_id:
            referenced_instructor_ids.add(str(assigned_inst_id))
        if assigned_lab_eng_id:
            referenced_instructor_ids.add(str(assigned_lab_eng_id))

        normalized_courses.append(
            {
                **c,
                "type": legacy_ctype,
                "courseType": course_type,
                "credits": int(c.get("credit_hours") or max(1, lec_cr + lab_cr)),
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "lectureHours": lec_hrs,
                "labHours": lab_hrs,
                "assignedInstructorId": assigned_inst_id,
                "assignedLabEngineerId": assigned_lab_eng_id,
                "labSessionMode": c.get("lab_session_mode") or "continuous",
                "required_equipment": req_eq,
                "requiredEquipment": req_eq,
            }
        )

        covered_pairs: set[tuple[str, str, str]] = set()
        existing_batch_secs: Dict[tuple[str, str], Dict[str, Any]] = {}
        sibling_lec_by_term_offering: Dict[tuple[str, str, str], str] = {}
        sibling_lec_candidates: Dict[tuple[str, str], Set[str]] = defaultdict(set)
        for s in c_sessions:
            raw_s_type = str(s.get("session_type") or legacy_ctype)
            raw_comp_type = str(s.get("component_type") or "").lower()
            s_is_ext = (
                raw_comp_type == "extended_lecture"
                or "extended" in raw_s_type.lower()
                or is_ext_course
            )
            s_is_lab = (not s_is_ext) and (raw_s_type.lower() == "lab" or raw_comp_type == "lab")
            if s_is_lab:
                continue
            s_inst_val = str(s.get("instructor_id") or "").strip()
            if not s_inst_val:
                continue
            s_eg_id = str(s.get("elective_group_id") or "").strip() or None
            eg_obj = elective_groups_by_id.get(s_eg_id) if s_eg_id else None
            s_batch_id = f"eg::{s_eg_id}" if s_eg_id else str(s.get("batch_id") or default_batch_id)
            s_sec_code = str((eg_obj or {}).get("group_code") or s.get("section_code") or "A")
            base_sec = normalize_base_section_code(s_sec_code)
            s_term_id = str(s.get("term_id") or (eg_obj or {}).get("term_id") or "").strip()
            if s_term_id and (s_term_id, s_batch_id, base_sec) not in sibling_lec_by_term_offering:
                sibling_lec_by_term_offering[(s_term_id, s_batch_id, base_sec)] = s_inst_val
            sibling_lec_candidates[(s_batch_id, base_sec)].add(s_inst_val)
        sibling_lec_by_offering = {
            k: next(iter(v))
            for k, v in sibling_lec_candidates.items()
            if len(v) == 1
        }

        for s in c_sessions:
            raw_s_type = str(s.get("session_type") or legacy_ctype)
            raw_comp_type = str(s.get("component_type") or "").lower()
            s_is_ext = (
                raw_comp_type == "extended_lecture"
                or "extended" in raw_s_type.lower()
                or is_ext_course
            )
            s_is_lab = (not s_is_ext) and (raw_s_type.lower() == "lab" or raw_comp_type == "lab")
            raw_spw = s.get("sessions_per_week")
            raw_dur = s.get("duration_minutes")
            req_room_type = s.get("required_room_type")

            if s_is_ext:
                raw_s_type = "Extended Lecture"
                raw_comp_type = "extended_lecture"
                if str(req_room_type or "").lower() == "lab" or not req_room_type:
                    req_room_type = "lecture"
                raw_dur = 180 if (raw_dur is None or int(raw_dur) < 120) else int(raw_dur)
                raw_spw = max(1, lec_cr) if (raw_spw is None or int(raw_spw) <= 0 or int(raw_spw) * raw_dur > max(1, lec_cr) * 180) else int(raw_spw)
            elif is_pure_lab and lec_cr == 0 and lab_cr > 0 and not s_is_lab:
                s_is_lab = True
                raw_s_type = "Lab"
                raw_comp_type = "lab"
                raw_spw = lab_cr
                raw_dur = lab_dur_cfg
                req_room_type = "lab"
            elif (not s_is_lab) and lec_cr > 0:
                if not bool(s.get("is_atomic_session")):
                    raw_spw = lec_cr
                elif raw_spw is None or int(raw_spw) > lec_cr:
                    raw_spw = lec_cr
                if raw_dur is None or int(raw_dur) < 30 or int(raw_dur) > 65:
                    raw_dur = period_len_cfg

            comp_key = "extended_lecture" if s_is_ext else ("lab" if s_is_lab else "lecture")
            s_eg_id = str(s.get("elective_group_id") or "").strip() or None
            eg_obj = elective_groups_by_id.get(s_eg_id) if s_eg_id else None
            s_batch_id = f"eg::{s_eg_id}" if s_eg_id else str(s.get("batch_id") or default_batch_id)
            s_sec_code = str((eg_obj or {}).get("group_code") or s.get("section_code") or "A")
            base_sec = normalize_base_section_code(s_sec_code)
            covered_pairs.add((s_batch_id, base_sec, comp_key))
            s_term_id = str(s.get("term_id") or (eg_obj or {}).get("term_id") or "").strip()
            sibling_lec_inst = (
                (sibling_lec_by_term_offering.get((s_term_id, s_batch_id, base_sec)) if s_term_id else None)
                or sibling_lec_by_offering.get((s_batch_id, base_sec))
                or ""
            )

            if eg_obj:
                eff_inst_id = (
                    s.get("instructor_id")
                    or (sibling_lec_inst if s_is_lab else "")
                    or eg_obj.get("instructor_id")
                    or assigned_inst_id
                    or ""
                )
                eff_eng_id = "" if not s_is_lab else (s.get("lab_engineer_id") or eg_obj.get("lab_engineer_id") or assigned_lab_eng_id or "")
                eff_lab_id = None if not s_is_lab else (s.get("assigned_lab_id") or eg_obj.get("assigned_lab_id") or None)
                enrolled_ids = list(members_by_group.get(s_eg_id, []))
                enrolled_cnt = len(enrolled_ids)
                exp_students = max(1, enrolled_cnt) if enrolled_cnt > 0 else max(1, int(s.get("expected_students") or 1))
                home_batches = sorted(home_batches_by_group.get(s_eg_id, set()) | {str(x) for x in (s.get("shared_group_ids") or []) if x})
            else:
                eff_inst_id = (
                    s.get("instructor_id")
                    or (sibling_lec_inst if s_is_lab else "")
                    or assigned_inst_id
                    or ""
                )
                eff_eng_id = "" if not s_is_lab else (s.get("lab_engineer_id") or assigned_lab_eng_id or "")
                eff_lab_id = None if not s_is_lab else (s.get("assigned_lab_id") or None)
                enrolled_ids = []
                enrolled_cnt = 0
                exp_students = int(s.get("expected_students") or 60)
                home_batches = s.get("shared_group_ids") if isinstance(s.get("shared_group_ids"), list) else []

            if eff_inst_id:
                referenced_instructor_ids.add(str(eff_inst_id))
            if eff_eng_id:
                referenced_instructor_ids.add(str(eff_eng_id))

            pinned_slot = None
            is_locked_row = bool(s.get("is_locked", False)) and not force_reschedule_all
            if is_locked_row:
                slot_json = safe_json_loads(s.get("assigned_slot_json"), None)
                if not isinstance(slot_json, dict) and s.get("assigned_day") and s.get("assigned_start_time") and s.get("assigned_room_id"):
                    slot_json = {
                        "day": s["assigned_day"],
                        "startTime24": s["assigned_start_time"],
                        "roomId": s["assigned_room_id"],
                    }
                if isinstance(slot_json, dict) and slot_json.get("day") and slot_json.get("roomId"):
                    pinned_slot = slot_json

            if not s_eg_id:
                sec_meta = existing_batch_secs.get((s_batch_id, base_sec))
                if sec_meta is None:
                    existing_batch_secs[(s_batch_id, base_sec)] = {
                        "sectionCode": base_sec,
                        "enrollment": exp_students,
                        "termId": s.get("term_id") or "",
                        "programId": s.get("program_id") or "",
                        "instructorId": eff_inst_id if not s_is_lab else "",
                        "labEngineerId": eff_eng_id if s_is_lab else "",
                        "assignedLabId": eff_lab_id if s_is_lab else None,
                    }
                else:
                    if not s_is_lab and eff_inst_id and not sec_meta.get("instructorId"):
                        sec_meta["instructorId"] = eff_inst_id
                    if s_is_lab and eff_eng_id and not sec_meta.get("labEngineerId"):
                        sec_meta["labEngineerId"] = eff_eng_id
                    if s_is_lab and eff_lab_id and not sec_meta.get("assignedLabId"):
                        sec_meta["assignedLabId"] = eff_lab_id
                    if s.get("term_id") and not sec_meta.get("termId"):
                        sec_meta["termId"] = s.get("term_id")
            sec_payload: Dict[str, Any] = {
                "id": s["id"],
                "courseId": c["id"],
                "courseCode": c["code"],
                "termId": s.get("term_id") or (eg_obj or {}).get("term_id") or "",
                "programId": s.get("program_id") or "",
                "departmentId": (eg_obj or {}).get("department_id") or c_dept or "",
                "instructorId": eff_inst_id,
                "labEngineerId": eff_eng_id,
                "assignedLabId": eff_lab_id,
                "assignmentStatus": s.get("assignment_status") or "unassigned",
                "studentGroupId": s_batch_id,
                "sharedGroupIds": home_batches,
                "sectionCode": s_sec_code,
                "sessionType": raw_s_type,
                "componentType": raw_comp_type or comp_key,
                "requiredRoomType": req_room_type or ("lab" if s_is_lab else "lecture"),
                "sessionsPerWeek": raw_spw,
                "durationMinutes": raw_dur,
                "isAtomicSession": bool(s.get("is_atomic_session", False if s_is_ext else s_is_lab)),
                "enrollment": exp_students,
                "expectedStudents": exp_students,
                "isLocked": is_locked_row,
                "pinnedSlot": pinned_slot,
            }
            if s.get("merged_source_session_ids"):
                sec_payload["mergedSourceSessionIds"] = list(s["merged_source_session_ids"])
            if s_eg_id:
                sec_payload["electiveGroupId"] = s_eg_id
                sec_payload["electiveGroupName"] = (eg_obj or {}).get("name") or s_sec_code
                sec_payload["electiveGroupCode"] = (eg_obj or {}).get("group_code") or s_sec_code
                sec_payload["enrolledStudentIds"] = enrolled_ids
                sec_payload["enrolledCount"] = enrolled_cnt
                sec_payload["batchCode"] = (eg_obj or {}).get("group_code") or (eg_obj or {}).get("name") or s_sec_code
            else:
                sec_payload["electiveConflictStudentIds"] = sorted(elective_students_by_batch.get(s_batch_id, set()))
            default_sections.append(sec_payload)

        # Synthesize missing sections for active in-scope elective groups if course_sessions haven't been synced yet
        covered_eg_comps = {
            (str(s.get("elective_group_id") or ""), "extended_lecture" if "extended" in str(s.get("session_type") or "").lower() or str(s.get("component_type") or "").lower() == "extended_lecture" else ("lab" if str(s.get("session_type") or "").lower() == "lab" or str(s.get("component_type") or "").lower() == "lab" else "lecture"))
            for s in c_sessions
            if s.get("elective_group_id")
        }
        for eg in c_egs:
            eg_id = str(eg["id"])
            eg_code = str(eg.get("group_code") or eg.get("name") or "G1")
            eg_name = str(eg.get("name") or eg_code)
            enrolled_ids = list(members_by_group.get(eg_id, []))
            enrolled_cnt = len(enrolled_ids)
            exp_stu = max(1, enrolled_cnt)
            home_batches = sorted(home_batches_by_group.get(eg_id, set()))
            eg_inst = str(eg.get("instructor_id") or assigned_inst_id or "")
            eg_eng = "" if is_ext_course else str(eg.get("lab_engineer_id") or assigned_lab_eng_id or "")
            eg_lab = None if is_ext_course else (eg.get("assigned_lab_id") or None)
            if eg_inst:
                referenced_instructor_ids.add(eg_inst)
            if eg_eng:
                referenced_instructor_ids.add(eg_eng)
            if is_ext_course and (eg_id, "extended_lecture") not in covered_eg_comps:
                default_sections.append(
                    {
                        "id": f"sec-{c['id']}-{eg_id}-ext",
                        "courseId": c["id"],
                        "courseCode": c["code"],
                        "termId": eg.get("term_id") or "",
                        "programId": c.get("program_id") or "",
                        "departmentId": eg.get("department_id") or c_dept or "",
                        "instructorId": eg_inst,
                        "studentGroupId": f"eg::{eg_id}",
                        "sharedGroupIds": home_batches,
                        "sectionCode": eg_code,
                        "batchCode": eg_code,
                        "sessionType": "Extended Lecture",
                        "componentType": "extended_lecture",
                        "requiredRoomType": "lecture",
                        "sessionsPerWeek": max(1, lec_cr),
                        "durationMinutes": 180,
                        "isAtomicSession": False,
                        "enrollment": exp_stu,
                        "expectedStudents": exp_stu,
                        "electiveGroupId": eg_id,
                        "electiveGroupName": eg_name,
                        "electiveGroupCode": eg_code,
                        "enrolledStudentIds": enrolled_ids,
                        "enrolledCount": enrolled_cnt,
                    }
                )
            elif (not is_ext_course) and (lec_cr > 0 or lab_cr == 0) and (eg_id, "lecture") not in covered_eg_comps:
                default_sections.append(
                    {
                        "id": f"sec-{c['id']}-{eg_id}-lec",
                        "courseId": c["id"],
                        "courseCode": c["code"],
                        "termId": eg.get("term_id") or "",
                        "programId": c.get("program_id") or "",
                        "departmentId": eg.get("department_id") or c_dept or "",
                        "instructorId": eg_inst,
                        "studentGroupId": f"eg::{eg_id}",
                        "sharedGroupIds": home_batches,
                        "sectionCode": eg_code,
                        "batchCode": eg_code,
                        "sessionType": "Theory",
                        "componentType": "lecture",
                        "requiredRoomType": "lecture",
                        "sessionsPerWeek": max(1, lec_cr),
                        "durationMinutes": period_len_cfg,
                        "enrollment": exp_stu,
                        "expectedStudents": exp_stu,
                        "electiveGroupId": eg_id,
                        "electiveGroupName": eg_name,
                        "electiveGroupCode": eg_code,
                        "enrolledStudentIds": enrolled_ids,
                        "enrolledCount": enrolled_cnt,
                    }
                )
            if (not is_ext_course) and lab_cr > 0 and (eg_id, "lab") not in covered_eg_comps:
                default_sections.append(
                    {
                        "id": f"sec-{c['id']}-{eg_id}-lab",
                        "courseId": c["id"],
                        "courseCode": c["code"],
                        "termId": eg.get("term_id") or "",
                        "programId": c.get("program_id") or "",
                        "departmentId": eg.get("department_id") or c_dept or "",
                        "instructorId": eg_inst,
                        "labEngineerId": eg_eng,
                        "assignedLabId": eg_lab,
                        "studentGroupId": f"eg::{eg_id}",
                        "sharedGroupIds": home_batches,
                        "sectionCode": eg_code,
                        "batchCode": eg_code,
                        "sessionType": "Lab",
                        "componentType": "lab",
                        "requiredRoomType": "lab",
                        "sessionsPerWeek": lab_cr,
                        "durationMinutes": lab_dur_cfg,
                        "enrollment": exp_stu,
                        "expectedStudents": exp_stu,
                        "electiveGroupId": eg_id,
                        "electiveGroupName": eg_name,
                        "electiveGroupCode": eg_code,
                        "enrolledStudentIds": enrolled_ids,
                        "enrolledCount": enrolled_cnt,
                    }
                )

        is_elective = bool(c.get("is_elective", not c.get("is_compulsory", True)))
        if not is_elective:
            if c_sessions:
                for (b_id, base_sec), meta in existing_batch_secs.items():
                    b_obj = batch_by_id.get(b_id, {})
                    b_size = int(meta.get("enrollment") or b_obj.get("student_count") or 60)
                    if is_ext_course and (b_id, base_sec, "extended_lecture") not in covered_pairs:
                        covered_pairs.add((b_id, base_sec, "extended_lecture"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-{base_sec}-ext",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": meta.get("termId") or "",
                                "programId": meta.get("programId") or "",
                                "instructorId": meta.get("instructorId") or assigned_inst_id or "",
                                "studentGroupId": b_id,
                                "sectionCode": base_sec,
                                "sessionType": "Extended Lecture",
                                "componentType": "extended_lecture",
                                "requiredRoomType": "lecture",
                                "sessionsPerWeek": max(1, lec_cr),
                                "durationMinutes": 180,
                                "isAtomicSession": False,
                                "enrollment": b_size,
                            }
                        )
                    elif (not is_ext_course) and lec_cr > 0 and (b_id, base_sec, "lecture") not in covered_pairs:
                        covered_pairs.add((b_id, base_sec, "lecture"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-{base_sec}-lec",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": meta.get("termId") or "",
                                "programId": meta.get("programId") or "",
                                "instructorId": meta.get("instructorId") or assigned_inst_id or "",
                                "studentGroupId": b_id,
                                "sectionCode": base_sec,
                                "sessionType": "Theory",
                                "componentType": "lecture",
                                "sessionsPerWeek": lec_cr,
                                "durationMinutes": period_len_cfg,
                                "enrollment": b_size,
                            }
                        )
                    if (not is_ext_course) and lab_cr > 0 and (b_id, base_sec, "lab") not in covered_pairs:
                        covered_pairs.add((b_id, base_sec, "lab"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-{base_sec}-lab",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": meta.get("termId") or "",
                                "programId": meta.get("programId") or "",
                                "instructorId": meta.get("instructorId") or assigned_inst_id or "",
                                "labEngineerId": meta.get("labEngineerId") or assigned_lab_eng_id or "",
                                "assignedLabId": meta.get("assignedLabId") or None,
                                "studentGroupId": b_id,
                                "sectionCode": base_sec,
                                "sessionType": "Lab",
                                "componentType": "lab",
                                "requiredRoomType": "lab",
                                "sessionsPerWeek": lab_cr,
                                "durationMinutes": lab_dur_cfg,
                                "enrollment": b_size,
                            }
                        )
            elif c["id"] not in deleted_course_ids:
                for b_obj in target_batches:
                    b_id = b_obj["id"]
                    b_sec = normalize_base_section_code(str(b_obj.get("section") or "A"))
                    b_size = int(b_obj.get("student_count") or 60)
                    if is_ext_course and (b_id, b_sec, "extended_lecture") not in covered_pairs:
                        covered_pairs.add((b_id, b_sec, "extended_lecture"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-ext",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": b_obj.get("term_id") or scope.get("primaryTermId") or "",
                                "programId": b_obj.get("program_id") or "",
                                "instructorId": assigned_inst_id or "",
                                "studentGroupId": b_id,
                                "sectionCode": b_sec,
                                "sessionType": "Extended Lecture",
                                "componentType": "extended_lecture",
                                "requiredRoomType": "lecture",
                                "sessionsPerWeek": max(1, lec_cr),
                                "durationMinutes": 180,
                                "isAtomicSession": False,
                                "enrollment": b_size,
                            }
                        )
                    elif (not is_ext_course) and lec_cr > 0 and (b_id, b_sec, "lecture") not in covered_pairs:
                        covered_pairs.add((b_id, b_sec, "lecture"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-lec",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": b_obj.get("term_id") or scope.get("primaryTermId") or "",
                                "programId": b_obj.get("program_id") or "",
                                "instructorId": assigned_inst_id or "",
                                "studentGroupId": b_id,
                                "sectionCode": b_sec,
                                "sessionType": "Theory",
                                "componentType": "lecture",
                                "sessionsPerWeek": lec_cr,
                                "durationMinutes": period_len_cfg,
                                "enrollment": b_size,
                            }
                        )
                    if (not is_ext_course) and lab_cr > 0 and (b_id, b_sec, "lab") not in covered_pairs:
                        covered_pairs.add((b_id, b_sec, "lab"))
                        default_sections.append(
                            {
                                "id": f"sec-{c['id']}-{b_id}-lab",
                                "courseId": c["id"],
                                "courseCode": c["code"],
                                "termId": b_obj.get("term_id") or scope.get("primaryTermId") or "",
                                "programId": b_obj.get("program_id") or "",
                                "instructorId": assigned_inst_id or "",
                                "labEngineerId": assigned_lab_eng_id or "",
                                "assignedLabId": None,
                                "studentGroupId": b_id,
                                "sectionCode": b_sec,
                                "sessionType": "Lab",
                                "componentType": "lab",
                                "requiredRoomType": "lab",
                                "sessionsPerWeek": lab_cr,
                                "durationMinutes": lab_dur_cfg,
                                "enrollment": b_size,
                                "electiveConflictStudentIds": sorted(elective_students_by_batch.get(b_id, set())),
                            }
                        )

        # Ensure all non-elective synthesized sections also carry electiveConflictStudentIds
        for ds in default_sections:
            if ds.get("courseId") == c["id"] and not ds.get("electiveGroupId") and "electiveConflictStudentIds" not in ds:
                ds_bid = str(ds.get("studentGroupId") or "")
                ds["electiveConflictStudentIds"] = sorted(elective_students_by_batch.get(ds_bid, set()))

    inst_prefs_by_iid = {
        str(p.get("instructor_id") or p.get("instructorId")): p
        for p in db_inst_prefs
        if p.get("instructor_id") or p.get("instructorId")
    }
    normalized_instructors: List[Dict[str, Any]] = []
    for inst in db_instructors:
        iid = str(inst.get("id") or "")
        inst_dept = str(inst.get("department_id") or "").strip()
        if (
            scope["mode"] != "whole_university"
            and scoped_dept_id
            and inst_dept
            and inst_dept != scoped_dept_id
            and iid not in referenced_instructor_ids
        ):
            # Still retain cross-dept instructors referenced by in-scope sessions; exclude unreferenced ones only if department_wise
            if scope["mode"] == "department_wise":
                continue
        prior_hours = (cross_locks.get("instructor_weekly_hours") or {}).get(iid, 0.0)
        eff_max_weekly = max(
            0.0,
            float(inst.get("max_weekly_hours") or 50) - float(prior_hours),
        )
        ipref = inst_prefs_by_iid.get(iid) or {}
        max_consec = ipref.get("max_consecutive_hours") or ipref.get("avoid_back_to_back_more_than") or inst.get("max_consecutive_hours")
        normalized_instructors.append(
            {
                **inst,
                "isActive": bool(inst.get("is_active", True)),
                "staffCode": inst.get("staff_code") or "",
                "max_weekly_hours": eff_max_weekly,
                "maxWeeklyHours": eff_max_weekly,
                "priorPublishedHours": prior_hours,
                "unavailable_slots": unavail_inst.get(iid, []),
                "max_consecutive_hours": max_consec,
                "preferred_days": ipref.get("preferred_days") or inst.get("preferred_days"),
                "preferred_start_time": ipref.get("preferred_start_time") or inst.get("preferred_start_time"),
                "preferred_end_time": ipref.get("preferred_end_time") or inst.get("preferred_end_time"),
                "prefer_compact_schedule": ipref.get("prefer_compact_schedule") if "prefer_compact_schedule" in ipref else inst.get("prefer_compact_schedule", False),
            }
        )

    normalized_rooms: List[Dict[str, Any]] = []
    for r in db_classrooms:
        rtype = str(r.get("room_type") or "lecture").lower()
        normalized_rooms.append(
            {
                "id": r["id"],
                "code": r.get("code") or r["id"],
                "name": r["name"],
                "capacity": int(r.get("capacity") or 60),
                "type": "lab" if "lab" in rtype else "lecture",
                "equipment": equip_by_room.get(r["id"], ["Projector"]),
                "isAvailable": bool(r.get("is_available", True)),
            }
        )
    for lab in db_labs:
        normalized_rooms.append(
            {
                "id": lab["id"],
                "code": lab.get("code") or lab["id"],
                "name": lab["name"],
                "capacity": int(lab.get("capacity") or 40),
                "type": "lab",
                "assignedLabEngineerId": lab.get("assigned_lab_engineer_id"),
                "equipment": equip_by_room.get(lab["id"], ["Workstations"]),
                "isAvailable": bool(lab.get("is_available", True)),
            }
        )

    normalized_groups: List[Dict[str, Any]] = []
    for b in scoped_batches:
        normalized_groups.append(
            {
                "id": b["id"],
                "batchId": b["id"],
                "code": b.get("code") or b["id"],
                "name": b.get("name") or b.get("code") or b["id"],
                "departmentId": resolve_batch_department_id(b, db_departments, db_programs),
                "programId": b.get("program_id") or "",
                "termId": b.get("term_id") or "",
                "departmentCode": b.get("department_code") or "",
                "semester": int(b.get("semester") or 1),
                "section": str(b.get("section") or "A"),
                "size": int(b.get("student_count") or 60),
            }
        )

    w_raw = dict(body.get("weights") or {})
    if not w_raw and constraints_config.get("softRules"):
        soft_rules = constraints_config["softRules"]
        for rk, rmeta in soft_rules.items():
            if not isinstance(rmeta, dict):
                continue
            scale = (max(0.0, float(rmeta.get("weight", 50.0))) / 100.0) if rmeta.get("enabled", True) else 0.0
            if "gap" in rk or "compact" in rk:
                w_raw.setdefault("student_gap_minimization", round(max(0.0, min(1.0, 0.20 + scale * 0.30)), 4) if rmeta.get("enabled", True) else 0.0)
            elif "fair" in rk or "equity" in rk:
                w_raw.setdefault("student_fairness", round(max(0.0, min(1.0, 0.10 + scale * 0.30)), 4) if rmeta.get("enabled", True) else 0.0)
            elif "instructor" in rk or "workload" in rk or "balance" in rk:
                w_raw.setdefault("instructor_balance", round(max(0.0, min(1.0, 0.10 + scale * 0.20)), 4) if rmeta.get("enabled", True) else 0.0)
            elif "room" in rk or "util" in rk:
                w_raw.setdefault("room_utilization", round(max(0.0, min(1.0, 0.05 + scale * 0.20)), 4) if rmeta.get("enabled", True) else 0.0)
            elif "pref" in rk:
                w_raw.setdefault("preferences", round(max(0.0, min(1.0, 0.05 + scale * 0.20)), 4) if rmeta.get("enabled", True) else 0.0)

    weights = OptimizationWeights(
        student_gap_minimization=float(w_raw.get("student_gap_minimization", 0.35)),
        student_fairness=float(w_raw.get("student_fairness", 0.25)),
        instructor_balance=float(w_raw.get("instructor_balance", 0.20)),
        room_utilization=float(w_raw.get("room_utilization", 0.15)),
        preferences=float(w_raw.get("preferences", 0.15)),
    )

    if allow_payload_overrides:
        courses = body.get("courses") if isinstance(body.get("courses"), list) and body.get("courses") else normalized_courses
        sections = body.get("sections") if isinstance(body.get("sections"), list) and body.get("sections") else default_sections
        rooms_raw = body.get("classrooms") if isinstance(body.get("classrooms"), list) and body.get("classrooms") else normalized_rooms
        student_groups = body.get("studentGroups") if isinstance(body.get("studentGroups"), list) and body.get("studentGroups") else normalized_groups
        instructors = body.get("instructors") if isinstance(body.get("instructors"), list) and body.get("instructors") else normalized_instructors
        student_prefs = body.get("studentPreferences") if isinstance(body.get("studentPreferences"), list) else db_student_prefs
        inst_prefs = body.get("instructorPreferences") if isinstance(body.get("instructorPreferences"), list) else db_inst_prefs
        eff_unavail_inst = body.get("unavailableInstructorSlots") or dict(unavail_inst)
        eff_unavail_room = body.get("unavailableRoomSlots") or dict(unavail_room)
    else:
        courses = normalized_courses
        sections = default_sections
        rooms_raw = normalized_rooms
        student_groups = normalized_groups
        instructors = normalized_instructors
        student_prefs = db_student_prefs
        inst_prefs = db_inst_prefs
        eff_unavail_inst = dict(unavail_inst)
        eff_unavail_room = dict(unavail_room)

    return {
        "sections": sections,
        "courses": courses,
        "rooms_raw": rooms_raw,
        "student_groups": student_groups,
        "instructors": instructors,
        "student_preferences": student_prefs,
        "instructor_preferences": inst_prefs,
        "unavailable_instructor_slots": eff_unavail_inst,
        "unavailable_room_slots": eff_unavail_room,
        "time_config": time_config,
        "weights": weights,
        "voting_traceability": voting_traceability,
        "voting_excluded": voting_excluded,
        "voting_config": voting_config,
        "scope": scope,
        "cross_scope_locks": cross_locks,
        "scheduling_constraints": db_constraints,
        "constraints_config": constraints_config,
        "raw_course_sessions_by_id": {str(s["id"]): s for s in db_sessions if s.get("id")},
        "raw_courses_by_id": {str(c["id"]): c for c in db_courses if c.get("id")},
        "raw_batches_by_id": {str(b["id"]): b for b in db_batches if b.get("id")},
    }
