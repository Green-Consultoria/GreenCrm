/**
 * Prova de acesso cruzado num ambiente de homologação (G44), só com leitura: pnpm homologacao:acesso --url https://homologacao.exemplo
 *
 * Os tokens das contas de teste vêm do ambiente (nunca da linha de comando): TOKEN_ANA e TOKEN_CAIO (consultores de equipes
 * diferentes ou da mesma), TOKEN_GERENTE (gerente da equipe dos dois), e, se houver, TOKEN_FINANCEIRO, TOKEN_MARKETING e
 * TOKEN_REVOGADO (um token que valia antes de a sessão ser revogada pelo administrador). Só faz GET. Não imprime e-mail,
 * nome, telefone nem o token: só a situação de cada conferência e números de registro.
 *
 * O que não for informado aparece como PENDENTE e não conta como aprovado (saída 3 se faltar Ana ou Caio).
 */
export type Tokens = Partial<Record<"ana" | "caio" | "gerente" | "financeiro" | "marketing" | "revogado", string>>;
export interface Check {
  name: string;
  result: "OK" | "FALHA" | "PENDENTE";
  detail?: string;
}

export async function checkAccess(base: string, tokens: Tokens, fetchImpl: typeof fetch = fetch): Promise<Check[]> {
  const get = async (path: string, token?: string) => {
    const response = await fetchImpl(`${base.replace(/\/$/, "")}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, redirect: "error" });
    const body = await response.json().catch(() => null);
    return { status: response.status, body: body as any };
  };
  const ids = (body: any): number[] => (Array.isArray(body?.data) ? body.data.map((row: { id: number }) => row.id) : []);
  const out: Check[] = [];
  const add = (name: string, passed: boolean, detail = "") => out.push({ name, result: passed ? "OK" : "FALHA", detail: passed ? undefined : detail });
  const pending = (name: string, why: string) => out.push({ name, result: "PENDENTE", detail: why });

  const anon = await get("/api/me");
  add("sem token: 401", anon.status === 401, `HTTP ${anon.status}`);
  const anonLeads = await get("/api/leads");
  add("sem token, a lista de leads também responde 401", anonLeads.status === 401, `HTTP ${anonLeads.status}`);

  const lists: Record<string, number[]> = {};
  for (const [key, token] of Object.entries(tokens)) {
    if (!token || key === "revogado") continue;
    const me = await get("/api/me", token);
    add(`${key}: token aceito (/api/me 200)`, me.status === 200, `HTTP ${me.status}`);
    const leads = await get("/api/leads?tamanho=100", token);
    if (leads.status === 200) lists[key] = ids(leads.body);
  }

  const { ana, caio, gerente } = lists;
  if (ana && caio) {
    add("Ana e Caio têm oportunidades próprias (a prova não vale com lista vazia)", ana.length > 0 && caio.length > 0, `Ana ${ana.length}, Caio ${caio.length}`);
    add("nenhuma oportunidade aparece nas listas dos dois", !ana.some((id) => caio.includes(id)), `em comum: ${ana.filter((id) => caio.includes(id)).join(",")}`);
    for (const [who, mine, other, token] of [["Ana", ana, caio, tokens.ana], ["Caio", caio, ana, tokens.caio]] as const) {
      const foreign = other.find((id) => !mine.includes(id));
      if (!foreign) continue;
      const read = await get(`/api/leads/${foreign}`, token);
      add(`${who} abrindo a oportunidade ${foreign} do outro: 404`, read.status === 404, `HTTP ${read.status}`);
      const form = await get(`/api/leads/${foreign}/form`, token);
      add(`${who} abrindo o formulário dela: 404`, form.status === 404, `HTTP ${form.status}`);
      const own = mine[0] !== undefined ? await get(`/api/leads/${mine[0]}`, token) : undefined;
      add(`${who} abrindo a própria oportunidade: 200`, own?.status === 200, `HTTP ${own?.status}`);
    }
    if (gerente) add("o gerente enxerga as oportunidades dos dois consultores da equipe", [...ana, ...caio].every((id) => gerente.includes(id)), `gerente vê ${gerente.length}, esperado ao menos ${ana.length + caio.length}`);
    else pending("o gerente enxerga as oportunidades dos dois", "TOKEN_GERENTE não informado");

    for (const key of ["financeiro", "marketing"] as const) {
      if (!tokens[key]) {
        pending(`${key}: sem acesso às oportunidades de carteira`, `TOKEN_${key.toUpperCase()} não informado`);
        continue;
      }
      const sample = ana[0]!;
      const read = await get(`/api/leads/${sample}`, tokens[key]);
      add(`${key} abrindo uma oportunidade da carteira: sem acesso (403 ou 404)`, [403, 404].includes(read.status), `HTTP ${read.status}`);
      add(`${key}: lista de oportunidades vazia`, !(lists[key]?.length), `${lists[key]?.length} registro(s)`);
    }
  }

  if (tokens.revogado) {
    const revoked = await get("/api/me", tokens.revogado);
    add("token anterior à revogação: recusado (401 ou 403)", [401, 403].includes(revoked.status), `HTTP ${revoked.status}`);
  } else pending("revogação: o token antigo deixa de valer", "TOKEN_REVOGADO não informado");
  return out;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/homologacao-acesso.ts")) {
  const index = process.argv.indexOf("--url");
  const url = index > 0 ? process.argv[index + 1] : undefined;
  const env = process.env;
  const tokens: Tokens = { ana: env.TOKEN_ANA, caio: env.TOKEN_CAIO, gerente: env.TOKEN_GERENTE, financeiro: env.TOKEN_FINANCEIRO, marketing: env.TOKEN_MARKETING, revogado: env.TOKEN_REVOGADO };
  if (!url || !/^https?:\/\//.test(url)) {
    console.error("Informe --url com o endereço do ambiente de homologação.");
    process.exit(2);
  }
  if (!tokens.ana || !tokens.caio) {
    console.error("Faltam TOKEN_ANA e TOKEN_CAIO no ambiente: sem eles não há prova de acesso cruzado.");
    process.exit(3);
  }
  const checks = await checkAccess(url, tokens);
  for (const check of checks) console.log(`${check.result.padEnd(8)} ${check.name}${check.detail ? `: ${check.detail}` : ""}`);
  const failed = checks.filter((check) => check.result === "FALHA").length;
  const pendingCount = checks.filter((check) => check.result === "PENDENTE").length;
  console.log(`\n${failed ? `${failed} falha(s).` : "Sem falhas."}${pendingCount ? ` ${pendingCount} conferência(s) pendente(s): não contam como aprovadas.` : ""}`);
  process.exit(failed ? 1 : 0);
}
