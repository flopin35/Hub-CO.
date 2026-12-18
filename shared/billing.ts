// Plans and tax. Prices are list prices before VAT, in whole US dollars.

export type PlanId = 'monthly' | 'semiannual' | 'annual';

export interface Plan {
  id: PlanId;
  name: string;
  months: number;
  priceUsd: number; // before VAT
  paystackInterval: 'monthly' | 'biannually' | 'annually';
  blurb: string;
}

export const PLANS: Plan[] = [
  { id: 'monthly', name: 'Monthly', months: 1, priceUsd: 15, paystackInterval: 'monthly', blurb: 'Pay as you go. Cancel any time.' },
  { id: 'semiannual', name: '6 months', months: 6, priceUsd: 78, paystackInterval: 'biannually', blurb: 'Works out to $13 a month. Save 13% on monthly.' },
  { id: 'annual', name: 'Yearly', months: 12, priceUsd: 144, paystackInterval: 'annually', blurb: 'Works out to $12 a month. Save 20% on monthly.' },
];

export const TRIAL_DAYS = 7;

/**
 * Ghana's 2026 VAT regime: 15% VAT + 2.5% NHIL + 2.5% GETFund = 20% combined.
 * The server reads VAT_RATE from its environment and this is only the default.
 */
export const DEFAULT_VAT_RATE = 0.2;
export const VAT_LABEL = 'VAT, NHIL and GETFund';

export function planById(id: string): Plan | undefined {
  return PLANS.find((p) => p.id === id);
}

/** Amounts in cents to avoid floating point drift. */
export function priceBreakdown(plan: Plan, vatRate = DEFAULT_VAT_RATE) {
  const subtotal = plan.priceUsd * 100;
  const vat = Math.round(subtotal * vatRate);
  return { subtotal, vat, total: subtotal + vat, perMonth: Math.round((subtotal + vat) / plan.months) };
}

export function planBlurb(plan: Plan): string {
  return plan.blurb;
}

/**
 * Paystack charges in the account's currency (Ghana cedis by default) while prices are
 * shown in US dollars. Converts a USD amount in cents to pesewas, rounded to whole cedis.
 */
export function toLocalMinor(usdCents: number, rate: number): number {
  return Math.round((usdCents * rate) / 100) * 100;
}

export function formatMoney(minor: number, currency: string): string {
  if (currency === 'USD') return formatUsd(minor);
  const whole = minor % 100 === 0;
  const n = (minor / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return currency === 'GHS' ? `GH₵${n}` : `${n} ${currency}`;
}

export function formatUsd(cents: number): string {
  const whole = cents % 100 === 0;
  return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

export type PlanStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';

export interface CompanyPlan {
  status: PlanStatus;
  planId: PlanId | null;
  trialEndsAt: number; // ms
  currentPeriodEnd: number | null; // ms
  cancelAtPeriodEnd?: boolean;
  /** 'manual' when the last payment was a one-off (mobile money, bank transfer) that does not renew. */
  renewal?: 'auto' | 'manual';
}

export const GRACE_DAYS = 3;

/** Whether the company may send new messages right now. Mirrors `hasAccess` in firestore.rules. */
export function hasAccess(plan: CompanyPlan | undefined, now = Date.now()): boolean {
  if (!plan) return false;
  if (plan.status === 'trialing') return now < plan.trialEndsAt;
  if (plan.status === 'active' || plan.status === 'past_due') {
    return plan.currentPeriodEnd != null && now < plan.currentPeriodEnd + GRACE_DAYS * 86400000;
  }
  if (plan.status === 'canceled') return plan.currentPeriodEnd != null && now < plan.currentPeriodEnd;
  return false;
}
