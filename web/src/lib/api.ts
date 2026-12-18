import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import type { Role } from '@shared/roles';
import type { PlanId } from '@shared/billing';

export interface BillingQuote {
  currency: string;
  rate: number;
  source: 'none' | 'fixed' | 'market' | 'test';
  asOf: number;
  amounts: Record<PlanId, number>;
}

function call<I, O>(name: string) {
  const fn = httpsCallable<I, O>(functions, name);
  return async (data: I) => (await fn(data)).data;
}

export const api = {
  createCompany: call<{ name: string }, { companyId: string; trial?: boolean }>('createCompany'),
  renameCompany: call<{ companyId: string; name: string }, { ok: true }>('renameCompany'),
  createInvite: call<{ companyId: string; role: Role; email?: string }, { inviteId: string; code: string }>('createInvite'),
  revokeInvite: call<{ companyId: string; inviteId: string }, { ok: true }>('revokeInvite'),
  previewInvite: call<{ code: string }, { companyName: string; role: Role; invitedBy: string | null; email: string | null }>('previewInvite'),
  reserveUpload: call<{ companyId: string; channelId: string; fileId: string; size: number }, { ok: true }>('reserveUpload'),
  signOutOtherDevices: call<{ keep: string }, { ok: true }>('signOutOtherDevices'),
  acceptInvite: call<{ code: string }, { companyId: string }>('acceptInvite'),
  changeRole: call<{ companyId: string; uid: string; role: Role }, { ok: true }>('changeRole'),
  removeMember: call<{ companyId: string; uid: string }, { ok: true }>('removeMember'),
  removeFromChannel: call<{ companyId: string; channelId: string; uid: string }, { ok: true }>('removeFromChannel'),
  deleteChannel: call<{ companyId: string; channelId: string }, { ok: true }>('deleteChannel'),
  deleteCompany: call<{ companyId: string }, { ok: true }>('deleteCompany'),
  deleteAccount: call<Record<string, never>, { ok: true }>('deleteAccount'),
  billingQuote: call<Record<string, never>, BillingQuote>('billingQuote'),
  startCheckout: call<{ companyId: string; planId: PlanId; method: 'card' | 'once' }, { url: string; reference: string }>('startCheckout'),
  verifyCheckout: call<{ reference: string }, { status: string; companyId: string }>('verifyCheckout'),
  cancelSubscription: call<{ companyId: string }, { ok: true }>('cancelSubscription'),
  billingPortal: call<{ companyId: string }, { url: string }>('billingPortal'),
};
