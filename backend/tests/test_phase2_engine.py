"""
SmartGrid AI — Phase 2 Core AI Scheduling Engine Unit Tests.
Offline unit tests verifying constraint modeling, fitness/gap correctness,
metaheuristic hyperparameter wiring, unplaced diagnostics, adaptive rescheduling,
and pre-publish validation guards without touching any live database.
"""

from __future__ import annotations

import asyncio
import json
import sys
import unittest
from pathlib import Path
from typing import Any, Dict, List

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.optimization.chromosome import SessionGene, TimetableChromosome  # noqa: E402
from app.optimization.constraints import (  # noqa: E402
    TimeSlotConfig,
    diagnose_unplaceable_session,
    expand_sections_to_sessions,
    normalize_rooms_input,
    validate_pre_generation_inputs,
)
from app.optimization.fitness import evaluate_student_gaps, evaluate_timetable_fitness  # noqa: E402
from app.optimization.rescheduler import generate_rescheduling_proposal  # noqa: E402
from app.optimization.scheduler import run_hybrid_timetable_pipeline  # noqa: E402
from app.optimization.tabu_search import run_tabu_search_reschedule  # noqa: E402
from app.optimization.validator import validate_timetable_assignments  # noqa: E402
from app.services.assignment_validation import validate_sections_for_optimization  # noqa: E402
from fastapi_compat import HTTPException  # noqa: E402


class _FakeRequest:
    def __init__(self, body: Dict[str, Any]):
        self._raw = json.dumps(body).encode("utf-8")
        self.headers: Dict[str, str] = {}
        self.query_params: Dict[str, str] = {}

    async def body(self) -> bytes:
        return self._raw


