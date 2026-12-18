import { useEffect, useRef, useState, type FormEvent } from 'react';
import { setCodeAsker } from '../lib/mfa';
import { Dialog } from './Dialog';
import { Field } from './Field';

/** Asks for the 6-digit authenticator code whenever a sign-in needs one. */
export function CodePrompt() {
  const [ask, setAsk] = useState<{ label: string } | null>(null);
  const [code, setCode] = useState('');
  const resolve = useRef<((v: string | null) => void) | null>(null);

  useEffect(() => {
    setCodeAsker(
      (label) =>
        new Promise((r) => {
          resolve.current = r;
          setCode('');
          setAsk({ label });
        }),
    );
    return () => setCodeAsker(null);
  }, []);

  if (!ask) return null;

  const done = (v: string | null) => {
    resolve.current?.(v);
    resolve.current = null;
    setAsk(null);
  };
  const valid = /^\d{6}$/.test(code.trim());

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) done(code.trim());
  }

  return (
    <Dialog title="Two-step login" description={ask.label} onClose={() => done(null)}>
      <form onSubmit={submit} noValidate>
        <Field label="Code">
          {(p) => (
            <input
              {...p}
              className="input code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          )}
        </Field>
        <div className="row" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
          <button type="button" className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid}>
            Continue
          </button>
        </div>
      </form>
    </Dialog>
  );
}
