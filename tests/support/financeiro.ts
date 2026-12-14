/** O que a tela envia junto de cada ação financeira: uma chave nova e a situação que ela mostrou (G34). */
import { randomUUID } from "node:crypto";
import { operations, type Database } from "@green/db";

export const naParcela = async (db: Database, id: number) => ({
  operation_key: randomUUID(),
  version: ((await db.one("select version from green.commission_installments where id=$1", [id]))?.version ?? 1) as number,
});

export const naAgenda = async (db: Database, saleId: number) => ({
  operation_key: randomUUID(),
  agenda_version: await operations.agendaVersion(db, saleId),
});
