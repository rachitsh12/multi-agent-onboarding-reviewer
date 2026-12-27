PRAGMA foreign_keys = ON;
PRAGMA user_version = 2;

CREATE TABLE IF NOT EXISTS cases (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  data_json   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id            TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES cases(id),
  mode          TEXT NOT NULL CHECK (mode IN ('approval_required', 'exception_only')),
  fault_json    TEXT,
  status        TEXT NOT NULL CHECK (status IN
                  ('PENDING', 'RUNNING', 'AWAITING_HUMAN', 'COMPLETED', 'FAILED', 'SUPERSEDED')),
  reports_json  TEXT,
  outcome_json  TEXT,
  error         TEXT,
  created_at    TEXT NOT NULL,
  finished_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_case ON runs(case_id);
-- At most one active run per case, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_one_active
  ON runs(case_id) WHERE status IN ('PENDING', 'RUNNING');

-- One row per attempt, including failed ones.
CREATE TABLE IF NOT EXISTS agent_executions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL REFERENCES runs(id),
  agent        TEXT NOT NULL,
  round        INTEGER NOT NULL,
  attempt      INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  provider     TEXT NOT NULL,
  input_json   TEXT NOT NULL,
  output_json  TEXT,
  error        TEXT,
  started_at   TEXT NOT NULL,
  duration_ms  INTEGER NOT NULL,
  UNIQUE (run_id, agent, round, attempt)
);

CREATE TABLE IF NOT EXISTS trace_events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id   TEXT NOT NULL REFERENCES runs(id),
  type     TEXT NOT NULL,
  actor    TEXT NOT NULL,
  message  TEXT NOT NULL,
  at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trace_run ON trace_events(run_id);

CREATE TABLE IF NOT EXISTS human_decisions (
  run_id          TEXT PRIMARY KEY REFERENCES runs(id),
  decision        TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
  authenticity    TEXT CHECK (authenticity IN ('genuine', 'fake')),  -- NULL only for upgraded version 1 rows
  reviewer        TEXT NOT NULL,
  note            TEXT NOT NULL,
  agreed_with_ai  INTEGER,            -- NULL when the AI made no approve/reject call
  decided_at      TEXT NOT NULL
);

-- UNIQUE(case_id) makes execution idempotent: a case can be actioned only once.
CREATE TABLE IF NOT EXISTS actions (
  reference      TEXT PRIMARY KEY,
  case_id        TEXT NOT NULL UNIQUE REFERENCES cases(id),
  run_id         TEXT NOT NULL REFERENCES runs(id),
  type           TEXT NOT NULL CHECK (type IN ('OPEN_ACCOUNT', 'DECLINE_APPLICATION')),
  authorised_by  TEXT NOT NULL,
  executed_at    TEXT NOT NULL
);

-- The audit trail is append-only.
CREATE TRIGGER IF NOT EXISTS trace_no_update BEFORE UPDATE ON trace_events
  BEGIN SELECT RAISE(ABORT, 'trace_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trace_no_delete BEFORE DELETE ON trace_events
  BEGIN SELECT RAISE(ABORT, 'trace_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS executions_no_update BEFORE UPDATE ON agent_executions
  BEGIN SELECT RAISE(ABORT, 'agent_executions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS executions_no_delete BEFORE DELETE ON agent_executions
  BEGIN SELECT RAISE(ABORT, 'agent_executions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS decisions_no_update BEFORE UPDATE ON human_decisions
  BEGIN SELECT RAISE(ABORT, 'human_decisions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS decisions_no_delete BEFORE DELETE ON human_decisions
  BEGIN SELECT RAISE(ABORT, 'human_decisions is append-only'); END;
