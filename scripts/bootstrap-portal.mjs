import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes, randomInt, createHmac } from "node:crypto";
const root = new URL("../", import.meta.url);
await mkdir(new URL(".local/", root), { recursive: true });
let secret;
try { secret = JSON.parse(await readFile(new URL(".local/bootstrap.json", root), "utf8")); }
catch {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  secret = { pepper: randomBytes(32).toString("hex"), adminCode: Array.from({ length: 32 }, () => alphabet[randomInt(62)]).join("") };
  await writeFile(new URL(".local/bootstrap.json", root), JSON.stringify(secret));
}
const hash = createHmac("sha256", secret.pepper).update("code:" + secret.adminCode).digest("hex");
const at = new Date().toISOString();
await writeFile(new URL(".local/bootstrap.sql", root), "INSERT OR IGNORE INTO portal_accounts(id,name,code_hash,role,status,created_at,updated_at) VALUES('00000000-0000-4000-a000-000000000001','TPG','" + hash + "','admin','active','" + at + "','" + at + "');\n");
await writeFile(new URL(".dev.vars", root), 'PORTAL_PEPPER="' + secret.pepper + '"\n');
console.log("Prepared private bootstrap settings. Credential values were not printed.");
