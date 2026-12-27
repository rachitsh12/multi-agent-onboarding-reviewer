import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { RiskOutput } from '@reviewer/shared';
import { MockProvider } from '../src/ai/mockProvider';
import { Repository } from '../src/db/repository';
import { sampleCases } from '../src/db/samples';
import { evaluatePolicy } from '../src/policy/policyGate';
import { sample, setup } from './helpers';

const person = { reviewer: 'Test Reviewer', note: 'Checked the evidence' };

test('guardrail on: no sample case completes without a person', async () => {
  const { review } = setup({ automaticDecisionsAllowed: false });
  for (const { title, data } of sampleCases()) {
    const run = await review(data, 'approval_required');
    assert.equal(run.status, 'AWAITING_HUMAN', title);
    assert.equal(run.action, null, title);
  }
});

test('guardrail on: exception-only mode is refused, and the policy gate also blocks it', async () => {
  const { review } = setup({ automaticDecisionsAllowed: false });
  await assert.rejects(review(sample('Clean applicant'), 'exception_only'), /guardrail/);

  const data = sample('Clean applicant');
  const run = await setup().review(data);
  assert.ok(run.reports && run.outcome);
  const input = { mode: 'exception_only', caseData: data, reports: run.reports, recommendation: run.outcome.recommendation, reviewDate: new Date().toISOString().slice(0, 10) } as const;
  assert.equal(evaluatePolicy({ ...input, automaticDecisionsAllowed: true }).disposition, 'auto_execute');
  assert.equal(evaluatePolicy({ ...input, automaticDecisionsAllowed: false }).disposition, 'human_review');
});

test('every case gets explained reasons that cover every finding', async () => {
  const { review } = setup();
  for (const { title, data } of sampleCases()) {
    const run = await review(data, 'approval_required');
    const findings = Object.values(run.reports ?? {}).flatMap((r) => (r.status === 'ok' ? (r.output as RiskOutput).findings : []));
    const basis = run.outcome?.recommendation.basis ?? [];
    assert.equal(run.outcome?.source, 'recommendation_agent', title);
    assert.equal(basis.length, findings.length, title);
    assert.ok(basis.length > 0 && basis.every((b) => b.explanation.length > 20), title);
  }
});

test('the AI genuine/fake view follows the identity evidence', async () => {
  const { review } = setup();
  const view = async (title: string) => (await review(sample(title), 'approval_required')).outcome?.recommendation.authenticity.assessment;
  assert.equal(await view('Clean applicant'), 'likely_genuine');
  assert.equal(await view('Shortened first name'), 'likely_genuine');
  assert.equal(await view('Identity mismatch'), 'likely_fake');
  assert.equal(await view('Confirmed sanctions match'), 'likely_genuine');
});

test('an AI answer that hides a concern is refused', async () => {
  const inner = new MockProvider(0);
  const run = await setup({ provider: { name: 'hiding', async generate(request) {
    const output = (await inner.generate(request)) as { basis: { effect: string }[] };
    if (request.agent === 'recommendation') output.basis = output.basis.filter((b) => b.effect === 'supports_approval');
    return output;
  } } }).review(sample('Politically exposed business owner'), 'approval_required');
  assert.equal(run.outcome?.source, 'supervisor_fallback');
});

test('a person can overrule the AI, but cannot approve a case they judged fake', async () => {
  const { review, supervisor, repository } = setup();
  const run = await review(sample('Clean applicant'), 'approval_required');
  assert.throws(() => supervisor.decide(run.id, { ...person, decision: 'approve', authenticity: 'fake' }), /judged fake/);
  supervisor.decide(run.id, { ...person, decision: 'reject', authenticity: 'fake' });
  const decided = repository.getRun(run.id);
  assert.equal(decided.action?.type, 'DECLINE_APPLICATION');
  assert.equal(decided.humanDecision?.authenticity, 'fake');
  assert.equal(decided.humanDecision?.agreedWithAi, false);
});

test('a version 1 database is upgraded without losing data', async () => {
  const path = join(tmpdir(), `reviewer-upgrade-${process.pid}.db`);
  try {
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE cases (id TEXT PRIMARY KEY, title TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE runs (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, mode TEXT, fault_json TEXT, status TEXT, reports_json TEXT, outcome_json TEXT, error TEXT, created_at TEXT, finished_at TEXT);
      CREATE TABLE human_decisions (run_id TEXT PRIMARY KEY, decision TEXT, reviewer TEXT, note TEXT, agreed_with_ai INTEGER, decided_at TEXT);
      INSERT INTO cases VALUES ('C1', 'Old case', '{}', '2026-01-01');
      INSERT INTO runs VALUES ('R1', 'C1', 'approval_required', NULL, 'COMPLETED', NULL,
        '{"recommendation":{"recommendation":"approve","basis":[{"agent":"risk_indicator","findingCode":"NO_RISK","effect":"supports_approval"}]}}', NULL, '2026-01-01', '2026-01-01');
      INSERT INTO human_decisions VALUES ('R1', 'approve', 'Old Reviewer', 'Fine by me', 1, '2026-01-01');`);
    old.close();
    for (let opened = 0; opened < 2; opened++) {
      const repository = new Repository(path);
      const run = repository.getRun('R1');
      assert.equal(run.humanDecision?.reviewer, 'Old Reviewer');
      assert.equal(run.humanDecision?.authenticity, null);
      assert.equal(run.outcome?.recommendation.authenticity.assessment, 'uncertain');
      assert.equal(run.outcome?.recommendation.basis[0]?.explanation, 'no risk');
      repository.close();
    }
  } finally {
    rmSync(path, { force: true });
  }
});
