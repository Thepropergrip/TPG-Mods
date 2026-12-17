// Supply a code on stdin. Values are never printed or placed in command arguments.
import { readFile, writeFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { createInterface } from "node:readline";
if (process.stdin.isTTY) process.stdin.setRawMode(true);
const input = createInterface({ input: process.stdin, terminal: false });
process.stdout.write("Waiting for private credential input.\n");
input.once("line", async code => {
  input.close(); process.stdin.pause();
  if (code.length < 12 || code.length > 128 || /[^\x21-\x7e]/.test(code)) throw new Error("Invalid code format");
  const root = new URL("../", import.meta.url);
  const secret = JSON.parse(await readFile(new URL(".local/bootstrap.json", root), "utf8"));
  secret.adminCode = code;
  const hash = createHmac("sha256", secret.pepper).update("code:" + code).digest("hex");
  await writeFile(new URL(".local/bootstrap.json", root), JSON.stringify(secret));
  await writeFile(new URL(".local/change-admin.sql", root), "UPDATE portal_accounts SET code_hash='" + hash + "',auth_version=auth_version+1,updated_at='" + new Date().toISOString() + "' WHERE id='00000000-0000-4000-a000-000000000001';DELETE FROM portal_sessions WHERE account_id='00000000-0000-4000-a000-000000000001';");
  console.log("Private administrator credential prepared without printing its value.");
});
