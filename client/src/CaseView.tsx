import { agentNameSchema, type AppConfig, type AutonomyMode, type CaseData, type CaseDetail, type Fault, type RunDetail } from '@reviewer/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { errorText, isActive, MODE_LABEL, sentence, STATUS_LABEL, time } from './format';
import { RunView } from './RunView';

const FAULT_LABEL: Record<Fault['kind'], string> = {
  fail_once: 'fails once, then recovers',
  always_fail: 'always fails',
  malformed_output: 'returns incomplete output',
  timeout: 'times out',
};

interface Props { caseId: string; config: AppConfig; onChanged: () => Promise<void> }

export function CaseView({ caseId, config, onChanged }: Props) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [mode, setMode] = useState<AutonomyMode>('approval_required');
  const [faultKey, setFaultKey] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const next = await api.case(caseId);
    setDetail(next);
    return next;
  }, [caseId]);

  useEffect(() => {
    let current = true;
    load()
      .then(async (c) => (c.runs[0] ? api.run(c.runs[0].id) : null))
      .then((r) => { if (current && r) { setRun(r); if (config.automaticDecisionsAllowed) setMode(r.mode); } })
      .catch((e: unknown) => { if (current) setError(errorText(e)); });
    return () => { current = false; };
  }, [load, config.automaticDecisionsAllowed]);

  // Poll while agents are working; each response schedules the next request.
  useEffect(() => {
    if (!run || !isActive(run.status)) return;
    let current = true;
    const timer = setTimeout(() => {
      api.run(run.id).then(async (next) => {
        if (!current) return;
        setRun(next);
        if (!isActive(next.status)) await Promise.all([load(), onChanged()]);
      }).catch((e: unknown) => { if (current) setError(`${errorText(e)} Reload to see the latest state.`); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [run, load, onChanged]);

  if (!detail) return error ? <p className="notice bad" role="alert">{error}</p> : <p>Loading case…</p>;

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const [agent, kind] = faultKey.split(':');
      const fault = faultKey ? ({ agent, kind } as Fault) : null;
      setRun(await api.startRun(caseId, { mode, fault }));
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  };
  const busy = starting || (run !== null && isActive(run.status));

  return (
    <>
      <div className="case-head">
        <h2>{detail.data.profile.fullName}</h2>
        <p>{detail.title} · {detail.id}</p>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}

      {detail.action ? (
        <p className="notice">This case is closed. Create a new case to run another review.</p>
      ) : (
        <section className="controls" aria-label="Start a review">
          <fieldset disabled={busy}>
            <legend>Autonomy mode</legend>
            {(Object.keys(MODE_LABEL) as AutonomyMode[]).map((m) => {
              const locked = m === 'exception_only' && !config.automaticDecisionsAllowed;
              return (
                <label key={m} className={locked ? 'muted' : ''}>
                  <input type="radio" name="mode" checked={mode === m} disabled={locked} onChange={() => setMode(m)} /> {MODE_LABEL[m]}{locked && ' (locked)'}
                </label>
              );
            })}
            {!config.automaticDecisionsAllowed && <small className="muted">Human guardrail on: a person decides every case.</small>}
          </fieldset>
          {config.faultInjectionEnabled && (
            <label className="field">
              Simulate a problem (demo)
              <select value={faultKey} disabled={busy} onChange={(e) => setFaultKey(e.target.value)}>
                <option value="">None</option>
                {agentNameSchema.options.map((agent) => (
                  <optgroup key={agent} label={config.agents.find((a) => a.name === agent)?.title ?? agent}>
                    {(Object.keys(FAULT_LABEL) as Fault['kind'][]).map((kind) => (
                      <option key={kind} value={`${agent}:${kind}`}>{sentence(agent)} {FAULT_LABEL[kind]}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          <button className="primary" disabled={busy} onClick={() => void start()}>
            {busy ? 'Reviewing…' : detail.runs.length ? 'Review again' : 'Start review'}
          </button>
        </section>
      )}

      {detail.runs.length > 1 && (
        <label className="field inline">
          Showing review
          <select value={run?.id ?? ''} disabled={busy}
            onChange={(e) => { api.run(e.target.value).then(setRun, (x: unknown) => setError(errorText(x))); }}>
            {detail.runs.map((r) => (
              <option key={r.id} value={r.id}>{time(r.createdAt)} · {MODE_LABEL[r.mode]} · {STATUS_LABEL[r.status]}</option>
            ))}
          </select>
        </label>
      )}

      {run ? (
        <RunView key={run.id} run={run} agents={config.agents}
          onDecided={async (next) => { setRun(next); await Promise.all([load(), onChanged()]); }} />
      ) : (
        <p className="empty">No review yet. Choose an autonomy mode and start one.</p>
      )}
      <CaseFacts data={detail.data} />
    </>
  );
}

function CaseFacts({ data }: { data: CaseData }) {
  const groups: [string, [string, string][]][] = [
    ['Customer', [['Type', sentence(data.customerType)], ['Date of birth', data.profile.dateOfBirth], ['Nationality', data.profile.nationality], ['Email', data.profile.email], ['Phone', data.profile.phone]]],
    ['Identity document', [['Type', sentence(data.identity.documentType)], ['Number', data.identity.documentNumber], ['Name', data.identity.nameOnDocument], ['Date of birth', data.identity.dateOfBirthOnDocument], ['Expires', data.identity.expiryDate]]],
    ['Address', [['Street', data.address.line1], ['City', data.address.city], ['Postcode', data.address.postcode], ['Country', data.address.country]]],
    ['Employment or company', [['Status', sentence(data.employment.status)], ['Organisation', data.employment.organisation ?? 'None'], ['Industry', data.employment.industry], ['Yearly income', data.employment.annualIncome.toLocaleString()]]],
    ['Risk indicators', [['Sanctions screening', sentence(data.riskIndicators.sanctionsScreening)], ['Politically exposed', data.riskIndicators.politicallyExposed ? 'Yes' : 'No'], ['Adverse media', data.riskIndicators.adverseMedia ? 'Yes' : 'No'], ['Source of funds', sentence(data.riskIndicators.sourceOfFunds)], ['Monthly turnover', data.riskIndicators.expectedMonthlyTurnover.toLocaleString()]]],
    ['Supporting documents', data.documents.map((d) => [sentence(d.type), `${d.nameOnDocument}, issued ${d.issuedOn}${d.legible ? '' : ', not legible'}`])],
  ];
  return (
    <section>
      <h3>Case information</h3>
      <div className="facts">
        {groups.map(([title, rows]) => (
          <div key={title}>
            <h4>{title}</h4>
            {rows.length === 0 && <p>None supplied</p>}
            <dl>{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </div>
        ))}
      </div>
    </section>
  );
}
