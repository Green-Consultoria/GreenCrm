import { parseArgs } from "node:util";
import { createDatabase } from "../db";
import { ownerUrl, timeZone, useSsl } from "./env";

// pnpm admin:link --email a@b.com --auth-user-id <uuid do Supabase Auth>
// Liga um perfil (por exemplo, um usuário migrado) à conta criada no Supabase Auth.
const { values } = parseArgs({ options: { email: { type: "string" }, "auth-user-id": { type: "string" } } });
const id = values["auth-user-id"];
if (!values.email || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
  throw new Error("Informe --email e --auth-user-id (UUID).");
}
const db = createDatabase({ connectionString: ownerUrl(), ssl: useSsl(), timeZone: timeZone(), max: 1 });
try {
  const changed = await db.exec("update green.profiles set auth_user_id=$1 where lower(email)=$2 and not deleted", [id, values.email.trim().toLowerCase()]);
  if (!changed) throw new Error("Nenhum perfil com este e-mail.");
  console.log("Perfil ligado.");
} finally {
  await db.close();
}
