/**
 * The boundary between AI advice and executable actions. Deterministic code, no model involved.
 * It re-checks critical facts from the raw case, so a wrong AI answer cannot open an account alone.
 */
import type {
  AutonomyMode, CaseData, Finding, HumanDecisionRequest, PolicyDecision, PolicyRule, RecommendationOutput, SpecialistReports,
} from '@reviewer/shared';

export const MIN_AUTO_CONFIDENCE = 0.85;
export const MAX_AUTO_RISK_SCORE = 20;

export interface PolicyInput {
  mode: AutonomyMode;
  /** The human guardrail: false means a person must decide, whatever the mode or the AI says. */
  automaticDecisionsAllowed: boolean;
  caseData: CaseData;
  reports: SpecialistReports;
  recommendation: RecommendationOutput;
  reviewDate: string;
}

export function evaluatePolicy({ mode, automaticDecisionsAllowed, caseData, reports, recommendation, reviewDate }: PolicyInput): PolicyDecision {
  const { document_completeness: completeness, identity_consistency: identity, risk_indicator: risk } = reports;
  const all = [completeness, identity, risk];
  const unavailable = all.filter((r) => r.status === 'unavailable').map((r) => r.agent);
  const findings: Finding[] = all.flatMap((r) => (r.status === 'ok' ? r.output.findings : []));
  const serious = findings.filter((f) => f.severity === 'high' || f.severity === 'critical').map((f) => f.code);
  const confidence = Math.min(recommendation.confidence, ...all.map((r) => (r.status === 'ok' ? r.output.confidence : 0)));
  const indicators = caseData.riskIndicators;

  const rule = (id: string, description: string, passed: boolean, detail: string): PolicyRule => ({ id, description, passed, detail });
  const rules = [
    rule('human_guardrail', 'An administrator has unlocked automatic decisions', automaticDecisionsAllowed, automaticDecisionsAllowed ? 'unlocked' : 'locked, a person must decide'),
    rule('mode', 'Autonomy mode allows automatic processing', mode === 'exception_only', mode),
    rule('approve_only', 'Only approvals may be automatic', recommendation.recommendation === 'approve', recommendation.recommendation),
    rule('agents_available', 'Every specialist delivered a valid report', unavailable.length === 0, unavailable.join(', ') || 'all available'),
    rule('documents', 'Documents are complete', completeness.status === 'ok' && completeness.output.status === 'complete', completeness.status === 'ok' ? completeness.output.status : 'unavailable'),
    rule('identity', 'Identity is consistent, or its name variation is corroborated',
      identity.status === 'ok' && (identity.output.status === 'consistent' ||
        (identity.output.status === 'minor_discrepancies' && identity.output.nameVariationCorroborated === true)),
      identity.status === 'ok' ? identity.output.status : 'unavailable'),
    rule('risk', `Risk is low with a score of ${MAX_AUTO_RISK_SCORE} or less`, risk.status === 'ok' && risk.output.level === 'low' && risk.output.score <= MAX_AUTO_RISK_SCORE, risk.status === 'ok' ? `${risk.output.level}, ${risk.output.score}` : 'unavailable'),
    rule('no_serious_findings', 'No high or critical findings', serious.length === 0, serious.join(', ') || 'none'),
    rule('confidence', `Lowest agent confidence is at least ${MIN_AUTO_CONFIDENCE}`, confidence >= MIN_AUTO_CONFIDENCE, confidence.toFixed(2)),
    rule('raw_screening', 'Raw case data shows no sanctions, PEP or adverse media flag',
      indicators.sanctionsScreening === 'clear' && !indicators.politicallyExposed && !indicators.adverseMedia, `sanctions ${indicators.sanctionsScreening}, PEP ${indicators.politicallyExposed ? 'yes' : 'no'}, adverse media ${indicators.adverseMedia ? 'yes' : 'no'}`),
    rule('raw_identity', 'Raw case data shows a valid ID with a matching date of birth',
      caseData.identity.expiryDate >= reviewDate && caseData.identity.dateOfBirthOnDocument === caseData.profile.dateOfBirth, `expires ${caseData.identity.expiryDate}`),
  ];
  const reasons = rules.filter((r) => !r.passed).map((r) => r.description);
  return { disposition: reasons.length === 0 ? 'auto_execute' : 'human_review', rules, reasons };
}

/** Limits that apply to people too. Returns the reason the decision is blocked, or null. */
export function humanDecisionBlock(
  caseData: CaseData, { decision, authenticity }: Pick<HumanDecisionRequest, 'decision' | 'authenticity'>,
): string | null {
  if (decision !== 'approve') return null;
  if (authenticity === 'fake') return 'A case judged fake cannot be approved';
  if (caseData.riskIndicators.sanctionsScreening === 'confirmed_match') return 'A case with a confirmed sanctions match cannot be approved';
  return null;
}
