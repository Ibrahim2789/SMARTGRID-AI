import assert from 'node:assert/strict';
import test from 'node:test';
import { runDatabaseMigrations, getLastMigrationStatus } from '../db_migrate.ts';

function createMockPool(options?: { failOnSql?: boolean }) {
  const queries: string[] = [];
  let connectCount = 0;
  let released = false;
  let ended = false;

  const mockClient = {
    async query(sql: string) {
      queries.push(sql);
      if (options?.failOnSql && sql.includes('CREATE TABLE')) {
        throw new Error('simulated migration failure');
      }
      if (sql.includes('pg_tables')) {
        return {
          rows: [
            { tablename: 'institutions', rowsecurity: false },
            { tablename: 'users', rowsecurity: false }
          ]
        };
      }
      return { rows: [] };
    },
    release() {
      released = true;
    }
  };

  return {
    queries,
    getConnectCount: () => connectCount,
    wasReleased: () => released,
    wasEnded: () => ended,
    pool: {
      async connect() {
        connectCount += 1;
        return mockClient as any;
      },
      async end() {
        ended = true;
      }
    }
  };
}

test('1. RUN_STARTUP_MIGRATIONS unset + SUPABASE_DB_URL configured -> Skip', async () => {
  delete process.env.RUN_STARTUP_MIGRATIONS;
  process.env.SUPABASE_DB_URL = 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres';

  const mock = createMockPool();
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, false);
  assert.equal(status.succeeded, false);
  assert.match(status.skippedReason || '', /RUN_STARTUP_MIGRATIONS is not enabled/);
  assert.equal(mock.getConnectCount(), 0);
  assert.equal(getLastMigrationStatus().executed, false);
});

test('2. RUN_STARTUP_MIGRATIONS=false + SUPABASE_DB_URL configured -> Skip', async () => {
  process.env.RUN_STARTUP_MIGRATIONS = 'false';
  process.env.SUPABASE_DB_URL = 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres';

  const mock = createMockPool();
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, false);
  assert.equal(status.succeeded, false);
  assert.match(status.skippedReason || '', /RUN_STARTUP_MIGRATIONS is not enabled/);
  assert.equal(mock.getConnectCount(), 0);
});

test('3. RUN_STARTUP_MIGRATIONS=true + SUPABASE_DB_URL configured -> Execute mocked runner', async () => {
  process.env.RUN_STARTUP_MIGRATIONS = 'true';
  process.env.SUPABASE_DB_URL = 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres';

  const mock = createMockPool();
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, true);
  assert.equal(status.succeeded, true);
  assert.equal(status.verifiedTablesCount, 2);
  assert.equal(mock.getConnectCount(), 1);
  assert.equal(mock.wasReleased(), true);
  assert.equal(mock.wasEnded(), true);
  assert.ok(mock.queries.includes('BEGIN'));
  assert.ok(mock.queries.includes('COMMIT'));
});

test('4. RUN_STARTUP_MIGRATIONS=true + SUPABASE_DB_URL unset -> Report missing DB URL safely', async () => {
  process.env.RUN_STARTUP_MIGRATIONS = 'true';
  delete process.env.SUPABASE_DB_URL;

  const mock = createMockPool();
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, false);
  assert.equal(status.succeeded, false);
  assert.match(status.skippedReason || '', /SUPABASE_DB_URL is not configured/);
  assert.equal(mock.getConnectCount(), 0);
});

test('5. RUN_STARTUP_MIGRATIONS unset + SUPABASE_DB_URL unset -> Skip', async () => {
  delete process.env.RUN_STARTUP_MIGRATIONS;
  delete process.env.SUPABASE_DB_URL;

  const mock = createMockPool();
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, false);
  assert.equal(status.succeeded, false);
  assert.match(status.skippedReason || '', /RUN_STARTUP_MIGRATIONS is not enabled/);
  assert.equal(mock.getConnectCount(), 0);
});

test('6. RUN_STARTUP_MIGRATIONS=true + SQL error -> Rollback and report failure without swallowing', async () => {
  process.env.RUN_STARTUP_MIGRATIONS = 'true';
  process.env.SUPABASE_DB_URL = 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres';

  const mock = createMockPool({ failOnSql: true });
  const status = await runDatabaseMigrations({ createPool: () => mock.pool });

  assert.equal(status.executed, true);
  assert.equal(status.succeeded, false);
  assert.equal(status.error, 'simulated migration failure');
  assert.ok(mock.queries.includes('BEGIN'));
  assert.ok(mock.queries.includes('ROLLBACK'));
  assert.equal(mock.wasReleased(), true);
  assert.equal(mock.wasEnded(), true);
});
