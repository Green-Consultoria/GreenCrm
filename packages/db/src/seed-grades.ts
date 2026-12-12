/**
 * Porte de Database/seed_commission_grades.php. Os multiplicadores são VALORES DE EXEMPLO
 * ("revisar"), como no original: os PDFs de origem não acompanham o repositório.
 * Regra: [operadora, produto, tipo, faixa de vidas, multiplicador total]
 */
type Rule = [string, string, string, string, number];

export const GRADE_SEED: {
  grade: { name: string; partner_name: string; description: string };
  version: { version_name: string; valid_from: string; valid_until: string | null; source_file_name: string; notes: string };
  rules: Rule[];
}[] = [
  {
    grade: { name: "Ramed", partner_name: "Ramed", description: "Grade de comissao Ramed (cadastro inicial - revisar valores)." },
    version: { version_name: "Junho 2026 - 03062026", valid_from: "2026-06-03", valid_until: null, source_file_name: "03062026 - GRADE DE COMISSAO.pdf", notes: "Seed inicial com valores de exemplo - revisar conforme PDF." },
    rules: [
      ["BRADESCO", "Individual", "Saúde", "1 vida", 3.0],
      ["BRADESCO", "PME", "PME", "2 a 29 vidas", 3.5],
      ["BRADESCO", "Odontológico Individual", "Odonto", "1 vida", 1.0],
      ["BRADESCO", "Odontológico PME", "Odonto PME", "2+ vidas", 1.2],
      ["PORTO SEGURO", "PME", "PME", "2 a 29 vidas", 3.2],
      ["SULAMÉRICA", "Individual", "Saúde", "1 vida", 3.0],
      ["AMIL", "Individual", "Saúde", "1 vida", 2.8],
      ["ALICE", "Individual", "Saúde", "1 vida", 2.5],
      ["HAPVIDA", "PME", "PME", "2 a 29 vidas", 2.0],
      ["OMINT", "Individual", "Saúde", "1 vida", 3.0],
      ["MEDSENIOR PF", "Sênior", "Sênior", "1 vida", 2.6],
      ["CAREPLUS", "PME", "PME", "2 a 29 vidas", 2.4],
      ["SAMI", "Individual", "Saúde", "1 vida", 1.8],
      ["PREVENT SENIOR", "Sênior", "Sênior", "1 vida", 2.2],
      ["SEGUROS UNIMED", "PME", "PME", "2 a 29 vidas", 2.3],
      ["", "Administradoras", "Adesão", "-", 1.5],
    ],
  },
  {
    grade: { name: "Serra", partner_name: "Serra", description: "Grade de comissao Serra (cadastro inicial - revisar valores)." },
    version: { version_name: "Maio 2026", valid_from: "2026-05-01", valid_until: null, source_file_name: "Tabela de Comissoes - Repasse - Maio 2026.pdf", notes: "Seed inicial com valores de exemplo - revisar conforme PDF." },
    rules: [
      ["BRADESCO", "Principais Comissões", "Saúde", "-", 3.4],
      ["PORTO SEGURO", "Planos PME", "PME", "2 a 29 vidas", 3.0],
      ["SULAMÉRICA", "Planos Individuais", "Saúde", "1 vida", 2.9],
      ["AMIL", "Planos PME", "PME", "2 a 29 vidas", 2.7],
      ["ALICE", "Planos Individuais", "Saúde", "1 vida", 2.4],
      ["HAPVIDA", "Adesões", "Adesão", "-", 1.8],
      ["UNIHOSP", "Planos PME", "PME", "2 a 29 vidas", 1.6],
      ["TRASMONTANO", "Planos PME", "PME", "2 a 29 vidas", 1.5],
      ["PLENA SAÚDE", "Planos PME", "PME", "2 a 29 vidas", 1.4],
      ["SÃO MIGUEL", "Planos PME", "PME", "2 a 29 vidas", 1.5],
      ["SÃO CRISTÓVÃO", "Planos PME", "PME", "2 a 29 vidas", 1.6],
      ["BRADESCO", "Odonto PF", "Odonto", "1 vida", 0.9],
      ["BRADESCO", "Odonto PME", "Odonto PME", "2+ vidas", 1.1],
      ["", "Plano PET", "PET", "-", 1.0],
    ],
  },
];
