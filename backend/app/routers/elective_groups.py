"""
Elective Groups API Router (Supabase PostgreSQL).

Admin/Timetable Manager/Department Admin endpoints:
- GET    /api/elective-groups
- GET    /api/elective-groups/eligible-students
- POST   /api/elective-groups
- PATCH  /api/elective-groups/{groupId}
- DELETE /api/elective-groups/{groupId}
- POST   /api/elective-groups/{groupId}/members
- DELETE /api/elective-groups/{groupId}/members/{studentId}

Authenticated self-view endpoint:
- GET    /api/elective-groups/my
"""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional, Set

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_department_access,
    assert_institution_access,
    get_authorized_department_ids,
    get_query_param,
    is_department_admin,
    normalize_system_role,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    safe_json_loads,
    sanitize_term_id,
    scoped_uni_id,
    write_audit_log,
)
from app.services.elective_groups_service import (
    _elective_course_profile,
    _normalize_id_list,
    _normalize_int_list,
    build_elective_groups_payload,
    delete_elective_group_safely,
    evaluate_student_for_group,
    load_elective_groups_context,
    resolve_student_directory,
    sync_elective_group_course_sessions,
)
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["elective-groups"])


def _resolve_dept_filter(auth_user: Dict[str, Any], requested_dept_id: str) -> str:
    req = str(requested_dept_id or "").strip()
    if not is_department_admin(auth_user):
        return req
    auth_depts = get_authorized_department_ids(auth_user)
    if not auth_depts:
        raise HTTPException(
            status_code=403,
            detail={"error": "Your Department Administrator account has no assigned department."},
        )
    if req and req != "all":
        assert_department_access(auth_user, req, "elective groups")
        return req
    return auth_depts[0]


def _validate_group_staff_and_lab(
    course: Dict[str, Any],
    instructors: List[Dict[str, Any]],
    labs: List[Dict[str, Any]],
    *,
    instructor_id: Optional[str],
    lab_engineer_id: Optional[str],
    assigned_lab_id: Optional[str],
    capacity: int,
) -> Tuple_staff_result:
    _, _, _, _, _, requires_lab = _elective_course_profile(course)
    inst_by_id = {str(i["id"]): i for i in instructors if i.get("id")}
    lab_by_id = {str(l["id"]): l for l in labs if l.get("id")}

    clean_inst = str(instructor_id or "").strip() or None
    clean_eng = None if not requires_lab else (str(lab_engineer_id or "").strip() or None)
    clean_lab = None if not requires_lab else (str(assigned_lab_id or "").strip() or None)

    if clean_inst:
        ins = inst_by_id.get(clean_inst)
        if not ins:
            raise HTTPException(status_code=422, detail={"error": f"Selected instructor ({clean_inst}) was not found."})
        if not bool(ins.get("is_active", True)):
            raise HTTPException(status_code=422, detail={"error": f"Instructor '{ins.get('name')}' is inactive and cannot be assigned."})
        if str(ins.get("staff_role") or "faculty").lower() == "lab_engineer":
            raise HTTPException(status_code=422, detail={"error": f"'{ins.get('name')}' is designated as a Lab Engineer and cannot lead lectures."})
        qual_courses = {str(x).strip().upper() for x in safe_json_loads(ins.get("qualified_course_ids"), []) if x}
        if qual_courses:
            cid_u = str(course.get("id") or "").strip().upper()
            ccode_u = str(course.get("code") or "").strip().upper()
            if cid_u not in qual_courses and ccode_u not in qual_courses:
                raise HTTPException(
                    status_code=422,
                    detail={"error": f"'{ins.get('name')}' is not listed as qualified to teach {course.get('code')}."},
                )

    if clean_eng:
        eng = inst_by_id.get(clean_eng)
        if not eng:
            raise HTTPException(status_code=422, detail={"error": f"Selected lab engineer ({clean_eng}) was not found."})
        if not bool(eng.get("is_active", True)):
            raise HTTPException(status_code=422, detail={"error": f"Lab engineer '{eng.get('name')}' is inactive."})

    if clean_lab:
        lab = lab_by_id.get(clean_lab)
        if not lab:
            raise HTTPException(status_code=422, detail={"error": f"Selected laboratory ({clean_lab}) was not found."})
        if not bool(lab.get("is_available", True)):
            raise HTTPException(status_code=422, detail={"error": f"Laboratory '{lab.get('code')}' is currently unavailable."})
        lab_cap = int(lab.get("capacity") or 0)
        if lab_cap < capacity:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Laboratory '{lab.get('code')}' capacity ({lab_cap}) is below group capacity ({capacity})."},
            )

    return clean_inst, clean_eng, clean_lab


