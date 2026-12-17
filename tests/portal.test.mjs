import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handlePortal, keyedHash, easternMidnight } from "../server/portal.mjs";

class LocalD1 {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec(readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  }
  prepare(sql) {
    const db = this;
    return {
      sql, values: [],
      bind(...values) { this.values = values; return this; },
      async first() { return db.sqlite.prepare(sql).get(...this.values) || null; },
      async all() { return { results: db.sqlite.prepare(sql).all(...this.values) }; },
      async run() { return { meta: db.sqlite.prepare(sql).run(...this.values) }; }
    };
  }
  async batch(statements) {
    this.sqlite.exec("BEGIN");
    try {
      const result = statements.map(statement => ({ meta: this.sqlite.prepare(statement.sql).run(...statement.values) }));
      this.sqlite.exec("COMMIT");
      return result;
    } catch (error) { this.sqlite.exec("ROLLBACK"); throw error; }
  }
}
const ADMIN = "AdminAccessCodeTesting0123456789";
const TESTER = "TesterAccessCode001";
async function fixture() {
  const db = new LocalD1();
  const env = { PORTAL_DB: db, PORTAL_PEPPER: "unit-test-key-with-no-production-value", PORTAL_ORIGIN: "https://portal.test" };
  for (const [name, role, code] of [["TPG", "admin", ADMIN], ["Tester", "tester", TESTER]]) {
    await db.prepare("INSERT INTO portal_accounts(id,name,role,code_hash,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)")
      .bind(crypto.randomUUID(), name, role, await keyedHash(env.PORTAL_PEPPER, "code:" + code), new Date().toISOString(), new Date().toISOString()).run();
  }
  await db.prepare("INSERT INTO portal_account_mods(account_id,mod_id) SELECT id,'raider' FROM portal_accounts WHERE role='tester'").run();
  async function call(path, method = "GET", data, session, headers = {}) {
    return handlePortal(new Request("https://portal.test/testing/api" + path, {
      method, headers: { Origin: "https://portal.test", "CF-Connecting-IP": "198.51.100.10", "Content-Type": "application/json",
        ...(session ? { Cookie: session.cookie, "X-Portal-CSRF": session.csrf } : {}), ...headers },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    }), env);
  }
  async function signIn(code) {
    const result = await call("/login", "POST", { code });
    assert.equal(result.status, 200);
    const value = await result.json();
    return { ...value, cookie: result.headers.get("Set-Cookie").split(";")[0] };
  }
  return { db, env, call, signIn };
}
test("portal fails closed and rejects anonymous and tester access to admin endpoints", async () => {
  const f = await fixture();
  assert.equal((await handlePortal(new Request("https://portal.test/testing/api/me"), {})).status, 503);
  assert.equal((await f.call("/me")).status, 401);
  const tester = await f.signIn(TESTER);
  assert.equal((await f.call("/admin/accounts", "GET", undefined, tester)).status, 403);
  assert.equal((await f.call("/admin/history", "GET", undefined, tester)).status, 403);
  assert.equal((await f.call("/drive/status", "GET", undefined, tester)).status, 403);
});
test("codes are case sensitive and reject leading, trailing and internal whitespace", async () => {
  const f = await fixture();
  let invalidSource = 20;
  for (const code of [TESTER.toLowerCase(), " " + TESTER, TESTER + " ", TESTER + "\n", TESTER.slice(0, 6) + "\t" + TESTER.slice(6), [TESTER]]) {
    assert.equal((await f.call("/login", "POST", { code }, undefined, { "CF-Connecting-IP": "198.51.100." + (++invalidSource) })).status, 401);
  }
  const session = await f.signIn(TESTER);
  assert.ok(session.cookie.startsWith("__Host-tpg_session="));
  const audit = await f.db.prepare("SELECT * FROM portal_audit").all();
  assert.ok(!JSON.stringify(audit).includes(TESTER));
});
test("account creation, code reset, suspension and reactivation are enforced server-side", async () => {
  const f = await fixture();
  const admin = await f.signIn(ADMIN);
  const create = await f.call("/admin/accounts", "POST", { name: "Jim78787", code: "NewTesterCode001" }, admin);
  assert.equal(create.status, 201);
  const { account } = await create.json();
  const tester = await f.signIn("NewTesterCode001");
  assert.equal((await f.call("/admin/accounts/" + account.id, "PUT", { status: "suspended" }, admin)).status, 200);
  assert.equal((await f.call("/me", "GET", undefined, tester)).status, 401);
  assert.equal((await f.call("/login", "POST", { code: "NewTesterCode001" })).status, 401);
  await f.call("/admin/accounts/" + account.id, "PUT", { status: "active", code: "ReplacementCode001" }, admin);
  assert.equal((await f.call("/login", "POST", { code: "NewTesterCode001" })).status, 401);
  await f.signIn("ReplacementCode001");
  assert.equal((await f.call("/admin/accounts", "POST", { name: "Other", code: "ReplacementCode001" }, admin)).status, 409);
});
test("CSRF and cross-origin mutations fail and logout invalidates a session", async () => {
  const f = await fixture();
  const admin = await f.signIn(ADMIN);
  assert.equal((await f.call("/logout", "POST", {}, admin, { "X-Portal-CSRF": "wrong" })).status, 403);
  assert.equal((await f.call("/logout", "POST", {}, admin, { Origin: "https://foreign.test" })).status, 403);
  assert.equal((await f.call("/logout", "POST", {}, admin)).status, 200);
  assert.equal((await f.call("/me", "GET", undefined, admin)).status, 401);
});
test("administrator can change their exact punctuation-bearing code and all earlier sessions expire", async () => {
  const f = await fixture();
  const first = await f.signIn(ADMIN), second = await f.signIn(ADMIN);
  const tester = await f.signIn(TESTER);
  const next = "New!Admin#Code&2026";
  assert.equal((await f.call("/admin/code", "POST", { currentCode: TESTER, newCode: next }, tester)).status, 403);
  assert.equal((await f.call("/admin/code", "POST", { currentCode: "IncorrectCurrent", newCode: next }, first)).status, 403);
  assert.equal((await f.call("/admin/code", "POST", { currentCode: ADMIN, newCode: next + "\n" }, first)).status, 400);
  assert.equal((await f.call("/admin/accounts/" + first.account.id, "PUT", { code: next }, first)).status, 400);
  const changed = await f.call("/admin/code", "POST", { currentCode: ADMIN, newCode: next }, first);
  assert.equal(changed.status, 200);
  assert.match(changed.headers.get("Set-Cookie"), /Max-Age=0/);
  for (const session of [first, second]) assert.equal((await f.call("/me", "GET", undefined, session)).status, 401);
  assert.equal((await f.call("/login", "POST", { code: ADMIN })).status, 401);
  await f.signIn(next);
  const records = JSON.stringify(await f.db.prepare("SELECT * FROM portal_audit").all());
  assert.ok(!records.includes(next)); assert.ok(!records.includes(ADMIN));
  assert.ok(records.includes("admin_code_changed"));
});
test("unpublished release files fail generically and admin sees the precise reason and request IP", async () => {
  const f = await fixture();
  const tester = await f.signIn(TESTER);
  const result = await f.call("/downloads/request", "POST", { kind: "full" }, tester, { "CF-Connecting-IP": "2001:db8::7" });
  assert.equal(result.status, 403);
  assert.deepEqual(await result.json(), { error: "Download Failed" });
  const row = await f.db.prepare("SELECT * FROM portal_audit WHERE action='download_failed'").first();
  assert.equal(row.ip, "2001:db8::7");
  assert.match(row.reason, /not been published/);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM portal_downloads").first()).n, 0);
});
test("quota claims are atomic and transfer reuse does not create new usage", async () => {
  const f = await fixture();
  const tester = await f.signIn(TESTER);
  const id = crypto.randomUUID();
  await f.db.prepare("UPDATE portal_accounts SET full_limit=1 WHERE name='Tester'").run();
  await f.db.prepare("INSERT INTO portal_releases(id,version,status,artifacts_json,created_at,published_at) VALUES(?,'test','published',?,?,?)")
    .bind(id, JSON.stringify({ full: { driveId: "private-file-id-example", size: 1, sha256: "a".repeat(64) } }), new Date().toISOString(), new Date().toISOString()).run();
  const results = await Promise.all([1, 2, 3].map(() => f.call("/downloads/request", "POST", { kind: "full" }, tester)));
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.equal(results.filter(r => r.status === 403).length, 2);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM portal_downloads").first()).n, 1);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM portal_audit WHERE action='download_authorized'").first()).n, 1);
  const grant = await results.find(r => r.status === 200).json();
  await f.call(grant.url.replace("/testing/api", ""), "GET", undefined, tester);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM portal_downloads").first()).n, 1);
});
test("audit history is append-only, searchable and excludes admin credential verifiers", async () => {
  const f = await fixture();
  const admin = await f.signIn(ADMIN);
  const result = await f.call("/admin/history?q=TPG&kind=session&sort=oldest", "GET", undefined, admin);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).total, 1);
  await assert.rejects(() => f.db.prepare("UPDATE portal_audit SET reason='changed'").run(), /append-only/);
  await assert.rejects(() => f.db.prepare("DELETE FROM portal_audit").run(), /append-only/);
  const accounts = await (await f.call("/admin/accounts", "GET", undefined, admin)).json();
  assert.ok(!JSON.stringify(accounts).includes("code_hash"));
});
test("Google credentials are encrypted and excluded from status and audit responses", async () => {
  const f = await fixture();
  const admin = await f.signIn(ADMIN);
  const secret = "test-google-client-secret";
  const result = await f.call("/drive/config", "PUT", { clientId: "example.apps.googleusercontent.com", clientSecret: secret }, admin);
  assert.equal(result.status, 200);
  const stored = await f.db.prepare("SELECT * FROM portal_integration").first();
  assert.ok(!stored.encrypted_config.includes(secret));
  const status = await (await f.call("/drive/status", "GET", undefined, admin)).json();
  assert.equal(status.configured, true);
  assert.equal(status.connected, false);
  assert.ok(!JSON.stringify(status).includes(secret));
});
test("Priority Testing changes are real and draft releases stay private", async () => {
  const f = await fixture();
  const admin = await f.signIn(ADMIN), tester = await f.signIn(TESTER);
  const data = { limits: { full: null, update: null, ipFull: null, ipUpdate: null, period: "release" }, priorityTitle: "Laser guidance", priorityText: "Use matching codes." };
  assert.equal((await f.call("/admin/settings", "PUT", data, admin)).status, 200);
  assert.equal((await f.call("/portal", "GET", undefined, tester)).status, 200);
  assert.equal((await (await f.call("/portal", "GET", undefined, tester)).json()).priorityTitle, "Laser guidance");
  assert.equal((await f.call("/admin/releases", "POST", { version: "next", status: "draft", notes: [], artifacts: {} }, admin)).status, 200);
  assert.equal((await (await f.call("/portal", "GET", undefined, tester)).json()).releases.length, 0);
});
test("mod assignments govern navigation, release metadata and existing transfers immediately", async () => {
  const f = await fixture(), admin = await f.signIn(ADMIN), tester = await f.signIn(TESTER);
  assert.equal((await f.call("/admin/mods", "POST", { id: "future-mod", name: "Future Mod", status: "active", description: "Another testing project", limits: {} }, admin)).status, 200);
  assert.deepEqual((await (await f.call("/mods", "GET", undefined, tester)).json()).mods.map(m => m.id), ["raider"]);
  assert.equal((await f.call("/portal?mod=future-mod", "GET", undefined, tester)).status, 403);
  const blocked = await f.call("/downloads/request", "POST", { modId: "future-mod", kind: "full" }, tester);
  assert.deepEqual(await blocked.json(), { error: "Download Failed" });
  await f.call("/admin/accounts/" + tester.account.id, "PUT", { assignments: [{ modId: "raider" }, { modId: "future-mod", fullLimit: 1 }] }, admin);
  assert.equal((await (await f.call("/mods", "GET", undefined, tester)).json()).mods.length, 2);
  assert.equal((await f.call("/portal?mod=future-mod", "GET", undefined, tester)).status, 200);
  await f.db.prepare("INSERT INTO portal_releases(id,mod_id,version,status,artifacts_json,created_at,published_at) VALUES('future-release','future-mod','1.0','published',?,?,?)").bind(JSON.stringify({ full: { driveId: 'private-future-file', size: 1, sha256: 'a'.repeat(64) } }),new Date().toISOString(),new Date().toISOString()).run();
  const grant = await (await f.call("/downloads/request", "POST", { modId: "future-mod", kind: "full" }, tester)).json();
  await f.call("/admin/accounts/" + tester.account.id, "PUT", { assignments: [{ modId: "raider" }] }, admin);
  const removed = await f.call(grant.url.replace("/testing/api", ""), "GET", undefined, tester);
  assert.equal(removed.status, 403);
  assert.deepEqual(await removed.json(), { error: "Download Failed" });
  await f.call("/admin/accounts/" + tester.account.id, "PUT", { assignments: [{ modId: "future-mod" }] }, admin);
  await f.call("/admin/mods", "POST", { id: "future-mod", name: "Future Mod", status: "archived", description: "", limits: {} }, admin);
  assert.equal((await (await f.call("/mods", "GET", undefined, tester)).json()).mods.length, 0);
  assert.equal((await f.call("/portal?mod=future-mod", "GET", undefined, tester)).status, 403);
});
test("five invalid attempts block an IP hourly and only an administrator can reset early", async () => {
  const f=await fixture(), admin=await f.signIn(ADMIN), tester=await f.signIn(TESTER);
  const ip='198.51.100.77', headers={'CF-Connecting-IP':ip};
  const attempts=await Promise.all(Array.from({length:10},()=>f.call('/login','POST',{code:'IncorrectLoginCode'},undefined,headers)));
  assert.equal(attempts.filter(r=>r.status===401).length,5);
  assert.equal(attempts.filter(r=>r.status===429).length,5);
  let guard=await f.db.prepare('SELECT * FROM portal_login_guards WHERE ip=?').bind(ip).first();
  assert.equal(guard.hour_failures,5);assert.equal(guard.day_failures,5);assert.equal(guard.pending,0);
  assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,429);
  assert.equal((await f.call('/admin/login-limits/reset','POST',{ip,period:'all'},tester)).status,403);
  assert.equal((await f.call('/admin/login-limits/reset','POST',{ip,period:'all'},admin)).status,200);
  assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,200);
  const record=await f.db.prepare("SELECT * FROM portal_audit WHERE action='login_limits_reset'").first();
  assert.equal(record.ip,'198.51.100.10');assert.ok(record.after_json.includes(ip));
});
test("successful login clears hourly failures while twelve cumulative daily failures remain locked", async () => {
  const f=await fixture(),admin=await f.signIn(ADMIN),ip='198.51.100.88',headers={'CF-Connecting-IP':ip};
  for(let round=0;round<3;round++) {
    for(let i=0;i<4;i++) assert.equal((await f.call('/login','POST',{code:'IncorrectLoginCode'},undefined,headers)).status,401);
    if(round<2) {
      assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,200);
      const guard=await f.db.prepare('SELECT * FROM portal_login_guards WHERE ip=?').bind(ip).first();
      assert.equal(guard.hour_failures,0);assert.equal(guard.day_failures,4*(round+1));
    }
  }
  assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,429);
  await f.call('/admin/login-limits/reset','POST',{ip,period:'hour'},admin);
  assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,429);
  await f.call('/admin/login-limits/reset','POST',{ip,period:'all'},admin);
  assert.equal((await f.call('/login','POST',{code:TESTER},undefined,headers)).status,200);
});
test("Eastern date boundaries handle spring and fall daylight saving changes", () => {
  assert.equal(easternMidnight("2026-03-08"), "2026-03-08T05:00:00.000Z");
  assert.equal(easternMidnight("2026-03-09"), "2026-03-09T04:00:00.000Z");
  assert.equal(easternMidnight("2026-11-01"), "2026-11-01T04:00:00.000Z");
  assert.equal(easternMidnight("2026-11-02"), "2026-11-02T05:00:00.000Z");
});
