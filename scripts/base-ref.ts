// Qual é a "versão publicada" que o CI compara com esta (G43). Imprime uma referência do Git.
//   pull request: a ponta da branch de destino                 (origin/<destino>)
//   push na main: o commit anterior ao push                    (event.before, a menos que seja o primeiro)
//   push em outra branch: a main                               (origin/main)
// Lê EVENT, BASE, BEFORE e REF do ambiente; a função é pura para poder ser testada.
export function baseRef({ event, base, before, ref }: { event?: string; base?: string; before?: string; ref?: string }): string {
  if (event === "pull_request" && base) return `origin/${base}`;
  const zeros = /^0+$/.test(before ?? "");
  if (event === "push" && ref === "main" && before && !zeros) return before;
  return "origin/main";
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/base-ref.ts")) {
  console.log(baseRef({ event: process.env.EVENT, base: process.env.BASE, before: process.env.BEFORE, ref: process.env.REF }));
}
