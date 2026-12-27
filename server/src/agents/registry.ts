import {
  completenessInputSchema,
  completenessOutputSchema,
  identityInputSchema,
  identityOutputSchema,
  recommendationInputSchema,
  recommendationOutputSchema,
  riskInputSchema,
  riskOutputSchema,
  type AgentCard,
  type AgentName,
} from '@reviewer/shared';
import type { AgentDefinition } from './definition';

const completeness: AgentDefinition<'document_completeness'> = {
  name: 'document_completeness',
  title: 'Document Completeness Agent',
  goal: 'Decide whether the evidence pack is sufficient to review this customer.',
  role: 'First-line specialist. Judges presence and usability of documents, not who the customer is or how risky they are.',
  receives: 'Document metadata, customer type, employment status, ID expiry date',
  returns: 'Complete or incomplete, plus missing and unusable documents',
  instructions: [
    'Always require identity and proof_of_address. Businesses also need company_registration; working individuals need proof_of_income.',
    'Proof of address must be 90 days old or less. Illegible, future-dated or expired documents are unusable.',
  ],
  inputSchema: completenessInputSchema,
  outputSchema: completenessOutputSchema,
  verify(input, output) {
    const problems: string[] = [];
    const hasGaps = output.missing.length + output.unusable.length > 0;
    if ((output.status === 'incomplete') !== hasGaps) problems.push('status contradicts the missing/unusable lists');
    for (const type of ['identity', 'proof_of_address'] as const) {
      if (!output.required.includes(type)) problems.push(`${type} must always be required`);
    }
    for (const type of output.required) {
      const present = input.documents.some((d) => d.type === type);
      if (present === output.missing.includes(type)) problems.push(`missing list is wrong about ${type}`);
    }
    return problems;
  },
};

const identity: AgentDefinition<'identity_consistency'> = {
  name: 'identity_consistency',
  title: 'Identity Consistency Agent',
  goal: 'Establish whether the declared identity agrees with the evidence.',
  role: 'First-line specialist. Compares name, date of birth and address. Also answers one follow-up question from the Risk Indicator Agent.',
  receives: 'Declared details, identity document, supporting documents, optional follow-up question',
  returns: 'Consistent, minor discrepancies or inconsistent, plus a check per field',
  instructions: [
    'Use "partial" for plausible name variations with the same surname, such as shortened first names.',
    'When followUpQuestion is set, check whether the other documents support the variation and set nameVariationCorroborated.',
  ],
  inputSchema: identityInputSchema,
  outputSchema: identityOutputSchema,
  verify(input, output) {
    const problems: string[] = [];
    for (const field of ['name', 'date_of_birth', 'address'] as const) {
      if (output.checks.filter((c) => c.field === field).length !== 1) problems.push(`expected exactly one ${field} check`);
    }
    const birthDatesMatch = input.declaredDateOfBirth === input.identity.dateOfBirthOnDocument;
    const birthCheck = output.checks.find((c) => c.field === 'date_of_birth');
    if (birthCheck && (birthCheck.result === 'match') !== birthDatesMatch) problems.push('date_of_birth check contradicts the input');
    if (output.status === 'consistent' && output.checks.some((c) => c.result !== 'match')) problems.push('status is consistent but a check did not match');
    return problems;
  },
};

const risk: AgentDefinition<'risk_indicator'> = {
  name: 'risk_indicator',
  title: 'Risk Indicator Agent',
  goal: 'Rate the financial crime risk of onboarding this customer.',
  role: 'Second-line specialist. Combines risk indicators with both first-line reports, and may ask the supervisor for one follow-up identity check.',
  receives: 'Risk indicators, employment, both first-line reports (or notice that one is unavailable)',
  returns: 'Risk level, score, contributing factors, optional follow-up request',
  instructions: [
    'Score 0-100. Below 25 is low, 25-59 medium, 60 or more high. A confirmed sanctions match is always prohibited.',
    'Request a follow-up only if mayRequestFollowUp is true and a partial name match is still unexplained.',
    'Lower your confidence when an upstream report is unavailable.',
  ],
  inputSchema: riskInputSchema,
  outputSchema: riskOutputSchema,
  verify(input, output) {
    const problems: string[] = [];
    const confirmed = input.indicators.sanctionsScreening === 'confirmed_match';
    if (confirmed !== (output.level === 'prohibited')) problems.push('level contradicts the sanctions screening result');
    const expected = output.score >= 60 ? 'high' : output.score >= 25 ? 'medium' : 'low';
    if (output.level !== 'prohibited' && output.level !== expected) problems.push(`score ${output.score} should be ${expected}`);
    if (output.followUp && !input.mayRequestFollowUp) problems.push('follow-up requested when none is allowed');
    return problems;
  },
};

const recommendation: AgentDefinition<'recommendation'> = {
  name: 'recommendation',
  title: 'Recommendation Agent',
  goal: 'Weigh the specialist reports into one explained recommendation.',
  role: 'Final adviser. Sees only specialist reports, never raw case data, and has no ability to execute anything.',
  receives: 'All three specialist reports (or notice that one is unavailable)',
  returns: 'Approve, reject or refer, a genuine/fake assessment, reasons for and against, and next steps',
  instructions: [
    'Never approve if a report is unavailable, documents are incomplete, identity is inconsistent or risk is not low.',
    'Reject only for prohibited risk or an identity that cannot be established. Otherwise refer.',
    'Give reasons for and against on every case. Cite every finding, using its exact agent name and code, and explain why it matters.',
    'Assess whether the applicant looks genuine or fake from identity evidence only. This is advice: a person decides.',
  ],
  inputSchema: recommendationInputSchema,
  outputSchema: recommendationOutputSchema,
  verify(input, output) {
    const reports = [input.completeness, input.identity, input.risk];
    const known = new Set(reports.flatMap((r) => (r.status === 'ok' ? r.output.findings.map((f) => `${r.agent}:${f.code}`) : [])));
    const problems = output.basis
      .filter((b) => !known.has(`${b.agent}:${b.findingCode}`))
      .map((b) => `cites a finding that does not exist: ${b.agent}:${b.findingCode}`);
    const cited = new Set(output.basis.map((b) => `${b.agent}:${b.findingCode}`));
    for (const key of known) if (!cited.has(key)) problems.push(`leaves out a finding: ${key}`);
    const looksGenuine = output.authenticity.assessment === 'likely_genuine';
    if (looksGenuine && (input.identity.status !== 'ok' || input.identity.output.status === 'inconsistent')) {
      problems.push('cannot call the applicant likely genuine without a consistent identity report');
    }
    if (output.recommendation === 'approve' && reports.some((r) => r.status === 'unavailable')) problems.push('cannot approve with a report unavailable');
    return problems;
  },
};

export const agents: { [K in AgentName]: AgentDefinition<K> } = {
  document_completeness: completeness,
  identity_consistency: identity,
  risk_indicator: risk,
  recommendation,
};

export const agentCards: AgentCard[] = Object.values(agents).map(({ name, title, goal, role, receives, returns }) => ({
  name, title, goal, role, receives, returns,
}));
