import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentNameSchema } from '@reviewer/shared';
import { MockProvider } from '../src/ai/mockProvider';
import type { AiProvider } from '../src/ai/provider';
import { attempts, sample, setup } from './helpers';

const clean = () => sample('Clean applicant');

test('a temporary failure is retried and the run still completes', async () => {
  const run = await setup().review(clean(), 'exception_only', { agent: 'identity_consistency', kind: 'fail_once' });
  assert.deepEqual(attempts(run, 'identity_consistency').map((e) => e.status), ['failed', 'succeeded']);
  assert.equal(run.status, 'COMPLETED');
});

for (const agent of agentNameSchema.options) {
  for (const kind of ['always_fail', 'malformed_output', 'timeout'] as const) {
    test(`${agent} ${kind}: an otherwise clean case is referred, never auto-approved`, async () => {
      const run = await setup().review(clean(), 'exception_only', { agent, kind });
      assert.equal(attempts(run, agent).length, 3);
      assert.equal(run.recommendation, 'refer');
      assert.equal(run.status, 'AWAITING_HUMAN');
      assert.equal(run.action, null);
      assert.equal(run.outcome?.source, agent === 'recommendation' ? 'supervisor_fallback' : 'recommendation_agent');
    });
  }
}

/** Alters the mock's answers, as a misbehaving model might. */
function tampering(change: (agent: string, output: Record<string, unknown>) => void): AiProvider & { errors: (string | null)[] } {
  const inner = new MockProvider(0);
  const errors: (string | null)[] = [];
  return {
    name: 'tampering',
    errors,
    async generate(request) {
      if (request.agent === 'recommendation') errors.push(request.previousError);
      const output = structuredClone(await inner.generate(request)) as Record<string, unknown>;
      change(request.agent, output);
      return output;
    },
  };
}

test('invented citations are refused and the reason is fed back on retry', async () => {
  const provider = tampering((agent, output) => {
    if (agent === 'recommendation') output['basis'] = [{ agent: 'risk_indicator', findingCode: 'MADE_UP', effect: 'supports_approval', explanation: 'Invented' }];
  });
  const run = await setup({ provider }).review(clean());
  assert.equal(run.outcome?.source, 'supervisor_fallback');
  assert.match(provider.errors[1] ?? '', /does not exist/);
});

test('the policy gate stops a wrong AI approval of a risky case', async () => {
  const provider = tampering((agent, output) => {
    if (agent === 'recommendation') output['recommendation'] = 'approve';
  });
  const run = await setup({ provider }).review(sample('Politically exposed business owner'));
  assert.equal(run.recommendation, 'approve');
  assert.equal(run.status, 'AWAITING_HUMAN');
  assert.equal(run.action, null);
  const failed = run.outcome?.policy.rules.filter((r) => !r.passed).map((r) => r.id) ?? [];
  assert.ok(failed.includes('raw_screening') && failed.includes('risk'));
});

test('the run deadline stops a stuck workflow and refers it', async () => {
  const stuck: AiProvider = { name: 'stuck', generate: () => new Promise(() => {}) };
  const run = await setup({ provider: stuck, limits: { runDeadlineMs: 50, agentTimeoutMs: 10_000 } }).review(clean());
  assert.equal(run.status, 'AWAITING_HUMAN');
  assert.equal(run.recommendation, 'refer');
});

test('runs interrupted by a restart are closed as failed', () => {
  const { repository, supervisor } = setup();
  const runId = repository.createRun(repository.createCase('Test case', clean()), 'exception_only', null);
  supervisor.recoverInterruptedRuns();
  assert.equal(repository.getRun(runId).status, 'FAILED');
});
