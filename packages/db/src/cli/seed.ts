import { createDatabase } from "../db";
import { seed } from "../seed";
import { ownerUrl, timeZone, useSsl } from "./env";

const db = createDatabase({ connectionString: ownerUrl(), ssl: useSsl(), timeZone: timeZone(), max: 1 });
try {
  await seed(db);
  console.log("Seeds aplicados.");
} finally {
  await db.close();
}
