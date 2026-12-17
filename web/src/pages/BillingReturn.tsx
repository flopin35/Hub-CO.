import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { api } from '../lib/api';
import { friendlyError } from '../lib/errors';

export default function BillingReturn() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const reference = params.get('reference') ?? params.get('trxref') ?? '';
  const [state, setState] = useState<'checking' | 'failed' | 'pending'>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!reference) {
      setState('failed');
      setError('We could not find a payment reference.');
      return;
    }
    api
      .verifyCheckout({ reference })
      .then((r) => {
        if (r.status === 'success') nav(`/app/${r.companyId}/settings/billing?paid=1`, { replace: true });
        else setState('pending');
      })
      .catch((e) => {
        setState('failed');
        setError(friendlyError(e));
      });
  }, [reference, nav]);

  return (
    <AuthLayout>
      {state === 'checking' && (
        <div role="status" style={{ display: 'grid', gap: 14, justifyItems: 'start' }}>
          <span className="spinner" style={{ width: 28, height: 28 }} />
          <h1>Confirming your payment…</h1>
          <p className="sub">This only takes a moment.</p>
        </div>
      )}
      {state === 'pending' && (
        <>
          <h1>Payment not completed</h1>
          <p className="sub">The payment is still processing or was cancelled. If you were charged, your plan will activate automatically within a few minutes.</p>
          <Link className="btn btn-primary" to="/app">
            Back to Hub CO
          </Link>
        </>
      )}
      {state === 'failed' && (
        <>
          <h1>We couldn’t confirm that payment</h1>
          <div className="alert alert-error" role="alert" style={{ margin: '16px 0' }}>
            {error}
          </div>
          <Link className="btn btn-primary" to="/app">
            Back to Hub CO
          </Link>
        </>
      )}
    </AuthLayout>
  );
}