class Phase2EngineTests(unittest.TestCase):
    def test_lab_instructor_and_lab_engineer_separation(self) -> None:
        tc = TimeSlotConfig()
        courses = [
            {"id": "c-lab", "code": "EE-101L", "title": "Circuits Lab", "courseType": "lab", "labCredits": 1}
        ]
        rooms = [
            {"id": "lab-1", "code": "L1", "name": "Circuits Lab", "capacity": 40, "type": "lab", "isAvailable": True}
        ]
        instructors = [
            {"id": "inst-1", "name": "Dr. Lecturer"},
            {"id": "eng-1", "name": "Eng. Lab Lead"},
        ]
        sections = [
            {
                "id": "sec-lab-1",
                "courseId": "c-lab",
                "batchId": "b-1",
                "batchCode": "EE-2025",
                "sectionCode": "A",
                "sessionType": "Lab",
                "componentType": "lab",
                "instructorId": "inst-1",
                "labEngineerId": "eng-1",
                "expectedStudents": 30,
            }
        ]
        sessions = expand_sections_to_sessions(courses, sections, rooms, instructors, tc)
        self.assertEqual(len(sessions), 1)
        sess = sessions[0]
        self.assertTrue(sess.is_lab)
        self.assertEqual(sess.instructor_id, "inst-1")
        self.assertEqual(sess.lab_engineer_id, "eng-1")
        self.assertEqual(sess.staff_ids, ["inst-1", "eng-1"])

    def test_custom_breaks_exclude_blocked_slots(self) -> None:
        tc = TimeSlotConfig.from_dict(
            {
                "workingDays": ["Mon", "Tue", "Wed", "Thu", "Fri"],
                "dayStartTime": "09:00",
                "dayEndTime": "15:00",
                "periodLengthMinutes": 50,
                "shortBreakMinutes": 10,
                "middayBreakEnabled": False,
                "customBreaks": [
                    {"days": ["Mon"], "startTime": "11:00", "endTime": "12:00", "label": "Department Seminar"}
                ],
            }
        )
        mon_starts = [s.start_time for s in tc.get_day_slots("Mon")]
        tue_starts = [s.start_time for s in tc.get_day_slots("Tue")]
        self.assertNotIn("11:00", mon_starts)
        self.assertIn("11:00", tue_starts)
        self.assertEqual(len(tc.to_metadata().get("breaks", [])), 1)

    def test_student_gap_overlap_and_marathon_reset(self) -> None:
        tc = TimeSlotConfig(day_start_time="08:00", day_end_time="17:00", midday_break_enabled=True, midday_break_start="13:00", midday_break_duration=60)
        sessions = expand_sections_to_sessions(
            courses=[
                {"id": "c1", "code": "CS-101", "creditHours": 1},
                {"id": "c2", "code": "CS-102", "creditHours": 1},
                {"id": "c3", "code": "CS-103", "creditHours": 1},
            ],
            sections=[
                {"id": "s1", "courseId": "c1", "batchId": "b1", "batchCode": "CS-1", "instructorId": "i1"},
                {"id": "s2", "courseId": "c2", "batchId": "b1", "batchCode": "CS-1", "instructorId": "i2"},
                {"id": "s3", "courseId": "c3", "batchId": "b1", "batchCode": "CS-1", "instructorId": "i3"},
            ],
            rooms=[{"id": "r1", "code": "R1", "capacity": 60, "type": "lecture"}],
            instructors=[{"id": "i1"}, {"id": "i2"}, {"id": "i3"}],
            time_config=tc,
        )
        # Overlapping s1 & s2 in Mon slot 0 should NOT produce negative or doubled continuous marathon time
        chrom = TimetableChromosome(
            genes={
                sessions[0].session_id: SessionGene(sessions[0].session_id, "Mon", 0, "r1"),
                sessions[1].session_id: SessionGene(sessions[1].session_id, "Mon", 0, "r1"),
                sessions[2].session_id: SessionGene(sessions[2].session_id, "Mon", 1, "r1"),
            }
        )
        for sess in sessions:
            chrom.genes[sess.session_id].sync_timing(sess, tc)
        gaps = evaluate_student_gaps(chrom, sessions, tc, max_continuous_mins=120)
        self.assertEqual(gaps["totalIdleMinutes"], 0)
        self.assertEqual(gaps["perBatch"]["b1"]["continuousOverloadMinutes"], 0)

    def test_fitness_penalizes_partial_schedule_and_avoids_room_offset(self) -> None:
        tc = TimeSlotConfig()
        courses = [
            {"id": "c1", "code": "CS-201", "creditHours": 2},
            {"id": "c2", "code": "CS-202", "creditHours": 2},
        ]
        rooms = normalize_rooms_input([{"id": "r1", "code": "R1", "capacity": 60, "type": "lecture"}])
        instructors = [{"id": "i1", "name": "Alice"}, {"id": "i2", "name": "Bob"}]
        sections = [
            {"id": "s1", "courseId": "c1", "batchId": "b1", "batchCode": "B1", "instructorId": "i1"},
            {"id": "s2", "courseId": "c2", "batchId": "b2", "batchCode": "B2", "instructorId": "i2"},
        ]
        sessions = expand_sections_to_sessions(courses, sections, rooms, instructors, tc)
        empty_chrom = TimetableChromosome(genes={})
        metrics = evaluate_timetable_fitness(empty_chrom, sessions, rooms, instructors, tc)
        self.assertEqual(metrics["roomUtilization"], 0.0)
        self.assertLess(metrics["studentSatisfaction"], 50.0)
        self.assertEqual(metrics["hardViolations"], len(sessions))

    def test_validator_and_readiness_room_capacity_and_equipment(self) -> None:
        readiness = validate_sections_for_optimization(
            uni_id="uni-test",
            sections=[
                {
                    "id": "sec-1",
                    "courseId": "c1",
                    "courseCode": "CS-401",
                    "sectionCode": "A",
                    "studentGroupId": "b1",
                    "sessionType": "Lab",
                    "componentType": "lab",
                    "instructorId": "i1",
                    "labEngineerId": "i1",
                    "enrollment": 80,
                    "requiredEquipment": ["GPU"],
                }
            ],
            courses=[{"id": "c1", "code": "CS-401", "courseType": "lab"}],
            rooms_raw=[{"id": "lab-small", "code": "L-SM", "type": "lab", "capacity": 30, "equipment": []}],
            instructors=[{"id": "i1", "name": "Eng", "is_active": True}],
        )
        self.assertFalse(readiness["ready"])
        self.assertTrue(any(b["code"] == "insufficient_room_capacity" for b in readiness["blockers"]))

        tc = TimeSlotConfig()
        sessions = expand_sections_to_sessions(
            courses=[{"id": "c1", "code": "CS-401", "courseType": "lecture", "creditHours": 1}],
            sections=[{"id": "s1", "courseId": "c1", "batchId": "b1", "instructorId": "i1"}],
            rooms=[{"id": "r1", "code": "R1", "type": "lecture", "capacity": 60}],
            instructors=[{"id": "i1", "max_daily_classes": 1}],
            time_config=tc,
        )
        sessions2 = expand_sections_to_sessions(
            courses=[
                {"id": "c1", "code": "CS-401", "courseType": "lecture", "creditHours": 1},
                {"id": "c2", "code": "CS-402", "courseType": "lecture", "creditHours": 1},
            ],
            sections=[
                {"id": "s1", "courseId": "c1", "batchId": "b1", "instructorId": "i1"},
                {"id": "s2", "courseId": "c2", "batchId": "b2", "instructorId": "i1"},
            ],
            rooms=[{"id": "r1", "code": "R1", "type": "lecture", "capacity": 60}],
            instructors=[{"id": "i1", "max_daily_classes": 1}],
            time_config=tc,
        )
        assignments = {
            sessions2[0].session_id: ("Mon", "09:00", "r1"),
            sessions2[1].session_id: ("Mon", "10:00", "r1"),
        }
        val = validate_timetable_assignments(
            assignments,
            sessions2,
            [{"id": "r1", "code": "R1", "type": "lecture", "capacity": 60}],
            tc,
            instructors=[{"id": "i1", "max_daily_classes": 1}],
            constraints_config={"enforce_instructor_max_daily_classes": True},
        )
        self.assertFalse(val.is_valid)
        self.assertTrue(any(v.violation_type == "instructor_daily_classes_exceeded" for v in val.violations))

    def test_hybrid_pipeline_hyperparameters_and_tabu_reschedule_mode(self) -> None:
        courses = [
            {"id": "c1", "code": "CS-101", "creditHours": 2},
            {"id": "c2", "code": "CS-102", "creditHours": 2},
        ]
        rooms = [
            {"id": "r1", "code": "LH-1", "type": "lecture", "capacity": 60, "isAvailable": True},
            {"id": "r2", "code": "LH-2", "type": "lecture", "capacity": 60, "isAvailable": True},
        ]
        instructors = [{"id": "i1", "name": "Inst 1"}, {"id": "i2", "name": "Inst 2"}]
        sections = [
            {"id": "sec1", "courseId": "c1", "batchId": "b1", "batchCode": "CS-2025", "instructorId": "i1", "expectedStudents": 40},
            {"id": "sec2", "courseId": "c2", "batchId": "b1", "batchCode": "CS-2025", "instructorId": "i2", "expectedStudents": 40},
        ]
        res = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms,
            student_groups=[{"id": "b1", "code": "CS-2025", "size": 40}],
            instructors=instructors,
            algorithm="hybrid_dsatur_ga_sa",
            hyperparameters={
                "populationSize": 4,
                "generations": 3,
                "crossoverRate": 0.65,
                "mutationRate": 0.3,
                "elitismCount": 1,
                "saIterations": 10,
                "coolingRate": 0.90,
            },
        )
        self.assertTrue(res["feasible"])
        self.assertEqual(res["fullyPlacedSections"], 2)
        self.assertEqual(res["algorithmExecution"]["hyperparameters"]["populationSize"], 4)
        self.assertEqual(len(res["algorithmExecution"]["stages"]), 3)
        self.assertIn("softPenaltyTotal", res)

        # Now invoke tabu_reschedule using the generated assignments as current_assignments
        tabu_res = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms,
            student_groups=[{"id": "b1", "code": "CS-2025", "size": 40}],
            instructors=instructors,
            algorithm="tabu_reschedule",
            current_assignments=res["assignments"],
            hyperparameters={"tabuIterations": 12, "tabuTenure": 5},
        )
        self.assertTrue(tabu_res["feasible"])
        self.assertEqual(tabu_res["placedSessions"], res["totalSessions"])

    def test_tabu_reschedule_swap_and_operating_hours_capacity_detection(self) -> None:
        tc_old = TimeSlotConfig(working_days=["Mon", "Tue"], day_start_time="09:00", day_end_time="17:00")
        tc_new = TimeSlotConfig(working_days=["Mon", "Tue"], day_start_time="09:00", day_end_time="12:00")
        courses = [
            {"id": "c1", "code": "CS-101", "creditHours": 1},
            {"id": "c2", "code": "CS-102", "creditHours": 1},
        ]
        rooms = [
            {"id": "r1", "code": "R1", "type": "lecture", "capacity": 60, "isAvailable": True},
            {"id": "r2", "code": "R2", "type": "lecture", "capacity": 60, "isAvailable": True},
        ]
        instructors = [{"id": "i1", "name": "Inst 1"}, {"id": "i2", "name": "Inst 2"}]
        sections = [
            {"id": "sec1", "courseId": "c1", "batchId": "b1", "batchCode": "B1", "instructorId": "i1", "expectedStudents": 50},
            {"id": "sec2", "courseId": "c2", "batchId": "b2", "batchCode": "B2", "instructorId": "i2", "expectedStudents": 30},
        ]
        # sec1 is at Mon 15:00 which violates new closing time 12:00
        orig_assign = {
            "sec1": {"day": "Mon", "startTime": "03:00 PM", "roomId": "r1", "meetings": [{"meetingIndex": 0, "day": "Mon", "startTime": "03:00 PM", "roomId": "r1"}]},
            "sec2": {"day": "Tue", "startTime": "09:00", "roomId": "r2", "meetings": [{"meetingIndex": 0, "day": "Tue", "startTime": "09:00", "roomId": "r2"}]},
        }
        prop = generate_rescheduling_proposal(
            disruption_type="operating_hours_changed",
            affected_resource_id="",
            affected_days=[],
            affected_start_times=[],
            reason="Evening closure at 12:00",
            current_section_assignments=orig_assign,
            sections=sections,
            courses=courses,
            rooms_raw=rooms,
            student_groups=[{"id": "b1", "code": "B1", "size": 50}, {"id": "b2", "code": "B2", "size": 30}],
            time_config=tc_new,
            instructors=instructors,
        )
        self.assertGreaterEqual(prop["affectedSessionsCount"], 1)
        self.assertTrue(prop["feasible"])
        self.assertIn("validationReport", prop)

        # Capacity shrunk on r1 so sec1 (50 students) must move to r2 (capacity 60)
        shrunk_rooms = [
            {"id": "r1", "code": "R1", "type": "lecture", "capacity": 20, "isAvailable": True},
            {"id": "r2", "code": "R2", "type": "lecture", "capacity": 60, "isAvailable": True},
        ]
        orig_cap_assign = {
            "sec1": {"day": "Mon", "startTime": "09:00", "roomId": "r1", "meetings": [{"meetingIndex": 0, "day": "Mon", "startTime": "09:00", "roomId": "r1"}]},
            "sec2": {"day": "Tue", "startTime": "09:00", "roomId": "r2", "meetings": [{"meetingIndex": 0, "day": "Tue", "startTime": "09:00", "roomId": "r2"}]},
        }
        cap_prop = generate_rescheduling_proposal(
            disruption_type="capacity_or_equipment_changed",
            affected_resource_id="r1",
            affected_days=["Mon"],
            affected_start_times=["09:00"],
            reason="Room r1 seats reduced",
            current_section_assignments=orig_cap_assign,
            sections=sections,
            courses=courses,
            rooms_raw=shrunk_rooms,
            student_groups=[{"id": "b1", "code": "B1", "size": 50}, {"id": "b2", "code": "B2", "size": 30}],
            time_config=tc_old,
            instructors=instructors,
        )
        self.assertTrue(cap_prop["feasible"])
        self.assertEqual(cap_prop["proposedAssignments"]["sec1"]["roomId"], "r2")

    def test_rescheduling_router_guards(self) -> None:
        from unittest.mock import patch
        import app.routers.rescheduling as resched_router

        class _FakeClient:
            def __init__(self):
                self.deleted: List[tuple[str, Dict[str, Any]]] = []
                self.updated: List[tuple[str, Dict[str, Any], Dict[str, Any]]] = []
                self.prop = {
                    "id": "prop-1",
                    "institution_id": "uni-1",
                    "disruption_id": "disr-1",
                    "base_timetable_version_id": None,
                    "remaining_hard_violations": 2,
                    "proposed_assignments": {},
                }

            def select_one(self, table: str, filters: Dict[str, Any] | None = None, **kwargs: Any):
                if table == "rescheduling_proposals":
                    return dict(self.prop)
                if table == "institutions":
                    return {"id": "uni-1"}
                return None

            def select(self, table: str, filters: Dict[str, Any] | None = None, **kwargs: Any):
                return []

            def insert(self, table: str, rows: Any, **kwargs: Any):
                return rows

            def update(self, table: str, filters: Dict[str, Any], values: Dict[str, Any]):
                self.updated.append((table, filters, values))
                return [values]

            def delete(self, table: str, filters: Dict[str, Any]):
                self.deleted.append((table, filters))
                return []

        fake_client = _FakeClient()
        fake_auth = {"userId": "admin-1", "role": "admin", "institutionId": "uni-1"}

        with (
            patch.object(resched_router, "require_auth_user", return_value=fake_auth),
            patch.object(resched_router, "require_supabase_client", return_value=fake_client),
            patch.object(resched_router, "scoped_uni_id", return_value="uni-1"),
            patch.object(resched_router, "assert_institution_access", return_value=None),
            patch.object(
                resched_router,
                "load_university_optimization_inputs",
                return_value={
                    "sections": [{"id": "s1", "courseId": "c1", "batchId": "b1", "instructorId": "inst-1"}],
                    "courses": [{"id": "c1", "code": "CS-101", "creditHours": 1}],
                    "rooms_raw": [{"id": "r1", "code": "R1", "type": "lecture", "capacity": 60}],
                    "student_groups": [{"id": "b1", "code": "B1", "size": 30}],
                    "instructors": [{"id": "inst-1", "name": "Real Inst"}],
                    "time_config": TimeSlotConfig(),
                    "weights": None,
                    "unavailable_instructor_slots": {},
                    "unavailable_room_slots": {},
                    "constraints_config": {},
                },
            ),
        ):
            # Missing/unknown instructor ID must fail fast with 422 (no hardcoded inst-turing fallback!)
            req = _FakeRequest({
                "universityId": "uni-1",
                "type": "instructor_unavailable",
                "currentAssignments": {"s1": {"day": "Mon", "startTime": "09:00", "roomId": "r1"}},
            })
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(resched_router.report_disruption_and_reschedule(req))
            self.assertEqual(ctx.exception.status_code, 422)

            # Approving a proposal with remaining_hard_violations > 0 must fail before mutating anything
            with self.assertRaises(HTTPException) as app_ctx:
                resched_router.approve_rescheduling_proposal("prop-1", _FakeRequest({}))
            self.assertEqual(app_ctx.exception.status_code, 422)
            self.assertEqual(len(fake_client.updated), 0)


if __name__ == "__main__":
    unittest.main()
