import { migrate } from "../migrate";
import { ownerUrl, useSsl } from "./env";

const applied = await migrate(ownerUrl(), { ssl: useSsl() });
console.log(applied.length ? `Migrações aplicadas: ${applied.join(", ")}` : "Nenhuma migração pendente.");