Tuple_staff_result = tuple[Optional[str], Optional[str], Optional[str]]


@router.get("/api/elective-groups")
def list_elective_groups(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    course_id = get_query_param(request, "courseId", "")
    term_id = get_query_param(request, "termId", "")
    department_id = _resolve_dept_filter(auth_user, get_query_param(request, "departmentId", ""))
    search = get_query_param(request, "search", "")

    client = require_supabase_client()
    try:
        ctx = load_elective_groups_context(client, uni_id)
        groups = build_elective_groups_payload(
            ctx,
            course_id=course_id,
            term_id=term_id,
            department_id=department_id,
            search=search,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    elective_courses = []
    for c in ctx.get("courses") or []:
        is_elec = bool(c.get("is_elective", not c.get("is_compulsory", True)))
        if not is_elec:
            continue
        if department_id and department_id != "all" and str(c.get("department_id") or "") != department_id:
            continue
        ctype, lec_cr, lab_cr, lec_hrs, lab_hrs, requires_lab = _elective_course_profile(c)
        elective_courses.append(
            {
                "id": c["id"],
                "code": c.get("code") or "",
                "title": c.get("title") or "",
                "departmentId": c.get("department_id") or "",
                "programId": c.get("program_id") or "",
                "semester": c.get("semester_number"),
                "courseType": ctype,
                "creditHours": int(c.get("credit_hours") or max(1, lec_cr + lab_cr)),
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "lectureHours": lec_hrs,
                "labHours": lab_hrs,
                "requiresLecture": ctype == "extended_lecture" or lec_cr > 0,
                "requiresLab": requires_lab,
                "isExtendedLecture": ctype == "extended_lecture",
            }
        )

    return {
        "universityId": uni_id,
        "groups": groups,
        "electiveCourses": elective_courses,
        "summary": {
            "totalGroups": len(groups),
            "totalEnrolledStudents": sum(int(g.get("enrolledCount") or 0) for g in groups),
            "totalCapacity": sum(int(g.get("capacity") or 0) for g in groups),
            "unassignedInstructorCount": sum(1 for g in groups if g.get("requiresLecture") and not g.get("instructorId")),
            "electiveCoursesCount": len(elective_courses),
        },
    }


@router.get("/api/elective-groups/my")
def get_my_elective_groups(request: Request) -> Dict[str, Any]:
    """Read-only endpoint returning elective groups for the authenticated Faculty/Student/BR."""
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    role = normalize_system_role(auth_user.get("role"))
    user_id = str(auth_user.get("userId") or "")
    user_email = str(auth_user.get("email") or "").strip().lower()

    client = require_supabase_client()
    try:
        ctx = load_elective_groups_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    if role in ("student", "br"):
        groups = build_elective_groups_payload(ctx, enrolled_student_id=user_id)
        safe_groups = [
            {
                "id": g["id"],
                "universityId": g["universityId"],
                "courseId": g["courseId"],
                "courseCode": g["courseCode"],
                "courseTitle": g["courseTitle"],
                "courseType": g["courseType"],
                "creditHours": g["creditHours"],
                "termId": g["termId"],
                "termName": g["termName"],
                "name": g["name"],
                "groupCode": g["groupCode"],
                "capacity": g["capacity"],
                "enrolledCount": g["enrolledCount"],
                "instructorName": g["instructorName"],
                "labEngineerName": g["labEngineerName"],
                "assignedLabName": g["assignedLabName"],
                "primarySessionId": g["primarySessionId"],
                "isActive": g["isActive"],
            }
            for g in groups
        ]
        return {"universityId": uni_id, "role": role, "groups": safe_groups}

    if role in FACULTY_ROLES or role == "lab_engineer":
        matched_inst = next(
            (
                i
                for i in (ctx.get("instructors") or [])
                if (i.get("user_id") and str(i["user_id"]) == user_id)
                or (user_email and str(i.get("email") or "").strip().lower() == user_email)
            ),
            None,
        )
        if not matched_inst:
            return {"universityId": uni_id, "role": role, "groups": []}
        groups = build_elective_groups_payload(ctx, assigned_instructor_id=str(matched_inst["id"]))
        safe_groups = [
            {
                **{k: v for k, v in g.items() if k != "enrolledStudents"},
                "enrolledStudents": [
                    {
                        "studentId": st["studentId"],
                        "name": st["name"],
                        "registrationNumber": st["registrationNumber"],
                        "homeBatchCode": st["homeBatchCode"],
                        "departmentCode": st["departmentCode"],
                        "sectionName": st["sectionName"],
                    }
                    for st in (g.get("enrolledStudents") or [])
                ],
            }
            for g in groups
        ]
        return {"universityId": uni_id, "role": role, "groups": safe_groups}

    # Admin roles fall back to full summary
    groups = build_elective_groups_payload(ctx)
    return {"universityId": uni_id, "role": role, "groups": groups}


@router.get("/api/elective-groups/eligible-students")
def list_eligible_students_for_elective_group(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    group_id = get_query_param(request, "groupId", "").strip()
    course_id = get_query_param(request, "courseId", "").strip()
    term_id = get_query_param(request, "termId", "").strip()
    department_id = get_query_param(request, "departmentId", "").strip()
    program_id = get_query_param(request, "programId", "").strip()
    academic_batch_id = get_query_param(request, "academicBatchId", "").strip()
    batch_code_f = get_query_param(request, "batchCode", "").strip().upper()
    section_id = get_query_param(request, "sectionId", "").strip()
    search = get_query_param(request, "search", "").strip().lower()

    client = require_supabase_client()
    try:
        ctx = load_elective_groups_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    groups_by_id = {str(g["id"]): g for g in (ctx.get("elective_groups") or []) if g.get("id")}
    target_group = groups_by_id.get(group_id) if group_id else None
    if group_id and not target_group:
        raise HTTPException(status_code=404, detail={"error": "Elective group not found."})

    if target_group:
        course_id = str(target_group.get("course_id") or "")
        term_id = str(target_group.get("term_id") or "")

    course_row = next((c for c in (ctx.get("courses") or []) if str(c.get("id")) == course_id), None)
    if not course_row:
        raise HTTPException(status_code=404, detail={"error": "Elective course not found."})

    mock_group = target_group or {
        "id": "",
        "course_id": course_id,
        "term_id": term_id,
        "eligible_department_ids": [],
        "eligible_program_ids": [],
        "eligible_semesters": [],
    }

    current_members: Set[str] = set()
    competing_by_student: Dict[str, Dict[str, Any]] = {}
    for m in ctx.get("elective_group_members") or []:
        sid = str(m.get("student_id") or "").strip()
        mgid = str(m.get("elective_group_id") or "").strip()
        m_grp = groups_by_id.get(mgid)
        if not sid or not m_grp:
            continue
        if group_id and mgid == group_id:
            current_members.add(sid)
            continue
        same_course = str(m_grp.get("course_id") or "") == course_id
        m_term = str(m_grp.get("term_id") or "")
        same_term = (not term_id) or (not m_term) or (m_term == term_id)
        if same_course and same_term and m_grp.get("is_active", True):
            competing_by_student[sid] = m_grp

    student_dir, _ = resolve_student_directory(ctx)
    students_out: List[Dict[str, Any]] = []
    for st in student_dir.values():
        if department_id and department_id != "all" and st.get("departmentId") != department_id:
            continue
        if program_id and program_id != "all" and st.get("programId") != program_id:
            continue
        if academic_batch_id and academic_batch_id != "all" and st.get("academicBatchId") != academic_batch_id:
            continue
        if batch_code_f and batch_code_f != "ALL" and st.get("batchCode") != batch_code_f:
            continue
        if section_id and section_id != "all" and st.get("homeBatchId") != section_id:
            continue
        if search:
            hay = " ".join(
                [
                    st.get("name", ""),
                    st.get("email", ""),
                    st.get("registrationNumber", ""),
                    st.get("homeBatchCode", ""),
                    st.get("sectionName", ""),
                    st.get("programCode", ""),
                    st.get("departmentCode", ""),
                ]
            ).lower()
            if search not in hay:
                continue

        ev = evaluate_student_for_group(st, mock_group, course_row, current_members, competing_by_student)
        students_out.append(
            {
                **st,
                "eligible": ev["eligible"],
                "reasonCode": ev["reasonCode"],
                "reason": ev["reason"],
                "conflictGroup": ev["conflictGroup"],
                "alreadyInGroup": ev["reasonCode"] == "already_in_group",
            }
        )

    students_out.sort(key=lambda x: (x.get("departmentCode", ""), x.get("homeBatchCode", ""), x.get("name", "")))
    return {
        "universityId": uni_id,
        "groupId": group_id or None,
        "courseId": course_id,
        "students": students_out,
        "counts": {
            "total": len(students_out),
            "eligible": sum(1 for s in students_out if s["eligible"]),
            "alreadyInGroup": sum(1 for s in students_out if s["alreadyInGroup"]),
            "conflictingGroup": sum(1 for s in students_out if s["reasonCode"] == "conflicting_elective_group"),
            "ineligible": sum(1 for s in students_out if not s["eligible"] and not s["alreadyInGroup"] and s["reasonCode"] != "conflicting_elective_group"),
        },
    }


@router.post("/api/elective-groups")
async def create_elective_group(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))

    course_id = str(body.get("courseId") or "").strip()
    name = str(body.get("name") or "").strip()
    group_code = str(body.get("groupCode") or "").strip()
    if not course_id:
        raise HTTPException(status_code=400, detail={"error": "Select an elective course."})
    if not name:
        raise HTTPException(status_code=400, detail={"error": "Group name is required (e.g., AI Group 1)."})

    try:
        capacity = int(body.get("capacity") or 50)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail={"error": "Capacity must be a positive integer."})
    if capacity < 1:
        raise HTTPException(status_code=400, detail={"error": "Capacity must be at least 1 student."})

    client = require_supabase_client()
    try:
        ctx = load_elective_groups_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    course = next((c for c in (ctx.get("courses") or []) if str(c.get("id")) == course_id), None)
    if not course:
        raise HTTPException(status_code=404, detail={"error": "Elective course not found."})
    if not bool(course.get("is_elective", not course.get("is_compulsory", True))):
        raise HTTPException(
            status_code=422,
            detail={"error": f"Course '{course.get('code')} — {course.get('title')}' is compulsory, not an elective."},
        )

    eff_dept_id = str(body.get("departmentId") or course.get("department_id") or "").strip() or None
    if is_department_admin(auth_user):
        assert_department_access(auth_user, eff_dept_id or course.get("department_id"), "elective groups")

    semesters = ctx.get("semesters") or []
    valid_term_ids = {str(s["id"]) for s in semesters if s.get("id")}
    eff_term = sanitize_term_id(body.get("termId"), valid_term_ids) or (semesters[0]["id"] if semesters else None)

    existing_same_course = [
        g for g in (ctx.get("elective_groups") or [])
        if str(g.get("course_id") or "") == course_id
        and str(g.get("term_id") or "") == str(eff_term or "")
    ]
    if not group_code:
        group_code = f"G{len(existing_same_course) + 1}"

    if any(str(g.get("name") or "").strip().lower() == name.lower() for g in existing_same_course):
        raise HTTPException(status_code=409, detail={"error": f"An elective group named '{name}' already exists for {course.get('code')}."})
    if any(str(g.get("group_code") or "").strip().upper() == group_code.upper() for g in existing_same_course):
        raise HTTPException(status_code=409, detail={"error": f"Group code '{group_code}' already exists for {course.get('code')}."})

    clean_inst, clean_eng, clean_lab = _validate_group_staff_and_lab(
        course,
        ctx.get("instructors") or [],
        ctx.get("laboratories") or [],
        instructor_id=body.get("instructorId"),
        lab_engineer_id=body.get("labEngineerId"),
        assigned_lab_id=body.get("assignedLabId"),
        capacity=capacity,
    )

    now = now_iso()
    gid = f"eg-{uuid.uuid4().hex[:10]}"
    row = {
        "id": gid,
        "institution_id": uni_id,
        "course_id": course_id,
        "term_id": eff_term,
        "department_id": eff_dept_id,
        "name": name,
        "group_code": group_code,
        "instructor_id": clean_inst,
        "lab_engineer_id": clean_eng,
        "assigned_lab_id": clean_lab,
        "capacity": capacity,
        "eligible_department_ids": _normalize_id_list(body.get("eligibleDepartmentIds")),
        "eligible_program_ids": _normalize_id_list(body.get("eligibleProgramIds")),
        "eligible_semesters": _normalize_int_list(body.get("eligibleSemesters")),
        "notes": str(body.get("notes") or "").strip(),
        "is_active": bool(body.get("isActive", True)),
        "created_by": auth_user.get("userId"),
        "created_at": now,
        "updated_at": now,
    }

    try:
        client.insert("elective_groups", [row])
        ctx_after = load_elective_groups_context(client, uni_id)
        sync_elective_group_course_sessions(client, uni_id, gid, ctx_after)
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "create",
            "elective_group",
            gid,
            f"Created elective group '{name}' ({group_code}) for {course.get('code')}",
        )
        final_ctx = load_elective_groups_context(client, uni_id)
        created_dto = next((g for g in build_elective_groups_payload(final_ctx) if g["id"] == gid), None)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": f"Elective group '{name}' created.", "group": created_dto}


