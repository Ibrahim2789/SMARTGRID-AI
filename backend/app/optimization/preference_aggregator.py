"""
Student Preference Aggregation Module (preference_aggregator.py).
Aggregates closed and admin-approved student polls into normalized, batch-fair soft preferences
for integration into SmartGrid AI timetable optimization algorithms.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import json
import re
from typing import Any, Dict, List, Optional, Set

from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client

ALLOWED_POLL_CATEGORIES = {
    "preferred_lecture_timing",
    "lecture_timing",
    "preferred_free_day",
    "lab_timing_preferences",
    "lab_timing",
    "break_schedule_preference",
    "break_and_daily_schedule_preferences",
    "break_preferences",
    "compactness",
    "alternative_scheduling",
    "general_suggestion",
}

_DAY_PATTERNS = (
    ("Mon", re.compile(r"\bmon(day)?\b", re.IGNORECASE)),
    ("Tue", re.compile(r"\btue(sday)?\b", re.IGNORECASE)),
    ("Wed", re.compile(r"\bwed(nesday)?\b", re.IGNORECASE)),
    ("Thu", re.compile(r"\bthu(rsday)?\b", re.IGNORECASE)),
    ("Fri", re.compile(r"\bfri(day)?\b", re.IGNORECASE)),
    ("Sat", re.compile(r"\bsat(urday)?\b", re.IGNORECASE)),
)


def _normalize_poll_category(raw_cat: str) -> str:
    c = str(raw_cat or "general_suggestion").strip().lower()
    if c in ("break_and_daily_schedule_preferences", "break_preferences", "compactness"):
        return "break_schedule_preference"
    if c == "lecture_timing":
        return "preferred_lecture_timing"
    if c == "lab_timing":
        return "lab_timing_preferences"
    return c


def _interpret_winning_option(norm_cat: str, winning_opt_label: str) -> Dict[str, Any]:
    """Deterministically translate an approved winning option within its own category only."""
    label = str(winning_opt_label or "").strip()
    lower = label.lower()
    updates: Dict[str, Any] = {}

    if norm_cat in ("preferred_lecture_timing", "alternative_scheduling"):
        # Positive negative-phrasing guards first ("no 8am", "avoid early", "after 9")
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
        elif "midday" in lower or "mid-day" in lower or "noon" in lower:
            updates["preferred_time_window"] = "midday"
        elif "afternoon" in lower or "evening" in lower or "2:00" in lower or "14:00" in lower:
            updates["preferred_time_window"] = "afternoon"
        elif "balanced" in lower or "spread" in lower or "no preference" in lower or "flexible" in lower:
            updates["preferred_time_window"] = "balanced"

        if explicit_avoid_early:
            updates["avoid_early_8am"] = True
        elif explicit_allow_early:
            updates["avoid_early_8am"] = False

        if explicit_avoid_late:
            updates["avoid_late_after_4pm"] = True
        elif explicit_allow_late:
            updates["avoid_late_after_4pm"] = False

        # Alternative scheduling may also nominate preferred days or a free day if explicitly named
        if norm_cat == "alternative_scheduling":
            matched_days = [code for code, pat in _DAY_PATTERNS if pat.search(lower)]
            if matched_days and "free" in lower:
                updates["preferred_free_day"] = matched_days[0]
            elif matched_days and len(matched_days) >= 2:
                updates["preferred_days"] = matched_days

    elif norm_cat == "preferred_free_day":
        if "no free" in lower or "none" in lower or "no preference" in lower:
            updates["preferred_free_day"] = None
        else:
            for day_code, pat in _DAY_PATTERNS:
                if pat.search(lower):
                    updates["preferred_free_day"] = day_code
                    break

    elif norm_cat == "lab_timing_preferences":
        if "continuous" in lower or "3-hour" in lower or "3 hour" in lower or "single block" in lower or "uninterrupted" in lower:
            updates["preferred_lab_window"] = "continuous_block"
        elif "morning" in lower or re.search(r"\bam\b", lower):
            updates["preferred_lab_window"] = "morning"
        elif "afternoon" in lower or re.search(r"\bpm\b", lower) or "after lunch" in lower:
            updates["preferred_lab_window"] = "afternoon"

    elif norm_cat == "break_schedule_preference":
        if (
            "compact" in lower
            or "minimum" in lower
            or "minimal gap" in lower
            or "no gap" in lower
            or "back-to-back" in lower
            or "back to back" in lower
        ):
            updates["break_schedule_preference"] = "compact"
            updates["prefer_compact_schedule"] = True
            updates["max_acceptable_gap_minutes"] = 30
        elif "balanced" in lower or "spread" in lower or "break" in lower or "spaced" in lower or "gap" in lower:
            updates["break_schedule_preference"] = "balanced"
            updates["prefer_compact_schedule"] = False
            updates["max_acceptable_gap_minutes"] = 60

    return updates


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
) -> Dict[str, Any]:
    """
    Pure, deterministic aggregation function that filters closed + admin-approved polls,
    tallies per-batch votes (preventing large batches from drowning out small batches),
    excludes zero-vote, out-of-scope, expired, and advisory general_suggestion polls,
    dampens low-participation polls, detects ties/conflicts, resolves overlapping
    same-category polls, and outputs normalized batch preferences + full audit traceability.
    """
    weights_influence = max(0.0, min(1.0, float(weights_influence)))
    low_participation_threshold = max(1.0, min(100.0, float(low_participation_threshold)))
    now_str = current_iso or datetime.now(timezone.utc).isoformat()

    batch_student_counts = {str(b["id"]): max(1, int(b.get("student_count") or b.get("size") or 60)) for b in batches}
    batch_codes = {str(b["id"]): str(b.get("code") or b["id"]) for b in batches}
    options_by_poll: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for o in options:
        options_by_poll[str(o["poll_id"])].append(o)

    votes_by_poll: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for v in votes:
        votes_by_poll[str(v["poll_id"])].append(v)

    # Sort deterministically by newest closed_at/updated_at then poll_id
    sorted_polls = sorted(
        polls,
        key=lambda p: (
            str(p.get("closed_at") or p.get("updated_at") or p.get("created_at") or ""),
            str(p.get("id") or ""),
        ),
        reverse=True,
    )

    batch_preferences: Dict[str, Dict[str, Any]] = {}
    traceability: List[Dict[str, Any]] = []
    excluded: List[Dict[str, Any]] = []
    conflicts: List[Dict[str, Any]] = []
    low_participation_alerts: List[Dict[str, Any]] = []
    advisory_suggestions: List[Dict[str, Any]] = []
    applied_category_best: Dict[tuple, Dict[str, Any]] = {}

    for poll in sorted_polls:
        p_id = str(poll["id"])
        p_status = str(poll.get("status") or "")
        p_approval = str(poll.get("optimizer_approval_status") or "pending_review")
        p_cat = str(poll.get("poll_category") or "general_suggestion").strip().lower()
        norm_cat = _normalize_poll_category(p_cat)
        p_term_id = str(poll.get("term_id") or poll.get("termId") or "").strip()
        p_expires_at = _normalize_iso_timestamp(poll.get("expires_at") or poll.get("expiresAt") or poll.get("optimizer_valid_until"))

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
            # General free-form suggestions remain strictly advisory and NEVER modify optimizer preferences.
            advisory_suggestions.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "batchId": poll.get("batch_id"),
                "status": "advisory_only",
            })
            excluded.append({
                "pollId": p_id,
                "pollTitle": poll.get("title", ""),
                "pollCategory": p_cat,
                "reason": "advisory_only_general_suggestion",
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

        target_scope = poll.get("target_scope") or "all_batches"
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

        # Count votes per batch AND globally, deduplicating student ballots defensively
        votes_by_option: Dict[str, int] = defaultdict(int)
        batch_votes: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
        batch_participants: Dict[str, Set[str]] = defaultdict(set)
        seen_voters: Set[str] = set()

        for idx, v in enumerate(poll_votes):
            opt_id = str(v["option_id"])
            voter_id = str(v.get("student_user_id") or f"anon-{idx}")
            if v.get("student_user_id") and voter_id in seen_voters:
                continue
            seen_voters.add(voter_id)

            b_id = str(v.get("batch_id") or poll.get("batch_id") or "")
            votes_by_option[opt_id] += 1
            if b_id:
                batch_votes[b_id][opt_id] += 1
                batch_participants[b_id].add(voter_id)

        eligible_bids: List[str] = []
        if target_scope == "submitting_batch" and poll.get("batch_id"):
            eligible_bids = [str(poll["batch_id"])]
        elif target_scope == "selected_batches" and target_batch_ids:
            eligible_bids = [str(x) for x in target_batch_ids]
        else:
            eligible_bids = list(batch_student_counts.keys())

        if scoped_batch_ids is not None:
            eligible_bids = [bid for bid in eligible_bids if bid in scoped_batch_ids]
            if not eligible_bids:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "reason": "outside_generation_scope",
                })
                continue

        opt_label_by_id = {str(o["id"]): str(o["label"]) for o in poll_opts}

        for b_id in eligible_bids:
            b_opt_counts = batch_votes.get(b_id, {})
            b_total_votes = sum(b_opt_counts.values())
            if b_total_votes == 0:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "batchId": b_id,
                    "reason": "zero_votes_in_batch",
                })
                continue

            max_opt_votes = max(b_opt_counts.values())
            tied_opt_ids = [oid for oid, cnt in b_opt_counts.items() if cnt == max_opt_votes]
            # Per-batch democratic winner (breaks exact ties deterministically by global votes then option id)
            b_win_opt_id = max(
                b_opt_counts.keys(),
                key=lambda oid: (b_opt_counts[oid], votes_by_option.get(oid, 0), oid),
            )
            winning_opt_label = opt_label_by_id.get(b_win_opt_id, "")
            b_win_votes = b_opt_counts[b_win_opt_id]
            win_percentage = round((b_win_votes / b_total_votes) * 100.0, 1)

            if len(tied_opt_ids) > 1:
                conflicts.append({
                    "type": "tie_in_batch_poll",
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": norm_cat,
                    "batchId": b_id,
                    "batchCode": batch_codes.get(b_id, b_id),
                    "tiedOptions": [opt_label_by_id.get(oid, oid) for oid in tied_opt_ids],
                    "resolvedOption": winning_opt_label,
                    "votesEach": max_opt_votes,
                })

            st_count = batch_student_counts.get(b_id, 60)
            parts = len(batch_participants.get(b_id, set()))
            part_pct = min(100.0, round((parts / max(1, st_count)) * 100.0, 1))
            is_low = part_pct < low_participation_threshold

            if is_low:
                low_participation_alerts.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": norm_cat,
                    "batchId": b_id,
                    "batchCode": batch_codes.get(b_id, b_id),
                    "participationPercentage": part_pct,
                    "threshold": low_participation_threshold,
                })

            # Monotonic participation confidence: [0.15..1.0], damped below threshold
            raw_conf = 0.15 + 0.85 * (part_pct / 100.0)
            confidence = round(min(1.0, raw_conf * (0.45 if is_low else 1.0)), 3)
            effective_strength = round(confidence * (win_percentage / 100.0) * weights_influence, 3)

            interpreted = _interpret_winning_option(norm_cat, winning_opt_label)
            if not interpreted:
                excluded.append({
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "batchId": b_id,
                    "reason": f"unrecognized_option_for_category ({winning_opt_label})",
                })
                continue

            # Resolve overlapping polls in the same semantic category for the same batch
            prev_applied = applied_category_best.get((b_id, norm_cat))
            if prev_applied is not None:
                if prev_applied.get("winningOption") != winning_opt_label:
                    conflicts.append({
                        "type": "conflicting_poll_preferences",
                        "pollCategory": norm_cat,
                        "batchId": b_id,
                        "batchCode": batch_codes.get(b_id, b_id),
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
                        "batchId": b_id,
                        "reason": f"superseded_by_stronger_poll ({effective_strength} <= {prev_applied['strength']})",
                    })
                    continue

            applied_category_best[(b_id, norm_cat)] = {
                "strength": effective_strength,
                "pollId": p_id,
                "winningOption": winning_opt_label,
            }

            # Neutral baseline so unvoted categories never impose phantom penalties!
            b_prefs = batch_preferences.setdefault(
                b_id,
                {
                    "batch_id": b_id,
                    "preferred_time_window": None,
                    "avoid_early_8am": None,
                    "avoid_late_after_4pm": None,
                    "max_acceptable_gap_minutes": None,
                    "preferred_free_day": None,
                    "preferred_lab_window": None,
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

            # Update existing traceability entry if superseded within same batch/category
            traceability = [
                t for t in traceability
                if not (t.get("batchId") == b_id and t.get("affectedDimension") == norm_cat)
            ]
            traceability.append(
                {
                    "pollId": p_id,
                    "pollTitle": poll.get("title", ""),
                    "pollCategory": p_cat,
                    "affectedDimension": norm_cat,
                    "batchId": b_id,
                    "winningOption": winning_opt_label,
                    "winPercentage": win_percentage,
                    "participationPercentage": part_pct,
                    "participationConfidence": confidence,
                    "preferenceStrength": effective_strength,
                    "normalizedWeight": round(effective_strength, 3),
                    "isLowParticipation": is_low,
                    "votesInBatch": b_total_votes,
                    "enrolledInBatch": st_count,
                }
            )

    return {
        "batchPreferences": batch_preferences,
        "traceability": traceability,
        "excluded": excluded,
        "conflicts": conflicts,
        "lowParticipationAlerts": low_participation_alerts,
        "advisorySuggestions": advisory_suggestions,
    }


def aggregate_approved_voting_preferences(
    institution_id: str,
    weights_influence: float = 0.65,
    low_participation_threshold: float = 25.0,
    client: Optional[Any] = None,
    scoped_batch_ids: Optional[Set[str]] = None,
    scoped_term_ids: Optional[Set[str]] = None,
    raise_on_error: bool = False,
) -> Dict[str, Any]:
    """
    Fetches institution polls, computes participation confidence, option vote shares,
    and translates closed admin-approved polls into normalized batch preferences + traceability.
    """
    if not institution_id:
        return {
            "batchPreferences": {},
            "traceability": [],
            "excluded": [],
            "conflicts": [],
            "lowParticipationAlerts": [],
            "advisorySuggestions": [],
        }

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
            }
        )
        polls = wave1["polls"]
        if not polls:
            return {
                "batchPreferences": {},
                "traceability": [],
                "excluded": [],
                "conflicts": [],
                "lowParticipationAlerts": [],
                "advisorySuggestions": [],
            }

        meta_rows = wave1["meta_rows"]
        meta_by_poll: Dict[str, Dict[str, Any]] = {}
        for mr in meta_rows:
            cat = str(mr.get("category") or "")
            pid = cat.split("poll_meta:", 1)[1] if cat.startswith("poll_meta:") else ""
            try:
                parsed = json.loads(mr.get("comment") or "")
            except Exception:
                parsed = None
            if pid and isinstance(parsed, dict) and pid not in meta_by_poll:
                meta_by_poll[pid] = parsed
        for p in polls:
            m = meta_by_poll.get(p["id"])
            if m:
                for k in (
                    "poll_category",
                    "target_batch_ids",
                    "optimizer_approval_status",
                    "optimizer_rejection_reason",
                    "term_id",
                    "section_code",
                    "expires_at",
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
                batches=[],
                weights_influence=weights_influence,
                low_participation_threshold=low_participation_threshold,
                scoped_batch_ids=scoped_batch_ids,
                scoped_term_ids=scoped_term_ids,
            )

        poll_ids_filter = f"in.({','.join(approved_closed_ids)})"
        wave2 = run_parallel(
            {
                "options": lambda: client.select(
                    "poll_options",
                    filters={"poll_id": poll_ids_filter},
                    select="id,poll_id,label,sort_order",
                ),
                "votes": lambda: client.select(
                    "poll_votes",
                    filters={"poll_id": poll_ids_filter},
                    select="poll_id,option_id,student_user_id,batch_id",
                ),
                "batches": lambda: client.select(
                    "batches",
                    filters={"institution_id": f"eq.{institution_id}"},
                    select="id,code,student_count",
                ),
            }
        )
        options = wave2["options"]
        votes = wave2["votes"]
        batches = wave2["batches"]
        if scoped_batch_ids is not None:
            batches = [b for b in batches if str(b.get("id") or "") in scoped_batch_ids]
            votes = [v for v in votes if str(v.get("batch_id") or "") in scoped_batch_ids]
    except SupabaseQueryError:
        if raise_on_error:
            raise
        return {
            "batchPreferences": {},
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
    )
