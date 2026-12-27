import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  RUN_TRANSITIONS,
  type AgentExecution,
  type AutonomyMetrics,
  type AutonomyMode,
  type CaseData,
  type CaseDetail,
  type CaseSummary,
  type ExecutedAction,
  type Fault,
  type HumanDecision,
  type RunDetail,
  type RunOutcome,
  type RunStatus,
  type RunSummary,
  type SpecialistReports,
  type TraceEventType,
} from '@reviewer/shared';
import { ConflictError, NotFoundError } from '../errors';

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const parse = <T>(value: unknown): T | null => (value == null ? null : (JSON.parse(String(value)) as T));
const TERMINAL: readonly RunStatus[] = ['COMPLETED', 'FAILED', 'SUPERSEDED'];

export type NewExecution = Omit<AgentExecution, 'id'>;

export class Repository {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.upgradeFromVersion1();
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }

  /** Version 1 had no authenticity judgement. Upgrades old databases in place, keeping their data. */
  private upgradeFromVersion1(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as Row;
    const exists = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'human_decisions'").get();
    if (!exists || Number(version) >= 2) return;
    this.transaction(() => {
      this.db.exec("ALTER TABLE human_decisions ADD COLUMN authenticity TEXT CHECK (authenticity IN ('genuine', 'fake'))");
      const rows = this.db.prepare('SELECT id, outcome_json FROM runs WHERE outcome_json IS NOT NULL').all() as Row[];
      for (const row of rows) {
        const outcome = parse<RunOutcome>(row['outcome_json'])!;
        outcome.recommendation.authenticity ??= { assessment: 'uncertain', explanation: 'Not assessed: this review predates the authenticity check.' };
        for (const reason of outcome.recommendation.basis) reason.explanation ??= reason.findingCode.toLowerCase().replaceAll('_', ' ');
        this.db.prepare('UPDATE runs SET outcome_json = ? WHERE id = ?').run(JSON.stringify(outcome), String(row['id']));
      }
      this.db.exec('PRAGMA user_version = 2');
    });
  }

  close(): void {
    this.db.close();
  }

  /** Synchronous, so nothing else can interleave. Must not be nested. */
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /* ---------- cases ---------- */

  createCase(title: string, data: CaseData): string {
    const id = `CASE-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.db
      .prepare('INSERT INTO cases (id, title, data_json, created_at) VALUES (?, ?, ?, ?)')
      .run(id, title, JSON.stringify(data), now());
    return id;
  }

  countCases(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM cases').get() as Row)['n']);
  }

  listCases(): CaseSummary[] {
    const rows = this.db.prepare('SELECT * FROM cases ORDER BY created_at DESC, rowid ASC').all() as Row[];
    return rows.map((row) => {
      const data = parse<CaseData>(row['data_json'])!;
      const id = String(row['id']);
      return {
        id,
        title: String(row['title']),
        customerName: data.profile.fullName,
        customerType: data.customerType,
        createdAt: String(row['created_at']),
        latestRun: this.listRuns(id)[0] ?? null,
      };
    });
  }

  getCase(id: string): CaseDetail {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new NotFoundError(`Case ${id} not found`);
    return {
      id,
      title: String(row['title']),
      data: parse<CaseData>(row['data_json'])!,
      createdAt: String(row['created_at']),
      runs: this.listRuns(id),
      action: this.getActionForCase(id),
    };
  }

  /* ---------- runs ---------- */

  createRun(caseId: string, mode: AutonomyMode, fault: Fault | null): string {
    const id = `RUN-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.db
      .prepare(`INSERT INTO runs (id, case_id, mode, fault_json, status, created_at) VALUES (?, ?, ?, ?, 'PENDING', ?)`)
      .run(id, caseId, mode, fault ? JSON.stringify(fault) : null, now());
    return id;
  }

  private toSummary(row: Row): RunSummary {
    return {
      id: String(row['id']),
      caseId: String(row['case_id']),
      mode: row['mode'] as AutonomyMode,
      fault: parse<Fault>(row['fault_json']),
      status: row['status'] as RunStatus,
      recommendation: parse<RunOutcome>(row['outcome_json'])?.recommendation.recommendation ?? null,
      createdAt: String(row['created_at']),
      finishedAt: row['finished_at'] == null ? null : String(row['finished_at']),
    };
  }

  listRuns(caseId: string): RunSummary[] {
    const rows = this.db.prepare('SELECT * FROM runs WHERE case_id = ? ORDER BY rowid DESC').all(caseId) as Row[];
    return rows.map((row) => this.toSummary(row));
  }

  listRunIdsByStatus(status: RunStatus): string[] {
    return (this.db.prepare('SELECT id FROM runs WHERE status = ?').all(status) as Row[]).map((r) => String(r['id']));
  }

  getRun(id: string): RunDetail {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new NotFoundError(`Run ${id} not found`);
    const executions = this.db.prepare('SELECT * FROM agent_executions WHERE run_id = ? ORDER BY id').all(id) as Row[];
    const trace = this.db.prepare('SELECT * FROM trace_events WHERE run_id = ? ORDER BY id').all(id) as Row[];
    const decision = this.db.prepare('SELECT * FROM human_decisions WHERE run_id = ?').get(id) as Row | undefined;
    const action = this.db.prepare('SELECT * FROM actions WHERE run_id = ?').get(id) as Row | undefined;
    return {
      ...this.toSummary(row),
      reports: parse<SpecialistReports>(row['reports_json']),
      outcome: parse<RunOutcome>(row['outcome_json']),
      error: row['error'] == null ? null : String(row['error']),
      executions: executions.map((e) => ({
        id: Number(e['id']),
        agent: e['agent'] as AgentExecution['agent'],
        round: Number(e['round']),
        attempt: Number(e['attempt']),
        status: e['status'] as AgentExecution['status'],
        provider: String(e['provider']),
        input: parse(e['input_json']),
        output: parse(e['output_json']),
        error: e['error'] == null ? null : String(e['error']),
        startedAt: String(e['started_at']),
        durationMs: Number(e['duration_ms']),
      })),
      trace: trace.map((t) => ({
        id: Number(t['id']),
        type: t['type'] as TraceEventType,
        actor: String(t['actor']),
        message: String(t['message']),
        at: String(t['at']),
      })),
      humanDecision: decision
        ? {
            decision: decision['decision'] as HumanDecision['decision'],
            authenticity: decision['authenticity'] == null ? null : (decision['authenticity'] as HumanDecision['authenticity']),
            reviewer: String(decision['reviewer']),
            note: String(decision['note']),
            decidedAt: String(decision['decided_at']),
            agreedWithAi: decision['agreed_with_ai'] == null ? null : Boolean(decision['agreed_with_ai']),
          }
        : null,
      action: action ? this.toAction(action) : null,
    };
  }

  /** Compare-and-set state change: illegal or stale transitions throw instead of applying. */
  transition(runId: string, from: RunStatus, to: RunStatus, error: string | null = null): void {
    if (!RUN_TRANSITIONS[from].includes(to)) throw new ConflictError(`Illegal run transition ${from} -> ${to}`);
    const result = this.db
      .prepare('UPDATE runs SET status = ?, error = ?, finished_at = ? WHERE id = ? AND status = ?')
      .run(to, error, TERMINAL.includes(to) ? now() : null, runId, from);
    if (Number(result.changes) !== 1) throw new ConflictError(`Run ${runId} is no longer ${from}`);
    this.addTrace(runId, 'run_status_changed', 'supervisor', `${from} → ${to}${error ? `: ${error}` : ''}`);
  }

  saveOutcome(runId: string, reports: SpecialistReports, outcome: RunOutcome): void {
    this.db
      .prepare('UPDATE runs SET reports_json = ?, outcome_json = ? WHERE id = ?')
      .run(JSON.stringify(reports), JSON.stringify(outcome), runId);
  }

  /* ---------- audit ---------- */

  addTrace(runId: string, type: TraceEventType, actor: string, message: string): void {
    this.db
      .prepare('INSERT INTO trace_events (run_id, type, actor, message, at) VALUES (?, ?, ?, ?, ?)')
      .run(runId, type, actor, message, now());
  }

  addExecution(runId: string, e: NewExecution): void {
    this.db
      .prepare(
        `INSERT INTO agent_executions
         (run_id, agent, round, attempt, status, provider, input_json, output_json, error, started_at, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId, e.agent, e.round, e.attempt, e.status, e.provider, JSON.stringify(e.input),
        e.output == null ? null : JSON.stringify(e.output), e.error, e.startedAt, e.durationMs,
      );
  }

  addHumanDecision(runId: string, d: HumanDecision): void {
    this.db
      .prepare(
        'INSERT INTO human_decisions (run_id, decision, authenticity, reviewer, note, agreed_with_ai, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(runId, d.decision, d.authenticity, d.reviewer, d.note, d.agreedWithAi == null ? null : Number(d.agreedWithAi), d.decidedAt);
  }

  /* ---------- actions ---------- */

  private toAction(row: Row): ExecutedAction {
    return {
      type: row['type'] as ExecutedAction['type'],
      reference: String(row['reference']),
      authorisedBy: String(row['authorised_by']),
      executedAt: String(row['executed_at']),
    };
  }

  getActionForCase(caseId: string): ExecutedAction | null {
    const row = this.db.prepare('SELECT * FROM actions WHERE case_id = ?').get(caseId) as Row | undefined;
    return row ? this.toAction(row) : null;
  }

  addAction(caseId: string, runId: string, action: ExecutedAction): void {
    this.db
      .prepare('INSERT INTO actions (reference, case_id, run_id, type, authorised_by, executed_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(action.reference, caseId, runId, action.type, action.authorisedBy, action.executedAt);
  }

  getMetrics(): AutonomyMetrics {
    const row = this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM actions WHERE authorised_by LIKE 'policy:%') AS auto,
                COUNT(*) AS human, COUNT(agreed_with_ai) AS comparable, COALESCE(SUM(agreed_with_ai), 0) AS agreements
         FROM human_decisions`,
      )
      .get() as Row;
    return {
      autoExecuted: Number(row['auto']),
      humanDecisions: Number(row['human']),
      comparable: Number(row['comparable']),
      agreements: Number(row['agreements']),
    };
  }
}
