/**
 * Quando duas entradas podem ser tratadas como a mesma pessoa (G21). Telefone e e-mail só sugerem: uma família
 * ou uma empresa divide o mesmo número. Na dúvida são pessoas diferentes, e a triagem decide.
 */
const PARTICLES = new Set(["de", "da", "do", "das", "dos", "e"]);
/** Sufixos que separam quem tem o mesmo nome na mesma casa. */
const GENERATION: Record<string, string> = { jr: "junior" };
const SUFFIXES = new Set(["filho", "filha", "junior", "neto", "neta", "sobrinho", "sobrinha"]);

const words = (name: unknown) =>
  String(name ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !PARTICLES.has(word))
    .map((word) => GENERATION[word] ?? word);

export function compatibleNames(first: unknown, second: unknown): boolean {
  const a = words(first);
  const b = words(second);
  // Sem nome de um dos lados não há conflito a apontar.
  if (!a.length || !b.length) return true;
  const generation = (list: string[]) => list.slice(1).filter((word) => SUFFIXES.has(word)).join(" ");
  if (generation(a) !== generation(b) || a[0] !== b[0]) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length === 1 || short.at(-1) === long.at(-1) || short.every((word) => long.includes(word));
}

/** Trechos suficientes para reconhecer o contato na triagem, sem entregar o contato inteiro. */
export const maskPhone = (phone: unknown) => {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits ? `•••• ${digits.slice(-4)}` : null;
};

export const maskEmail = (email: unknown) => {
  const [user, host] = String(email ?? "").split("@");
  return user && host ? `${user[0]}•••@${host}` : null;
};

export const maskDocument = (document: unknown) => {
  const digits = String(document ?? "").replace(/\D/g, "");
  return digits ? `•••${digits.slice(-3)}` : null;
};
