const PALETTE = ['#0d6b56', '#b24f1f', '#3d5a80', '#7a4b8c', '#8a6d1c', '#2f6f8f', '#9c3d54', '#4d6b2f', '#5b5f97', '#a0522d'];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = [...parts[0]][0] ?? '';
  const last = parts.length > 1 ? ([...parts[parts.length - 1]][0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function Avatar({
  id,
  name,
  size,
  online,
  className,
}: {
  id: string;
  name: string;
  size?: number;
  online?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`avatar ${className ?? ''}`}
      style={{ background: colorFor(id), ...(size ? ({ '--size': `${size}px` } as React.CSSProperties) : {}) }}
      aria-hidden="true"
    >
      {initials(name)}
      {online !== undefined && <span className={`presence ${online ? 'on' : ''}`} />}
    </span>
  );
}
