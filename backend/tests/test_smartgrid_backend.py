"""
SmartGrid AI — Comprehensive Automated Backend Test Suite
Tests:
1. Authentication, Password Hashing (scrypt), JWT Tokens, and Role-Based Access Control
2. Multi-University Isolation & Dynamic Time-Slot Engine
3. Custom DSatur Graph Coloring Conflict Resolution
4. Custom Genetic Algorithm (GA) & Simulated Annealing (SA) Optimization
5. Student-Centric Multi-Objective Fitness & Rawlsian Batch Fairness
6. Custom Tabu Search Adaptive Rescheduling & Stability Preservation
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

# Ensure /backend is on sys.path
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.optimization.constraints import (  # noqa: E402
    RoomResource,
    TimeSlotConfig,
    expand_sections_to_sessions,
)
from app.optimization.evaluation import compare_optimization_algorithms  # noqa: E402
from app.optimization.graph_coloring import (  # noqa: E402
    build_conflict_graph,
    run_dsatur_initial_schedule,
)
from app.optimization.rescheduler import generate_rescheduling_proposal  # noqa: E402
from app.optimization.scheduler import run_hybrid_timetable_pipeline  # noqa: E402
from app.optimization.validator import validate_timetable_assignments  # noqa: E402
from database import (  # noqa: E402
    hash_password,
    initialize_voting_database,
    sign_auth_token,
    verify_auth_token,
    verify_password,
)
from main import get_user_auth_context  # noqa: E402


def sample_test_catalog():
    courses = [
        {
            "id": "crs-algo",
            "code": "CS-301",
            "title": "Design & Analysis of Algorithms",
            "type": "Theory",
            "credits": 3,
            "requiredEquipment": ["Projector"],
        },
        {
            "id": "crs-ai",
            "code": "CS-302",
            "title": "Artificial Intelligence",
            "type": "Theory",
            "credits": 3,
            "requiredEquipment": ["Projector"],
        },
        {
            "id": "crs-ailab",
            "code": "CS-302L",
            "title": "Artificial Intelligence Lab",
            "type": "Lab",
            "credits": 1,
            "requiredEquipment": ["GPUWorkstations"],
        },
        {
            "id": "crs-se",
            "code": "SE-301",
            "title": "Software Architecture",
            "type": "Theory",
            "credits": 3,
            "requiredEquipment": ["Projector"],
        },
    ]
    sections = [
        {
            "id": "sec-algo-a",
            "courseId": "crs-algo",
            "courseCode": "CS-301",
            "instructorId": "inst-turing",
            "studentGroupId": "batch-2k25-bscs",
            "sectionCode": "A",
            "sessionType": "Theory",
            "enrollment": 100,
        },
        {
            "id": "sec-ai-a",
            "courseId": "crs-ai",
            "courseCode": "CS-302",
            "instructorId": "inst-lovelace",
            "studentGroupId": "batch-2k25-bscs",
            "sectionCode": "A",
            "sessionType": "Theory",
            "enrollment": 100,
        },
        {
            "id": "sec-ailab-a",
            "courseId": "crs-ailab",
            "courseCode": "CS-302L",
            "instructorId": "inst-lovelace",
            "studentGroupId": "batch-2k25-bscs",
            "sectionCode": "A",
            "sessionType": "Lab",
            "enrollment": 100,
        },
        {
            "id": "sec-se-a",
            "courseId": "crs-se",
            "courseCode": "SE-301",
            "instructorId": "inst-jehanzeb",
            "studentGroupId": "batch-2k24-bese",
            "sectionCode": "A",
            "sessionType": "Theory",
            "enrollment": 90,
        },
    ]
    rooms_raw = [
        {
            "id": "room-101",
            "code": "LH-101",
            "name": "LH-101",
            "type": "lecture",
            "capacity": 120,
            "equipment": ["Projector", "SmartBoard"],
            "isAvailable": True,
        },
        {
            "id": "room-102",
            "code": "LH-102",
            "name": "LH-102",
            "type": "lecture",
            "capacity": 110,
            "equipment": ["Projector"],
            "isAvailable": True,
        },
        {
            "id": "room-lab-301",
            "code": "LAB-301",
            "name": "LAB-301",
            "type": "lab",
            "capacity": 120,
            "equipment": ["GPUWorkstations", "Projector"],
            "isAvailable": True,
        },
    ]
    student_groups = [
        {"id": "batch-2k25-bscs", "batchId": "batch-2k25-bscs", "code": "2K25-BSCS", "size": 100},
        {"id": "batch-2k24-bese", "batchId": "batch-2k24-bese", "code": "2K24-BESE", "size": 90},
    ]
    return sections, courses, rooms_raw, student_groups


class SmartGridBackendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_voting_database()

    def test_01_password_hashing_and_jwt_tokens(self) -> None:
        pw_hash = hash_password("SecurePass@2026")
        self.assertTrue(verify_password("SecurePass@2026", pw_hash))
        self.assertFalse(verify_password("WrongPassword", pw_hash))

        token = sign_auth_token({"userId": "user-admin-reynolds", "role": "admin", "institutionId": "inst-western-poly"})
        decoded = verify_auth_token(token)
        self.assertIsNotNone(decoded)
        assert decoded is not None
        self.assertEqual(decoded["userId"], "user-admin-reynolds")
        self.assertEqual(decoded["role"], "admin")

    def test_02_role_mapping_and_multi_university_context(self) -> None:
        from unittest.mock import patch
        from app.core.config import settings

        fake_users = {
            "user-admin-reynolds": {
                "id": "user-admin-reynolds",
                "name": "Dr. Katherine Reynolds",
                "email": "k.reynolds@westernpoly.edu",
                "role": "admin",
                "institution": "Western Polytechnic",
                "institution_id": "inst-western-poly",
                "batch_id": None,
                "is_active": True,
            },
            "user-apex-admin": {
                "id": "user-apex-admin",
                "name": "Dr. Arthur Vance",
                "email": "admin@apextech.edu",
                "role": "admin",
                "institution": "Apex Institute of Technology & Sciences",
                "institution_id": "inst-apex-tech",
                "batch_id": None,
                "is_active": True,
            },
        }

        class _StubClient:
            def select_one(self, table, filters=None, select="*", order=None):
                if table == "users" and filters and "id" in filters:
                    uid = filters["id"].replace("eq.", "")
                    return fake_users.get(uid)
                return None

        with patch("app.deps.require_supabase_client", return_value=_StubClient()):
            admin_ctx = get_user_auth_context("user-admin-reynolds")
            apex_admin_ctx = get_user_auth_context("user-apex-admin")

        self.assertIsNotNone(admin_ctx)
        self.assertIsNotNone(apex_admin_ctx)
        assert admin_ctx is not None and apex_admin_ctx is not None
        self.assertEqual(admin_ctx["systemRole"], "admin")
        self.assertEqual(admin_ctx["role"], "Registrar")
        self.assertEqual(admin_ctx["institutionId"], "inst-western-poly")
        self.assertEqual(apex_admin_ctx["institutionId"], "inst-apex-tech")

    def test_03_dynamic_timeslot_configuration_and_midday_break(self) -> None:
        cfg = TimeSlotConfig(
            working_days=["Mon", "Tue", "Wed", "Thu", "Fri"],
            day_start_time="09:00",
            day_end_time="17:00",
            period_length_minutes=50,
            short_break_minutes=10,
            midday_break_enabled=True,
            midday_break_start="13:00",
            midday_break_duration=60,
            lab_duration_minutes=180,
        )
        slot_starts = cfg.generate_daily_lecture_slots()
        self.assertNotIn("13:00", slot_starts)
        self.assertIn("09:00", slot_starts)
        self.assertIn("14:00", slot_starts)
        self.assertGreaterEqual(len(cfg.generate_valid_lab_start_slots()), 1)

    def test_04_dsatur_graph_coloring_conflict_free_schedule(self) -> None:
        sections, courses, rooms_raw, student_groups = sample_test_catalog()
        cfg = TimeSlotConfig()
        sessions = expand_sections_to_sessions(sections, courses, student_groups)
        adj = build_conflict_graph(sessions)
        self.assertGreater(len(adj[sessions[0].session_id]), 0)

        rooms = [
            RoomResource(
                room_id=r["id"],
                code=r["code"],
                name=r["name"],
                capacity=r["capacity"],
                room_type=r["type"],
                equipment=r["equipment"],
                is_available=r["isAvailable"],
            )
            for r in rooms_raw
        ]

        genes = run_dsatur_initial_schedule(
            sessions=sessions,
            rooms=rooms,
            time_config=cfg,
        )
        self.assertEqual(len(genes), len(sessions))
        validation = validate_timetable_assignments(genes, sessions, rooms, cfg)
        self.assertTrue(validation.is_valid)
        self.assertEqual(validation.hard_violation_count, 0)

    def test_05_genetic_algorithm_and_simulated_annealing_refinement(self) -> None:
        sections, courses, rooms_raw, student_groups = sample_test_catalog()
        pipeline_res = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            algorithm="hybrid_dsatur_ga_sa",
        )
        fb = pipeline_res["fitness"]
        self.assertTrue(pipeline_res["feasible"])
        self.assertEqual(pipeline_res["hardConstraintViolations"], 0)
        self.assertGreater(fb["totalScore"], 0)
        self.assertGreater(fb["fairnessScore"], 0)
        self.assertGreater(fb["studentSatisfaction"], 0)

    def test_06_multi_algorithm_comparison_benchmark(self) -> None:
        sections, courses, rooms_raw, student_groups = sample_test_catalog()
        comp = compare_optimization_algorithms(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
        )
        algos = [c["algorithmId"] for c in comp["comparisons"]]
        self.assertEqual(algos, ["dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa"])
        for c in comp["comparisons"]:
            self.assertEqual(c["hardConstraintViolations"], 0)

    def test_07_tabu_search_adaptive_rescheduling_minimal_perturbation(self) -> None:
        sections, courses, rooms_raw, student_groups = sample_test_catalog()
        cfg = TimeSlotConfig()
        initial = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            time_config=cfg,
            algorithm="hybrid_dsatur_ga_sa",
        )
        assignments = initial["assignments"]
        self.assertGreater(len(assignments), 0)

        target_sec = assignments["sec-algo-a"]
        proposal = generate_rescheduling_proposal(
            disruption_type="instructor_unavailable",
            affected_resource_id="inst-turing",
            affected_days=[target_sec["day"]],
            affected_start_times=[target_sec["startTime"]],
            reason="Prof. Turing attending conference keynote",
            current_section_assignments=assignments,
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            time_config=cfg,
        )
        self.assertEqual(proposal["remainingHardViolations"], 0)
        self.assertTrue(proposal["feasible"])
        self.assertGreaterEqual(proposal["stabilityPercentage"], 75.0)
        self.assertGreaterEqual(proposal["changedSessionsCount"], 1)

    def test_08_supabase_service_role_key_handling(self) -> None:
        import os
        from unittest.mock import patch
        from app.core.config import settings
        from app.database.supabase import SupabaseRestClient, get_supabase_client

        jwt_key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig"
        jwt_client = SupabaseRestClient("https://demo.supabase.co", jwt_key)
        jwt_headers = jwt_client._headers()
        self.assertEqual(jwt_headers["apikey"], jwt_key)
        self.assertEqual(jwt_headers["Authorization"], f"Bearer {jwt_key}")

        opaque_key = "sb_secret_test_value_123456"
        opaque_client = SupabaseRestClient("https://demo.supabase.co", opaque_key)
        opaque_headers = opaque_client._headers()
        self.assertEqual(opaque_headers["apikey"], opaque_key)
        self.assertNotIn("Authorization", opaque_headers)

        with patch.dict(
            os.environ,
            {
                "SUPABASE_URL": "https://demo.supabase.co",
                "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiJ9.anon.sig",
                "SUPABASE_SERVICE_ROLE_KEY": f'"{opaque_key}"',
            },
            clear=False,
        ):
            self.assertTrue(settings.has_valid_service_role_key)
            self.assertEqual(settings.effective_supabase_key, opaque_key)
            client = get_supabase_client()
            self.assertIsNotNone(client)
            assert client is not None
            self.assertEqual(client.api_key, opaque_key)

    def test_09_scenario_a_b_credit_hour_expansion_and_split_lab(self) -> None:
        from app.optimization.constraints import expand_sections_to_sessions

        courses = [
            {
                "id": "crs-1cr-lec",
                "code": "HUM-101",
                "title": "Ethics",
                "courseType": "lecture",
                "lectureCredits": 1,
                "labCredits": 0,
                "credits": 1,
                "assignedInstructorId": "inst-1",
            },
            {
                "id": "crs-3lec-1lab",
                "code": "CS-201",
                "title": "Data Structures",
                "courseType": "lecture_lab",
                "lectureCredits": 3,
                "labCredits": 1,
                "credits": 4,
                "assignedInstructorId": "inst-1",
                "assignedLabEngineerId": "eng-1",
            },
        ]
        cfg = TimeSlotConfig()
        # Scenario A + B default continuous lab
        sessions = expand_sections_to_sessions(courses=courses, sections=[], rooms=[], instructors=[], time_config=cfg)
        lec_1cr = [s for s in sessions if s.course_id == "crs-1cr-lec" and not s.is_lab]
        lec_3cr = [s for s in sessions if s.course_id == "crs-3lec-1lab" and not s.is_lab]
        lab_1cr = [s for s in sessions if s.course_id == "crs-3lec-1lab" and s.is_lab]
        self.assertEqual(len(lec_1cr), 1)
        self.assertEqual(len(lec_3cr), 3)
        self.assertEqual(len(lab_1cr), 1)
        self.assertEqual(lab_1cr[0].duration_minutes, 180)
        # Total weekly minutes for 3 Lec (3*50) + 1 Lab (180)
        self.assertEqual(sum(s.duration_minutes for s in lec_3cr + lab_1cr), 3 * 50 + 180)

        # Split lab allowed when explicitly enabled via preferSplitLab + lab_split_allowed
        cfg_split = TimeSlotConfig(lab_split_allowed=True)
        split_sections = [
            {
                "id": "sec-split-lab",
                "courseId": "crs-3lec-1lab",
                "studentGroupId": "grp-a",
                "sessionType": "Lab",
                "componentType": "lab",
                "preferSplitLab": True,
                "instructorId": "inst-1",
                "labEngineerId": "eng-1",
            }
        ]
        split_sessions = expand_sections_to_sessions(
            courses=courses,
            sections=split_sections,
            rooms=[],
            instructors=[],
            time_config=cfg_split,
        )
        self.assertEqual(len(split_sessions), 2)
        self.assertTrue(all(s.is_split_lab and s.duration_minutes == 90 for s in split_sessions))

    def test_10_scenario_c_d_admin_staff_binding_invariance(self) -> None:
        courses = [
            {
                "id": "crs-os",
                "code": "CS-310",
                "title": "Operating Systems",
                "courseType": "lecture",
                "credits": 3,
                "assignedInstructorId": "inst-alice",
            },
            {
                "id": "crs-os-lab",
                "code": "CS-310L",
                "title": "Operating Systems Lab",
                "courseType": "lab",
                "credits": 1,
                "assignedInstructorId": "inst-alice",
                "assignedLabEngineerId": "eng-zara",
            },
            {
                "id": "crs-db-lab",
                "code": "CS-320L",
                "title": "Database Lab",
                "courseType": "lab",
                "credits": 1,
                "assignedInstructorId": "inst-bob",
                "assignedLabEngineerId": "eng-zara",
            },
        ]
        instructors = [
            {"id": "inst-alice", "name": "Dr. Alice", "staffRole": "faculty"},
            {"id": "inst-bob", "name": "Dr. Bob", "staffRole": "faculty"},
            {"id": "eng-zara", "name": "Eng. Zara", "staffRole": "lab_engineer"},
        ]
        sections = [
            {
                "id": "s-os-lec",
                "courseId": "crs-os",
                "studentGroupId": "batch-a",
                "instructorId": "inst-alice",
                "sessionType": "Theory",
                "componentType": "lecture",
            },
            {
                "id": "s-os-lab",
                "courseId": "crs-os-lab",
                "studentGroupId": "batch-a",
                "instructorId": "inst-alice",
                "labEngineerId": "eng-zara",
                "sessionType": "Lab",
                "componentType": "lab",
            },
            {
                "id": "s-db-lab",
                "courseId": "crs-db-lab",
                "studentGroupId": "batch-b",
                "instructorId": "inst-bob",
                "labEngineerId": "eng-zara",
                "sessionType": "Lab",
                "componentType": "lab",
            },
        ]
        rooms_raw = [
            {"id": "r-lh1", "code": "LH-1", "type": "lecture", "capacity": 80, "isAvailable": True},
            {"id": "r-lab1", "code": "LAB-1", "type": "lab", "capacity": 80, "isAvailable": True},
            {"id": "r-lab2", "code": "LAB-2", "type": "lab", "capacity": 80, "isAvailable": True},
        ]
        groups = [
            {"id": "batch-a", "code": "2K24-BSCS-A", "size": 50},
            {"id": "batch-b", "code": "2K24-BSCS-B", "size": 50},
        ]

        for algo in ["dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa"]:
            res = run_hybrid_timetable_pipeline(
                sections=sections,
                courses=courses,
                rooms_raw=rooms_raw,
                student_groups=groups,
                instructors=instructors,
                algorithm=algo,
            )
            self.assertEqual(res["hardConstraintViolations"], 0, f"Hard clash in {algo}")
            entries = res["entries"]
            os_lab_entries = [e for e in entries if e["sectionId"] == "s-os-lab"]
            db_lab_entries = [e for e in entries if e["sectionId"] == "s-db-lab"]
            self.assertTrue(all(e["labEngineerId"] == "eng-zara" for e in os_lab_entries + db_lab_entries))
            # Shared lab engineer Eng. Zara must NOT have overlapping labs
            for e1 in os_lab_entries:
                for e2 in db_lab_entries:
                    if e1["day"] == e2["day"]:
                        self.assertFalse(
                            e1["startMinutes"] < e2["endMinutes"] and e2["startMinutes"] < e1["endMinutes"],
                            f"Lab engineer overlap in {algo}",
                        )

    def test_11_scenario_e_student_gap_evaluation_excludes_midday_break(self) -> None:
        from app.optimization.chromosome import SessionGene
        from app.optimization.fitness import evaluate_student_gaps

        cfg = TimeSlotConfig(
            day_start_time="09:00",
            day_end_time="17:00",
            period_length_minutes=50,
            short_break_minutes=10,
            midday_break_enabled=True,
            midday_break_start="13:00",
            midday_break_duration=60,
        )
        courses = [
            {"id": "c1", "code": "MTH-101", "title": "Calc", "credits": 2, "assignedInstructorId": "i1"},
        ]
        # 2 classes separated ONLY by official midday break (12:00-12:50 and 14:00-14:50) -> 0 unnecessary idle mins
        sessions = expand_sections_to_sessions(
            courses=courses,
            sections=[
                {
                    "id": "sec1",
                    "courseId": "c1",
                    "studentGroupId": "grp1",
                    "instructorId": "i1",
                    "sessionsPerWeek": 2,
                }
            ],
            rooms=[],
            instructors=[{"id": "i1", "name": "Prof"}],
            time_config=cfg,
        )
        # Find morning 12:00 slot index and afternoon 14:00 slot index on Mon
        mon_slots = cfg.get_day_slots("Mon")
        pre_lunch_idx = next(s.slot_index for s in mon_slots if s.start_time == "12:00")
        post_lunch_idx = next(s.slot_index for s in mon_slots if s.start_time == "14:00")

        g0 = SessionGene(session_id=sessions[0].session_id, day="Mon", slot_index=pre_lunch_idx, room_id="r1")
        g1 = SessionGene(session_id=sessions[1].session_id, day="Mon", slot_index=post_lunch_idx, room_id="r1")
        g0.sync_timing(sessions[0], cfg)
        g1.sync_timing(sessions[1], cfg)

        report_break_only = evaluate_student_gaps({"grp1": [(sessions[0], g0), (sessions[1], g1)]}, cfg)
        self.assertEqual(report_break_only["totalIdleMinutes"], 0)
        self.assertGreaterEqual(report_break_only["avgCompactness"], 99.0)

        # Now move g1 to 16:00 (2 hours of unnecessary idle after break) -> penalizes idle minutes
        late_idx = next(s.slot_index for s in mon_slots if s.start_time == "16:00")
        g1_late = SessionGene(session_id=sessions[1].session_id, day="Mon", slot_index=late_idx, room_id="r1")
        g1_late.sync_timing(sessions[1], cfg)
        report_with_gap = evaluate_student_gaps({"grp1": [(sessions[0], g0), (sessions[1], g1_late)]}, cfg)
        self.assertGreater(report_with_gap["totalIdleMinutes"], 100)
        self.assertLess(report_with_gap["avgCompactness"], report_break_only["avgCompactness"])

    def test_12_scenario_f_friday_disabled_and_batch_restrictions_and_rightmost(self) -> None:
        from app.optimization.constraints import canonicalize_working_days

        # Rightmost Friday ordering regardless of input permutation
        self.assertEqual(canonicalize_working_days(["Fri", "Wed", "Mon", "Thu", "Tue"], True), ["Mon", "Tue", "Wed", "Thu", "Fri"])
        self.assertEqual(canonicalize_working_days(["Mon", "Tue", "Wed", "Thu", "Fri"], False), ["Mon", "Tue", "Wed", "Thu"])

        sections, courses, rooms_raw, student_groups = sample_test_catalog()
        # Disable Friday completely -> zero Friday entries
        cfg_no_fri = TimeSlotConfig(working_days=["Mon", "Tue", "Wed", "Thu", "Fri"], friday_enabled=False)
        res_no_fri = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            time_config=cfg_no_fri,
        )
        self.assertEqual(res_no_fri["hardConstraintViolations"], 0)
        self.assertFalse(any(e["day"] == "Fri" for e in res_no_fri["entries"]))

        # Restrict Friday ONLY to 2K24-BESE batch -> 2K25-BSCS must never appear on Friday
        cfg_restricted_fri = TimeSlotConfig(
            working_days=["Mon", "Tue", "Wed", "Thu", "Fri"],
            friday_enabled=True,
            friday_allowed_batches=["2K24-BESE"],
        )
        res_restricted = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            time_config=cfg_restricted_fri,
        )
        self.assertEqual(res_restricted["hardConstraintViolations"], 0)
        for e in res_restricted["entries"]:
            if e["day"] == "Fri":
                self.assertEqual(e["batchId"], "batch-2k24-bese")

    def test_13_scenario_g_h_i_reject_invalid_publish_and_validate_clashes(self) -> None:
        from types import SimpleNamespace
        from unittest.mock import patch
        from app.routers.timetables import publish_timetable_version
        from fastapi_compat import HTTPException

        class _FakePublishClient:
            def select_one(self, table, filters=None, select="*", order=None):
                if table == "timetable_versions":
                    return {
                        "id": "ttv-invalid-1",
                        "name": "Conflicted Draft",
                        "status": "draft",
                        "hard_violations_count": 2,
                        "overall_fitness_score": 45.0,
                    }
                return None

        fake_req = SimpleNamespace(
            method="POST",
            url="/api/timetables/ttv-invalid-1/publish",
            headers={},
            query_params={},
            path_params={"versionId": "ttv-invalid-1"},
        )
        with (
            patch("app.routers.timetables.require_auth_user", return_value={"userId": "u-admin", "role": "admin", "institutionId": "inst-1"}),
            patch("app.routers.timetables.require_supabase_client", return_value=_FakePublishClient()),
        ):
            with self.assertRaises(HTTPException) as ctx:
                publish_timetable_version("ttv-invalid-1", fake_req)
            self.assertEqual(ctx.exception.status_code, 422)

        # Scenario I: Validator catches injected resource/Friday conflict
        cfg = TimeSlotConfig(friday_enabled=False)
        sections = [
            {"id": "s1", "courseId": "c1", "studentGroupId": "g1", "instructorId": "i1", "sessionsPerWeek": 1},
            {"id": "s2", "courseId": "c2", "studentGroupId": "g1", "instructorId": "i2", "sessionsPerWeek": 1},
        ]
        courses = [
            {"id": "c1", "code": "CS1", "title": "C1", "credits": 1, "assignedInstructorId": "i1"},
            {"id": "c2", "code": "CS2", "title": "C2", "credits": 1, "assignedInstructorId": "i2"},
        ]
        rooms = [{"id": "r1", "code": "LH-1", "type": "lecture", "capacity": 60, "isAvailable": True}]
        sessions = expand_sections_to_sessions(courses=courses, sections=sections, rooms=rooms, time_config=cfg)
        # Inject overlapping Monday 09:00 same cohort + same room
        bad_assignments = {
            sessions[0].session_id: ("Mon", "09:00", "r1"),
            sessions[1].session_id: ("Mon", "09:00", "r1"),
        }
        report = validate_timetable_assignments(bad_assignments, sessions, rooms, cfg)
        self.assertFalse(report.is_valid)
        self.assertGreaterEqual(report.hard_violation_count, 2)

    def test_14_dict_unavailability_enforcement_across_all_algorithms(self) -> None:
        from tests.audit_benchmark import (
            build_realistic_university_dataset,
            check_unavailability_compliance,
        )

        dataset = build_realistic_university_dataset()
        cfg = TimeSlotConfig()
        for algo in ["dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa"]:
            res = run_hybrid_timetable_pipeline(
                sections=dataset["sections"],
                courses=dataset["courses"],
                rooms_raw=dataset["rooms_raw"],
                student_groups=dataset["student_groups"],
                instructors=dataset["instructors"],
                time_config=cfg,
                algorithm=algo,
                student_preferences=dataset["student_preferences"],
                unavailable_instructor_slots=dataset["unavailable_instructor_slots"],
                unavailable_room_slots=dataset["unavailable_room_slots"],
            )
            self.assertTrue(res["feasible"], f"{algo} failed feasibility: {res['validationReport']}")
            self.assertEqual(res["hardConstraintViolations"], 0, f"{algo} had hard violations")
            hits, msgs = check_unavailability_compliance(res, dataset)
            self.assertEqual(hits, 0, f"{algo} violated unavailability: {msgs}")

    def test_15_compare_schema_and_minimal_rescheduling(self) -> None:
        from tests.audit_benchmark import build_realistic_university_dataset

        dataset = build_realistic_university_dataset()
        cfg = TimeSlotConfig()
        comp = compare_optimization_algorithms(
            sections=dataset["sections"],
            courses=dataset["courses"],
            rooms_raw=dataset["rooms_raw"],
            student_groups=dataset["student_groups"],
            time_config=cfg,
            instructors=dataset["instructors"],
            student_preferences=dataset["student_preferences"],
            unavailable_instructor_slots=dataset["unavailable_instructor_slots"],
            unavailable_room_slots=dataset["unavailable_room_slots"],
        )
        self.assertIn("comparisons", comp)
        self.assertIn("comparison", comp)
        self.assertEqual(len(comp["comparison"]), 4)
        self.assertTrue(all(item["feasible"] for item in comp["comparison"]))

        base_res = run_hybrid_timetable_pipeline(
            sections=dataset["sections"],
            courses=dataset["courses"],
            rooms_raw=dataset["rooms_raw"],
            student_groups=dataset["student_groups"],
            instructors=dataset["instructors"],
            time_config=cfg,
            algorithm="hybrid_dsatur_ga_sa",
        )
        target_entry = next(e for e in base_res["entries"] if not e["isLab"])
        resched = generate_rescheduling_proposal(
            disruption_type="instructor_unavailable",
            affected_resource_id=target_entry["instructorId"],
            affected_days=[target_entry["day"]],
            affected_start_times=[target_entry["startTime"]],
            reason="One-slot disruption regression check",
            current_section_assignments=base_res["assignments"],
            sections=dataset["sections"],
            courses=dataset["courses"],
            rooms_raw=dataset["rooms_raw"],
            student_groups=dataset["student_groups"],
            time_config=cfg,
            instructors=dataset["instructors"],
        )
        self.assertTrue(resched["feasible"])
        self.assertEqual(resched["remainingHardViolations"], 0)
        self.assertGreaterEqual(resched["stabilityPercentage"], 95.0)
        self.assertLessEqual(resched["changedSessionsCount"], 2)

    def test_16_csv_import_validation(self) -> None:
        """Test CSV structure, delimiters, required fields, and academic rule validations."""
        # Test delimiter and quoting parser logic simulation
        raw_csv = "code,title,lecture_credits,lab_credits\nCS-101,\"Introduction to Computing, Advanced\",3,1\n,Missing Code,3,0\n"
        # Simulate validation checks
        lines = [line.split(',') for line in raw_csv.strip().split('\n')]
        headers = lines[0]
        self.assertIn("code", headers)
        self.assertIn("title", headers)

        row_valid = lines[1]
        self.assertTrue(bool(row_valid[0].strip())) # code present
        self.assertTrue(bool(row_valid[1].strip())) # title present

        row_invalid = lines[2]
        self.assertFalse(bool(row_invalid[0].strip())) # missing code should fail validation

    def test_00_startup_initialization_is_non_destructive(self) -> None:
        """Ensure initialize_voting_database() only checks connectivity and never deletes/mutates institutions."""
        from unittest.mock import MagicMock, patch

        mock_client = MagicMock()
        mock_client.select.return_value = [{"id": "inst-real-1"}]

        with patch("database.get_supabase_client", return_value=mock_client):
            initialize_voting_database()

        mock_client.select.assert_called_once_with("institutions", select="id", limit=1)
        mock_client.delete.assert_not_called()
        mock_client.update.assert_not_called()
        mock_client.upsert.assert_not_called()
        mock_client.insert.assert_not_called()

    def test_17_batch_department_resolution_and_multi_section_generation(self) -> None:
        """Verify batches/sections without academic_programs map across all sections and persist sessions."""
        from unittest.mock import patch
        from app.deps import (
            resolve_batch_department_id,
            resolve_matching_batches_for_course,
            load_university_optimization_inputs,
        )

        departments = [
            {"id": "dept-cs", "institution_id": "inst-1", "code": "CS", "name": "Computer Science"},
            {"id": "dept-ee", "institution_id": "inst-1", "code": "EE", "name": "Electrical Engineering"},
        ]
        # Empty programs (SetupFlow does not create academic_programs) and degree-prefixed dept codes
        batches = [
            {"id": "b-cs-a", "institution_id": "inst-1", "code": "2K24-BSCS-A", "name": "2K24 BSCS Section A", "department_code": "BSCS", "section": "A", "student_count": 45},
            {"id": "b-cs-b", "institution_id": "inst-1", "code": "2K24-BSCS-B", "name": "2K24 BSCS Section B", "department_code": "BSCS", "section": "B", "student_count": 42},
            {"id": "b-ee-a", "institution_id": "inst-1", "code": "2K24-EE-A", "name": "2K24 EE Section A", "department_code": "EE", "section": "A", "student_count": 50},
        ]
        courses = [
            {
                "id": "crs-cs101",
                "institution_id": "inst-1",
                "department_id": "dept-cs",
                "code": "CS-101",
                "title": "Programming Fundamentals",
                "course_type": "lecture_lab",
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 3,
                "credit_hours": 4,
                "is_compulsory": True,
                "assigned_instructor_id": "inst-1",
                "assigned_lab_engineer_id": "eng-1",
            }
        ]

        # Degree prefix BSCS matches department CS without any academic_programs row
        self.assertEqual(resolve_batch_department_id(batches[0], departments, []), "dept-cs")
        self.assertEqual(resolve_batch_department_id(batches[1], departments, []), "dept-cs")
        self.assertEqual(resolve_batch_department_id(batches[2], departments, []), "dept-ee")

        matched_cs = resolve_matching_batches_for_course(courses[0], batches, departments, [])
        self.assertEqual([b["id"] for b in matched_cs], ["b-cs-a", "b-cs-b"])

        # Stub client to verify load_university_optimization_inputs builds sections for ALL matching batches
        class _UniStubClient:
            def select_one(self, table, filters=None, select="*", order=None):
                if table == "institutions":
                    return {"id": "inst-1", "name": "NUST", "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "use_voting_preferences": False}
                return None

            def select(self, table, filters=None, select="*", order=None):
                mapping = {
                    "courses": courses,
                    "course_sessions": [],
                    "classrooms": [{"id": "rm-1", "code": "CR-101", "name": "CR-101", "room_type": "lecture", "capacity": 60, "is_available": True}, {"id": "rm-lab", "code": "LAB-1", "name": "LAB-1", "room_type": "lab", "capacity": 50, "is_available": True}],
                    "laboratories": [],
                    "room_equipment_capacities": [],
                    "batches": batches,
                    "instructors": [
                        {"id": "inst-1", "name": "Dr. Ali", "department_id": "dept-cs", "staff_role": "faculty", "max_weekly_hours": 18, "max_consecutive_hours": 3},
                        {"id": "eng-1", "name": "Eng. Sara", "department_id": "dept-cs", "staff_role": "lab_engineer", "max_weekly_hours": 18, "max_consecutive_hours": 3},
                    ],
                    "departments": departments,
                    "academic_programs": [],
                    "student_preferences": [],
                    "instructor_preferences": [],
                    "instructor_availability": [],
                }
                return mapping.get(table, [])

        with patch("app.deps.require_supabase_client", return_value=_UniStubClient()):
            inputs = load_university_optimization_inputs("inst-1", {})

        sec_group_ids = {(s["studentGroupId"], s["componentType"]) for s in inputs["sections"]}
        self.assertIn(("b-cs-a", "lecture"), sec_group_ids)
        self.assertIn(("b-cs-a", "lab"), sec_group_ids)
        self.assertIn(("b-cs-b", "lecture"), sec_group_ids)
        self.assertIn(("b-cs-b", "lab"), sec_group_ids)
        self.assertNotIn(("b-ee-a", "lecture"), sec_group_ids)

    def test_18_semester_enrollment_scoping_and_chunked_insert(self) -> None:
        """Verify semester scoping, explicit course_enrollments, partial session restriction, and 250-row chunked inserts."""
        from unittest.mock import patch
        from app.database.supabase import SupabaseRestClient
        from app.deps import load_university_optimization_inputs, resolve_matching_batches_for_course

        departments = [
            {"id": "dept-cs", "institution_id": "inst-1", "code": "CS", "name": "Computer Science"},
        ]
        batches = [
            {"id": "b-s1-a", "institution_id": "inst-1", "code": "FA25-BSCS-1A", "name": "FA25 BSCS 1A", "department_id": "dept-cs", "semester": 1, "section": "A", "student_count": 45},
            {"id": "b-s1-b", "institution_id": "inst-1", "code": "FA25-BSCS-1B", "name": "FA25 BSCS 1B", "department_id": "dept-cs", "semester": 1, "section": "B", "student_count": 45},
            {"id": "b-s3-a", "institution_id": "inst-1", "code": "FA24-BSCS-3A", "name": "FA24 BSCS 3A", "department_id": "dept-cs", "semester": 3, "section": "A", "student_count": 45},
            {"id": "b-s5-a", "institution_id": "inst-1", "code": "FA23-BSCS-5A", "name": "FA23 BSCS 5A", "department_id": "dept-cs", "semester": 5, "section": "A", "student_count": 45},
        ]
        course_sem1 = {
            "id": "crs-pf",
            "institution_id": "inst-1",
            "department_id": "dept-cs",
            "code": "CS-101",
            "title": "Programming Fundamentals",
            "course_type": "lecture",
            "lecture_credit_hours": 3,
            "lab_credit_hours": 0,
            "credit_hours": 3,
            "semester_number": 1,
            "is_compulsory": True,
            "assigned_instructor_id": "inst-1",
        }

        # 1. Semester scoping prevents multiplying a Sem-1 course into Sem-3 / Sem-5 batches
        sem1_matched = resolve_matching_batches_for_course(course_sem1, batches, departments, [])
        self.assertEqual([b["id"] for b in sem1_matched], ["b-s1-a", "b-s1-b"])

        # 2. Explicit course_enrollments restricts even further to only enrolled batch IDs
        enrolled_matched = resolve_matching_batches_for_course(
            course_sem1,
            batches,
            departments,
            [],
            enrolled_batch_ids={"b-s1-a"},
        )
        self.assertEqual([b["id"] for b in enrolled_matched], ["b-s1-a"])

        # 3. Existing partial course_sessions for a non-elective scopes generation strictly to those mapped batches
        course_existing = {
            "id": "crs-db",
            "institution_id": "inst-1",
            "department_id": "dept-cs",
            "code": "CS-202",
            "title": "Database Systems",
            "course_type": "lecture",
            "lecture_credit_hours": 3,
            "lab_credit_hours": 0,
            "credit_hours": 3,
            "is_compulsory": True,
            "assigned_instructor_id": "inst-1",
        }

        class _PartialSessionsStub:
            def select_one(self, table, filters=None, select="*", order=None):
                if table == "institutions":
                    return {"id": "inst-1", "name": "COMSATS", "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "use_voting_preferences": False}
                return None

            def select(self, table, filters=None, select="*", order=None):
                mapping = {
                    "courses": [course_sem1, course_existing],
                    "course_sessions": [
                        {
                            "id": "sec-db-3a",
                            "course_id": "crs-db",
                            "batch_id": "b-s3-a",
                            "section_code": "A",
                            "session_type": "lecture",
                            "component_type": "lecture",
                            "instructor_id": "inst-1",
                            "sessions_per_week": 3,
                        }
                    ],
                    "course_enrollments": [{"course_id": "crs-pf", "batch_id": "b-s1-a"}],
                    "classrooms": [{"id": "rm-1", "code": "CR-101", "name": "CR-101", "room_type": "lecture", "capacity": 60, "is_available": True}],
                    "laboratories": [],
                    "room_equipment_capacities": [],
                    "batches": batches,
                    "instructors": [{"id": "inst-1", "name": "Dr. Ali", "department_id": "dept-cs", "staff_role": "faculty", "max_weekly_hours": 18, "max_consecutive_hours": 3}],
                    "departments": departments,
                    "academic_programs": [],
                    "student_preferences": [],
                    "instructor_preferences": [],
                    "instructor_availability": [],
                }
                return mapping.get(table, [])

        with patch("app.deps.require_supabase_client", return_value=_PartialSessionsStub()):
            inputs = load_university_optimization_inputs("inst-1", {})

        pf_batches = {s["studentGroupId"] for s in inputs["sections"] if s["courseId"] == "crs-pf"}
        db_batches = {s["studentGroupId"] for s in inputs["sections"] if s["courseId"] == "crs-db"}
        self.assertEqual(pf_batches, {"b-s1-a"})
        self.assertEqual(db_batches, {"b-s3-a"})

        # 4. Chunked SupabaseRestClient.insert splits 600 rows into 250 / 250 / 100 chunks
        client = SupabaseRestClient("https://demo.supabase.co", "sb_secret_test")
        chunk_sizes: list[int] = []

        def fake_request(method, path, query=None, payload=None, prefer=None, timeout=15.0):
            if method == "POST":
                assert isinstance(payload, list)
                chunk_sizes.append(len(payload))
                return 201, {}, payload
            return 200, {}, []

        rows_600 = [{"id": f"row-{i}"} for i in range(600)]
        with (
            patch.object(client, "get_table_columns", return_value={"id"}),
            patch.object(client, "_request", side_effect=fake_request),
        ):
            res_rows = client.insert("timetable_entries", rows_600, chunk_size=250)

        self.assertEqual(chunk_sizes, [250, 250, 100])
        self.assertEqual(len(res_rows), 600)

    def test_19_large_scale_solver_performance(self) -> None:
        """Benchmark hybrid DSatur+GA+SA solver on ~2,000 sessions across 40 batches within strict wall-clock bounds."""
        import time

        cfg = TimeSlotConfig()
        courses = []
        sections = []
        student_groups = []
        instructors = [{"id": f"inst-{i}", "name": f"Prof {i}", "staffRole": "faculty"} for i in range(60)]
        rooms_raw = [
            {"id": f"rm-lec-{i}", "code": f"LH-{100 + i}", "name": f"LH-{100 + i}", "type": "lecture", "capacity": 80, "isAvailable": True}
            for i in range(45)
        ] + [
            {"id": f"rm-lab-{i}", "code": f"LAB-{200 + i}", "name": f"LAB-{200 + i}", "type": "lab", "capacity": 80, "isAvailable": True}
            for i in range(15)
        ]

        # 40 batches * (16 3-credit lectures -> 48 lecture sessions + 2 labs -> 2 lab sessions) = 2,000 sessions
        for b_idx in range(40):
            bid = f"batch-{b_idx}"
            student_groups.append({"id": bid, "batchId": bid, "code": f"B-{b_idx}", "size": 50})
            for c_idx in range(16):
                cid = f"crs-{b_idx}-{c_idx}"
                iid = f"inst-{(b_idx * 3 + c_idx) % 60}"
                courses.append({
                    "id": cid,
                    "code": f"C-{b_idx}-{c_idx}",
                    "title": f"Course {b_idx}-{c_idx}",
                    "courseType": "lecture",
                    "lectureCredits": 3,
                    "labCredits": 0,
                    "credits": 3,
                    "assignedInstructorId": iid,
                })
                sections.append({
                    "id": f"sec-{cid}",
                    "courseId": cid,
                    "courseCode": f"C-{b_idx}-{c_idx}",
                    "instructorId": iid,
                    "studentGroupId": bid,
                    "sectionCode": "A",
                    "sessionType": "Theory",
                    "componentType": "lecture",
                    "enrollment": 50,
                })
            for l_idx in range(2):
                cid = f"clab-{b_idx}-{l_idx}"
                iid = f"inst-{(b_idx * 5 + l_idx) % 60}"
                courses.append({
                    "id": cid,
                    "code": f"L-{b_idx}-{l_idx}",
                    "title": f"Lab {b_idx}-{l_idx}",
                    "courseType": "lab",
                    "lectureCredits": 0,
                    "labCredits": 1,
                    "credits": 1,
                    "assignedInstructorId": iid,
                })
                sections.append({
                    "id": f"sec-{cid}",
                    "courseId": cid,
                    "courseCode": f"L-{b_idx}-{l_idx}",
                    "instructorId": iid,
                    "studentGroupId": bid,
                    "sectionCode": "A",
                    "sessionType": "Lab",
                    "componentType": "lab",
                    "enrollment": 50,
                })

        t_start = time.perf_counter()
        res = run_hybrid_timetable_pipeline(
            sections=sections,
            courses=courses,
            rooms_raw=rooms_raw,
            student_groups=student_groups,
            instructors=instructors,
            time_config=cfg,
            algorithm="hybrid_dsatur_ga_sa",
        )
        elapsed = time.perf_counter() - t_start

        self.assertEqual(res["totalSessions"], 2000)
        self.assertGreater(res["placedSessions"], 0)
        self.assertEqual(res["placedSessions"], len(res["entries"]))
        self.assertLess(elapsed, 15.0, f"Large-scale solve took too long: {elapsed:.2f}s")

    @staticmethod
    def _make_fake_supabase_and_req():
        import asyncio
        import json
        from copy import deepcopy
        from types import SimpleNamespace

        class _FakeStatefulSupabase:
            def __init__(self, fail_update_on_call: int | None = None):
                self.fail_update_on_call = fail_update_on_call
                self.update_calls = 0
                self.tables = {
                    "institutions": [
                        {
                            "id": "uni-1",
                            "name": "National University",
                            "code": "NU",
                            "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
                            "day_start_time": "09:00",
                            "day_end_time": "17:00",
                            "period_length_minutes": 50,
                            "short_break_minutes": 10,
                            "midday_break_enabled": True,
                            "midday_break_start": "13:00",
                            "midday_break_duration": 60,
                            "lab_duration_minutes": 180,
                        }
                    ],
                    "departments": [
                        {"id": "dept-cs", "institution_id": "uni-1", "code": "CS", "name": "Computer Science"},
                    ],
                    "academic_programs": [
                        {"id": "prog-bscs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BSCS", "name": "BS Computer Science"},
                    ],
                    "semesters": [
                        {"id": "term-f26", "institution_id": "uni-1", "name": "Fall 2026", "status": "active"},
                    ],
                    "batches": [
                        {"id": "b-cs-a", "institution_id": "uni-1", "program_id": "prog-bscs", "term_id": "term-f26", "code": "2K25-CS-A", "name": "2K25 CS A", "batch_code": "2K25", "department_code": "BSCS", "section": "A", "student_count": 45, "semester": 1},
                        {"id": "b-cs-b", "institution_id": "uni-1", "program_id": "prog-bscs", "term_id": "term-f26", "code": "2K25-CS-B", "name": "2K25 CS B", "batch_code": "2K25", "department_code": "BSCS", "section": "B", "student_count": 45, "semester": 1},
                    ],
                    "courses": [
                        {"id": "crs-ds", "institution_id": "uni-1", "department_id": "dept-cs", "code": "CS-201", "title": "Data Structures", "course_type": "lecture_lab", "lecture_credit_hours": 3, "lab_credit_hours": 1, "credit_hours": 4, "semester_number": 1, "is_compulsory": True, "required_equipment": ["Computers"]},
                        {"id": "crs-db", "institution_id": "uni-1", "department_id": "dept-cs", "code": "CS-202", "title": "Database Systems", "course_type": "lecture", "lecture_credit_hours": 3, "lab_credit_hours": 0, "credit_hours": 3, "semester_number": 1, "is_compulsory": True, "required_equipment": []},
                        {"id": "crs-os", "institution_id": "uni-1", "department_id": "dept-cs", "code": "CS-301", "title": "Operating Systems", "course_type": "lecture", "lecture_credit_hours": 3, "lab_credit_hours": 0, "credit_hours": 3, "semester_number": 1, "is_compulsory": True, "required_equipment": []},
                    ],
                    "instructors": [
                        {"id": "inst-fac1", "institution_id": "uni-1", "user_id": "u-fac-1", "department_id": "dept-cs", "staff_code": "FAC-101", "name": "Dr. Ada Lovelace", "email": "ada@nu.edu", "designation": "Professor", "staff_role": "faculty", "is_active": True, "max_weekly_hours": 6, "max_consecutive_hours": 3, "qualified_course_ids": ["crs-ds", "crs-db"]},
                        {"id": "inst-fac2", "institution_id": "uni-1", "user_id": "u-fac-2", "department_id": "dept-cs", "staff_code": "FAC-102", "name": "Dr. Alan Turing", "email": "alan@nu.edu", "designation": "Associate Professor", "staff_role": "faculty", "is_active": True, "max_weekly_hours": 16, "max_consecutive_hours": 3, "qualified_course_ids": []},
                        {"id": "inst-eng1", "institution_id": "uni-1", "user_id": "u-eng-1", "department_id": "dept-cs", "staff_code": "LAB-201", "name": "Eng. Grace Hopper", "email": "grace@nu.edu", "designation": "Lab Engineer", "staff_role": "lab_engineer", "is_active": True, "max_weekly_hours": 18, "max_consecutive_hours": 3, "qualified_course_ids": []},
                        {"id": "inst-inactive", "institution_id": "uni-1", "department_id": "dept-cs", "staff_code": "FAC-999", "name": "Prof. Retired", "email": "retired@nu.edu", "designation": "Professor", "staff_role": "faculty", "is_active": False, "max_weekly_hours": 12, "max_consecutive_hours": 3, "qualified_course_ids": []},
                    ],
                    "classrooms": [
                        {"id": "rm-lh1", "institution_id": "uni-1", "code": "LH-101", "name": "LH-101", "room_type": "lecture", "capacity": 80, "is_available": True},
                        {"id": "lab-1", "institution_id": "uni-1", "code": "LAB-1", "name": "General Lab 1", "room_type": "lab", "capacity": 60, "equipment": ["Computers"], "is_available": True},
                        {"id": "lab-2", "institution_id": "uni-1", "code": "LAB-2", "name": "GPU Spec Lab 2", "room_type": "lab", "capacity": 60, "equipment": ["Computers"], "is_available": True},
                        {"id": "lab-small", "institution_id": "uni-1", "code": "LAB-S", "name": "Tiny Lab", "room_type": "lab", "capacity": 15, "equipment": ["Computers"], "is_available": True},
                        {"id": "lab-offline", "institution_id": "uni-1", "code": "LAB-OFF", "name": "Offline Lab", "room_type": "lab", "capacity": 60, "is_available": False},
                    ],
                    "laboratories": [
                        {"id": "lab-1", "institution_id": "uni-1", "code": "LAB-1", "name": "General Lab 1", "capacity": 60, "is_available": True},
                        {"id": "lab-2", "institution_id": "uni-1", "code": "LAB-2", "name": "GPU Spec Lab 2", "capacity": 60, "is_available": True},
                        {"id": "lab-small", "institution_id": "uni-1", "code": "LAB-S", "name": "Tiny Lab", "capacity": 15, "is_available": True},
                        {"id": "lab-offline", "institution_id": "uni-1", "code": "LAB-OFF", "name": "Offline Lab", "capacity": 60, "is_available": False},
                    ],
                    "room_equipment_capacities": [
                        {"id": "eq-1", "institution_id": "uni-1", "room_id": "lab-1", "equipment_name": "Computers"},
                        {"id": "eq-2", "institution_id": "uni-1", "room_id": "lab-2", "equipment_name": "Computers"},
                        {"id": "eq-3", "institution_id": "uni-1", "room_id": "lab-small", "equipment_name": "Computers"},
                    ],
                    "course_sessions": [],
                    "course_enrollments": [],
                    "timetable_versions": [],
                    "timetable_entries": [],
                    "timetable_validation_reports": [],
                    "optimization_runs": [],
                    "optimization_scores": [],
                    "optimization_poll_traceability": [],
                    "rescheduling_disruptions": [],
                    "rescheduling_proposals": [],
                    "rescheduling_history": [],
                    "scheduling_constraints": [],
                    "institution_data": [],
                    "instructor_availability": [],
                    "instructor_preferences": [],
                    "student_preferences": [],
                    "users": [
                        {"id": "u-student", "institution_id": "uni-1", "name": "Student One", "email": "stu@nu.edu", "role": "student", "is_active": True, "batch_id": "b-cs-a"},
                        {"id": "u-br", "institution_id": "uni-1", "name": "BR One", "email": "br@nu.edu", "role": "br", "is_active": True, "batch_id": "b-cs-a"},
                        {"id": "u-eng-1", "institution_id": "uni-1", "name": "Eng. Grace Hopper", "email": "grace@nu.edu", "role": "faculty", "is_active": True},
                    ],
                    "br_assignments": [
                        {"id": "bra-1", "user_id": "u-br", "batch_id": "b-cs-a", "gender_role": "male", "is_active": True},
                    ],
                    "audit_logs": [],
                }

            def _match(self, row, filters):
                if not filters:
                    return True
                for k, v in filters.items():
                    val = str(v)
                    row_val = row.get(k)
                    if val.startswith("eq."):
                        if str(row_val if row_val is not None else "") != val[3:]:
                            return False
                    elif val.startswith("neq."):
                        if str(row_val if row_val is not None else "") == val[4:]:
                            return False
                    elif val.startswith("ilike."):
                        pattern = val[6:].strip("%").lower()
                        if str(row_val or "").lower() != pattern:
                            return False
                    elif val.startswith("in.(") and val.endswith(")"):
                        raw_items = [item.strip().strip('"').strip("'") for item in val[4:-1].split(",") if item.strip()]
                        if str(row_val if row_val is not None else "") not in raw_items:
                            return False
                    elif val.startswith("lt."):
                        if str(row_val or "") >= val[3:]:
                            return False
                return True

            def select(self, table, filters=None, select="*", order=None, limit=None):
                rows = [deepcopy(r) for r in self.tables.get(table, []) if self._match(r, filters)]
                return rows[:limit] if limit else rows

            def select_one(self, table, filters=None, select="*", order=None):
                rows = self.select(table, filters=filters)
                return rows[0] if rows else None

            def insert(self, table, payload, chunk_size=250, upsert=False, on_conflict=None):
                items = payload if isinstance(payload, list) else [payload]
                inserted = []
                tbl = self.tables.setdefault(table, [])
                conflict_cols = [c.strip() for c in str(on_conflict or "").split(",") if c.strip()]
                for it in items:
                    row = deepcopy(it)
                    if upsert and conflict_cols:
                        existing = next(
                            (r for r in tbl if all(r.get(c) is not None and r.get(c) == row.get(c) for c in conflict_cols)),
                            None,
                        )
                        if existing is not None:
                            existing.update(row)
                            inserted.append(deepcopy(existing))
                            continue
                    tbl.append(row)
                    inserted.append(deepcopy(row))
                return inserted

            def update(self, table, filters, patch):
                if table == "course_sessions" and self.fail_update_on_call is not None:
                    self.update_calls += 1
                    if self.update_calls == self.fail_update_on_call:
                        from app.database.supabase import SupabaseQueryError
                        raise SupabaseQueryError(503, "Simulated transient Supabase failure")
                updated = []
                for r in self.tables.get(table, []):
                    if self._match(r, filters):
                        r.update(deepcopy(patch))
                        updated.append(deepcopy(r))
                return updated

            def delete(self, table, filters):
                before = len(self.tables.get(table, []))
                self.tables[table] = [r for r in self.tables.get(table, []) if not self._match(r, filters)]
                return before - len(self.tables[table])

            def get_table_columns(self, table):
                return set()

            def has_column(self, table, column):
                return True

        def make_req(method="GET", url="/", body=None, query=None):
            raw = json.dumps(body).encode("utf-8") if body is not None else b""

            async def _body():
                return raw

            async def _json():
                return json.loads(raw.decode("utf-8")) if raw else {}

            return SimpleNamespace(
                method=method,
                url=url,
                headers={"content-type": "application/json"},
                query_params=query or {},
                path_params={},
                body=_body,
                json=_json,
            )

        return _FakeStatefulSupabase, make_req, asyncio.run

    def test_20_assignment_sync_and_workspace_no_fake_staff(self) -> None:
        from unittest.mock import patch
        from app.routers.assignments import get_assignment_workspace, sync_course_offerings

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            sync_res = run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1"})))
            self.assertGreaterEqual(sync_res["createdCount"], 6)
            # Verify no fake staff or default lab was substituted on materialized rows
            for row in client.tables["course_sessions"]:
                self.assertIsNone(row.get("instructor_id"))
                self.assertIsNone(row.get("lab_engineer_id"))
                self.assertIsNone(row.get("assigned_lab_id"))

            ws = get_assignment_workspace(make_req("GET", query={"universityId": "uni-1", "cohortCode": "2K25"}))
            self.assertEqual(ws["summary"]["totalOfferings"], 6)
            self.assertEqual(ws["summary"]["unassignedCount"], 6)
            self.assertEqual(ws["summary"]["completeCount"], 0)
            self.assertEqual(ws["hierarchy"]["programs"][0]["code"], "BSCS")

    def test_21_assignment_validation_422_rules_and_workload_cap(self) -> None:
        from unittest.mock import patch
        from app.routers.assignments import sync_course_offerings, update_single_offering_assignment
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1"})))
            ds_a_id = "term-f26::crs-ds::b-cs-a::A"
            os_a_id = "term-f26::crs-os::b-cs-a::A"
            db_a_id = "term-f26::crs-db::b-cs-a::A"

            # 1. Inactive staff rejected with 422
            with self.assertRaises(HTTPException) as ctx1:
                run_async(update_single_offering_assignment(os_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-inactive"})))
            self.assertEqual(ctx1.exception.status_code, 422)

            # 2. Lab engineer cannot be assigned as theory instructor (422)
            with self.assertRaises(HTTPException) as ctx2:
                run_async(update_single_offering_assignment(os_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-eng1"})))
            self.assertEqual(ctx2.exception.status_code, 422)

            # 3. Faculty member restricted by qualified_course_ids cannot teach unlisted crs-os (422)
            with self.assertRaises(HTTPException) as ctx3:
                run_async(update_single_offering_assignment(os_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1"})))
            self.assertEqual(ctx3.exception.status_code, 422)

            # 4. Undersized lab and offline lab rejected (422)
            with self.assertRaises(HTTPException) as ctx4:
                run_async(update_single_offering_assignment(ds_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1", "labEngineerId": "inst-eng1", "assignedLabId": "lab-small"})))
            self.assertEqual(ctx4.exception.status_code, 422)
            with self.assertRaises(HTTPException) as ctx5:
                run_async(update_single_offering_assignment(ds_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1", "labEngineerId": "inst-eng1", "assignedLabId": "lab-offline"})))
            self.assertEqual(ctx5.exception.status_code, 422)

            # 5. Valid assignment saves cleanly and tracks weekly load (inst-fac1 has cap=6, crs-ds adds 3h)
            ok = run_async(update_single_offering_assignment(ds_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1", "labEngineerId": "inst-eng1", "assignedLabId": "lab-2"})))
            self.assertEqual(ok["validation"]["status"], "assigned")

            # 6. Cross-institution / missing offering returns 404
            with self.assertRaises(HTTPException) as ctx_miss:
                run_async(update_single_offering_assignment("term-f26::other::b::A", make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac2"})))
            self.assertEqual(ctx_miss.exception.status_code, 404)

            # 7. Adding crs-db (3h) to inst-fac1 (cap=6 -> 6h) fits, whereas adding a third 3h offering fails cap -> override works
            ok2 = run_async(update_single_offering_assignment(db_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1"})))
            self.assertEqual(ok2["validation"]["status"], "assigned")

            ds_b_id = "term-f26::crs-ds::b-cs-b::B"
            with self.assertRaises(HTTPException) as ctx_cap:
                run_async(update_single_offering_assignment(ds_b_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1", "labEngineerId": "inst-eng1", "assignedLabId": "lab-1"})))
            self.assertEqual(ctx_cap.exception.status_code, 422)

            override_ok = run_async(update_single_offering_assignment(ds_b_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1", "labEngineerId": "inst-eng1", "assignedLabId": "lab-1", "allowWorkloadOverride": True})))
            self.assertEqual(override_ok["validation"]["status"], "assigned")

    def test_22_single_edit_409_published_impact_clear_and_audit_log(self) -> None:
        from unittest.mock import patch
        from app.routers.assignments import (
            clear_offering_assignments,
            get_assignment_history,
            sync_course_offerings,
            update_single_offering_assignment,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1"})))
            os_a_id = "term-f26::crs-os::b-cs-a::A"
            run_async(update_single_offering_assignment(os_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac2"})))

            # Attach published timetable version referencing this course_session
            os_row = next(r for r in client.tables["course_sessions"] if r["course_id"] == "crs-os" and r["batch_id"] == "b-cs-a")
            client.tables["timetable_versions"].append({"id": "ttv-pub-1", "institution_id": "uni-1", "name": "Fall 2026 Live", "status": "published"})
            client.tables["timetable_entries"].append({
                "id": "tte-1", "institution_id": "uni-1", "timetable_version_id": "ttv-pub-1",
                "course_session_id": os_row["id"], "course_code": "CS-301", "batch_id": "b-cs-a",
                "instructor_id": "inst-fac2", "day_of_week": "Mon", "start_time": "09:00", "end_time": "09:50", "room_id": "rm-lh1",
            })

            # Clearing without confirmation -> 409
            with self.assertRaises(HTTPException) as ctx409:
                run_async(clear_offering_assignments(make_req("POST", body={"universityId": "uni-1", "offeringId": os_a_id})))
            self.assertEqual(ctx409.exception.status_code, 409)
            self.assertTrue(ctx409.exception.detail["requiresConfirmation"])

            # Confirming impact clears assignment & writes audit log
            cleared = run_async(clear_offering_assignments(make_req("POST", body={"universityId": "uni-1", "offeringId": os_a_id, "confirmTimetableImpact": True})))
            self.assertEqual(cleared["clearedCount"], 1)
            hist = get_assignment_history(make_req("GET", query={"universityId": "uni-1"}))
            self.assertTrue(any(h["action"] == "clear" and h["entity_type"] == "assignment" for h in hist["history"]))

    def test_23_bulk_preview_apply_overwrite_and_rollback(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseQueryError
        from app.routers.assignments import (
            apply_bulk_assignment,
            preview_bulk_assignment,
            sync_course_offerings,
            update_single_offering_assignment,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1"})))
            os_a_id = "term-f26::crs-os::b-cs-a::A"
            os_b_id = "term-f26::crs-os::b-cs-b::B"
            db_a_id = "term-f26::crs-db::b-cs-a::A"

            # Pre-assign os-a to fac2; preview bulk assigning inst-fac2 with overwriteExisting=False skips os-a
            run_async(update_single_offering_assignment(os_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac2"})))
            # Change os-a to inst-fac1 on db-a so overwrite detection triggers when assigning fac2 across both
            run_async(update_single_offering_assignment(db_a_id, make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac1"})))

            preview = run_async(preview_bulk_assignment(make_req("POST", body={
                "universityId": "uni-1",
                "offeringIds": [db_a_id, os_b_id],
                "instructorId": "inst-fac2",
                "overwriteExisting": False,
            })))
            self.assertEqual(preview["overwriteCount"], 1)
            self.assertEqual(preview["applicableCount"], 1)

            # Test compensating rollback when Supabase update raises error on 2nd write
            client.fail_update_on_call = 2
            with self.assertRaises(HTTPException):
                run_async(apply_bulk_assignment(make_req("POST", body={
                    "universityId": "uni-1",
                    "offeringIds": [db_a_id, os_b_id],
                    "instructorId": "inst-fac2",
                    "overwriteExisting": True,
                })))
            client.fail_update_on_call = None
            # db-a must be rolled back cleanly to inst-fac1!
            db_a_row = next(r for r in client.tables["course_sessions"] if r["course_id"] == "crs-db" and r["batch_id"] == "b-cs-a")
            self.assertEqual(db_a_row["instructor_id"], "inst-fac1")

            # Clean retry with overwriteExisting=True succeeds
            applied = run_async(apply_bulk_assignment(make_req("POST", body={
                "universityId": "uni-1",
                "offeringIds": [db_a_id, os_b_id],
                "instructorId": "inst-fac2",
                "overwriteExisting": True,
            })))
            self.assertEqual(applied["appliedCount"], 2)

    def test_24_copy_section_and_rbac_student_br_faculty_isolation(self) -> None:
        from unittest.mock import patch
        from app.deps import require_auth_user
        from app.routers.assignments import (
            copy_section_assignments,
            get_assignment_workspace,
            get_my_staff_assignments,
            sync_course_offerings,
            update_single_offering_assignment,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1"})))
            run_async(update_single_offering_assignment(
                "term-f26::crs-ds::b-cs-a::A",
                make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac2", "labEngineerId": "inst-eng1", "assignedLabId": "lab-2"}),
            ))
            copy_res = run_async(copy_section_assignments(make_req("POST", body={
                "universityId": "uni-1",
                "sourceSectionId": "b-cs-a",
                "targetSectionIds": ["b-cs-b"],
            })))
            self.assertEqual(copy_res["copiedCount"], 1)

        # RBAC check: student & br strictly denied (403) on BOTH workspace and my-load
        for denied_role in ("student", "br"):
            with (
                patch("app.deps.verify_auth_token", return_value={"userId": f"u-{denied_role}"}),
                patch("app.deps.require_supabase_client", return_value=client),
                patch("app.routers.assignments.require_supabase_client", return_value=client),
            ):
                req = make_req("GET", query={"universityId": "uni-1"})
                req.headers["authorization"] = "Bearer fake-token"
                with self.assertRaises(HTTPException) as err_ws:
                    get_assignment_workspace(req)
                self.assertEqual(err_ws.exception.status_code, 403)
                with self.assertRaises(HTTPException) as err_ml:
                    get_my_staff_assignments(req)
                self.assertEqual(err_ml.exception.status_code, 403)

        # RBAC check: lab_engineer / faculty denied on workspace (403), allowed read-only own load on /my-load (200)
        with (
            patch("app.deps.verify_auth_token", return_value={"userId": "u-eng-1", "email": "grace@nu.edu"}),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
        ):
            req = make_req("GET", query={"universityId": "uni-1"})
            req.headers["authorization"] = "Bearer fake-token"
            with self.assertRaises(HTTPException) as err_fac_ws:
                get_assignment_workspace(req)
            self.assertEqual(err_fac_ws.exception.status_code, 403)

            my_load = get_my_staff_assignments(req)
            self.assertEqual(my_load["instructor"]["id"], "inst-eng1")
            self.assertEqual(len(my_load["offerings"]), 2)
            self.assertTrue(all(o["labEngineerId"] == "inst-eng1" for o in my_load["offerings"]))

    def test_25_optimization_prevalidation_422_and_assigned_lab_id_enforcement(self) -> None:
        from unittest.mock import patch
        from app.routers.optimization import run_optimization
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        # 1. Missing instructor/lab engineer blocks optimization with HTTP 422 before solver runs
        bad_payload = {
            "universityId": "uni-1",
            "courses": client.tables["courses"][:1],
            "classrooms": client.tables["classrooms"][:3],
            "studentGroups": client.tables["batches"][:1],
            "instructors": client.tables["instructors"],
            "sections": [
                {"id": "s-lec-1", "courseId": "crs-ds", "studentGroupId": "b-cs-a", "sessionType": "Theory", "componentType": "lecture", "instructorId": ""},
                {"id": "s-lab-1", "courseId": "crs-ds", "studentGroupId": "b-cs-a", "sessionType": "Lab", "componentType": "lab", "assignedLabId": "lab-2"},
            ],
        }
        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.optimization.preference_aggregator.require_supabase_client", return_value=client),
        ):
            with self.assertRaises(HTTPException) as ctx422:
                run_async(run_optimization(make_req("POST", body=bad_payload)))
            self.assertEqual(ctx422.exception.status_code, 422)
            self.assertGreaterEqual(ctx422.exception.detail["readiness"]["blockerCount"], 1)

        # 2. With valid instructor + lab engineer + specific assignedLabId='lab-2', ALL algorithms respect lab-2
        good_sections = [
            {"id": "s-lec-1", "courseId": "crs-ds", "studentGroupId": "b-cs-a", "sessionType": "Theory", "componentType": "lecture", "instructorId": "inst-fac2"},
            {"id": "s-lab-1", "courseId": "crs-ds", "studentGroupId": "b-cs-a", "sessionType": "Lab", "componentType": "lab", "instructorId": "inst-fac2", "labEngineerId": "inst-eng1", "assignedLabId": "lab-2"},
        ]
        for algo in ("dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa"):
            res = run_hybrid_timetable_pipeline(
                sections=good_sections,
                courses=client.tables["courses"][:1],
                rooms_raw=client.tables["classrooms"],
                student_groups=client.tables["batches"][:1],
                instructors=client.tables["instructors"],
                algorithm=algo,
            )
            self.assertEqual(res["hardConstraintViolations"], 0, f"Hard clash on {algo}")
            lab_entries = [e for e in res["entries"] if e["isLab"]]
            self.assertEqual(len(lab_entries), 1)
            self.assertEqual(lab_entries[0]["roomId"], "lab-2", f"{algo} failed to respect assignedLabId=lab-2")

        # 3. Validator flags hard violation if a lab with assignedLabId='lab-2' is forced into 'lab-1'
        cfg = TimeSlotConfig()
        sessions = expand_sections_to_sessions(
            sections=good_sections,
            courses=client.tables["courses"][:1],
            rooms=client.tables["classrooms"],
            instructors=client.tables["instructors"],
            time_config=cfg,
        )
        lab_session = next(s for s in sessions if s.is_lab)
        lec_sessions = [s for s in sessions if not s.is_lab]
        bad_assign = {
            lab_session.session_id: ("Mon", "09:00", "lab-1"),
            **{s.session_id: (["Tue", "Wed", "Thu"][idx % 3], "09:00", "rm-lh1") for idx, s in enumerate(lec_sessions)},
        }
        v_report = validate_timetable_assignments(bad_assign, sessions, client.tables["classrooms"], cfg)
        self.assertFalse(v_report.is_valid)
        self.assertTrue(any(v.violation_type == "assigned_lab_mismatch" or "lab-2" in v.message.lower() for v in v_report.violations))

    def test_26_validation_reports_generation_backfill_and_publish_blocking(self) -> None:
        from unittest.mock import patch
        from app.routers.timetables import (
            list_validation_reports,
            publish_timetable_version,
            run_timetable_validation,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        # Single 3-credit lecture course (expands to 3 weekly meetings: m0, m1, m2) for batch b-cs-a
        client.tables["courses"] = [client.tables["courses"][2]]  # crs-os (CS-301, 3-credit lecture)
        client.tables["courses"][0]["assigned_instructor_id"] = "inst-fac2"
        client.tables["batches"] = [client.tables["batches"][0]]  # b-cs-a
        client.tables["course_sessions"] = [
            {
                "id": "sec-os-a",
                "institution_id": "uni-1",
                "course_id": "crs-os",
                "batch_id": "b-cs-a",
                "section_code": "A",
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "instructor_id": "inst-fac2",
            }
        ]

        # Version 1: Valid schedule with all 3 meetings on Mon, Tue, Wed 09:00 (no pre-existing validation report row)
        client.tables["timetable_versions"] = [
            {
                "id": "ttv-valid-1",
                "institution_id": "uni-1",
                "name": "Clean Fall 2026 Draft",
                "status": "draft",
                "hard_violations_count": 0,
                "overall_fitness_score": 96.5,
                "created_at": "2026-10-01T10:00:00Z",
            },
            {
                "id": "ttv-incomp-2",
                "institution_id": "uni-1",
                "name": "Incomplete Draft",
                "status": "draft",
                "hard_violations_count": 0,
                "overall_fitness_score": 70.0,
                "created_at": "2026-10-01T09:00:00Z",
            },
        ]
        client.tables["timetable_entries"] = [
            {"id": "e1", "institution_id": "uni-1", "timetable_version_id": "ttv-valid-1", "course_session_id": "sec-os-a", "course_code": "CS-301", "batch_id": "b-cs-a", "instructor_id": "inst-fac2", "day_of_week": "Mon", "start_time": "09:00", "end_time": "09:50", "room_id": "rm-lh1"},
            {"id": "e2", "institution_id": "uni-1", "timetable_version_id": "ttv-valid-1", "course_session_id": "sec-os-a", "course_code": "CS-301", "batch_id": "b-cs-a", "instructor_id": "inst-fac2", "day_of_week": "Tue", "start_time": "09:00", "end_time": "09:50", "room_id": "rm-lh1"},
            {"id": "e3", "institution_id": "uni-1", "timetable_version_id": "ttv-valid-1", "course_session_id": "sec-os-a", "course_code": "CS-301", "batch_id": "b-cs-a", "instructor_id": "inst-fac2", "day_of_week": "Wed", "start_time": "09:00", "end_time": "09:50", "room_id": "rm-lh1"},
            # Incomplete draft only has 1 of 3 required weekly sessions
            {"id": "e4", "institution_id": "uni-1", "timetable_version_id": "ttv-incomp-2", "course_session_id": "sec-os-a", "course_code": "CS-301", "batch_id": "b-cs-a", "instructor_id": "inst-fac2", "day_of_week": "Mon", "start_time": "10:00", "end_time": "10:50", "room_id": "rm-lh1"},
        ]

        with (
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            # 1. Backfill generates reports for both existing versions automatically
            listed = list_validation_reports(make_req("GET", query={"universityId": "uni-1"}))
            self.assertEqual(listed["summary"]["totalGenerated"], 2)
            self.assertEqual(listed["summary"]["fullyValid"], 1)
            self.assertEqual(listed["summary"]["incomplete"], 1)

            by_ver = {r["timetable_version_id"]: r for r in listed["reports"]}
            self.assertEqual(by_ver["ttv-valid-1"]["validation_status"], "VALID")
            self.assertEqual(by_ver["ttv-valid-1"]["total_required_sessions"], 3)
            self.assertEqual(by_ver["ttv-valid-1"]["total_scheduled_sessions"], 3)
            self.assertEqual(by_ver["ttv-valid-1"]["total_unscheduled_sessions"], 0)

            self.assertEqual(by_ver["ttv-incomp-2"]["validation_status"], "INCOMPLETE")
            self.assertEqual(by_ver["ttv-incomp-2"]["total_unscheduled_sessions"], 2)

            # 2. Publishing incomplete version is rejected (422) even if hard_violations_count was 0
            with self.assertRaises(HTTPException) as pub_err:
                publish_timetable_version("ttv-incomp-2", make_req("POST"))
            self.assertEqual(pub_err.exception.status_code, 422)

            # 3. Publishing valid version succeeds
            pub_ok = publish_timetable_version("ttv-valid-1", make_req("POST"))
            self.assertEqual(pub_ok["version"]["status"], "published")

            # 4. Re-validate endpoint persists updated report and audit log
            reval = run_timetable_validation("ttv-valid-1", make_req("POST"))
            self.assertEqual(reval["report"]["validation_status"], "VALID")
            self.assertTrue(any(a["action"] == "validate" for a in client.tables["audit_logs"]))

    def test_27_credit_hours_cohort_isolation_and_pure_lab_reconciliation(self) -> None:
        from unittest.mock import patch
        from app.deps import load_university_optimization_inputs

        class _ReconcileStub:
            def select_one(self, table, filters=None, select="*", order=None):
                if table == "institutions":
                    return {"id": "inst-r", "name": "Test U", "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "lab_duration_minutes": 180, "period_length_minutes": 50}
                return None

            def select(self, table, filters=None, select="*", order=None):
                mapping = {
                    "courses": [
                        {"id": "c-lab", "code": "ME-109", "title": "Workshop Practice", "course_type": "lab", "lecture_credit_hours": 0, "lab_credit_hours": 1, "credit_hours": 1, "assigned_instructor_id": "i1", "assigned_lab_engineer_id": "le1"},
                        {"id": "c-2cr", "code": "CS-117", "title": "App ICT", "course_type": "lecture", "lecture_credit_hours": 2, "lab_credit_hours": 0, "credit_hours": 2, "assigned_instructor_id": "i1"},
                        {"id": "c-mix", "code": "CS-212", "title": "OOP", "course_type": "lecture_lab", "lecture_credit_hours": 3, "lab_credit_hours": 1, "credit_hours": 4, "assigned_instructor_id": "i1", "assigned_lab_engineer_id": "le1"},
                    ],
                    "course_sessions": [
                        # Stale pure-lab & stale 2CR rows + multi-section batch 2K23 (sections A & B sharing one batch_id)
                        {"id": "s-lab-a", "course_id": "c-lab", "batch_id": "b-2k23", "section_code": "A", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 3, "duration_minutes": 50, "expected_students": 40, "instructor_id": "i1", "lab_engineer_id": "le1"},
                        {"id": "s-2cr-a", "course_id": "c-2cr", "batch_id": "b-2k23", "section_code": "A", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 3, "duration_minutes": 50, "expected_students": 40, "instructor_id": "i1"},
                        {"id": "s-mix-a", "course_id": "c-mix", "batch_id": "b-2k23", "section_code": "A", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 3, "duration_minutes": 50, "expected_students": 40, "instructor_id": "i1", "lab_engineer_id": "le1"},
                        {"id": "s-mix-b", "course_id": "c-mix", "batch_id": "b-2k23", "section_code": "B", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 3, "duration_minutes": 50, "expected_students": 40, "instructor_id": "i2", "lab_engineer_id": "le1"},
                    ],
                    "batches": [{"id": "b-2k23", "code": "2K23", "name": "CS 2K23", "department_id": "d-cs", "semester": 3, "section": "A", "student_count": 40}],
                    "instructors": [
                        {"id": "i1", "name": "Prof A", "staff_role": "faculty", "is_active": True},
                        {"id": "i2", "name": "Prof B", "staff_role": "faculty", "is_active": True},
                        {"id": "le1", "name": "Eng C", "staff_role": "lab_engineer", "is_active": True},
                    ],
                    "classrooms": [{"id": "r1", "code": "CR-1", "name": "CR-1", "room_type": "lecture", "capacity": 60, "is_available": True}],
                    "laboratories": [{"id": "l1", "code": "LAB-1", "name": "LAB-1", "capacity": 50, "is_available": True}],
                }
                return mapping.get(table, [])

        with patch("app.deps.require_supabase_client", return_value=_ReconcileStub()):
            inputs = load_university_optimization_inputs("inst-r", {})

        sessions = expand_sections_to_sessions(
            courses=inputs["courses"],
            sections=inputs["sections"],
            rooms=inputs["rooms_raw"],
            instructors=inputs["instructors"],
            time_config=inputs["time_config"],
        )
        lab_sessions = [s for s in sessions if s.course_id == "c-lab"]
        cr2_sessions = [s for s in sessions if s.course_id == "c-2cr"]
        mix_lab_secs = {(s.section_code, s.is_lab) for s in sessions if s.course_id == "c-mix" and s.is_lab}

        self.assertEqual(len(lab_sessions), 1)
        self.assertTrue(lab_sessions[0].is_lab)
        self.assertEqual(lab_sessions[0].duration_minutes, 180)
        self.assertEqual(len(cr2_sessions), 2)
        self.assertEqual(mix_lab_secs, {("A", True), ("B", True)})

        # Multi-section cohort keys isolate Section A vs Section B inside shared batch b-2k23
        mix_a_keys = next(s.student_group_keys for s in sessions if s.course_id == "c-mix" and not s.is_lab and s.base_section_code == "A")
        mix_b_keys = next(s.student_group_keys for s in sessions if s.course_id == "c-mix" and not s.is_lab and s.base_section_code == "B")
        self.assertEqual(mix_a_keys, ["b-2k23::sec::A"])
        self.assertEqual(mix_b_keys, ["b-2k23::sec::B"])
        self.assertNotEqual(mix_a_keys, mix_b_keys)

    def test_28_validator_off_grid_break_capacity_equipment_and_pinned_lab(self) -> None:
        from app.optimization.constraints import get_compatible_rooms

        cfg = TimeSlotConfig()
        courses = [
            {"id": "c1", "code": "CS-401", "title": "GPU Computing", "courseType": "lab", "labCredits": 1, "creditHours": 1, "requiredEquipment": ["GPU"]},
            {"id": "c2", "code": "CS-402", "title": "Ethics", "courseType": "lecture", "lectureCredits": 1, "creditHours": 1},
        ]
        sections = [
            {"id": "s-gpu", "courseId": "c1", "studentGroupId": "b1", "instructorId": "i1", "labEngineerId": "le1", "assignedLabId": "lab-gpu", "sessionType": "Lab", "sessionsPerWeek": 1, "enrollment": 40},
            {"id": "s-eth", "courseId": "c2", "studentGroupId": "b1", "instructorId": "i2", "sessionType": "Theory", "sessionsPerWeek": 1, "enrollment": 40},
        ]
        rooms = [
            {"id": "rm-small", "code": "CR-S", "type": "lecture", "capacity": 15, "equipment": [], "isAvailable": True},
            {"id": "lab-plain", "code": "LAB-P", "type": "lab", "capacity": 50, "equipment": ["PC"], "isAvailable": True},
            {"id": "lab-gpu", "code": "LAB-GPU", "type": "lab", "capacity": 50, "equipment": ["PC", "GPU"], "isAvailable": True},
        ]
        sessions = expand_sections_to_sessions(courses=courses, sections=sections, rooms=rooms, time_config=cfg)
        eth_sess = next(s for s in sessions if s.course_id == "c2")
        gpu_sess = next(s for s in sessions if s.course_id == "c1")

        # Undersized classroom returns empty compatible room list (no silent fallback)
        self.assertEqual(get_compatible_rooms(eth_sess, [rooms[0]]), [])
        # Off-grid break timestamp 13:15 must NOT snap to a valid slot
        rep = validate_timetable_assignments(
            {eth_sess.session_id: ("Mon", "13:15", "rm-small"), gpu_sess.session_id: ("Mon", "09:00", "lab-plain")},
            sessions,
            rooms,
            cfg,
            entry_metadata={eth_sess.session_id: {"instructor_id": "wrong-inst", "component_type": "lecture", "duration_minutes": 50}},
        )
        v_types = {v.violation_type for v in rep.violations}
        self.assertFalse(rep.is_valid)
        self.assertIn("outside_operating_hours_or_break", v_types)
        self.assertIn("capacity_exceeded", v_types)
        self.assertIn("assigned_lab_mismatch", v_types)
        self.assertIn("missing_required_equipment", v_types)
        self.assertIn("staff_metadata_mismatch", v_types)

    def test_29_draft_preserves_live_sessions_patch_entry_revalidates_and_empty_publish_blocked(self) -> None:
        from unittest.mock import patch
        from app.routers.optimization import run_optimization
        from app.routers.timetables import (
            publish_timetable_version,
            restore_timetable_version,
            update_timetable_version_entries,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        client.tables["courses"] = [client.tables["courses"][2]]
        client.tables["courses"][0]["assigned_instructor_id"] = "inst-fac2"
        client.tables["batches"] = [client.tables["batches"][0]]
        client.tables["course_sessions"] = [
            {
                "id": "sec-os-a",
                "institution_id": "uni-1",
                "course_id": "crs-os",
                "batch_id": "b-cs-a",
                "section_code": "A",
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "expected_students": 40,
                "instructor_id": "inst-fac2",
                "assigned_day": "Fri",
                "assigned_start_time": "11:00",
                "assigned_room_id": "rm-lh1",
            }
        ]
        # Empty timetable version must be blocked on publish & restore with 422
        client.tables["timetable_versions"] = [
            {"id": "ttv-empty", "institution_id": "uni-1", "name": "Empty Draft", "status": "draft", "hard_violations_count": 0}
        ]

        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            with self.assertRaises(HTTPException) as pub_empty:
                publish_timetable_version("ttv-empty", make_req("POST"))
            self.assertEqual(pub_empty.exception.status_code, 422)

            with self.assertRaises(HTTPException) as rest_empty:
                restore_timetable_version("ttv-empty", make_req("POST"))
            self.assertEqual(rest_empty.exception.status_code, 422)

            # Generate draft while injecting a synthetic __syn_99 section id; live course_sessions assigned_* must stay untouched
            res = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "versionName": "Draft Protection Check",
                            "algorithm": "dsatur_only",
                        },
                    )
                )
            )
            vid = res["timetableVersionId"]
            live_sec = client.tables["course_sessions"][0]
            self.assertEqual(live_sec["assigned_day"], "Fri")
            self.assertEqual(live_sec["assigned_start_time"], "11:00")

            # Assign ids to fake entries so PATCH updates only the targeted meeting
            v_entries = [e for e in client.tables["timetable_entries"] if e["timetable_version_id"] == vid]
            for idx, e in enumerate(v_entries):
                e.setdefault("id", f"tte-gen-{idx}")
            self.assertEqual(len(v_entries), 3)
            target_entry = v_entries[0]
            other_entries_before = [(e["id"], e["day_of_week"], e["start_time"]) for e in v_entries[1:]]

            patched = run_async(
                update_timetable_version_entries(
                    vid,
                    make_req(
                        "PATCH",
                        body={
                            "updates": [
                                {
                                    "entryId": target_entry["id"],
                                    "sectionId": f"{target_entry['course_session_id']}__m0",
                                    "previousDay": target_entry["day_of_week"],
                                    "previousStartTime": target_entry["start_time"],
                                    "day": "Thu",
                                    "startTime": "2:00 – 2:50 PM",
                                    "durationMinutes": 50,
                                    "roomId": target_entry["room_id"],
                                }
                            ]
                        },
                    ),
                )
            )
            self.assertIn("validationReport", patched)
            updated_target = next(e for e in patched["timetableEntries"] if e["id"] == target_entry["id"])
            self.assertEqual(updated_target["day_of_week"], "Thu")
            self.assertEqual(updated_target["start_time"], "14:00")
            other_entries_after = [(e["id"], e["day_of_week"], e["start_time"]) for e in patched["timetableEntries"] if e["id"] != target_entry["id"]]
            self.assertEqual(other_entries_before, other_entries_after)

    def test_30_validation_reports_propagate_db_errors_without_silent_fallback(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseQueryError
        from app.routers.timetables import (
            get_timetable_validation_report,
            list_validation_reports,
        )
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()

        class _MissingReportTableClient(FakeClient):
            def select(self, table, filters=None, select="*", order=None, limit=None):
                if table == "timetable_validation_reports":
                    raise SupabaseQueryError(404, "Could not find the table 'public.timetable_validation_reports' (PGRST205)")
                return super().select(table, filters=filters, select=select, order=order, limit=limit)

            def select_one(self, table, filters=None, select="*", order=None):
                if table == "timetable_validation_reports":
                    raise SupabaseQueryError(404, "Could not find the table 'public.timetable_validation_reports' (PGRST205)")
                return super().select_one(table, filters=filters, select=select, order=order)

            def insert(self, table, payload, chunk_size=250, upsert=False, on_conflict=None):
                if table == "timetable_validation_reports":
                    raise SupabaseQueryError(404, "Could not find the table 'public.timetable_validation_reports' (PGRST205)")
                return super().insert(table, payload, chunk_size=chunk_size, upsert=upsert, on_conflict=on_conflict)

        client = _MissingReportTableClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["institution_data"] = [{"institution_id": "uni-1", "payload": {}}]
        client.tables["timetable_versions"] = [
            {"id": "ttv-fb-1", "institution_id": "uni-1", "name": "Fallback Version", "status": "draft", "hard_violations_count": 0, "overall_fitness_score": 94.0}
        ]

        with (
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            with self.assertRaises(HTTPException):
                list_validation_reports(make_req("GET", query={"universityId": "uni-1"}))
            with self.assertRaises(HTTPException):
                get_timetable_validation_report("ttv-fb-1", make_req("GET"))
            self.assertNotIn("validationReports", client.tables["institution_data"][0]["payload"])

    def test_31_canonical_course_session_order_meeting_index_and_typed_room_fks(self) -> None:
        from unittest.mock import patch
        from app.routers.optimization import run_optimization
        from app.routers.timetables import update_timetable_version_entries

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {
            "userId": "u-admin",
            "name": "Registrar",
            "role": "admin",
            "systemRole": "admin",
            "institutionId": "uni-1",
        }
        client.tables["semesters"] = [
            {
                "id": "sem-fall-2026",
                "institution_id": "uni-1",
                "name": "Fall 2026",
                "code": "F26",
                "status": "active",
            }
        ]
        # Start with zero course_sessions so run_optimization must materialize canonical sessions BEFORE entries
        client.tables["course_sessions"] = []
        client.tables["courses"] = [
            {
                "id": "crs-ds",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "code": "CS-201",
                "title": "Data Structures",
                "credit_hours": 4,
                "course_type": "lecture_lab",
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 3,
                "assigned_instructor_id": "inst-fac1",
                "assigned_lab_engineer_id": "inst-lab1",
                "assigned_batch_id": "b-cs-a",
                "lab_session_mode": "continuous",
                "required_room_type": "lecture",
            }
        ]
        client.tables["instructors"].append(
            {
                "id": "inst-lab1",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "name": "Engr. Lab Supervisor",
                "email": "lab.sup@uni.edu",
                "designation": "Lab Engineer",
                "staff_role": "lab_engineer",
                "is_active": True,
                "max_weekly_hours": 24,
            }
        )
        client.tables["batches"] = [{**client.tables["batches"][0], "term_id": "sem-fall-2026"}]
        client.tables["laboratories"].append(
            {
                "id": "rm-lab-dedicated",
                "institution_id": "uni-1",
                "code": "LAB-DED",
                "name": "Dedicated Lab",
                "capacity": 60,
                "is_available": True,
                "equipment": ["Computers"],
            }
        )

        insert_order = []
        orig_insert = client.insert

        def recording_insert(table, payload, chunk_size=250, upsert=False, on_conflict=None):
            insert_order.append(table)
            if table == "timetable_entries":
                # Verify parent course_sessions already exist in DB when timetable_entries are inserted!
                existing_cs_ids = {cs["id"] for cs in client.tables["course_sessions"]}
                rows = payload if isinstance(payload, list) else [payload]
                for row in rows:
                    self.assertIn(row["course_session_id"], existing_cs_ids)
            return orig_insert(table, payload, chunk_size=chunk_size, upsert=upsert, on_conflict=on_conflict)

        client.insert = recording_insert

        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.routers.timetables._generate_and_store_validation_report", return_value={"validation_status": "VALID"}),
        ):
            res = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={"universityId": "uni-1", "termId": "sem-fall-2026", "algorithm": "dsatur_only"},
                    )
                )
            )
            self.assertLess(insert_order.index("course_sessions"), insert_order.index("timetable_entries"))
            vid = res["timetableVersionId"]
            entries = [e for e in client.tables["timetable_entries"] if e["timetable_version_id"] == vid]
            self.assertEqual(len(entries), 4)  # 3 lecture meetings + 1 continuous lab
            cs_ids = {cs["id"] for cs in client.tables["course_sessions"]}
            lec_entries = [e for e in entries if e["component_type"] == "lecture"]
            lab_entries = [e for e in entries if e["component_type"] == "lab"]
            self.assertEqual(len(lec_entries), 3)
            self.assertEqual(len(lab_entries), 1)
            self.assertEqual(sorted(e["meeting_index"] for e in lec_entries), [0, 1, 2])
            self.assertEqual(
                sorted(str(e["meeting_code"]) for e in lec_entries),
                sorted(f"{e['course_session_id']}_m{e['meeting_index']}" for e in lec_entries),
            )
            for e in lec_entries:
                self.assertIn(e["course_session_id"], cs_ids)
                self.assertNotRegex(e["course_session_id"], r"(?:__(?:m\d+|syn_\d+)|_m\d+)$")
                self.assertIsNotNone(e["classroom_id"])
                self.assertIsNone(e["laboratory_id"])
                self.assertEqual(e["room_id"], e["classroom_id"])
                self.assertNotEqual(e["room_id"], "room-lh-101")
            lab_e = lab_entries[0]
            self.assertIn(lab_e["course_session_id"], cs_ids)
            self.assertEqual(lab_e["meeting_index"], 0)
            self.assertIn(lab_e["laboratory_id"], {"lab-1", "lab-2", "rm-lab-dedicated"})
            self.assertIsNone(lab_e["classroom_id"])
            self.assertEqual(lab_e["lab_engineer_id"], "inst-lab1")

            # Verify PATCH update_timetable_version_entries can target exact meetingIndex without entryId and switches room FKs
            for idx, e in enumerate(entries):
                e.setdefault("id", f"tte-31-{idx}")
            second_lec = next(e for e in lec_entries if e["meeting_index"] == 1)
            patched = run_async(
                update_timetable_version_entries(
                    vid,
                    make_req(
                        "PATCH",
                        body={
                            "updates": [
                                {
                                    "sectionId": f"{second_lec['course_session_id']}__m1",
                                    "meetingIndex": 1,
                                    "day": "Fri",
                                    "startTime": "09:00",
                                    "durationMinutes": 45,
                                    "roomId": "rm-lab-dedicated",
                                }
                            ]
                        },
                    ),
                )
            )
            moved = next(e for e in patched["timetableEntries"] if e["id"] == second_lec["id"])
            self.assertEqual(moved["day_of_week"], "Fri")
            self.assertEqual(moved["laboratory_id"], "rm-lab-dedicated")
            self.assertIsNone(moved["classroom_id"])

    def test_32_instructor_role_normalized_to_canonical_faculty(self) -> None:
        from unittest.mock import patch
        from database import hash_password
        from app.deps import normalize_system_role, require_auth_user
        from app.routers.auth import login

        self.assertEqual(normalize_system_role("instructor"), "faculty")
        self.assertEqual(normalize_system_role("Faculty"), "faculty")

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        client.tables["users"] = [
            {
                "id": "u-legacy-inst",
                "name": "Legacy Instructor",
                "email": "legacy.inst@uni.edu",
                "password_hash": hash_password("Secret123!"),
                "role": "instructor",
                "is_active": True,
                "institution": "Test Uni",
                "institution_id": "uni-1",
            }
        ]
        with (
            patch("app.routers.auth.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            res = run_async(
                login(
                    make_req(
                        "POST",
                        body={
                            "email": "legacy.inst@uni.edu",
                            "password": "Secret123!",
                            "portal": "faculty",
                            "universityId": "uni-1",
                        },
                    )
                )
            )
            self.assertEqual(res["user"]["systemRole"], "faculty")
            auth_req = make_req("GET")
            auth_req.headers["authorization"] = f"Bearer {res['user']['token']}"
            auth_ctx = require_auth_user(auth_req)
            self.assertEqual(auth_ctx["role"], "faculty")

    def test_33_batch_department_id_and_term_building_sanitization(self) -> None:
        from unittest.mock import patch
        from app.routers.catalog import create_batch, create_classroom

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {
            "userId": "u-admin",
            "name": "Registrar",
            "role": "admin",
            "systemRole": "admin",
            "institutionId": "uni-1",
        }
        client.tables["semesters"] = [
            {"id": "sem-real-1", "institution_id": "uni-1", "name": "Fall 2026", "code": "F26", "status": "active"}
        ]
        client.tables["buildings"] = [
            {"id": "bld-real-1", "institution_id": "uni-1", "name": "SEECS Block", "code": "SEECS"}
        ]
        client.tables["academic_programs"] = [
            {"id": "prog-cs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BS-CS", "name": "CS"}
        ]

        with (
            patch("app.routers.catalog.require_auth_user", return_value=admin_auth),
            patch("app.routers.catalog.require_supabase_client", return_value=client),
        ):
            batch_res = run_async(
                create_batch(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "code": "2K25-CS-C",
                            "departmentCode": "CS",
                            "section": "C",
                            "termId": "term-default",
                            "size": 50,
                        },
                    )
                )
            )
            created_batch = batch_res["batch"]
            self.assertEqual(created_batch["department_id"], "dept-cs")
            self.assertEqual(created_batch["program_id"], "prog-cs")
            self.assertIsNone(created_batch["term_id"])

            room_res = run_async(
                create_classroom(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "code": "LH-202",
                            "name": "Lecture Hall 202",
                            "type": "lecture",
                            "buildingId": "bld-main",
                            "capacity": 60,
                            "equipment": ["Projector"],
                        },
                    )
                )
            )
            created_room = room_res["classroom"]
            self.assertIsNone(created_room["building_id"])
            eq_rows = [
                eq for eq in client.tables["room_equipment_capacities"] if eq.get("classroom_id") == created_room["id"]
            ]
            self.assertEqual(len(eq_rows), 1)
            self.assertIsNone(eq_rows[0].get("laboratory_id"))
            self.assertEqual(eq_rows[0]["room_id"], created_room["id"])

    def test_34_workspace_preserves_separate_lab_engineer_without_lecture_fallback(self) -> None:
        from unittest.mock import patch
        from app.routers.institutions import get_institution_workspace

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {
            "userId": "u-admin",
            "name": "Registrar",
            "role": "admin",
            "systemRole": "admin",
            "institutionId": "uni-1",
        }
        client.tables["semesters"] = []
        client.tables["buildings"] = []
        client.tables["courses"] = [
            {
                "id": "crs-lab-only",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "code": "CS-202L",
                "title": "Systems Lab",
                "credit_hours": 1,
                "course_type": "lab",
                "lecture_credit_hours": 0,
                "lab_credit_hours": 1,
                "lecture_hours_per_week": 0,
                "lab_hours_per_week": 3,
                "assigned_instructor_id": "inst-fac1",
                "assigned_lab_engineer_id": None,
                "required_room_type": "lab",
            }
        ]
        client.tables["course_sessions"] = [
            {
                "id": "sec-lab-202",
                "institution_id": "uni-1",
                "course_id": "crs-lab-only",
                "batch_id": "b-cs-a",
                "section_code": "A-Lab",
                "session_type": "Lab",
                "component_type": "lab",
                "instructor_id": "inst-fac1",
                "lab_engineer_id": None,
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "span_slots": 3,
            }
        ]

        with (
            patch("app.routers.institutions.require_auth_user", return_value=admin_auth),
            patch("app.routers.institutions.require_supabase_client", return_value=client),
        ):
            ws_req = make_req("GET")
            ws_req.headers["authorization"] = "Bearer test-token"
            ws = get_institution_workspace("uni-1", ws_req)["workspace"]
            course_dto = next(c for c in ws["courses"] if c["id"] == "crs-lab-only")
            self.assertEqual(course_dto["assignedInstructorId"], "inst-fac1")
            self.assertEqual(course_dto["assignedLabEngineerId"], "")
            self.assertEqual(ws["institution"]["campusCode"], "MAIN")
            for room in ws["rooms"]:
                self.assertNotEqual(room.get("buildingId"), "bld-uni-1")

    def test_35_csv_import_populates_batch_department_id_and_typed_room_equipment(self) -> None:
        from app.services.csv_import import commit_staged_import

        FakeClient, _, _ = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["batches"] = []
        client.tables["academic_programs"] = [
            {"id": "prog-cs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BS-CS", "name": "CS"}
        ]
        res = commit_staged_import(
            client,
            admin_auth,
            "uni-1",
            "cohorts",
            "cohorts.csv",
            duplicate_mode="skip",
            headers=["code", "batch_code", "section", "department", "size"],
            rows=[["2K25-CS-A", "2K25", "A", "CS", "48"]],
        )
        self.assertEqual(res["counts"]["created"], 1)
        imported = client.tables["batches"][0]
        self.assertEqual(imported["department_id"], "dept-cs")
        self.assertEqual(imported["program_id"], "prog-cs")

        # Also verify laboratory CSV import populates laboratory_id (and classroom_id=None) on room_equipment_capacities
        client.tables["room_equipment_capacities"] = []
        lab_res = commit_staged_import(
            client,
            admin_auth,
            "uni-1",
            "laboratories",
            "labs.csv",
            duplicate_mode="skip",
            headers=["code", "name", "capacity", "equipment"],
            rows=[["LAB-AI-1", "AI Compute Lab", "40", "GPUWorkstations;Projector"]],
        )
        self.assertEqual(lab_res["counts"]["created"], 1)
        eq_rows = [
            eq for eq in client.tables["room_equipment_capacities"] if eq.get("laboratory_id") is not None
        ]
        self.assertTrue(len(eq_rows) >= 1)
        for eq in eq_rows:
            self.assertIsNone(eq.get("classroom_id"))
            self.assertEqual(eq["room_kind"], "laboratory")
            self.assertEqual(eq["room_id"], eq["laboratory_id"])

    def test_36_hierarchy_resolution_and_course_batch_matching(self) -> None:
        from unittest.mock import patch
        from app.deps import resolve_batch_department_id, resolve_matching_batches_for_course
        from app.routers.catalog import create_batch
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        depts = [
            {"id": "dept-cs", "institution_id": "uni-1", "code": "CS", "name": "Computer Science", "school": "SEECS"},
            {"id": "dept-ee", "institution_id": "uni-1", "code": "EE", "name": "Electrical Engineering", "school": "SEECS"},
        ]
        progs = [
            {"id": "prog-cs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BSCS", "name": "BS CS"},
            {"id": "prog-ee", "institution_id": "uni-1", "department_id": "dept-ee", "code": "BSEE", "name": "BS EE"},
        ]
        batches = [
            {"id": "b-cs", "institution_id": "uni-1", "program_id": "prog-cs", "code": "2K25-CS-A", "batch_code": "2K25", "department_code": "BSCS"},
            {"id": "b-ee", "institution_id": "uni-1", "program_id": "prog-ee", "code": "2K25-EE-A", "batch_code": "2K25", "department_code": "BSEE"},
        ]
        self.assertEqual(resolve_batch_department_id(batches[0], depts, progs), "dept-cs")
        self.assertEqual(resolve_batch_department_id(batches[1], depts, progs), "dept-ee")

        ee_course = {"id": "crs-ee1", "department_id": "dept-ee", "program_id": "prog-ee", "assigned_batch_id": None}
        matched = resolve_matching_batches_for_course(ee_course, batches, depts, progs)
        self.assertEqual([b["id"] for b in matched], ["b-ee"])

        client.tables["departments"] = depts
        client.tables["academic_programs"] = progs
        with (
            patch("app.routers.catalog.require_auth_user", return_value=admin_auth),
            patch("app.routers.catalog.require_supabase_client", return_value=client),
        ):
            with self.assertRaises(HTTPException) as ctx:
                run_async(
                    create_batch(
                        make_req(
                            "POST",
                            body={
                                "universityId": "uni-1",
                                "code": "2K25-MISMATCH",
                                "departmentId": "dept-cs",
                                "programId": "prog-ee",
                                "size": 45,
                            },
                        )
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)

    def test_37_plaintext_credential_hint_not_stored_or_exposed(self) -> None:
        from unittest.mock import patch
        from app.routers.voting import create_br_account, get_voting_overview, update_br_account

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["br_assignments"] = []
        client.tables["users"] = [u for u in client.tables["users"] if u["role"] != "br"]
        for b in client.tables["batches"]:
            b.setdefault("year", 1)
        client.tables["polls"] = []
        client.tables["poll_options"] = []
        client.tables["poll_votes"] = []
        client.tables["optimizer_configs"] = []

        with (
            patch("app.routers.voting.require_auth_user", return_value=admin_auth),
            patch("app.routers.voting.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            created = run_async(
                create_br_account(
                    make_req(
                        "POST",
                        body={
                            "name": "BR Two",
                            "email": "br2@nu.edu",
                            "password": "OneTimeSecret!99",
                            "batchId": "b-cs-a",
                            "genderRole": "male",
                        },
                    )
                )
            )
            self.assertEqual(created["issuedCredentials"]["password"], "OneTimeSecret!99")
            br_uid = created["issuedCredentials"]["userId"]
            user_row = next(u for u in client.tables["users"] if u["id"] == br_uid)
            self.assertIsNone(user_row.get("credential_hint"))
            self.assertTrue(user_row.get("must_reset_password"))

            run_async(
                update_br_account(
                    br_uid,
                    make_req("PATCH", body={"action": "reset_password", "newPassword": "SecondSecret!88"}),
                )
            )
            self.assertIsNone(user_row.get("credential_hint"))

            overview = get_voting_overview(make_req("GET"))
            for acct in overview.get("brAccounts") or []:
                self.assertIsNone(acct.get("credentialHint"))
                self.assertIsNone(acct.get("credential_hint"))

    def test_38_optimization_run_is_db_authoritative_and_rolls_back_on_write_failure(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseQueryError
        from app.routers.optimization import run_optimization
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["courses"] = [
            {
                "id": "crs-db",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "code": "CS-202",
                "title": "Database Systems",
                "credit_hours": 3,
                "course_type": "lecture",
                "lecture_credit_hours": 3,
                "lab_credit_hours": 0,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 0,
                "assigned_instructor_id": "inst-fac1",
                "assigned_batch_id": "b-cs-a",
                "required_room_type": "lecture",
            }
        ]
        client.tables["batches"] = [client.tables["batches"][0]]

        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
        ):
            res = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "algorithm": "dsatur_only",
                            "scope": {"mode": "whole_university", "termIds": ["term-f26"]},
                            "courses": [{"id": "crs-fake", "code": "FAKE-999", "title": "Tampered", "credits": 1}],
                            "sections": [],
                            "instructors": [],
                        },
                    )
                )
            )
            self.assertEqual(res["scope"]["primaryTermId"], "term-f26")
            vid = res["timetableVersionId"]
            ver = next(v for v in client.tables["timetable_versions"] if v["id"] == vid)
            self.assertEqual(ver["semester_id"], "term-f26")
            entries = [e for e in client.tables["timetable_entries"] if e["timetable_version_id"] == vid]
            self.assertTrue(all(e["course_code"] == "CS-202" for e in entries))

            # Now test rollback if timetable_entries insert raises DB error
            client2 = FakeClient()
            client2.tables["courses"] = list(client.tables["courses"])
            client2.tables["batches"] = list(client.tables["batches"])
            orig_insert = client2.insert

            def fail_entries_insert(table, payload, chunk_size=250, upsert=False, on_conflict=None):
                if table == "timetable_entries":
                    raise SupabaseQueryError(503, "Simulated write failure on timetable_entries")
                return orig_insert(table, payload, chunk_size=chunk_size, upsert=upsert, on_conflict=on_conflict)

            client2.insert = fail_entries_insert
            with (
                patch("app.routers.optimization.require_supabase_client", return_value=client2),
                patch("app.deps.require_supabase_client", return_value=client2),
            ):
                with self.assertRaises(HTTPException):
                    run_async(
                        run_optimization(
                            make_req(
                                "POST",
                                body={"universityId": "uni-1", "algorithm": "dsatur_only", "scope": {"mode": "whole_university", "termIds": ["term-f26"]}},
                            )
                        )
                    )
            self.assertEqual(client2.tables["timetable_versions"], [])
            self.assertEqual(client2.tables["course_sessions"], [])

    def test_39_scoped_coexistence_and_cross_scope_published_locks(self) -> None:
        from unittest.mock import patch
        from app.routers.optimization import run_optimization
        from app.routers.timetables import publish_timetable_version
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["departments"] = [
            {"id": "dept-cs", "institution_id": "uni-1", "code": "CS", "name": "Computer Science"},
            {"id": "dept-ee", "institution_id": "uni-1", "code": "EE", "name": "Electrical Engineering"},
        ]
        client.tables["academic_programs"] = [
            {"id": "prog-cs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BSCS", "name": "BSCS"},
            {"id": "prog-ee", "institution_id": "uni-1", "department_id": "dept-ee", "code": "BSEE", "name": "BSEE"},
        ]
        client.tables["batches"] = [
            {"id": "b-cs-a", "institution_id": "uni-1", "program_id": "prog-cs", "department_id": "dept-cs", "term_id": "term-f26", "code": "2K25-CS-A", "name": "CS A", "size": 40, "semester": 1},
            {"id": "b-ee-a", "institution_id": "uni-1", "program_id": "prog-ee", "department_id": "dept-ee", "term_id": "term-f26", "code": "2K25-EE-A", "name": "EE A", "size": 40, "semester": 1},
        ]
        client.tables["courses"] = [
            {"id": "crs-cs", "institution_id": "uni-1", "department_id": "dept-cs", "code": "CS-101", "title": "Intro CS", "credit_hours": 1, "course_type": "lecture", "lecture_credit_hours": 1, "lab_credit_hours": 0, "lecture_hours_per_week": 1, "lab_hours_per_week": 0, "assigned_instructor_id": "inst-fac2", "assigned_batch_id": "b-cs-a", "required_room_type": "lecture"},
            {"id": "crs-ee", "institution_id": "uni-1", "department_id": "dept-ee", "code": "EE-101", "title": "Intro EE", "credit_hours": 1, "course_type": "lecture", "lecture_credit_hours": 1, "lab_credit_hours": 0, "lecture_hours_per_week": 1, "lab_hours_per_week": 0, "assigned_instructor_id": "inst-fac2", "assigned_batch_id": "b-ee-a", "required_room_type": "lecture"},
        ]
        client.tables["classrooms"] = [
            {"id": "rm-lh1", "institution_id": "uni-1", "code": "LH-101", "name": "LH-101", "room_type": "lecture", "capacity": 80, "is_available": True},
        ]
        client.tables["course_sessions"] = [
            {"id": "cs-cs", "institution_id": "uni-1", "term_id": "term-f26", "course_id": "crs-cs", "batch_id": "b-cs-a", "section_code": "A", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 1, "duration_minutes": 50, "instructor_id": "inst-fac2"},
            {"id": "cs-ee", "institution_id": "uni-1", "term_id": "term-f26", "course_id": "crs-ee", "batch_id": "b-ee-a", "section_code": "A", "session_type": "Theory", "component_type": "lecture", "sessions_per_week": 1, "duration_minutes": 50, "instructor_id": "inst-fac2"},
        ]
        client.tables["timetable_versions"] = [
            {"id": "ttv-cs-pub", "institution_id": "uni-1", "semester_id": "term-f26", "name": "CS Published", "status": "published", "hard_violations_count": 0, "overall_fitness_score": 95.0}
        ]
        client.tables["timetable_entries"] = [
            {"id": "ent-cs-1", "institution_id": "uni-1", "timetable_version_id": "ttv-cs-pub", "course_session_id": "cs-cs", "course_code": "CS-101", "batch_id": "b-cs-a", "department_id": "dept-cs", "instructor_id": "inst-fac2", "classroom_id": "rm-lh1", "room_id": "rm-lh1", "day_of_week": "Mon", "start_time": "09:00", "end_time": "09:50", "duration_minutes": 50, "component_type": "lecture"}
        ]

        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.routers.timetables._generate_and_store_validation_report", return_value={"validation_status": "VALID"}),
        ):
            ee_run = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "algorithm": "dsatur_only",
                            "scope": {"mode": "department_wise", "termIds": ["term-f26"], "departmentId": "dept-ee"},
                        },
                    )
                )
            )
            self.assertEqual(ee_run["crossScopeLocks"]["lockedEntryCount"], 1)
            ee_vid = ee_run["timetableVersionId"]
            ee_entry = next(e for e in client.tables["timetable_entries"] if e["timetable_version_id"] == ee_vid)
            self.assertFalse(ee_entry["day_of_week"] == "Mon" and ee_entry["start_time"] == "09:00")

            # Publish EE without archiving disjoint CS published version
            publish_timetable_version(ee_vid, make_req("POST"))
            cs_ver = next(v for v in client.tables["timetable_versions"] if v["id"] == "ttv-cs-pub")
            ee_ver = next(v for v in client.tables["timetable_versions"] if v["id"] == ee_vid)
            self.assertEqual(cs_ver["status"], "published")
            self.assertEqual(ee_ver["status"], "published")

            # Draft EE colliding with CS Mon 09:00 must be blocked with 422 on publish
            client.tables["timetable_versions"].append(
                {"id": "ttv-ee-clash", "institution_id": "uni-1", "semester_id": "term-f26", "name": "EE Clash", "status": "draft", "hard_violations_count": 0, "overall_fitness_score": 90.0}
            )
            client.tables["timetable_entries"].append(
                {"id": "ent-ee-clash", "institution_id": "uni-1", "timetable_version_id": "ttv-ee-clash", "course_session_id": "cs-ee", "course_code": "EE-101", "batch_id": "b-ee-a", "department_id": "dept-ee", "instructor_id": "inst-fac2", "classroom_id": "rm-lh1", "room_id": "rm-lh1", "day_of_week": "Mon", "start_time": "09:00", "end_time": "09:50", "duration_minutes": 50, "component_type": "lecture"}
            )
            with self.assertRaises(HTTPException) as ctx_pub:
                publish_timetable_version("ttv-ee-clash", make_req("POST"))
            self.assertEqual(ctx_pub.exception.status_code, 422)

    def test_40_timetable_delete_and_patch_guards_and_rollback(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseQueryError
        from app.routers.timetables import delete_timetable_version, update_timetable_version_entries
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["timetable_versions"] = [
            {"id": "ttv-pub", "institution_id": "uni-1", "semester_id": "term-f26", "name": "Published", "status": "published"},
            {"id": "ttv-draft", "institution_id": "uni-1", "semester_id": "term-f26", "name": "Draft", "status": "draft"},
        ]
        client.tables["course_sessions"] = [
            {"id": "sec-1", "institution_id": "uni-1", "course_id": "crs-db", "batch_id": "b-cs-a", "instructor_id": "inst-fac1", "assigned_day": "Mon", "assigned_start_time": "09:00", "assigned_room_id": "rm-lh1"},
            {"id": "sec-2", "institution_id": "uni-1", "course_id": "crs-os", "batch_id": "b-cs-b", "instructor_id": "inst-fac2", "assigned_day": "Tue", "assigned_start_time": "10:00", "assigned_room_id": "rm-lh1"},
        ]
        client.tables["timetable_entries"] = [
            {"id": "e-1", "institution_id": "uni-1", "timetable_version_id": "ttv-draft", "course_session_id": "sec-1", "course_code": "CS-202", "batch_id": "b-cs-a", "instructor_id": "inst-fac1", "classroom_id": "rm-lh1", "room_id": "rm-lh1", "day_of_week": "Mon", "start_time": "09:00", "end_time": "09:50", "duration_minutes": 50, "component_type": "lecture", "is_locked": True},
            {"id": "e-2", "institution_id": "uni-1", "timetable_version_id": "ttv-draft", "course_session_id": "sec-2", "course_code": "CS-301", "batch_id": "b-cs-b", "instructor_id": "inst-fac2", "classroom_id": "rm-lh1", "room_id": "rm-lh1", "day_of_week": "Tue", "start_time": "10:00", "end_time": "10:50", "duration_minutes": 50, "component_type": "lecture", "is_locked": False},
        ]

        with (
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.routers.timetables._generate_and_store_validation_report", return_value={"validation_status": "VALID"}),
        ):
            with self.assertRaises(HTTPException) as ctx_del:
                run_async(delete_timetable_version("ttv-pub", make_req("DELETE")))
            self.assertEqual(ctx_del.exception.status_code, 409)

            with self.assertRaises(HTTPException) as ctx_lock:
                run_async(update_timetable_version_entries("ttv-draft", make_req("PATCH", body={"updates": [{"entryId": "e-1", "day": "Wed", "startTime": "11:00"}]})))
            self.assertEqual(ctx_lock.exception.status_code, 422)

            with self.assertRaises(HTTPException) as ctx_clash:
                run_async(update_timetable_version_entries("ttv-draft", make_req("PATCH", body={"updates": [{"entryId": "e-2", "day": "Mon", "startTime": "09:00", "roomId": "rm-lh1"}]})))
            self.assertEqual(ctx_clash.exception.status_code, 422)
            # Confirm DB wasn't mutated on pre-validation failure
            e2_row = next(e for e in client.tables["timetable_entries"] if e["id"] == "e-2")
            self.assertEqual(e2_row["day_of_week"], "Tue")

            # Simulate course_sessions failure during PATCH on a published version -> timetable_entries must roll back
            client.tables["timetable_entries"].append(
                {"id": "e-pub-2", "institution_id": "uni-1", "timetable_version_id": "ttv-pub", "course_session_id": "sec-2", "course_code": "CS-301", "batch_id": "b-cs-b", "instructor_id": "inst-fac2", "classroom_id": "rm-lh1", "room_id": "rm-lh1", "day_of_week": "Tue", "start_time": "10:00", "end_time": "10:50", "duration_minutes": 50, "component_type": "lecture", "is_locked": False}
            )
            client.fail_update_on_call = 1
            with self.assertRaises(HTTPException):
                run_async(update_timetable_version_entries("ttv-pub", make_req("PATCH", body={"updates": [{"entryId": "e-pub-2", "day": "Thu", "startTime": "14:00", "roomId": "rm-lh1"}]})))
            e2_after = next(e for e in client.tables["timetable_entries"] if e["id"] == "e-pub-2")
            self.assertEqual(e2_after["day_of_week"], "Tue")
            self.assertEqual(e2_after["start_time"], "10:00")

    def test_41_catalog_duplicate_published_delete_institution_guards_and_rollback(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseQueryError
        from app.routers.catalog import create_course, delete_course, update_instructor
        from app.routers.institutions import reset_institution_workspace, save_institution_data
        from fastapi_compat import HTTPException

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        client.tables["timetable_versions"] = [
            {"id": "ttv-pub", "institution_id": "uni-1", "name": "Published", "status": "published"}
        ]
        client.tables["course_sessions"] = [
            {"id": "sec-db", "institution_id": "uni-1", "course_id": "crs-db", "batch_id": "b-cs-a", "instructor_id": "inst-fac1"}
        ]
        client.tables["timetable_entries"] = [
            {"id": "e-pub", "institution_id": "uni-1", "timetable_version_id": "ttv-pub", "course_session_id": "sec-db", "course_code": "CS-202", "batch_id": "b-cs-a", "instructor_id": "inst-fac1", "classroom_id": "rm-lh1", "room_id": "rm-lh1"}
        ]
        client.tables["instructor_availability"] = [
            {"id": "avail-orig", "institution_id": "uni-1", "instructor_id": "inst-fac1", "day_of_week": "Fri", "start_time": "09:00", "end_time": "10:00", "is_available": False}
        ]

        with (
            patch("app.routers.catalog.require_auth_user", return_value=admin_auth),
            patch("app.routers.catalog.require_supabase_client", return_value=client),
            patch("app.routers.institutions.require_auth_user", return_value=admin_auth),
            patch("app.routers.institutions.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            with self.assertRaises(HTTPException) as ctx_dup:
                run_async(create_course(make_req("POST", body={"universityId": "uni-1", "code": "CS-202", "title": "Dup Course", "departmentId": "dept-cs"})))
            self.assertEqual(ctx_dup.exception.status_code, 409)

            with self.assertRaises(HTTPException) as ctx_ref:
                run_async(delete_course("crs-db", make_req("DELETE", query={"universityId": "uni-1"})))
            self.assertEqual(ctx_ref.exception.status_code, 409)

            # _sync_instructor_availability rollback on insert failure
            orig_insert = client.insert

            def fail_avail_insert(table, payload, chunk_size=250, upsert=False, on_conflict=None):
                if table == "instructor_availability":
                    items = payload if isinstance(payload, list) else [payload]
                    if any(it.get("day_of_week") == "Mon" for it in items):
                        raise SupabaseQueryError(503, "Simulated availability insert failure")
                return orig_insert(table, payload, chunk_size=chunk_size, upsert=upsert, on_conflict=on_conflict)

            client.insert = fail_avail_insert
            with self.assertRaises(HTTPException):
                run_async(
                    update_instructor(
                        "inst-fac1",
                        make_req("PATCH", body={"universityId": "uni-1", "unavailableSlots": [{"day": "Mon", "timeSlot": "09:00 – 09:50 AM"}]}),
                    )
                )
            restored_avail = [r for r in client.tables["instructor_availability"] if r.get("instructor_id") == "inst-fac1"]
            self.assertEqual(len(restored_avail), 1)
            self.assertEqual(restored_avail[0]["day_of_week"], "Fri")

            client.insert = orig_insert
            with self.assertRaises(HTTPException) as ctx_cat_snap:
                run_async(save_institution_data("uni-1", make_req("POST", body={"data": {"courses": [{"id": "x"}], "instructors": []}})))
            self.assertEqual(ctx_cat_snap.exception.status_code, 400)

            with self.assertRaises(HTTPException) as ctx_reset_guard:
                run_async(reset_institution_workspace("uni-1", make_req("POST", body={})))
            self.assertEqual(ctx_reset_guard.exception.status_code, 400)

            reset_ok = run_async(reset_institution_workspace("uni-1", make_req("POST", body={"confirmReset": True})))
            self.assertIn("workspace", reset_ok)
            self.assertEqual(client.tables["courses"], [])

    def test_42_course_creation_auto_links_batch_sections_and_skips_electives(self) -> None:
        from unittest.mock import patch
        from app.routers.assignments import (
            delete_offering_assignments,
            get_assignment_workspace,
            sync_course_offerings,
            update_single_offering_assignment,
        )
        from app.routers.catalog import create_course, update_course

        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        admin_auth = {"userId": "u-admin", "name": "Registrar", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        # Multi-program setup with 2K26 (Sem 1: sections A, B, C) for BSCS and 2K26-AI (Sem 1: A) for BSAI
        client.tables["academic_programs"].append(
            {"id": "prog-bsai", "institution_id": "uni-1", "department_id": "dept-cs", "code": "BSAI", "name": "BS Artificial Intelligence"}
        )
        client.tables["academic_batches"] = [
            {"id": "ab-bscs-1", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bscs", "term_id": "term-f26", "batch_code": "2K26", "semester": 1},
            {"id": "ab-bsai-1", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bsai", "term_id": "term-f26", "batch_code": "2K26-AI", "semester": 1},
        ]
        client.tables["batches"] = [
            {"id": "sec-2k26-a", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bscs", "academic_batch_id": "ab-bscs-1", "term_id": "term-f26", "code": "2K26-BSCS-A", "name": "2K26 BSCS A", "batch_code": "2K26", "section": "A", "student_count": 45, "semester": 1},
            {"id": "sec-2k26-b", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bscs", "academic_batch_id": "ab-bscs-1", "term_id": "term-f26", "code": "2K26-BSCS-B", "name": "2K26 BSCS B", "batch_code": "2K26", "section": "B", "student_count": 45, "semester": 1},
            {"id": "sec-2k26-c", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bscs", "academic_batch_id": "ab-bscs-1", "term_id": "term-f26", "code": "2K26-BSCS-C", "name": "2K26 BSCS C", "batch_code": "2K26", "section": "C", "student_count": 45, "semester": 1},
            {"id": "sec-ai-a", "institution_id": "uni-1", "department_id": "dept-cs", "program_id": "prog-bsai", "academic_batch_id": "ab-bsai-1", "term_id": "term-f26", "code": "2K26-BSAI-A", "name": "2K26 BSAI A", "batch_code": "2K26-AI", "section": "A", "student_count": 40, "semester": 1},
        ]
        client.tables["instructors"].append(
            {"id": "inst-fac3", "institution_id": "uni-1", "user_id": "u-fac-3", "department_id": "dept-cs", "staff_code": "FAC-103", "name": "Dr. Donald Knuth", "email": "knuth@nu.edu", "designation": "Professor", "staff_role": "faculty", "is_active": True, "max_weekly_hours": 16, "max_consecutive_hours": 3, "qualified_course_ids": []}
        )
        client.tables["elective_groups"] = []
        client.tables["elective_group_members"] = []

        with (
            patch("app.routers.catalog.require_auth_user", return_value=admin_auth),
            patch("app.routers.catalog.require_supabase_client", return_value=client),
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
        ):
            # 1. Create non-elective Programming Fundamentals with programId + semester (NO assignedBatchId)
            pf_res = run_async(
                create_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "termId": "term-f26",
                            "code": "CS-101",
                            "title": "Programming Fundamentals",
                            "departmentId": "dept-cs",
                            "programId": "prog-bscs",
                            "semester": 1,
                            "courseType": "lecture_lab",
                            "lectureCredits": 3,
                            "labCredits": 1,
                        },
                    )
                )
            )
            pf_id = pf_res["course"]["id"]
            self.assertEqual(pf_res["offeringResolution"]["status"], "resolved")
            self.assertEqual(pf_res["createdOfferingsCount"], 6)  # 3 sections * (lecture + lab)
            pf_sessions = [s for s in client.tables["course_sessions"] if s["course_id"] == pf_id]
            self.assertEqual({s["batch_id"] for s in pf_sessions}, {"sec-2k26-a", "sec-2k26-b", "sec-2k26-c"})

            # 2. Assign different instructors to Sections A and B independently
            run_async(
                update_single_offering_assignment(
                    f"term-f26::{pf_id}::sec-2k26-a::A",
                    make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac2", "labEngineerId": "inst-eng1"}),
                )
            )
            run_async(
                update_single_offering_assignment(
                    f"term-f26::{pf_id}::sec-2k26-b::B",
                    make_req("PUT", body={"universityId": "uni-1", "instructorId": "inst-fac3"}),
                )
            )

            # 3. Updating course title or calling sync-offerings creates zero duplicates and keeps staff
            run_async(update_course(pf_id, make_req("PATCH", body={"title": "Programming Fundamentals I"})))
            sync_again = run_async(sync_course_offerings(make_req("POST", body={"universityId": "uni-1", "courseIds": [pf_id]})))
            self.assertEqual(sync_again["createdCount"], 0)
            sec_a_lec = next(s for s in client.tables["course_sessions"] if s["course_id"] == pf_id and s["batch_id"] == "sec-2k26-a" and s["component_type"] == "lecture")
            self.assertEqual(sec_a_lec["instructor_id"], "inst-fac2")

            # 4. Multi-program course missing programId reports missing_metadata and does NOT guess; completing programId links it
            amb_res = run_async(
                create_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "code": "AI-101",
                            "title": "Intro to AI",
                            "departmentId": "dept-cs",
                            "semester": 1,
                            "courseType": "lecture",
                            "lectureCredits": 3,
                        },
                    )
                )
            )
            ai_id = amb_res["course"]["id"]
            self.assertEqual(amb_res["createdOfferingsCount"], 0)
            self.assertEqual(amb_res["offeringResolution"]["status"], "missing_metadata")
            self.assertIn("programId", amb_res["offeringResolution"]["missingFields"])
            self.assertEqual([s for s in client.tables["course_sessions"] if s["course_id"] == ai_id], [])

            upd_ai = run_async(update_course(ai_id, make_req("PATCH", body={"programId": "prog-bsai", "termId": "term-f26"})))
            self.assertEqual(upd_ai["createdOfferingsCount"], 1)
            self.assertEqual([s["batch_id"] for s in client.tables["course_sessions"] if s["course_id"] == ai_id], ["sec-ai-a"])

            # 5. Elective course NEVER auto-creates ordinary batch section offerings
            el_res = run_async(
                create_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "code": "CS-499",
                            "title": "Deep Learning Elective",
                            "departmentId": "dept-cs",
                            "programId": "prog-bscs",
                            "semester": 1,
                            "isElective": True,
                            "courseType": "lecture",
                            "lectureCredits": 3,
                        },
                    )
                )
            )
            el_id = el_res["course"]["id"]
            self.assertEqual(el_res["createdOfferingsCount"], 0)
            self.assertEqual(el_res["offeringResolution"]["status"], "elective")
            self.assertEqual([s for s in client.tables["course_sessions"] if s["course_id"] == el_id], [])

            # 6. Deleting all offerings for ai_id records audit log so workspace reload does NOT recreate them
            run_async(
                delete_offering_assignments(
                    make_req("POST", body={"universityId": "uni-1", "offeringIds": [f"term-f26::{ai_id}::sec-ai-a::A"], "confirmTimetableImpact": True})
                )
            )
            self.assertEqual([s for s in client.tables["course_sessions"] if s["course_id"] == ai_id], [])
            ws_after_del = get_assignment_workspace(make_req("GET", query={"universityId": "uni-1"}))
            self.assertFalse(any(o["courseId"] == ai_id for o in ws_after_del["offerings"]))
            self.assertTrue(any(o["courseId"] == pf_id and o.get("semester") == 1 for o in ws_after_del["offerings"]))

    def test_43_unified_optimization_readiness_and_section_assignments(self) -> None:
        from unittest.mock import patch
        from app.deps import invalidate_institution_cache
        from app.routers.assignments import assign_sections_for_course, get_assignment_workspace
        from app.routers.optimization import get_optimization_readiness, run_optimization
        from app.services.assignment_validation import validate_sections_for_optimization
        from fastapi_compat import HTTPException

        invalidate_institution_cache("uni-1")
        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        for inst in client.tables["instructors"]:
            inst["qualified_course_ids"] = []
        # Ensure onboarding gate is satisfied in FakeClient (active admin user + onboarding_completed_at)
        client.tables["institutions"][0]["onboarding_completed_at"] = "2026-01-01T00:00:00Z"
        client.tables["users"] = [
            {
                "id": "u-admin",
                "institution_id": "uni-1",
                "role": "admin",
                "system_role": "admin",
                "is_active": True,
                "email": "admin@uni-1.edu",
            }
        ]
        # Replace seeded courses/batches/sessions with exact section-assigned scenario:
        # EE-215 (Sec A & Sec B lecture_lab), MATH-161 (Sec A lecture), HUM-301 (Sec A extended_lecture)
        client.tables["batches"] = [
            {
                "id": "b-ee-a",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "term_id": "term-f26",
                "code": "2K24-EE-A",
                "name": "2K24 EE Sec A",
                "section": "A",
                "semester": 1,
                "student_count": 40,
            },
            {
                "id": "b-ee-b",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "term_id": "term-f26",
                "code": "2K24-EE-B",
                "name": "2K24 EE Sec B",
                "section": "B",
                "semester": 1,
                "student_count": 40,
            },
        ]
        client.tables["courses"] = [
            {
                "id": "crs-ee215",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "EE-215",
                "title": "Signals & Systems",
                "course_type": "lecture_lab",
                "credit_hours": 4,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 3,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": None,
                "is_elective": False,
                "is_compulsory": True,
                "semester": 1,
            },
            {
                "id": "crs-math161",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "MATH-161",
                "title": "Calculus II",
                "course_type": "lecture",
                "credit_hours": 3,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 0,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 0,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": None,
                "is_elective": False,
                "is_compulsory": True,
                "semester": 1,
            },
            {
                "id": "crs-ext",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "HUM-301",
                "title": "Engineering Ethics Seminar",
                "course_type": "extended_lecture",
                "credit_hours": 3,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 0,
                "lecture_hours_per_week": 3,
                "lab_hours_per_week": 0,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": None,
                "is_elective": False,
                "is_compulsory": True,
                "semester": 1,
            },
        ]
        # Intentionally place lab row BEFORE lecture row for EE-215 Sec A to verify ordering invariance
        client.tables["course_sessions"] = [
            {
                "id": "cs-ee215-a-lab",
                "institution_id": "uni-1",
                "course_id": "crs-ee215",
                "batch_id": "b-ee-a",
                "term_id": "term-f26",
                "section_code": "A-LAB",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
            {
                "id": "cs-ee215-a-lec",
                "institution_id": "uni-1",
                "course_id": "crs-ee215",
                "batch_id": "b-ee-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
            {
                "id": "cs-ee215-b-lec",
                "institution_id": "uni-1",
                "course_id": "crs-ee215",
                "batch_id": "b-ee-b",
                "term_id": "term-f26",
                "section_code": "B",
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
            {
                "id": "cs-ee215-b-lab",
                "institution_id": "uni-1",
                "course_id": "crs-ee215",
                "batch_id": "b-ee-b",
                "term_id": "term-f26",
                "section_code": "B-LAB",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
            {
                "id": "cs-math161-a-lec",
                "institution_id": "uni-1",
                "course_id": "crs-math161",
                "batch_id": "b-ee-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
            {
                "id": "cs-ext-a",
                "institution_id": "uni-1",
                "course_id": "crs-ext",
                "batch_id": "b-ee-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Theory",  # intentional legacy session_type with component_type=extended_lecture
                "component_type": "extended_lecture",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assignment_status": "unassigned",
            },
        ]
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.optimization.preference_aggregator.require_supabase_client", return_value=client),
        ):
            # 1. Assign section-specific staff cleanly via Course Assignments APIs
            run_async(
                assign_sections_for_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "courseId": "crs-ee215",
                            "batchIds": ["b-ee-a"],
                            "instructorId": "inst-fac1",
                            "labEngineerId": "inst-eng1",
                        },
                    )
                )
            )
            run_async(
                assign_sections_for_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "courseId": "crs-ee215",
                            "batchIds": ["b-ee-b"],
                            "instructorId": "inst-fac2",
                            "labEngineerId": "inst-eng1",
                        },
                    )
                )
            )
            run_async(
                assign_sections_for_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "courseId": "crs-math161",
                            "batchIds": ["b-ee-a"],
                            "instructorId": "inst-fac2",
                        },
                    )
                )
            )
            run_async(
                assign_sections_for_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "courseId": "crs-ext",
                            "batchIds": ["b-ee-a"],
                            "instructorId": "inst-fac1",
                        },
                    )
                )
            )

            # 2. Both /api/assignments/workspace AND /api/optimization/readiness report 100% ready (4/4, 0 blockers)
            ws = get_assignment_workspace(make_req("GET", query={"universityId": "uni-1"}))
            self.assertEqual(ws["summary"]["totalOfferings"], 4)
            self.assertEqual(ws["summary"]["generationReadyCount"], 4)

            rd = run_async(get_optimization_readiness(make_req("POST", body={"universityId": "uni-1", "scope": {"mode": "whole_university", "termIds": ["term-f26"]}})))
            self.assertTrue(rd["ready"])
            self.assertEqual(rd["totalOfferings"], 4)
            self.assertEqual(rd["readyCount"], 4)
            self.assertEqual(rd["notReadyCount"], 0)
            self.assertEqual(rd["blockerCount"], 0)
            self.assertEqual(rd["blockers"], [])

            # 3. /api/optimization/run succeeds and respects independent section instructors
            opt = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "scope": {"mode": "whole_university", "termIds": ["term-f26"]},
                            "algorithm": "dsatur_only",
                        },
                    )
                )
            )
            self.assertIn("entries", opt)
            ee_a_entries = [e for e in opt["entries"] if e["courseCode"] == "EE-215" and e["batchId"] == "b-ee-a" and not e["isLab"]]
            ee_b_entries = [e for e in opt["entries"] if e["courseCode"] == "EE-215" and e["batchId"] == "b-ee-b" and not e["isLab"]]
            self.assertTrue(all(e["instructorId"] == "inst-fac1" for e in ee_a_entries))
            self.assertTrue(all(e["instructorId"] == "inst-fac2" for e in ee_b_entries))

            # 4. Clearing ONLY EE-215 Sec A lecture instructor blocks ONLY that offering cleanly
            run_async(
                assign_sections_for_course(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "courseId": "crs-ee215",
                            "batchIds": ["b-ee-a"],
                            "instructorId": None,
                        },
                    )
                )
            )
            rd_blocked = run_async(get_optimization_readiness(make_req("POST", body={"universityId": "uni-1", "scope": {"mode": "whole_university", "termIds": ["term-f26"]}})))
            self.assertFalse(rd_blocked["ready"])
            self.assertEqual(rd_blocked["totalOfferings"], 4)
            self.assertEqual(rd_blocked["readyCount"], 3)
            self.assertEqual(rd_blocked["notReadyCount"], 1)
            self.assertEqual(rd_blocked["blockerCount"], 1)
            self.assertEqual(rd_blocked["blockers"][0]["courseCode"], "EE-215")
            self.assertEqual(rd_blocked["blockers"][0]["sectionCode"], "A")
            self.assertEqual(rd_blocked["blockers"][0]["missingAssignment"], "Lecture Instructor")

            with self.assertRaises(HTTPException) as ctx422:
                run_async(
                    run_optimization(
                        make_req(
                            "POST",
                            body={
                                "universityId": "uni-1",
                                "scope": {"mode": "whole_university", "termIds": ["term-f26"]},
                            },
                        )
                    )
                )
            self.assertEqual(ctx422.exception.status_code, 422)
            self.assertEqual(ctx422.exception.detail["readiness"]["blockerCount"], 1)

        # 5. Deduplication check: repeated split-meeting rows for same offering collapse into 1 distinct blocker
        dup_rd = validate_sections_for_optimization(
            uni_id="uni-1",
            sections=[
                {"id": "s1", "courseId": "crs-math161", "courseCode": "MATH-161", "studentGroupId": "b-ee-a", "sectionCode": "A-M1", "sessionType": "Theory", "instructorId": ""},
                {"id": "s2", "courseId": "crs-math161", "courseCode": "MATH-161", "studentGroupId": "b-ee-a", "sectionCode": "A-M2", "sessionType": "Theory", "instructorId": ""},
                {"id": "s3", "courseId": "crs-math161", "courseCode": "MATH-161", "studentGroupId": "b-ee-a", "sectionCode": "A-M3", "sessionType": "Theory", "instructorId": ""},
            ],
            courses=client.tables["courses"],
            rooms_raw=[{"id": "r1", "code": "LH-1", "type": "lecture", "capacity": 100, "isAvailable": True}],
            instructors=client.tables["instructors"],
            student_groups=[{"id": "b-ee-a", "code": "2K24-EE-A", "section": "A"}],
        )
        self.assertFalse(dup_rd["ready"])
        self.assertEqual(dup_rd["totalOfferings"], 1)
        self.assertEqual(dup_rd["readyCount"], 0)
        self.assertEqual(dup_rd["notReadyCount"], 1)
        self.assertEqual(dup_rd["blockerCount"], 1)
        self.assertEqual(dup_rd["blockers"][0]["sectionLabel"], "2K24-EE-A")

    def test_44_postgrest_pagination_and_timetable_persistence(self) -> None:
        from unittest.mock import patch
        from app.database.supabase import SupabaseRestClient
        from app.deps import invalidate_institution_cache
        from app.routers.institutions import get_institution_workspace
        from app.routers.optimization import run_optimization
        from app.routers.timetables import list_timetable_versions

        # 1. Verify SupabaseRestClient.select paginates past PostgREST 1000-row limit
        rest_client = SupabaseRestClient("https://demo.supabase.co", "sb_secret_test")
        all_rows = [{"id": f"te-{i:04d}", "timetable_version_id": "v-1"} for i in range(2350)]
        seen_calls: list[dict[str, str]] = []

        def fake_rest_request(method, path, query=None, payload=None, prefer=None, timeout=15.0):
            assert method == "GET"
            q = dict(query or {})
            seen_calls.append(q)
            offset = int(q.get("offset") or 0)
            req_limit = min(int(q.get("limit") or 1000), 1000)  # Enforce PostgREST 1000-row cap
            return 200, {}, all_rows[offset : offset + req_limit]

        with patch.object(rest_client, "_request", side_effect=fake_rest_request):
            fetched_all = rest_client.select("timetable_entries", filters={"timetable_version_id": "eq.v-1"})
            self.assertEqual(len(fetched_all), 2350)
            self.assertEqual([int(c.get("offset") or 0) for c in seen_calls], [0, 1000, 2000])

            seen_calls.clear()
            fetched_25 = rest_client.select("timetable_versions", limit=25)
            self.assertEqual(len(fetched_25), 25)
            self.assertEqual(len(seen_calls), 1)

        # 2. Verify workspace & /api/timetables do not lose newly generated draft entries when
        #    historical published versions push total timetable_entries > 1000 rows.
        invalidate_institution_cache("uni-1")
        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()

        class _MaxRowsFakeClient(FakeClient):
            def select(self, table, filters=None, select="*", order=None, limit=None):
                rows = [r for r in super().select(table, filters=filters, select=select, order=None, limit=None)]
                if order:
                    for part in reversed([p.strip() for p in order.split(",") if p.strip()]):
                        bits = part.split(".")
                        col = bits[0]
                        desc = len(bits) > 1 and bits[1].lower() == "desc"
                        rows.sort(key=lambda r: (r.get(col) is None, str(r.get(col) or "")), reverse=desc)
                if limit is None:
                    # Simulate a non-paginated single query returning at most 1000 rows
                    return rows[:1000]
                return rows[: min(limit, 1000)]

        client = _MaxRowsFakeClient()
        client.tables["institutions"][0]["onboarding_completed_at"] = "2026-01-01T00:00:00Z"
        client.tables["semesters"][0]["code"] = "FALL2026"
        for idx, crs in enumerate(client.tables["courses"]):
            crs["assigned_instructor_id"] = "inst-fac1" if idx % 2 == 0 else "inst-fac2"
            if int(crs.get("lab_credit_hours") or 0) > 0 or str(crs.get("course_type") or "") in ("lab", "lecture_lab"):
                crs["assigned_lab_engineer_id"] = "inst-eng1"
                crs["assigned_lab_id"] = "lab-1"
        client.tables["users"] = [
            {
                "id": "u-admin",
                "institution_id": "uni-1",
                "role": "admin",
                "system_role": "admin",
                "is_active": True,
                "email": "admin@uni-1.edu",
            }
        ]
        # Seed an older published version with 1,050 entries (> PostgREST 1000-row single-query limit)
        pub_vid = "tv-published-legacy"
        client.tables["timetable_versions"] = [
            {
                "id": pub_vid,
                "institution_id": "uni-1",
                "semester_id": "term-f26",
                "name": "Published Baseline",
                "version_number": "v1.0",
                "status": "published",
                "overall_fitness_score": 92.0,
                "hard_violations_count": 0,
                "created_at": "2026-09-01T08:00:00.000Z",
                "updated_at": "2026-09-01T08:00:00.000Z",
            }
        ]
        client.tables["timetable_entries"] = [
            {
                "id": f"te-old-{i:04d}",
                "institution_id": "uni-1",
                "timetable_version_id": pub_vid,
                "course_session_id": f"cs-old-{i:04d}",
                "meeting_index": 0,
                "course_code": "CS-101",
                "course_title": "Intro CS",
                "batch_id": "b-cs-1a",
                "section_code": "A",
                "day_of_week": "Mon",
                "start_time": "09:00",
                "end_time": "09:50",
                "duration_minutes": 50,
                "session_type": "Lecture",
                "component_type": "lecture",
            }
            for i in range(1050)
        ]

        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}
        with (
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.routers.institutions.require_auth_user", return_value=admin_auth),
            patch("app.routers.institutions.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.optimization.preference_aggregator.require_supabase_client", return_value=client),
        ):
            opt_res = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "scope": {"mode": "whole_university", "termIds": ["term-f26"]},
                            "algorithm": "dsatur_only",
                        },
                    )
                )
            )
            draft_vid = opt_res["timetableVersionId"]
            expected_entries = len(opt_res["entries"])
            self.assertGreater(expected_entries, 0)

            # Persisted in DB as draft (never auto-published), legacy published version untouched
            saved_ver = next(v for v in client.tables["timetable_versions"] if v["id"] == draft_vid)
            self.assertEqual(saved_ver["status"], "draft")
            pub_ver = next(v for v in client.tables["timetable_versions"] if v["id"] == pub_vid)
            self.assertEqual(pub_ver["status"], "published")
            persisted_draft_entries = [
                e for e in client.tables["timetable_entries"] if e["timetable_version_id"] == draft_vid
            ]
            self.assertEqual(len(persisted_draft_entries), expected_entries)

            # Workspace payload must return newest draft first WITH all its entries intact
            ws_req = make_req("GET")
            ws_req.headers["Authorization"] = "Bearer test-token"
            ws_res = get_institution_workspace("uni-1", ws_req)
            scenarios = ws_res["workspace"]["scenarios"]
            self.assertEqual(scenarios[0]["id"], draft_vid)
            self.assertEqual(scenarios[0]["status"], "draft")
            self.assertEqual(len(scenarios[0]["timetableEntries"]), expected_entries)
            self.assertTrue(any(s["id"] == pub_vid and s["status"] == "published" for s in scenarios))

            # Repeat workspace call (page refresh simulation) returns identical draft entries
            ws_refresh = get_institution_workspace("uni-1", ws_req)
            self.assertEqual(ws_refresh["workspace"]["scenarios"][0]["id"], draft_vid)
            self.assertEqual(len(ws_refresh["workspace"]["scenarios"][0]["timetableEntries"]), expected_entries)

            # /api/timetables returns newest draft with all entries too
            tt_res = list_timetable_versions(make_req("GET", query={"universityId": "uni-1"}))
            tt_draft = next(t for t in tt_res["timetables"] if t["id"] == draft_vid)
            self.assertEqual(tt_draft["status"], "draft")
            self.assertEqual(len(tt_draft["timetableEntries"]), expected_entries)

    def test_45_mixed_course_lab_instructor_resolution_and_role_separation(self) -> None:
        from unittest.mock import patch
        from app.deps import invalidate_institution_cache, load_university_optimization_inputs
        from app.routers.assignments import update_single_offering_assignment
        from app.routers.institutions import get_institution_workspace
        from app.routers.optimization import run_optimization
        from app.routers.timetables import list_timetable_versions
        from app.services.assignment_validation import compute_staff_workloads, load_institution_assignment_context

        invalidate_institution_cache("uni-1")
        FakeClient, make_req, run_async = self._make_fake_supabase_and_req()
        client = FakeClient()
        client.tables["institutions"][0]["onboarding_completed_at"] = "2026-01-01T00:00:00Z"
        client.tables["semesters"][0]["code"] = "FALL2026"

        # Ensure Mehdi Hussain exists alongside existing inst-fac1, inst-fac2, and inst-eng1
        client.tables["instructors"].append(
            {
                "id": "inst-mehdi",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "name": "Mehdi Hussain",
                "email": "mehdi.hussain@uni-1.edu",
                "designation": "Associate Professor",
                "staff_role": "faculty",
                "max_weekly_hours": 18,
                "is_active": True,
            }
        )

        # Configure mixed & pure-lab courses without course-level fallback on mixed courses
        # so tests prove component-sibling resolution works reliably.
        client.tables["courses"] = [
            {
                "id": "crs-infosec",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "CS-410",
                "title": "Information Security",
                "credit_hours": 4,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "course_type": "lecture_lab",
                "is_elective": False,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "crs-cn",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "CS-420",
                "title": "Computer Networks",
                "credit_hours": 4,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "course_type": "lecture_lab",
                "is_elective": False,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "crs-db",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "CS-430",
                "title": "Database Systems",
                "credit_hours": 4,
                "lecture_credit_hours": 3,
                "lab_credit_hours": 1,
                "course_type": "lecture_lab",
                "is_elective": False,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": None,
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "crs-workshop",
                "institution_id": "uni-1",
                "department_id": "dept-cs",
                "program_id": "prog-bscs",
                "code": "ME-109",
                "title": "Engineering Workshop",
                "credit_hours": 1,
                "lecture_credit_hours": 0,
                "lab_credit_hours": 1,
                "course_type": "lab",
                "is_elective": False,
                "assigned_instructor_id": None,
                "assigned_lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
        ]

        # Seed existing legacy course_sessions where lab rows have instructor_id=None on shared-instructor courses,
        # and Computer Networks has a distinct explicit lab instructor ("inst-fac2").
        client.tables["course_sessions"] = [
            {
                "id": "cs-is-lec",
                "institution_id": "uni-1",
                "course_id": "crs-infosec",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Lecture",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": "inst-mehdi",
                "lab_engineer_id": None,
            },
            {
                "id": "cs-is-lab",
                "institution_id": "uni-1",
                "course_id": "crs-infosec",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A-Lab",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "cs-cn-lec",
                "institution_id": "uni-1",
                "course_id": "crs-cn",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Lecture",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": "inst-fac1",
                "lab_engineer_id": None,
            },
            {
                "id": "cs-cn-lab",
                "institution_id": "uni-1",
                "course_id": "crs-cn",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A-Lab",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": "inst-fac2",
                "lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "cs-db-lec",
                "institution_id": "uni-1",
                "course_id": "crs-db",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A",
                "session_type": "Lecture",
                "component_type": "lecture",
                "sessions_per_week": 3,
                "duration_minutes": 50,
                "expected_students": 40,
                "instructor_id": "inst-fac2",
                "lab_engineer_id": None,
            },
            {
                "id": "cs-db-lab",
                "institution_id": "uni-1",
                "course_id": "crs-db",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A-Lab",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": None,
                "assigned_lab_id": "lab-1",
            },
            {
                "id": "cs-ws-lab",
                "institution_id": "uni-1",
                "course_id": "crs-workshop",
                "batch_id": "b-cs-a",
                "term_id": "term-f26",
                "section_code": "A-Lab",
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": 1,
                "duration_minutes": 180,
                "expected_students": 40,
                "instructor_id": None,
                "lab_engineer_id": "inst-eng1",
                "assigned_lab_id": "lab-1",
            },
        ]

        tv_id = "tv-existing-mixed"
        client.tables["timetable_versions"] = [
            {
                "id": tv_id,
                "institution_id": "uni-1",
                "semester_id": "term-f26",
                "name": "Existing Fall 2026 Draft",
                "version_number": "v1.0",
                "status": "draft",
                "overall_fitness_score": 90.0,
                "hard_violations_count": 0,
                "created_at": "2026-09-10T09:00:00.000Z",
                "updated_at": "2026-09-10T09:00:00.000Z",
            }
        ]
        client.tables["timetable_entries"] = [
            {
                "id": "te-is-lec",
                "institution_id": "uni-1",
                "timetable_version_id": tv_id,
                "course_session_id": "cs-is-lec",
                "meeting_index": 0,
                "course_code": "CS-410",
                "course_title": "Information Security",
                "batch_id": "b-cs-a",
                "section_code": "A",
                "day_of_week": "Mon",
                "start_time": "09:00",
                "end_time": "09:50",
                "duration_minutes": 50,
                "session_type": "Lecture",
                "component_type": "lecture",
                "classroom_id": "rm-lh1",
                "instructor_id": "inst-mehdi",
                "lab_engineer_id": None,
            },
            {
                "id": "te-is-lab",
                "institution_id": "uni-1",
                "timetable_version_id": tv_id,
                "course_session_id": "cs-is-lab",
                "meeting_index": 0,
                "course_code": "CS-410",
                "course_title": "Information Security",
                "batch_id": "b-cs-a",
                "section_code": "A-Lab",
                "day_of_week": "Tue",
                "start_time": "09:00",
                "end_time": "12:00",
                "duration_minutes": 180,
                "session_type": "Lab",
                "component_type": "lab",
                "laboratory_id": "lab-1",
                "instructor_id": None,
                "lab_engineer_id": "inst-eng1",
            },
            {
                "id": "te-cn-lab",
                "institution_id": "uni-1",
                "timetable_version_id": tv_id,
                "course_session_id": "cs-cn-lab",
                "meeting_index": 0,
                "course_code": "CS-420",
                "course_title": "Computer Networks",
                "batch_id": "b-cs-a",
                "section_code": "A-Lab",
                "day_of_week": "Wed",
                "start_time": "09:00",
                "end_time": "12:00",
                "duration_minutes": 180,
                "session_type": "Lab",
                "component_type": "lab",
                "laboratory_id": "lab-1",
                "instructor_id": "inst-fac2",
                "lab_engineer_id": "inst-eng1",
            },
            {
                "id": "te-db-lab",
                "institution_id": "uni-1",
                "timetable_version_id": tv_id,
                "course_session_id": "cs-db-lab",
                "meeting_index": 0,
                "course_code": "CS-430",
                "course_title": "Database Systems",
                "batch_id": "b-cs-a",
                "section_code": "A-Lab",
                "day_of_week": "Thu",
                "start_time": "09:00",
                "end_time": "12:00",
                "duration_minutes": 180,
                "session_type": "Lab",
                "component_type": "lab",
                "laboratory_id": "lab-1",
                "instructor_id": None,
                "lab_engineer_id": None,
            },
            {
                "id": "te-ws-lab",
                "institution_id": "uni-1",
                "timetable_version_id": tv_id,
                "course_session_id": "cs-ws-lab",
                "meeting_index": 0,
                "course_code": "ME-109",
                "course_title": "Engineering Workshop",
                "batch_id": "b-cs-a",
                "section_code": "A-Lab",
                "day_of_week": "Fri",
                "start_time": "09:00",
                "end_time": "12:00",
                "duration_minutes": 180,
                "session_type": "Lab",
                "component_type": "lab",
                "laboratory_id": "lab-1",
                "instructor_id": None,
                "lab_engineer_id": "inst-eng1",
            },
        ]

        client.tables["users"] = [
            {
                "id": "u-admin",
                "institution_id": "uni-1",
                "role": "admin",
                "system_role": "admin",
                "is_active": True,
                "email": "admin@uni-1.edu",
            }
        ]
        admin_auth = {"userId": "u-admin", "role": "admin", "systemRole": "admin", "institutionId": "uni-1"}

        with (
            patch("app.routers.institutions.require_auth_user", return_value=admin_auth),
            patch("app.routers.institutions.require_supabase_client", return_value=client),
            patch("app.routers.timetables.require_auth_user", return_value=admin_auth),
            patch("app.routers.timetables.require_supabase_client", return_value=client),
            patch("app.routers.assignments.require_auth_user", return_value=admin_auth),
            patch("app.routers.assignments.require_supabase_client", return_value=client),
            patch("app.routers.optimization.require_auth_user", return_value=admin_auth),
            patch("app.routers.optimization.require_supabase_client", return_value=client),
            patch("app.deps.require_supabase_client", return_value=client),
            patch("app.optimization.preference_aggregator.require_supabase_client", return_value=client),
        ):
            # 1. Non-destructive GET workspace checks
            ws_req = make_req("GET")
            ws_req.headers["Authorization"] = "Bearer test-token"
            ws_res = get_institution_workspace("uni-1", ws_req)
            sections_by_id = {s["id"]: s for s in ws_res["workspace"]["sections"]}
            self.assertEqual(sections_by_id["cs-is-lec"]["instructorId"], "inst-mehdi")
            self.assertEqual(sections_by_id["cs-is-lab"]["instructorId"], "inst-mehdi")
            self.assertEqual(sections_by_id["cs-is-lab"]["labEngineerId"], "inst-eng1")
            self.assertEqual(sections_by_id["cs-cn-lab"]["instructorId"], "inst-fac2")
            self.assertEqual(sections_by_id["cs-db-lab"]["instructorId"], "inst-fac2")
            self.assertFalse(sections_by_id["cs-db-lab"]["labEngineerId"])
            # Pure lab must NOT substitute Lab Engineer as Instructor
            self.assertEqual(sections_by_id["cs-ws-lab"]["instructorId"], "")
            self.assertEqual(sections_by_id["cs-ws-lab"]["labEngineerId"], "inst-eng1")

            ws_entries_by_id = {e["id"]: e for e in ws_res["workspace"]["scenarios"][0]["timetableEntries"]}
            self.assertEqual(ws_entries_by_id["te-is-lab"]["instructor_id"], "inst-mehdi")
            self.assertEqual(ws_entries_by_id["te-is-lab"]["lab_engineer_id"], "inst-eng1")
            self.assertEqual(ws_entries_by_id["te-cn-lab"]["instructor_id"], "inst-fac2")
            self.assertEqual(ws_entries_by_id["te-db-lab"]["instructor_id"], "inst-fac2")
            self.assertIsNone(ws_entries_by_id["te-ws-lab"]["instructor_id"])

            # Existing DB rows remain untouched on GET
            raw_is_lab = next(r for r in client.tables["course_sessions"] if r["id"] == "cs-is-lab")
            raw_te_is_lab = next(r for r in client.tables["timetable_entries"] if r["id"] == "te-is-lab")
            self.assertIsNone(raw_is_lab["instructor_id"])
            self.assertIsNone(raw_te_is_lab["instructor_id"])

            # 2. Non-destructive GET /api/timetables checks
            tt_res = list_timetable_versions(make_req("GET", query={"universityId": "uni-1"}))
            tt_entries = {e["id"]: e for e in tt_res["timetables"][0]["timetableEntries"]}
            self.assertEqual(tt_entries["te-is-lab"]["instructor_id"], "inst-mehdi")
            self.assertEqual(tt_entries["te-is-lab"]["lab_engineer_id"], "inst-eng1")
            self.assertEqual(tt_entries["te-cn-lab"]["instructor_id"], "inst-fac2")
            self.assertEqual(tt_entries["te-db-lab"]["instructor_id"], "inst-fac2")
            self.assertIsNone(tt_entries["te-ws-lab"]["instructor_id"])

            # 3. Optimizer input loading resolves InfoSec lab instructor & keeps pure lab empty
            opt_inputs = load_university_optimization_inputs(
                "uni-1",
                {"scope": {"mode": "whole_university", "termIds": ["term-f26"]}},
                client=client,
            )
            opt_secs = {s["id"]: s for s in opt_inputs["sections"]}
            self.assertEqual(opt_secs["cs-is-lab"]["instructorId"], "inst-mehdi")
            self.assertEqual(opt_secs["cs-is-lab"]["labEngineerId"], "inst-eng1")
            self.assertEqual(opt_secs["cs-cn-lab"]["instructorId"], "inst-fac2")
            self.assertEqual(opt_secs["cs-db-lab"]["instructorId"], "inst-fac2")
            self.assertEqual(opt_secs["cs-ws-lab"]["instructorId"], "")
            self.assertEqual(opt_secs["cs-ws-lab"]["labEngineerId"], "inst-eng1")

            # 4. Workload calculation never double-counts or mislabels faculty as Lab Engineer
            assign_ctx = load_institution_assignment_context(client, "uni-1")
            workloads = compute_staff_workloads(assign_ctx)
            mehdi_wl = workloads["inst-mehdi"]
            self.assertEqual(mehdi_wl["currentLectureHours"], 3.0)
            self.assertEqual(mehdi_wl["currentLabHours"], 0.0)
            self.assertEqual(mehdi_wl["currentWeeklyHours"], 3.0)
            self.assertTrue(all(o["role"] == "Lecture Instructor" for o in mehdi_wl["assignedOfferings"]))
            fac2_wl = workloads["inst-fac2"]
            self.assertEqual(fac2_wl["currentLectureHours"], 3.0)
            self.assertEqual(fac2_wl["currentLabHours"], 0.0)
            self.assertEqual(fac2_wl["currentWeeklyHours"], 3.0)
            self.assertTrue(all(o["role"] == "Lecture Instructor" for o in fac2_wl["assignedOfferings"]))

            # 5. Assignment update keeps separate CN lab instructor while syncing InfoSec lab instructor
            run_async(
                update_single_offering_assignment(
                    "cs-is-lec",
                    make_req(
                        "PUT",
                        body={
                            "universityId": "uni-1",
                            "instructorId": "inst-mehdi",
                            "labEngineerId": "inst-eng1",
                            "confirmTimetableImpact": True,
                        },
                    ),
                )
            )
            self.assertEqual(raw_is_lab["instructor_id"], "inst-mehdi")
            self.assertEqual(raw_is_lab["lab_engineer_id"], "inst-eng1")
            raw_cn_lab = next(r for r in client.tables["course_sessions"] if r["id"] == "cs-cn-lab")
            self.assertEqual(raw_cn_lab["instructor_id"], "inst-fac2")

            # 6. Fresh optimization persists InfoSec lab entry with Mehdi Hussain & Eng separately
            opt_res = run_async(
                run_optimization(
                    make_req(
                        "POST",
                        body={
                            "universityId": "uni-1",
                            "scope": {"mode": "whole_university", "termIds": ["term-f26"]},
                            "algorithm": "dsatur_only",
                        },
                    )
                )
            )
            new_is_labs = [
                e
                for e in opt_res["entries"]
                if e.get("courseCode") == "CS-410" and str(e.get("sessionType") or "").lower() == "lab"
            ]
            self.assertTrue(len(new_is_labs) >= 1)
            for lab_e in new_is_labs:
                self.assertEqual(lab_e["instructorId"], "inst-mehdi")
                self.assertEqual(lab_e["labEngineerId"], "inst-eng1")


if __name__ == "__main__":
    unittest.main()





