import {
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  multiFactor,
  type MultiFactorError,
  type MultiFactorInfo,
  type TotpSecret,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { auth } from './firebase';

/**
 * Two-step login with an authenticator app (TOTP). Any sign-in or password
 * check can come back asking for a code; withCode() asks the person for it
 * through the <CodePrompt> mounted in the app, then finishes the sign-in.
 */

type Ask = (label: string) => Promise<string | null>;
let asker: Ask | null = null;

export function setCodeAsker(fn: Ask | null) {
  asker = fn;
}

export class CodeCancelled extends Error {
  constructor() {
    super('Sign-in cancelled.');
    this.name = 'CodeCancelled';
  }
}

function needsCode(e: unknown): e is MultiFactorError {
  return (e as { code?: string })?.code === 'auth/multi-factor-auth-required';
}

/** Runs a sign-in or re-authentication and, if two-step login is on, asks for the code. */
export async function withCode(run: () => Promise<UserCredential>): Promise<UserCredential> {
  try {
    return await run();
  } catch (e) {
    if (!needsCode(e)) throw e;
    const resolver = getMultiFactorResolver(auth, e);
    const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
    if (!hint) throw new Error('This account uses a kind of two-step login this app does not support.');
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = await (asker ?? (async () => window.prompt('Enter the 6-digit code from your authenticator app')))(
        attempt ? 'That code did not work. Check the time on your phone and try the newest code.' : 'Enter the 6-digit code from your authenticator app.',
      );
      if (!code) throw new CodeCancelled();
      try {
        return await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.trim()));
      } catch (err) {
        if ((err as { code?: string }).code !== 'auth/invalid-verification-code') throw err;
      }
    }
    throw new Error('Too many wrong codes. Wait a minute and sign in again.');
  }
}

export function totpFactors(user: User | null): MultiFactorInfo[] {
  return user ? multiFactor(user).enrolledFactors.filter((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID) : [];
}

export async function startTotp(user: User): Promise<{ secret: TotpSecret; uri: string; key: string }> {
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return { secret, uri: secret.generateQrCodeUrl(user.email ?? 'Hub CO account', 'Hub CO'), key: secret.secretKey };
}

export async function finishTotp(user: User, secret: TotpSecret, code: string) {
  await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code.trim()), 'Authenticator app');
}

export async function removeTotp(user: User, factor: MultiFactorInfo) {
  await multiFactor(user).unenroll(factor);
}
