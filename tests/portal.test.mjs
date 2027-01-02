import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handlePortal, keyedHash, easternMidnight } from "../server/portal.mjs";
import { cleanCompanionReport } from '../server/companion.mjs';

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
  db.sqlite.exec("CREATE TRIGGER fixture_owner AFTER INSERT ON portal_accounts WHEN NEW.role='admin' AND NEW.name='TPG' BEGIN UPDATE portal_accounts SET access_level='owner' WHERE id=NEW.id; END;");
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
  const owner = await f.signIn(ADMIN);
  await f.db.prepare("UPDATE portal_mods SET name='Renamed' WHERE id='raider'").run();
  const history = await (await f.call("/admin/history?kind=download&q=Raider%20Drone&export=1", "GET", undefined, owner)).json();
  assert.equal(history.total, 3);
  for (const record of history.records) {
    assert.equal(record.modName, "TPG Raider Drone");
    assert.equal(record.after.modId, "raider");
  }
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

async function helperFixture() {
 const f=await fixture(),at=new Date().toISOString();
 const artifact={driveId:'private-helper-fixture',size:100,sha256:'a'.repeat(64)};
 await f.db.prepare("INSERT INTO portal_releases(id,mod_id,version,variant,status,artifacts_json,created_at,published_at) VALUES('helper-release','raider','0.49.16','Standard','published',?,?,?)").bind(JSON.stringify({manifest:artifact,updater:artifact,update:artifact,kneeboard:artifact}),at,at).run();
 const tester=await f.signIn(TESTER),start=await f.call('/companion/jobs','POST',{modId:'raider',mode:'kneeboard'},tester);
 assert.equal(start.status,200);const job=await start.json(),ticket=new URL(job.launch).searchParams.get('ticket');
 return {...f,tester,job,ticket};
}
test('private portal helper bytes require an active grant, verify hashes and support ranges',async()=>{
 const f=await helperFixture(),bytes=new TextEncoder().encode('private updater fixture');
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const artifact={driveId:'legacy-helper-reference',size:bytes.length,sha256:sha};
 await f.db.prepare('UPDATE portal_releases SET artifacts_json=?').bind(JSON.stringify({updater:artifact})).run();
 await f.db.prepare('INSERT INTO portal_helper_files VALUES(?,?,1,?)').bind(sha,bytes.length,new Date().toISOString()).run();
 await f.db.prepare('INSERT INTO portal_helper_parts VALUES(?,0,?)').bind(sha,Buffer.from(bytes).toString('base64')).run();
 const granted=await (await f.call('/downloads/request','POST',{kind:'updater',modId:'raider'},f.tester)).json(),path=granted.url.replace('/testing/api','');
 assert.equal((await f.call(path)).status,401);
 const full=await f.call(path,'GET',undefined,f.tester);assert.equal(full.status,200);assert.deepEqual(new Uint8Array(await full.arrayBuffer()),bytes);
 const part=await f.call(path,'GET',undefined,f.tester,{Range:'bytes=2-5'});assert.equal(part.status,206);assert.equal(part.headers.get('Content-Range'),'bytes 2-5/'+bytes.length);assert.deepEqual(new Uint8Array(await part.arrayBuffer()),bytes.slice(2,6));
 await f.db.prepare("UPDATE portal_helper_parts SET data_base64='YmFk'").run();assert.equal((await f.call(path,'GET',undefined,f.tester)).status,502);
 await f.db.prepare('DELETE FROM portal_account_mods').run();assert.equal((await f.call(path,'GET',undefined,f.tester)).status,403);
});
test('helper tickets are single-use, scoped to an authenticated tester, and never store plaintext tokens',async()=>{
 const f=await helperFixture();
 assert.equal((await f.call('/companion/jobs/'+f.job.id)).status,401);
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:1,helperHash:'b'.repeat(64)})).status,409);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'GET',undefined,f.tester)).status,200);
 const redeemed=await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)});assert.equal(redeemed.status,200);
 const agent=await redeemed.json();assert.equal(agent.mode,'kneeboard');
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)})).status,401);
 const stored=await f.db.prepare('SELECT * FROM portal_companion_jobs WHERE id=?').bind(f.job.id).first();
 assert.equal(stored.ticket_hash,null);assert.ok(!JSON.stringify(stored).includes(agent.token));
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id)).status,401);
 const headers={Authorization:'Bearer '+agent.token};
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'GET',undefined,undefined,headers)).status,200);
 const report={stage:'analyzed',installedVersion:'0.49.15',latestVersion:'0.49.16',rows:[{path:'KNEEBOARD/guide.png',status:'missing',bytes:100}]};
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'POST',report,undefined,headers)).status,200);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'execute'},f.tester)).status,409);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'restore'},f.tester)).status,409);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'apply'},f.tester)).status,409);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'add'},f.tester)).status,200);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'overwrite'},f.tester)).status,409);
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'POST',{download:'full'},undefined,headers)).status,403);
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id+'/file/'+crypto.randomUUID(),'GET',undefined,undefined,headers)).status,403);
 await f.call('/logout','POST',{},f.tester);
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'GET',undefined,undefined,headers)).status,401);
});
test('closing the Windows tool preserves the result and revokes its agent token',async()=>{
 const f=await helperFixture(),agent=await (await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)})).json();
 const headers={Authorization:'Bearer '+agent.token};
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'POST',{stage:'analyzed',toolClosed:true,ack:true,installedVersion:'0.49.16',latestVersion:'0.49.16',rows:[{path:'KNEEBOARD/page.png',status:'present',bytes:10}]},undefined,headers)).status,200);
 const result=await (await f.call('/companion/jobs/'+f.job.id,'GET',undefined,f.tester)).json();assert.equal(result.report.toolClosed,true);assert.equal(result.offline,false);assert.equal(result.report.rows.length,1);
 const closed=await f.db.prepare("SELECT action FROM portal_audit WHERE action='helper_closed'").all();assert.equal(closed.results.length,1);
 assert.equal((await f.call('/companion/agent/jobs/'+f.job.id,'GET',undefined,undefined,headers)).status,401);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{command:'overwrite'},f.tester)).status,409);
});
test('helper access stops immediately for removed assignments, suspension, changed releases and expired tickets',async()=>{
 for(const mutation of ['assignment','suspension','release','expiry']){
  const f=await helperFixture();
  if(mutation==='assignment')await f.db.prepare('DELETE FROM portal_account_mods').run();
  if(mutation==='suspension')await f.db.prepare("UPDATE portal_accounts SET status='suspended' WHERE role='tester'").run();
  if(mutation==='release')await f.db.prepare("UPDATE portal_releases SET variant='Different' WHERE id='helper-release'").run();
  if(mutation==='expiry')await f.db.prepare("UPDATE portal_companion_jobs SET ticket_expires='2000-01-01T00:00:00Z'").run();
  assert.ok([401,403,409].includes((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)})).status),mutation);
 }
});
test('helper reports reject absolute and escaping paths and unsupported states',()=>{
 for(const path of ['../escape','C:/Users/file','/outside','bin/../outside','bin/file.dll:ads','bin/file.','bin\\escape'])assert.throws(()=>cleanCompanionReport({stage:'analyzed',rows:[{path,status:'missing',bytes:1}]}));
 assert.throws(()=>cleanCompanionReport({stage:'shell'}));
 assert.equal(cleanCompanionReport({stage:'downloading',rows:null,message:'Downloading 1 of 2 files'}).stage,'downloading');
 assert.throws(()=>cleanCompanionReport({stage:'analyzed',rows:[{path:'safe.lua',status:'execute',bytes:1}]}));
 assert.deepEqual(cleanCompanionReport({stage:'analyzed',rows:[{path:'bin/test.dll',status:'safety',bytes:12}]}).rows,[{path:'bin/test.dll',status:'safety',bytes:12}]);
});


