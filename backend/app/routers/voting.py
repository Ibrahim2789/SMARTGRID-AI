"""Batch-scoped voting, BR question submissions, community schedule proposals, and Admin BR/poll governance endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import re
import time
import uuid
from collections import defaultdict
from typing import Any, Dict, List, Set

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
    CATALOG_MANAGER_ROLES,
    assert_department_access,
    assert_institution_access,
    build_enriched_polls_for_user,
    get_authorized_department_ids,
    get_institution_meta,
    get_query_param,
    get_user_auth_context,
    insert_public_user_profile,
    invalidate_auth_cache_for_user,
    is_department_admin,
    is_missing_table_error,
    normalize_system_role,
    parse_json_body,
    provision_supabase_auth_user_for_profile,
    raise_supabase_http_error,
    require_auth_user,
    require_supabase_auth_ready,
    resolve_batch_department_id,
    resolve_parent_batches_for_institution,
    safe_json_loads,
    safe_select_optional,
    scoped_uni_id,
    update_institution_meta,
    write_audit_log,
)
from app.optimization.preference_aggregator import (
    ALLOWED_POLL_CATEGORIES,
    CANONICAL_POLL_CATEGORY_KEYS,
    STRUCTURED_POLL_CATEGORIES,
    normalize_poll_category,
    validate_structured_poll_options,
)
import json
from database import hash_password, now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["voting"])


@router.get("/api/voting/overview")
def get_voting_overview(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    user_inst_id = auth_user.get("institutionId") or ""
    client = require_supabase_client()
    is_admin = auth_user.get("role") in ADMIN_ROLES
    dept_admin = is_department_admin(auth_user)
    role_norm = str(auth_user.get("role") or "").lower()

    try:
        wave1_tasks: Dict[str, Any] = {
            "batches": lambda: client.select(
                "batches",
                filters={"institution_id": f"eq.{user_inst_id}"},
                order="year.desc,code.asc",
            ),
            "academic_batches": lambda: safe_select_optional(
                client, "academic_batches", filters={"institution_id": f"eq.{user_inst_id}"}, order="batch_code.asc"
            ),
            "depts": lambda: safe_select_optional(client, "departments", filters={"institution_id": f"eq.{user_inst_id}"}),
            "progs": lambda: safe_select_optional(client, "academic_programs", filters={"institution_id": f"eq.{user_inst_id}"}),
            "meta": lambda: get_institution_meta(client, user_inst_id),
            "inst_polls": lambda: client.select(
                "polls",
                filters={"institution_id": f"eq.{user_inst_id}"},
                select="id,batch_id,academic_batch_id,br_gender_role,submitted_by_user_id",
            ),
            "all_users": lambda: client.select(
                "users",
                filters={"institution_id": f"eq.{user_inst_id}"},
                order="created_at.desc",
            ),
        }
        if role_norm == "br":
            my_uid = auth_user.get("userId")
            wave1_tasks["my_br_assigns"] = lambda: client.select(
                "br_assignments",
                filters={"user_id": f"eq.{my_uid}", "is_active": "eq.true"},
                select="batch_id,academic_batch_id",
            )

        wave1 = run_parallel(wave1_tasks)
        all_batches = wave1["batches"]
        depts = wave1.get("depts", [])
        progs = wave1.get("progs", [])
        all_users = wave1["all_users"]
        inst_polls = wave1["inst_polls"]
        inst_meta = wave1.get("meta") or {}

        parent_ctx = resolve_parent_batches_for_institution(
            client,
            user_inst_id,
            meta=inst_meta,
            batches=all_batches,
            academic_batches=wave1.get("academic_batches", []),
            programs=progs,
            departments=depts,
        )
        parent_batches_all = parent_ctx["parentBatches"]
        parent_by_id = parent_ctx["parentById"]
        section_to_parent = parent_ctx["sectionToParentId"]

        if dept_admin:
            auth_dept_ids = set(get_authorized_department_ids(auth_user))
            scoped_parents = [
                p for p in parent_batches_all
                if str(p.get("departmentId") or "") in auth_dept_ids
            ]
        else:
            scoped_parents = parent_batches_all

        scoped_section_ids = [
            sid
            for p in scoped_parents
            for sid in (p.get("sectionIds") or [])
            if sid
        ]
        scoped_parent_id_set = {p["id"] for p in scoped_parents}

        active_assignments: List[Dict[str, Any]] = []
        all_votes: List[Dict[str, Any]] = []
        if scoped_section_ids:
            batch_in = f"in.({','.join(scoped_section_ids)})"
            wave2 = run_parallel(
                {
                    "raw_assigns": lambda: client.select(
                        "br_assignments",
                        filters={"is_active": "eq.true", "batch_id": batch_in},
                    ),
                    "all_votes": lambda: client.select(
                        "poll_votes",
                        filters={"batch_id": batch_in},
                        select="batch_id,student_user_id",
                    ),
                }
            )
            raw_assigns = wave2["raw_assigns"]
            all_votes = wave2["all_votes"]
            user_by_id = {u["id"]: u for u in all_users}
            for a in raw_assigns:
                u = user_by_id.get(a["user_id"], {})
                ab_id = str(a.get("academic_batch_id") or "") or section_to_parent.get(str(a.get("batch_id") or ""), "")
                active_assignments.append(
                    {
                        **a,
                        "academic_batch_id": ab_id,
                        "user_name": u.get("name") or "",
                        "user_email": u.get("email") or "",
                        "user_gender": u.get("gender") or a.get("gender_role"),
                        "user_section": u.get("section") or "",
                        "user_reg_no": u.get("registration_number") or "",
                        "user_is_active": bool(u.get("is_active", True)),
                    }
                )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    preload_polls: Dict[str, Any] = {
        "batches": all_batches,
        "academic_batches": wave1.get("academic_batches", []),
        "departments": depts,
        "academic_programs": progs,
        "inst_meta": inst_meta,
        "parent_ctx": parent_ctx,
    }
    if role_norm == "br":
        preload_polls["br_assignments"] = wave1.get("my_br_assigns", [])
    polls = build_enriched_polls_for_user(auth_user, preloaded=preload_polls)

    votes_per_parent: Dict[str, int] = defaultdict(int)
    voters_per_parent: Dict[str, Set[str]] = defaultdict(set)
    for v in all_votes:
        ab_id = section_to_parent.get(str(v.get("batch_id") or ""), "")
        if ab_id:
            votes_per_parent[ab_id] += 1
            if v.get("student_user_id"):
                voters_per_parent[ab_id].add(v["student_user_id"])

    q_total: Dict[str, int] = defaultdict(int)
    q_male: Dict[str, int] = defaultdict(int)
    q_female: Dict[str, int] = defaultdict(int)
    q_by_user: Dict[str, int] = defaultdict(int)
    for p in inst_polls:
        ab_id = str(p.get("academic_batch_id") or "") or section_to_parent.get(str(p.get("batch_id") or ""), "")
        if ab_id in scoped_parent_id_set:
            q_total[ab_id] += 1
            if p.get("br_gender_role") == "male":
                q_male[ab_id] += 1
            elif p.get("br_gender_role") == "female":
                q_female[ab_id] += 1
        if p.get("submitted_by_user_id"):
            q_by_user[p["submitted_by_user_id"]] += 1

    br_scopes = inst_meta.get("brBatchScopes") if isinstance(inst_meta.get("brBatchScopes"), dict) else {}
    eligible_students_by_parent: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    if is_admin:
        for u in all_users:
            if not u.get("is_active", True):
                continue
            sys_r = normalize_system_role(u.get("role"))
            if sys_r not in ("student", "br"):
                continue
            u_ab_id = str(br_scopes.get(u["id"]) or "") or section_to_parent.get(str(u.get("batch_id") or ""), "")
            if u_ab_id in scoped_parent_id_set:
                eligible_students_by_parent[u_ab_id].append(
                    {
                        "id": u["id"],
                        "name": u.get("name") or "",
                        "email": u.get("email") or "",
                        "role": sys_r,
                        "gender": u.get("gender"),
                        "section": u.get("section") or "",
                        "registrationNumber": u.get("registration_number") or "",
                        "batchId": u.get("batch_id"),
                        "academicBatchId": u_ab_id,
                    }
                )

    enriched_batches = []
    for p in scoped_parents:
        p_id = p["id"]
        male_br = next(
            (a for a in active_assignments if a.get("academic_batch_id") == p_id and a["gender_role"] == "male"),
            None,
        )
        female_br = next(
            (a for a in active_assignments if a.get("academic_batch_id") == p_id and a["gender_role"] == "female"),
            None,
        )

        enriched_batches.append(
            {
                "id": p_id,
                "academicBatchId": p_id,
                "primaryBatchRowId": p["primaryBatchRowId"],
                "code": p["batchCode"],
                "batchCode": p["batchCode"],
                "name": p["name"],
                "departmentId": p.get("departmentId") or "",
                "departmentCode": p.get("departmentCode") or "GEN",
                "programId": p.get("programId") or "",
                "programCode": p.get("programCode") or "",
                "programName": p.get("programName") or "",
                "year": p.get("year") or 1,
                "semester": p.get("semester") or 1,
                "studentCount": int(p.get("studentCount") or 0),
                "sections": p.get("sections") or [],
                "sectionIds": p.get("sectionIds") or [],
                "totalVotesCast": votes_per_parent.get(p_id, 0),
                "uniqueVoters": len(voters_per_parent.get(p_id, set())),
                "questionsSubmitted": q_total.get(p_id, 0),
                "maleBrQuestions": q_male.get(p_id, 0),
                "femaleBrQuestions": q_female.get(p_id, 0),
                "eligibleStudents": eligible_students_by_parent.get(p_id, []) if is_admin else [],
                "maleRepresentative": (
                    {
                        "assignmentId": male_br["id"],
                        "userId": male_br["user_id"],
                        "name": male_br["user_name"],
                        "email": male_br["user_email"],
                        "genderRole": "male",
                        "section": male_br.get("user_section") or "",
                        "registrationNumber": male_br.get("user_reg_no") or "",
                        "isActive": bool(male_br["user_is_active"]),
                        "credentialHint": None,
                        "assignedAt": male_br["assigned_at"],
                    }
                    if male_br
                    else None
                ),
                "femaleRepresentative": (
                    {
                        "assignmentId": female_br["id"],
                        "userId": female_br["user_id"],
                        "name": female_br["user_name"],
                        "email": female_br["user_email"],
                        "genderRole": "female",
                        "section": female_br.get("user_section") or "",
                        "registrationNumber": female_br.get("user_reg_no") or "",
                        "isActive": bool(female_br["user_is_active"]),
                        "credentialHint": None,
                        "assignedAt": female_br["assigned_at"],
                    }
                    if female_br
                    else None
                ),
            }
        )

    br_accounts: List[Dict[str, Any]] = []
    if is_admin:
        for u in all_users:
            if u.get("role") != "br":
                continue
            u_ab_id = str(br_scopes.get(u["id"]) or "") or section_to_parent.get(str(u.get("batch_id") or ""), "")
            p_obj = parent_by_id.get(u_ab_id, {})
            active_slot = next((a for a in active_assignments if a["user_id"] == u["id"]), None)
            br_accounts.append(
                {
                    "id": u["id"],
                    "name": u["name"],
                    "email": u["email"],
                    "gender": u.get("gender") or (active_slot.get("gender_role") if active_slot else None),
                    "batchId": u.get("batch_id"),
                    "academicBatchId": u_ab_id or None,
                    "batchCode": p_obj.get("batchCode"),
                    "batchName": p_obj.get("name"),
                    "sections": [s.get("section") for s in (p_obj.get("sections") or []) if s.get("section")],
                    "section": u.get("section"),
                    "registrationNumber": u.get("registration_number"),
                    "isActive": bool(u.get("is_active")),
                    "hasActiveAssignment": bool(active_slot),
                    "credentialHint": None,
                    "questionsSubmittedCount": q_by_user.get(u["id"], 0),
                    "createdAt": u["created_at"],
                }
            )

    category_order = [
        "preferred_lecture_timing",
        "preferred_free_day",
        "lab_timing_preferences",
        "daily_compactness",
        "workload_distribution",
        "break_schedule_preference",
        "general_suggestion",
    ]
    return {
        "user": get_user_auth_context(auth_user["userId"]),
        "polls": polls,
        "batches": enriched_batches,
        "brAccounts": br_accounts,
        "pollCategories": [STRUCTURED_POLL_CATEGORIES[k] for k in category_order if k in STRUCTURED_POLL_CATEGORIES],
    }


@router.post("/api/voting/polls/{pollId}/vote", status_code=201)
async def cast_vote(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=["student"])
    body = await parse_json_body(request)
    option_id = body.get("optionId")

    if not option_id or not isinstance(option_id, str):
        raise HTTPException(
            status_code=400,
            detail={"error": "Please select a valid answer option before voting."},
        )

    current_iso = now_iso()
    client = require_supabase_client()

    try:
        poll = client.select_one("polls", filters={"id": f"eq.{pollId}"})
        if not poll:
            raise HTTPException(status_code=404, detail={"error": "Voting question not found."})
        assert_institution_access(auth_user, poll.get("institution_id"))

        if poll["status"] != "Published":
            raise HTTPException(
                status_code=400,
                detail={"error": f"Voting is not open for this question (current status: {poll['status']})."},
            )

        if poll.get("start_at") and poll["start_at"] > current_iso:
            raise HTTPException(
                status_code=400,
                detail={"error": "Voting for this question has not started yet."},
            )

        if poll.get("end_at") and poll["end_at"] < current_iso:
            client.update(
                "polls",
                {"id": f"eq.{pollId}"},
                {"status": "Closed", "closed_at": current_iso, "updated_at": current_iso},
            )
            raise HTTPException(
                status_code=400,
                detail={"error": "The voting deadline for this question has passed."},
            )

        checks = run_parallel(
            {
                "poll_meta_row": lambda: client.select_one(
                    "feedback",
                    filters={"institution_id": f"eq.{poll['institution_id']}", "category": f"eq.poll_meta:{pollId}"},
                    order="created_at.desc",
                ),
                "parent_ctx": lambda: resolve_parent_batches_for_institution(client, poll["institution_id"]),
                "option_row": lambda: client.select_one(
                    "poll_options",
                    filters={"id": f"eq.{option_id}", "poll_id": f"eq.{pollId}"},
                    select="id,label",
                ),
                "existing_vote": lambda: client.select_one(
                    "poll_votes",
                    filters={"poll_id": f"eq.{pollId}", "student_user_id": f"eq.{auth_user['userId']}"},
                    select="id",
                ),
            }
        )
        poll_meta_row = checks["poll_meta_row"]
        poll_meta = safe_json_loads((poll_meta_row or {}).get("comment"), {}) if poll_meta_row else {}
        if not isinstance(poll_meta, dict):
            poll_meta = {}
        parent_ctx = checks["parent_ctx"]
        sec_to_parent = parent_ctx["sectionToParentId"]

        stu_bid = str(auth_user.get("batchId") or "").strip()
        stu_ab = sec_to_parent.get(stu_bid) or str(auth_user.get("academicBatchId") or "").strip()
        poll_ab = (
            str(poll.get("academic_batch_id") or poll_meta.get("academic_batch_id") or "").strip()
            or sec_to_parent.get(str(poll.get("batch_id") or "").strip())
            or ""
        )

        target_scope = poll.get("target_scope") or "submitting_batch"
        if target_scope == "submitting_batch":
            same_parent = bool(stu_ab and poll_ab and stu_ab == poll_ab)
            same_row = bool(stu_bid and stu_bid == str(poll.get("batch_id") or ""))
            if not (same_parent or same_row):
                raise HTTPException(
                    status_code=403,
                    detail={"error": "This poll is restricted to students of the target batch across its sections."},
                )
        elif target_scope == "selected_batches":
            allowed_batches = [str(x) for x in safe_json_loads(poll.get("target_batch_ids"), []) if x]
            allowed_abs = {sec_to_parent.get(x, x) for x in allowed_batches}
            if allowed_batches and (stu_bid not in allowed_batches) and (not stu_ab or stu_ab not in allowed_abs):
                raise HTTPException(
                    status_code=403,
                    detail={"error": "This poll is restricted to selected batches."},
                )

        option_row = checks["option_row"]
        if not option_row:
            raise HTTPException(
                status_code=400,
                detail={"error": "Selected option does not belong to this poll."},
            )

        existing_vote = checks["existing_vote"]
        if existing_vote:
            raise HTTPException(
                status_code=409,
                detail={"error": "You have already voted on this question. Duplicate votes are not permitted."},
            )

        effective_batch_id = auth_user.get("batchId") or poll["batch_id"]
        vote_id = f"vote-{uuid.uuid4()}"

        try:
            client.insert(
                "poll_votes",
                {
                    "id": vote_id,
                    "poll_id": pollId,
                    "option_id": option_id,
                    "student_user_id": auth_user["userId"],
                    "batch_id": effective_batch_id,
                    "created_at": current_iso,
                },
            )
        except SupabaseQueryError as exc:
            if exc.status_code == 409 or "duplicate" in exc.message.lower() or "unique" in exc.message.lower():
                raise HTTPException(
                    status_code=409,
                    detail={"error": "You have already voted on this question."},
                )
            raise
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=pollId)
    updated_poll = next((p for p in updated_polls if p["id"] == pollId), None)

    return {
        "message": f'Your vote for "{option_row["label"]}" has been recorded.',
        "poll": updated_poll,
    }


@router.post("/api/voting/br/polls", status_code=201)
async def submit_br_poll(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=["br"])
    body = await parse_json_body(request)
    client = require_supabase_client()
    user_inst_id = auth_user.get("institutionId") or ""

    try:
        wave = run_parallel(
            {
                "assign_rows": lambda: client.select(
                    "br_assignments",
                    filters={"user_id": f"eq.{auth_user['userId']}", "is_active": "eq.true"},
                    select="batch_id,academic_batch_id,gender_role,user_id",
                ),
                "user_row": lambda: client.select_one(
                    "users", filters={"id": f"eq.{auth_user['userId']}"}, select="name,gender"
                ),
                "inst_meta": lambda: get_institution_meta(client, user_inst_id),
                "parent_ctx": lambda: resolve_parent_batches_for_institution(client, user_inst_id),
            }
        )
        assign_rows = wave["assign_rows"]
        if not assign_rows:
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "You do not have an active Batch Representative assignment. Please contact the Administrator."
                },
            )
        user_row = wave["user_row"]
        inst_meta = wave["inst_meta"] or {}
        parent_ctx = wave["parent_ctx"]
        sec_to_parent = parent_ctx["sectionToParentId"]
        parent_by_id = parent_ctx["parentById"]

        br_scopes = inst_meta.get("brBatchScopes") if isinstance(inst_meta.get("brBatchScopes"), dict) else {}
        assigned_parent_assign: Dict[str, Dict[str, Any]] = {}
        for r in assign_rows:
            ab_id = (
                str(r.get("academic_batch_id") or "").strip()
                or sec_to_parent.get(str(r.get("batch_id") or "").strip(), "")
                or str(br_scopes.get(auth_user["userId"]) or "").strip()
            )
            if ab_id:
                assigned_parent_assign[ab_id] = r

        req_raw = str(
            body.get("academicBatchId") or body.get("requestedBatchId") or body.get("batchId") or ""
        ).strip()
        if req_raw:
            req_ab = req_raw if req_raw in parent_by_id else sec_to_parent.get(req_raw, req_raw)
            if req_ab not in assigned_parent_assign:
                raise HTTPException(
                    status_code=403,
                    detail={
                        "error": "Batch Representatives can only submit questions for their own assigned batch."
                    },
                )
            target_parent_id = req_ab
            assign_row = assigned_parent_assign[req_ab]
        else:
            assign_row = assign_rows[0]
            target_parent_id = (
                str(assign_row.get("academic_batch_id") or "").strip()
                or sec_to_parent.get(str(assign_row.get("batch_id") or "").strip(), "")
                or str(br_scopes.get(auth_user["userId"]) or "").strip()
            )

        parent_obj = parent_by_id.get(target_parent_id) or {}
        primary_batch_id = str(parent_obj.get("primaryBatchRowId") or assign_row["batch_id"])
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    raw_scope = str(body.get("targetScope") or "submitting_batch").strip()
    if raw_scope in ("all_batches", "selected_batches"):
        req_tb_ids = body.get("targetBatchIds") if isinstance(body.get("targetBatchIds"), list) else []
        if raw_scope == "all_batches" or any(
            (x if x in parent_by_id else sec_to_parent.get(str(x), str(x))) != target_parent_id
            for x in req_tb_ids
        ):
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "Batch Representatives cannot target other batches or all campus batches."
                },
            )

    assignment = {
        "batch_id": primary_batch_id,
        "academic_batch_id": target_parent_id,
        "gender_role": assign_row["gender_role"],
        "batch_code": parent_obj.get("batchCode") or primary_batch_id,
        "batch_name": parent_obj.get("name") or "",
        "user_name": (user_row or {}).get("name") or auth_user.get("name") or "BR",
    }

    clean_title = str(body.get("title") or "").strip()
    clean_description = str(body.get("description") or "").strip()
    start_at = str(body.get("startAt") or "").strip() or None
    end_at = str(body.get("endAt") or "").strip() or None
    expires_at = str(body.get("expiresAt") or "").strip() or None
    term_id = str(body.get("termId") or parent_obj.get("termId") or "").strip() or None

    if start_at and end_at and start_at >= end_at:
        raise HTTPException(status_code=400, detail={"error": "Poll start date/time must be earlier than end deadline."})
    if len(clean_title) < 5:
        raise HTTPException(status_code=400, detail={"error": "Question title must be at least 5 characters long."})
    if len(clean_description) < 10:
        raise HTTPException(
            status_code=400,
            detail={"error": "Please provide a clear question description or context (at least 10 characters)."},
        )

    raw_cat = str(body.get("pollCategory") or body.get("poll_category") or "general_suggestion").strip().lower()
    norm_cat = normalize_poll_category(raw_cat)
    if raw_cat not in ALLOWED_POLL_CATEGORIES and norm_cat not in CANONICAL_POLL_CATEGORY_KEYS:
        raise HTTPException(
            status_code=400,
            detail={"error": f"Invalid poll category '{raw_cat}'. Allowed: {', '.join(sorted(CANONICAL_POLL_CATEGORY_KEYS))}."},
        )

    validated_opts, opt_err = validate_structured_poll_options(raw_cat, body.get("options"))
    if opt_err:
        raise HTTPException(status_code=400, detail={"error": opt_err})

    if term_id:
        t_row = client.select_one("semesters", filters={"id": f"eq.{term_id}", "institution_id": f"eq.{user_inst_id}"}, select="id")
        if not t_row:
            raise HTTPException(status_code=400, detail={"error": "Selected academic term does not belong to this institution."})

    current_iso = now_iso()
    poll_id = f"poll-{uuid.uuid4()}"
    has_poll_ab = getattr(client, "has_column", lambda t, c: False)("polls", "academic_batch_id")
    has_opt_key = getattr(client, "has_column", lambda t, c: False)("poll_options", "option_key")
    has_term_col = getattr(client, "has_column", lambda t, c: False)("polls", "term_id")

    poll_row: Dict[str, Any] = {
        "id": poll_id,
        "title": clean_title,
        "description": clean_description,
        "batch_id": assignment["batch_id"],
        "target_scope": "submitting_batch",
        "target_batch_ids": [assignment["batch_id"]],
        "poll_category": norm_cat,
        "optimizer_approval_status": "pending_review",
        "submitted_by_user_id": auth_user["userId"],
        "submitted_by_name": assignment["user_name"],
        "br_gender_role": assignment["gender_role"],
        "status": "Pending",
        "rejection_reason": None,
        "result_visibility": "after_vote",
        "start_at": start_at,
        "end_at": end_at,
        "published_at": None,
        "closed_at": None,
        "institution_id": user_inst_id,
        "created_at": current_iso,
        "updated_at": current_iso,
    }
    if has_poll_ab and target_parent_id:
        poll_row["academic_batch_id"] = target_parent_id
    if has_term_col and term_id:
        poll_row["term_id"] = term_id

    opt_rows: List[Dict[str, Any]] = []
    option_keys_by_id: Dict[str, str] = {}
    option_key_list: List[str] = []
    for idx, opt_obj in enumerate(validated_opts):
        opt_id = f"opt-{uuid.uuid4()}"
        option_keys_by_id[opt_id] = opt_obj["key"]
        option_key_list.append(opt_obj["key"])
        row_o: Dict[str, Any] = {
            "id": opt_id,
            "poll_id": poll_id,
            "label": opt_obj["label"],
            "sort_order": idx + 1,
        }
        if has_opt_key:
            row_o["option_key"] = opt_obj["key"]
        opt_rows.append(row_o)

    try:
        client.insert("polls", poll_row)
        client.insert("poll_options", opt_rows)
        client.insert(
            "feedback",
            {
                "id": str(uuid.uuid4()),
                "institution_id": user_inst_id,
                "user_id": auth_user["userId"],
                "category": f"poll_meta:{poll_id}",
                "rating": 5,
                "comment": json.dumps(
                    {
                        "poll_id": poll_id,
                        "poll_category": norm_cat,
                        "academic_batch_id": target_parent_id,
                        "target_batch_ids": [assignment["batch_id"]],
                        "target_scope": "submitting_batch",
                        "optimizer_approval_status": "pending_review",
                        "term_id": term_id,
                        "expires_at": expires_at,
                        "option_keys_by_id": option_keys_by_id,
                        "option_key_list": option_key_list,
                        "workflow_status": "Pending",
                        "correction_note": None,
                    }
                ),
                "created_at": current_iso,
            },
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=poll_id)
    created_poll = next((p for p in updated_polls if p["id"] == poll_id), None)

    return {
        "message": "Question submitted to the Administrator for review and approval.",
        "poll": created_poll,
    }


@router.patch("/api/voting/br/polls/{pollId}")
async def edit_resubmit_br_poll(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=["br"])
    body = await parse_json_body(request)
    client = require_supabase_client()
    user_inst_id = auth_user.get("institutionId") or ""

    try:
        wave = run_parallel(
            {
                "poll": lambda: client.select_one("polls", filters={"id": f"eq.{pollId}"}),
                "assign_rows": lambda: client.select(
                    "br_assignments",
                    filters={"user_id": f"eq.{auth_user['userId']}", "is_active": "eq.true"},
                    select="batch_id,academic_batch_id",
                ),
                "meta_row": lambda: client.select_one(
                    "feedback",
                    filters={"institution_id": f"eq.{user_inst_id}", "category": f"eq.poll_meta:{pollId}"},
                    order="created_at.desc",
                ),
                "inst_meta": lambda: get_institution_meta(client, user_inst_id),
                "parent_ctx": lambda: resolve_parent_batches_for_institution(client, user_inst_id),
            }
        )
        poll = wave["poll"]
        if not poll:
            raise HTTPException(status_code=404, detail={"error": "Poll not found."})
        assert_institution_access(auth_user, poll.get("institution_id"))

        assign_rows = wave["assign_rows"]
        if not assign_rows:
            raise HTTPException(status_code=403, detail={"error": "You do not have an active Batch Representative assignment."})

        parent_ctx = wave["parent_ctx"]
        sec_to_parent = parent_ctx["sectionToParentId"]
        inst_meta = wave["inst_meta"] or {}
        br_scopes = inst_meta.get("brBatchScopes") if isinstance(inst_meta.get("brBatchScopes"), dict) else {}

        my_parent_ids: Set[str] = set()
        for r in assign_rows:
            ab = str(r.get("academic_batch_id") or "") or sec_to_parent.get(str(r.get("batch_id") or ""), "")
            if ab:
                my_parent_ids.add(ab)
        if br_scopes.get(auth_user["userId"]):
            my_parent_ids.add(str(br_scopes[auth_user["userId"]]))

        existing_meta = safe_json_loads((wave["meta_row"] or {}).get("comment"), {}) if wave["meta_row"] else {}
        if not isinstance(existing_meta, dict):
            existing_meta = {}
        poll_parent_id = (
            str(poll.get("academic_batch_id") or existing_meta.get("academic_batch_id") or "")
            or sec_to_parent.get(str(poll.get("batch_id") or ""), "")
        )
        if poll_parent_id not in my_parent_ids:
            raise HTTPException(
                status_code=403,
                detail={"error": "Batch Representatives can only edit polls belonging to their own assigned batch."},
            )

        if poll.get("status") in ("Published", "Closed"):
            raise HTTPException(
                status_code=400,
                detail={"error": f"Published or closed polls cannot be edited (current status: {poll.get('status')})."},
            )

        clean_title = str(body.get("title") if "title" in body else poll.get("title") or "").strip()
        clean_description = str(body.get("description") if "description" in body else poll.get("description") or "").strip()
        start_at = (str(body.get("startAt") or "").strip() or None) if "startAt" in body else poll.get("start_at")
        end_at = (str(body.get("endAt") or "").strip() or None) if "endAt" in body else poll.get("end_at")
        expires_at = (str(body.get("expiresAt") or "").strip() or None) if "expiresAt" in body else existing_meta.get("expires_at")
        term_id = (str(body.get("termId") or "").strip() or None) if "termId" in body else (poll.get("term_id") or existing_meta.get("term_id"))

        if start_at and end_at and start_at >= end_at:
            raise HTTPException(status_code=400, detail={"error": "Poll start date/time must be earlier than end deadline."})
        if len(clean_title) < 5:
            raise HTTPException(status_code=400, detail={"error": "Question title must be at least 5 characters long."})
        if len(clean_description) < 10:
            raise HTTPException(status_code=400, detail={"error": "Question description must be at least 10 characters."})

        raw_cat = str(body.get("pollCategory") or body.get("poll_category") or poll.get("poll_category") or "general_suggestion").strip().lower()
        norm_cat = normalize_poll_category(raw_cat)
        if raw_cat not in ALLOWED_POLL_CATEGORIES and norm_cat not in CANONICAL_POLL_CATEGORY_KEYS:
            raise HTTPException(status_code=400, detail={"error": f"Invalid poll category '{raw_cat}'."})

        option_keys_by_id: Dict[str, str] = existing_meta.get("option_keys_by_id") if isinstance(existing_meta.get("option_keys_by_id"), dict) else {}
        option_key_list: List[str] = existing_meta.get("option_key_list") if isinstance(existing_meta.get("option_key_list"), list) else []

        if "options" in body:
            validated_opts, opt_err = validate_structured_poll_options(raw_cat, body.get("options"))
            if opt_err:
                raise HTTPException(status_code=400, detail={"error": opt_err})
            client.delete("poll_options", {"poll_id": f"eq.{pollId}"})
            has_opt_key = getattr(client, "has_column", lambda t, c: False)("poll_options", "option_key")
            new_opt_rows: List[Dict[str, Any]] = []
            option_keys_by_id = {}
            option_key_list = []
            for idx, opt_obj in enumerate(validated_opts):
                opt_id = f"opt-{uuid.uuid4()}"
                option_keys_by_id[opt_id] = opt_obj["key"]
                option_key_list.append(opt_obj["key"])
                row_o: Dict[str, Any] = {
                    "id": opt_id,
                    "poll_id": pollId,
                    "label": opt_obj["label"],
                    "sort_order": idx + 1,
                }
                if has_opt_key:
                    row_o["option_key"] = opt_obj["key"]
                new_opt_rows.append(row_o)
            client.insert("poll_options", new_opt_rows)

        current_iso = now_iso()
        poll_patch: Dict[str, Any] = {
            "title": clean_title,
            "description": clean_description,
            "poll_category": norm_cat,
            "status": "Pending",
            "rejection_reason": None,
            "optimizer_approval_status": "pending_review",
            "start_at": start_at,
            "end_at": end_at,
            "updated_at": current_iso,
        }
        if getattr(client, "has_column", lambda t, c: False)("polls", "correction_note"):
            poll_patch["correction_note"] = None
        if getattr(client, "has_column", lambda t, c: False)("polls", "term_id"):
            poll_patch["term_id"] = term_id
        client.update("polls", {"id": f"eq.{pollId}"}, poll_patch)

        existing_meta.update(
            {
                "poll_id": pollId,
                "poll_category": norm_cat,
                "academic_batch_id": poll_parent_id,
                "optimizer_approval_status": "pending_review",
                "term_id": term_id,
                "expires_at": expires_at,
                "option_keys_by_id": option_keys_by_id,
                "option_key_list": option_key_list,
                "workflow_status": "Pending",
                "correction_note": None,
            }
        )
        if wave["meta_row"]:
            client.update("feedback", {"id": f"eq.{wave['meta_row']['id']}"}, {"comment": json.dumps(existing_meta)})
        else:
            client.insert(
                "feedback",
                {
                    "id": str(uuid.uuid4()),
                    "institution_id": user_inst_id,
                    "user_id": auth_user["userId"],
                    "category": f"poll_meta:{pollId}",
                    "rating": 5,
                    "comment": json.dumps(existing_meta),
                    "created_at": current_iso,
                },
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=pollId)
    updated_poll = next((p for p in updated_polls if p["id"] == pollId), None)
    return {
        "message": "Poll updated and resubmitted for Administrator review.",
        "poll": updated_poll,
    }


@router.patch("/api/voting/br/polls/{pollId}/close")
def close_br_poll(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=["br"])
    client = require_supabase_client()
    current_iso = now_iso()
    user_inst_id = auth_user.get("institutionId") or ""

    try:
        wave = run_parallel(
            {
                "assign_rows": lambda: client.select(
                    "br_assignments",
                    filters={"user_id": f"eq.{auth_user['userId']}", "is_active": "eq.true"},
                    select="batch_id,academic_batch_id",
                ),
                "poll": lambda: client.select_one("polls", filters={"id": f"eq.{pollId}"}),
                "parent_ctx": lambda: resolve_parent_batches_for_institution(client, user_inst_id),
                "inst_meta": lambda: get_institution_meta(client, user_inst_id),
            }
        )
        assign_rows = wave["assign_rows"]
        assigned_bids = {str(r["batch_id"]) for r in assign_rows if r.get("batch_id")}
        if not assigned_bids:
            raise HTTPException(
                status_code=403,
                detail={"error": "You do not have an active Batch Representative assignment."},
            )

        poll = wave["poll"]
        if not poll:
            raise HTTPException(status_code=404, detail={"error": "Poll not found."})
        assert_institution_access(auth_user, poll.get("institution_id"))

        parent_ctx = wave["parent_ctx"]
        sec_to_parent = parent_ctx["sectionToParentId"]
        br_scopes = (wave["inst_meta"] or {}).get("brBatchScopes") if isinstance((wave["inst_meta"] or {}).get("brBatchScopes"), dict) else {}

        my_parent_ids: Set[str] = {sec_to_parent.get(bid, bid) for bid in assigned_bids}
        for r in assign_rows:
            if r.get("academic_batch_id"):
                my_parent_ids.add(str(r["academic_batch_id"]))
        if br_scopes.get(auth_user["userId"]):
            my_parent_ids.add(str(br_scopes[auth_user["userId"]]))

        poll_ab_id = str(poll.get("academic_batch_id") or "") or sec_to_parent.get(str(poll.get("batch_id") or ""), "")
        if (str(poll.get("batch_id") or "") not in assigned_bids) and (poll_ab_id not in my_parent_ids):
            raise HTTPException(
                status_code=403,
                detail={"error": "Batch Representatives can only close polls created for their own assigned batch."},
            )

        if poll.get("status") == "Closed":
            raise HTTPException(status_code=400, detail={"error": "This poll is already closed."})
        if poll.get("status") != "Published":
            raise HTTPException(
                status_code=400,
                detail={"error": f"Only published polls can be closed by a BR (current status: {poll.get('status')})."},
            )

        client.update(
            "polls",
            {"id": f"eq.{pollId}"},
            {"status": "Closed", "closed_at": current_iso, "updated_at": current_iso},
        )
        write_audit_log(
            client,
            poll.get("institution_id") or "",
            auth_user,
            "update",
            "poll",
            pollId,
            f"BR closed poll '{poll.get('title', pollId)}'",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=pollId)
    updated_poll = next((p for p in updated_polls if p["id"] == pollId), None)
    return {
        "message": "Poll closed. Recorded votes are now locked.",
        "poll": updated_poll,
    }


@router.post("/api/voting/admin/batches", status_code=201)
async def create_admin_batch(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)

    clean_code = str(body.get("code") or "").strip().upper()
    clean_name = str(body.get("name") or "").strip()
    clean_dept = str(body.get("departmentCode") or "BSCS").strip().upper()
    year = int(body.get("year") or 1)
    semester = int(body.get("semester") or 1)
    student_count = max(1, int(body.get("studentCount") or 60))

    if not clean_code or not clean_name:
        raise HTTPException(status_code=400, detail={"error": "Batch code and batch name are required."})

    admin_inst_id = auth_user.get("institutionId") or ""
    client = require_supabase_client()

    try:
        existing = client.select_one(
            "batches",
            filters={"code": f"ilike.{clean_code}", "institution_id": f"eq.{admin_inst_id}"},
            select="id",
        )
        if existing:
            raise HTTPException(
                status_code=409,
                detail={"error": f'A batch with code "{clean_code}" already exists in your university.'},
            )

        slug = re.sub(r"[^a-z0-9]", "-", clean_code.lower())
        batch_id = f"batch-{slug}-{hex(int(time.time() * 1000))[2:]}"
        current_iso = now_iso()

        client.insert(
            "batches",
            {
                "id": batch_id,
                "code": clean_code,
                "name": clean_name,
                "department_code": clean_dept,
                "year": year,
                "semester": semester,
                "student_count": student_count,
                "institution_id": admin_inst_id,
                "created_at": current_iso,
            },
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Batch {clean_code} created.",
        "batchId": batch_id,
    }


@router.post("/api/voting/admin/br-accounts", status_code=201)
async def create_br_account(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)

    existing_user_id = str(body.get("existingUserId") or "").strip()
    clean_name = str(body.get("name") or "").strip()
    clean_email = str(body.get("email") or "").strip().lower()
    clean_password = str(body.get("password") or "").strip()
    req_batch_id = str(body.get("academicBatchId") or body.get("batchId") or "").strip()
    gender_role = str(body.get("genderRole") or "").strip().lower()
    explicit_gender = str(body.get("gender") or "").strip().lower()
    replace_existing = bool(body.get("replaceExisting"))

    if gender_role not in ("male", "female"):
        raise HTTPException(
            status_code=400,
            detail={"error": 'Representative slot role must explicitly be either "male" (Regular BR) or "female" (Female BR).'},
        )
    if explicit_gender and explicit_gender != gender_role:
        raise HTTPException(
            status_code=400,
            detail={"error": f'Explicit gender "{explicit_gender}" does not match target representative slot "{gender_role}".'},
        )
    if not req_batch_id:
        raise HTTPException(status_code=400, detail={"error": "Target parent batch is required."})
    if not existing_user_id and (not clean_name or not clean_email):
        raise HTTPException(
            status_code=400,
            detail={"error": "Select an existing batch student or provide full name and institutional email."},
        )
    if clean_password and len(clean_password) < 6:
        raise HTTPException(status_code=400, detail={"error": "BR password must be at least 6 characters long."})

    client = require_supabase_client()
    user_inst_id = scoped_uni_id(auth_user, str(body.get("institutionId") or ""))

    try:
        parent_ctx = resolve_parent_batches_for_institution(client, user_inst_id)
        parent_by_id = parent_ctx["parentById"]
        sec_to_parent = parent_ctx["sectionToParentId"]

        parent_obj = parent_by_id.get(req_batch_id) or parent_by_id.get(sec_to_parent.get(req_batch_id, ""))
        if not parent_obj or not parent_obj.get("primaryBatchRowId"):
            raise HTTPException(status_code=404, detail={"error": "Selected parent batch or its section records do not exist."})

        primary_batch_id = str(parent_obj["primaryBatchRowId"])
        sibling_sec_ids = [str(s) for s in (parent_obj.get("sectionIds") or [primary_batch_id]) if s]
        parent_code = parent_obj["batchCode"]
        parent_name = parent_obj["name"]
        role_label = "Female BR" if gender_role == "female" else "Regular BR"

        # Enforce unique active Regular BR / Female BR across ALL sibling sections of the parent batch
        existing_slots = client.select(
            "br_assignments",
            filters={
                "batch_id": f"in.({','.join(sibling_sec_ids)})",
                "gender_role": f"eq.{gender_role}",
                "is_active": "eq.true",
            },
            select="id,user_id",
        )
        if existing_slots:
            if not replace_existing:
                slot_user = client.select_one("users", filters={"id": f"eq.{existing_slots[0]['user_id']}"}, select="name")
                current_br_name = (slot_user or {}).get("name") or existing_slots[0]["user_id"]
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": (
                            f'Batch {parent_code} already has an active {role_label} ({current_br_name}). '
                            f'Enable "Replace current representative" or remove the existing {role_label} first.'
                        )
                    },
                )
            replaced_uids = [str(s["user_id"]) for s in existing_slots if s.get("user_id")]
            client.update(
                "br_assignments",
                {"batch_id": f"in.({','.join(sibling_sec_ids)})", "gender_role": f"eq.{gender_role}", "is_active": "eq.true"},
                {"is_active": False},
            )
            inst_meta_curr = get_institution_meta(client, user_inst_id)
            prev_roles_map = inst_meta_curr.get("brPrevRoles") if isinstance(inst_meta_curr.get("brPrevRoles"), dict) else {}
            for ruid in replaced_uids:
                if existing_user_id and ruid == existing_user_id:
                    continue
                if prev_roles_map.get(ruid) == "student":
                    client.update("users", {"id": f"eq.{ruid}"}, {"role": "student"})
                r_row = client.select_one("users", filters={"id": f"eq.{ruid}"}, select="auth_user_id")
                invalidate_auth_cache_for_user(user_id=ruid, auth_uid=str((r_row or {}).get("auth_user_id") or "") or None)

        current_iso = now_iso()
        has_ab_col = getattr(client, "has_column", lambda t, c: False)("br_assignments", "academic_batch_id")

        if existing_user_id:
            target_u = client.select_one("users", filters={"id": f"eq.{existing_user_id}"})
            if not target_u:
                raise HTTPException(status_code=404, detail={"error": "Selected student/member account not found."})
            assert_institution_access(auth_user, target_u.get("institution_id"))
            if not target_u.get("is_active", True):
                raise HTTPException(status_code=400, detail={"error": "Inactive accounts cannot be appointed as Batch Representative."})
            u_sys_role = normalize_system_role(target_u.get("role"))
            if u_sys_role not in ("student", "br"):
                raise HTTPException(status_code=400, detail={"error": "Only members/students belonging to the batch can be appointed as BR."})

            inst_meta_curr = get_institution_meta(client, user_inst_id)
            br_scopes = inst_meta_curr.get("brBatchScopes") if isinstance(inst_meta_curr.get("brBatchScopes"), dict) else {}
            u_parent_id = str(br_scopes.get(existing_user_id) or "") or sec_to_parent.get(str(target_u.get("batch_id") or ""), "")
            if u_parent_id != parent_obj["id"]:
                raise HTTPException(
                    status_code=403,
                    detail={"error": f"Selected member does not belong to Batch {parent_code}. BRs must belong to the batch they represent."},
                )

            u_existing_gender = str(target_u.get("gender") or "").strip().lower()
            if u_existing_gender in ("male", "female") and u_existing_gender != gender_role:
                raise HTTPException(
                    status_code=400,
                    detail={
                        "error": (
                            f"Selected member's recorded gender ({u_existing_gender}) does not match the "
                            f"{role_label} role ({gender_role})."
                        )
                    },
                )

            client.update("br_assignments", {"user_id": f"eq.{existing_user_id}", "is_active": "eq.true"}, {"is_active": False})
            client.update(
                "users",
                {"id": f"eq.{existing_user_id}"},
                {"role": "br", "gender": gender_role},
            )
            assign_row: Dict[str, Any] = {
                "id": f"assign-{uuid.uuid4().hex[:8]}",
                "batch_id": str(target_u.get("batch_id") or primary_batch_id),
                "user_id": existing_user_id,
                "gender_role": gender_role,
                "is_active": True,
                "assigned_by": auth_user.get("name") or "Administrator",
                "assigned_at": current_iso,
            }
            if has_ab_col:
                assign_row["academic_batch_id"] = parent_obj["id"]
            client.insert("br_assignments", assign_row)
            update_institution_meta(
                client,
                user_inst_id,
                lambda meta: {
                    **meta,
                    "brBatchScopes": {
                        **(meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}),
                        existing_user_id: parent_obj["id"],
                    },
                    "brPrevRoles": {
                        **(meta.get("brPrevRoles") if isinstance(meta.get("brPrevRoles"), dict) else {}),
                        existing_user_id: (
                            (meta.get("brPrevRoles") or {}).get(existing_user_id)
                            or ("student" if u_sys_role == "student" else u_sys_role)
                        ),
                    },
                },
            )
            invalidate_auth_cache_for_user(
                user_id=existing_user_id,
                auth_uid=str(target_u.get("auth_user_id") or "") or None,
            )
            return {
                "message": f'Appointed {target_u["name"]} as {role_label} for {parent_code}.',
                "appointedUserId": existing_user_id,
            }

        existing_email = client.select_one("users", filters={"email": f"ilike.{clean_email}"}, select="id")
        if existing_email:
            raise HTTPException(
                status_code=409,
                detail={"error": f'An account with email "{clean_email}" already exists.'},
            )

        new_user_id = f"user-br-{gender_role}-{uuid.uuid4().hex[:8]}"
        gender_label = "Female" if gender_role == "female" else "Regular"
        display_label = f"{clean_name} ({gender_label} BR · {parent_code})"

        admin_inst_row = client.select_one("institutions", filters={"id": f"eq.{user_inst_id}"}, select="name")
        admin_inst_name = admin_inst_row["name"] if admin_inst_row else ""

        internal_secret = clean_password or uuid.uuid4().hex + uuid.uuid4().hex
        created_auth_uid = provision_supabase_auth_user_for_profile(
            email=clean_email,
            password=internal_secret,
            name=display_label,
            user_metadata={"name": display_label, "institution_id": user_inst_id},
        )
        new_user_row: Dict[str, Any] = {
            "id": new_user_id,
            "name": display_label,
            "email": clean_email,
            "password_hash": None if created_auth_uid else hash_password(internal_secret),
            "role": "br",
            "gender": gender_role,
            "batch_id": primary_batch_id,
            "is_active": True,
            "must_reset_password": True,
            "credential_hint": None,
            "institution": admin_inst_name,
            "institution_id": user_inst_id,
            "created_at": current_iso,
        }
        if created_auth_uid:
            new_user_row["auth_user_id"] = created_auth_uid
        try:
            insert_public_user_profile(client, new_user_row)
        except Exception:
            if created_auth_uid:
                supabase_admin_delete_user(created_auth_uid)
            raise
        assign_row = {
            "id": f"assign-{uuid.uuid4().hex[:8]}",
            "batch_id": primary_batch_id,
            "user_id": new_user_id,
            "gender_role": gender_role,
            "is_active": True,
            "assigned_by": auth_user.get("name") or "Administrator",
            "assigned_at": current_iso,
        }
        if has_ab_col:
            assign_row["academic_batch_id"] = parent_obj["id"]
        client.insert("br_assignments", assign_row)
        update_institution_meta(
            client,
            user_inst_id,
            lambda meta: {
                **meta,
                "brBatchScopes": {
                    **(meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}),
                    new_user_id: parent_obj["id"],
                },
            },
        )
        invalidate_auth_cache_for_user(user_id=new_user_id, auth_uid=created_auth_uid)
        from app.routers.auth import issue_user_password_token
        reset_setup = issue_user_password_token(
            client,
            new_user_row,
            purpose="br_invite",
            ttl_hours=72,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Created {role_label} account for {parent_code}.",
        "issuedCredentials": {
            "userId": new_user_id,
            "name": display_label,
            "email": clean_email,
            "batchCode": parent_code,
            "batchName": parent_name,
            "genderRole": gender_role,
            "mustResetPassword": True,
        },
        "resetSetup": reset_setup,
    }


@router.patch("/api/voting/admin/br-accounts/{userId}")
async def update_br_account(userId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    action = body.get("action")
    new_password = str(body.get("newPassword") or "").strip()
    req_batch_id = str(body.get("academicBatchId") or body.get("batchId") or "").strip()
    gender_role = str(body.get("genderRole") or "").strip().lower()

    client = require_supabase_client()
    try:
        br_user = client.select_one("users", filters={"id": f"eq.{userId}", "role": "eq.br"})
        if not br_user:
            raise HTTPException(status_code=404, detail={"error": "Batch Representative account not found."})
        assert_institution_access(auth_user, br_user.get("institution_id"))
        user_inst_id = str(br_user.get("institution_id") or auth_user.get("institutionId") or "")
        current_iso = now_iso()

        if action == "remove_slot":
            client.update("br_assignments", {"user_id": f"eq.{userId}", "is_active": "eq.true"}, {"is_active": False})
            inst_meta = get_institution_meta(client, user_inst_id)
            prev_roles = inst_meta.get("brPrevRoles") if isinstance(inst_meta.get("brPrevRoles"), dict) else {}
            stu_rec = client.select_one("students", filters={"user_id": f"eq.{userId}"}, select="id")
            if prev_roles.get(userId) == "student" or stu_rec:
                client.update("users", {"id": f"eq.{userId}"}, {"role": "student"})
                msg = f'Removed BR role for "{br_user["name"]}" and restored Student status.'
            else:
                client.update("users", {"id": f"eq.{userId}"}, {"is_active": False})
                msg = f'Removed BR assignment and deactivated standalone BR account "{br_user["name"]}".'
            update_institution_meta(
                client,
                user_inst_id,
                lambda meta: {
                    **meta,
                    "brBatchScopes": {
                        k: v
                        for k, v in (meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}).items()
                        if k != userId
                    },
                },
            )
            invalidate_auth_cache_for_user(user_id=userId, auth_uid=str(br_user.get("auth_user_id") or "") or None)
            return {"message": msg}

        if action == "deactivate":
            br_auth_uid = str(br_user.get("auth_user_id") or "").strip()
            if br_auth_uid and is_supabase_auth_required():
                require_supabase_auth_ready(require_admin=True)
                try:
                    supabase_admin_update_user(br_auth_uid, ban_duration="876000h")
                except SupabaseAuthError as err:
                    raise HTTPException(status_code=502, detail={"error": err.message})
            client.update("users", {"id": f"eq.{userId}"}, {"is_active": False})
            client.update("br_assignments", {"user_id": f"eq.{userId}"}, {"is_active": False})
            invalidate_auth_cache_for_user(user_id=userId, auth_uid=br_auth_uid or None)
            return {"message": f'Deactivated BR account "{br_user["name"]}".'}

        if action == "activate":
            br_auth_uid = str(br_user.get("auth_user_id") or "").strip()
            if br_auth_uid and is_supabase_auth_required():
                require_supabase_auth_ready(require_admin=True)
                try:
                    supabase_admin_update_user(br_auth_uid, ban_duration="none")
                except SupabaseAuthError as err:
                    raise HTTPException(status_code=502, detail={"error": err.message})
            client.update("users", {"id": f"eq.{userId}"}, {"is_active": True})
            parent_ctx = resolve_parent_batches_for_institution(client, user_inst_id)
            br_g = str(br_user.get("gender") or "").strip().lower()
            inst_meta = get_institution_meta(client, user_inst_id)
            br_scopes = inst_meta.get("brBatchScopes") if isinstance(inst_meta.get("brBatchScopes"), dict) else {}
            target_ab_id = str(br_scopes.get(userId) or "") or parent_ctx["sectionToParentId"].get(str(br_user.get("batch_id") or ""), "")
            parent_obj = parent_ctx["parentById"].get(target_ab_id)
            if parent_obj and br_g in ("male", "female"):
                sib_ids = [str(s) for s in (parent_obj.get("sectionIds") or [parent_obj["primaryBatchRowId"]]) if s]
                client.update(
                    "br_assignments",
                    {"batch_id": f"in.({','.join(sib_ids)})", "gender_role": f"eq.{br_g}", "is_active": "eq.true"},
                    {"is_active": False},
                )
                assign_row: Dict[str, Any] = {
                    "id": f"assign-{uuid.uuid4().hex[:8]}",
                    "batch_id": parent_obj["primaryBatchRowId"],
                    "user_id": userId,
                    "gender_role": br_g,
                    "is_active": True,
                    "assigned_by": auth_user.get("name") or "Administrator",
                    "assigned_at": current_iso,
                }
                if getattr(client, "has_column", lambda t, c: False)("br_assignments", "academic_batch_id"):
                    assign_row["academic_batch_id"] = parent_obj["id"]
                client.insert("br_assignments", assign_row)
            invalidate_auth_cache_for_user(user_id=userId, auth_uid=br_auth_uid or None)
            return {"message": f'Activated BR account "{br_user["name"]}".'}

        if action == "reset_password":
            if new_password and len(new_password) < 6:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "New password must be at least 6 characters long."},
                )
            br_patch: Dict[str, Any] = {"credential_hint": None, "must_reset_password": True, "is_active": True}
            if new_password:
                br_auth_uid = str(br_user.get("auth_user_id") or "").strip()
                if is_supabase_auth_required():
                    require_supabase_auth_ready(require_admin=True)
                    if br_auth_uid:
                        try:
                            supabase_admin_update_user(br_auth_uid, password=new_password, email_confirm=True)
                        except SupabaseAuthError as err:
                            raise HTTPException(status_code=502, detail={"error": err.message})
                    else:
                        created_auth_uid = provision_supabase_auth_user_for_profile(
                            email=str(br_user["email"]).strip().lower(),
                            password=new_password,
                            name=str(br_user.get("name") or ""),
                            user_metadata={"name": str(br_user.get("name") or "")},
                        )
                        if created_auth_uid:
                            br_patch["auth_user_id"] = created_auth_uid
                else:
                    br_patch["password_hash"] = hash_password(new_password)
            client.update("users", {"id": f"eq.{userId}"}, br_patch)
            from app.routers.auth import issue_user_password_token
            reset_setup = issue_user_password_token(
                client,
                br_user,
                purpose="br_password_reset",
                ttl_hours=48,
            )
            return {
                "message": f'Password reset initiated for "{br_user["name"]}".',
                "issuedCredentials": {
                    "userId": userId,
                    "name": br_user["name"],
                    "email": br_user["email"],
                    "mustResetPassword": True,
                },
                "resetSetup": reset_setup,
            }

        if action == "assign_slot":
            if not req_batch_id or gender_role not in ("male", "female"):
                raise HTTPException(status_code=400, detail={"error": "Target parent batch and genderRole (male/female) are required."})
            u_g = str(br_user.get("gender") or "").strip().lower()
            if u_g in ("male", "female") and u_g != gender_role:
                raise HTTPException(
                    status_code=400,
                    detail={"error": f"Account gender ({u_g}) does not match requested BR role ({gender_role})."},
                )

            parent_ctx = resolve_parent_batches_for_institution(client, user_inst_id)
            parent_obj = parent_ctx["parentById"].get(req_batch_id) or parent_ctx["parentById"].get(
                parent_ctx["sectionToParentId"].get(req_batch_id, "")
            )
            if not parent_obj or not parent_obj.get("primaryBatchRowId"):
                raise HTTPException(status_code=404, detail={"error": "Target parent batch not found."})

            sib_ids = [str(s) for s in (parent_obj.get("sectionIds") or [parent_obj["primaryBatchRowId"]]) if s]
            client.update(
                "br_assignments",
                {"batch_id": f"in.({','.join(sib_ids)})", "gender_role": f"eq.{gender_role}", "is_active": "eq.true"},
                {"is_active": False},
            )
            client.update("br_assignments", {"user_id": f"eq.{userId}", "is_active": "eq.true"}, {"is_active": False})
            client.update(
                "users",
                {"id": f"eq.{userId}"},
                {"batch_id": parent_obj["primaryBatchRowId"], "gender": gender_role, "is_active": True},
            )
            assign_row = {
                "id": f"assign-{uuid.uuid4().hex[:8]}",
                "batch_id": parent_obj["primaryBatchRowId"],
                "user_id": userId,
                "gender_role": gender_role,
                "is_active": True,
                "assigned_by": auth_user.get("name") or "Administrator",
                "assigned_at": current_iso,
            }
            if getattr(client, "has_column", lambda t, c: False)("br_assignments", "academic_batch_id"):
                assign_row["academic_batch_id"] = parent_obj["id"]
            client.insert("br_assignments", assign_row)
            update_institution_meta(
                client,
                user_inst_id,
                lambda meta: {
                    **meta,
                    "brBatchScopes": {
                        **(meta.get("brBatchScopes") if isinstance(meta.get("brBatchScopes"), dict) else {}),
                        userId: parent_obj["id"],
                    },
                },
            )
            invalidate_auth_cache_for_user(user_id=userId, auth_uid=str(br_user.get("auth_user_id") or "") or None)
            role_lbl = "Female BR" if gender_role == "female" else "Regular BR"
            return {"message": f'Assigned "{br_user["name"]}" as {role_lbl} for {parent_obj["batchCode"]}.'}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    raise HTTPException(status_code=400, detail={"error": "Unsupported action."})


@router.patch("/api/voting/admin/polls/{pollId}/status")
async def update_poll_status(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()

    try:
        existing = client.select_one("polls", filters={"id": f"eq.{pollId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Question not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))

        next_status = str(body.get("status") or existing["status"]).strip()
        if next_status not in ("Pending", "Approved", "Published", "Needs Correction", "Rejected", "Closed"):
            raise HTTPException(status_code=400, detail={"error": f"Unsupported poll status '{next_status}'."})

        rejection_reason = str(body.get("rejectionReason") or "").strip()
        correction_note = str(body.get("correctionNote") or body.get("rejectionReason") or "").strip()

        if next_status == "Rejected" and not rejection_reason:
            raise HTTPException(
                status_code=400,
                detail={"error": "Please provide a rejection reason so the Batch Representative understands the feedback."},
            )
        if next_status == "Needs Correction" and not correction_note:
            raise HTTPException(
                status_code=400,
                detail={"error": "Please provide clear correction notes explaining what the Batch Representative should revise."},
            )

        current_iso = now_iso()
        next_visibility = body.get("resultVisibility") or existing["result_visibility"]
        next_start_at = body["startAt"] if "startAt" in body else existing.get("start_at")
        next_end_at = body["endAt"] if "endAt" in body else existing.get("end_at")
        next_scope = body.get("targetScope") or existing["target_scope"]
        if next_start_at and next_end_at and str(next_start_at) >= str(next_end_at):
            raise HTTPException(status_code=400, detail={"error": "startAt must be earlier than endAt."})

        published_at = (
            current_iso
            if next_status == "Published" and not existing.get("published_at")
            else existing.get("published_at")
        )
        closed_at = (
            current_iso
            if next_status == "Closed"
            else (None if next_status == "Published" else existing.get("closed_at"))
        )

        has_corr_col = getattr(client, "has_column", lambda t, c: False)("polls", "correction_note")
        db_status = "Rejected" if (next_status == "Needs Correction" and not has_corr_col) else next_status
        poll_patch: Dict[str, Any] = {
            "status": db_status,
            "rejection_reason": rejection_reason if next_status == "Rejected" else (correction_note if db_status == "Rejected" else None),
            "result_visibility": next_visibility,
            "start_at": next_start_at,
            "end_at": next_end_at,
            "target_scope": next_scope,
            "published_at": published_at,
            "closed_at": closed_at,
            "updated_at": current_iso,
        }
        if has_corr_col:
            poll_patch["correction_note"] = correction_note if next_status == "Needs Correction" else None

        # Stage 1 poll approval MUST NEVER auto-approve Stage 2 optimizer eligibility
        if next_status in ("Approved", "Published") and existing.get("optimizer_approval_status") != "pending_review":
            poll_patch["optimizer_approval_status"] = "pending_review"

        client.update("polls", {"id": f"eq.{pollId}"}, poll_patch)

        meta_cat = f"poll_meta:{pollId}"
        existing_meta_row = client.select_one(
            "feedback",
            filters={"institution_id": f"eq.{existing['institution_id']}", "category": f"eq.{meta_cat}"},
            order="created_at.desc",
        )
        parsed_meta = safe_json_loads(existing_meta_row.get("comment"), {}) if existing_meta_row else {}
        if not isinstance(parsed_meta, dict):
            parsed_meta = {}
        parsed_meta.update(
            {
                "poll_id": pollId,
                "workflow_status": next_status,
                "correction_note": correction_note if next_status == "Needs Correction" else None,
            }
        )
        if existing_meta_row:
            client.update("feedback", {"id": f"eq.{existing_meta_row['id']}"}, {"comment": json.dumps(parsed_meta)})
        elif next_status == "Needs Correction":
            client.insert(
                "feedback",
                {
                    "id": str(uuid.uuid4()),
                    "institution_id": existing["institution_id"],
                    "user_id": auth_user.get("userId"),
                    "category": meta_cat,
                    "rating": 5,
                    "comment": json.dumps(parsed_meta),
                    "created_at": current_iso,
                },
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=pollId)
    updated_poll = next((p for p in updated_polls if p["id"] == pollId), None)

    return {
        "message": f"Question status updated to {next_status}.",
        "poll": updated_poll,
    }


@router.delete("/api/voting/admin/polls/{pollId}")
def delete_poll(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    client = require_supabase_client()
    try:
        existing = client.select_one("polls", filters={"id": f"eq.{pollId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Question not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        client.delete("polls", {"id": f"eq.{pollId}"})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Question permanently removed."}


@router.patch("/api/voting/admin/polls/{pollId}/optimizer-approval")
async def update_poll_optimizer_approval(pollId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    approval_status = str(body.get("approvalStatus") or "").strip()
    rejection_reason = str(body.get("rejectionReason") or "").strip()

    if approval_status not in ("pending_review", "approved_for_optimizer", "rejected_from_optimizer"):
        raise HTTPException(
            status_code=400,
            detail={"error": "Invalid approval status for optimizer integration."},
        )

    if approval_status == "rejected_from_optimizer" and not rejection_reason:
        raise HTTPException(
            status_code=400,
            detail={"error": "Please provide a reason for excluding this poll from the optimizer."},
        )

    current_iso = now_iso()
    client = require_supabase_client()
    try:
        poll = client.select_one("polls", filters={"id": f"eq.{pollId}"})
        if not poll:
            raise HTTPException(status_code=404, detail={"error": "Poll not found."})
        assert_institution_access(auth_user, poll.get("institution_id"))

        if approval_status in ("approved_for_optimizer", "rejected_from_optimizer") and poll.get("status") != "Closed":
            raise HTTPException(
                status_code=400,
                detail={"error": "Only Closed polls can be reviewed or approved for timetable optimization."},
            )
        norm_cat = normalize_poll_category(poll.get("poll_category") or "")
        if approval_status == "approved_for_optimizer" and norm_cat == "general_suggestion":
            raise HTTPException(
                status_code=400,
                detail={"error": "General Feedback polls are advisory only and cannot be approved for the optimizer."},
            )

        client.update(
            "polls",
            {"id": f"eq.{pollId}"},
            {
                "optimizer_approval_status": approval_status,
                "optimizer_approved_by": auth_user.get("userId"),
                "optimizer_approved_at": current_iso if approval_status == "approved_for_optimizer" else None,
                "optimizer_rejection_reason": rejection_reason if approval_status == "rejected_from_optimizer" else None,
                "updated_at": current_iso,
            },
        )
        if not getattr(client, "has_column", lambda t, c: True)("polls", "optimizer_approval_status"):
            meta_cat = f"poll_meta:{pollId}"
            existing_meta = client.select_one(
                "feedback",
                filters={"institution_id": f"eq.{poll['institution_id']}", "category": f"eq.{meta_cat}"},
                order="created_at.desc",
            )
            parsed_meta = safe_json_loads(existing_meta.get("comment"), {}) if existing_meta else {}
            if not isinstance(parsed_meta, dict):
                parsed_meta = {}
            parsed_meta.update(
                {
                    "poll_id": pollId,
                    "optimizer_approval_status": approval_status,
                    "optimizer_rejection_reason": rejection_reason if approval_status == "rejected_from_optimizer" else None,
                    "optimizer_approved_at": current_iso if approval_status == "approved_for_optimizer" else None,
                }
            )
            if existing_meta:
                client.update("feedback", {"id": f"eq.{existing_meta['id']}"}, {"comment": json.dumps(parsed_meta)})
            else:
                client.insert(
                    "feedback",
                    {
                        "id": str(uuid.uuid4()),
                        "institution_id": poll["institution_id"],
                        "user_id": auth_user.get("userId"),
                        "category": meta_cat,
                        "rating": 5,
                        "comment": json.dumps(parsed_meta),
                        "created_at": current_iso,
                    },
                )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    updated_polls = build_enriched_polls_for_user(auth_user, poll_id=pollId)
    updated_poll = next((p for p in updated_polls if p["id"] == pollId), None)
    return {
        "message": f"Poll optimizer approval status updated to {approval_status}.",
        "poll": updated_poll,
    }


@router.get("/api/voting/admin/active-preferences")
def get_active_preferences_overview(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    term_raw = get_query_param(request, "termIds", get_query_param(request, "termId", "")).strip()
    scoped_term_ids = {t.strip() for t in term_raw.split(",") if t.strip()} or None
    batch_raw = get_query_param(request, "batchIds", "").strip()
    scoped_batch_ids = {b.strip() for b in batch_raw.split(",") if b.strip()} or None
    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"}) or {}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    inf_weight = float(inst.get("voting_preference_influence") if inst.get("voting_preference_influence") is not None else 0.65)
    low_thresh = float(inst.get("low_participation_threshold") if inst.get("low_participation_threshold") is not None else 25.0)

    from app.optimization.preference_aggregator import aggregate_approved_voting_preferences
    agg = aggregate_approved_voting_preferences(
        uni_id,
        inf_weight,
        low_thresh,
        client=client,
        scoped_batch_ids=scoped_batch_ids,
        scoped_term_ids=scoped_term_ids,
    )

    return {
        "useVotingPreferences": bool(inst.get("use_voting_preferences", True)),
        "votingPreferenceInfluence": inf_weight,
        "lowParticipationThreshold": low_thresh,
        "batchPreferences": agg.get("batchPreferences", {}),
        "parentBatchPreferences": agg.get("parentBatchPreferences", {}),
        "traceability": agg.get("traceability", []),
        "excluded": agg.get("excluded", []),
        "conflicts": agg.get("conflicts", []),
        "lowParticipationAlerts": agg.get("lowParticipationAlerts", []),
        "advisorySuggestions": agg.get("advisorySuggestions", []),
    }


@router.get("/api/voting/admin/optimizer-config")
def get_optimizer_voting_config(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"}) or {}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "useVotingPreferences": bool(inst.get("use_voting_preferences", True)),
        "votingPreferenceInfluence": float(inst.get("voting_preference_influence") if inst.get("voting_preference_influence") is not None else 0.65),
        "lowParticipationThreshold": float(inst.get("low_participation_threshold") if inst.get("low_participation_threshold") is not None else 25.0),
    }


@router.patch("/api/voting/admin/optimizer-config")
async def update_optimizer_voting_config(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    uni_id = scoped_uni_id(auth_user, "")
    body = await parse_json_body(request)

    patch_data: Dict[str, Any] = {}
    if "useVotingPreferences" in body:
        patch_data["use_voting_preferences"] = bool(body["useVotingPreferences"])
    if "votingPreferenceInfluence" in body:
        inf = float(body["votingPreferenceInfluence"])
        if inf < 0.0 or inf > 1.0:
            raise HTTPException(status_code=400, detail={"error": "votingPreferenceInfluence must be between 0.0 and 1.0."})
        patch_data["voting_preference_influence"] = round(inf, 2)
    if "lowParticipationThreshold" in body:
        thresh = float(body["lowParticipationThreshold"])
        if thresh < 1.0 or thresh > 100.0:
            raise HTTPException(status_code=400, detail={"error": "lowParticipationThreshold must be between 1 and 100."})
        patch_data["low_participation_threshold"] = round(thresh, 2)

    client = require_supabase_client()
    try:
        if patch_data:
            client.update("institutions", {"id": f"eq.{uni_id}"}, patch_data)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Voting optimizer configuration updated successfully."}


@router.post("/api/timetables/{versionId}/feedback", status_code=201)
async def submit_timetable_feedback(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    body = await parse_json_body(request)

    timings = int(body.get("timingsRating") or body.get("timings_rating") or 5)
    compactness = int(body.get("compactnessRating") or body.get("compactness_rating") or 5)
    gaps = int(body.get("gapsRating") or body.get("gaps_rating") or 5)
    free_day = int(body.get("freeDayRating") or body.get("free_day_rating") or 5)
    overall = int(body.get("overallRating") or body.get("overall_rating") or 5)
    note = str(body.get("preferredAdjustmentNote") or body.get("preferred_adjustment_note") or "").strip()

    client = require_supabase_client()
    feedback_id = f"fb-{uuid.uuid4().hex[:10]}"
    current_iso = now_iso()
    fb_payload = {
        "id": feedback_id,
        "institution_id": uni_id,
        "timetable_version_id": versionId,
        "user_id": auth_user["userId"],
        "batch_id": auth_user.get("batchId"),
        "section_code": auth_user.get("section"),
        "timings_rating": timings,
        "compactness_rating": compactness,
        "gaps_rating": gaps,
        "free_day_rating": free_day,
        "overall_rating": overall,
        "preferred_adjustment_note": note,
        "created_at": current_iso,
    }
    try:
        tt = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}", "institution_id": f"eq.{uni_id}"})
        if not tt:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})

        try:
            client.insert(
                "timetable_feedback",
                fb_payload,
                upsert=True,
                on_conflict="timetable_version_id,user_id",
            )
        except SupabaseQueryError as tbl_err:
            if not is_missing_table_error(tbl_err):
                raise
            client.insert(
                "feedback",
                {
                    "id": str(uuid.uuid4()),
                    "institution_id": uni_id,
                    "user_id": auth_user["userId"],
                    "category": f"timetable_feedback:{versionId}",
                    "rating": max(1, min(5, overall)),
                    "comment": json.dumps(fb_payload),
                    "created_at": current_iso,
                },
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Thank you! Your feedback has been recorded and will guide future optimization iterations."}


@router.get("/api/timetables/{versionId}/feedback")
def get_timetable_feedback(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    client = require_supabase_client()
    try:
        try:
            rows = client.select(
                "timetable_feedback",
                filters={"timetable_version_id": f"eq.{versionId}", "institution_id": f"eq.{uni_id}"},
            )
        except SupabaseQueryError as tbl_err:
            if not is_missing_table_error(tbl_err):
                raise
            fb_rows = client.select(
                "feedback",
                filters={"institution_id": f"eq.{uni_id}", "category": f"eq.timetable_feedback:{versionId}"},
                order="created_at.desc",
            )
            rows = [
                parsed
                for r in fb_rows
                for parsed in [safe_json_loads(r.get("comment"), None)]
                if isinstance(parsed, dict)
            ]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    total = len(rows)
    if total == 0:
        return {"totalFeedback": 0, "averages": {}, "feedback": []}

    avg_timings = sum(r["timings_rating"] for r in rows) / total
    avg_compact = sum(r["compactness_rating"] for r in rows) / total
    avg_gaps = sum(r["gaps_rating"] for r in rows) / total
    avg_free = sum(r["free_day_rating"] for r in rows) / total
    avg_overall = sum(r["overall_rating"] for r in rows) / total

    return {
        "totalFeedback": total,
        "averages": {
            "timings": round(avg_timings, 2),
            "compactness": round(avg_compact, 2),
            "gaps": round(avg_gaps, 2),
            "freeDay": round(avg_free, 2),
            "overall": round(avg_overall, 2),
        },
        "feedback": rows,
    }


# ============================================================================
# COMMUNITY SCHEDULE PROPOSALS (FEEDBACK PROPOSALS IN SCHEDULE_PROPOSALS OR FEEDBACK)
# ============================================================================

def _map_schedule_proposal(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "category": row.get("category") or "General",
        "description": row["description"],
        "targetSlot": row.get("target_slot") or row.get("targetSlot") or "",
        "submittedBy": row.get("submitted_by") or row.get("submittedBy") or "Campus Community",
        "createdAt": row.get("created_at") or row.get("createdAt") or now_iso(),
        "status": row.get("status") or "Open",
        "votesApprove": int(row.get("votes_approve") if row.get("votes_approve") is not None else (row.get("votesApprove") or 0)),
        "votesRevise": int(row.get("votes_revise") if row.get("votes_revise") is not None else (row.get("votesRevise") or 0)),
        "voters": safe_json_loads(row.get("voters"), {}),
    }


@router.get("/api/feedback/proposals")
def list_schedule_proposals(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        try:
            rows = client.select(
                "schedule_proposals",
                filters={"institution_id": f"eq.{uni_id}"},
                order="created_at.desc",
                limit=50,
            )
            return {"proposals": [_map_schedule_proposal(r) for r in rows]}
        except SupabaseQueryError as tbl_err:
            if not is_missing_table_error(tbl_err):
                raise
            fb_rows = client.select(
                "feedback",
                filters={"institution_id": f"eq.{uni_id}", "category": "eq.schedule_proposal"},
                order="created_at.desc",
                limit=50,
            )
            mapped: List[Dict[str, Any]] = []
            for fb in fb_rows:
                parsed = safe_json_loads(fb.get("comment"), None)
                if isinstance(parsed, dict) and parsed.get("title"):
                    mapped.append(_map_schedule_proposal({**parsed, "createdAt": parsed.get("createdAt") or fb.get("created_at")}))
            return {"proposals": mapped}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)


@router.post("/api/feedback/proposals", status_code=201)
async def create_schedule_proposal(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))

    title = str(body.get("title") or "").strip()
    description = str(body.get("description") or "").strip()
    category = str(body.get("category") or "General").strip()
    target_slot = str(body.get("targetSlot") or "").strip()

    if len(title) < 3 or len(description) < 5:
        raise HTTPException(
            status_code=400,
            detail={"error": "Proposal title and description are required."},
        )

    prop_id = str(body.get("id") or f"sprop-{uuid.uuid4().hex[:8]}")
    current_iso = now_iso()
    submitted_by_name = str(body.get("submittedBy") or auth_user.get("name") or "Campus Member")
    client = require_supabase_client()
    try:
        try:
            inserted = client.insert(
                "schedule_proposals",
                {
                    "id": prop_id,
                    "institution_id": uni_id,
                    "title": title,
                    "category": category,
                    "description": description,
                    "target_slot": target_slot,
                    "submitted_by": submitted_by_name,
                    "submitted_by_user_id": auth_user.get("userId"),
                    "status": "Open",
                    "votes_approve": 0,
                    "votes_revise": 0,
                    "voters": {},
                    "created_at": current_iso,
                    "updated_at": current_iso,
                },
            )
            row = inserted[0] if inserted else None
            mapped = _map_schedule_proposal(row) if row else None
        except SupabaseQueryError as tbl_err:
            if not is_missing_table_error(tbl_err):
                raise
            prop_obj = {
                "id": prop_id,
                "title": title,
                "category": category,
                "description": description,
                "targetSlot": target_slot,
                "submittedBy": submitted_by_name,
                "status": "Open",
                "votesApprove": 0,
                "votesRevise": 0,
                "voters": {},
                "createdAt": current_iso,
            }
            client.insert(
                "feedback",
                {
                    "id": str(uuid.uuid4()),
                    "institution_id": uni_id,
                    "user_id": auth_user.get("userId"),
                    "category": "schedule_proposal",
                    "rating": 5,
                    "comment": json.dumps(prop_obj),
                    "created_at": current_iso,
                },
            )
            mapped = prop_obj
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "create",
            "scenario",
            prop_id,
            f"Submitted community schedule proposal '{title}'",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Proposal submitted to Supabase.", "proposal": mapped}


@router.post("/api/feedback/proposals/{proposalId}/vote")
async def vote_schedule_proposal(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    body = await parse_json_body(request)
    vote = str(body.get("vote") or "").strip().lower()
    if vote not in ("approve", "revise"):
        raise HTTPException(status_code=400, detail={"error": "Vote must be 'approve' or 'revise'."})

    client = require_supabase_client()
    try:
        try:
            existing = client.select_one("schedule_proposals", filters={"id": f"eq.{proposalId}"})
            if not existing:
                raise HTTPException(status_code=404, detail={"error": "Schedule proposal not found."})
            assert_institution_access(auth_user, existing.get("institution_id"))

            voters = safe_json_loads(existing.get("voters"), {})
            if not isinstance(voters, dict):
                voters = {}
            voter_key = str(auth_user.get("userId") or "user")
            voters[voter_key] = vote
            approve_cnt = sum(1 for v in voters.values() if v == "approve")
            revise_cnt = sum(1 for v in voters.values() if v == "revise")

            updated_rows = client.update(
                "schedule_proposals",
                {"id": f"eq.{proposalId}"},
                {
                    "voters": voters,
                    "votes_approve": approve_cnt,
                    "votes_revise": revise_cnt,
                    "updated_at": now_iso(),
                },
            )
            row = updated_rows[0] if updated_rows else existing
            return {"message": "Vote recorded.", "proposal": _map_schedule_proposal(row)}
        except SupabaseQueryError as tbl_err:
            if not is_missing_table_error(tbl_err):
                raise
            fb_rows = client.select(
                "feedback",
                filters={"category": "eq.schedule_proposal"},
                order="created_at.desc",
                limit=200,
            )
            target_fb = None
            target_prop = None
            for fb in fb_rows:
                parsed = safe_json_loads(fb.get("comment"), None)
                if isinstance(parsed, dict) and parsed.get("id") == proposalId:
                    target_fb = fb
                    target_prop = parsed
                    break
            if not target_fb or not target_prop:
                raise HTTPException(status_code=404, detail={"error": "Schedule proposal not found."})
            assert_institution_access(auth_user, target_fb.get("institution_id"))

            voters = target_prop.get("voters") if isinstance(target_prop.get("voters"), dict) else {}
            voter_key = str(auth_user.get("userId") or "user")
            voters[voter_key] = vote
            approve_cnt = sum(1 for v in voters.values() if v == "approve")
            revise_cnt = sum(1 for v in voters.values() if v == "revise")
            target_prop["voters"] = voters
            target_prop["votesApprove"] = approve_cnt
            target_prop["votesRevise"] = revise_cnt
            client.update(
                "feedback",
                {"id": f"eq.{target_fb['id']}"},
                {"comment": json.dumps(target_prop)},
            )
            return {"message": "Vote recorded.", "proposal": _map_schedule_proposal(target_prop)}
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
