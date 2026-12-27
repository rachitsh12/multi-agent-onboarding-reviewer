import type { AppConfig, AutonomyMetrics, CaseSummary } from '@reviewer/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { CaseForm } from './CaseForm';
import { CaseView } from './CaseView';
import { errorText, isActive, RECOMMENDATION_LABEL, STATUS_LABEL } from './format';

const NEW_CASE = 'new';

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [metrics, setMetrics] = useState<AutonomyMetrics | null>(null);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextCases, nextMetrics] = await Promise.all([api.cases(), api.metrics()]);
      setCases(nextCases);
      setMetrics(nextMetrics);
      setSelected((current) => current ?? nextCases[0]?.id ?? NEW_CASE);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    api.config().then(setConfig, (e: unknown) => setError(errorText(e)));
    void refresh();
  }, [refresh]);

  return (
    <div className="shell">
      <header className="topbar">
        <div>
          <h1>Onboarding Case Reviewer</h1>
          <p>Synthetic data only{config && ` · AI provider: ${config.provider}`}</p>
        </div>
        {metrics && (
          <dl className="metrics">
            <div><dt>Handled automatically</dt><dd>{metrics.autoExecuted}</dd></div>
            <div><dt>Decided by people</dt><dd>{metrics.humanDecisions}</dd></div>
            <div title="Only counts cases where the AI recommended approve or reject">
              <dt>People agreed with AI</dt>
              <dd>{metrics.comparable ? `${metrics.agreements} of ${metrics.comparable}` : 'No data yet'}</dd>
            </div>
          </dl>
        )}
      </header>

      <nav className="sidebar" aria-label="Cases">
        <button className="primary" onClick={() => setSelected(NEW_CASE)}>New case</button>
        <ul>
          {cases.map((c) => (
            <li key={c.id}>
              <button className="case-item" aria-current={selected === c.id} onClick={() => setSelected(c.id)}>
                <strong>{c.customerName}</strong>
                <span>{c.title}</span>
                <CaseStatus summary={c} />
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <main>
        {error && <p className="notice bad" role="alert">{error} <button onClick={() => window.location.reload()}>Try again</button></p>}
        {selected === NEW_CASE && (
          <CaseForm onCreated={(id) => { setSelected(id); void refresh(); }} />
        )}
        {selected && selected !== NEW_CASE && config && (
          <CaseView key={selected} caseId={selected} config={config} onChanged={refresh} />
        )}
      </main>
    </div>
  );
}

function CaseStatus({ summary: { latestRun } }: { summary: CaseSummary }) {
  if (!latestRun) return <span className="tag">Not reviewed</span>;
  const { status, recommendation } = latestRun;
  const tone = status === 'AWAITING_HUMAN' ? 'warn' : status === 'FAILED' ? 'bad' : status === 'COMPLETED' ? 'good' : '';
  return (
    <span className={`tag ${tone}`}>
      {STATUS_LABEL[status]}{!isActive(status) && recommendation && ` · AI: ${RECOMMENDATION_LABEL[recommendation].split(' ')[0]}`}
    </span>
  );
}
