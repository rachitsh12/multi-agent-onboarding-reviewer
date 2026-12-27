import { createCaseSchema, documentTypeSchema, type CaseData, type CreateCaseRequest, type SupportingDocument } from '@reviewer/shared';
import { useEffect, useState, type ChangeEvent, type ReactNode, type SubmitEvent } from 'react';
import { api } from './api';
import { errorText, sentence } from './format';

export function CaseForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [samples, setSamples] = useState<CreateCaseRequest[]>([]);
  const [draft, setDraft] = useState<CreateCaseRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.samples().then((loaded) => {
      setSamples(loaded);
      setDraft((current) => current ?? loaded[0] ?? null);
    }, (e: unknown) => setError(errorText(e)));
  }, []);

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const parsed = createCaseSchema.safeParse(JSON.parse(await file.text()));
      if (parsed.success) { setDraft(parsed.data); setError(null); }
      else setError(`${file.name} is not a valid case. ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    } catch {
      setError(`${file.name} is not valid JSON`);
    }
    input.value = '';
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      onCreated((await api.createCase(draft)).id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  if (!draft) return error ? <p className="notice bad" role="alert">{error}</p> : <p>Loading…</p>;
  const { data } = draft;

  const set = <S extends 'profile' | 'identity' | 'address' | 'employment' | 'riskIndicators'>(section: S, patch: Partial<CaseData[S]>) =>
    setDraft({ ...draft, data: { ...data, [section]: { ...data[section], ...patch } } });
  const setDocuments = (documents: SupportingDocument[]) => setDraft({ ...draft, data: { ...data, documents } });
  const patchDocument = (index: number, patch: Partial<SupportingDocument>) =>
    setDocuments(data.documents.map((d, i) => (i === index ? { ...d, ...patch } : d)));

  return (
    <form className="case-form" onSubmit={(e) => void submit(e)}>
      <h2>New synthetic case</h2>
      <p className="muted">Start from a sample or a JSON file, then change anything. Never enter real customer data.</p>
      <div className="form-row">
        <label className="field">Start from a sample
          <select value="" onChange={(e) => { const s = samples[Number(e.target.value)]; if (s) setDraft(s); }}>
            <option value="" disabled>Choose a sample</option>
            {samples.map((s, i) => <option key={s.title} value={i}>{s.title}</option>)}
          </select>
        </label>
        <label className="field">Upload a JSON file<input type="file" accept=".json,application/json" onChange={(e) => void upload(e)} /></label>
      </div>

      <Group title="Customer profile">
        <Text label="Case title" value={draft.title} onChange={(title) => setDraft({ ...draft, title })} />
        <Select label="Customer type" value={data.customerType} options={['individual', 'business']} onChange={(customerType) => setDraft({ ...draft, data: { ...data, customerType } })} />
        <Text label="Full name" value={data.profile.fullName} onChange={(fullName) => set('profile', { fullName })} />
        <Text label="Date of birth" type="date" value={data.profile.dateOfBirth} onChange={(dateOfBirth) => set('profile', { dateOfBirth })} />
        <Text label="Nationality" value={data.profile.nationality} onChange={(nationality) => set('profile', { nationality })} />
        <Text label="Email" type="email" value={data.profile.email} onChange={(email) => set('profile', { email })} />
        <Text label="Phone" value={data.profile.phone} onChange={(phone) => set('profile', { phone })} />
      </Group>
      <Group title="Identity document">
        <Select label="Document type" value={data.identity.documentType} options={['passport', 'national_id', 'driving_licence']} onChange={(documentType) => set('identity', { documentType })} />
        <Text label="Number" value={data.identity.documentNumber} onChange={(documentNumber) => set('identity', { documentNumber })} />
        <Text label="Name on document" value={data.identity.nameOnDocument} onChange={(nameOnDocument) => set('identity', { nameOnDocument })} />
        <Text label="Date of birth on document" type="date" value={data.identity.dateOfBirthOnDocument} onChange={(dateOfBirthOnDocument) => set('identity', { dateOfBirthOnDocument })} />
        <Text label="Expires" type="date" value={data.identity.expiryDate} onChange={(expiryDate) => set('identity', { expiryDate })} />
        <Text label="Issuing country" value={data.identity.issuingCountry} onChange={(issuingCountry) => set('identity', { issuingCountry })} />
      </Group>
      <Group title="Address">
        <Text label="Street" value={data.address.line1} onChange={(line1) => set('address', { line1 })} />
        <Text label="City" value={data.address.city} onChange={(city) => set('address', { city })} />
        <Text label="Postcode" value={data.address.postcode} onChange={(postcode) => set('address', { postcode })} />
        <Text label="Country" value={data.address.country} onChange={(country) => set('address', { country })} />
      </Group>
      <Group title="Employment or company">
        <Select label="Status" value={data.employment.status} options={['employed', 'self_employed', 'company_director', 'student', 'retired', 'unemployed']} onChange={(status) => set('employment', { status })} />
        <Text label="Organisation" optional value={data.employment.organisation ?? ''} onChange={(v) => set('employment', { organisation: v || null })} />
        <Text label="Industry" value={data.employment.industry} onChange={(industry) => set('employment', { industry })} />
        <Text label="Yearly income" type="number" value={String(data.employment.annualIncome)} onChange={(v) => set('employment', { annualIncome: Number(v) })} />
      </Group>
      <Group title="Risk indicators">
        <Select label="Sanctions screening" value={data.riskIndicators.sanctionsScreening} options={['clear', 'possible_match', 'confirmed_match']} onChange={(sanctionsScreening) => set('riskIndicators', { sanctionsScreening })} />
        <Select label="Source of funds" value={data.riskIndicators.sourceOfFunds} options={['salary', 'business_income', 'savings', 'investments', 'cash', 'unknown']} onChange={(sourceOfFunds) => set('riskIndicators', { sourceOfFunds })} />
        <Text label="Expected monthly turnover" type="number" value={String(data.riskIndicators.expectedMonthlyTurnover)} onChange={(v) => set('riskIndicators', { expectedMonthlyTurnover: Number(v) })} />
        <Check label="Politically exposed" checked={data.riskIndicators.politicallyExposed} onChange={(politicallyExposed) => set('riskIndicators', { politicallyExposed })} />
        <Check label="Adverse media" checked={data.riskIndicators.adverseMedia} onChange={(adverseMedia) => set('riskIndicators', { adverseMedia })} />
      </Group>

      {data.documents.map((d, i) => (
        <Group key={i} title={`Supporting document ${i + 1}`}>
          <Select label="Type" value={d.type} options={documentTypeSchema.options} onChange={(type) => patchDocument(i, { type })} />
          <Text label="File name" value={d.fileName} onChange={(fileName) => patchDocument(i, { fileName })} />
          <Text label="Issued" type="date" value={d.issuedOn} onChange={(issuedOn) => patchDocument(i, { issuedOn })} />
          <Text label="Name on document" value={d.nameOnDocument} onChange={(nameOnDocument) => patchDocument(i, { nameOnDocument })} />
          <Text label="Address on document" optional value={d.addressOnDocument ?? ''} onChange={(v) => patchDocument(i, { addressOnDocument: v || null })} />
          <Check label="Legible" checked={d.legible} onChange={(legible) => patchDocument(i, { legible })} />
          <button type="button" className="danger" onClick={() => setDocuments(data.documents.filter((_, j) => j !== i))}>Remove document {i + 1}</button>
        </Group>
      ))}
      <button type="button" disabled={data.documents.length >= 20} onClick={() => setDocuments([...data.documents, {
        type: 'proof_of_address', fileName: 'document.pdf', issuedOn: new Date().toISOString().slice(0, 10),
        nameOnDocument: data.profile.fullName, addressOnDocument: null, legible: true,
      }])}>Add document</button>

      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="buttons"><button className="primary" disabled={busy}>Create case</button></div>
    </form>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="group"><legend>{title}</legend><div>{children}</div></fieldset>
);

interface TextProps { label: string; value: string; onChange: (value: string) => void; type?: string; optional?: boolean }
const Text = ({ label, value, onChange, type = 'text', optional = false }: TextProps) => (
  <label className="field">{label}{optional && ' (optional)'}
    <input type={type} required={!optional} min={type === 'number' ? 0 : undefined} step={type === 'number' ? 'any' : undefined}
      maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} />
  </label>
);

interface SelectProps<T extends string> { label: string; value: T; options: readonly T[]; onChange: (value: T) => void }
const Select = <T extends string>({ label, value, options, onChange }: SelectProps<T>) => (
  <label className="field">{label}
    <select value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => <option key={o} value={o}>{sentence(o)}</option>)}
    </select>
  </label>
);

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
);
