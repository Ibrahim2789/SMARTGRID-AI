"""
Thread-safe stdlib HTTP/HTTPS Keep-Alive connection pool, parallel task runner,
bounded background executor, and short-TTL thread-safe cache helpers.
"""

from __future__ import annotations

import http.client
import queue
import ssl
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Callable, Dict, Optional, Tuple, TypeVar

T = TypeVar("T")

_SSL_CONTEXT = ssl.create_default_context()


class _PooledConn:
    __slots__ = ("conn", "last_used", "scheme", "netloc")

    def __init__(self, conn: http.client.HTTPConnection, scheme: str, netloc: str) -> None:
        self.conn = conn
        self.last_used = time.monotonic()
        self.scheme = scheme
        self.netloc = netloc


class KeepAliveHttpPool:
    """
    Zero-dependency thread-safe LIFO HTTP/HTTPS connection pool using stdlib http.client.
    Eliminates per-query TCP+TLS handshakes against Supabase PostgREST and GoTrue Auth.
    """

    def __init__(self, max_idle_per_host: int = 24, idle_ttl_seconds: float = 45.0) -> None:
        self._max_idle = max_idle_per_host
        self._idle_ttl = idle_ttl_seconds
        self._pools: Dict[Tuple[str, str], queue.LifoQueue[_PooledConn]] = {}
        self._lock = threading.Lock()

    def _get_host_queue(self, key: Tuple[str, str]) -> queue.LifoQueue[_PooledConn]:
        q = self._pools.get(key)
        if q is None:
            with self._lock:
                q = self._pools.get(key)
                if q is None:
                    q = queue.LifoQueue(maxsize=self._max_idle)
                    self._pools[key] = q
        return q

    def _create_conn(self, scheme: str, netloc: str, timeout: float) -> http.client.HTTPConnection:
        if scheme == "https":
            return http.client.HTTPSConnection(netloc, timeout=timeout, context=_SSL_CONTEXT)
        return http.client.HTTPConnection(netloc, timeout=timeout)

    def _acquire(self, scheme: str, netloc: str, timeout: float) -> Tuple[http.client.HTTPConnection, bool]:
        q = self._get_host_queue((scheme, netloc))
        now = time.monotonic()
        while True:
            try:
                entry = q.get_nowait()
            except queue.Empty:
                return self._create_conn(scheme, netloc, timeout), False
            if (now - entry.last_used) > self._idle_ttl:
                try:
                    entry.conn.close()
                except Exception:
                    pass
                continue
            try:
                if entry.conn.sock is not None:
                    entry.conn.sock.settimeout(timeout)
                entry.conn.timeout = timeout
                return entry.conn, True
            except Exception:
                try:
                    entry.conn.close()
                except Exception:
                    pass

    def _release(self, scheme: str, netloc: str, conn: http.client.HTTPConnection) -> None:
        q = self._get_host_queue((scheme, netloc))
        try:
            q.put_nowait(_PooledConn(conn, scheme, netloc))
        except queue.Full:
            try:
                conn.close()
            except Exception:
                pass

    def request(
        self,
        method: str,
        url: str,
        *,
        headers: Optional[Dict[str, str]] = None,
        body: Optional[bytes] = None,
        timeout: float = 15.0,
    ) -> Tuple[int, Dict[str, str], bytes]:
        parsed = urllib.parse.urlsplit(url)
        scheme = parsed.scheme.lower()
        netloc = parsed.netloc
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        req_headers = dict(headers or {})
        req_headers.setdefault("Connection", "keep-alive")

        # Try once on a pooled socket; if Supabase closed the idle keep-alive socket,
        # transparently retry once on a fresh socket.
        last_exc: Optional[BaseException] = None
        for attempt in range(2):
            if attempt == 0:
                conn, from_pool = self._acquire(scheme, netloc, timeout)
            else:
                conn, from_pool = self._create_conn(scheme, netloc, timeout), False

            try:
                conn.request(method.upper(), path, body=body, headers=req_headers)
                resp = conn.getresponse()
                raw = resp.read()
                resp_headers = {k.lower(): v for k, v in resp.getheaders()}
                conn_hdr = resp_headers.get("connection", "").lower()
                if conn_hdr == "close" or getattr(resp, "will_close", False):
                    try:
                        conn.close()
                    except Exception:
                        pass
                else:
                    self._release(scheme, netloc, conn)
                return resp.status, resp_headers, raw
            except (http.client.HTTPException, OSError, ssl.SSLError) as exc:
                last_exc = exc
                try:
                    conn.close()
                except Exception:
                    pass
                if from_pool and attempt == 0:
                    continue
                raise

        if last_exc is not None:
            raise last_exc
        raise RuntimeError("HTTP pool exhausted without response")