@router.patch("/api/elective-groups/{groupId}")
async def update_elective_group(groupId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()

    try:
        existing = client.select_one("elective_groups", filters={"id": f"eq.{groupId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Elective group not found."})
        uni_id = str(existing.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)
        ctx = load_elective_groups_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    course = next((c for c in (ctx.get("courses") or []) if str(c.get("id")) == str(existing.get("course_id"))), None)
    if not course:
        raise HTTPException(status_code=404, detail={"error": "Associated elective course not found."})

    if is_department_admin(auth_user):
        assert_department_access(auth_user, existing.get("department_id") or course.get("department_id"), "elective groups")

    current_members = [m for m in (ctx.get("elective_group_members") or []) if str(m.get("elective_group_id") or "") == groupId]
    enrolled_cnt = len(current_members)

    next_name = str(body["name"]).strip() if "name" in body and body["name"] is not None else str(existing.get("name") or "")
    next_code = str(body["groupCode"]).strip() if "groupCode" in body and body["groupCode"] is not None else str(existing.get("group_code") or "")
    if not next_name:
        raise HTTPException(status_code=400, detail={"error": "Group name cannot be empty."})
    if not next_code:
        raise HTTPException(status_code=400, detail={"error": "Group code cannot be empty."})

    next_capacity = int(existing.get("capacity") or 50)
    if "capacity" in body and body["capacity"] is not None:
        try:
            next_capacity = int(body["capacity"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail={"error": "Capacity must be a positive integer."})
        if next_capacity < 1:
            raise HTTPException(status_code=400, detail={"error": "Capacity must be at least 1."})
        if next_capacity < enrolled_cnt:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot reduce capacity to {next_capacity} while {enrolled_cnt} student(s) are enrolled."},
            )

    semesters = ctx.get("semesters") or []
    valid_term_ids = {str(s["id"]) for s in semesters if s.get("id")}
    next_term = (
        sanitize_term_id(body.get("termId"), valid_term_ids)
        if "termId" in body
        else existing.get("term_id")
    )

    same_course_others = [
        g for g in (ctx.get("elective_groups") or [])
        if str(g.get("id") or "") != groupId
        and str(g.get("course_id") or "") == str(existing.get("course_id") or "")
        and str(g.get("term_id") or "") == str(next_term or "")
    ]
    if any(str(g.get("name") or "").strip().lower() == next_name.lower() for g in same_course_others):
        raise HTTPException(status_code=409, detail={"error": f"Another group named '{next_name}' already exists for {course.get('code')}."})
    if any(str(g.get("group_code") or "").strip().upper() == next_code.upper() for g in same_course_others):
        raise HTTPException(status_code=409, detail={"error": f"Another group with code '{next_code}' already exists for {course.get('code')}."})

    next_inst = body.get("instructorId") if "instructorId" in body else existing.get("instructor_id")
    next_eng = body.get("labEngineerId") if "labEngineerId" in body else existing.get("lab_engineer_id")
    next_lab = body.get("assignedLabId") if "assignedLabId" in body else existing.get("assigned_lab_id")

    clean_inst, clean_eng, clean_lab = _validate_group_staff_and_lab(
        course,
        ctx.get("instructors") or [],
        ctx.get("laboratories") or [],
        instructor_id=next_inst,
        lab_engineer_id=next_eng,
        assigned_lab_id=next_lab,
        capacity=next_capacity,
    )

    patch: Dict[str, Any] = {
        "name": next_name,
        "group_code": next_code,
        "term_id": next_term,
        "department_id": (str(body.get("departmentId") or "").strip() or None) if "departmentId" in body else existing.get("department_id"),
        "instructor_id": clean_inst,
        "lab_engineer_id": clean_eng,
        "assigned_lab_id": clean_lab,
        "capacity": next_capacity,
        "eligible_department_ids": _normalize_id_list(body.get("eligibleDepartmentIds")) if "eligibleDepartmentIds" in body else existing.get("eligible_department_ids", []),
        "eligible_program_ids": _normalize_id_list(body.get("eligibleProgramIds")) if "eligibleProgramIds" in body else existing.get("eligible_program_ids", []),
        "eligible_semesters": _normalize_int_list(body.get("eligibleSemesters")) if "eligibleSemesters" in body else existing.get("eligible_semesters", []),
        "notes": str(body.get("notes") or "").strip() if "notes" in body else (existing.get("notes") or ""),
        "is_active": bool(body["isActive"]) if "isActive" in body else bool(existing.get("is_active", True)),
        "updated_at": now_iso(),
    }

    try:
        client.update("elective_groups", {"id": f"eq.{groupId}", "institution_id": f"eq.{uni_id}"}, patch)
        if "termId" in body and current_members:
            client.update(
                "elective_group_members",
                {"elective_group_id": f"eq.{groupId}", "institution_id": f"eq.{uni_id}"},
                {"term_id": next_term},
            )
        ctx_after = load_elective_groups_context(client, uni_id)
        sync_elective_group_course_sessions(client, uni_id, groupId, ctx_after)
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "elective_group",
            groupId,
            f"Updated elective group '{next_name}' ({next_code})",
        )
        final_ctx = load_elective_groups_context(client, uni_id)
        updated_dto = next((g for g in build_elective_groups_payload(final_ctx) if g["id"] == groupId), None)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": f"Elective group '{next_name}' updated.", "group": updated_dto}


