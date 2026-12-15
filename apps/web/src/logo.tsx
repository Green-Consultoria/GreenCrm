/** Marca do Green: a folha com a nervura. */
export function Logo() {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className="green-logo">
      <path d="M6 20C6 7 23 7 34 4c0 19-5 29-20 27" fill="currentColor" />
      <path d="M5 34 28 12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="m13 27 15-15" stroke="var(--bg)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
