"""
SmartGrid AI — Phase 3: Student Voting, Preferences & Faculty Integration Unit Tests.
Offline unit tests verifying term-scoped neutral student preferences, BR multi-batch & close
workflows, voting eligibility/guards, preference aggregation without cross-bleed or double counting,
admin bounds & conflict inspection, and faculty preferences/availability enforcement.
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main  # noqa: E402
from app.database.supabase import SupabaseQueryError  # noqa: E402
from app.deps import load_university_optimization_inputs  # noqa: E402
from app.optimization.chromosome import SessionGene, TimetableChromosome  # noqa: E402
from app.optimization.constraints import TimeSlotConfig, expand_sections_to_sessions  # noqa: E402
from app.optimization.fitness import evaluate_timetable_fitness  # noqa: E402
from app.optimization.preference_aggregator import aggregate_approved_voting_preferences  # noqa: E402
from database import sign_auth_token  # noqa: E402


class InMemorySupabasePhase3Stub:
    """In-memory PostgREST stub supporting eq., ilike., in.(...), or=(...), lt., order, limit."""

    def __init__(self, initial_tables: Optional[Dict[str, List[Dict[str, Any]]]] = None) -> None:
        self.tables: Dict[str, List[Dict[str, Any]]] = {
            k: copy.deepcopy(v) for k, v in (initial_tables or {}).items()
        }

    def has_column(self, table: str, column: str) -> bool:
        return True

    def _eval_single(self, row: Dict[str, Any], col: str, expr: str) -> bool:
        val = row.get(col)
        expr_s = str(expr)
        if expr_s.startswith("eq."):
            target = expr_s[3:]
            if isinstance(val, bool):
                return str(val).lower() == target.lower()
            return val is not None and str(val) == target
        if expr_s.startswith("ilike."):
            target = expr_s[6:].lower()
            return val is not None and str(val).lower() == target
        if expr_s.startswith("in.(") and expr_s.endswith(")"):
            items = [x.strip() for x in expr_s[4:-1].split(",") if x.strip()]
            return str(val) in items
        if expr_s.startswith("lt."):
            target = expr_s[3:]
            return val is not None and str(val) < target
        return True

    def _matches(self, row: Dict[str, Any], filters: Optional[Dict[str, str]]) -> bool:
        if not filters:
            return True
        for col, expr in filters.items():
            expr_s = str(expr)
            if col == "or" and expr_s.startswith("(") and expr_s.endswith(")"):
                clauses = [c.strip() for c in expr_s[1:-1].split(",") if c.strip()]
                matched_or = False
                for clause in clauses:
                    parts = clause.split(".", 1)
                    if len(parts) == 2 and self._eval_single(row, parts[0], parts[1]):
                        matched_or = True
                        break
                if not matched_or:
                    return False
                continue
            if not self._eval_single(row, col, expr_s):
                return False
        return True

    def select(
        self,
        table: str,
        filters: Optional[Dict[str, str]] = None,
        select: str = "*",
        order: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        rows = [copy.deepcopy(r) for r in self.tables.get(table, []) if self._matches(r, filters)]
        if order:
            for part in reversed([p.strip() for p in order.split(",") if p.strip()]):
                bits = part.split(".")
                col = bits[0]
                desc = len(bits) > 1 and bits[1].lower() == "desc"
                rows.sort(key=lambda r: str(r.get(col) or ""), reverse=desc)
        if limit is not None:
            rows = rows[:limit]
        return rows

    def select_one(
        self,
        table: str,
        filters: Optional[Dict[str, str]] = None,
        select: str = "*",
        order: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        res = self.select(table, filters=filters, select=select, order=order, limit=1)
        return res[0] if res else None

    def insert(
        self,
        table: str,
        payload: Any,
        upsert: bool = False,
        on_conflict: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        bucket = self.tables.setdefault(table, [])
        items = payload if isinstance(payload, list) else [payload]
        inserted: List[Dict[str, Any]] = []
        conflict_cols = [c.strip() for c in (on_conflict or "").split(",") if c.strip()]
        for item in items:
            row = copy.deepcopy(item)
            if table == "poll_votes":
                for existing in bucket:
                    if existing.get("poll_id") == row.get("poll_id") and existing.get("student_user_id") == row.get("student_user_id"):
                        raise SupabaseQueryError("duplicate key value violates unique constraint", status_code=409)
            if upsert and conflict_cols:
                matched_idx = None
                for idx, ex in enumerate(bucket):
                    if all(ex.get(c) == row.get(c) for c in conflict_cols):
                        matched_idx = idx
                        break
                if matched_idx is not None:
                    bucket[matched_idx] = row
                    inserted.append(copy.deepcopy(row))
                    continue
            bucket.append(row)
            inserted.append(copy.deepcopy(row))
        return inserted

    def update(self, table: str, filters: Dict[str, str], payload: Dict[str, Any]) -> List[Dict[str, Any]]:
        bucket = self.tables.setdefault(table, [])
        updated: List[Dict[str, Any]] = []
        for row in bucket:
            if self._matches(row, filters):
                row.update(copy.deepcopy(payload))
                updated.append(copy.deepcopy(row))
        return updated

    def delete(self, table: str, filters: Dict[str, str]) -> List[Dict[str, Any]]:
        bucket = self.tables.setdefault(table, [])
        kept: List[Dict[str, Any]] = []
        removed: List[Dict[str, Any]] = []
        for row in bucket:
            if self._matches(row, filters):
                removed.append(copy.deepcopy(row))
            else:
                kept.append(row)
        self.tables[table] = kept
        return removed


def _seed_tables() -> Dict[str, List[Dict[str, Any]]]:
    now = datetime.now(timezone.utc)
    past = (now - timedelta(days=5)).isoformat()
    future = (now + timedelta(days=5)).isoformat()
    return {
        "institutions": [
            {
                "id": "inst-1",
                "name": "Phase 3 University",
                "code": "P3U",
                "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
                "day_start_time": "09:00",
                "day_end_time": "17:00",
                "period_length_minutes": 50,
                "short_break_minutes": 10,
                "midday_break_enabled": True,
                "midday_break_start": "13:00",
                "midday_break_duration": 60,
                "use_voting_preferences": True,
                "voting_preference_influence": 0.65,
                "low_participation_threshold": 25.0,
            }
        ],
        "semesters": [
            {"id": "term-fall", "institution_id": "inst-1", "name": "Fall 2026", "code": "F26", "status": "active"},
            {"id": "term-spring", "institution_id": "inst-1", "name": "Spring 2027", "code": "S27", "status": "draft"},
        ],
        "batches": [
            {"id": "batch-cs-a", "institution_id": "inst-1", "code": "2K25-CS-A", "name": "CS A", "department_code": "CS", "year": 2, "semester": 3, "student_count": 50, "term_id": "term-fall"},
            {"id": "batch-cs-b", "institution_id": "inst-1", "code": "2K25-CS-B", "name": "CS B", "department_code": "CS", "year": 2, "semester": 3, "student_count": 50, "term_id": "term-fall"},
        ],
        "users": [
            {"id": "u-admin", "institution_id": "inst-1", "name": "Admin", "email": "admin@p3u.edu", "role": "admin", "is_active": True},
            {"id": "u-br-a", "institution_id": "inst-1", "name": "BR Alpha", "email": "br.a@p3u.edu", "role": "br", "batch_id": "batch-cs-a", "gender": "male", "is_active": True},
            {"id": "u-stu-a1", "institution_id": "inst-1", "name": "Student A1", "email": "s.a1@p3u.edu", "role": "student", "batch_id": "batch-cs-a", "section": "A", "is_active": True},
            {"id": "u-stu-a2", "institution_id": "inst-1", "name": "Student A2", "email": "s.a2@p3u.edu", "role": "student", "batch_id": "batch-cs-a", "section": "B", "is_active": True},
            {"id": "u-stu-b1", "institution_id": "inst-1", "name": "Student B1", "email": "s.b1@p3u.edu", "role": "student", "batch_id": "batch-cs-b", "section": "A", "is_active": True},
            {"id": "u-fac-1", "institution_id": "inst-1", "name": "Dr. Fac One", "email": "fac1@p3u.edu", "role": "faculty", "is_active": True},
            {"id": "u-fac-2", "institution_id": "inst-1", "name": "Dr. Fac Two", "email": "fac2@p3u.edu", "role": "faculty", "is_active": True},
        ],
        "br_assignments": [
            {"id": "bra-1", "institution_id": "inst-1", "user_id": "u-br-a", "batch_id": "batch-cs-a", "gender_role": "male", "is_active": True, "assigned_at": past},
        ],
        "instructors": [
            {"id": "inst-fac-1", "institution_id": "inst-1", "user_id": "u-fac-1", "name": "Dr. Fac One", "email": "fac1@p3u.edu", "max_weekly_hours": 16, "max_daily_classes": 3},
            {"id": "inst-fac-2", "institution_id": "inst-1", "user_id": "u-fac-2", "name": "Dr. Fac Two", "email": "fac2@p3u.edu", "max_weekly_hours": 16, "max_daily_classes": 3},
        ],
        "instructor_preferences": [],
        "instructor_availability": [],
        "student_preferences": [],
        "polls": [
            {
                "id": "poll-live-sec-a",
                "institution_id": "inst-1",
                "batch_id": "batch-cs-a",
                "title": "Preferred Morning Lecture Block",
                "description": "Vote for lecture block timing in Fall 2026.",
                "target_scope": "submitting_batch",
                "target_batch_ids": ["batch-cs-a"],
                "poll_category": "preferred_lecture_timing",
                "optimizer_approval_status": "pending_review",
                "submitted_by_user_id": "u-br-a",
                "submitted_by_name": "BR Alpha",
                "br_gender_role": "male",
                "status": "Published",
                "result_visibility": "always",
                "start_at": past,
                "end_at": future,
                "created_at": past,
                "updated_at": past,
            }
        ],
        "poll_options": [
            {"id": "opt-early", "poll_id": "poll-live-sec-a", "label": "Avoid 8:00 AM and start at 10:00 AM", "sort_order": 1},
            {"id": "opt-afternoon", "poll_id": "poll-live-sec-a", "label": "Afternoon (02:00 PM - 05:00 PM)", "sort_order": 2},
        ],
        "poll_votes": [],
        "feedback": [],
        "audit_logs": [],
        "courses": [
            {"id": "c-101", "institution_id": "inst-1", "code": "CS-101", "title": "Programming", "credit_hours": 2, "lecture_hours": 2, "lab_hours": 0, "course_type": "lecture"}
        ],
        "course_sessions": [
            {"id": "sec-cs-101", "institution_id": "inst-1", "course_id": "c-101", "batch_id": "batch-cs-a", "term_id": "term-fall", "section_code": "A", "instructor_id": "inst-fac-1", "sessions_per_week": 2}
        ],
        "classrooms": [
            {"id": "room-1", "institution_id": "inst-1", "code": "CR-101", "name": "Hall 101", "capacity": 60, "type": "lecture", "is_available": True}
        ],
        "academic_departments": [],
        "academic_programs": [],
        "timetable_versions": [],
        "constraints": [],
    }


@contextmanager
def _patched_stub(stub: InMemorySupabasePhase3Stub):
    with patch("app.database.supabase.require_supabase_client", return_value=stub), \
         patch("app.database.supabase.get_supabase_client", return_value=stub), \
         patch("app.deps.require_supabase_client", return_value=stub), \
         patch("app.deps.get_supabase_client", return_value=stub), \
         patch("app.routers.preferences.require_supabase_client", return_value=stub), \
         patch("app.routers.voting.require_supabase_client", return_value=stub), \
         patch("app.optimization.preference_aggregator.require_supabase_client", return_value=stub):
        yield


def _token(uid: str, email: str, role: str, batch_id: Optional[str] = None, section: Optional[str] = None) -> str:
    return sign_auth_token(
        {
            "userId": uid,
            "email": email,
            "role": role,
            "institutionId": "inst-1",
            "batchId": batch_id,
            "section": section,
        }
    )


class Phase3PreferencesVotingTests(unittest.TestCase):
    def test_student_preferences_term_isolation_neutral_ownership_and_reset(self) -> None:
        stub = InMemorySupabasePhase3Stub(_seed_tables())
        stu_tok = _token("u-stu-a1", "s.a1@p3u.edu", "student", "batch-cs-a", "A")
        headers = {"Authorization": f"Bearer {stu_tok}"}

        with _patched_stub(stub):
            # Self-only ownership enforcement
            st, _ = main.app.dispatch(
                "POST",
                "/api/preferences/student",
                body={"studentUserId": "u-stu-b1", "preferredFreeDay": "Fri"},
                headers=headers,
            )
            self.assertEqual(st, 403)

            # Save neutral display-only preferences + general suggestion -> stays neutral for scheduling fields
            st, resp = main.app.dispatch(
                "POST",
                "/api/preferences/student",
                body={"termId": "term-fall", "preferredFreeDay": "Fri", "avoidEarly8am": True, "generalSuggestion": "Keep lunch free"},
                headers=headers,
            )
            self.assertEqual(st, 200)
            self.assertTrue(resp["preference"]["hasPreferences"])
            self.assertEqual(resp["preference"]["preferredFreeDay"], "Fri")
            self.assertTrue(resp["preference"]["avoidEarly8am"])

            # Spring term remains neutral/unset due to term isolation
            st, spring_resp = main.app.dispatch("GET", "/api/preferences/student?termId=term-spring", headers=headers)
            self.assertEqual(st, 200)
            self.assertFalse(spring_resp["preferences"][0]["hasPreferences"])
            self.assertIsNone(spring_resp["preferences"][0]["preferredFreeDay"])
            self.assertIsNone(spring_resp["preferences"][0]["avoidEarly8am"])

            # Reset to neutral clears term preferences and records history
            st, reset_resp = main.app.dispatch(
                "POST",
                "/api/preferences/student",
                body={"termId": "term-fall", "clearPreferences": True},
                headers=headers,
            )
            self.assertEqual(st, 200)
            self.assertFalse(reset_resp["preference"]["hasPreferences"])
            self.assertIsNone(reset_resp["preference"]["preferredFreeDay"])
            self.assertGreaterEqual(len(reset_resp["preference"]["preferenceHistory"]), 2)

    def test_br_poll_creation_close_and_voting_eligibility_guards(self) -> None:
        stub = InMemorySupabasePhase3Stub(_seed_tables())
        br_tok = _token("u-br-a", "br.a@p3u.edu", "br", "batch-cs-a")
        stu_a1_tok = _token("u-stu-a1", "s.a1@p3u.edu", "student", "batch-cs-a", "A")
        stu_b1_tok = _token("u-stu-b1", "s.b1@p3u.edu", "student", "batch-cs-b", "A")
        admin_tok = _token("u-admin", "admin@p3u.edu", "admin")

        with _patched_stub(stub):
            # BR cannot create poll for unassigned batch
            st, _ = main.app.dispatch(
                "POST",
                "/api/voting/br/polls",
                body={
                    "batchId": "batch-cs-b",
                    "title": "Unauthorized Batch Poll",
                    "description": "Trying another batch",
                    "options": ["Morning", "Afternoon"],
                },
                headers={"Authorization": f"Bearer {br_tok}"},
            )
            self.assertEqual(st, 403)

            # BR creates term-scoped poll for assigned batch
            now = datetime.now(timezone.utc)
            st, created = main.app.dispatch(
                "POST",
                "/api/voting/br/polls",
                body={
                    "title": "Lab Timing Preference F26",
                    "description": "Choose continuous 3-hour laboratory block.",
                    "options": ["Morning Lab Block", "Afternoon Lab Block"],
                    "startAt": (now - timedelta(hours=1)).isoformat(),
                    "endAt": (now + timedelta(days=3)).isoformat(),
                    "termId": "term-fall",
                    "targetScope": "submitting_batch",
                    "pollCategory": "lab_timing",
                },
                headers={"Authorization": f"Bearer {br_tok}"},
            )
            self.assertEqual(st, 201)
            self.assertEqual(created["poll"]["termId"], "term-fall")

            # Student from batch B rejected (403) on batch-A poll
            st, _ = main.app.dispatch(
                "POST",
                "/api/voting/polls/poll-live-sec-a/vote",
                body={"optionId": "opt-early"},
                headers={"Authorization": f"Bearer {stu_b1_tok}"},
            )
            self.assertEqual(st, 403)

            # Student A1 votes once (201) then duplicate rejected (409)
            st, _ = main.app.dispatch(
                "POST",
                "/api/voting/polls/poll-live-sec-a/vote",
                body={"optionId": "opt-early"},
                headers={"Authorization": f"Bearer {stu_a1_tok}"},
            )
            self.assertEqual(st, 201)
            st, _ = main.app.dispatch(
                "POST",
                "/api/voting/polls/poll-live-sec-a/vote",
                body={"optionId": "opt-early"},
                headers={"Authorization": f"Bearer {stu_a1_tok}"},
            )
            self.assertEqual(st, 409)

            # BR closes live published poll belonging to assigned batch
            st, closed = main.app.dispatch(
                "PATCH",
                "/api/voting/br/polls/poll-live-sec-a/close",
                headers={"Authorization": f"Bearer {br_tok}"},
            )
            self.assertEqual(st, 200)
            self.assertEqual(closed["poll"]["status"], "Closed")

            # Admin bounds validation on optimizer-config
            st, _ = main.app.dispatch(
                "PATCH",
                "/api/voting/admin/optimizer-config",
                body={"votingPreferenceInfluence": 1.5},
                headers={"Authorization": f"Bearer {admin_tok}"},
            )
            self.assertEqual(st, 400)

    def test_aggregator_neutrality_no8am_advisory_exclusion_and_conflicts(self) -> None:
        tables = _seed_tables()
        now = datetime.now(timezone.utc)
        past = (now - timedelta(days=3)).isoformat()
        expired = (now - timedelta(days=1)).isoformat()
        tables["polls"] = [
            {
                "id": "p-no8",
                "institution_id": "inst-1",
                "batch_id": "batch-cs-a",
                "title": "Morning vs Afternoon",
                "target_scope": "submitting_batch",
                "target_batch_ids": ["batch-cs-a"],
                "poll_category": "lecture_timing",
                "optimizer_approval_status": "approved_for_optimizer",
                "status": "Closed",
                "created_at": past,
            },
            {
                "id": "p-advisory",
                "institution_id": "inst-1",
                "batch_id": "batch-cs-a",
                "title": "Campus Cafeteria Suggestion",
                "target_scope": "submitting_batch",
                "target_batch_ids": ["batch-cs-a"],
                "poll_category": "general_suggestion",
                "optimizer_approval_status": "approved_for_optimizer",
                "status": "Closed",
                "created_at": past,
            },
            {
                "id": "p-expired",
                "institution_id": "inst-1",
                "batch_id": "batch-cs-a",
                "title": "Old Semester Poll",
                "target_scope": "submitting_batch",
                "target_batch_ids": ["batch-cs-a"],
                "poll_category": "preferred_free_day",
                "optimizer_approval_status": "approved_for_optimizer",
                "status": "Closed",
                "created_at": past,
            },
            {
                "id": "p-tie",
                "institution_id": "inst-1",
                "batch_id": "batch-cs-b",
                "title": "Free Day Tie",
                "target_scope": "submitting_batch",
                "target_batch_ids": ["batch-cs-b"],
                "poll_category": "preferred_free_day",
                "optimizer_approval_status": "approved_for_optimizer",
                "status": "Closed",
                "created_at": past,
            },
        ]
        tables["poll_options"] = [
            {"id": "o1", "poll_id": "p-no8", "label": "No 8am classes (start 10am)", "sort_order": 1},
            {"id": "o2", "poll_id": "p-no8", "label": "Start at 08:00 AM", "sort_order": 2},
            {"id": "o3", "poll_id": "p-advisory", "label": "Open coffee cart", "sort_order": 1},
            {"id": "o4", "poll_id": "p-expired", "label": "Friday Free Day", "sort_order": 1},
            {"id": "o5", "poll_id": "p-tie", "label": "Monday Free", "sort_order": 1},
            {"id": "o6", "poll_id": "p-tie", "label": "Friday Free", "sort_order": 2},
        ]
        tables["poll_votes"] = [
            *[{"id": f"v1-{i}", "poll_id": "p-no8", "option_id": "o1", "batch_id": "batch-cs-a", "student_user_id": f"s{i}"} for i in range(15)],
            {"id": "vt1", "poll_id": "p-tie", "option_id": "o5", "batch_id": "batch-cs-b", "student_user_id": "sb1"},
            {"id": "vt2", "poll_id": "p-tie", "option_id": "o6", "batch_id": "batch-cs-b", "student_user_id": "sb2"},
        ]
        tables["feedback"] = [
            {"id": "fb-exp", "institution_id": "inst-1", "category": "poll_meta:p-expired", "comment": json.dumps({"poll_id": "p-expired", "expires_at": expired})},
        ]
        stub = InMemorySupabasePhase3Stub(tables)
        with _patched_stub(stub):
            agg = aggregate_approved_voting_preferences("inst-1", 0.65, 25.0, client=stub)

        bp_a = agg["batchPreferences"]["batch-cs-a"]
        self.assertTrue(bp_a["avoid_early_8am"])
        # Unvoted dimensions remain strictly None (no cross-category bleed)
        self.assertIsNone(bp_a["preferred_free_day"])
        self.assertIsNone(bp_a["preferred_lab_window"])
        self.assertIsNone(bp_a["break_schedule_preference"])

        self.assertEqual(len(agg["advisorySuggestions"]), 1)
        self.assertEqual(agg["advisorySuggestions"][0]["pollId"], "p-advisory")
        excluded_reasons = {e["pollId"]: e["reason"] for e in agg["excluded"]}
        self.assertEqual(excluded_reasons.get("p-expired"), "expired")
        conflict_types = {c["type"] for c in agg["conflicts"]}
        self.assertIn("tie_in_batch_poll", conflict_types)

    def test_faculty_preferences_self_only_and_fitness_neutral_no_phantom_penalty(self) -> None:
        stub = InMemorySupabasePhase3Stub(_seed_tables())
        fac1_tok = _token("u-fac-1", "fac1@p3u.edu", "faculty")
        headers = {"Authorization": f"Bearer {fac1_tok}"}

        with _patched_stub(stub):
            # Faculty cannot edit another faculty profile
            st, _ = main.app.dispatch(
                "POST",
                "/api/preferences/instructor",
                body={"instructorId": "inst-fac-2", "preferredDays": ["Mon", "Tue"], "preferredStartTime": "09:00", "preferredEndTime": "16:00"},
                headers=headers,
            )
            self.assertEqual(st, 403)

            # Invalid time order rejected
            st, _ = main.app.dispatch(
                "POST",
                "/api/preferences/instructor",
                body={"instructorId": "inst-fac-1", "preferredStartTime": "16:00", "preferredEndTime": "10:00"},
                headers=headers,
            )
            self.assertEqual(st, 400)

            # Valid save updates preferences & availability without touching course_sessions
            st, saved = main.app.dispatch(
                "POST",
                "/api/preferences/instructor",
                body={
                    "instructorId": "inst-fac-1",
                    "preferredDays": ["Mon", "Tue", "Wed"],
                    "preferredStartTime": "10:00",
                    "preferredEndTime": "15:00",
                    "maxWeeklyHours": 14,
                    "maxDailyClasses": 2,
                    "maxConsecutiveHours": 2,
                    "preferCompactSchedule": True,
                    "notes": "Research afternoon",
                    "unavailableSlots": [{"day": "Fri", "timeSlot": "09:00 – 09:50", "reason": "Lab Prep"}],
                },
                headers=headers,
            )
            self.assertEqual(st, 200)
            self.assertEqual(saved["instructorId"], "inst-fac-1")
            self.assertEqual(stub.tables["course_sessions"][0]["instructor_id"], "inst-fac-1")

            # Verify optimization loader avoids double counting and respects neutral rows
            inputs = load_university_optimization_inputs("inst-1", {"scope": {"termIds": ["term-fall"]}})
            self.assertEqual(len(inputs["instructor_preferences"]), 1)
            self.assertEqual(inputs["instructor_preferences"][0]["preferred_start_time"], "10:00")

        # Neutral student preference record produces zero preference penalty at any slot
        tc = TimeSlotConfig()
        sessions = expand_sections_to_sessions(
            courses=[{"id": "c1", "code": "CS-101", "creditHours": 1}],
            sections=[{"id": "s1", "courseId": "c1", "batchId": "b1", "batchCode": "B1", "instructorId": "i1"}],
            rooms=[{"id": "r1", "code": "R1", "capacity": 50, "type": "lecture"}],
            instructors=[{"id": "i1"}],
            time_config=tc,
        )
        chrom = TimetableChromosome(genes=[SessionGene(session_id=sessions[0].session_id, day="Mon", slot_idx=0, room_id="r1")])
        neutral_fit = evaluate_timetable_fitness(
            chrom,
            sessions,
            [{"id": "r1", "capacity": 50, "type": "lecture"}],
            [{"id": "i1"}],
            student_prefs=[{"batch_id": "b1", "has_preferences": False, "general_suggestion": "Free coffee"}],
            time_config=tc,
        )
        self.assertEqual(neutral_fit["softPenaltyBreakdown"]["preferencePenalty"], 0.0)


if __name__ == "__main__":
    unittest.main()