test('waiting helper links renew during setup while old tickets stop working',async()=>{
 const f=await helperFixture();
 const refreshed=await f.call('/companion/jobs/'+f.job.id,'POST',{renewLink:true},f.tester);assert.equal(refreshed.status,200);
 const next=await refreshed.json(),ticket=new URL(next.launch).searchParams.get('ticket');assert.notEqual(ticket,f.ticket);
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)})).status,401);
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket,protocol:2,helperHash:'a'.repeat(64)})).status,200);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'POST',{renewLink:true},f.tester)).status,409);
});

test('admin can add, edit and remove per-mod Priority Testing without changing limits',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 assert.equal((await f.call('/admin/priority','PUT',{priorityTitle:'No',priorityText:'No'},tester)).status,403);
 const before=await (await f.call('/admin/settings','GET',undefined,admin)).json();
 for(const title of ['First focus','Edited focus']){assert.equal((await f.call('/admin/priority','PUT',{priorityTitle:title,priorityText:'Test these changes.'},admin)).status,200);assert.equal((await (await f.call('/portal','GET',undefined,tester)).json()).priorityTitle,title);}
 assert.equal((await f.call('/admin/priority','DELETE',undefined,admin)).status,200);
 const portal=await (await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.priorityTitle,'');assert.equal(portal.priorityText,'');
 const after=await (await f.call('/admin/settings','GET',undefined,admin)).json();assert.deepEqual(after.limits,before.limits);
});


test('formatted testing and dev priorities are admin-only, isolated by mod, and preserve limits',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 const before=await(await f.call('/admin/settings','GET',undefined,admin)).json();
 await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('other','Other mod')").run();
 const doc={version:1,blocks:[{type:'p',runs:[{text:'Check this ',bold:true,color:'red'},{text:'carefully.',italic:true,underline:true}]},{type:'li',bullet:'tolun',level:0,runs:[{text:'First task'}]},{type:'li',bullet:'mam-l',level:0,runs:[{text:'Second task'}]}]};
 const dev={title:'Current work',text:'',titleColor:'blue',document:doc};
 assert.equal((await f.call('/admin/dev-priorities','PUT',dev,tester)).status,403);
 assert.equal((await f.call('/admin/dev-priorities','DELETE',undefined,tester)).status,403);
 assert.equal((await f.call('/admin/priority','PUT',{priorityTitle:'Focus',priorityDocument:doc,priorityTitleColor:'red'},tester)).status,403);
 assert.equal((await f.call('/admin/dev-priorities','PUT',dev,admin)).status,200);
 assert.equal((await f.call('/admin/priority','PUT',{priorityTitle:'Focus -J',priorityDocument:doc,priorityTitleColor:'burgundy'},admin)).status,200);
 let portal=await(await f.call('/portal','GET',undefined,tester)).json();
 assert.equal(portal.priorityTitle,'Focus -J');assert.equal(portal.priorityTitleColor,'burgundy');assert.deepEqual(portal.priorityDocument,doc);
 assert.deepEqual(portal.devPriorities.document,doc);assert.equal(portal.devPriorities.titleColor,'blue');
 const other=await(await f.call('/portal?mod=other','GET',undefined,admin)).json();assert.equal(other.devPriorities,null);assert.equal(other.priorityText,'');
 for(const value of ['url(https://bad.test)','red;display:none','#ff0000','unknown'])assert.equal((await f.call('/admin/dev-priorities','PUT',{...dev,titleColor:value},admin)).status,400);
 assert.equal((await f.call('/admin/dev-priorities','PUT',{...dev,document:{version:1,blocks:[{type:'iframe',runs:[]}]}},admin)).status,400);
 assert.equal((await f.call('/admin/dev-priorities','PUT',{...dev,document:{version:1,blocks:[{type:'p',runs:[{text:'x'.repeat(6001)}]}]}},admin)).status,400);
 const config=await(await f.call('/admin/settings','GET',undefined,admin)).json();
 assert.equal((await f.call('/admin/settings','PUT',{limits:config.limits},admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.deepEqual(portal.priorityDocument,doc);assert.deepEqual(portal.devPriorities.document,doc);
 assert.equal((await f.call('/admin/dev-priorities','DELETE',undefined,admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.devPriorities,null);assert.equal(portal.priorityTitle,'Focus -J');
 assert.equal((await f.call('/admin/priority','DELETE',undefined,admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.priorityTitle,'');assert.equal(portal.priorityTitleColor,'');
 assert.deepEqual((await(await f.call('/admin/settings','GET',undefined,admin)).json()).limits,before.limits);
 const audit=(await f.db.prepare("SELECT action FROM portal_audit WHERE action LIKE 'dev_priority_%'").all()).results;assert.deepEqual(audit.map(r=>r.action),['dev_priority_created','dev_priority_deleted']);
});

test('multiple testing and development sections preserve each other, support title markers, and enforce admin/mod scope',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('other','Other mod')").run();
 await f.call('/admin/priority','PUT',{priorityTitle:'Existing focus -J',priorityText:'Keep the owner text.',priorityTitleBullet:'tolun'},admin);
 const created=[];
 for(const [kind,title,titleBullet] of [['testing','Testing two','mam-l'],['testing','Testing three','arrow'],['dev','Development one','tolun'],['dev','Development two','mam-l']]){
  const data={kind,title,text:'Independent instructions: '+title,titleColor:kind==='dev'?'moss':'navy',titleBullet,document:{version:1,blocks:[{type:'p',runs:[{text:'Independent instructions: '+title,color:'ochre'}]}]}};
  assert.equal((await f.call('/admin/notice-cards','POST',data,tester)).status,403);
  const r=await f.call('/admin/notice-cards','POST',data,admin);assert.equal(r.status,200);created.push((await r.json()).card);
 }
 let portal=await(await f.call('/portal','GET',undefined,tester)).json();
 assert.equal(portal.testingSections.length,3);assert.equal(portal.devSections.length,2);assert.equal(portal.testingSections[0].title,'Existing focus -J');assert.equal(portal.testingSections[0].titleBullet,'tolun');
 assert.deepEqual(portal.devSections.map(c=>c.titleBullet),['tolun','mam-l']);
 assert.equal(portal.devSections[0].titleColor,'moss');assert.equal(portal.devSections[0].document.blocks[0].runs[0].color,'ochre');
 const [second,third]=created;
 assert.equal((await f.call('/admin/notice-cards/'+second.id,'PUT',{title:'Edited second',text:'Changed independently.',titleBullet:'check'},tester)).status,403);
 assert.equal((await f.call('/admin/notice-cards/'+second.id,'DELETE',undefined,tester)).status,403);
 assert.equal((await f.call('/admin/notice-cards/'+second.id+'?mod=other','PUT',{title:'Wrong mod',text:'No'},admin)).status,404);
 assert.equal((await f.call('/admin/notice-cards/'+second.id+'?mod=other','DELETE',undefined,admin)).status,404);
 assert.equal((await f.call('/admin/notice-cards/'+second.id,'PUT',{title:'Edited second',text:'Changed independently.',titleBullet:'check'},admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.testingSections.find(c=>c.id===third.id).title,'Testing three');assert.equal(portal.testingSections.find(c=>c.id===second.id).titleBullet,'check');
 assert.equal((await f.call('/admin/notice-cards','POST',{kind:'dev',title:'Bad marker',text:'No',titleBullet:'url(https://bad.test)'},admin)).status,400);
 assert.equal((await f.call('/admin/notice-cards','POST',{kind:'invalid',title:'Bad kind',text:'No'},admin)).status,400);
 assert.equal((await f.call('/admin/notice-cards/testing-main','DELETE',undefined,admin)).status,200);
 assert.equal((await f.call('/admin/notice-cards/'+second.id,'DELETE',undefined,admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.testingSections.length,1);assert.equal(portal.testingSections[0].id,third.id);assert.equal(portal.devSections.length,2);assert.equal(portal.priorityTitle,'');
 await f.call('/admin/dev-priorities','PUT',{title:'Existing dev',text:'Keep existing dev.',titleBullet:'mam-l'},admin);
 assert.equal((await f.call('/admin/notice-cards/dev-main','PUT',{title:'Edited original dev',text:'Original stays editable.',titleBullet:'tolun'},admin)).status,200);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.equal(portal.devSections.length,3);assert.equal(portal.devSections[0].titleBullet,'tolun');assert.equal(portal.devSections[1].title,'Development one');
});

test('saved section order includes original cards and rejects tester, duplicate and stale orders',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 await f.call('/admin/priority','PUT',{priorityTitle:'Original',priorityText:'Preserved'},admin);
 const added=await(await f.call('/admin/notice-cards','POST',{kind:'testing',title:'Second',text:'Separate'},admin)).json();
 const ids=[added.card.id,'testing-main'];
 assert.equal((await f.call('/admin/notice-order','PUT',{kind:'testing',ids},tester)).status,403);
 assert.equal((await f.call('/admin/notice-order','PUT',{kind:'testing',ids:[ids[0],ids[0]]},admin)).status,400);
 assert.equal((await f.call('/admin/notice-order','PUT',{kind:'testing',ids:[ids[0]]},admin)).status,409);
 assert.equal((await f.call('/admin/notice-order','PUT',{kind:'dev',ids},admin)).status,409);
 assert.equal((await f.call('/admin/notice-order','PUT',{kind:'testing',ids},admin)).status,200);
 let portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.deepEqual(portal.testingSections.map(c=>c.id),ids);assert.equal(portal.priorityTitle,'Original');
 await f.call('/admin/notice-cards','POST',{kind:'testing',title:'Third',text:'New'},admin);
 portal=await(await f.call('/portal','GET',undefined,tester)).json();assert.deepEqual(portal.testingSections.map(c=>c.title),['Second','Original','Third']);
});

test('Microsoft-cleared helper is available for new scoped jobs after owner-authorized reactivation',async()=>{
 const f=await helperFixture();
 const sha='2d4f4263708f3aaa2f2f90efa471867bee57f10b0b138421981154b94e94cca8';
 const release=await f.db.prepare('SELECT * FROM portal_releases WHERE id=?').bind('helper-release').first();
 const files=JSON.parse(release.artifacts_json);files.updater.sha256=sha;
 const json=JSON.stringify(files);await f.db.prepare('UPDATE portal_releases SET artifacts_json=? WHERE id=?').bind(json,release.id).run();
 // Re-activation does not resurrect a job paired to old release metadata.
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:sha})).status,409);
 const start=await f.call('/companion/jobs','POST',{modId:'raider',mode:'mod'},f.tester);assert.equal(start.status,200);
 const job=await start.json(),ticket=new URL(job.launch).searchParams.get('ticket');
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket,protocol:2,helperHash:sha})).status,200);
 const portal=await(await f.call('/portal?mod=raider','GET',undefined,f.tester)).json();
 assert.equal(portal.releases[0].available.updater,true);assert.equal(portal.releases[0].available.update,true);assert.equal(portal.releases[0].available.kneeboard,true);
});


