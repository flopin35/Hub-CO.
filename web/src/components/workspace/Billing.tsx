import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DEFAULT_VAT_RATE, PLANS, VAT_LABEL, formatMoney, formatUsd, hasAccess, planBlurb, planById, priceBreakdown, type PlanId } from '@shared/billing';
import { api, type BillingQuote } from '../../lib/api';
import { db } from '../../lib/firebase';
import { friendlyError } from '../../lib/errors';
import { fmtDate } from '../../lib/format';
import { isPlayBuild } from '../../lib/platform';
import { useWorkspace } from '../../state/workspace';
import { ConfirmDialog } from '../Dialog';
import { Icon } from '../Icon';
import { useToast } from '../Toast';

const VAT = Number(import.meta.env.VITE_VAT_RATE ?? DEFAULT_VAT_RATE);

interface Payment {
  id: string;
  amount: number;
  currency: string;
  usdTotal: number | null;
  planId: PlanId;
  paidAt: number;
}

export function PlanPicker({ value, onChange, name = 'plan' }: { value: PlanId; onChange: (p: PlanId) => void; name?: string }) {
  return (
    <div className="plans" role="radiogroup" aria-label="Choose a plan">
      {PLANS.map((p) => {
        const b = priceBreakdown(p, VAT);
        return (
          <label key={p.id} className="plan">
            <input type="radio" name={name} checked={value === p.id} onChange={() => onChange(p.id)} />
            <span className="pname">{p.name}</span>
            <span className="price">
              ${p.priceUsd}
              <small>{p.months === 1 ? '/ month' : p.months === 6 ? '/ 6 months' : '/ year'}</small>
            </span>
            <span className="vat">
              + {formatUsd(b.vat)} {VAT_LABEL} ({Math.round(VAT * 100)}%)
            </span>
            <span className="blurb">{planBlurb(p)}</span>
          </label>
        );
      })}
    </div>
  );
}