@router.delete("/api/elective-groups/{groupId}")
def delete_elective_group(groupId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = client.select_one("elective_groups", filters={"id": f"eq.{groupId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Elective group not found."})
        uni_id = str(existing.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)
        if is_department_admin(auth_user):
            assert_department_access(auth_user, existing.get("department_id"), "elective groups")
        res = delete_elective_group_safely(client, uni_id, groupId, auth_user)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": f"Elective group '{res['deletedName']}' deleted.", **res}


@router.post("/api/elective-groups/{groupId}/members")
async def add_elective_group_members(groupId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()

    try:
        group = client.select_one("elective_groups", filters={"id": f"eq.{groupId}"})
        if not group:
            raise HTTPException(status_code=404, detail={"error": "Elective group not found."})
        uni_id = str(group.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)
        ctx = load_elective_groups_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    course = next((c for c in (ctx.get("courses") or []) if str(c.get("id")) == str(group.get("course_id"))), None)
    if not course:
        raise HTTPException(status_code=404, detail={"error": "Associated elective course not found."})

    if is_department_admin(auth_user):
        assert_department_access(auth_user, group.get("department_id") or course.get("department_id"), "elective group enrollment")

    student_dir, student_alias = resolve_student_directory(ctx)

    requested_ids: List[str] = []
    seen_req: Set[str] = set()
    for raw_sid in (body.get("studentIds") or []):
        canonical_uid = student_alias.get(str(raw_sid or "").strip(), str(raw_sid or "").strip())
        if canonical_uid and canonical_uid not in seen_req:
            seen_req.add(canonical_uid)
            requested_ids.append(canonical_uid)

    section_batch_ids: List[str] = []
    if body.get("sectionBatchId"):
        section_batch_ids.append(str(body["sectionBatchId"]).strip())
    for raw_bid in (body.get("sectionBatchIds") or []):
        b_s = str(raw_bid or "").strip()
        if b_s and b_s not in section_batch_ids:
            section_batch_ids.append(b_s)

    if section_batch_ids:
        sb_set = set(section_batch_ids)
        for st in student_dir.values():
            if st.get("homeBatchId") in sb_set and st["studentId"] not in seen_req:
                seen_req.add(st["studentId"])
                requested_ids.append(st["studentId"])

    if not requested_ids:
        raise HTTPException(status_code=400, detail={"error": "No valid students were selected."})

    skip_ineligible = bool(body.get("skipIneligible", bool(section_batch_ids)))
    groups_by_id = {str(g["id"]): g for g in (ctx.get("elective_groups") or []) if g.get("id")}
    current_members: Set[str] = set()
    competing_by_student: Dict[str, Dict[str, Any]] = {}
    course_id = str(group.get("course_id") or "")
    term_id = str(group.get("term_id") or "")

    for m in ctx.get("elective_group_members") or []:
        sid = str(m.get("student_id") or "").strip()
        mgid = str(m.get("elective_group_id") or "").strip()
        m_grp = groups_by_id.get(mgid)
        if not sid or not m_grp:
            continue
        if mgid == groupId:
            current_members.add(sid)
            continue
        m_term = str(m_grp.get("term_id") or "")
        if str(m_grp.get("course_id") or "") == course_id and ((not term_id) or (not m_term) or m_term == term_id) and m_grp.get("is_active", True):
            competing_by_student[sid] = m_grp

    capacity = max(1, int(group.get("capacity") or 50))
    remaining_seats = max(0, capacity - len(current_members))
    eligible_to_add: List[Dict[str, Any]] = []
    skipped: List[Dict[str, Any]] = []

    for sid in requested_ids:
        st = student_dir.get(sid)
        if not st:
            skipped.append({"studentId": sid, "reasonCode": "student_not_found", "reason": "Student record not found in university."})
            continue
        ev = evaluate_student_for_group(st, group, course, current_members, competing_by_student)
        if not ev["eligible"]:
            skipped.append({"studentId": sid, "name": st["name"], "reasonCode": ev["reasonCode"], "reason": ev["reason"]})
            continue
        eligible_to_add.append(st)

    if not eligible_to_add and skipped:
        raise HTTPException(
            status_code=422,
            detail={
                "error": skipped[0]["reason"],
                "skipped": skipped,
            },
        )

    if (not skip_ineligible) and skipped:
        raise HTTPException(
            status_code=422,
            detail={
                "error": f"{skipped[0].get('name') or skipped[0]['studentId']}: {skipped[0]['reason']}",
                "skipped": skipped,
            },
        )

    if len(eligible_to_add) > remaining_seats:
        if (not skip_ineligible) or remaining_seats == 0:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Group capacity exceeded: '{group.get('name')}' has {remaining_seats} remaining seat(s) "
                        f"(capacity {capacity}, enrolled {len(current_members)}), cannot add {len(eligible_to_add)} student(s)."
                    ),
                    "remainingSeats": remaining_seats,
                    "capacity": capacity,
                },
            )
        overflow = eligible_to_add[remaining_seats:]
        eligible_to_add = eligible_to_add[:remaining_seats]
        for ov in overflow:
            skipped.append(
                {
                    "studentId": ov["studentId"],
                    "name": ov["name"],
                    "reasonCode": "capacity_exceeded",
                    "reason": f"Group capacity ({capacity}) reached.",
                }
            )

    now = now_iso()
    rows_to_insert = [
        {
            "id": f"egm-{uuid.uuid4().hex[:10]}",
            "institution_id": uni_id,
            "elective_group_id": groupId,
            "course_id": course_id,
            "term_id": group.get("term_id"),
            "student_id": st["studentId"],
            "home_batch_id": st.get("homeBatchId") or None,
            "added_by": auth_user.get("userId"),
            "created_at": now,
        }
        for st in eligible_to_add
    ]

    try:
        if rows_to_insert:
            client.insert("elective_group_members", rows_to_insert)
        ctx_after = load_elective_groups_context(client, uni_id)
        sync_elective_group_course_sessions(client, uni_id, groupId, ctx_after)
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "elective_group",
            groupId,
            f"Enrolled {len(rows_to_insert)} student(s) into elective group '{group.get('name')}'",
        )
        final_ctx = load_elective_groups_context(client, uni_id)
        updated_dto = next((g for g in build_elective_groups_payload(final_ctx) if g["id"] == groupId), None)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Added {len(rows_to_insert)} student(s) to '{group.get('name')}'.",
        "addedCount": len(rows_to_insert),
        "skipped": skipped,
        "group": updated_dto,
    }