test('an older helper check conflicts without falsely expiring the authenticated portal login',async()=>{
 const f=await helperFixture();
 const next=await f.call('/companion/jobs','POST',{modId:'raider',mode:'mod'},f.tester);assert.equal(next.status,200);
 assert.equal((await f.call('/companion/jobs/'+f.job.id,'GET',undefined,f.tester)).status,409);
 assert.equal((await f.call('/companion/agent/redeem','POST',{ticket:f.ticket,protocol:2,helperHash:'a'.repeat(64)})).status,401);
 assert.equal((await f.call('/me','GET',undefined,f.tester)).status,200);
 const job=await next.json();assert.equal((await f.call('/companion/jobs/'+job.id,'GET',undefined,f.tester)).status,200);
});

test('resuming a closed or expired check creates a fresh same-release job for the unchanged protocol-2 helper',async()=>{
 for(const expired of [false,true]){const f=await helperFixture();
  if(expired)await f.db.prepare("UPDATE portal_companion_jobs SET expires_at='2000-01-01T00:00:00Z' WHERE id=?").bind(f.job.id).run();
  const restarted=await f.call('/companion/jobs','POST',{modId:'raider',mode:'kneeboard',resumeFrom:f.job.id},f.tester);assert.equal(restarted.status,200);const next=await restarted.json();assert.notEqual(next.id,f.job.id);
  const paired=await f.call('/companion/agent/redeem','POST',{ticket:new URL(next.launch).searchParams.get('ticket'),protocol:2,helperHash:'a'.repeat(64)});assert.equal(paired.status,200);const agent=await paired.json(),headers={Authorization:'Bearer '+agent.token};
  assert.equal((await f.call('/companion/jobs/'+next.id,'POST',{command:'add'},f.tester)).status,409);
  assert.equal((await f.call('/companion/agent/jobs/'+next.id,'POST',{stage:'analyzed',installedVersion:'0.49.16',latestVersion:'0.49.16',rows:[{path:'KNEEBOARD/a.png',status:'missing',bytes:1}]},undefined,headers)).status,200);
  assert.equal((await f.call('/companion/jobs/'+next.id,'POST',{command:'add'},f.tester)).status,200);assert.equal((await(await f.call('/companion/agent/jobs/'+next.id,'GET',undefined,undefined,headers)).json()).command,'add');
 }
});
test('resume binding rejects changed releases, other accounts, sessions and tool modes without starting a new job',async()=>{
 for(const change of ['release','account','session','mode']){const f=await helperFixture();
  if(change==='release')await f.db.prepare("UPDATE portal_releases SET variant='Changed' WHERE id='helper-release'").run();
  if(change==='account')await f.db.prepare("UPDATE portal_companion_jobs SET account_id=(SELECT id FROM portal_accounts WHERE role='admin') WHERE id=?").bind(f.job.id).run();
  if(change==='session')await f.db.prepare("UPDATE portal_companion_jobs SET session_hash='another-session' WHERE id=?").bind(f.job.id).run();
  const r=await f.call('/companion/jobs','POST',{modId:'raider',mode:change==='mode'?'mod':'kneeboard',resumeFrom:f.job.id},f.tester);assert.equal(r.status,409,change);assert.equal((await f.db.prepare('SELECT count(*) AS n FROM portal_companion_jobs').first()).n,1);
 }
});
const issueData=(extra={})=>({title:'Radar flicker',description:'Intermittent image after rescan',mod_id:'raider',type:'Bug',severity:'High',status:'Open',category:'Sensors',subcategory:'Radar',tags:['regression','radar'],submitter:'Tester',assignee:'TPG',due_date:null,expected_date:null,...extra});
test('issue tracker rejects anonymous/tester access and CSRF, validates input and independent dates',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 assert.equal((await f.call('/admin/issues')).status,401);assert.equal((await f.call('/admin/issues','GET',undefined,tester)).status,403);assert.equal((await f.call('/admin/issues','POST',issueData(),tester)).status,403);
 assert.equal((await f.call('/admin/issues','POST',issueData(),admin,{'X-Portal-CSRF':'wrong'})).status,403);
 for(const change of [{title:''},{due_date:'2026-02-30'},{expected_date:'not-a-date'},{severity:'Urgent'},{status:'now'},{mod_id:'nonexistent'},{tags:['x'.repeat(51)]}])assert.equal((await f.call('/admin/issues','POST',issueData(change),admin)).status,400);
 for(const change of [{},{due_date:'2026-12-31'},{expected_date:'2027-01-15'},{due_date:'2026-12-31',expected_date:'2027-01-15'}])assert.equal((await f.call('/admin/issues','POST',issueData(change),admin)).status,201);
});
test('issue tracker saves edits, server actor identity, quick notes, audit history and optimistic conflicts',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);let i=(await (await f.call('/admin/issues','POST',issueData({updated_by:'Forged'}),admin)).json()).item;
 assert.equal(i.updated_by,'TPG');assert.equal(i.revision,1);
 let saved=await f.call('/admin/issues/'+i.id,'PUT',issueData({revision:1,severity:'Critical',expected_date:'2027-02-01',status:'In progress'}),admin);assert.equal(saved.status,200);i=(await saved.json()).item;
 assert.equal((await f.call('/admin/issues/'+i.id,'PUT',issueData({revision:1}),admin)).status,409);
 const note=await f.call('/admin/issues/'+i.id+'/notes','POST',{revision:2,note:'Confirmed in isolated test; next check tomorrow.'},admin);assert.equal(note.status,200);i=(await note.json()).item;assert.equal(i.revision,3);assert.equal(i.severity,'Critical');
 const loaded=await (await f.call('/admin/issues/'+i.id,'GET',undefined,admin)).json();assert.equal(loaded.events.length,3);assert(loaded.events.some(e=>e.note.includes('isolated test')));assert(loaded.events.every(e=>e.actor==='TPG'));
 assert.equal((await (await f.call('/admin/issues?q=isolated%20tomorrow','GET',undefined,admin)).json()).total,1);
 assert.equal((await f.call('/admin/issues/'+i.id+'/notes','POST',{revision:2,note:'stale'},admin)).status,409);
});
test('issue tracker combined and mod scope, filtering, date summaries, keyword AND and tags',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('altay','Altay')").run();
 for(const extra of [{title:'Radar timing',due_date:'2020-01-01',severity:'Critical'},{title:'Armor roadmap',mod_id:'altay',type:'Feature',status:'Roadmap',category:'Armor',tags:['future']},{title:'Portal theme',mod_id:null,type:'Improvement',status:'Completed',category:'Portal',tags:['ui']}])assert.equal((await f.call('/admin/issues','POST',issueData(extra),admin)).status,201);
 const get=async q=>(await(await f.call('/admin/issues'+q,'GET',undefined,admin)).json());
 assert.equal((await get('')).total,3);assert.equal((await get('?mod=raider')).total,1);assert.equal((await get('?mod=altay')).summary.roadmap,1);assert.equal((await get('?mod=general')).total,1);
 assert.equal((await get('?dates=overdue')).total,1);assert.equal((await get('?status=Roadmap&type=Feature&category=Armor&tag=future')).total,1);
 assert.equal((await get('?submitter=Tester&touched=TPG&severity=Critical')).total,1);
 assert.equal((await get('?q=armor%20future')).total,1);assert.equal((await get('?q=armor%20nonexistent')).total,0);assert.equal((await get('?q=%27%20OR%201%3D1')).total,0);
 assert.equal((await get('')).summary.overdue,1);assert.equal((await get('')).summary.active,1);
});
test('issue tracker deletion is recoverable, retains notes and cannot be edited until restored',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);let i=(await(await f.call('/admin/issues','POST',issueData(),admin)).json()).item;
 assert.equal((await f.call('/admin/issues/'+i.id,'DELETE',{revision:1},admin)).status,200);
 assert.equal((await(await f.call('/admin/issues','GET',undefined,admin)).json()).total,0);
 const trash=await(await f.call('/admin/issues?trash=1','GET',undefined,admin)).json();assert.equal(trash.total,1);assert.equal(trash.items[0].revision,2);
 assert.equal((await f.call('/admin/issues/'+i.id,'PUT',issueData({revision:2}),admin)).status,409);
 assert.equal((await f.call('/admin/issues/'+i.id+'/restore','POST',{revision:2},admin)).status,200);
 const item=await(await f.call('/admin/issues/'+i.id,'GET',undefined,admin)).json();assert.equal(item.item.deleted_at,null);assert.equal(item.events.length,3);
});
test('issue tracker paginates without losing overall filtered counts',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);
 for(let n=0;n<53;n++)await f.call('/admin/issues','POST',issueData({title:'Item '+String(n).padStart(3,'0')}),admin);
 const first=await(await f.call('/admin/issues?sort=title','GET',undefined,admin)).json(),second=await(await f.call('/admin/issues?sort=title&offset=50','GET',undefined,admin)).json();
 assert.equal(first.total,53);assert.equal(first.summary.total,53);assert.equal(first.items.length,50);assert.equal(second.items.length,3);assert(!first.items.some(a=>second.items.some(b=>a.id===b.id)));
});
test('issue bulk edits selected items atomically, keeps other fields and rejects stale selections',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);let items=[];for(let n=0;n<3;n++)items.push((await(await f.call('/admin/issues','POST',issueData({title:'Bulk '+n}),admin)).json()).item);
 const targets=items.slice(0,2).map(({id,revision})=>({id,revision})),payload={items:targets,patch:{status:'Roadmap',severity:'Low',due_date:'2027-03-01',expected_date:null,addTags:['future'],removeTags:['regression']}};
 assert.equal((await f.call('/admin/issues/bulk','POST',payload,tester)).status,403);assert.equal((await f.call('/admin/issues/bulk','POST',{...payload,patch:{severity:'Invalid'}},admin)).status,400);
 assert.equal((await f.call('/admin/issues/bulk','POST',payload,admin)).status,200);
 for(const i of items.slice(0,2)){const v=await(await f.call('/admin/issues/'+i.id,'GET',undefined,admin)).json();assert.equal(v.item.status,'Roadmap');assert.equal(v.item.due_date,'2027-03-01');assert.deepEqual(v.item.tags,['radar','future']);assert.equal(v.events.length,2);}
 const stale={items:[{id:items[0].id,revision:1},{id:items[2].id,revision:1}],patch:{severity:'Critical'}};assert.equal((await f.call('/admin/issues/bulk','POST',stale,admin)).status,409);
 assert.equal((await(await f.call('/admin/issues/'+items[2].id,'GET',undefined,admin)).json()).item.severity,'High');assert.equal((await f.db.prepare('SELECT count(*) n FROM portal_issue_bulk_guard').first()).n,0);
});
test('release note imports are completed, mod-scoped, correctly dated and deduplicated',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);await f.db.prepare("INSERT INTO portal_releases(id,mod_id,version,variant,status,notes_json,artifacts_json,published_at,created_at) VALUES('import-release','raider','0.1','Standard','published',?,'{}','2026-12-17T17:00:00Z','2026-12-17T17:00:00Z')").bind(JSON.stringify([{title:'Radio tuning',text:'Fixed intermittent failures.'},{title:'Documentation',text:'Updated manual.'}])).run();
 const r=await f.call('/admin/issues/import-releases','POST',{releaseIds:['import-release']},admin);assert.equal(r.status,200);const imported=await r.json();assert.equal(imported.imported,2);assert(imported.items.every(i=>i.status==='Completed'&&i.completed_at==='2026-12-17T17:00:00Z'&&i.due_date===null&&i.expected_date===null));assert.equal(imported.items[0].type,'Bug');assert.equal((await(await f.call('/admin/issues/import-releases','POST',{releaseIds:['import-release']},admin)).json()).imported,0);
});
test('history action options reflect recorded transactions and exact-action filtering still works',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);let before=await(await f.call('/admin/history','GET',undefined,admin)).json();assert(before.actionOptions.includes('login_succeeded'));
 await f.db.prepare("INSERT INTO portal_audit(id,at,actor_name,subject_name,kind,action,ip,session_ref,reason) VALUES('new-action','2026-12-18T00:00:00Z','TPG','','settings','example_new_action','','','')").run();
 const after=await(await f.call('/admin/history?action=example_new_action','GET',undefined,admin)).json();assert(after.actionOptions.includes('example_new_action'));assert(after.actionOptions.includes('login_succeeded'));assert.equal(after.total,1);
 await assert.rejects(f.db.prepare("DELETE FROM portal_audit WHERE id='new-action'").run(),/append-only/);
});
test('exports contain all filtered pages and bulk delete preserves restorable history',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);for(let n=0;n<55;n++)await f.call('/admin/issues','POST',issueData({title:'Export '+n,type:n<52?'Bug':'Task'}),admin);
 const exported=await(await f.call('/admin/issues?type=Bug&export=1&offset=50','GET',undefined,admin)).json();assert.equal(exported.items.length,52);assert.equal(exported.total,52);
 const selected=exported.items.map(({id,revision})=>({id,revision}));assert.equal((await f.call('/admin/issues/bulk','POST',{items:selected,action:'delete'},admin)).status,200);
 assert.equal((await(await f.call('/admin/issues?type=Bug&export=1','GET',undefined,admin)).json()).total,0);assert.equal((await(await f.call('/admin/issues?trash=1&export=1','GET',undefined,admin)).json()).total,52);
 const auditValues=Array.from({length:55},(_,n)=>f.db.prepare("INSERT INTO portal_audit(id,at,actor_name,subject_name,kind,action,ip,session_ref,reason) VALUES(?,?,'TPG','','settings','export_example','','','')").bind('export-audit-'+n,'2026-12-18T00:00:00Z'));await f.db.batch(auditValues);
 const history=await(await f.call('/admin/history?action=export_example&export=1&offset=50','GET',undefined,admin)).json();assert.equal(history.records.length,55);assert.equal(history.total,55);
});
test('Completed naming migration and assignment edits preserve recorded completion dates',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);let i=(await(await f.call('/admin/issues','POST',issueData({status:'Completed'}),admin)).json()).item;
 const completed=i.completed_at;assert(completed);
 await f.db.prepare("UPDATE portal_issues SET status='Done' WHERE id=?").bind(i.id).run();
 f.db.sqlite.exec(readFileSync(new URL('../server/migrations/010-completed-label.sql',import.meta.url),'utf8'));
 const migrated=await(await f.call('/admin/issues/'+i.id,'GET',undefined,admin)).json();assert.equal(migrated.item.status,'Completed');assert.equal(migrated.item.completed_at,completed);
 const saved=await f.call('/admin/issues/bulk','POST',{items:[{id:i.id,revision:i.revision}],patch:{assignee:'TPG'}},admin);assert.equal(saved.status,200);
 const final=await(await f.call('/admin/issues/'+i.id,'GET',undefined,admin)).json();assert.equal(final.item.assignee,'TPG');assert.equal(final.item.completed_at,completed);
 const summary=await(await f.call('/admin/issues','GET',undefined,admin)).json();assert.equal(summary.summary.completed,1);assert(!summary.statuses.includes('Done'));
});
test('overview counters stay scoped to mods and collection when results are narrowed to zero',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('altay','Altay')").run();
 for(const extra of [{title:'Completed Raider',status:'Completed'},{title:'Completed Altay',mod_id:'altay',status:'Completed'}])await f.call('/admin/issues','POST',issueData(extra),admin);
 const get=async q=>(await(await f.call('/admin/issues'+q,'GET',undefined,admin)).json());
 for(const q of ['?status=active','?status=Roadmap','?severity=Critical','?q=nonexistent','?dates=overdue']){const r=await get(q);assert.equal(r.total,0);assert.equal(r.summary.total,2);assert.equal(r.summary.completed,2);assert.equal(r.summary.active,0);}
 const raider=await get('?mod=raider&status=active');assert.equal(raider.total,0);assert.equal(raider.summary.total,1);assert.equal(raider.summary.completed,1);
 const trash=await get('?trash=1');assert.equal(trash.summary.total,0);
});
test('login protection names known successful users, handles shared IPs and leaves unknown attempts unidentified',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN);await f.signIn(TESTER);
 const rows=await(await f.call('/admin/login-limits','GET',undefined,admin)).json();assert.deepEqual(rows.records.find(r=>r.ip==='198.51.100.10').users,['Tester','TPG']);
 await f.call('/login','POST',{code:'WrongAccessCode000'},undefined,{'CF-Connecting-IP':'203.0.113.22'});
 const unknown=await(await f.call('/admin/login-limits?ip=203.0.113.22','GET',undefined,admin)).json();assert.deepEqual(unknown.records[0].users,[]);
 await f.db.prepare("UPDATE portal_accounts SET name='Jim' WHERE role='tester'").run();
 const renamed=await(await f.call('/admin/login-limits?ip=198.51.100.10','GET',undefined,admin)).json();assert.deepEqual(renamed.records[0].users,['Jim','TPG']);
 const tester=await f.signIn(TESTER);assert.equal((await f.call('/admin/login-limits','GET',undefined,tester)).status,403);
});
test('Alerts enforce admin publication and intersect portal/tester scopes without leaking audiences',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 assert.equal((await f.call('/admin/alerts')).status,401);assert.equal((await f.call('/admin/alerts','GET',undefined,tester)).status,403);
 const value={title:'Important update',titleColor:'terracotta',titleBullet:'small-airburst',document:{version:1,blocks:[{type:'li',bullet:'small-airburst',runs:[{text:'Read this first',bold:true,color:'red'}]}]}};
 assert.equal((await f.call('/admin/alerts','POST',value,admin,{'X-Portal-CSRF':'wrong'})).status,403);
 assert.equal((await f.call('/admin/alerts','POST',{...value,modIds:[]},admin)).status,400);
 assert.equal((await f.call('/admin/alerts','POST',{...value,accountIds:['missing']},admin)).status,400);
 await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('altay','Altay'),('future','Future mod')").run();
 const tid=(await f.db.prepare("SELECT id FROM portal_accounts WHERE role='tester'").first()).id;
 await f.db.prepare("INSERT INTO portal_account_mods(account_id,mod_id) VALUES(?,'altay'),(?,'future')").bind(tid,tid).run();
 const create=async extra=>{const r=await f.call('/admin/alerts','POST',{...value,...extra},admin);assert.equal(r.status,201);return(await r.json()).alert;};
 const all=await create({});assert.equal(all.modIds,null);assert.equal(all.accountIds,null);
 const target=await create({modIds:['raider','altay'],accountIds:[tid]});
 const other=await create({modIds:['future'],accountIds:[admin.account.id]});
 const get=async(mod,session=tester)=>(await(await f.call('/alerts?mod='+mod,'GET',undefined,session)).json()).alerts;
 assert.equal((await get('raider')).length,2);assert.equal((await get('altay')).length,2);assert.equal((await get('future')).length,1);
 assert.equal((await get('raider',admin)).length,1);assert.equal((await get('future',admin)).length,2);
 assert.ok((await get('raider')).every(a=>!('accountIds'in a)&&!('modIds'in a)));
 assert.equal((await f.call('/alerts/'+other.id+'/ack?mod=future','POST',{revision:1},tester)).status,404);
 assert.equal((await f.call('/admin/alerts/'+target.id,'PUT',{...value,revision:1},tester)).status,403);
 await f.db.prepare("DELETE FROM portal_account_mods WHERE account_id=? AND mod_id='future'").bind(tid).run();
 assert.equal((await f.call('/alerts?mod=future','GET',undefined,tester)).status,403);
 const listing=await(await f.call('/admin/alerts','GET',undefined,admin)).json();assert.equal(listing.alerts.length,3);assert.equal(listing.mods.length,3);
});
test('Alert acknowledgments persist per account across portals, re-highlight after edits and protect revisions/deletion',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER),value={title:'Read me',text:'Original details',titleBullet:'small-airburst'};
 const created=await(await f.call('/admin/alerts','POST',value,admin)).json(),id=created.alert.id;
 const get=async(session=tester)=>(await(await f.call('/alerts','GET',undefined,session)).json()).alerts;
 assert.equal((await get())[0].acknowledged,false);
 assert.equal((await f.call('/alerts/'+id+'/ack','POST',{revision:1},tester)).status,200);
 assert.equal((await f.call('/alerts/'+id+'/ack','POST',{revision:1},tester)).status,200);
 assert.equal((await get())[0].acknowledged,true);assert.equal((await get(admin))[0].acknowledged,false);
 const secondSession=await f.signIn(TESTER);assert.equal((await get(secondSession))[0].acknowledged,true);
 const updated=await f.call('/admin/alerts/'+id,'PUT',{...value,title:'Changed',revision:1},admin);assert.equal(updated.status,200);
 assert.equal((await get())[0].acknowledged,false);assert.equal((await get())[0].revision,2);
 assert.equal((await f.call('/alerts/'+id+'/ack','POST',{revision:1},tester)).status,409);
 assert.equal((await f.call('/admin/alerts/'+id,'PUT',{...value,revision:1},admin)).status,409);
 assert.equal((await f.call('/admin/alerts/'+id,'DELETE',{revision:1},admin)).status,409);
 assert.equal((await f.call('/alerts/'+id+'/ack','POST',{revision:2},tester)).status,200);
 assert.equal((await f.call('/admin/alerts/'+id,'DELETE',{revision:2},admin)).status,200);assert.equal((await get()).length,0);
 assert.equal((await f.call('/alerts/'+id+'/ack','POST',{revision:2},tester)).status,404);
 const actions=(await f.db.prepare("SELECT action FROM portal_audit WHERE kind='alert'").all()).results.map(r=>r.action);assert.deepEqual(actions,['alert_created','alert_acknowledged','alert_updated','alert_acknowledged','alert_deleted']);
 const row=await f.db.prepare('SELECT * FROM portal_alerts WHERE id=?').bind(id).first();assert.ok(row.deleted_at);
});

