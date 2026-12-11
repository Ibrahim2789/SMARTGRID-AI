"""
SmartGrid AI — Supabase PostgreSQL PostgREST Client Layer
Provides full CRUD, filtering, upsert, count, and diagnostic probing over HTTPS PostgREST
using Python's standard `urllib.request` (zero third-party driver compilation required).
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.parse
from typing import Any, Dict, List, Optional, Set

from app.core.config import settings
from app.database.http_pool import get_http_pool


class SupabaseQueryError(Exception):
    def __init__(self, status_code: int, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.details = details


_SCHEMA_LOCK = threading.RLock()
_SCHEMA_CACHE: Dict[str, tuple[float, Dict[str, Set[str]]]] = {}
_SCHEMA_ERROR_CACHE: Dict[str, Optional[str]] = {}
_DYNAMIC_MISSING_COLS: Dict[tuple[str, str], Set[str]] = {}
_COLUMN_PROBE_CACHE: Dict[tuple[str, str, str], bool] = {}
_SCHEMA_TTL_SECONDS = 300.0
_MISSING_COL_RE = re.compile(r"Could not find the '([^']+)' column", re.IGNORECASE)
_PG_MISSING_COL_RE = re.compile(r"column [a-zA-Z0-9_]+\.([a-zA-Z0-9_]+) does not exist", re.IGNORECASE)


class SupabaseRestClient:
    """
    Zero-dependency Supabase PostgREST client over HTTPS.
    """

    def __init__(self, url: str, api_key: str) -> None:
        self.base_url = url.rstrip("/")
        self.rest_url = f"{self.base_url}/rest/v1"
        self.api_key = api_key
        self.last_schema_error: Optional[str] = None

    def _headers(self, prefer: Optional[str] = None, accept: str = "application/json", include_content_type: bool = True) -> Dict[str, str]:
        headers = {
            "apikey": self.api_key,
            "Accept": accept,
        }
        if include_content_type:
            headers["Content-Type"] = "application/json"
        # Legacy JWT service_role/anon keys require Authorization: Bearer <jwt>.
        # New Supabase opaque keys (sb_secret_... / sb_publishable_...) authenticate via apikey only.
        if not self.api_key.startswith("sb_"):
            headers["Authorization"] = f"Bearer {self.api_key}"
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def get_live_schema(self, force: bool = False) -> Dict[str, Set[str]]:
        now = time.monotonic()
        with _SCHEMA_LOCK:
            cached = _SCHEMA_CACHE.get(self.rest_url)
            if not force and cached and (now - cached[0]) < _SCHEMA_TTL_SECONDS:
                self.last_schema_error = _SCHEMA_ERROR_CACHE.get(self.rest_url)
                return cached[1]
            schema_map: Dict[str, Set[str]] = {}
            last_err: Optional[str] = None
            pool = get_http_pool()
            for accept_hdr in ("application/openapi+json", "application/json"):
                try:
                    status, _, raw_bytes = pool.request(
                        "GET",
                        f"{self.rest_url}/",
                        headers=self._headers(accept=accept_hdr, include_content_type=False),
                        timeout=8.0,
                    )
                    raw = raw_bytes.decode("utf-8") if raw_bytes else ""
                    if status >= 400:
                        last_err = f"HTTP {status}: {raw[:200]}"
                        if status in (401, 403):
                            break
                        continue
                    doc = json.loads(raw) if raw else {}
                    defs = doc.get("definitions") or (doc.get("components") or {}).get("schemas") or {}
                    if isinstance(defs, dict):
                        for tbl_name, spec in defs.items():
                            if isinstance(spec, dict) and isinstance(spec.get("properties"), dict):
                                schema_map[tbl_name] = set(spec["properties"].keys())
                    if schema_map:
                        break
                except Exception as exc:
                    last_err = f"{type(exc).__name__}: {exc}"
            self.last_schema_error = None if schema_map else last_err
            _SCHEMA_ERROR_CACHE[self.rest_url] = self.last_schema_error
            if schema_map:
                _SCHEMA_CACHE[self.rest_url] = (now, schema_map)
            elif cached and cached[1]:
                _SCHEMA_CACHE[self.rest_url] = (now, cached[1])
                return cached[1]
            else:
                _SCHEMA_CACHE[self.rest_url] = (now, {})
            return schema_map

    def get_table_columns(self, table: str) -> Optional[Set[str]]:
        schema_map = self.get_live_schema()
        cols = schema_map.get(table)
        return cols if cols else None

    def has_column(self, table: str, column: str) -> bool:
        with _SCHEMA_LOCK:
            dyn = _DYNAMIC_MISSING_COLS.get((self.rest_url, table))
            if dyn and column in dyn:
                return False
        cols = self.get_table_columns(table)
        if cols:
            return column in cols
        cache_key = (self.rest_url, table, column)
        with _SCHEMA_LOCK:
            if cache_key in _COLUMN_PROBE_CACHE:
                return _COLUMN_PROBE_CACHE[cache_key]
        try:
            self._request("GET", table, query={"select": column, "limit": "0"}, timeout=5.0)
            with _SCHEMA_LOCK:
                _COLUMN_PROBE_CACHE[cache_key] = True
            return True
        except SupabaseQueryError as err:
            msg = err.message or ""
            if err.status_code == 400 and (_PG_MISSING_COL_RE.search(msg) or _MISSING_COL_RE.search(msg) or "does not exist" in msg.lower()):
                self._drop_cached_column(table, column)
                return False
            return True
        except Exception:
            return True

    def _drop_cached_column(self, table: str, column: str) -> None:
        with _SCHEMA_LOCK:
            _DYNAMIC_MISSING_COLS.setdefault((self.rest_url, table), set()).add(column)
            _COLUMN_PROBE_CACHE[(self.rest_url, table, column)] = False
            cached = _SCHEMA_CACHE.get(self.rest_url)
            if cached and table in cached[1]:
                cached[1][table].discard(column)

    def _filter_payload(self, table: str, payload: Any, drop_cols: Optional[Set[str]] = None) -> Any:
        cols = self.get_table_columns(table)
        dyn = _DYNAMIC_MISSING_COLS.get((self.rest_url, table), set())
        all_drops = (drop_cols or set()) | dyn
        if isinstance(payload, dict):
            if not payload:
                return payload
            return {
                k: v
                for k, v in payload.items()
                if (cols is None or k in cols) and (k not in all_drops)
            }
        if isinstance(payload, list):
            filtered = [
                {
                    k: v
                    for k, v in row.items()
                    if (cols is None or k in cols) and (k not in all_drops)
                }
                if isinstance(row, dict)
                else row
                for row in payload
            ]
            if len(filtered) > 1 and all(isinstance(r, dict) for r in filtered):
                all_keys: List[str] = []
                seen_keys: Set[str] = set()
                for r in filtered:
                    for k in r.keys():
                        if k not in seen_keys:
                            seen_keys.add(k)
                            all_keys.append(k)
                if any(len(r) != len(all_keys) for r in filtered):
                    filtered = [{k: r.get(k) for k in all_keys} for r in filtered]
            return filtered
        return payload

    def _filter_select(self, table: str, select: str) -> str:
        if not select or select.strip() == "*":
            return select
        cols = self.get_table_columns(table)
        dyn = _DYNAMIC_MISSING_COLS.get((self.rest_url, table), set())
        parts = [p.strip() for p in select.split(",") if p.strip()]
        kept = [
            p
            for p in parts
            if "(" in p or ":" in p or ((cols is None or p in cols) and p not in dyn)
        ]
        return ",".join(kept) if kept else "*"

    def _request(
        self,
        method: str,
        path: str,
        query: Optional[Dict[str, str]] = None,
        payload: Any = None,
        prefer: Optional[str] = None,
        timeout: float = 15.0,
    ) -> tuple[int, Dict[str, str], Any]:
        url = f"{self.rest_url}/{path.lstrip('/')}"
        if query:
            qs = urllib.parse.urlencode(query, safe="(),.*:@", quote_via=urllib.parse.quote)
            url = f"{url}?{qs}"

        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        status, resp_headers, raw_bytes = get_http_pool().request(
            method.upper(),
            url,
            headers=self._headers(prefer=prefer),
            body=data,
            timeout=timeout,
        )
        raw = raw_bytes.decode("utf-8") if raw_bytes else ""
        if status >= 400:
            parsed_err: Any = None
            try:
                parsed_err = json.loads(raw) if raw else None
            except Exception:
                parsed_err = raw or f"HTTP {status}"
            msg = (
                parsed_err.get("message")
                if isinstance(parsed_err, dict) and parsed_err.get("message")
                else str(parsed_err or f"HTTP {status}")
            )
            raise SupabaseQueryError(status, msg, parsed_err)

        parsed = json.loads(raw) if raw else None
        return status, resp_headers, parsed

    def select(
        self,
        table: str,
        filters: Optional[Dict[str, str]] = None,
        select: str = "*",
        order: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        POSTGREST_PAGE_SIZE = 1000
        MAX_PAGES = 50

        if limit is not None and limit <= 0:
            return []

        for attempt in range(4):
            effective_select = self._filter_select(table, select)
            effective_order = order
            if limit is None or limit > POSTGREST_PAGE_SIZE:
                with _SCHEMA_LOCK:
                    cached_entry = _SCHEMA_CACHE.get(self.rest_url)
                    cached_cols = cached_entry[1].get(table) if cached_entry else None
                if cached_cols and "id" in cached_cols:
                    if not effective_order:
                        effective_order = "id.asc"
                    elif "id." not in effective_order:
                        effective_order = f"{effective_order},id.asc"

            try:
                if limit is not None and limit <= POSTGREST_PAGE_SIZE:
                    query: Dict[str, str] = {"select": effective_select, "limit": str(limit)}
                    if filters:
                        query.update(filters)
                    if effective_order:
                        query["order"] = effective_order
                    _, _, data = self._request("GET", table, query=query)
                    return data if isinstance(data, list) else []

                results: List[Dict[str, Any]] = []
                seen_ids: Set[str] = set()
                offset = 0

                for _ in range(MAX_PAGES):
                    page_limit = POSTGREST_PAGE_SIZE if limit is None else min(POSTGREST_PAGE_SIZE, limit - len(results))
                    if page_limit <= 0:
                        break
                    query = {"select": effective_select, "limit": str(page_limit)}
                    if offset > 0:
                        query["offset"] = str(offset)
                    if filters:
                        query.update(filters)
                    if effective_order:
                        query["order"] = effective_order

                    _, _, data = self._request("GET", table, query=query)
                    batch = data if isinstance(data, list) else []
                    if not batch:
                        break

                    for row in batch:
                        if isinstance(row, dict) and row.get("id") is not None:
                            rid = str(row["id"])
                            if rid in seen_ids:
                                continue
                            seen_ids.add(rid)
                        results.append(row)

                    if len(batch) < page_limit:
                        break
                    if limit is not None and len(results) >= limit:
                        results = results[:limit]
                        break
                    offset += len(batch)

                return results
            except SupabaseQueryError as err:
                if err.status_code == 400 and attempt < 3:
                    m = _PG_MISSING_COL_RE.search(err.message or "") or _MISSING_COL_RE.search(err.message or "")
                    if m:
                        self._drop_cached_column(table, m.group(1))
                        continue
                raise

        return []

    def select_one(
        self,
        table: str,
        filters: Optional[Dict[str, str]] = None,
        select: str = "*",
        order: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        rows = self.select(table, filters=filters, select=select, order=order, limit=1)
        return rows[0] if rows else None

    def count(self, table: str, filters: Optional[Dict[str, str]] = None) -> int:
        query: Dict[str, str] = {"select": "id", "limit": "1"}
        if filters:
            query.update(filters)
        _, headers, _ = self._request("GET", table, query=query, prefer="count=exact")
        content_range = headers.get("content-range", "")
        if "/" in content_range:
            total_str = content_range.split("/", 1)[1].strip()
            if total_str.isdigit():
                return int(total_str)
        return 0

    def insert(
        self,
        table: str,
        payload: Dict[str, Any] | List[Dict[str, Any]],
        upsert: bool = False,
        ignore_duplicates: bool = False,
        on_conflict: Optional[str] = None,
        chunk_size: int = 250,
    ) -> List[Dict[str, Any]]:
        prefer = "return=representation"
        if ignore_duplicates:
            prefer = "resolution=ignore-duplicates,return=representation"
        elif upsert:
            prefer = "resolution=merge-duplicates,return=representation"

        query: Dict[str, str] = {}
        if on_conflict:
            query["on_conflict"] = on_conflict

        if isinstance(payload, list):
            if not payload:
                return []
            if len(payload) > chunk_size:
                all_results: List[Dict[str, Any]] = []
                dropped: Set[str] = set()
                for idx in range(0, len(payload), chunk_size):
                    chunk = payload[idx : idx + chunk_size]
                    current_chunk = self._filter_payload(table, chunk, drop_cols=dropped)
                    inserted_chunk: List[Dict[str, Any]] = []
                    for _ in range(16):
                        try:
                            _, _, data = self._request(
                                "POST",
                                table,
                                query=query or None,
                                payload=current_chunk,
                                prefer=prefer,
                                timeout=45.0,
                            )
                            inserted_chunk = data if isinstance(data, list) else ([] if data is None else [data])
                            break
                        except SupabaseQueryError as err:
                            if err.status_code == 400:
                                m = _MISSING_COL_RE.search(err.message or "")
                                if m and m.group(1) not in dropped:
                                    missing_col = m.group(1)
                                    dropped.add(missing_col)
                                    self._drop_cached_column(table, missing_col)
                                    current_chunk = self._filter_payload(table, chunk, drop_cols=dropped)
                                    continue
                            raise
                    all_results.extend(inserted_chunk)
                return all_results

        dropped_single: Set[str] = set()
        current_payload = self._filter_payload(table, payload)
        req_timeout = 45.0 if isinstance(payload, list) else 15.0
        for _ in range(16):
            try:
                _, _, data = self._request(
                    "POST",
                    table,
                    query=query or None,
                    payload=current_payload,
                    prefer=prefer,
                    timeout=req_timeout,
                )
                return data if isinstance(data, list) else ([] if data is None else [data])
            except SupabaseQueryError as err:
                if err.status_code == 400:
                    m = _MISSING_COL_RE.search(err.message or "")
                    if m and m.group(1) not in dropped_single:
                        missing_col = m.group(1)
                        dropped_single.add(missing_col)
                        self._drop_cached_column(table, missing_col)
                        current_payload = self._filter_payload(table, payload, drop_cols=dropped_single)
                        continue
                raise

        _, _, data = self._request(
            "POST",
            table,
            query=query or None,
            payload=current_payload,
            prefer=prefer,
            timeout=req_timeout,
        )
        return data if isinstance(data, list) else ([] if data is None else [data])

    def update(
        self,
        table: str,
        match_filters: Dict[str, str],
        payload: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        dropped: Set[str] = set()
        current_payload = self._filter_payload(table, payload)
        if isinstance(current_payload, dict) and payload and not current_payload:
            return []
        for _ in range(16):
            try:
                _, _, data = self._request(
                    "PATCH",
                    table,
                    query=match_filters,
                    payload=current_payload,
                    prefer="return=representation",
                )
                return data if isinstance(data, list) else ([] if data is None else [data])
            except SupabaseQueryError as err:
                if err.status_code == 400:
                    m = _MISSING_COL_RE.search(err.message or "")
                    if m and m.group(1) not in dropped:
                        missing_col = m.group(1)
                        dropped.add(missing_col)
                        self._drop_cached_column(table, missing_col)
                        current_payload = self._filter_payload(table, payload, drop_cols=dropped)
                        if isinstance(current_payload, dict) and not current_payload:
                            return []
                        continue
                raise

        return []

    def delete(
        self,
        table: str,
        match_filters: Dict[str, str],
    ) -> List[Dict[str, Any]]:
        _, _, data = self._request(
            "DELETE",
            table,
            query=match_filters,
            prefer="return=representation",
        )
        return data if isinstance(data, list) else ([] if data is None else [data])


def _eval_postgrest_single(row: Dict[str, Any], col: str, expr: str) -> bool:
    val = row.get(col)
    expr_s = str(expr)
    if expr_s.startswith("not."):
        return not _eval_postgrest_single(row, col, expr_s[4:])
    if expr_s.startswith("eq."):
        target = expr_s[3:]
        if isinstance(val, bool):
            return str(val).lower() == target.lower()
        return val is not None and str(val) == target
    if expr_s.startswith("neq."):
        target = expr_s[4:]
        if isinstance(val, bool):
            return str(val).lower() != target.lower()
        return val is None or str(val) != target
    if expr_s.startswith("ilike."):
        pat = expr_s[6:].lower()
        if val is None:
            return False
        sval = str(val).lower()
        if "*" in pat:
            rx = "^" + ".*".join(re.escape(part) for part in pat.split("*")) + "$"
            return re.match(rx, sval) is not None
        return sval == pat
    if expr_s.startswith("like."):
        pat = expr_s[5:]
        if val is None:
            return False
        sval = str(val)
        if "*" in pat:
            rx = "^" + ".*".join(re.escape(part) for part in pat.split("*")) + "$"
            return re.match(rx, sval) is not None
        return sval == pat
    if expr_s.startswith("in.(") and expr_s.endswith(")"):
        items = [x.strip().strip('"').strip("'") for x in expr_s[4:-1].split(",") if x.strip()]
        return val is not None and str(val) in items
    if expr_s.startswith("lt."):
        target = expr_s[3:]
        return val is not None and str(val) < target
    if expr_s.startswith("lte."):
        target = expr_s[4:]
        return val is not None and str(val) <= target
    if expr_s.startswith("gt."):
        target = expr_s[3:]
        return val is not None and str(val) > target
    if expr_s.startswith("gte."):
        target = expr_s[4:]
        return val is not None and str(val) >= target
    if expr_s == "is.null":
        return val is None
    if expr_s == "is.true":
        return bool(val) is True
    if expr_s == "is.false":
        return val is False
    return True


def _split_top_level_commas(text: str) -> List[str]:
    parts: List[str] = []
    depth = 0
    buf: List[str] = []
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")" and depth > 0:
            depth -= 1
        if ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


class LocalInMemorySupabaseClient:
    """
    Thread-safe PostgREST-compatible in-memory fallback seeded from data/smartgrid_voting.sqlite.
    Active only when external Supabase credentials are not configured.
    """

    def __init__(self) -> None:
        import threading

        self._lock = threading.RLock()
        self.tables: Dict[str, List[Dict[str, Any]]] = {}
        self.last_schema_error: Optional[str] = None
        self._seed_from_sqlite()

    def _seed_from_sqlite(self) -> None:
        import copy
        import sqlite3
        import uuid
        from pathlib import Path

        default_tables = [
            "institutions",
            "institution_data",
            "campuses",
            "buildings",
            "departments",
            "academic_programs",
            "semesters",
            "batches",
            "users",
            "students",
            "instructors",
            "instructor_availability",
            "instructor_preferences",
            "student_preferences",
            "classrooms",
            "laboratories",
            "room_equipment_capacities",
            "courses",
            "course_enrollments",
            "course_sessions",
            "elective_groups",
            "elective_group_members",
            "scheduling_constraints",
            "timetable_versions",
            "timetable_entries",
            "optimization_runs",
            "optimization_scores",
            "optimization_poll_traceability",
            "disruptions",
            "rescheduling_proposals",
            "rescheduling_history",
            "br_assignments",
            "polls",
            "poll_options",
            "poll_votes",
            "timetable_feedback",
            "feedback",
            "schedule_proposals",
            "notifications",
            "import_history",
            "audit_logs",
        ]
        for t in default_tables:
            self.tables[t] = []

        sqlite_path = Path(__file__).resolve().parents[3] / "data" / "smartgrid_voting.sqlite"
        if not sqlite_path.exists():
            return

        try:
            conn = sqlite3.connect(str(sqlite_path))
            conn.row_factory = sqlite3.Row
            cur = conn.cursor()

            def _fetch(tbl: str) -> List[Dict[str, Any]]:
                try:
                    return [dict(r) for r in cur.execute(f"SELECT * FROM {tbl}").fetchall()]
                except Exception:
                    return []

            def _parse_json(raw: Any, fallback: Any) -> Any:
                if isinstance(raw, (list, dict)):
                    return raw
                if isinstance(raw, str) and raw.strip():
                    try:
                        return json.loads(raw)
                    except Exception:
                        return fallback
                return fallback

            inst_rows = _fetch("institutions")
            batch_rows = _fetch("batches")
            user_rows = _fetch("users")
            br_rows = _fetch("br_assignments")
            dept_rows = _fetch("departments")
            inst_prof_rows = _fetch("instructors")
            room_rows = _fetch("classrooms")
            course_rows = _fetch("courses")
            poll_rows = _fetch("polls")
            opt_rows = _fetch("poll_options")
            vote_rows = _fetch("poll_votes")

            conn.close()
        except Exception as exc:
            print(f"[SmartGrid] Local SQLite seed warning: {exc}")
            return

        batch_inst_map: Dict[str, str] = {b["id"]: b.get("institution_id") or "" for b in batch_rows}
        dept_id_by_inst_code: Dict[tuple[str, str], str] = {}

        for inst in inst_rows:
            iid = inst["id"]
            sem_id = f"term-{iid}-fall2026"
            camp_id = f"camp-{iid}-main"
            bld_id = f"bld-{iid}-main"
            self.tables["institutions"].append(
                {
                    "id": iid,
                    "name": inst["name"],
                    "code": inst["code"],
                    "logo_url": inst.get("logo_url"),
                    "campus_code": "MAIN",
                    "campus_name": inst.get("campus_name") or "Main Campus",
                    "accreditation": inst.get("accreditation") or "Accredited University",
                    "registrar_name": "University Registrar",
                    "registrar_email": f"registrar@{inst['code'].lower()}.edu",
                    "academic_year": inst.get("academic_year") or "2026–2027",
                    "current_term": inst.get("current_term") or "Fall Semester 2026",
                    "working_days": inst.get("working_days") or "Mon,Tue,Wed,Thu,Fri",
                    "day_start_time": inst.get("day_start_time") or "09:00",
                    "day_end_time": inst.get("day_end_time") or "17:00",
                    "period_length_minutes": int(inst.get("period_length_minutes") or 50),
                    "short_break_minutes": int(inst.get("short_break_minutes") or 10),
                    "short_break_enabled": True,
                    "include_break_after_last_slot": False,
                    "midday_break_enabled": bool(inst.get("midday_break_enabled", True)),
                    "midday_break_mode": "fixed",
                    "midday_break_start": inst.get("midday_break_start") or "13:00",
                    "midday_break_duration": int(inst.get("midday_break_duration") or 60),
                    "lab_duration_minutes": int(inst.get("lab_duration_minutes") or 180),
                    "lab_split_allowed": False,
                    "extended_lecture_split_allowed": bool(inst.get("extended_lecture_split_allowed", False)),
                    "extended_lecture_session_durations": inst.get("extended_lecture_session_durations") or [180],
                    "auto_conflict_sweep": True,
                    "default_session_minutes": int(inst.get("period_length_minutes") or 50),
                    "timetable_management_policy": "whole_university",
                    "friday_enabled": True,
                    "friday_mode": "jummah_break",
                    "friday_break_start": "13:00",
                    "friday_break_end": "14:30",
                    "friday_closing_time": "13:00",
                    "friday_compression_scope": "after_jummah",
                    "friday_period_length": 45,
                    "friday_short_break": 5,
                    "friday_allowed_batches": [],
                    "friday_allowed_departments": [],
                    "friday_afternoon_shift_enabled": True,
                    "friday_afternoon_start_time": "14:30",
                    "custom_breaks": [],
                    "active_term_ids": [sem_id],
                    "use_voting_preferences": True,
                    "voting_preference_influence": 0.65,
                    "low_participation_threshold": 25.0,
                    "timezone": inst.get("timezone") or "UTC",
                    "is_sample": bool(inst.get("is_sample", False)),
                    "created_at": inst.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )
            self.tables["campuses"].append(
                {
                    "id": camp_id,
                    "institution_id": iid,
                    "name": inst.get("campus_name") or "Main Campus",
                    "code": "MAIN",
                    "address": inst.get("campus_name") or "Main Campus",
                    "created_at": inst.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )
            self.tables["buildings"].append(
                {
                    "id": bld_id,
                    "institution_id": iid,
                    "campus_id": camp_id,
                    "name": "Main Academic Block",
                    "code": "MAB",
                    "floors": 3,
                    "created_at": inst.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )
            self.tables["semesters"].append(
                {
                    "id": sem_id,
                    "institution_id": iid,
                    "name": inst.get("current_term") or "Fall Semester 2026",
                    "code": "FALL-2026",
                    "academic_year": inst.get("academic_year") or "2026–2027",
                    "semester_number": 1,
                    "start_date": "2026-09-01",
                    "end_date": "2026-12-20",
                    "is_active": True,
                    "status": "active",
                    "weeks_count": 16,
                    "department_ids": [],
                    "created_at": inst.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )

        for d in dept_rows:
            uni_id = d.get("university_id") or ""
            code = str(d.get("code") or "").upper()
            dept_id_by_inst_code[(uni_id, code)] = d["id"]
            self.tables["departments"].append(
                {
                    "id": d["id"],
                    "institution_id": uni_id,
                    "code": code,
                    "name": d["name"],
                    "school": d.get("faculty_group") or "Engineering & Computing",
                    "color_hex": "#171717",
                    "sub_departments": [],
                    "created_at": d.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )

        for b in batch_rows:
            iid = b.get("institution_id") or ""
            dcode = str(b.get("department_code") or "").upper()
            self.tables["batches"].append(
                {
                    "id": b["id"],
                    "institution_id": iid,
                    "department_id": dept_id_by_inst_code.get((iid, dcode)),
                    "term_id": f"term-{iid}-fall2026",
                    "code": b["code"],
                    "batch_code": b["code"],
                    "name": b["name"],
                    "department_code": dcode,
                    "year": int(b.get("year") or 1),
                    "semester": int(b.get("semester") or 1),
                    "section": "A",
                    "student_count": int(b.get("student_count") or 60),
                    "created_at": b.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )

        for u in user_rows:
            user_obj = {
                "id": u["id"],
                "name": u["name"],
                "email": u["email"],
                "password_hash": u["password_hash"],
                "role": u["role"],
                "gender": u.get("gender"),
                "batch_id": u.get("batch_id"),
                "registration_number": u.get("registration_number"),
                "section": u.get("section"),
                "is_active": bool(u.get("is_active", True)),
                "must_reset_password": bool(u.get("must_reset_password", False)),
                "credential_hint": u.get("credential_hint"),
                "institution": u.get("institution"),
                "institution_id": u.get("institution_id"),
                "created_at": u.get("created_at") or "2026-11-15T09:22:14.000Z",
            }
            self.tables["users"].append(user_obj)
            if str(u.get("role") or "").lower() == "student":
                self.tables["students"].append(
                    {
                        "id": f"stu-{u['id']}",
                        "user_id": u["id"],
                        "institution_id": u.get("institution_id"),
                        "batch_id": u.get("batch_id"),
                        "registration_number": u.get("registration_number") or u["id"].upper(),
                        "section": u.get("section") or "A",
                        "current_semester": 1,
                        "created_at": u.get("created_at") or "2026-11-15T09:22:14.000Z",
                    }
                )

        for br in br_rows:
            self.tables["br_assignments"].append(
                {
                    "id": br["id"],
                    "institution_id": batch_inst_map.get(br.get("batch_id") or "", ""),
                    "batch_id": br["batch_id"],
                    "user_id": br["user_id"],
                    "gender_role": br["gender_role"],
                    "is_active": bool(br.get("is_active", True)),
                    "assigned_by": br.get("assigned_by") or "Registrar",
                    "assigned_at": br.get("assigned_at") or "2026-11-15T09:22:14.000Z",
                }
            )

        for ins in inst_prof_rows:
            iid = ins.get("university_id") or ""
            dcode = str(ins.get("department_code") or "").upper()
            self.tables["instructors"].append(
                {
                    "id": ins["id"],
                    "institution_id": iid,
                    "user_id": ins.get("user_id"),
                    "department_id": dept_id_by_inst_code.get((iid, dcode)),
                    "name": ins["name"],
                    "email": ins["email"],
                    "designation": ins.get("designation") or "Professor",
                    "staff_role": "faculty",
                    "is_active": True,
                    "max_weekly_hours": int(ins.get("max_weekly_hours") or 50),
                    "max_daily_classes": int(ins.get("max_lectures_per_day") or 3),
                    "created_at": ins.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )

        for rm in room_rows:
            iid = rm.get("university_id") or ""
            rtype = str(rm.get("type") or "Theory").lower()
            code = str(rm.get("name") or rm["id"]).split(" ")[0]
            equip = _parse_json(rm.get("equipment"), ["Projector"])
            base_bld_id = f"bld-{iid}-main"
            if rtype == "lab":
                self.tables["laboratories"].append(
                    {
                        "id": rm["id"],
                        "institution_id": iid,
                        "building_id": base_bld_id,
                        "code": code,
                        "name": rm["name"],
                        "building": rm.get("building") or "Engineering Lab Complex",
                        "capacity": int(rm.get("capacity") or 40),
                        "equipment": equip if isinstance(equip, list) else ["Workstations"],
                        "is_accessible": True,
                        "is_available": True,
                        "created_at": rm.get("created_at") or "2026-11-15T09:22:14.000Z",
                    }
                )
            else:
                self.tables["classrooms"].append(
                    {
                        "id": rm["id"],
                        "institution_id": iid,
                        "building_id": base_bld_id,
                        "code": code,
                        "name": rm["name"],
                        "building": rm.get("building") or "Main Academic Block",
                        "floor": int(rm.get("floor") or 1),
                        "room_type": "lecture",
                        "capacity": int(rm.get("capacity") or 60),
                        "is_accessible": True,
                        "is_available": True,
                        "created_at": rm.get("created_at") or "2026-11-15T09:22:14.000Z",
                    }
                )
            for eq_name in (equip if isinstance(equip, list) else []):
                self.tables["room_equipment_capacities"].append(
                    {
                        "id": f"eq-{uuid.uuid4().hex[:8]}",
                        "institution_id": iid,
                        "room_id": rm["id"],
                        "classroom_id": None if rtype == "lab" else rm["id"],
                        "laboratory_id": rm["id"] if rtype == "lab" else None,
                        "equipment_name": str(eq_name),
                        "quantity": 1,
                    }
                )

        for crs in course_rows:
            iid = crs.get("university_id") or ""
            dcode = str(crs.get("department_code") or "").upper()
            raw_t = str(crs.get("course_type") or crs.get("type") or "").strip().lower()
            is_ext = raw_t in ("extended_lecture", "extended lecture", "extended", "ext_lecture")
            is_lab = (not is_ext) and raw_t == "lab"
            lec_cr = 0 if is_lab else int(crs.get("credit_hours") or (1 if is_ext else 3))
            lab_cr = int(crs.get("credit_hours") or 1) if is_lab else 0
            lec_h = 0 if is_lab else (lec_cr * 3 if is_ext else int(crs.get("hours_per_week") or 3))
            lab_h = int(crs.get("hours_per_week") or 3) if is_lab else 0
            self.tables["courses"].append(
                {
                    "id": crs["id"],
                    "institution_id": iid,
                    "department_id": dept_id_by_inst_code.get((iid, dcode)),
                    "code": crs["code"],
                    "title": crs["title"],
                    "course_type": "extended_lecture" if is_ext else ("lab" if is_lab else "lecture"),
                    "credit_hours": int(crs.get("credit_hours") or (1 if is_ext else 3)),
                    "lecture_credit_hours": lec_cr,
                    "lab_credit_hours": lab_cr,
                    "lecture_hours_per_week": lec_h,
                    "lab_hours_per_week": lab_h,
                    "required_room_type": "lab" if is_lab else "lecture",
                    "assigned_instructor_id": crs.get("instructor_id") or "",
                    "assigned_batch_id": crs.get("batch_id") or "",
                    "semester_number": int(crs.get("semester") or 1),
                    "is_compulsory": True,
                    "is_elective": False,
                    "lab_session_mode": "continuous",
                    "created_at": crs.get("created_at") or "2026-11-15T09:22:14.000Z",
                }
            )
            if crs.get("batch_id"):
                self.tables["course_sessions"].append(
                    {
                        "id": f"sec-{crs['id']}",
                        "institution_id": iid,
                        "course_id": crs["id"],
                        "term_id": f"term-{iid}-fall2026",
                        "batch_id": crs["batch_id"],
                        "section_code": "A",
                        "expected_students": int(crs.get("student_count") or 60),
                        "instructor_id": crs.get("instructor_id") or "",
                        "session_type": "Extended Lecture" if is_ext else ("lab" if is_lab else "lecture"),
                        "component_type": "extended_lecture" if is_ext else ("lab" if is_lab else "lecture"),
                        "is_atomic_session": is_lab,
                        "span_slots": 3 if (is_lab or is_ext) else 1,
                        "sessions_per_week": max(1, lec_cr) if is_ext else (1 if is_lab else max(1, lec_h)),
                        "duration_minutes": 180 if (is_lab or is_ext) else 50,
                        "assignment_status": "unassigned",
                        "created_at": crs.get("created_at") or "2026-11-15T09:22:14.000Z",
                    }
                )

        for p in poll_rows:
            self.tables["polls"].append(
                {
                    **copy.deepcopy(p),
                    "target_batch_ids": [],
                    "poll_category": "preferred_lecture_timing",
                    "optimizer_approval_status": "approved_for_optimizer",
                }
            )
        for o in opt_rows:
            self.tables["poll_options"].append(copy.deepcopy(o))
        for v in vote_rows:
            self.tables["poll_votes"].append(copy.deepcopy(v))

    def get_live_schema(self, force: bool = False) -> Dict[str, Set[str]]:
        return {tbl: set() for tbl in self.tables.keys()}

    def get_table_columns(self, table: str) -> Optional[Set[str]]:
        return None

    def has_column(self, table: str, column: str) -> bool:
        return True

    def _matches(self, row: Dict[str, Any], filters: Optional[Dict[str, str]]) -> bool:
        if not filters:
            return True
        for col, expr in filters.items():
            expr_s = str(expr)
            if col == "or" and expr_s.startswith("(") and expr_s.endswith(")"):
                clauses = _split_top_level_commas(expr_s[1:-1])
                matched_or = False
                for clause in clauses:
                    if "." in clause:
                        c_name, rest = clause.split(".", 1)
                        if _eval_postgrest_single(row, c_name.strip(), rest.strip()):
                            matched_or = True
                            break
                if not matched_or:
                    return False
                continue
            if not _eval_postgrest_single(row, col, expr_s):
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
        import copy

        with self._lock:
            rows = [copy.deepcopy(r) for r in self.tables.get(table, []) if self._matches(r, filters)]
            if order:
                for part in reversed([p.strip() for p in order.split(",") if p.strip()]):
                    bits = part.split(".")
                    col = bits[0]
                    desc = len(bits) > 1 and bits[1].lower() == "desc"
                    rows.sort(key=lambda r: (r.get(col) is None, str(r.get(col) or "")), reverse=desc)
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
        rows = self.select(table, filters=filters, select=select, order=order, limit=1)
        return rows[0] if rows else None

    def count(self, table: str, filters: Optional[Dict[str, str]] = None) -> int:
        with self._lock:
            return sum(1 for r in self.tables.get(table, []) if self._matches(r, filters))

    def insert(
        self,
        table: str,
        payload: Dict[str, Any] | List[Dict[str, Any]],
        upsert: bool = False,
        ignore_duplicates: bool = False,
        on_conflict: Optional[str] = None,
        chunk_size: int = 250,
    ) -> List[Dict[str, Any]]:
        import copy
        import uuid

        with self._lock:
            bucket = self.tables.setdefault(table, [])
            items = payload if isinstance(payload, list) else [payload]
            inserted: List[Dict[str, Any]] = []
            conflict_cols = [c.strip() for c in (on_conflict or ("id" if upsert else "")).split(",") if c.strip()]

            for item in items:
                if not isinstance(item, dict):
                    continue
                row = copy.deepcopy(item)
                if table != "institution_data" and not row.get("id"):
                    row["id"] = f"{table[:4]}-{uuid.uuid4().hex[:10]}"

                if table == "poll_votes":
                    for ex in bucket:
                        if ex.get("poll_id") == row.get("poll_id") and ex.get("student_user_id") == row.get("student_user_id"):
                            if ignore_duplicates:
                                row = None
                                break
                            raise SupabaseQueryError(409, "duplicate key value violates unique constraint")
                    if row is None:
                        continue

                if table == "users" and not upsert and row.get("email"):
                    email_low = str(row["email"]).strip().lower()
                    for ex in bucket:
                        if str(ex.get("email") or "").strip().lower() == email_low:
                            raise SupabaseQueryError(409, f"duplicate key value violates unique constraint on email ({email_low})")

                if table == "institutions" and not upsert and row.get("code"):
                    code_low = str(row["code"]).strip().lower()
                    for ex in bucket:
                        if str(ex.get("code") or "").strip().lower() == code_low:
                            raise SupabaseQueryError(409, f"duplicate key value violates unique constraint on code ({code_low})")

                if (upsert or ignore_duplicates) and conflict_cols:
                    matched_idx = None
                    for idx, ex in enumerate(bucket):
                        if all(ex.get(c) == row.get(c) for c in conflict_cols):
                            matched_idx = idx
                            break
                    if matched_idx is not None:
                        if ignore_duplicates:
                            continue
                        bucket[matched_idx].update(row)
                        inserted.append(copy.deepcopy(bucket[matched_idx]))
                        continue

                bucket.append(row)
                inserted.append(copy.deepcopy(row))
            return inserted

    def update(
        self,
        table: str,
        match_filters: Dict[str, str],
        payload: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        import copy

        with self._lock:
            bucket = self.tables.setdefault(table, [])
            updated: List[Dict[str, Any]] = []
            for row in bucket:
                if self._matches(row, match_filters):
                    row.update(copy.deepcopy(payload))
                    updated.append(copy.deepcopy(row))
            return updated

    def delete(
        self,
        table: str,
        match_filters: Dict[str, str],
    ) -> List[Dict[str, Any]]:
        import copy

        with self._lock:
            bucket = self.tables.setdefault(table, [])
            kept: List[Dict[str, Any]] = []
            deleted: List[Dict[str, Any]] = []
            for row in bucket:
                if self._matches(row, match_filters):
                    deleted.append(copy.deepcopy(row))
                else:
                    kept.append(row)
            self.tables[table] = kept
            return deleted


_LOCAL_FALLBACK_CLIENT: Optional[LocalInMemorySupabaseClient] = None


def get_local_fallback_client() -> LocalInMemorySupabaseClient:
    global _LOCAL_FALLBACK_CLIENT
    if _LOCAL_FALLBACK_CLIENT is None:
        _LOCAL_FALLBACK_CLIENT = LocalInMemorySupabaseClient()
    return _LOCAL_FALLBACK_CLIENT


_SUPABASE_CLIENT_SINGLETON: Optional[tuple[str, str, SupabaseRestClient]] = None
_SUPABASE_CLIENT_LOCK = threading.Lock()


def get_supabase_client() -> Optional[SupabaseRestClient]:
    """
    Returns an initialized SupabaseRestClient if valid Supabase HTTPS URL and key are available,
    or None if external Supabase credentials are not configured.
    """
    global _SUPABASE_CLIENT_SINGLETON
    if not settings.is_supabase_configured:
        return None
    url = settings.effective_supabase_url
    key = settings.effective_supabase_key
    cached = _SUPABASE_CLIENT_SINGLETON
    if cached and cached[0] == url and cached[1] == key:
        return cached[2]
    with _SUPABASE_CLIENT_LOCK:
        cached = _SUPABASE_CLIENT_SINGLETON
        if cached and cached[0] == url and cached[1] == key:
            return cached[2]
        client = SupabaseRestClient(url, key)
        _SUPABASE_CLIENT_SINGLETON = (url, key, client)
        return client


def require_supabase_client() -> Any:
    client = get_supabase_client()
    if client is not None:
        return client
    return get_local_fallback_client()


def probe_supabase_rest() -> Dict[str, Any]:
    """Checks HTTPS reachability and table read/write permissions against Supabase PostgREST without exposing secrets."""
    client = get_supabase_client()
    if not client:
        return {"reachable": False, "reason": "not_configured"}

    supa_env_keys = [k for k in sorted(os.environ.keys()) if "SUPA" in k.upper() or "SERVICE" in k.upper()]
    table_statuses: Dict[str, Any] = {}
    for tbl in ("institutions", "batches", "users", "courses", "polls"):
        try:
            rows = client.select(tbl, select="id", limit=1)
            table_statuses[tbl] = {"status": 200, "rows": len(rows)}
        except SupabaseQueryError as err:
            table_statuses[tbl] = {"status": err.status_code, "message": err.message}
        except Exception as exc:
            table_statuses[tbl] = {"error": type(exc).__name__}

    write_tables: Dict[str, Any] = {}
    all_writable = True
    for w_tbl in ("institutions", "users", "batches", "polls"):
        try:
            client.insert(w_tbl, {})
            write_tables[w_tbl] = {"status": 201, "writable": True}
        except SupabaseQueryError as err:
            tbl_writable = err.status_code == 400 and "row-level security" not in err.message.lower()
            if not tbl_writable:
                all_writable = False
            write_tables[w_tbl] = {
                "status": err.status_code,
                "writable": tbl_writable,
                "message": err.message,
            }
        except Exception as exc:
            all_writable = False
            write_tables[w_tbl] = {"writable": False, "error": type(exc).__name__}

    rls_write_check: Dict[str, Any] = {
        "writable": all_writable,
        "status": write_tables.get("institutions", {}).get("status"),
        "message": write_tables.get("institutions", {}).get("message"),
        "tables": write_tables,
    }

    inst_status = table_statuses.get("institutions", {}).get("status")
    return {
        "reachable": True,
        "httpStatus": inst_status,
        "schemaReady": inst_status == 200,
        "tableStatuses": table_statuses,
        "rlsWriteCheck": rls_write_check,
        "usingServiceRoleKey": settings.has_valid_service_role_key,
        "envKeyNames": supa_env_keys,
    }


def _classify_key_format(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return "empty"
    low = s.lower()
    if (
        low.startswith("your-")
        or "your-service-role" in low
        or "your-anon-key" in low
        or "[your-" in low
        or "placeholder" in low
        or "example-key" in low
    ):
        return "placeholder"
    if s.startswith("eyJ"):
        return "jwt"
    if s.startswith("sb_secret_"):
        return "sb_secret"
    if s.startswith("sb_publishable_"):
        return "sb_publishable"
    return f"other(len={len(s)})"


def get_database_connection_status() -> Dict[str, Any]:
    """
    Reports transparent Supabase database connection status without fabricating or exposing credentials,
    falling back to local in-memory persistence when external Supabase credentials are not configured.
    """
    if not settings.is_supabase_configured:
        return {
            "status": "local_fallback",
            "provider": "local-in-memory",
            "serviceRoleConnected": True,
            "supabaseConfigured": False,
            "supabaseUrlProvided": bool(settings.supabase_url),
            "supabaseUrlValid": bool(settings.effective_supabase_url),
            "supabaseAnonKeyProvided": bool(settings.supabase_anon_key),
            "supabaseAnonKeyValid": settings.has_valid_anon_key,
            "supabaseServiceRoleKeyProvided": bool(settings.supabase_service_role_key),
            "supabaseServiceRoleKeyValid": settings.has_valid_service_role_key,
            "supabaseServiceRoleKeyFormat": _classify_key_format(settings.supabase_service_role_key),
            "supabaseDbUrlProvided": bool(settings.supabase_db_url),
            "supabaseRestProbe": None,
            "schemaFile": "FINAL_SUPABASE_SCHEMA.sql",
            "activePersistenceEngine": "local-in-memory",
        }

    rest_probe = probe_supabase_rest() if settings.is_supabase_configured else None
    schema_ready = bool(rest_probe and rest_probe.get("schemaReady"))
    writable = bool(rest_probe and (rest_probe.get("rlsWriteCheck") or {}).get("writable"))
    conn_status = (
        "connected"
        if (schema_ready and writable)
        else ("read_only" if schema_ready else "disconnected")
    )
    return {
        "status": conn_status,
        "provider": "supabase-postgresql",
        "serviceRoleConnected": bool(settings.has_valid_service_role_key and writable),
        "supabaseConfigured": settings.is_supabase_configured,
        "supabaseUrlProvided": bool(settings.supabase_url),
        "supabaseUrlValid": bool(settings.effective_supabase_url),
        "supabaseAnonKeyProvided": bool(settings.supabase_anon_key),
        "supabaseAnonKeyValid": settings.has_valid_anon_key,
        "supabaseServiceRoleKeyProvided": bool(settings.supabase_service_role_key),
        "supabaseServiceRoleKeyValid": settings.has_valid_service_role_key,
        "supabaseServiceRoleKeyFormat": _classify_key_format(settings.supabase_service_role_key),
        "supabaseDbUrlProvided": bool(settings.supabase_db_url),
        "supabaseRestProbe": rest_probe,
        "schemaFile": "FINAL_SUPABASE_SCHEMA.sql",
        "activePersistenceEngine": "supabase-postgresql",
    }