@router.delete("/api/elective-groups/{groupId}/members/{studentId}")
def remove_elective_group_member(groupId: str, studentId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()

    try:
        group = client.select_one("elective_groups", filters={"id": f"eq.{groupId}"})
        if not group:
            raise HTTPException(status_code=404, detail={"error": "Elective group not found."})
        uni_id = str(group.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)
        if is_department_admin(auth_user):
            assert_department_access(auth_user, group.get("department_id"), "elective group enrollment")

        ctx = load_elective_groups_context(client, uni_id)
        _, alias_map = resolve_student_directory(ctx)
        canonical_sid = alias_map.get(studentId, studentId)

        deleted = client.delete(
            "elective_group_members",
            {
                "elective_group_id": f"eq.{groupId}",
                "student_id": f"eq.{canonical_sid}",
                "institution_id": f"eq.{uni_id}",
            },
        )
        if not deleted:
            raise HTTPException(status_code=404, detail={"error": "Student is not enrolled in this elective group."})

        ctx_after = load_elective_groups_context(client, uni_id)
        sync_elective_group_course_sessions(client, uni_id, groupId, ctx_after)
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "elective_group",
            groupId,
            f"Removed student {canonical_sid} from elective group '{group.get('name')}'",
        )
        final_ctx = load_elective_groups_context(client, uni_id)
        updated_dto = next((g for g in build_elective_groups_payload(final_ctx) if g["id"] == groupId), None)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Student removed from elective group.", "group": updated_dto}