test('All Alerts include future portals/accounts and one acknowledgment follows the tester across assigned portals',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 const alert=(await(await f.call('/admin/alerts','POST',{title:'All portals notice',text:'Read me'},admin)).json()).alert;
 await f.db.prepare("INSERT INTO portal_mods(id,name) VALUES('future-mod','Future mod')").run();
 await f.db.prepare("INSERT INTO portal_account_mods(account_id,mod_id) VALUES(?,'future-mod')").bind(tester.account.id).run();
 let r=await(await f.call('/alerts?mod=future-mod','GET',undefined,tester)).json();assert.equal(r.alerts.length,1);assert.equal(r.alerts[0].acknowledged,false);
 await f.call('/alerts/'+alert.id+'/ack','POST',{revision:1},tester);
 r=await(await f.call('/alerts?mod=future-mod','GET',undefined,tester)).json();assert.equal(r.alerts[0].acknowledged,true);
 await f.db.prepare("INSERT INTO portal_accounts(id,name,role,code_hash,status,created_at,updated_at) VALUES('future-tester','Future Tester','tester',?,'active',?,?)").bind(await keyedHash(f.env.PORTAL_PEPPER,'code:FutureTesterCode123'),new Date().toISOString(),new Date().toISOString()).run();
 await f.db.prepare("INSERT INTO portal_account_mods(account_id,mod_id) VALUES('future-tester','future-mod')").run();
 const future=await f.signIn('FutureTesterCode123');r=await(await f.call('/alerts?mod=future-mod','GET',undefined,future)).json();assert.equal(r.alerts.length,1);assert.equal(r.alerts[0].acknowledged,false);
});

