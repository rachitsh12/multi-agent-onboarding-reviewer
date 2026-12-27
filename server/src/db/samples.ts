/**
 * Entirely fictional onboarding cases. Dates are relative to today so that
 * freshness rules (e.g. proof of address under 90 days old) keep working.
 */
import type { CaseData, CreateCaseRequest, SupportingDocument } from '@reviewer/shared';

const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const cleanCase = (): CaseData => ({
  customerType: 'individual',
  profile: {
    fullName: 'Amelia Hartwell',
    dateOfBirth: '1990-04-12',
    nationality: 'Northland',
    email: 'amelia.hartwell@example.com',
    phone: '+00 555 0101',
  },
  identity: {
    documentType: 'passport',
    documentNumber: 'SYN-P-100234',
    nameOnDocument: 'Amelia Hartwell',
    dateOfBirthOnDocument: '1990-04-12',
    expiryDate: day(1500),
    issuingCountry: 'Northland',
  },
  address: { line1: '14 Sample Street', city: 'Testville', postcode: 'TS1 4AB', country: 'Northland' },
  employment: { status: 'employed', organisation: 'Example Robotics Ltd', industry: 'Engineering', annualIncome: 62000 },
  documents: [
    document('identity', 'passport.pdf', 'Amelia Hartwell', -300),
    document('proof_of_address', 'utility-bill.pdf', 'Amelia Hartwell', -20, '14 Sample Street, Testville, TS1 4AB'),
    document('proof_of_income', 'payslip.pdf', 'Amelia Hartwell', -15),
  ],
  riskIndicators: {
    politicallyExposed: false,
    sanctionsScreening: 'clear',
    adverseMedia: false,
    sourceOfFunds: 'salary',
    expectedMonthlyTurnover: 4500,
  },
});

function document(
  type: SupportingDocument['type'], fileName: string, name: string, issuedDaysAgo: number, address: string | null = null,
): SupportingDocument {
  return { type, fileName, issuedOn: day(issuedDaysAgo), nameOnDocument: name, addressOnDocument: address, legible: true };
}

function variant(title: string, change: (data: CaseData) => void): CreateCaseRequest {
  const data = cleanCase();
  change(data);
  return { title, data };
}

export function sampleCases(): CreateCaseRequest[] {
  return [
    variant('Clean applicant', () => {}),
    variant('Shortened first name', (d) => {
      d.profile.fullName = 'Jon Fairweather';
      d.profile.email = 'jon.fairweather@example.com';
      d.identity.nameOnDocument = 'Jonathan Fairweather';
      d.identity.documentNumber = 'SYN-P-100871';
      for (const doc of d.documents) doc.nameOnDocument = doc.type === 'identity' ? 'Jonathan Fairweather' : 'Jon Fairweather';
    }),
    variant('Missing and outdated documents', (d) => {
      d.profile.fullName = d.identity.nameOnDocument = 'Priya Samplewala';
      d.profile.email = 'priya.samplewala@example.com';
      d.identity.documentNumber = 'SYN-P-100455';
      d.documents = [
        document('identity', 'passport.pdf', 'Priya Samplewala', -400),
        document('proof_of_address', 'bank-letter.pdf', 'Priya Samplewala', -210, '14 Sample Street, Testville, TS1 4AB'),
      ];
    }),
    variant('Identity mismatch', (d) => {
      d.profile.fullName = 'Marcus Placeholder';
      d.profile.email = 'marcus.placeholder@example.com';
      d.identity.nameOnDocument = 'Victor Mockington';
      d.identity.dateOfBirthOnDocument = '1978-11-02';
      d.identity.documentNumber = 'SYN-P-100912';
      for (const doc of d.documents) doc.nameOnDocument = 'Marcus Placeholder';
    }),
    variant('Politically exposed business owner', (d) => {
      d.customerType = 'business';
      d.profile.fullName = d.identity.nameOnDocument = 'Helena Fictive';
      d.profile.email = 'helena@fictive-trading.example.com';
      d.profile.nationality = d.identity.issuingCountry = 'Zarkovia';
      d.identity.documentNumber = 'SYN-P-100777';
      d.employment = {
        status: 'company_director', organisation: 'Fictive Trading Ltd', industry: 'Import and export', annualIncome: 90000,
      };
      d.documents = [
        document('identity', 'passport.pdf', 'Helena Fictive', -500),
        document('proof_of_address', 'utility-bill.pdf', 'Helena Fictive', -30, '14 Sample Street, Testville, TS1 4AB'),
        document('company_registration', 'registration.pdf', 'Helena Fictive', -800),
      ];
      d.riskIndicators = {
        politicallyExposed: true, sanctionsScreening: 'clear', adverseMedia: true,
        sourceOfFunds: 'cash', expectedMonthlyTurnover: 85000,
      };
    }),
    variant('Confirmed sanctions match', (d) => {
      d.profile.fullName = d.identity.nameOnDocument = 'Orson Testovich';
      d.profile.email = 'orson.testovich@example.com';
      d.identity.documentNumber = 'SYN-P-100666';
      for (const doc of d.documents) doc.nameOnDocument = 'Orson Testovich';
      d.riskIndicators.sanctionsScreening = 'confirmed_match';
    }),
  ];
}
