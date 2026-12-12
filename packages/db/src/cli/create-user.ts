import { parseArgs } from "node:util";
import { createDatabase } from "../db";
import { createUser } from "../users";
import { ownerUrl, required, timeZone, useSsl } from "./env";

// pnpm admin:create --email a@b.com --first Ana [--last Silva] [--admin] [--auth-user-id <uuid do Supabase Auth>]
// No modo local a senha vem de NEW_USER_PASSWORD (nunca pela linha de comando).
const { values } = parseArgs({
  options: {
    email: { type: "string" }, first: { type: "string" }, last: { type: "string" },
    admin: { type: "boolean", default: false }, "auth-user-id": { type: "string" },
  },
});
if (!values.email || !values.first) throw new Error("Informe --email e --first.");
const password = process.env.AUTH_MODE === "local" ? required("NEW_USER_PASSWORD") : undefined;
const db = createDatabase({ connectionString: ownerUrl(), ssl: useSsl(), timeZone: timeZone(), max: 1 });
try {
  const id = await createUser(db, {
    email: values.email, firstName: values.first, lastName: values.last,
    isAdmin: values.admin, authUserId: values["auth-user-id"], password,
  });
  console.log(`Usuário criado com id ${id}.`);
} finally {
  await db.close();
}