test('inline title and body markers persist through Alerts and per-mod notices without changing acknowledgment versions on read',async()=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 const title='[[small-airburst]] Start [[tolun]] middle [[mam-l]]',document={version:1,blocks:[{type:'p',runs:[{marker:'tolun'},{text:' Detail ',color:'red'},{marker:'small-airburst'}]}]},value={title,document};
 const alert=await(await f.call('/admin/alerts','POST',value,admin)).json();assert.equal(alert.alert.title,title);assert.deepEqual(alert.alert.document,document);
 const visible=await(await f.call('/alerts','GET',undefined,tester)).json();assert.equal(visible.alerts[0].title,title);assert.deepEqual(visible.alerts[0].document,document);assert.equal(visible.alerts[0].revision,1);
 for(const kind of ['testing','dev']){const saved=await f.call('/admin/notice-cards','POST',{kind,...value},admin);assert.equal(saved.status,200);}
 const portal=await(await f.call('/portal','GET',undefined,tester)).json();for(const cards of[portal.testingSections,portal.devSections]){assert.equal(cards[0].title,title);assert.deepEqual(cards[0].document,document);}
 assert.equal((await f.call('/admin/alerts','POST',{...value,title:'a'.repeat(161)},admin)).status,400);
 assert.equal((await f.call('/admin/alerts','POST',{...value,document:{version:1,blocks:[{type:'p',runs:[{marker:'url(bad)'}]}]}},admin)).status,400);
 const many=await f.call('/admin/alerts','POST',{...value,title:'[[tolun]]'.repeat(160)},admin);assert.equal(many.status,201);
});

