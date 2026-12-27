/**
 * Deterministic stand-in for an LLM: one reasoning function per agent.
 * It receives only what a real model would receive (the agent's validated input).
 */
import type { AgentInputs, AgentOutputs, DocumentType, Finding, IdentityCheck, RecommendationOutput, Severity } from '@reviewer/shared';

type Reasoning = { [K in keyof AgentInputs]: (input: AgentInputs[K]) => AgentOutputs[K] };

const PROOF_OF_ADDRESS_MAX_AGE_DAYS = 90;
const HIGH_RISK_JURISDICTIONS = ['zarkovia'];

const finding = (code: string, severity: Severity, message: string, ...evidence: string[]): Finding => ({
  code, severity, message, evidence,
});
const label = (value: string) => value.replaceAll('_', ' ');
const words = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');

export function compareNames(a: string, b: string): 'match' | 'partial' | 'mismatch' {
  const [left, right] = [words(a), words(b)];
  if (left.join(' ') === right.join(' ')) return 'match';
  const [firstA = '', firstB = ''] = [left[0], right[0]];
  const sameSurname = left.at(-1) === right.at(-1);
  const shortened = firstA.slice(0, 2) === firstB.slice(0, 2);
  return sameSurname && shortened ? 'partial' : 'mismatch';
}