_HTTP_POOL = KeepAliveHttpPool()


def get_http_pool() -> KeepAliveHttpPool:
    return _HTTP_POOL


# Shared thread pool for concurrent Supabase queries within a single request.
# Keeping a reusable pool avoids per-request thread spawn/teardown overhead.
_QUERY_EXECUTOR = ThreadPoolExecutor(max_workers=32, thread_name_prefix="sg-query")
_BG_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="sg-bg")


def run_parallel(tasks: Dict[str, Callable[[], Any]]) -> Dict[str, Any]:
    """
    Execute named zero-arg callables concurrently and return {name: result}.
    Runs inline when len(tasks) <= 1. Propagates the first exception cleanly.
    IMPORTANT: Do not call run_parallel recursively from inside a task.
    """
    if not tasks:
        return {}
    if len(tasks) == 1:
        k, fn = next(iter(tasks.items()))
        return {k: fn()}

    futures = {_QUERY_EXECUTOR.submit(fn): name for name, fn in tasks.items()}
    results: Dict[str, Any] = {}
    first_exc: Optional[BaseException] = None
    for fut in as_completed(futures):
        name = futures[fut]
        try:
            results[name] = fut.result()
        except BaseException as exc:
            if first_exc is None:
                first_exc = exc
    if first_exc is not None:
        raise first_exc
    return results


def submit_background(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> None:
    """
    Fire-and-forget background task on bounded daemon thread pool (used for non-blocking audit logs).
    """
    def _safe_run() -> None:
        try:
            fn(*args, **kwargs)
        except Exception:
            pass

    _BG_EXECUTOR.submit(_safe_run)


class TTLCache:
    """Thread-safe in-memory TTL cache with prefix invalidation."""

    def __init__(self, default_ttl: float = 15.0, max_entries: int = 1024) -> None:
        self._default_ttl = default_ttl
        self._max_entries = max_entries
        self._data: Dict[str, Tuple[float, Any]] = {}
        self._lock = threading.RLock()

    def get(self, key: str) -> Any:
        now = time.monotonic()
        with self._lock:
            entry = self._data.get(key)
            if not entry:
                return _MISSING
            exp, val = entry
            if exp <= now:
                self._data.pop(key, None)
                return _MISSING
            return val

    def set(self, key: str, value: Any, ttl: Optional[float] = None) -> Any:
        ttl_s = self._default_ttl if ttl is None else float(ttl)
        exp = time.monotonic() + ttl_s
        with self._lock:
            if len(self._data) >= self._max_entries:
                now = time.monotonic()
                expired = [k for k, (e, _) in self._data.items() if e <= now]
                for k in expired:
                    self._data.pop(k, None)
                if len(self._data) >= self._max_entries:
                    self._data.clear()
            self._data[key] = (exp, value)
        return value

    def invalidate(self, key: str) -> None:
        with self._lock:
            self._data.pop(key, None)

    def invalidate_prefix(self, prefix: str) -> None:
        with self._lock:
            keys = [k for k in self._data.keys() if k.startswith(prefix)]
            for k in keys:
                self._data.pop(k, None)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


_MISSING = object()
CACHE_MISS = _MISSING
