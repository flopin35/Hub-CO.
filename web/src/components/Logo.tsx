/** Hub CO mark: a lowercase h on an ink tile with an speech-bubble tile and an ember "new message" dot. */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M15 0H49A15 15 0 0 1 64 15V42A15 15 0 0 1 49 57H24L11 64L13.2 55.4A15 15 0 0 1 0 42V15A15 15 0 0 1 15 0Z" fill="var(--logo-tile, #17201c)" />
      <path
        d="M19 12h7v14.5c2.2-2.6 5.3-4 8.9-4 6.6 0 10.6 4.5 10.6 11.4V47h-7V35.2c0-3.9-2-6.2-5.4-6.2-4 0-7.1 2.9-7.1 7.6V47h-7z"
        fill="var(--logo-glyph, #f4f1ea)"
      />
      <circle cx="48.5" cy="15.5" r="5.5" fill="var(--ember, #e0703a)" />
    </svg>
  );
}

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={`logo ${className ?? ''}`}>
      <LogoMark size={size} />
      <span className="logo-word">
        Hub <span className="logo-co">CO</span>
      </span>
    </span>
  );
}
