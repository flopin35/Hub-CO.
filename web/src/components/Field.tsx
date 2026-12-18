import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}) {
  const id = useId();
  const hintId = useId();
  const errId = useId();
  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && !error && (
        <div className="hint" id={hintId}>
          {hint}
        </div>
      )}
      {error && (
        <div className="field-error" id={errId} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw-wrap">
      <input {...props} type={show ? 'text' : 'password'} className="input" />
      <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)} aria-pressed={show}>
        {show ? 'Hide' : 'Show'}
        <span className="sr-only"> password</span>
      </button>
    </div>
  );
}

/** Rough password strength: length and variety, no external dictionary. */
// Passwords people pick most often. Anything close to these is rejected.
const COMMON = [
  'password', 'passw0rd', 'qwerty', 'qwertyuiop', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon',
  'football', 'baseball', 'sunshine', 'princess', 'master', 'shadow', 'superman', 'trustno1', 'abc123', 'starwars',
  'whatever', 'freedom', 'hello', 'charlie', 'jesus', 'blessed', 'ghana', 'accra', 'kumasi', 'hubco', 'company',
  'changeme', 'secret', 'login', 'computer', 'michael', 'jennifer', 'samsung', 'iphone', 'google',
];

function weakPattern(pw: string, personal: string[]): boolean {
  const p = pw.toLowerCase();
  const core = p.replace(/[^a-z]/g, '');
  if (COMMON.some((c) => core === c || (core.startsWith(c) && core.length - c.length <= 2))) return true;
  if (/^(.)\1+$/.test(p)) return true; // aaaaaaaaaa
  if ('01234567890123456789abcdefghijklmnopqrstuvwxyz'.includes(p) || '98765432109876543210'.includes(p)) return true;
  if (/^(.{1,3})\1{3,}$/.test(p)) return true; // abcabcabcabc
  return personal.some((w) => w.length >= 4 && p.includes(w.toLowerCase()));
}

/**
 * 0 to 4. Length counts most: a long passphrase of plain words is strong.
 * Common passwords and ones built from your own name or email score 0.
 */
export function strength(pw: string, personal: string[] = []): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  const labels = ['Too easy to guess', 'Weak', 'Fair', 'Good', 'Strong'];
  if (pw.length < 10) return { score: pw.length ? 1 : 0, label: pw.length ? 'Too short, use 10 or more characters' : labels[0] };
  if (weakPattern(pw, personal)) return { score: 0, label: labels[0] };
  let s = 1;
  if (pw.length >= 12) s++;
  if (pw.length >= 16) s++;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (kinds >= 3) s++;
  if (new Set(pw).size < 5) s = Math.min(s, 1);
  s = Math.min(s, 4);
  return { score: s as 0 | 1 | 2 | 3 | 4, label: labels[s] };
}

export function StrengthMeter({ password, personal = [] }: { password: string; personal?: string[] }) {
  const { score, label } = strength(password, personal);
  const colors = ['var(--danger)', 'var(--danger)', 'var(--ember)', 'var(--green)', 'var(--green)'];
  if (!password) return null;
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div className="meter" aria-hidden="true">
        <span style={{ width: `${Math.max(1, score) * 25}%`, background: colors[score] }} />
      </div>
      <div className="hint" aria-live="polite">
        Strength: {label}
      </div>
    </div>
  );
}