export const mockReasoning: Reasoning = {
  document_completeness(input) {
    const required: DocumentType[] = ['identity', 'proof_of_address'];
    if (input.customerType === 'business') required.push('company_registration');
    else if (['employed', 'self_employed', 'company_director'].includes(input.employmentStatus)) required.push('proof_of_income');

    const missing = required.filter((type) => !input.documents.some((d) => d.type === type));
    const reviewTime = Date.parse(input.reviewDate);

    const unusable: AgentOutputs['document_completeness']['unusable'] = [];
    for (const type of required) {
      const problems = input.documents
        .filter((d) => d.type === type)
        .map((d) => {
          if (!d.legible) return `${d.fileName} is not legible`;
          const ageDays = Math.floor((reviewTime - Date.parse(d.issuedOn)) / 86_400_000);
          if (ageDays < 0) return `${d.fileName} is dated in the future`;
          if (type === 'proof_of_address' && ageDays > PROOF_OF_ADDRESS_MAX_AGE_DAYS)
            return `${d.fileName} is ${ageDays} days old (limit ${PROOF_OF_ADDRESS_MAX_AGE_DAYS})`;
          if (type === 'identity' && input.identityExpiryDate < input.reviewDate) return `${d.fileName} has expired`;
          return null;
        });
      // One good copy is enough.
      const first = problems[0];
      if (first && problems.every((p) => p !== null)) unusable.push({ type, reason: first });
    }

    const findings = [
      ...missing.map((t) => finding(`MISSING_${t.toUpperCase()}`, 'medium', `Required document missing: ${label(t)}`, 'documents')),
      ...unusable.map((u) => finding(`UNUSABLE_${u.type.toUpperCase()}`, 'medium', u.reason, `documents.${u.type}`)),
    ];
    const complete = findings.length === 0;
    if (complete) {
      findings.push(finding('DOCUMENTS_COMPLETE', 'info', `All ${required.length} required documents are present and usable`, 'documents'));
    }
    return {
      status: complete ? 'complete' : 'incomplete',
      required, missing, unusable, findings,
      confidence: 0.96,
      summary: complete
        ? 'The document pack is complete.'
        : `The document pack has ${missing.length} missing and ${unusable.length} unusable required document(s).`,
    };
  },

  identity_consistency(input) {
    const { identity, documents } = input;
    const nameResult = compareNames(input.declaredName, identity.nameOnDocument);
    const addressProof = documents.find((d) => d.type === 'proof_of_address');
    const observedAddress = addressProof?.addressOnDocument ?? null;
    const observedWords = observedAddress ? words(observedAddress).join(' ') : '';
    const addressMatches = [input.declaredAddress.line1, input.declaredAddress.postcode].every((part) =>
      observedWords.includes(words(part).join(' ')),
    );
    const declaredAddress = [input.declaredAddress.line1, input.declaredAddress.city, input.declaredAddress.postcode].join(', ');
    const checks: IdentityCheck[] = [
      { field: 'name', declared: input.declaredName, observed: identity.nameOnDocument, result: nameResult },
      {
        field: 'date_of_birth', declared: input.declaredDateOfBirth, observed: identity.dateOfBirthOnDocument,
        result: input.declaredDateOfBirth === identity.dateOfBirthOnDocument ? 'match' : 'mismatch',
      },
      {
        field: 'address', declared: declaredAddress, observed: observedAddress,
        result: observedAddress === null ? 'not_available' : addressMatches ? 'match' : 'mismatch',
      },
    ];

    const findings: Finding[] = [];
    let corroborated: boolean | null = null;
    if (nameResult === 'mismatch') {
      findings.push(finding('NAME_MISMATCH', 'high', `Declared name "${input.declaredName}" does not match "${identity.nameOnDocument}" on the identity document`, 'profile.fullName', 'identity.nameOnDocument'));
    } else if (nameResult === 'partial') {
      if (input.followUpQuestion) {
        const others = documents.filter((d) => d.type !== 'identity');
        const backing = others.filter((d) => compareNames(d.nameOnDocument, input.declaredName) === 'match');
        corroborated = others.length > 0 && backing.length === others.length;
        findings.push(
          corroborated
            ? finding('NAME_VARIATION_CORROBORATED', 'low', `"${input.declaredName}" is used consistently on ${backing.length} other document(s), so it looks like a shortened form of "${identity.nameOnDocument}"`, 'documents.nameOnDocument')
            : finding('NAME_VARIATION_UNEXPLAINED', 'medium', `Other documents do not consistently use "${input.declaredName}"`, 'documents.nameOnDocument'),
        );
      } else {
        findings.push(finding('NAME_VARIATION', 'medium', `Declared name "${input.declaredName}" is similar to "${identity.nameOnDocument}" but not identical`, 'profile.fullName', 'identity.nameOnDocument'));
      }
    }
    if (checks[1]?.result === 'mismatch') {
      findings.push(finding('DATE_OF_BIRTH_MISMATCH', 'high', `Declared date of birth ${input.declaredDateOfBirth} differs from ${identity.dateOfBirthOnDocument} on the identity document`, 'profile.dateOfBirth', 'identity.dateOfBirthOnDocument'));
    }
    if (checks[2]?.result === 'mismatch') {
      findings.push(finding('ADDRESS_MISMATCH', 'medium', 'The declared address does not match the proof of address', 'address', 'documents.proof_of_address'));
    } else if (checks[2]?.result === 'not_available') {
      findings.push(finding('ADDRESS_UNVERIFIED', 'medium', 'No address evidence was available to compare', 'documents.proof_of_address'));
    }

    const inconsistent = findings.some((f) => f.severity === 'high');
    if (findings.length === 0) {
      findings.push(finding('IDENTITY_CONSISTENT', 'info', 'Name, date of birth and address match the evidence', 'profile', 'identity', 'documents'));
    }
    const status = inconsistent ? 'inconsistent' : checks.every((c) => c.result === 'match') ? 'consistent' : 'minor_discrepancies';
    return {
      status, checks, findings,
      nameVariationCorroborated: corroborated,
      confidence: status === 'minor_discrepancies' && !corroborated ? 0.65 : 0.93,
      summary: {
        consistent: 'Declared identity details match the evidence.',
        minor_discrepancies: 'Identity details broadly match, with small discrepancies.',
        inconsistent: 'Declared identity details conflict with the identity document.',
      }[status],
    };
  },

  risk_indicator(input) {
    const factors: AgentOutputs['risk_indicator']['factors'] = [];
    const findings: Finding[] = [];
    const add = (code: string, points: number, reason: string, ...evidence: string[]) => {
      const severity: Severity = points >= 100 ? 'critical' : points >= 35 ? 'high' : points >= 15 ? 'medium' : 'low';
      factors.push({ name: code, points, reason });
      findings.push(finding(code, severity, reason, ...evidence));
    };

    const { indicators, employment } = input;
    if (indicators.sanctionsScreening === 'confirmed_match') add('SANCTIONS_CONFIRMED', 100, 'Sanctions screening returned a confirmed match', 'riskIndicators.sanctionsScreening');
    if (indicators.sanctionsScreening === 'possible_match') add('SANCTIONS_POSSIBLE', 60, 'Sanctions screening returned a possible match that needs clearing', 'riskIndicators.sanctionsScreening');
    if (indicators.politicallyExposed) add('POLITICALLY_EXPOSED', 40, 'Customer is a politically exposed person', 'riskIndicators.politicallyExposed');
    if (indicators.adverseMedia) add('ADVERSE_MEDIA', 30, 'Adverse media was reported', 'riskIndicators.adverseMedia');
    if ([input.nationality, input.countryOfResidence].some((c) => HIGH_RISK_JURISDICTIONS.includes(c.toLowerCase()))) add('HIGH_RISK_JURISDICTION', 35, 'Customer is linked to a high-risk jurisdiction', 'profile.nationality', 'address.country');
    if (['cash', 'unknown'].includes(indicators.sourceOfFunds)) add('OPAQUE_SOURCE_OF_FUNDS', 20, `Source of funds is ${indicators.sourceOfFunds}`, 'riskIndicators.sourceOfFunds');
    if (indicators.expectedMonthlyTurnover * 12 > employment.annualIncome * 2) add('TURNOVER_EXCEEDS_INCOME', 20, 'Expected yearly turnover is more than twice the declared income', 'riskIndicators.expectedMonthlyTurnover', 'employment.annualIncome');

    // Upstream reports change this assessment, not just the raw case data.
    let followUp: AgentOutputs['risk_indicator']['followUp'] = null;
    if (input.identity.status === 'ok') {
      const report = input.identity.output;
      const nameCheck = report.checks.find((c) => c.field === 'name');
      if (report.status === 'inconsistent') {
        add('IDENTITY_CONFLICT', 40, 'The identity agent found conflicting identity details', 'agent:identity_consistency');
      } else if (nameCheck?.result === 'partial' && report.nameVariationCorroborated !== true) {
        add('NAME_VARIATION_OPEN', 25, 'The name variation has not been explained', 'agent:identity_consistency');
        if (input.mayRequestFollowUp && report.nameVariationCorroborated === null) {
          followUp = {
            target: 'identity_consistency',
            question: `Do the other documents support "${nameCheck.declared}" as a variation of "${nameCheck.observed}"?`,
          };
        }
      } else if (report.status === 'minor_discrepancies') {
        add('MINOR_IDENTITY_DISCREPANCY', 5, 'Small identity discrepancies were noted', 'agent:identity_consistency');
      }
    }
    if (input.completeness.status === 'ok' && input.completeness.output.status === 'incomplete') {
      add('INCOMPLETE_EVIDENCE', 15, 'Risk was assessed on an incomplete document pack', 'agent:document_completeness');
    }

    const score = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
    const level = indicators.sanctionsScreening === 'confirmed_match' ? 'prohibited' : score >= 60 ? 'high' : score >= 25 ? 'medium' : 'low';
    if (findings.length === 0) findings.push(finding('NO_RISK_INDICATORS', 'info', 'No risk indicators were triggered', 'riskIndicators'));

    const blind = [input.completeness, input.identity].filter((h) => h.status === 'unavailable').length;
    return {
      level, score, factors, findings, followUp,
      confidence: 0.92 - blind * 0.3,
      summary: `Risk is ${level} (score ${score}/100)${blind ? `, assessed without ${blind} upstream report(s)` : ''}.`,
    };
  },

  recommendation(input) {
    const reports = [input.completeness, input.identity, input.risk];
    const available = reports.flatMap((r) => (r.status === 'ok' ? [r] : []));
    const unavailable = reports.flatMap((r) => (r.status === 'unavailable' ? [r.agent] : []));

    const basis: RecommendationOutput['basis'] = available.flatMap((r) =>
      r.output.findings.map((f) => ({
        agent: r.agent,
        findingCode: f.code,
        effect:
          f.severity === 'info' || f.code === 'NAME_VARIATION_CORROBORATED' ? ('supports_approval' as const)
          : f.severity === 'high' || f.severity === 'critical' ? ('blocks_approval' as const)
          : ('raises_concern' as const),
      })),
    );

    const risk = input.risk.status === 'ok' ? input.risk.output : null;
    const identity = input.identity.status === 'ok' ? input.identity.output : null;
    const completeness = input.completeness.status === 'ok' ? input.completeness.output : null;
    const confidence = Math.min(0.95, ...available.map((r) => r.output.confidence));

    if (risk?.level === 'prohibited') {
      return { recommendation: 'reject', basis, confidence, rationale: 'Sanctions screening returned a confirmed match, which rules out onboarding.', nextSteps: ['Escalate to the financial crime team', 'Do not tell the applicant the reason'] };
    }
    if (identity && identity.checks.filter((c) => c.field !== 'address').every((c) => c.result === 'mismatch')) {
      return { recommendation: 'reject', basis, confidence, rationale: 'Both the name and date of birth conflict with the identity document, so identity cannot be established.', nextSteps: ['Confirm the mismatch against the original document'] };
    }

    const concerns: string[] = [];
    const nextSteps: string[] = [];
    if (unavailable.length > 0) {
      concerns.push(`there is no result from ${unavailable.map(label).join(', ')}`);
      nextSteps.push(`Check manually: ${unavailable.map(label).join(', ')}`);
    }
    if (completeness?.status === 'incomplete') {
      concerns.push('the document pack is incomplete');
      nextSteps.push(...[...completeness.missing, ...completeness.unusable.map((u) => u.type)].map((t) => `Request a valid ${label(t)} document`));
    }
    if (identity?.status === 'inconsistent') concerns.push('identity details conflict');
    if (identity?.checks.some((c) => c.field === 'address' && c.result === 'mismatch')) concerns.push('the address does not match');
    if (risk && risk.level !== 'low') {
      concerns.push(`risk is ${risk.level} (${risk.score}/100)`);
      nextSteps.push('Carry out enhanced due diligence on the listed risk factors');
    }
    if (concerns.length > 0) {
      return { recommendation: 'refer', basis, confidence: available.length ? confidence : 0, rationale: `A person should review this case because ${concerns.join('; ')}.`, nextSteps };
    }
    return { recommendation: 'approve', basis, confidence, rationale: 'Documents are complete, identity is supported by the evidence and risk is low.', nextSteps: [] };
  },
};
