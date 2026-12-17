import { LogoMark } from './Logo';

export function Boot({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="boot" role="status" aria-live="polite">
      <LogoMark size={44} className="pulse" />
      <span className="sr-only">{label}…</span>
    </div>
  );
}
