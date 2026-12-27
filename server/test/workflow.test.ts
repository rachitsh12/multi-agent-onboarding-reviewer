import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attempts, sample, setup } from './helpers';

test('exception_only: a clean case is approved and executed by policy', async () => {
  const run = await setup().review(sample('Clean applicant'));
  assert.equal(run.status, 'COMPLETED');
  assert.equal(run.recommendation, 'approve');
  assert.equal(run.action?.type, 'OPEN_ACCOUNT');
  assert.equal(run.action?.authorisedBy, 'policy:exception_only');
});

test('approval_required: the same clean case waits for a person and nothing is executed', async () => {
  const { review, supervisor, repository } = setup();
  const run = await review(sample('Clean applicant'), 'approval_required');
  assert.equal(run.status, 'AWAITING_HUMAN');
  assert.equal(run.recommendation, 'approve');
  assert.equal(run.action, null);

  supervisor.decide(run.id, { decision: 'approve', authenticity: 'genuine', reviewer: 'Test Reviewer', note: 'Checked and agreed' });
  const decided = repository.getRun(run.id);
  assert.equal(decided.status, 'COMPLETED');
  assert.equal(decided.action?.authorisedBy, 'human:Test Reviewer');
  assert.equal(decided.humanDecision?.agreedWithAi, true);
});

for (const [title, expected] of [
  ['Missing and outdated documents', 'refer'],
  ['Politically exposed business owner', 'refer'],
  ['Identity mismatch', 'reject'],
  ['Confirmed sanctions match', 'reject'],
] as const) {
  test(`exception_only: "${title}" gives ${expected} and still goes to a person`, async () => {
    const run = await setup().review(sample(title));
    assert.equal(run.recommendation, expected);
    assert.equal(run.status, 'AWAITING_HUMAN');
    assert.equal(run.action, null);
  });
}

test('the risk agent can ask the identity agent one follow-up, and the answer changes the result', async () => {
  const run = await setup().review(sample('Shortened first name'));
  const risk = attempts(run, 'risk_indicator').map((e) => (e.output as { score: number }).score);
  assert.deepEqual(risk, [25, 5]);
  assert.equal(attempts(run, 'identity_consistency').length, 2);
  assert.ok(run.trace.some((t) => t.type === 'follow_up_granted'));
  assert.equal(run.status, 'COMPLETED');
});

test('an unexplained name variation goes to a person after one follow-up', async () => {
  const data = sample('Shortened first name');
  for (const doc of data.documents) doc.nameOnDocument = 'Someone Else';
  const run = await setup().review(data);
  assert.equal(attempts(run, 'identity_consistency').length, 2);
  assert.equal(run.recommendation, 'refer');
  assert.equal(run.action, null);
});

test('a confirmed sanctions match cannot be approved, even by a person', async () => {
  const { review, supervisor, repository } = setup();
  const run = await review(sample('Confirmed sanctions match'));
  assert.throws(() => supervisor.decide(run.id, { decision: 'approve', authenticity: 'genuine', reviewer: 'Test Reviewer', note: 'Trying anyway' }), /cannot be approved/);
  const after = repository.getRun(run.id);
  assert.equal(after.status, 'AWAITING_HUMAN');
  assert.equal(after.humanDecision, null);
});

test('a decision cannot be made twice and an actioned case cannot be reviewed again', async () => {
  const { review, supervisor } = setup();
  const run = await review(sample('Clean applicant'), 'approval_required');
  const decision = { decision: 'reject', authenticity: 'genuine', reviewer: 'Test Reviewer', note: 'Not suitable' } as const;
  supervisor.decide(run.id, decision);
  assert.throws(() => supervisor.decide(run.id, decision), /not awaiting/);
  assert.throws(() => supervisor.start(run.caseId, { mode: 'exception_only' }), /already been actioned/);
});

test('a second review cannot start while one is active; a new one replaces a waiting one', async () => {
  const { repository, supervisor } = setup();
  const caseId = repository.createCase('Test case', sample('Clean applicant'));
  const first = supervisor.start(caseId, { mode: 'approval_required' });
  assert.throws(() => supervisor.start(caseId, { mode: 'approval_required' }), /in progress/);
  await first.done;
  await supervisor.start(caseId, { mode: 'approval_required' }).done;
  assert.equal(repository.getRun(first.runId).status, 'SUPERSEDED');
});

test('the database rejects illegal state changes', async () => {
  const { review, repository } = setup();
  const run = await review(sample('Clean applicant'));
  assert.throws(() => repository.transition(run.id, 'COMPLETED', 'RUNNING'), /Illegal/);
  assert.throws(() => repository.transition(run.id, 'RUNNING', 'COMPLETED'), /no longer RUNNING/);
});
