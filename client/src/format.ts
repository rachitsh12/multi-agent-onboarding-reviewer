import type { Authenticity, AutonomyMode, RecommendationValue, RunStatus } from '@reviewer/shared';

export const STATUS_LABEL: Record<RunStatus, string> = {
  PENDING: 'Starting',
  RUNNING: 'In review',
  AWAITING_HUMAN: 'Needs a decision',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  SUPERSEDED: 'Replaced',
};
export const MODE_LABEL: Record<AutonomyMode, string> = {
  approval_required: 'Human approval required',
  exception_only: 'Human review only on exception',
};
export const RECOMMENDATION_LABEL: Record<RecommendationValue, string> = {
  approve: 'Approve',
  reject: 'Reject',
  refer: 'Refer for manual review',
};
export const AUTHENTICITY_LABEL: Record<Authenticity, string> = {
  likely_genuine: 'Looks genuine',
  uncertain: 'Not certain',
  likely_fake: 'Looks fake',
};
export const sentence = (value: string) => {
  const text = value.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const percent = (value: number) => `${Math.round(value * 100)}%`;
export const isActive = (status: RunStatus) => status === 'PENDING' || status === 'RUNNING';
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');