test('private manuals publish separately from releases, enforce admin/mod access, and stream authenticated PDF downloads',async(t)=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 const pdf=new TextEncoder().encode('%PDF-1.7\nPrivate manual fixture\n%%EOF'),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pdf)),b=>b.toString(16).padStart(2,'0')).join('');
 const config={clientId:'example.apps.googleusercontent.com',clientSecret:'test-only',refreshToken:'test-only'},iv=crypto.getRandomValues(new Uint8Array(12)),key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(f.env.PORTAL_PEPPER+':integration')),'AES-GCM',false,['encrypt']);
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(config)));await f.db.prepare('INSERT INTO portal_integration(id,encrypted_config,updated_at) VALUES(1,?,?)').bind(JSON.stringify({iv:[...iv],data:[...new Uint8Array(encrypted)]}),new Date().toISOString()).run();
 const file={id:'manual-test-file-123',name:'Manual.pdf',mimeType:'application/pdf',size:String(pdf.length),sha256Checksum:sha,parents:['1e8jXdoIGFkT4i04jj5v0nj_2_UjVbbuM'],permissions:[{type:'user',role:'owner'}],modifiedTime:'2026-12-17T12:00:00Z'};let outage=false,rangeSeen=false;
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});globalThis.fetch=async(input,options={})=>{const url=String(input);if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'fixture-token'});assert.equal(options.headers.Authorization,'Bearer fixture-token');if(outage)return new Response('Unavailable',{status:503});if(url.includes('alt=media')){rangeSeen=options.headers.Range==='bytes=0-3';return new Response(rangeSeen?pdf.slice(0,4):pdf,{status:rangeSeen?206:200,headers:{'Content-Length':String(rangeSeen?4:pdf.length),...(rangeSeen?{'Content-Range':'bytes 0-3/'+pdf.length}:{})}});}if(url.includes('/files?'))return Response.json({files:[file]});return Response.json(file);};
 assert.equal((await f.call('/manuals/info')).status,401);assert.equal((await f.call('/admin/manuals','GET',undefined,tester)).status,403);assert.equal((await f.call('/manuals/info?mod=missing','GET',undefined,tester)).status,404);
 assert.equal((await(await f.call('/manuals/info','GET',undefined,tester)).json()).manual,null);
 const data={driveId:file.id,lastUpdated:'2026-12-17',revision:0};assert.equal((await f.call('/admin/manuals','PUT',data,admin,{'X-Portal-CSRF':'bad'})).status,403);
 assert.equal((await f.call('/admin/manuals','PUT',{...data,lastUpdated:'2026-02-30'},admin)).status,400);
 file.permissions.push({type:'anyone',role:'reader'});assert.equal((await f.call('/admin/manuals','PUT',data,admin)).status,400);file.permissions.pop();
 file.parents=['different-folder'];assert.equal((await f.call('/admin/manuals','PUT',data,admin)).status,400);file.parents=['1e8jXdoIGFkT4i04jj5v0nj_2_UjVbbuM'];
 assert.equal((await f.call('/admin/manuals','PUT',data,admin)).status,200);assert.equal((await f.call('/admin/manuals','PUT',data,admin)).status,409);
 const info=await(await f.call('/manuals/info','GET',undefined,tester)).json();assert.equal(info.manual.lastUpdated,'2026-12-17');assert.equal(info.manual.sha256,sha);assert.ok(!JSON.stringify(info).includes(file.id));
 const download=await f.call('/manuals/download','GET',undefined,tester);assert.equal(download.status,200);assert.equal(download.headers.get('Content-Type'),'application/pdf');assert.ok(download.headers.get('Content-Disposition').startsWith('attachment;'));assert.deepEqual(new Uint8Array(await download.arrayBuffer()),pdf);
 const range=await f.call('/manuals/download','GET',undefined,tester,{Range:'bytes=0-3'});assert.equal(range.status,206);assert.equal(await range.text(),'%PDF');assert.equal(rangeSeen,true);
 assert.equal((await f.call('/manuals/download','GET',undefined,tester,{Range:'bad'})).status,416);
 const listing=await(await f.call('/admin/manuals','GET',undefined,admin)).json();assert.equal(listing.files.length,1);assert.equal(listing.manual.driveId,file.id);
 outage=true;const unavailable=await(await f.call('/admin/manuals','GET',undefined,admin)).json();assert.ok(unavailable.warning);assert.equal(unavailable.manual.driveId,file.id);assert.equal((await f.call('/manuals/download','GET',undefined,tester)).status,502);
 assert.equal((await f.db.prepare('SELECT count(*) n FROM portal_releases').first()).n,0);assert.equal((await f.db.prepare("SELECT count(*) n FROM portal_audit WHERE action='manual_published'").first()).n,1);
});
test('manual uploads are admin-only, resumable, private, encrypted, and publish only after a complete upload', async t=>{
 const f=await fixture(),admin=await f.signIn(ADMIN),tester=await f.signIn(TESTER);
 const path='/admin/manual-uploads?mod=raider',pdf=new Uint8Array(4*1024*1024+137);pdf.set(new TextEncoder().encode('%PDF-1.7\n'));
 assert.equal((await f.call(path,'POST',{filename:'Manual.pdf',size:pdf.length},tester)).status,403);
 assert.equal((await f.call(path,'POST',{filename:'Manual.pdf',size:pdf.length},admin)).status,409);
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const privateKey='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
 const config={serviceAccount:{client_email:'portal-reader@fixture-project.iam.gserviceaccount.com',private_key:privateKey}};
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(f.env.PORTAL_PEPPER+':integration')),'AES-GCM',false,['encrypt']);
 const save=async value=>{const iv=crypto.getRandomValues(new Uint8Array(12)),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(value)));await f.db.prepare('INSERT OR REPLACE INTO portal_integration(id,encrypted_config,updated_at) VALUES(1,?,?)').bind(JSON.stringify({iv:[...iv],data:[...new Uint8Array(encrypted)]}),new Date().toISOString()).run();};
 await save(config);
 assert.equal((await f.call('/drive/config','PUT',{clientId:'fixture.apps.googleusercontent.com',clientSecret:'fixture-secret-123'},admin)).status,200);
 const status=await(await f.call('/drive/status','GET',undefined,admin)).json();assert.equal(status.method,'service-account');assert.equal(status.connected,true);assert.equal(status.uploadConfigured,true);assert.equal(status.uploadConnected,false);
 await save({...config,clientId:'fixture.apps.googleusercontent.com',clientSecret:'fixture-secret-123',refreshToken:'fixture-refresh'});
 const sha=Buffer.from(await crypto.subtle.digest('SHA-256',pdf)).toString('hex'),folderId='fixture-upload-folder',fileId='fixture-uploaded-pdf';
 let received=0,loseResponse=false,privateFolder=true,shared=false;
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(input,options={})=>{const url=String(input);
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:options.body.get('assertion')?'fixture-reader':'fixture-uploader'});
  if(url.includes('/upload/drive/')){
   assert.equal(options.headers.Authorization,'Bearer fixture-uploader');
   if(options.method==='POST')return new Response(null,{headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture-sensitive-session'}});
   const range=options.headers['Content-Range'];if(!range.startsWith('bytes */')){const offset=Number(range.match(/^bytes (\d+)/)[1]);assert.equal(offset,received);const chunk=new Uint8Array(options.body);assert.deepEqual(chunk,pdf.slice(offset,offset+chunk.length));received+=chunk.length;if(loseResponse){loseResponse=false;throw Error('Connection interrupted');}}
   return received===pdf.length?Response.json({id:fileId}):new Response(null,{status:308,headers:received?{Range:'bytes=0-'+(received-1)}:{}});
  }
  if(url.endsWith('/permissions?sendNotificationEmail=false')){const grant=JSON.parse(options.body);assert.equal(grant.role,'reader');assert.equal(grant.emailAddress,config.serviceAccount.client_email);shared=true;return Response.json({id:'reader-permission'});}
  if(url.includes('/files?fields=id')&&options.method==='POST')return Response.json({id:folderId});
  if(url.includes('/files/'+folderId))return Response.json({id:folderId,permissions:[{type:privateFolder?'user':'anyone',role:'reader'}]});
  if(url.includes('/files/'+fileId))return Response.json({id:fileId,name:'Manual.pdf',size:String(pdf.length),mimeType:'application/pdf',sha256Checksum:sha,parents:[folderId],permissions:[{type:'user',role:'owner'},{type:'user',role:'reader'}]});
  if(url.includes('/files?'))return Response.json({files:[]});
  throw Error('Unexpected fixture request');
 };
 for(const bad of [{filename:'bad.txt',size:100},{filename:'../Manual.pdf',size:100},{filename:'Manual.pdf',size:536870913}])assert.equal((await f.call(path,'POST',bad,admin)).status,400);
 const start=await f.call(path,'POST',{filename:'Manual.pdf',size:pdf.length},admin);assert.equal(start.status,201);const job=await start.json();assert.equal(shared,true);
 const saved=await f.db.prepare('SELECT * FROM portal_manual_uploads WHERE id=?').bind(job.id).first();assert.ok(!saved.session_encrypted.includes('fixture-sensitive-session'));assert.ok(!JSON.stringify(job).includes('upload_id'));
 const raw=async(offset,bytes,extra={})=>handlePortal(new Request('https://portal.test/testing/api'+path+'&id='+job.id+'&offset='+offset,{method:'PUT',headers:{Origin:f.env.PORTAL_ORIGIN,Cookie:admin.cookie,'X-Portal-CSRF':admin.csrf,...extra},body:bytes}),f.env);
 assert.equal((await raw(0,pdf.slice(0,job.chunkSize),{'X-Portal-CSRF':'bad'})).status,403);
 assert.equal((await raw(0,new Uint8Array(job.chunkSize+1))).status,413);
 assert.equal((await raw(0,pdf.slice(0,8))).status,400);
 const invalid=new Uint8Array(job.chunkSize);assert.equal((await raw(0,invalid)).status,400);
 assert.equal((await f.call(path+'&id='+job.id,'GET',undefined,tester)).status,403);
 assert.equal((await f.call('/manuals/info','GET',undefined,tester)).status,200);assert.equal((await(await f.call('/manuals/info','GET',undefined,tester)).json()).manual,null);
 loseResponse=true;assert.equal((await raw(0,pdf.slice(0,job.chunkSize))).status,500);
 const retry=await(await raw(0,pdf.slice(0,job.chunkSize))).json();assert.equal(retry.uploaded,job.chunkSize);assert.equal(received,job.chunkSize);
 const complete=await(await raw(job.chunkSize,pdf.slice(job.chunkSize))).json();assert.equal(complete.complete,true);assert.equal(complete.driveId,fileId);
 assert.equal((await(await f.call('/manuals/info','GET',undefined,tester)).json()).manual,null);
 assert.equal((await f.call('/admin/manuals','PUT',{driveId:fileId,lastUpdated:'2026-12-18',revision:0},admin)).status,200);
 assert.equal((await(await f.call('/manuals/info','GET',undefined,tester)).json()).manual.sha256,sha);
 privateFolder=false;assert.equal((await f.call(path,'POST',{filename:'Manual.pdf',size:pdf.length},admin)).status,409);
 assert.equal((await f.call(path+'&id='+job.id,'DELETE',undefined,admin)).status,200);assert.equal((await f.call(path+'&id='+job.id,'GET',undefined,admin)).status,404);
 assert.equal((await(await f.call('/manuals/info','GET',undefined,tester)).json()).manual.sha256,sha);
 const audit=JSON.stringify((await f.db.prepare('SELECT * FROM portal_audit').all()).results);assert.ok(!audit.includes('fixture-refresh'));assert.ok(!audit.includes('fixture-sensitive-session'));assert.ok(audit.includes('manual_uploaded'));
});
test('view-only accounts see only assigned portals and cannot download, acknowledge, comment or use tools',async()=>{
 const f=await fixture(),owner=await f.signIn(ADMIN);assert.equal(owner.account.role,'owner');
 await f.call('/admin/mods','POST',{id:'beam',name:'TPG Beam',description:'Fixed and AREG',status:'active',limits:{}},owner);
 const create=await f.call('/admin/accounts','POST',{name:'Viewer',code:'ViewerAccessTesting001',accessLevel:'viewer',assignments:[{modId:'beam'}]},owner);assert.equal(create.status,201);const viewer=await f.signIn('ViewerAccessTesting001');assert.equal(viewer.account.role,'viewer');
 assert.deepEqual((await(await f.call('/mods','GET',undefined,viewer)).json()).mods.map(m=>m.id),['beam']);
 assert.equal((await f.call('/portal?mod=beam','GET',undefined,viewer)).status,200);assert.equal((await f.call('/portal?mod=raider','GET',undefined,viewer)).status,403);
 for(const path of ['/admin/accounts','/admin/settings','/admin/history','/admin/history?export=1','/admin/issues','/drive/status','/manuals/info?mod=beam','/manuals/download?mod=beam','/downloads/12345678-1234-1234-1234-123456789012','/companion/jobs/123'])assert.equal((await f.call(path,'GET',undefined,viewer)).status,403,path);
 for(const path of ['/downloads/request','/companion/jobs','/alerts/123/ack?mod=beam','/admin/issues/123/notes','/updater/report'])assert.equal((await f.call(path,'POST',{modId:'beam',kind:'full',note:'test'},viewer)).status,403,path);
 assert.equal((await f.call('/logout','POST',{},viewer)).status,200);
 const tester=await f.signIn(TESTER);await f.call('/admin/accounts/'+tester.account.id,'PUT',{accessLevel:'viewer'},owner);assert.equal((await f.call('/me','GET',undefined,tester)).status,401);assert.equal((await f.signIn(TESTER)).account.role,'viewer');
});
test('Admin can manage testers and content but cannot change privileged accounts, delete content, or alter shared configuration',async()=>{
 const f=await fixture(),owner=await f.signIn(ADMIN);
 const create=async(name,code,accessLevel)=>{const r=await f.call('/admin/accounts','POST',{name,code,accessLevel},owner);assert.equal(r.status,201);return f.signIn(code);};
 const admin=await create('TrustedAdmin','TrustedAdminAccess001','admin'),other=await create('OtherAdmin','OtherAdminAccess0001','admin');
 for(const target of [owner,admin,other])for(const patch of [{status:'revoked'},{fullLimit:0},{updateLimit:0},{code:'ChangedCodeTesting123'},{assignments:[]},{accessLevel:'viewer'}])assert.equal((await f.call('/admin/accounts/'+target.account.id,'PUT',patch,admin)).status,403);
 assert.equal((await f.call('/admin/accounts','POST',{name:'Escalated',code:'EscalatedAccess0001',accessLevel:'admin'},admin)).status,403);
 assert.equal((await f.call('/admin/accounts','POST',{name:'WatchedViewer',code:'WatchedViewerAccess01',accessLevel:'viewer'},admin)).status,201);
 const tester=await f.signIn(TESTER);assert.equal((await f.call('/admin/accounts/'+tester.account.id,'PUT',{fullLimit:3,updateLimit:2},admin)).status,200);assert.equal((await f.call('/admin/accounts/'+tester.account.id,'PUT',{status:'revoked'},admin)).status,200);
 for(const path of ['/admin/code','/drive/config','/drive/service-account','/drive/start','/admin/settings','/admin/login-limits/reset'])assert.equal((await f.call(path,path==='/admin/settings'?'PUT':'POST',{},admin)).status,403,path);
 const issue=await(await f.call('/admin/issues','POST',{title:'Admin test item',type:'Task',status:'Open',severity:'Low',tags:[],description:''},admin)).json();assert.ok(issue.item.id);
 assert.equal((await f.call('/admin/issues/'+issue.item.id,'DELETE',{revision:1},admin)).status,403);
 assert.equal((await f.call('/admin/issues/bulk','POST',{action:'delete',items:[{id:issue.item.id,revision:1}]},admin)).status,403);
 for(const path of ['/admin/alerts/123','/admin/notice-cards/123','/admin/priority','/admin/manual-uploads'])assert.equal((await f.call(path,'DELETE',{},admin)).status,403);
 assert.equal((await f.call('/admin/mods','POST',{id:'raider',name:'TPG Raider Drone',description:'',status:'active',limits:{full:0}},admin)).status,403);
 assert.equal((await f.call('/admin/accounts/'+other.account.id,'PUT',{fullLimit:4},owner)).status,200);
 assert.equal((await f.call('/admin/accounts/'+owner.account.id,'PUT',{accessLevel:'tester'},owner)).status,403);
});
test('Admin history filters other privileged actors and subjects from rows, totals, searches, action options and exports',async()=>{
 const f=await fixture(),owner=await f.signIn(ADMIN);
 const r=await f.call('/admin/accounts','POST',{name:'TrustedAdmin',code:'TrustedAdminAccess001',accessLevel:'admin'},owner);assert.equal(r.status,201);const admin=await f.signIn('TrustedAdminAccess001');
 await f.call('/admin/accounts','POST',{name:'OtherAdmin',code:'OtherAdminAccess0001',accessLevel:'admin'},owner);const other=await f.signIn('OtherAdminAccess0001');
 const add=async(actor,subject,action,after=null)=>f.db.prepare("INSERT INTO portal_audit(id,at,actor_id,actor_name,subject_id,subject_name,kind,action,ip,session_ref,reason,after_json) VALUES(?,?,?,?,?,?,'account',?,'192.0.2.10','','',?)").bind(crypto.randomUUID(),new Date().toISOString(),actor.account.id,actor.account.name,subject.account.id,subject.account.name,action,JSON.stringify(after)).run();
 const tester=await f.signIn(TESTER);await add(owner,tester,'owner_only_action');await add(other,tester,'other_admin_only_action');await add(admin,owner,'owner_subject_action');await add(admin,tester,'visible_tester_action');await add(admin,{account:{id:'beam',name:'TPG Beam'}},'visible_beam_action',{modName:'TPG Beam'});
 const data=await(await f.call('/admin/history','GET',undefined,admin)).json();assert.ok(data.records.some(r=>r.action==='visible_tester_action'));assert.ok(data.records.some(r=>r.action==='visible_beam_action'));assert.ok(data.records.every(r=>![owner.account.id,other.account.id].includes(r.actor_id)&&![owner.account.id,other.account.id].includes(r.subject_id)));for(const hidden of ['owner_only_action','other_admin_only_action','owner_subject_action'])assert.ok(!data.actionOptions.includes(hidden));
 const search=await(await f.call('/admin/history?actor=TPG&export=1','GET',undefined,admin)).json();assert.equal(search.total,0);assert.equal(search.records.length,0);
 const exported=await(await f.call('/admin/history?export=1','GET',undefined,admin)).json();assert.equal(exported.records.length,exported.total);assert.equal(exported.total,data.total);
 assert.ok((await(await f.call('/admin/history','GET',undefined,owner)).json()).actionOptions.includes('owner_only_action'));
});
