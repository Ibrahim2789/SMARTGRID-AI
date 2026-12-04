"""Targeted, deduplicated operational notifications service (Supabase PostgreSQL)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from app.deps import ADMIN_ROLES, CATALOG_MANAGER_ROLES, safe_insert_optional, safe_select_optional
from database import now_iso

ALLOWED_NOTIFICATION_TYPES = {
    "timetable_published",
    "timetable_update",
    "disruption_alert",
    "preference_reminder",
    "voting_update",
}


def resolve_admin_user_ids(client: Any, uni_id: str) -> List[str]:
    users = safe_select_optional(
        client,
        "users",
        filters={"institution_id": f"eq.{uni_id}", "is_active": "eq.true"},
        select="id,role",
    )
    allowed = {r.lower() for r in CATALOG_MANAGER_ROLES}
    return [str(u["id"]) for u in users if u.get("id") and str(u.get("role") or "").lower() in allowed]


def resolve_instructor_user_ids(
    client: Any,
    uni_id: str,
    instructor_ids: Iterable[str],
) -> List[str]:
    target_ids = {str(x).strip() for x in instructor_ids if str(x or "").strip()}
    if not target_ids:
        return []
    inst_rows = safe_select_optional(
        client,
        "instructors",
        filters={"institution_id": f"eq.{uni_id}"},
        select="id,user_id,email",
    )
    user_rows = safe_select_optional(
        client,
        "users",
        filters={"institution_id": f"eq.{uni_id}", "is_active": "eq.true"},
        select="id,email,role",
    )
    uid_by_email = {
        str(u.get("email") or "").strip().lower(): str(u["id"])
        for u in user_rows
        if u.get("id") and u.get("email")
    }
    valid_user_ids = {str(u["id"]) for u in user_rows if u.get("id")}

    resolved: List[str] = []
    seen: Set[str] = set()
    for inst in inst_rows:
        iid = str(inst.get("id") or "")
        if iid not in target_ids:
            continue
        uid = str(inst.get("user_id") or "").strip()
        if not uid or uid not in valid_user_ids:
            email = str(inst.get("email") or "").strip().lower()
            uid = uid_by_email.get(email, "")
        if uid and uid in valid_user_ids and uid not in seen:
            seen.add(uid)
            resolved.append(uid)
    return resolved


def resolve_student_user_ids_for_batches(
    client: Any,
    uni_id: str,
    batch_ids: Iterable[str],
) -> List[str]:
    target_batches = {str(x).strip() for x in batch_ids if str(x or "").strip()}
    if not target_batches:
        return []
    users = safe_select_optional(
        client,
        "users",
        filters={"institution_id": f"eq.{uni_id}", "is_active": "eq.true"},
        select="id,role,batch_id,email",
    )
    students = safe_select_optional(
        client,
        "students",
        filters={"institution_id": f"eq.{uni_id}"},
        select="user_id,batch_id,email",
    )
    uid_by_email = {
        str(u.get("email") or "").strip().lower(): str(u["id"])
        for u in users
        if u.get("id") and u.get("email")
    }
    valid_user_ids = {str(u["id"]) for u in users if u.get("id")}

    resolved: List[str] = []
    seen: Set[str] = set()

    for u in users:
        uid = str(u.get("id") or "")
        role = str(u.get("role") or "").lower()
        bid = str(u.get("batch_id") or "").strip()
        if uid and role in ("student", "br") and bid in target_batches and uid not in seen:
            seen.add(uid)
            resolved.append(uid)

    for st in students:
        bid = str(st.get("batch_id") or "").strip()
        if bid not in target_batches:
            continue
        uid = str(st.get("user_id") or "").strip()
        if not uid or uid not in valid_user_ids:
            uid = uid_by_email.get(str(st.get("email") or "").strip().lower(), "")
        if uid and uid in valid_user_ids and uid not in seen:
            seen.add(uid)
            resolved.append(uid)

    return resolved


def create_targeted_notifications(
    client: Any,
    institution_id: str,
    recipients: Iterable[Tuple[Optional[str], Optional[str]]],
    title: str,
    message: str,
    notification_type: str = "timetable_update",
    created_at: Optional[str] = None,
    exclude_user_id: Optional[str] = None,
) -> int:
    if not institution_id or not title or not message:
        return 0
    n_type = notification_type if notification_type in ALLOWED_NOTIFICATION_TYPES else "timetable_update"
    ts = created_at or now_iso()

    # Check recent notifications to avoid duplicate spam across retries
    recent = safe_select_optional(
        client,
        "notifications",
        filters={"institution_id": f"eq.{institution_id}", "is_read": "eq.false"},
        select="recipient_user_id,recipient_role,title,message,created_at",
        order="created_at.desc",
        limit=60,
    )
    now_dt = datetime.now(timezone.utc)
    recent_keys: Set[Tuple[Optional[str], Optional[str], str, str]] = set()
    for row in recent:
        c_at = str(row.get("created_at") or "")
        is_recent = True
        if c_at:
            try:
                parsed = datetime.fromisoformat(c_at.replace("Z", "+00:00"))
                is_recent = (now_dt - parsed).total_seconds() < 600
            except Exception:
                is_recent = False
        if is_recent:
            recent_keys.add((
                row.get("recipient_user_id"),
                row.get("recipient_role"),
                str(row.get("title") or ""),
                str(row.get("message") or ""),
            ))

    rows_to_insert: List[Dict[str, Any]] = []
    seen_targets: Set[Tuple[Optional[str], Optional[str]]] = set()
    for rec_uid, rec_role in recipients:
        clean_uid = str(rec_uid).strip() if rec_uid else None
        clean_role = str(rec_role).strip() if rec_role else None
        if exclude_user_id and clean_uid and clean_uid == str(exclude_user_id):
            continue
        target_key = (clean_uid, clean_role)
        if target_key in seen_targets:
            continue
        seen_targets.add(target_key)
        dedupe_key = (clean_uid, clean_role, title, message)
        if dedupe_key in recent_keys:
            continue
        rows_to_insert.append(
            {
                "institution_id": institution_id,
                "recipient_user_id": clean_uid,
                "recipient_role": clean_role,
                "title": title,
                "message": message,
                "notification_type": n_type,
                "is_read": False,
                "created_at": ts,
            }
        )

    if not rows_to_insert:
        return 0
    safe_insert_optional(client, "notifications", rows_to_insert)
    return len(rows_to_insert)
