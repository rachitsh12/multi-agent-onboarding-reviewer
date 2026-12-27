# Multi-Agent Onboarding Case Reviewer

Four specialised AI agents review a synthetic banking onboarding case. A supervisor coordinates them, and the app produces an explained recommendation: **approve**, **reject** or **refer for manual review**. The AI explains the reasons for and against every case, but **a person always decides** whether the applicant is genuine or fake, unless an administrator unlocks automatic decisions.

All data is synthetic. Account opening is simulated.

## Setup

Requires Node.js 22.13 or later. No database install or API key is needed.

```bash
npm install
npm run dev        # UI: http://localhost:5173, API: http://localhost:4000
```

| Command | Purpose |
|---|---|
| `npm test` | Run the automated tests |
| `npm run typecheck` | Typecheck all three packages |
| `npm run build && npm start` | Serve the built UI and API together on port 4000 |
| `npm run db:reset` | Delete the local database and recreate the sample cases |

If port 4000 is taken, copy `.env.example` to `.env` and change `PORT`. If 5173 is taken, Vite picks the next free port and prints it. All settings are optional; see [.env.example](.env.example). The database is created and seeded on first start.

### Suggested demo

With the default settings (human guardrail on):

1. **Amelia Hartwell**: the AI recommends approval and explains why, but waits for you.
2. **Marcus Placeholder**: the AI thinks the applicant looks fake. Judge the case fake, and approval is blocked.
3. **Jon Fairweather**: the risk agent asks the identity agent a follow-up question, and the answer lowers the risk score.
4. **Orson Testovich**: looks genuine but has a confirmed sanctions match, so even a person cannot approve the case.
5. Any open case with **Simulate a problem**: shows retries, then a safe referral.

To show the second autonomy mode, set `ALLOW_AUTOMATIC_DECISIONS=true` in `.env`, restart, and review a clean case with **Human review only on exception**.

You can also create a case with the form or upload [samples/expired-documents.json](samples/expired-documents.json).

## Architecture

```
React UI ── HTTP ── Express API ── Supervisor ── Agent runner ── AI provider (mock)
                                       │              │
                                       │              └─ validates, verifies, retries, records
                                       ├─ Policy gate (rules, no AI)
                                       ├─ Action executor (simulated)
                                       └─ SQLite
```

| Package | Contents |
|---|---|
| `shared/` | Zod schemas and the types inferred from them: case, agent contracts, workflow |
| `server/` | Agents, supervisor, policy gate, action executor, API, [database schema](server/src/db/schema.sql) |
| `client/` | React UI |

## Agent responsibilities

| Agent | Goal | Receives | Returns |
|---|---|---|---|
| Document Completeness | Is the evidence sufficient? | Document details, customer type | Complete or incomplete, missing and unusable documents |
| Identity Consistency | Does the declared identity match the evidence? | Declared details, documents, optional follow-up question | Status and a check per field |
| Risk Indicator | How risky is this customer? | Risk indicators and both reports above | Level, score, factors, optional follow-up request |
| Recommendation | What should the bank do, and why? | The three reports only, never raw case data | Recommendation, genuine/fake view, reasons for and against, next steps |

Each agent is defined in [registry.ts](server/src/agents/registry.ts) with a goal, role, instructions, input schema, output schema and a `verify` step. `verify` catches what a schema cannot, such as a status that contradicts its own details or a citation of a finding that does not exist.

## Workflow and orchestration

1. Completeness and Identity run in parallel.
2. Risk receives both reports. If a name variation is unexplained, it can ask for one follow-up identity check. The supervisor grants it, and Risk then reassesses.
3. Recommendation weighs the three reports.
4. The policy gate applies eleven rules to the reports and the raw case.
5. The case is either executed automatically or sent to a person.

**States:** `PENDING → RUNNING → AWAITING_HUMAN → COMPLETED`. `RUNNING` can also go straight to `COMPLETED`. A run ends as `FAILED` on an internal error or restart, and as `SUPERSEDED` when a newer review replaces it. Illegal transitions are rejected.

**Hand-offs:** agents never call each other. The supervisor passes a typed envelope that is either `ok` with the output or `unavailable` with a reason, so a missing report cannot be overlooked.

**Failure handling:** each attempt has a time limit. Errors, timeouts and invalid output are retried up to three times with increasing delays, and the reason is passed to the next attempt. An agent that still fails is marked unavailable and the case is not auto-approved. If the Recommendation Agent fails, the supervisor refers the case.

**Termination:** at most three attempts per agent call, one follow-up round, and a time limit for the whole run.

**Autonomy modes**

| Mode | Behaviour |
|---|---|
| Human approval required (default) | A person decides every case |
| Human review only on exception (locked by default) | Approvals that pass every policy rule are automatic. Everything else, including every rejection, goes to a person |

