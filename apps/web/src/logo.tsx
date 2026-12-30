/**
 * Símbolo da Green Consultoria: o "G" aberto com o triângulo verde. Redesenhado em vetor a partir do logo do site
 * (docs/marca/green-consultoria-site-logo.png, 175×40). O arco segue a cor do texto, para aparecer nos dois temas;
 * o triângulo usa o verde da marca (--mark).
 */
export function Logo() {
  return (
    <svg viewBox="7.5 -0.5 40 40" aria-hidden="true" className="green-logo">
      <path fill="currentColor" d="M42.7 5.02A19.8 19.8 0 1 0 31 39.22V32.88A13.5 13.5 0 1 1 38.41 9.63Z" />
      <path fill="var(--mark)" d="M26.5 15.5H46V23A17.5 17.5 0 0 1 38 36H35V24Z" />
    </svg>
  );
}
