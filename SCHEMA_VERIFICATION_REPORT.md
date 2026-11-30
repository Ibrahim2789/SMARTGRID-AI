# SmartGrid AI — Schema Verification Report (`main` Branch)

**Schema Verified:** [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql)  
**Verification Method:** Static SQL/AST analysis, TypeScript typecheck, Vite production build, and mocked startup migration tests.  
**Live PostgreSQL Execution:** **Not performed** (per instructions: no live Supabase connection or SQL execution was performed; SQL is statically verified).

---

## 1. Structural & Topological Verification

| Check | Result |
|---|---|
| Total tables | **40** |
| Total views | **2** (`universities`, `user_profiles`) |
| Total helper functions | **3** (`update_updated_at_column`, `current_user_university_id`, `current_user_role`) |
| Total triggers | **13** (`trg_*_updated_at`) |
| Total indexes | **56** |
| Total foreign keys (`REFERENCES`) | **106** |
| Forward-reference FK order errors | **0** |
| `ENABLE ROW LEVEL SECURITY` statements | **0** (RLS disabled across all 40 tables) |

---

## 2. Backend & Frontend Compatibility Verification

- **AST Column Coverage (`backend/app/**/*.py`):** Every `insert`, `update`, and `upsert` payload across all FastAPI routers (`auth.py`, `catalog.py`, `institutions.py`, `optimization.py`, `timetables.py`, `imports.py`, `voting.py`, `preferences.py`, `rescheduling.py`, `analytics.py`) was checked against `FINAL_SUPABASE_SCHEMA.sql`. **Missing backend columns: `0`.**
- **TypeScript & Build (`npm run lint ; npm run build`):** `tsc --noEmit` passed with 0 errors and `vite build` succeeded.
- **Startup Migration Guard (`npx tsx --test backend/tests/test_db_migrate.ts`):** 6/6 tests passed with mocked `pg` pool; `RUN_STARTUP_MIGRATIONS` defaults to disabled.
- **Python Unit Tests (`backend/tests/test_smartgrid_backend.py`):** Blocked at import by pre-existing `backend/app/core/config.py:64` (`ValueError: invalid literal for int() with base 10: ''` when empty env vars exist in shell).