**Human guardrail:** on by default. While it is on:

- No case can finish without a person. The API refuses exception-only mode, and the policy gate blocks automatic execution as a second check.
- The reviewer must judge the applicant genuine or fake and give a reason. No answer is preselected.
- A case judged fake cannot be approved, and neither can a confirmed sanctions match.
- The AI must cite every finding from the specialists. An answer that leaves out a concern is refused and retried.

Only the server setting `ALLOW_AUTOMATIC_DECISIONS=true` unlocks automatic decisions. It cannot be changed from the UI.

**Recommendation versus action:** the action executor accepts an authorisation from the policy gate or a person, never an AI output. The gate re-checks sanctions, PEP, adverse media, ID expiry and date of birth against the raw case.

**Audit:** every attempt is stored with its input, output, error and duration, alongside a trace of supervisor, policy and human events. Database triggers block updates and deletes on these tables.

## Assumptions

- Sanctions, PEP and adverse media results come from upstream screening and arrive as part of the case.
- Document contents have already been extracted. The app reviews details, not files.
- Thresholds, such as the 90-day proof of address limit and risk points, are illustrative and not bank policy.
- "Zarkovia" is a fictional high-risk jurisdiction.

## Completed functionality

- Select, create or upload a case
- Four agents, supervisor, typed hand-offs and a bounded follow-up loop
- Explained reasons for and against every case, with an AI view on whether the applicant is genuine
- Human guardrail with a required genuine/fake judgement
- Both autonomy modes
- Retries, timeouts, fallback and on-demand failure simulation
- Agent findings, policy rules, execution trace and final outcome in the UI
- Automated tests covering the guardrail, both modes, each agent failing in three ways, wrong AI output, the policy gate and the API

## Known limitations

- **The AI is mocked.** Agent reasoning and explanations are deterministic TypeScript behind the `AiProvider` interface. System prompts and JSON schemas are already passed to it, but no real model has been connected or evaluated.
- There is no login. The reviewer's name is typed in and not verified.
- Runs execute inside the API process. A restart marks active runs as failed rather than resuming them.
- The UI polls for progress.
- The UI has no automated tests.

## Security considerations

- **Untrusted model output:** validated and verified before use, and unable to trigger an action by itself.
- **Prompt injection:** case text is passed as data and prompts say to ignore instructions inside it. The policy gate is the real safeguard because it does not rely on the model.
- **Human guardrail:** stays on unless a server setting is changed.
- **Least privilege:** each agent receives only the part of the case it needs.
- **Input:** API requests are schema-checked and size-limited, and SQL is parameterised.
- **Exposure:** the API listens on localhost only because it has no authentication. `.env` and database files are ignored by git.
- **Fault injection:** a demo feature. Set `ENABLE_FAULT_INJECTION=false` elsewhere.
- The audit tables store full agent inputs, which would be personal data in real use.

## Productionising

1. Add single sign-on, reviewer roles and four-eyes approval for high-risk cases.
2. Move to PostgreSQL with migrations, encryption and a retention policy.
3. Run workflows on a durable queue or engine so they survive restarts.
4. Connect an approved LLM provider, with versioned prompts and an evaluation set run in CI.
5. Integrate real screening, document and core banking services with idempotency keys.
6. Add monitoring for failure rate, latency, cost, referral rate and human overrides.

## Increasing autonomy safely

The app already records whether people agreed with each approve or reject recommendation. That evidence, not confidence in the model, should drive each step.

| Stage | What is automatic | Evidence needed to move on |
|---|---|---|
| 1. Guardrail on, approval required (built, default) | Nothing | High agreement over a meaningful sample, with no serious misses |
| 2. Guardrail unlocked, exception only (built) | Clean, low-risk approvals | Random checks of automatic approvals stay clean |
| 3. Wider limits | Requests for missing documents, slightly higher risk scores | Stable results for each customer segment |
| 4. Supervised autonomy | Most standard cases | Independent model risk review |

At every stage: widen one rule at a time, test it in shadow mode first, keep sampling automatic decisions, and return to approval-required mode if quality drops. Rejections and sanctions matches should stay with people.

## AI tools and personal decisions

**Tool used:** Claude Code (Claude Opus 5.6). It proposed the initial architecture and wrote the code, tests and this README. Commits it made carry a `Co-Authored-By` line.

**Decisions made by the candidate:**

- A person must always decide whether a case is genuine or fake, so the AI only advises.
- The AI must give its reasons for every case.
- The guardrail is on by default. Exception-only mode exists but needs an administrator setting to unlock it.
- The AI is mocked, so the project runs without an API key.
