// Portões de release (G43): um comando por portão, o mesmo no CI e na máquina de quem publica.
//
//   node scripts/release.mjs portao <nome>        roda os testes do portão (permissoes, financeiro, migracao, contratos, recuperacao, imagem)
//   node scripts/release.mjs atualizar <contrato|ouro>   regrava o arquivo de referência (revise o diff antes de commitar)
//   node scripts/release.mjs conferir [ref]       todos os portões, em sequência, contra a versão publicada (padrão origin/main)
//
// Os portões de contrato, valor e migração comparam esta versão com a publicada (GREEN_BASE_REF). Sem a referência no
// clone, falham: comparar com nada não é aprovar.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const PORTOES = {
  permissoes: {
    descricao: "permissão: matriz de rotas, alcance por perfil, acessos, papéis do banco e privacidade",
    testes: [
      "tests/unit/permissoes.test.ts", "tests/unit/identidade.test.ts", "tests/integration/g09-matriz-rotas.test.ts", "tests/integration/g09-g12-superficie.test.ts",
      "tests/integration/g10-g12-acessos.test.ts", "tests/integration/g05-g08-carteiras.test.ts", "tests/integration/reg-permissoes.test.ts",
      "tests/integration/g41-papeis-banco.test.ts", "tests/integration/g42-privacidade.test.ts", "tests/integration/g42-inventario.test.ts",
    ],
    base: false,
  },
  financeiro: {
    descricao: "desvio financeiro: cálculo, baixa, estorno, fechamento e valores fixos",
    testes: [
      "tests/unit/commission.test.ts", "tests/integration/reg-financeiro.test.ts", "tests/integration/j06-grades.test.ts", "tests/integration/j07-comissoes.test.ts",
      "tests/integration/g32-grades.test.ts", "tests/integration/g33-agenda.test.ts", "tests/integration/g34-operacoes.test.ts", "tests/integration/g38-fechamento.test.ts",
      "tests/integration/g43-financeiro-ouro.test.ts",
    ],
    base: true,
  },
  migracao: {
    descricao: "migração incompatível: regras, falha controlada, atualização com dados e esquema",
    testes: [
      "tests/integration/g43-migracao.test.ts", "tests/integration/d01-d29-esquema.test.ts", "tests/integration/reg-publicacao.test.ts", "tests/integration/j12-migracao.test.ts",
    ],
    base: true,
    antes: ["tsx", "scripts/migracoes-compat.ts"],
  },
  contratos: { descricao: "contrato da API: rotas, campos e permissões, versão publicada contra esta", testes: ["tests/integration/g43-contratos.test.ts"], base: true },
  recuperacao: { descricao: "backup, restauração e rotação de chave em base sintética", testes: ["tests/integration/g42-recuperacao.test.ts"], base: false },
  imagem: { descricao: "Dockerfile, .dockerignore e pontos de entrada (a imagem em si: pnpm ensaio:imagem, com Docker)", testes: ["tests/integration/g43-imagem.test.ts"], base: false },
};

const REFERENCIA = {
  contrato: { teste: "tests/integration/g43-contratos.test.ts", variavel: "GREEN_CONTRATO_ATUALIZAR" },
  ouro: { teste: "tests/integration/g43-financeiro-ouro.test.ts", variavel: "GREEN_OURO_ATUALIZAR" },
};

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const run = (command, args, env = {}) => spawnSync(command, args, { stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" }).status ?? 1;
const [comando, nome, ref] = process.argv.slice(2);

function portao(name, baseRef) {
  const item = PORTOES[name];
  if (!item) {
    console.error(`Portão desconhecido: ${name}. Os que existem: ${Object.keys(PORTOES).join(", ")}.`);
    return 2;
  }
  const faltando = item.testes.filter((file) => !existsSync(file));
  if (faltando.length) {
    console.error(`Portão ${name}: arquivo de teste inexistente (um portão vazio não bloqueia nada): ${faltando.join(", ")}`);
    return 2;
  }
  console.log(`\n== Portão ${name}: ${item.descricao}`);
  const env = item.base ? { GREEN_BASE_REF: baseRef ?? process.env.GREEN_BASE_REF ?? "origin/main" } : {};
  if (item.antes) {
    const status = run(pnpm, ["exec", item.antes[0], item.antes[1], ...(item.base ? ["--base", env.GREEN_BASE_REF] : [])], env);
    if (status) return status;
  }
  return run(pnpm, ["exec", "vitest", "run", ...item.testes], env);
}

if (comando === "portao" && nome) process.exit(portao(nome, ref));
else if (comando === "atualizar" && REFERENCIA[nome]) {
  const alvo = REFERENCIA[nome];
  process.exit(run(pnpm, ["exec", "vitest", "run", alvo.teste], { [alvo.variavel]: "1" }));
} else if (comando === "conferir") {
  const base = nome ?? process.env.GREEN_BASE_REF ?? "origin/main";
  const resultado = Object.keys(PORTOES).map((name) => [name, portao(name, base)]);
  console.log(`\nVersão publicada para comparação: ${base}`);
  for (const [name, status] of resultado) console.log(`${status === 0 ? "OK   " : "FALHA"} portão ${name}`);
  process.exit(resultado.some(([, status]) => status !== 0) ? 1 : 0);
} else {
  console.error("Uso: release.mjs portao <nome> | atualizar <contrato|ouro> | conferir [ref]");
  process.exit(2);
}
