import type { AgentCard, AgentExecution, AgentName, Finding, HumanDecisionRequest, RunDetail, RunOutcome } from '@reviewer/shared';
import { useState, type SubmitEvent } from 'react';
import { api } from './api';
import { AUTHENTICITY_LABEL, errorText, isActive, MODE_LABEL, percent, RECOMMENDATION_LABEL, sentence, time } from './format';

interface Props { run: RunDetail; agents: AgentCard[]; onDecided: (run: RunDetail) => Promise<void> }

export function RunView({ run, agents, onDecided }: Props) {
  return (
    <>
      {run.outcome && <Outcome run={run} outcome={run.outcome} agents={agents} />}
      {run.status === 'FAILED' && <p className="notice bad" role="alert">{run.error}</p>}
      {run.status === 'AWAITING_HUMAN' && <DecisionForm run={run} onDecided={onDecided} />}
      <section>
        <h3>Agent findings</h3>
        <div className="agents">
          {agents.map((agent) => <AgentPanel key={agent.name} agent={agent} run={run} />)}
        </div>
      </section>
      <Trace run={run} />
    </>
  );
}

function Outcome({ run, outcome: { recommendation: rec, policy, source }, agents }: { run: RunDetail; outcome: RunOutcome; agents: AgentCard[] }) {
  const tone = { approve: 'good', reject: 'bad', refer: 'warn' }[rec.recommendation];
  const failed = policy.rules.filter((r) => !r.passed);
  const titleOf = (name: AgentName) => agents.find((a) => a.name === name)?.title ?? name;
  const reasonsFor = rec.basis.filter((b) => b.effect === 'supports_approval');
  const reasonsAgainst = rec.basis.filter((b) => b.effect !== 'supports_approval')
    .sort((a, b) => Number(b.effect === 'blocks_approval') - Number(a.effect === 'blocks_approval'));
  const unchecked = Object.values(run.reports ?? {}).filter((r) => r.status === 'unavailable');
  return (
    <section className={`outcome ${tone}`}>
      <div className="outcome-grid">
        <div>
          <h4>AI recommendation</h4>
          <p className="verdict">{RECOMMENDATION_LABEL[rec.recommendation]}</p>
          <p>{rec.rationale}</p>
          <p className="muted">
            {source === 'supervisor_fallback' ? 'Set by the supervisor because the agent failed' : `Confidence ${percent(rec.confidence)}`}
          </p>
        </div>
        <div>
          <h4>Genuine or fake? AI view</h4>
          <p className="verdict">{AUTHENTICITY_LABEL[rec.authenticity.assessment]}</p>
          <p>{rec.authenticity.explanation}</p>
          <p className="muted">Advice only. A person decides.</p>
        </div>
        <div>
          <h4>Final outcome</h4>
          <p className="verdict">
            {run.action ? (run.action.type === 'OPEN_ACCOUNT' ? 'Account opened' : 'Application declined')
              : run.status === 'SUPERSEDED' ? 'Replaced by a newer review' : 'Waiting for a person'}
          </p>
          {run.action && (
            <p>{run.humanDecision ? `${run.humanDecision.authenticity ? `Judged ${run.humanDecision.authenticity} by` : 'Decided by'} ${run.humanDecision.reviewer}: “${run.humanDecision.note}”` : 'Every policy rule passed, so no person was needed.'}</p>
          )}
          <p className="muted">{MODE_LABEL[run.mode]}{run.action && ` · ${run.action.reference} (simulated)`}</p>
        </div>
      </div>

      <div className="reasons">
        <Reasons title="Reasons for approving" items={reasonsFor} empty="The agents found none." titleOf={titleOf} />
        <Reasons title="Reasons against" items={reasonsAgainst} empty="The agents found none." titleOf={titleOf} />
      </div>
      {unchecked.length > 0 && (
        <p className="notice bad">Not checked because the agent failed: {unchecked.map((r) => titleOf(r.agent)).join(', ')}. The reasons above are incomplete.</p>
      )}

      {rec.nextSteps.length > 0 && (<><h4>Suggested next steps</h4><ul>{rec.nextSteps.map((s) => <li key={s}>{s}</li>)}</ul></>)}

      <details open={failed.length > 0}>
        <summary>Policy gate: {policy.rules.length - failed.length} of {policy.rules.length} rules passed</summary>
        <ul className="rules">
          {policy.rules.map((r) => (
            <li key={r.id}><span className={r.passed ? 'mark good' : 'mark bad'}>{r.passed ? 'Pass' : 'Stop'}</span> {r.description} <span className="muted">({sentence(r.detail)})</span></li>
          ))}
        </ul>
      </details>
    </section>
  );
}

