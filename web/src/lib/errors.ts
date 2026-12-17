import { FirebaseError } from 'firebase/app';

const MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'That email and password do not match.',
  'auth/wrong-password': 'That email and password do not match.',
  'auth/user-not-found': 'That email and password do not match.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/email-already-in-use': 'An account already exists for this email. Try signing in.',
  'auth/weak-password': 'Use at least 10 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
  'auth/network-request-failed': 'You appear to be offline. Check your connection and try again.',
  'auth/requires-recent-login': 'For your security, sign in again and retry.',
  'permission-denied': 'You do not have permission to do that.',
  unavailable: 'The service is unreachable right now. Check your connection.',
  'functions/unavailable': 'The service is unreachable right now. Check your connection.',
  'functions/internal': 'Something went wrong on our side. Please try again.',
};

export function friendlyError(e: unknown): string {
  if (e instanceof FirebaseError) {
    // Callable functions put a readable message on HttpsError.
    if (e.code.startsWith('functions/') && e.message && !/^internal$/i.test(e.message) && e.code !== 'functions/internal') return e.message;
    return MESSAGES[e.code] ?? MESSAGES[e.code.replace(/^firestore\//, '')] ?? 'Something went wrong. Please try again.';
  }
  if (e instanceof Error && e.message) return e.message;
  return 'Something went wrong. Please try again.';
}
