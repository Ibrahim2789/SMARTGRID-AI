"""
Student Preference Aggregation & Fulfillment Evaluation Module (preference_aggregator.py).
Aggregates closed and admin-approved batch-level student polls into deterministic, normalized soft
preferences across all child sections of a parent batch and evaluates post-generation satisfaction.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import json
import re
from typing import Any, Dict, List, Optional, Set, Tuple


STRUCTURED_POLL_CATEGORIES: Dict[str, Dict[str, Any]] = {
    "preferred_lecture_timing": {
        "key": "preferred_lecture_timing",
        "label": "Lecture Timing Preference",
        "description": "Preferred daily time window for theory lecture classes across all batch sections.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {
                "key": "morning_window",
                "label": "Morning Window (9:00 AM – 12:30 PM)",
                "signal": {"preferred_time_window": "morning"},
            },
            {
                "key": "midday_window",
                "label": "Midday Window (11:00 AM – 2:30 PM)",
                "signal": {"preferred_time_window": "midday"},
            },
            {
                "key": "afternoon_window",
                "label": "Afternoon Window (12:30 PM – 5:00 PM)",
                "signal": {"preferred_time_window": "afternoon"},
            },
            {
                "key": "avoid_early_8am",
                "label": "Avoid Early Morning Starts (9:00 AM or Later)",
                "signal": {"avoid_early_8am": True, "preferred_time_window": "balanced"},
            },
            {
                "key": "avoid_late_afternoon",
                "label": "Avoid Late Afternoon Slots (Finish by 4:00 PM)",
                "signal": {"avoid_late_after_4pm": True, "preferred_time_window": "morning"},
            },
            {
                "key": "balanced_timing",
                "label": "Balanced / No Time Window Preference",
                "signal": {"preferred_time_window": "balanced"},
            },
        ],
    },
    "preferred_free_day": {
        "key": "preferred_free_day",
        "label": "Preferred Free Day",
        "description": "Preferred weekday to keep free of scheduled classes where hard constraints permit.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {"key": "free_mon", "label": "Monday Free", "signal": {"preferred_free_day": "Mon"}},
            {"key": "free_tue", "label": "Tuesday Free", "signal": {"preferred_free_day": "Tue"}},
            {"key": "free_wed", "label": "Wednesday Free", "signal": {"preferred_free_day": "Wed"}},
            {"key": "free_thu", "label": "Thursday Free", "signal": {"preferred_free_day": "Thu"}},
            {"key": "free_fri", "label": "Friday Free", "signal": {"preferred_free_day": "Fri"}},
            {
                "key": "no_free_day_preference",
                "label": "No Free Day Preference",
                "signal": {"preferred_free_day": None},
            },
        ],
    },
    "lab_timing_preferences": {
        "key": "lab_timing_preferences",
        "label": "Lab Timing Preference",
        "description": "Preferred time of day or session continuity for laboratory sessions.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {
                "key": "lab_morning",
                "label": "Morning Labs (Before 12:30 PM)",
                "signal": {"preferred_lab_window": "morning"},
            },
            {
                "key": "lab_afternoon",
                "label": "Afternoon Labs (After 12:30 PM)",
                "signal": {"preferred_lab_window": "afternoon"},
            },
            {
                "key": "lab_continuous",
                "label": "Continuous 3-Hour Lab Block",
                "signal": {"preferred_lab_window": "continuous_block"},
            },
            {
                "key": "lab_no_preference",
                "label": "No Lab Timing Preference",
                "signal": {"preferred_lab_window": "balanced"},
            },
        ],
    },
    "daily_compactness": {
        "key": "daily_compactness",
        "label": "Daily Compactness",
        "description": "Controls how tightly classes are packed together on each teaching day.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {
                "key": "compact_back_to_back",
                "label": "Compact Back-to-Back Classes (Minimal Daily Span)",
                "signal": {
                    "daily_compactness_mode": "compact",
                    "prefer_compact_schedule": True,
                    "max_acceptable_gap_minutes": 25,
                },
            },
            {
                "key": "moderate_pacing",
                "label": "Moderate Gaps Permitted Between Classes",
                "signal": {
                    "daily_compactness_mode": "moderate",
                    "prefer_compact_schedule": False,
                    "max_acceptable_gap_minutes": 55,
                },
            },
            {
                "key": "spread_out_day",
                "label": "Spread Out Across Teaching Hours",
                "signal": {
                    "daily_compactness_mode": "spread",
                    "prefer_compact_schedule": False,
                    "max_acceptable_gap_minutes": 90,
                },
            },
        ],
    },
    "workload_distribution": {
        "key": "workload_distribution",
        "label": "Workload Distribution",
        "description": "Distributes weekly lectures evenly or concentrates them onto fewer heavy days.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {
                "key": "balanced_daily_load",
                "label": "Balanced Daily Load (Max 3–4 Classes Per Day)",
                "signal": {"workload_distribution_mode": "balanced", "max_daily_lectures": 3},
            },
            {
                "key": "concentrated_days",
                "label": "Concentrated Into Fewer Heavier Days",
                "signal": {"workload_distribution_mode": "concentrated", "max_daily_lectures": 6},
            },
            {
                "key": "workload_no_preference",
                "label": "No Workload Distribution Preference",
                "signal": {"workload_distribution_mode": "flexible"},
            },
        ],
    },
    "break_schedule_preference": {
        "key": "break_schedule_preference",
        "label": "Break Preference",
        "description": "Preference for lunch/recovery breaks vs. minimizing idle gaps between sessions.",
        "optimizerEligible": True,
        "allowCustomOptions": False,
        "options": [
            {
                "key": "preserve_lunch_break",
                "label": "Preserve Clear Midday / Lunch Break",
                "signal": {
                    "break_schedule_preference": "preserve_midday",
                    "max_acceptable_gap_minutes": 60,
                },
            },
            {
                "key": "short_recovery_breaks",
                "label": "Include Short Recovery Breaks Between Classes",
                "signal": {
                    "break_schedule_preference": "balanced",
                    "prefer_compact_schedule": False,
                    "max_acceptable_gap_minutes": 45,
                },
            },
            {
                "key": "minimal_idle_gaps",
                "label": "Minimize Idle Gaps Between Scheduled Classes",
                "signal": {
                    "break_schedule_preference": "compact",
                    "prefer_compact_schedule": True,
                    "max_acceptable_gap_minutes": 20,
                },
            },
        ],
    },
    "general_suggestion": {
        "key": "general_suggestion",
        "label": "General Feedback",
        "description": "Advisory student feedback for administrators only. Never used by the timetable optimizer.",
        "optimizerEligible": False,
        "allowCustomOptions": True,
        "options": [],
    },
}

CANONICAL_POLL_CATEGORY_KEYS: Set[str] = set(STRUCTURED_POLL_CATEGORIES.keys())

ALLOWED_POLL_CATEGORIES: Set[str] = CANONICAL_POLL_CATEGORY_KEYS | {
    "lecture_timing",
    "lab_timing",
    "break_and_daily_schedule_preferences",
    "break_preferences",
    "compactness",
    "alternative_scheduling",
}

_OPTION_SIGNAL_BY_KEY: Dict[Tuple[str, str], Dict[str, Any]] = {
    (cat_key, opt["key"]): dict(opt["signal"])
    for cat_key, cat_def in STRUCTURED_POLL_CATEGORIES.items()
    for opt in cat_def.get("options", [])
}

_OPTION_BY_LABEL_LOWER: Dict[Tuple[str, str], Tuple[str, Dict[str, Any]]] = {
    (cat_key, opt["label"].strip().lower()): (opt["key"], dict(opt["signal"]))
    for cat_key, cat_def in STRUCTURED_POLL_CATEGORIES.items()
    for opt in cat_def.get("options", [])
}

_DAY_PATTERNS = (
    ("Mon", re.compile(r"\bmon(day)?\b", re.IGNORECASE)),
    ("Tue", re.compile(r"\btue(sday)?\b", re.IGNORECASE)),
    ("Wed", re.compile(r"\bwed(nesday)?\b", re.IGNORECASE)),
    ("Thu", re.compile(r"\bthu(rsday)?\b", re.IGNORECASE)),
    ("Fri", re.compile(r"\bfri(day)?\b", re.IGNORECASE)),
    ("Sat", re.compile(r"\bsat(urday)?\b", re.IGNORECASE)),
)


def normalize_poll_category(raw_cat: str) -> str:
    c = str(raw_cat or "general_suggestion").strip().lower()
    if c in ("break_and_daily_schedule_preferences", "break_preferences"):
        return "break_schedule_preference"
    if c == "compactness":
        return "daily_compactness"
    if c == "lecture_timing":
        return "preferred_lecture_timing"
    if c == "lab_timing":
        return "lab_timing_preferences"
    return c


def _normalize_poll_category(raw_cat: str) -> str:
    return normalize_poll_category(raw_cat)


def validate_structured_poll_options(
    raw_cat: str,
    raw_options: Any,
) -> Tuple[List[Dict[str, str]], Optional[str]]:
    """
    Validates submitted poll options against the 7 canonical poll schemas.
    Categories 1-6 require canonical option keys or exact schema labels so optimizer aggregation
    is strictly deterministic and custom/unsupported options cannot bypass category rules.
    `general_suggestion` allows flexible custom labels and is never optimizer-eligible.
    """
    norm_cat = normalize_poll_category(raw_cat)
    if norm_cat not in CANONICAL_POLL_CATEGORY_KEYS:
        if raw_cat not in ALLOWED_POLL_CATEGORIES:
            return [], f"Unsupported poll category '{raw_cat}'."

    if not isinstance(raw_options, list) or len(raw_options) < 2:
        return [], "At least two distinct answer options are required."

    schema = STRUCTURED_POLL_CATEGORIES.get(norm_cat) or STRUCTURED_POLL_CATEGORIES["general_suggestion"]
    schema_opts_by_key = {o["key"]: o for o in schema.get("options", [])}
    schema_opts_by_label = {o["label"].strip().lower(): o for o in schema.get("options", [])}

    normalized_out: List[Dict[str, str]] = []
    seen_labels: Set[str] = set()
    seen_keys: Set[str] = set()

    for item in raw_options:
        if isinstance(item, dict):
            opt_key = str(item.get("optionKey") or item.get("key") or "").strip()
            opt_label = str(item.get("label") or "").strip()
        else:
            opt_key = ""
            opt_label = str(item or "").strip()

        if schema.get("allowCustomOptions"):
            if not opt_label:
                continue
            low = opt_label.lower()
            if low in seen_labels:
                return [], "Answer options must be distinct from one another."
            seen_labels.add(low)
            normalized_out.append({"key": opt_key or f"custom_{len(normalized_out) + 1}", "label": opt_label})
        else:
            matched_schema = None
            if opt_key and opt_key in schema_opts_by_key:
                matched_schema = dict(schema_opts_by_key[opt_key])
            elif opt_label and opt_label.lower() in schema_opts_by_label:
                matched_schema = dict(schema_opts_by_label[opt_label.lower()])
            elif opt_label:
                sem_key, _sig = interpret_structured_option(norm_cat, opt_label, winning_opt_key=opt_key)
                if sem_key in schema_opts_by_key:
                    matched_schema = {"key": sem_key, "label": opt_label}
            if not matched_schema:
                return [], (
                    f"Option '{opt_label or opt_key}' is not a supported structured choice for "
                    f"category '{schema['label']}'."
                )
            if matched_schema["key"] in seen_keys:
                return [], "Duplicate structured option choices are not permitted."
            seen_keys.add(matched_schema["key"])
            normalized_out.append({"key": matched_schema["key"], "label": matched_schema["label"]})

    if len(normalized_out) < 2:
        return [], "Please include at least two structured answer options."
    return normalized_out, None


def interpret_structured_option(
    norm_cat: str,
    winning_opt_label: str,
    winning_opt_key: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    """
    Deterministically translates an approved poll winner into canonical preference signals.
    Returns (resolved_option_key, preference_signal_dict).
    """
    clean_key = str(winning_opt_key or "").strip()
    label = str(winning_opt_label or "").strip()
    lower = label.lower()

    if clean_key and (norm_cat, clean_key) in _OPTION_SIGNAL_BY_KEY:
        return clean_key, dict(_OPTION_SIGNAL_BY_KEY[(norm_cat, clean_key)])
    if lower and (norm_cat, lower) in _OPTION_BY_LABEL_LOWER:
        resolved_k, sig = _OPTION_BY_LABEL_LOWER[(norm_cat, lower)]
        return resolved_k, dict(sig)

    updates: Dict[str, Any] = {}
    resolved_key = clean_key or re.sub(r"[^a-z0-9]+", "_", lower).strip("_")[:40] or "custom"

    if norm_cat in ("preferred_lecture_timing", "alternative_scheduling"):
        explicit_avoid_early = bool(
            re.search(r"\b(avoid|no|skip|without|after)\s*(8|early|8\s*am|8:00)\b", lower)
            or "avoid morning" in lower
            or "start at 9" in lower
            or "9:00" in lower
            or "9am" in lower
        )
        explicit_allow_early = (not explicit_avoid_early) and bool(
            re.search(r"\b(8\s*am|8:00|8am|early\s+morning|early\s+start)\b", lower)
        )
        explicit_avoid_late = bool(
            re.search(r"\b(avoid|no|skip|before)\s*(late|evening|4\s*pm|16:00|after\s*4)\b", lower)
            or "end early" in lower
        )
        explicit_allow_late = (not explicit_avoid_late) and bool(
            re.search(r"\b(late\s+afternoon|evening|after\s*4|16:00|4\s*pm)\b", lower)
        )

        if "morning" in lower or explicit_allow_early or "9:00" in lower or "9am" in lower:
            updates["preferred_time_window"] = "morning"
            resolved_key = "morning_window"
        elif "midday" in lower or "mid-day" in lower or "noon" in lower:
            updates["preferred_time_window"] = "midday"
            resolved_key = "midday_window"
        elif "afternoon" in lower or "evening" in lower or "2:00" in lower or "14:00" in lower:
            updates["preferred_time_window"] = "afternoon"
            resolved_key = "afternoon_window"
        elif "balanced" in lower or "spread" in lower or "no preference" in lower or "flexible" in lower:
            updates["preferred_time_window"] = "balanced"
            resolved_key = "balanced_timing"

        if explicit_avoid_early:
            updates["avoid_early_8am"] = True
            resolved_key = "avoid_early_8am"
        elif explicit_allow_early:
            updates["avoid_early_8am"] = False

        if explicit_avoid_late:
            updates["avoid_late_after_4pm"] = True
            resolved_key = "avoid_late_afternoon"
        elif explicit_allow_late:
            updates["avoid_late_after_4pm"] = False

        if norm_cat == "alternative_scheduling":
            matched_days = [code for code, pat in _DAY_PATTERNS if pat.search(lower)]
            if matched_days and "free" in lower:
                updates["preferred_free_day"] = matched_days[0]
            elif matched_days and len(matched_days) >= 2:
                updates["preferred_days"] = matched_days

    elif norm_cat == "preferred_free_day":
        if "no free" in lower or "none" in lower or "no preference" in lower:
            updates["preferred_free_day"] = None
            resolved_key = "no_free_day_preference"
        else:
            for day_code, pat in _DAY_PATTERNS:
                if pat.search(lower):
                    updates["preferred_free_day"] = day_code
                    resolved_key = f"free_{day_code.lower()}"
                    break

    elif norm_cat == "lab_timing_preferences":
        if "continuous" in lower or "3-hour" in lower or "3 hour" in lower or "single block" in lower or "uninterrupted" in lower:
            updates["preferred_lab_window"] = "continuous_block"
            resolved_key = "lab_continuous"
        elif "morning" in lower or re.search(r"\bam\b", lower):
            updates["preferred_lab_window"] = "morning"
            resolved_key = "lab_morning"
        elif "afternoon" in lower or re.search(r"\bpm\b", lower) or "after lunch" in lower:
            updates["preferred_lab_window"] = "afternoon"
            resolved_key = "lab_afternoon"
        elif "no preference" in lower or "balanced" in lower:
            updates["preferred_lab_window"] = "balanced"
            resolved_key = "lab_no_preference"

    elif norm_cat == "daily_compactness":
        if "compact" in lower or "back-to-back" in lower or "back to back" in lower or "minimal" in lower:
            updates["daily_compactness_mode"] = "compact"
            updates["prefer_compact_schedule"] = True
            updates["max_acceptable_gap_minutes"] = 25
            resolved_key = "compact_back_to_back"
        elif "moderate" in lower or "short gap" in lower:
            updates["daily_compactness_mode"] = "moderate"
            updates["prefer_compact_schedule"] = False
            updates["max_acceptable_gap_minutes"] = 55
            resolved_key = "moderate_pacing"
        elif "spread" in lower or "spaced" in lower:
            updates["daily_compactness_mode"] = "spread"
            updates["prefer_compact_schedule"] = False
            updates["max_acceptable_gap_minutes"] = 90
            resolved_key = "spread_out_day"

    elif norm_cat == "workload_distribution":
        if "balanced" in lower or "even" in lower or "3" in lower or "4" in lower:
            updates["workload_distribution_mode"] = "balanced"
            updates["max_daily_lectures"] = 3
            resolved_key = "balanced_daily_load"
        elif "concentrat" in lower or "fewer" in lower or "heavy" in lower:
            updates["workload_distribution_mode"] = "concentrated"
            updates["max_daily_lectures"] = 6
            resolved_key = "concentrated_days"
        elif "no preference" in lower or "flexible" in lower:
            updates["workload_distribution_mode"] = "flexible"
            resolved_key = "workload_no_preference"

    elif norm_cat == "break_schedule_preference":
        if "lunch" in lower or "midday" in lower or "preserve" in lower:
            updates["break_schedule_preference"] = "preserve_midday"
            updates["max_acceptable_gap_minutes"] = 60
            resolved_key = "preserve_lunch_break"
        elif (
            "compact" in lower
            or "minimum" in lower
            or "minimal" in lower
            or "no gap" in lower
            or "back-to-back" in lower
            or "back to back" in lower
        ):
            updates["break_schedule_preference"] = "compact"
            updates["prefer_compact_schedule"] = True
            updates["max_acceptable_gap_minutes"] = 20
            resolved_key = "minimal_idle_gaps"
        elif "balanced" in lower or "recovery" in lower or "short" in lower or "spaced" in lower or "gap" in lower:
            updates["break_schedule_preference"] = "balanced"
            updates["prefer_compact_schedule"] = False
            updates["max_acceptable_gap_minutes"] = 45
            resolved_key = "short_recovery_breaks"

    return resolved_key, updates


def _interpret_winning_option(norm_cat: str, winning_opt_label: str) -> Dict[str, Any]:
    _, sig = interpret_structured_option(norm_cat, winning_opt_label)
    return sig


def _normalize_iso_timestamp(raw: Any) -> Optional[str]:
    if not raw:
        return None
    s = str(raw).strip()
    return s or None


def compute_batch_preferences_from_records(
    polls: List[Dict[str, Any]],
    options: List[Dict[str, Any]],
    votes: List[Dict[str, Any]],
    batches: List[Dict[str, Any]],
    weights_influence: float = 0.65,
    low_participation_threshold: float = 25.0,
    scoped_batch_ids: Optional[Set[str]] = None,
    scoped_term_ids: Optional[Set[str]] = None,
    current_iso: Optional[str] = None,
    section_to_parent_id: Optional[Dict[str, str]] = None,
    parent_batches: Optional[List[Dict[str, Any]]] = None,
    included_poll_ids: Optional[Set[str]] = None,
    excluded_poll_ids: Optional[Set[str]] = None,
    option_keys_by_poll: Optional[Dict[str, Dict[str, str]]] = None,
    institution_id: str = "",
) -> Dict[str, Any]:
    """
    Deterministic preference aggregation at the parent Batch level, propagating winning preferences
    uniformly onto every child section (`batches.id`) within that parent batch while emitting full
    audit traceability.
    """
    weights_influence = max(0.0, min(1.0, float(weights_influence)))
    low_participation_threshold = max(1.0, min(100.0, float(low_participation_threshold)))
    now_str = current_iso or datetime.now(timezone.utc).isoformat()
    sec_to_parent = section_to_parent_id or {}

    # Build parent batch metadata lookup (falls back cleanly to section rows when parent_batches omitted)
    parent_info_map: Dict[str, Dict[str, Any]] = {}
    section_ids_by_parent: Dict[str, List[str]] = defaultdict(list)

    if parent_batches:
        for pb in parent_batches:
            pid = str(pb.get("id") or "")
            if not pid:
                continue
            sec_ids = [str(sid) for sid in (pb.get("sectionIds") or []) if sid]
            section_ids_by_parent[pid] = list(sec_ids)
            parent_info_map[pid] = {
                "id": pid,
                "batchCode": str(pb.get("batchCode") or pb.get("name") or pid),
                "name": str(pb.get("name") or pb.get("batchCode") or pid),
                "primaryBatchRowId": str(pb.get("primaryBatchRowId") or (sec_ids[0] if sec_ids else pid)),
                "studentCount": max(1, int(pb.get("studentCount") or 60)),
                "sections": [str(s.get("section") or s.get("code") or "") for s in (pb.get("sections") or [])],
            }
    else:
        for b in batches:
            bid = str(b.get("id") or "")
            if not bid:
                continue
            pid = sec_to_parent.get(bid, bid)
            if pid not in parent_info_map:
                parent_info_map[pid] = {
                    "id": pid,
                    "batchCode": str(b.get("batch_code") or b.get("code") or pid),
                    "name": str(b.get("name") or b.get("code") or pid),
                    "primaryBatchRowId": bid,
                    "studentCount": 0,
                    "sections": [],
                }
            parent_info_map[pid]["studentCount"] += max(1, int(b.get("student_count") or b.get("size") or 60))
            sec_lbl = str(b.get("section") or "").strip()
            if sec_lbl and sec_lbl not in parent_info_map[pid]["sections"]:
                parent_info_map[pid]["sections"].append(sec_lbl)
            if bid not in section_ids_by_parent[pid]:
                section_ids_by_parent[pid].append(bid)

    scoped_parent_ids: Optional[Set[str]] = None
    if scoped_batch_ids is not None:
        scoped_parent_ids = {sec_to_parent.get(bid, bid) for bid in scoped_batch_ids}

    options_by_poll: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for o in options:
        options_by_poll[str(o["poll_id"])].append(o)

    votes_by_poll: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for v in votes:
        votes_by_poll[str(v["poll_id"])].append(v)

    sorted_polls = sorted(
        polls,
        key=lambda p: (
            str(p.get("closed_at") or p.get("updated_at") or p.get("created_at") or ""),
            str(p.get("id") or ""),
        ),
        reverse=True,
    )

    parent_preferences: Dict[str, Dict[str, Any]] = {}
    traceability: List[Dict[str, Any]] = []
    excluded: List[Dict[str, Any]] = []
    conflicts: List[Dict[str, Any]] = []
    low_participation_alerts: List[Dict[str, Any]] = []
    advisory_suggestions: List[Dict[str, Any]] = []
    applied_category_best: Dict[Tuple[str, str], Dict[str, Any]] = {}

    for poll in sorted_polls:
        p_id = str(poll["id"])
        p_status = str(poll.get("status") or "")
        p_approval = str(poll.get("optimizer_approval_status") or "pending_review")
        p_cat = str(poll.get("poll_category") or "general_suggestion").strip().lower()
        norm_cat = normalize_poll_category(p_cat)
        p_term_id = str(poll.get("term_id") or poll.get("termId") or "").strip()
        p_expires_at = _normalize_iso_timestamp(
            poll.get("expires_at") or poll.get("expiresAt") or poll.get("optimizer_valid_until")
        )

        if p_status != "Closed":
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": f"poll_status_not_closed ({p_status})",
            })
            continue

        if p_expires_at and p_expires_at < now_str:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": f"poll_expired_for_optimization ({p_expires_at})",
            })
            continue

        if scoped_term_ids and p_term_id and p_term_id not in scoped_term_ids:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": f"outside_term_scope ({p_term_id})",
            })
            continue

        if p_approval != "approved_for_optimizer":
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": f"optimizer_approval_status_not_approved ({p_approval})",
            })
            continue

        if norm_cat == "general_suggestion":
            advisory_suggestions.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "batchId": poll.get("batch_id"),
                "academicBatchId": poll.get("academic_batch_id") or sec_to_parent.get(str(poll.get("batch_id") or "")),
                "status": "advisory_only",
            })
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "advisory_only_general_suggestion",
            })
            continue

        if included_poll_ids is not None and p_id not in included_poll_ids:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "excluded_by_admin_generation_selection",
            })
            continue

        if excluded_poll_ids is not None and p_id in excluded_poll_ids:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "excluded_by_admin_generation_selection",
            })
            continue

        if weights_influence <= 0.0:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "voting_influence_disabled (0.0)",
            })
            continue

        target_scope = poll.get("target_scope") or "submitting_batch"
        target_batch_ids = poll.get("target_batch_ids") or []
        if isinstance(target_batch_ids, str):
            try:
                target_batch_ids = json.loads(target_batch_ids)
            except Exception:
                target_batch_ids = []

        poll_opts = options_by_poll.get(p_id, [])
        poll_votes = votes_by_poll.get(p_id, [])
        if not poll_opts or not poll_votes:
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "zero_votes_in_poll" if poll_opts else "missing_options",
            })
            continue

        poll_parent_id = str(
            poll.get("academic_batch_id")
            or sec_to_parent.get(str(poll.get("batch_id") or ""))
            or poll.get("batch_id")
            or ""
        ).strip()

        votes_by_option: Dict[str, int] = defaultdict(int)
        parent_votes: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
        parent_participants: Dict[str, Set[str]] = defaultdict(set)
        seen_voters: Set[str] = set()

        for idx, v in enumerate(poll_votes):
            opt_id = str(v["option_id"])
            voter_id = str(v.get("student_user_id") or f"anon-{idx}")
            if v.get("student_user_id") and voter_id in seen_voters:
                continue
            seen_voters.add(voter_id)

            raw_vb = str(v.get("batch_id") or poll.get("batch_id") or "")
            p_bid = str(v.get("academic_batch_id") or sec_to_parent.get(raw_vb) or poll_parent_id or raw_vb)
            votes_by_option[opt_id] += 1
            if p_bid:
                parent_votes[p_bid][opt_id] += 1
                parent_participants[p_bid].add(voter_id)

        eligible_parent_ids: List[str] = []
        if target_scope == "submitting_batch" and poll_parent_id:
            eligible_parent_ids = [poll_parent_id]
        elif target_scope == "selected_batches" and target_batch_ids:
            seen_e: Set[str] = set()
            for raw_tb in target_batch_ids:
                mapped_p = sec_to_parent.get(str(raw_tb), str(raw_tb))
                if mapped_p not in seen_e:
                    seen_e.add(mapped_p)
                    eligible_parent_ids.append(mapped_p)
        else:
            eligible_parent_ids = list(parent_info_map.keys()) or ([poll_parent_id] if poll_parent_id else [])

        if scoped_parent_ids is not None:
            eligible_parent_ids = [pid for pid in eligible_parent_ids if pid in scoped_parent_ids]
            if not eligible_parent_ids:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "reason": "outside_generation_scope",
                })
                continue

        opt_label_by_id = {str(o["id"]): str(o["label"]) for o in poll_opts}
        poll_opt_keys = (option_keys_by_poll or {}).get(p_id, {})
        opt_key_by_id = {
            str(o["id"]): str(o.get("option_key") or poll_opt_keys.get(str(o["id"])) or "")
            for o in poll_opts
        }

        for pid in eligible_parent_ids:
            p_opt_counts = parent_votes.get(pid, {})
            p_total_votes = sum(p_opt_counts.values())
            p_info = parent_info_map.get(pid, {
                "id": pid,
                "batchCode": pid,
                "name": pid,
                "primaryBatchRowId": poll.get("batch_id") or pid,
                "studentCount": 60,
                "sections": [],
            })
            if p_total_votes == 0:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "batchId": pid,
                    "reason": "zero_votes_in_batch",
                })
                continue

            max_opt_votes = max(p_opt_counts.values())
            tied_opt_ids = [oid for oid, cnt in p_opt_counts.items() if cnt == max_opt_votes]
            b_win_opt_id = max(
                p_opt_counts.keys(),
                key=lambda oid: (p_opt_counts[oid], votes_by_option.get(oid, 0), oid),
            )
            winning_opt_label = opt_label_by_id.get(b_win_opt_id, "")
            winning_opt_key = opt_key_by_id.get(b_win_opt_id, "")
            b_win_votes = p_opt_counts[b_win_opt_id]
            win_percentage = round((b_win_votes / p_total_votes) * 100.0, 1)

            if len(tied_opt_ids) > 1:
                conflicts.append({
                    "type": "tie_in_batch_poll",
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": norm_cat,
                    "batchId": pid,
                    "batchCode": p_info["batchCode"],
                    "tiedOptions": [opt_label_by_id.get(oid, oid) for oid in tied_opt_ids],
                    "resolvedOption": winning_opt_label,
                    "votesEach": max_opt_votes,
                })

            st_count = max(1, int(p_info["studentCount"] or 60))
            parts = len(parent_participants.get(pid, set()))
            part_pct = min(100.0, round((parts / st_count) * 100.0, 1))
            is_low = part_pct < low_participation_threshold

            if is_low:
                low_participation_alerts.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": norm_cat,
                    "batchId": pid,
                    "batchCode": p_info["batchCode"],
                    "participationPercentage": part_pct,
                    "threshold": low_participation_threshold,
                })

            raw_conf = 0.15 + 0.85 * (part_pct / 100.0)
            confidence = round(min(1.0, raw_conf * (0.45 if is_low else 1.0)), 3)
            effective_strength = round(confidence * (win_percentage / 100.0) * weights_influence, 3)

            resolved_pref_key, interpreted = interpret_structured_option(
                norm_cat,
                winning_opt_label,
                winning_opt_key=winning_opt_key,
            )
            if not interpreted:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "batchId": pid,
                    "reason": f"unrecognized_option_for_category ({winning_opt_label})",
                })
                continue

            prev_applied = applied_category_best.get((pid, norm_cat))
            if prev_applied is not None:
                if prev_applied.get("winningOption") != winning_opt_label:
                    conflicts.append({
                        "type": "conflicting_poll_preferences",
                        "pollCategory": norm_cat,
                        "batchId": pid,
                        "batchCode": p_info["batchCode"],
                        "winningPollId": prev_applied["pollId"] if effective_strength <= prev_applied["strength"] else p_id,
                        "winningOption": prev_applied["winningOption"] if effective_strength <= prev_applied["strength"] else winning_opt_label,
                        "competingPollId": p_id if effective_strength <= prev_applied["strength"] else prev_applied["pollId"],
                        "competingOption": winning_opt_label if effective_strength <= prev_applied["strength"] else prev_applied["winningOption"],
                    })
                if effective_strength <= prev_applied["strength"]:
                    excluded.append({
                        "pollId": p_id,
                        "pollTitle": poll.get("title", ""),
                        "pollCategory": p_cat,
                        "batchId": pid,
                        "reason": f"superseded_by_stronger_poll ({effective_strength} <= {prev_applied['strength']})",
                    })
                    continue

            applied_category_best[(pid, norm_cat)] = {
                "strength": effective_strength,
                "pollId": p_id,
                "winningOption": winning_opt_label,
            }

            b_prefs = parent_preferences.setdefault(
                pid,
                {
                    "batch_id": pid,
                    "academic_batch_id": pid,
                    "preferred_time_window": None,
                    "avoid_early_8am": None,
                    "avoid_late_after_4pm": None,
                    "max_acceptable_gap_minutes": None,
                    "max_daily_lectures": None,
                    "preferred_free_day": None,
                    "preferred_lab_window": None,
                    "daily_compactness_mode": None,
                    "workload_distribution_mode": None,
                    "break_schedule_preference": None,
                    "prefer_compact_schedule": None,
                    "preferred_days": None,
                    "preferenceStrength": 0.0,
                    "categoryStrengths": {},
                    "votingPreferenceScore": 100.0,
                    "source": "voting_poll",
                },
            )

            for k, v in interpreted.items():
                b_prefs[k] = v

            b_prefs["categoryStrengths"][norm_cat] = effective_strength
            b_prefs["preferenceStrength"] = round(
                max(b_prefs["preferenceStrength"], effective_strength), 3
            )
            b_prefs["votingPreferenceScore"] = round(100.0 - (b_prefs["preferenceStrength"] * 15.0), 2)

            traceability = [
                t
                for t in traceability
                if not (t.get("academicBatchId") == pid and t.get("affectedDimension") == norm_cat)
            ]
            sec_ids = list(section_ids_by_parent.get(pid) or [p_info["primaryBatchRowId"]])
            traceability.append(
                {
                    "institutionId": institution_id or poll.get("institution_id") or "",
                    "termId": p_term_id or None,
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "affectedDimension": norm_cat,
                    "batchId": p_info["primaryBatchRowId"],
                    "academicBatchId": pid,
                    "batchCode": p_info["batchCode"],
                    "batchName": p_info["name"],
                    "sectionIds": sec_ids,
                    "sectionsIncluded": p_info.get("sections") or [],
                    "selectedPreferenceKey": resolved_pref_key,
                    "selectedPreferenceValue": winning_opt_label,
                    "winningOption": winning_opt_label,
                    "signal": interpreted,
                    "winPercentage": win_percentage,
                    "participationPercentage": part_pct,
                    "participationConfidence": confidence,
                    "preferenceStrength": effective_strength,
                    "influenceWeight": effective_strength,
                    "normalizedWeight": round(effective_strength, 3),
                    "approvalStatus": p_approval,
                    "optimizationEligible": True,
                    "isLowParticipation": is_low,
                    "votesInBatch": p_total_votes,
                    "enrolledInBatch": st_count,
                }
            )

    # Expand parent-batch preferences onto every child section `batches.id`
    expanded_section_preferences: Dict[str, Dict[str, Any]] = {}
    for pid, prefs in parent_preferences.items():
        sec_ids = section_ids_by_parent.get(pid) or [pid]
        for sec_id in sec_ids:
            if scoped_batch_ids is not None and sec_id not in scoped_batch_ids:
                continue
            expanded_section_preferences[sec_id] = {
                **prefs,
                "batch_id": sec_id,
                "academic_batch_id": pid,
                "categoryStrengths": dict(prefs.get("categoryStrengths") or {}),
            }

    return {
        "batchPreferences": expanded_section_preferences,
        "parentBatchPreferences": parent_preferences,
        "traceability": traceability,
        "excluded": excluded,
        "conflicts": conflicts,
        "lowParticipationAlerts": low_participation_alerts,
        "advisorySuggestions": advisory_suggestions,
    }


def evaluate_poll_preference_fulfillment(
    entries_or_chromo: Any,
    sessions: List[Any],
    time_config: Any,
    traceability_items: List[Dict[str, Any]],
    section_to_parent_id: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    """
    Evaluates each traced voting poll preference against the generated schedule entries/chromosome
    across all child sections of the target batch, reporting whether each preference was
    `satisfied`, `partially_satisfied`, or `not_satisfied` (plus whether hard constraints constrained it).
    """
    if not traceability_items:
        return []

    sec_to_parent = section_to_parent_id or {}

    # Normalize schedule entries into section_id -> [(day, start_min, end_min, is_lab, is_split_lab)]
    by_section: Dict[str, List[Tuple[str, int, int, bool, bool]]] = defaultdict(list)

    if hasattr(entries_or_chromo, "genes"):
        genes = entries_or_chromo.genes
        for sess in sessions:
            gene = genes.get(sess.session_id)
            if not gene:
                continue
            gene.sync_timing(sess, time_config)
            bid = str(sess.batch_id or "")
            if bid:
                by_section[bid].append(
                    (gene.day, gene.start_min, gene.end_min, bool(sess.is_lab), bool(getattr(sess, "is_split_lab", False)))
                )
    elif isinstance(entries_or_chromo, list):
        for ent in entries_or_chromo:
            bid = str(ent.get("batchId") or "")
            if not bid:
                continue
            day = str(ent.get("day") or "")[:3]
            st_raw = str(ent.get("startTime24") or ent.get("startTime") or "09:00")
            dur = int(ent.get("durationMinutes") or 50)
            try:
                from .constraints import parse_time_to_minutes
                st_m = parse_time_to_minutes(st_raw)
            except Exception:
                st_m = 9 * 60
            is_lab = str(ent.get("componentType") or ent.get("sessionType") or "").lower() == "lab"
            by_section[bid].append((day, st_m, st_m + dur, is_lab, False))

    total_slots_in_week = max(1, len(time_config.working_days))

    results: List[Dict[str, Any]] = []
    for tr in traceability_items:
        item = dict(tr)
        target_secs = [str(x) for x in (item.get("sectionIds") or []) if x]
        if not target_secs and item.get("batchId"):
            target_secs = [str(item["batchId"])]

        sec_records = [(sid, by_section.get(sid, [])) for sid in target_secs if by_section.get(sid)]
        dim = normalize_poll_category(item.get("affectedDimension") or item.get("pollCategory") or "")
        sig = item.get("signal") or {}
        if not sig:
            _, sig = interpret_structured_option(
                dim,
                str(item.get("winningOption") or ""),
                winning_opt_key=item.get("selectedPreferenceKey"),
            )

        if not sec_records:
            results.append(
                {
                    **item,
                    "fulfillmentStatus": "not_satisfied",
                    "fulfillmentScore": 0.0,
                    "hardConstraintBlocked": False,
                    "fulfillmentReason": "No scheduled classes for this batch were included in the generated timetable.",
                }
            )
            continue

        section_scores: List[float] = []
        notes: List[str] = []
        hard_blocked = False

        if dim == "preferred_lecture_timing":
            pref_win = str(sig.get("preferred_time_window") or "").lower()
            avoid_early = sig.get("avoid_early_8am")
            avoid_late = sig.get("avoid_late_after_4pm")
            total_lec = 0
            matched_lec = 0
            for _sid, items in sec_records:
                for _d, s_m, e_m, is_lab, _spl in items:
                    if is_lab:
                        continue
                    total_lec += 1
                    ok = True
                    if avoid_early and s_m < 9 * 60:
                        ok = False
                    if avoid_late and e_m > 16 * 60 + 15:
                        ok = False
                    if pref_win == "morning" and s_m >= 12 * 60 + 30:
                        ok = False
                    elif pref_win == "midday" and (s_m < 11 * 60 or s_m >= 14 * 60 + 30):
                        ok = False
                    elif pref_win == "afternoon" and s_m < 12 * 60:
                        ok = False
                    if ok:
                        matched_lec += 1
            pct = (matched_lec / max(1, total_lec)) * 100.0 if total_lec else 100.0
            section_scores.append(pct)
            notes.append(f"{matched_lec}/{total_lec} lecture meeting(s) aligned with voted window.")
            if pct < 75.0:
                hard_blocked = True

        elif dim == "preferred_free_day":
            free_day = str(sig.get("preferred_free_day") or "")[:3].capitalize()
            if not free_day:
                section_scores.append(100.0)
                notes.append("No specific free day restricted.")
            else:
                free_secs = 0
                for _sid, items in sec_records:
                    if not any(it[0] == free_day for it in items):
                        free_secs += 1
                    if len({it[0] for it in items}) >= total_slots_in_week:
                        hard_blocked = True
                pct = (free_secs / len(sec_records)) * 100.0
                section_scores.append(pct)
                notes.append(f"{free_secs}/{len(sec_records)} section(s) kept {free_day} completely free.")
                if pct < 100.0:
                    hard_blocked = True

        elif dim == "lab_timing_preferences":
            lab_win = str(sig.get("preferred_lab_window") or "").lower()
            total_labs = 0
            matched_labs = 0
            for _sid, items in sec_records:
                for _d, s_m, _e_m, is_lab, is_spl in items:
                    if not is_lab:
                        continue
                    total_labs += 1
                    if (
                        (lab_win == "morning" and s_m < 12 * 60)
                        or (lab_win == "afternoon" and s_m >= 12 * 60)
                        or (lab_win == "continuous_block" and not is_spl)
                        or lab_win in ("", "balanced")
                    ):
                        matched_labs += 1
            pct = (matched_labs / max(1, total_labs)) * 100.0 if total_labs else 100.0
            section_scores.append(pct)
            notes.append(f"{matched_labs}/{total_labs} laboratory meeting(s) matched voted timing.")
            if pct < 75.0 and total_labs > 0:
                hard_blocked = True

        elif dim in ("daily_compactness", "break_schedule_preference"):
            mode = str(sig.get("daily_compactness_mode") or sig.get("break_schedule_preference") or "")
            max_gap_target = int(sig.get("max_acceptable_gap_minutes") or 55)
            good_days = 0
            total_days = 0
            for _sid, items in sec_records:
                by_day: Dict[str, List[Tuple[int, int]]] = defaultdict(list)
                for d, s_m, e_m, _il, _isp in items:
                    by_day[d].append((s_m, e_m))
                for d, segs in by_day.items():
                    total_days += 1
                    segs.sort()
                    day_ok = True
                    max_idle = 0
                    breaks = list(time_config.get_day_breaks(d))
                    trans_b = time_config.friday_short_break if d == "Fri" else time_config.short_break_minutes
                    for idx_s in range(1, len(segs)):
                        prev_e = segs[idx_s - 1][1]
                        curr_s = segs[idx_s][0]
                        if curr_s <= prev_e:
                            continue
                        gap = curr_s - prev_e
                        brk_overlap = sum(
                            max(0, min(curr_s, be) - max(prev_e, bs)) for bs, be in breaks
                        )
                        idle = max(0, gap - brk_overlap - trans_b)
                        max_idle = max(max_idle, idle)
                    if mode in ("compact", "minimal_idle_gaps"):
                        if max_idle > max_gap_target:
                            day_ok = False
                    elif mode == "preserve_midday":
                        # Midday break intact if no class spans through midday break
                        for bs, be in breaks:
                            if any(s_m < be and e_m > bs for s_m, e_m in segs):
                                day_ok = False
                    if day_ok:
                        good_days += 1
            pct = (good_days / max(1, total_days)) * 100.0
            section_scores.append(pct)
            notes.append(f"{good_days}/{total_days} active class days met {dim.replace('_', ' ')} preference.")

        elif dim == "workload_distribution":
            w_mode = str(sig.get("workload_distribution_mode") or "balanced")
            max_daily = int(sig.get("max_daily_lectures") or 3)
            good_days = 0
            total_days = 0
            for _sid, items in sec_records:
                by_day_cnt: Dict[str, int] = defaultdict(int)
                for d, _s, _e, is_lab, _spl in items:
                    if not is_lab:
                        by_day_cnt[d] += 1
                for cnt in by_day_cnt.values():
                    total_days += 1
                    if w_mode == "balanced":
                        if cnt <= max_daily + 1:
                            good_days += 1
                    elif w_mode == "concentrated":
                        if cnt >= 2:
                            good_days += 1
                    else:
                        good_days += 1
            pct = (good_days / max(1, total_days)) * 100.0 if total_days else 100.0
            section_scores.append(pct)
            notes.append(f"{good_days}/{total_days} teaching days aligned with workload balance target.")

        avg_score = round(sum(section_scores) / max(1, len(section_scores)), 1)
        if avg_score >= 75.0:
            f_status = "satisfied"
        elif avg_score >= 35.0:
            f_status = "partially_satisfied"
        else:
            f_status = "not_satisfied"

        reason = " ".join(notes).strip()
        if f_status != "satisfied" and hard_blocked:
            reason += " Some slots were constrained by hard instructor, room, break, or Friday requirements."

        results.append(
            {
                **item,
                "fulfillmentStatus": f_status,
                "fulfillmentScore": avg_score,
                "hardConstraintBlocked": hard_blocked and f_status != "satisfied",
                "fulfillmentReason": reason,
            }
        )

    return results


def aggregate_approved_voting_preferences(
    institution_id: str,
    weights_influence: float = 0.65,
    low_participation_threshold: float = 25.0,
    client: Optional[Any] = None,
    scoped_batch_ids: Optional[Set[str]] = None,
    scoped_term_ids: Optional[Set[str]] = None,
    included_poll_ids: Optional[Set[str]] = None,
    excluded_poll_ids: Optional[Set[str]] = None,
    raise_on_error: bool = False,
) -> Dict[str, Any]:
    """
    Fetches institution polls, resolves parent-batch hierarchies, computes participation confidence,
    and translates closed admin-approved polls into batch-fair preferences across all sibling sections.
    """
    if not institution_id:
        return {
            "batchPreferences": {},
            "parentBatchPreferences": {},
            "traceability": [],
            "excluded": [],
            "conflicts": [],
            "lowParticipationAlerts": [],
            "advisorySuggestions": [],
        }

    from app.database.http_pool import run_parallel
    from app.database.supabase import SupabaseQueryError, require_supabase_client
    from app.deps import resolve_parent_batches_for_institution, safe_select_optional

    if client is None:
        client = require_supabase_client()
    try:
        wave1 = run_parallel(
            {
                "polls": lambda: client.select("polls", filters={"institution_id": f"eq.{institution_id}"}),
                "meta_rows": lambda: client.select(
                    "feedback",
                    filters={"institution_id": f"eq.{institution_id}", "category": "like.poll_meta:%"},
                    order="created_at.desc",
                ),
                "batches": lambda: client.select(
                    "batches",
                    filters={"institution_id": f"eq.{institution_id}"},
                ),
                "academic_batches": lambda: safe_select_optional(
                    client, "academic_batches", filters={"institution_id": f"eq.{institution_id}"}
                ),
                "departments": lambda: safe_select_optional(
                    client, "departments", filters={"institution_id": f"eq.{institution_id}"}
                ),
                "programs": lambda: safe_select_optional(
                    client, "academic_programs", filters={"institution_id": f"eq.{institution_id}"}
                ),
            }
        )
        polls = wave1["polls"]
        batches = wave1["batches"]
        parent_ctx = resolve_parent_batches_for_institution(
            client,
            institution_id,
            batches=batches,
            academic_batches=wave1["academic_batches"],
            programs=wave1["programs"],
            departments=wave1["departments"],
        )
        if not polls:
            return {
                "batchPreferences": {},
                "parentBatchPreferences": {},
                "traceability": [],
                "excluded": [],
                "conflicts": [],
                "lowParticipationAlerts": [],
                "advisorySuggestions": [],
            }

        meta_rows = wave1["meta_rows"]
        meta_by_poll: Dict[str, Dict[str, Any]] = {}
        option_keys_by_poll: Dict[str, Dict[str, str]] = {}
        for mr in meta_rows:
            cat = str(mr.get("category") or "")
            pid = cat.split("poll_meta:", 1)[1] if cat.startswith("poll_meta:") else ""
            try:
                parsed = json.loads(mr.get("comment") or "")
            except Exception:
                parsed = None
            if pid and isinstance(parsed, dict) and pid not in meta_by_poll:
                meta_by_poll[pid] = parsed
                if isinstance(parsed.get("option_keys_by_id"), dict):
                    option_keys_by_poll[pid] = parsed["option_keys_by_id"]

        for p in polls:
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
                ):
                    if p.get(k) is None and m.get(k) is not None:
                        p[k] = m[k]

        approved_closed_ids = [
            p["id"]
            for p in polls
            if p.get("status") == "Closed" and p.get("optimizer_approval_status") == "approved_for_optimizer"
        ]
        if not approved_closed_ids:
            return compute_batch_preferences_from_records(
                polls=polls,
                options=[],
                votes=[],
                batches=batches,
                weights_influence=weights_influence,
                low_participation_threshold=low_participation_threshold,
                scoped_batch_ids=scoped_batch_ids,
                scoped_term_ids=scoped_term_ids,
                section_to_parent_id=parent_ctx["sectionToParentId"],
                parent_batches=parent_ctx["parentBatches"],
                included_poll_ids=included_poll_ids,
                excluded_poll_ids=excluded_poll_ids,
                option_keys_by_poll=option_keys_by_poll,
                institution_id=institution_id,
            )

        poll_ids_filter = f"in.({','.join(approved_closed_ids)})"
        wave2 = run_parallel(
            {
                "options": lambda: client.select(
                    "poll_options",
                    filters={"poll_id": poll_ids_filter},
                ),
                "votes": lambda: client.select(
                    "poll_votes",
                    filters={"poll_id": poll_ids_filter},
                    select="poll_id,option_id,student_user_id,batch_id",
                ),
            }
        )
        options = wave2["options"]
        votes = wave2["votes"]
        if scoped_batch_ids is not None:
            scoped_ab_ids = {parent_ctx["sectionToParentId"].get(bid, bid) for bid in scoped_batch_ids}
            votes = [
                v
                for v in votes
                if str(v.get("batch_id") or "") in scoped_batch_ids
                or parent_ctx["sectionToParentId"].get(str(v.get("batch_id") or ""), "") in scoped_ab_ids
            ]
    except SupabaseQueryError:
        if raise_on_error:
            raise
        return {
            "batchPreferences": {},
            "parentBatchPreferences": {},
            "traceability": [],
            "excluded": [],
            "conflicts": [],
            "lowParticipationAlerts": [],
            "advisorySuggestions": [],
        }

    return compute_batch_preferences_from_records(
        polls=polls,
        options=options,
        votes=votes,
        batches=batches,
        weights_influence=weights_influence,
        low_participation_threshold=low_participation_threshold,
        scoped_batch_ids=scoped_batch_ids,
        scoped_term_ids=scoped_term_ids,
        section_to_parent_id=parent_ctx["sectionToParentId"],
        parent_batches=parent_ctx["parentBatches"],
        included_poll_ids=included_poll_ids,
        excluded_poll_ids=excluded_poll_ids,
        option_keys_by_poll=option_keys_by_poll,
        institution_id=institution_id,
    )