interface ReasonsProps { title: string; items: RunOutcome['recommendation']['basis']; empty: string; titleOf: (name: AgentName) => string }
function Reasons({ title, items, empty, titleOf }: ReasonsProps) {
  return (
    <div>
      <h4>{title} ({items.length})</h4>
      {items.length === 0 ? <p className="muted">{empty}</p> : (
        <ul>
          {items.map((r) => (
            <li key={`${r.agent}:${r.findingCode}`}>
              {r.effect === 'blocks_approval' && <strong className="blocker">Serious: </strong>}{r.explanation}
              <small>{titleOf(r.agent)}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DecisionForm({ run, onDecided }: Pick<Props, 'run' | 'onDecided'>) {
  const [reviewer, setReviewer] = useState('');
  const [note, setNote] = useState('');
  const [authenticity, setAuthenticity] = useState<HumanDecisionRequest['authenticity'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!authenticity) return;
    const submitter = event.nativeEvent.submitter as HTMLButtonElement | null;
    const decision = submitter?.value === 'approve' ? 'approve' : 'reject';
    setBusy(true);
    setError(null);
    try {
      await onDecided(await api.decide(run.id, { decision, authenticity, reviewer, note }));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <form className="decision" onSubmit={(e) => void submit(e)}>
      <h3>Your decision</h3>
      <fieldset>
        <legend>After checking the evidence, is this applicant genuine or fake?</legend>
        {(['genuine', 'fake'] as const).map((value) => (
          <label key={value}><input type="radio" name="authenticity" required checked={authenticity === value} onChange={() => setAuthenticity(value)} /> {sentence(value)}</label>
        ))}
      </fieldset>
      <div className="form-row">
        <label className="field">Your name<input required minLength={2} maxLength={100} value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></label>
        <label className="field grow">Reason<input required minLength={5} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="buttons">
        <button type="submit" value="approve" className="primary" disabled={busy || authenticity === 'fake'}>Approve and open account</button>
        <button type="submit" value="reject" className="danger" disabled={busy}>Reject application</button>
      </div>
      {authenticity === 'fake' && <p className="muted">A case judged fake can only be rejected.</p>}
    </form>
  );
}

function AgentPanel({ agent, run }: { agent: AgentCard; run: RunDetail }) {
  const executions = run.executions.filter((e) => e.agent === agent.name);
  const last = executions.at(-1);
  // While running, a started attempt appears in the trace before its execution record exists.
  const lastEvent = run.trace.filter((t) => t.actor === agent.name).at(-1);
  const running = isActive(run.status) && (lastEvent?.type === 'agent_started' || lastEvent?.type === 'agent_attempt_failed');
  const state = running ? 'Working' : !last ? (isActive(run.status) ? 'Waiting' : 'Not run') : last.status === 'succeeded' ? 'Done' : 'Unavailable';
  const tone = state === 'Done' ? 'good' : state === 'Unavailable' ? 'bad' : '';
  const good = executions.findLast((e) => e.status === 'succeeded');
  const output = good?.output as { summary?: string; rationale?: string; findings?: Finding[]; confidence: number } | undefined;

  return (
    <article className="agent" aria-busy={running}>
      <header><h4>{agent.title}</h4><span className={`tag ${tone}`}>{state}</span></header>
      <p className="muted">{agent.goal}</p>
      {output && <p>{output.summary ?? output.rationale}</p>}
      {output?.findings && (
        <ul className="findings">
          {output.findings.map((f) => (
            <li key={f.code}><span className={`severity ${f.severity}`}>{sentence(f.severity)}</span><span>{f.message}<small>Evidence: {f.evidence.join(', ')}</small></span></li>
          ))}
        </ul>
      )}
      {state === 'Unavailable' && last?.error && <p className="notice bad">{last.error}</p>}
      <details>
        <summary>Responsibility and attempts ({executions.length})</summary>
        <p>{agent.role}</p>
        <p><strong>Receives:</strong> {agent.receives}</p>
        <p><strong>Returns:</strong> {agent.returns}</p>
        {executions.map((e) => <Attempt key={e.id} execution={e} />)}
      </details>
    </article>
  );
}

function Attempt({ execution: e }: { execution: AgentExecution }) {
  return (
    <details className="attempt">
      <summary>Round {e.round}, attempt {e.attempt}: {e.status} in {e.durationMs} ms</summary>
      {e.error && <p>{e.error}</p>}
      <h5>Input</h5><pre tabIndex={0}>{JSON.stringify(e.input, null, 2)}</pre>
      <h5>Output</h5><pre tabIndex={0}>{JSON.stringify(e.output, null, 2)}</pre>
    </details>
  );
}

function Trace({ run }: { run: RunDetail }) {
  return (
    <section>
      <h3>Execution trace</h3>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead><tr><th>Time</th><th>Actor</th><th>Event</th><th>Detail</th></tr></thead>
          <tbody>
            {run.trace.map((t) => (
              <tr key={t.id} className={['agent_attempt_failed', 'agent_unavailable', 'fallback_used'].includes(t.type) ? 'problem' : ''}>
                <td>{time(t.at)}</td><td>{t.actor.startsWith('human:') ? t.actor.slice(6) : sentence(t.actor)}</td><td>{sentence(t.type)}</td><td>{t.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
