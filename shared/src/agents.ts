/**
 * Typed contracts for every hand-off in the workflow.
 * Zod schemas are the source of truth: TypeScript types are inferred from them,
 * and the same schemas validate agent input and output at runtime.
 */
import { z } from 'zod';
import { caseDataSchema, documentTypeSchema } from './case';

export const agentNameSchema = z.enum([
  'document_completeness',
  'identity_consistency',
  'risk_indicator',
  'recommendation',
]);
export type AgentName = z.infer<typeof agentNameSchema>;

export const severitySchema = z.enum(['info', 'low', 'medium', 'high', 'critical']);
export type Severity = z.infer<typeof severitySchema>;

export const findingSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]+$/),
  severity: severitySchema,
  message: z.string().min(1),
  /** Case fields or upstream agents this finding is based on. */
  evidence: z.array(z.string()).min(1),
});
export type Finding = z.infer<typeof findingSchema>;

const agentReport = {
  summary: z.string().min(1),
  confidence: z.number().min(0).max(1),
  findings: z.array(findingSchema).min(1),
};

/* ---------- Document Completeness ---------- */

export const completenessInputSchema = z.object({
  reviewDate: z.iso.date(),
  customerType: caseDataSchema.shape.customerType,
  employmentStatus: caseDataSchema.shape.employment.shape.status,
  identityExpiryDate: z.iso.date(),
  documents: caseDataSchema.shape.documents,
});
export type CompletenessInput = z.infer<typeof completenessInputSchema>;

export const completenessOutputSchema = z.object({
  ...agentReport,
  status: z.enum(['complete', 'incomplete']),
  required: z.array(documentTypeSchema),
  missing: z.array(documentTypeSchema),
  unusable: z.array(z.object({ type: documentTypeSchema, reason: z.string() })),
});
export type CompletenessOutput = z.infer<typeof completenessOutputSchema>;

/* ---------- Identity Consistency ---------- */

export const identityInputSchema = z.object({
  declaredName: z.string(),
  declaredDateOfBirth: z.iso.date(),
  declaredAddress: caseDataSchema.shape.address,
  nationality: z.string(),
  identity: caseDataSchema.shape.identity,
  documents: caseDataSchema.shape.documents,
  /** Set only when another agent asked, through the supervisor, for a closer look. */
  followUpQuestion: z.string().nullable(),
});
export type IdentityInput = z.infer<typeof identityInputSchema>;

export const identityCheckSchema = z.object({
  field: z.enum(['name', 'date_of_birth', 'address']),
  declared: z.string(),
  observed: z.string().nullable(),
  result: z.enum(['match', 'partial', 'mismatch', 'not_available']),
});
export type IdentityCheck = z.infer<typeof identityCheckSchema>;

export const identityOutputSchema = z.object({
  ...agentReport,
  status: z.enum(['consistent', 'minor_discrepancies', 'inconsistent']),
  checks: z.array(identityCheckSchema).min(1),
  /** Whether a partial name match was backed up by the other documents. Null when not examined. */
  nameVariationCorroborated: z.boolean().nullable(),
});
export type IdentityOutput = z.infer<typeof identityOutputSchema>;

/* ---------- Hand-off envelope ---------- */

/** Downstream agents must handle a missing upstream result explicitly; it is never silently dropped. */
export const handoffSchema = <T extends z.ZodType>(output: T) =>
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), agent: agentNameSchema, output }),
    z.object({ status: z.literal('unavailable'), agent: agentNameSchema, reason: z.string() }),
  ]);
export type Handoff<T> =
  | { status: 'ok'; agent: AgentName; output: T }
  | { status: 'unavailable'; agent: AgentName; reason: string };

/* ---------- Risk Indicator ---------- */

export const riskInputSchema = z.object({
  customerType: caseDataSchema.shape.customerType,
  nationality: z.string(),
  countryOfResidence: z.string(),
  employment: caseDataSchema.shape.employment,
  indicators: caseDataSchema.shape.riskIndicators,
  completeness: handoffSchema(completenessOutputSchema),
  identity: handoffSchema(identityOutputSchema),
  /** False once the supervisor's follow-up budget is spent. */
  mayRequestFollowUp: z.boolean(),
});
export type RiskInput = z.infer<typeof riskInputSchema>;

export const followUpSchema = z.object({
  target: z.literal('identity_consistency'),
  question: z.string().min(1),
});

export const riskOutputSchema = z.object({
  ...agentReport,
  level: z.enum(['low', 'medium', 'high', 'prohibited']),
  score: z.number().min(0).max(100),
  factors: z.array(z.object({ name: z.string(), points: z.number(), reason: z.string() })),
  /** A request to the supervisor, which decides whether to grant it. */
  followUp: followUpSchema.nullable(),
});
export type RiskOutput = z.infer<typeof riskOutputSchema>;

/* ---------- Recommendation ---------- */

export const recommendationValueSchema = z.enum(['approve', 'reject', 'refer']);
export type RecommendationValue = z.infer<typeof recommendationValueSchema>;

export const authenticitySchema = z.enum(['likely_genuine', 'uncertain', 'likely_fake']);
export type Authenticity = z.infer<typeof authenticitySchema>;

/** Deliberately contains no raw case data: this agent reasons only over specialist reports. */
export const recommendationInputSchema = z.object({
  completeness: handoffSchema(completenessOutputSchema),
  identity: handoffSchema(identityOutputSchema),
  risk: handoffSchema(riskOutputSchema),
});
export type RecommendationInput = z.infer<typeof recommendationInputSchema>;

export const recommendationOutputSchema = z.object({
  recommendation: recommendationValueSchema,
  rationale: z.string().min(1),
  confidence: z.number().min(0).max(1),
  /** Advice only: a person makes the genuine/fake decision. Separate from risk, since a risky customer can be genuine. */
  authenticity: z.object({ assessment: authenticitySchema, explanation: z.string().min(1) }),
  /** The reasons for and against. Every citation must point at a finding a specialist really produced. */
  basis: z.array(
    z.object({
      agent: agentNameSchema,
      findingCode: z.string(),
      effect: z.enum(['supports_approval', 'raises_concern', 'blocks_approval']),
      explanation: z.string().min(1),
    }),
  ),
  nextSteps: z.array(z.string()),
});
export type RecommendationOutput = z.infer<typeof recommendationOutputSchema>;

/* ---------- Lookup maps ---------- */

export interface AgentInputs {
  document_completeness: CompletenessInput;
  identity_consistency: IdentityInput;
  risk_indicator: RiskInput;
  recommendation: RecommendationInput;
}
export interface AgentOutputs {
  document_completeness: CompletenessOutput;
  identity_consistency: IdentityOutput;
  risk_indicator: RiskOutput;
  recommendation: RecommendationOutput;
}
