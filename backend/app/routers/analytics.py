"""Analytics overview and user notifications endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

from typing import Any, Dict

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    assert_department_access,
    assert_institution_access,
    get_authorized_department_ids,
    get_query_param,
    is_department_admin,
    raise_supabase_http_error,
    require_auth_user,
    resolve_batch_department_id,
    scoped_uni_id,
)
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["analytics"])


@router.get("/api/analytics/overview")
def get_analytics_overview(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    requested_dept = get_query_param(request, "departmentId", "").strip()
    if is_department_admin(auth_user):
        auth_depts = get_authorized_department_ids(auth_user)
        if not auth_depts:
            raise HTTPException(status_code=403, detail={"error": "No department assigned to this Department Admin account."})
        if requested_dept:
            assert_department_access(auth_user, requested_dept, "department analytics")
            department_id = requested_dept
        else:
            department_id = auth_depts[0]
    else:
        department_id = requested_dept

    client = require_supabase_client()

    try:
        latest_run = client.select_one(
            "optimization_runs",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
        )
        all_depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
        all_progs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
        all_batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
        all_courses = client.select("courses", filters={"institution_id": f"eq.{uni_id}"})
        all_instructors = client.select("instructors", filters={"institution_id": f"eq.{uni_id}"})

        if department_id:
            scoped_batches = [
                b for b in all_batches
                if resolve_batch_department_id(b, all_depts, all_progs) == department_id
            ]
            scoped_courses = [
                c for c in all_courses
                if str(c.get("department_id") or "") == department_id
            ]
            scoped_instructors = [
                i for i in all_instructors
                if str(i.get("department_id") or "") == department_id
            ]
            scoped_batch_ids = {str(b.get("id")) for b in scoped_batches if b.get("id")}
            total_batches = len(scoped_batches)
            total_courses = len(scoped_courses)
            total_instructors = len(scoped_instructors)
            inst_polls = client.select("polls", filters={"institution_id": f"eq.{uni_id}"}, select="id,batch_id")
            dept_poll_ids = [p["id"] for p in inst_polls if str(p.get("batch_id") or "") in scoped_batch_ids]
        else:
            total_batches = len(all_batches)
            total_courses = len(all_courses)
            total_instructors = len(all_instructors)
            inst_polls = client.select("polls", filters={"institution_id": f"eq.{uni_id}"}, select="id")
            dept_poll_ids = [p["id"] for p in inst_polls if p.get("id")]

        total_rooms = client.count("classrooms", filters={"institution_id": f"eq.{uni_id}"}) + client.count(
            "laboratories", filters={"institution_id": f"eq.{uni_id}"}
        )
        total_votes = (
            client.count("poll_votes", filters={"poll_id": f"in.({','.join(dept_poll_ids)})"})
            if dept_poll_ids
            else 0
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    params = (latest_run.get("parameters") if latest_run and isinstance(latest_run.get("parameters"), dict) else {}) or {}
    summary_metrics = params.get("summaryMetrics") or {}
    hist = params.get("fitnessHistory") or []

    assignment_readiness: Dict[str, Any] = {}
    staff_workload_summary: list[Dict[str, Any]] = []
    try:
        from app.services.assignment_validation import (
            build_assignment_workspace_payload,
            load_institution_assignment_context,
        )

        ctx = load_institution_assignment_context(client, uni_id)
        ws = build_assignment_workspace_payload(ctx, department_id=department_id)
        assignment_readiness = ws.get("summary") or {}
        dept_code_match = next((d.get("code") for d in all_depts if d.get("id") == department_id), "") if department_id else ""
        staff_workload_summary = [
            {
                "id": s["id"],
                "name": s["name"],
                "staffRole": s["staffRole"],
                "departmentCode": s["departmentCode"],
                "currentWeeklyHours": s["currentWeeklyHours"],
                "maxWeeklyHours": s["maxWeeklyHours"],
                "utilizationPct": s["utilizationPct"],
                "assignedCoursesCount": s["assignedCoursesCount"],
            }
            for s in (ws.get("staffDirectory") or [])
            if not department_id or s.get("departmentId") == department_id or (dept_code_match and s.get("departmentCode") == dept_code_match)
        ]
    except Exception:
        assignment_readiness = {}
        staff_workload_summary = []

    return {
        "universityId": uni_id,
        "departmentId": department_id or None,
        "catalogSummary": {
            "batches": total_batches,
            "courses": total_courses,
            "classrooms": total_rooms,
            "instructors": total_instructors,
            "studentVotesCast": total_votes,
        },
        "assignmentReadiness": assignment_readiness,
        "staffWorkloadSummary": staff_workload_summary,
        "latestOptimizationRun": {
            "id": latest_run["id"] if latest_run else None,
            "algorithmPipeline": latest_run["algorithm"] if latest_run else "hybrid_dsatur_ga_sa",
            "dsaturInitialFitness": hist[0] if hist else summary_metrics.get("totalScore"),
            "gaBestFitness": hist[-1] if hist else summary_metrics.get("totalScore"),
            "saFinalFitness": summary_metrics.get("totalScore"),
            "hardConstraintViolations": latest_run["hard_constraint_violations"] if latest_run else 0,
            "executionTimeMs": latest_run["execution_time_ms"] if latest_run else 0,
            "metrics": summary_metrics,
        },
    }


@router.get("/api/notifications")
def list_notifications(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    user_id = auth_user.get("userId")
    role = auth_user.get("role")
    client = require_supabase_client()

    try:
        all_rows = client.select(
            "notifications",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=50,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    filtered = [
        r
        for r in all_rows
        if (r.get("recipient_user_id") is None or r.get("recipient_user_id") == user_id)
        and (r.get("recipient_role") is None or r.get("recipient_role") == role)
    ]
    return {"notifications": filtered}


@router.patch("/api/notifications/{notificationId}/read")
def mark_notification_read(notificationId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    client = require_supabase_client()
    try:
        existing = client.select_one("notifications", filters={"id": f"eq.{notificationId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Notification not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        rec_user = existing.get("recipient_user_id")
        if rec_user and rec_user != auth_user.get("userId"):
            raise HTTPException(
                status_code=403,
                detail={"error": "Access denied: Notification belongs to another user."},
            )
        client.update("notifications", {"id": f"eq.{notificationId}"}, {"is_read": True})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Notification marked as read."}
