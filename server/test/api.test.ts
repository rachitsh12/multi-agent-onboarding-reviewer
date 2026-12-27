import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import type { CaseDetail, RunDetail } from '@reviewer/shared';
import { createApp } from '../src/app';
import { sample, setup } from './helpers';

const { repository, supervisor } = setup();
const server = createApp({ repository, supervisor, providerName: 'mock', faultInjectionEnabled: false, automaticDecisionsAllowed: true }).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
after(() => server.close());
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const post = (path: string, body: unknown) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('create, review and decide over HTTP', async () => {
  const created = (await (await post('/cases', { title: 'API case', data: sample('Clean applicant') })).json()) as CaseDetail;
  const started = await post(`/cases/${created.id}/runs`, { mode: 'approval_required' });
  assert.equal(started.status, 202);
  let run = (await started.json()) as RunDetail;
  while (run.status === 'PENDING' || run.status === 'RUNNING') {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = (await (await fetch(`${base}/runs/${run.id}`)).json()) as RunDetail;
  }
  assert.equal(run.status, 'AWAITING_HUMAN');
  assert.equal((await post(`/runs/${run.id}/decision`, { decision: 'approve', authenticity: 'genuine', reviewer: 'QA', note: '' })).status, 400);
  assert.equal((await post(`/runs/${run.id}/decision`, { decision: 'approve', authenticity: 'genuine', reviewer: 'QA', note: 'Looks fine' })).status, 200);
  assert.equal((await post(`/runs/${run.id}/decision`, { decision: 'approve', authenticity: 'genuine', reviewer: 'QA', note: 'Looks fine' })).status, 409);
});

test('bad requests get clear status codes', async () => {
  assert.equal((await post('/cases', { title: 'Bad', data: {} })).status, 400);
  assert.equal((await fetch(`${base}/cases/NOPE`)).status, 404);
  assert.equal((await post('/cases/NOPE/runs', { mode: 'exception_only' })).status, 404);
  const { id } = repository.getCase(repository.createCase('Fault', sample('Clean applicant')));
  assert.equal((await post(`/cases/${id}/runs`, { mode: 'exception_only', fault: { agent: 'recommendation', kind: 'timeout' } })).status, 409);
});
