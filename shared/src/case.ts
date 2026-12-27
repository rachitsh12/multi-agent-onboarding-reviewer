import { z } from 'zod';

const isoDate = z.iso.date();
const text = z.string().trim().min(1).max(200);

export const documentTypeSchema = z.enum([
  'identity',
  'proof_of_address',
  'proof_of_income',
  'company_registration',
]);
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const supportingDocumentSchema = z.object({
  type: documentTypeSchema,
  fileName: text,
  issuedOn: isoDate,
  nameOnDocument: text,
  addressOnDocument: z.string().trim().max(300).nullable(),
  legible: z.boolean(),
});
export type SupportingDocument = z.infer<typeof supportingDocumentSchema>;

export const caseDataSchema = z.object({
  customerType: z.enum(['individual', 'business']),
  profile: z.object({
    fullName: text,
    dateOfBirth: isoDate,
    nationality: text,
    email: z.email(),
    phone: text,
  }),
  identity: z.object({
    documentType: z.enum(['passport', 'national_id', 'driving_licence']),
    documentNumber: text,
    nameOnDocument: text,
    dateOfBirthOnDocument: isoDate,
    expiryDate: isoDate,
    issuingCountry: text,
  }),
  address: z.object({ line1: text, city: text, postcode: text, country: text }),
  employment: z.object({
    status: z.enum(['employed', 'self_employed', 'company_director', 'student', 'retired', 'unemployed']),
    organisation: z.string().trim().max(200).nullable(),
    industry: text,
    annualIncome: z.number().min(0),
  }),
  documents: z.array(supportingDocumentSchema).max(20),
  riskIndicators: z.object({
    politicallyExposed: z.boolean(),
    sanctionsScreening: z.enum(['clear', 'possible_match', 'confirmed_match']),
    adverseMedia: z.boolean(),
    sourceOfFunds: z.enum(['salary', 'business_income', 'savings', 'investments', 'cash', 'unknown']),
    expectedMonthlyTurnover: z.number().min(0),
  }),
});
export type CaseData = z.infer<typeof caseDataSchema>;

export const createCaseSchema = z.object({ title: text, data: caseDataSchema });
export type CreateCaseRequest = z.infer<typeof createCaseSchema>;