export function Billing() {
  const ws = useWorkspace();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const plan = ws.company!.plan;
  const [choice, setChoice] = useState<PlanId>((plan.planId as PlanId) ?? 'monthly');
  const [method, setMethod] = useState<'card' | 'once'>(plan.renewal === 'manual' ? 'once' : 'card');
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const active = hasAccess(plan);
  const selected = planById(choice)!;
  const b = priceBreakdown(selected, VAT);
  const [quote, setQuote] = useState<BillingQuote | null>(null);
  const local = quote && quote.currency !== 'USD' ? quote.amounts[choice] : null;

  useEffect(() => {
    if (params.get('paid')) {
      toast('Payment received. Thank you!');
      params.delete('paid');
      setParams(params, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'companies', ws.companyId, 'payments'), orderBy('paidAt', 'desc')),
        (snap) =>
          setPayments(
            snap.docs.map((d) => ({
              id: d.id,
              amount: d.get('amount'),
              currency: d.get('currency'),
              usdTotal: d.get('usdTotal') ?? null,
              planId: d.get('planId'),
              paidAt: d.get('paidAt')?.toMillis?.() ?? 0,
            })),
          ),
        () => setPayments([]),
      ),
    [ws.companyId],
  );

  useEffect(() => {
    let live = true;
    api.billingQuote({}).then((q) => live && setQuote(q), () => undefined);
    return () => {
      live = false;
    };
  }, []);

  async function checkout() {
    setBusy(true);
    try {
      const { url } = await api.startCheckout({ companyId: ws.companyId, planId: choice, method });
      location.assign(url);
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await api.cancelSubscription({ companyId: ws.companyId });
      toast('Auto-renew turned off');
      setCancelOpen(false);
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function manageCard() {
    try {
      const { url } = await api.billingPortal({ companyId: ws.companyId });
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    }
  }

  if (isPlayBuild()) {
    return (
      <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2 style={{ fontSize: 17 }}>Plan</h2>
        <p>
          {plan.status === 'trialing'
            ? `Free trial until ${fmtDate(plan.trialEndsAt)}.`
            : active
              ? `Active until ${fmtDate(plan.currentPeriodEnd ?? 0)}.`
              : 'This company’s plan has ended.'}
        </p>
        <p className="hint">Billing is not managed in this app.</p>
      </div>
    );
  }

  const manual = plan.renewal === 'manual';
  const endsSoon = (plan.currentPeriodEnd ?? 0) - Date.now() < 7 * 86_400_000;
  const status =
    plan.status === 'trialing' && active
      ? { label: 'Free trial', tone: 'badge-green', text: `Your trial ends on ${fmtDate(plan.trialEndsAt)}. Pick a plan any time, and the paid period starts when you pay.` }
      : plan.status === 'active' && active && manual
        ? {
            label: endsSoon ? 'Ends soon' : 'Paid',
            tone: endsSoon ? 'badge-ember' : 'badge-green',
            text: `${planById(plan.planId ?? 'monthly')?.name} plan, paid until ${fmtDate(plan.currentPeriodEnd ?? 0)}. It doesn’t renew by itself, so pay again before then to keep messaging. Early payments add to the time you have left.`,
          }
      : plan.status === 'active' && active
        ? {
            label: plan.cancelAtPeriodEnd ? 'Ends soon' : 'Active',
            tone: plan.cancelAtPeriodEnd ? 'badge-ember' : 'badge-green',
            text: plan.cancelAtPeriodEnd
              ? `Auto-renew is off. Access continues until ${fmtDate(plan.currentPeriodEnd ?? 0)}.`
              : `${planById(plan.planId ?? 'monthly')?.name} plan. Renews on ${fmtDate(plan.currentPeriodEnd ?? 0)}.`,
          }
        : plan.status === 'past_due'
          ? { label: 'Payment failed', tone: 'badge-ember', text: 'Your last renewal failed. Update your card to avoid losing access.' }
          : !plan.planId
            ? { label: 'No plan yet', tone: '', text: 'The free trial is once per person and yours was used on another company. Pick a plan to start messaging here.' }
            : { label: 'Ended', tone: '', text: 'Your plan has ended. Everyone can still read past messages, but no one can send until you renew.' };

  const canBuy = !(plan.status === 'active' && active && !plan.cancelAtPeriodEnd);

  return (
    <>
      <section className="card" style={{ display: 'grid', gap: 10, marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 17 }}>Current plan</h2>
          <span className={`badge ${status.tone}`}>{status.label}</span>
        </div>
        <p style={{ color: 'var(--ink-2)' }}>{status.text}</p>
        {(plan.status === 'active' || plan.status === 'past_due') && !manual ? (
          <div className="row" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={manageCard}>
              <Icon name="card" size={16} /> Update card
            </button>
            {!plan.cancelAtPeriodEnd && (
              <button className="btn btn-ghost" onClick={() => setCancelOpen(true)}>
                Turn off auto-renew
              </button>
            )}
          </div>
        ) : null}
      </section>

      {canBuy && (
        <section>
          <h2 style={{ fontSize: 17, marginBottom: 4 }}>{plan.status === 'trialing' || !plan.planId ? 'Choose a plan' : active ? 'Add more time' : 'Renew'}</h2>
          <p className="hint" style={{ marginBottom: 18 }}>
            One price for the whole company, however many members you add. Prices are in US dollars and exclude {VAT_LABEL}.
          </p>
          <PlanPicker value={choice} onChange={setChoice} />
          <h3 className="pay-method-title">How would you like to pay?</h3>
          <div className="pay-methods" role="radiogroup" aria-label="How would you like to pay?">
            <label className="pay-method">
              <input type="radio" name="method" checked={method === 'card'} onChange={() => setMethod('card')} />
              <span className="pm-name">
                <Icon name="card" size={16} /> Card, renews automatically
              </span>
              <span className="pm-text">Charged again at the end of each period. Turn it off any time.</span>
            </label>
            <label className="pay-method">
              <input type="radio" name="method" checked={method === 'once'} onChange={() => setMethod('once')} />
              <span className="pm-name">
                <Icon name="phone" size={16} /> Mobile money, bank transfer or card, pay once
              </span>
              <span className="pm-text">MTN MoMo, Telecel Cash, AirtelTigo Money and more. Covers one period; pay again when it ends.</span>
            </label>
          </div>
          <div className="summary" aria-live="polite">
            <div>
              <span>{selected.name} plan</span>
              <span>{formatUsd(b.subtotal)}</span>
            </div>
            <div>
              <span>
                {VAT_LABEL} ({Math.round(VAT * 100)}%)
              </span>
              <span>{formatUsd(b.vat)}</span>
            </div>
            <div className="total">
              <span>Total today</span>
              <span>{formatUsd(b.total)}</span>
            </div>
          </div>
          {local != null && quote && (
            <p className="hint fx-note">
              Paystack charges this in {quote.currency === 'GHS' ? 'Ghana cedis' : quote.currency}:{' '}
              <b>{formatMoney(local, quote.currency)}</b> at $1 = {formatMoney(Math.round(quote.rate * 100), quote.currency)}
              {quote.source === 'market' ? ', today’s rate' : ''}.{method === 'card' ? ' Renewals charge the same amount.' : ''}
              {quote.source === 'market' && (
                <>
                  {' '}
                  <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">
                    Rates by Exchange Rate API
                  </a>
                </>
              )}
            </p>
          )}
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 18, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-lg" onClick={checkout} disabled={busy}>
              {busy && <span className="spinner" />}
              Pay {formatUsd(b.total)} securely
            </button>
            <span className="hint" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <Icon name="lock" size={14} /> Secure payment by Paystack.{' '}
              {method === 'card' ? 'Renews automatically, cancel any time.' : 'One-off payment, nothing renews.'}
            </span>
          </div>
        </section>
      )}

      <section style={{ marginTop: 32 }}>
        <h2 style={{ fontSize: 17, marginBottom: 10 }}>Payment history</h2>
        {payments === null ? (
          <div className="skeleton" style={{ height: 40, maxWidth: 420 }} aria-label="Loading payments" />
        ) : payments.length ? (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Plan</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.paidAt)}</td>
                  <td>{planById(p.planId)?.name ?? p.planId}</td>
                  <td style={{ textAlign: 'right' }}>
                    {p.currency !== 'USD' && p.usdTotal ? (
                      <>
                        {formatUsd(p.usdTotal)} <span className="hint">({formatMoney(p.amount, p.currency)})</span>
                      </>
                    ) : (
                      formatMoney(p.amount, p.currency)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">No payments yet.</p>
        )}
      </section>

      {cancelOpen && (
        <ConfirmDialog
          title="Turn off auto-renew?"
          body={<p>Your team keeps full access until {fmtDate(plan.currentPeriodEnd ?? 0)}. After that, messages become read-only until you renew.</p>}
          confirmLabel="Turn off auto-renew"
          danger
          busy={busy}
          onConfirm={cancel}
          onClose={() => setCancelOpen(false)}
        />
      )}
    </>
  );
}
