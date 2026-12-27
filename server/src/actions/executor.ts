import { randomUUID } from 'node:crypto';
import type { ExecutedAction } from '@reviewer/shared';
import type { Repository } from '../db/repository';

/**
 * The only code that performs a business action (simulated here).
 * It accepts an authorisation, never an AI recommendation.
 */
export type Authorisation =
  | { by: 'policy'; decision: 'approve' }
  | { by: 'human'; reviewer: string; decision: 'approve' | 'reject' };

export function executeAction(repository: Repository, caseId: string, runId: string, auth: Authorisation): ExecutedAction {
  const action: ExecutedAction = {
    type: auth.decision === 'approve' ? 'OPEN_ACCOUNT' : 'DECLINE_APPLICATION',
    reference: `ACT-${randomUUID().slice(0, 8).toUpperCase()}`,
    authorisedBy: auth.by === 'policy' ? 'policy:exception_only' : `human:${auth.reviewer}`,
    executedAt: new Date().toISOString(),
  };
  repository.addAction(caseId, runId, action);
  repository.addTrace(runId, 'action_executed', 'action_executor', `${action.type} (${action.reference}), authorised by ${action.authorisedBy}`);
  return action;
}
