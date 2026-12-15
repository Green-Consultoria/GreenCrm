/** Gera docs/PRIVACIDADE.md a partir do inventário. pnpm privacidade (G42). */
import { writeFileSync } from "node:fs";
import { privacyInventory } from "../packages/db/src";

writeFileSync("docs/PRIVACIDADE.md", privacyInventory.renderPrivacyDocument());
console.log(`docs/PRIVACIDADE.md gerado (${privacyInventory.PRIVACY_INVENTORY.length} tabelas).`);
