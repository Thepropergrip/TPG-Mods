import {accountRole,enforceAccess} from './access.mjs';
import {issueRoute} from './issues.mjs';
import {manualRoute} from './manuals.mjs';
import {manualUploadRoute} from './manual-uploads.mjs';
import {alertRoute} from './alerts.mjs';
import {portalHelper} from './helper-files.mjs';
import {availableArtifacts} from './helper-security.mjs';
import { companionRoute } from './companion.mjs';
import {readNotices,cleanNotice,noticeWrite} from './notices.mjs';
const ROOT = "/testing/api";
const COOKIE = "__Host-tpg_session";
const SESSION_MS = 3 * 86400000;
const validCode = value => typeof value === "string" && value.length >= 12 && value.length <= 128 && !/[^\x21-\x7e]/.test(value);
const NAME = /^[A-Za-z0-9._-]{1,40}$/;
const encoder = new TextEncoder();
const safeAccount = row => row && ({
  id: row.id, name: row.name, role: accountRole(row), status: row.status,
  fullLimit: row.full_limit, updateLimit: row.update_limit,
  createdAt: row.created_at, updatedAt: row.updated_at
});
const publicRelease = row => ({
  id: row.id, version: row.version, variant: row.variant,
  notes: JSON.parse(row.notes_json), publishedAt: row.published_at,
  files: Object.fromEntries(Object.entries(availableArtifacts(row.artifacts_json)).map(([kind, file]) => [kind, { size: file.size, sha256: file.sha256, updatedAt:file.updatedAt||row.published_at }])),
  available: Object.fromEntries(Object.keys(availableArtifacts(row.artifacts_json)).map(kind => [kind, true]))
});
const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};
function response(value, status = 200, extra = {}) {
  return new Response(JSON.stringify(value), { status, headers: { ...jsonHeaders, ...extra } });
}
function reject(status, message) { throw Object.assign(new Error(message), { status }); }
function randomToken() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
export async function keyedHash(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const result = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function body(request,maximum=32000) {
  if (Number(request.headers.get("content-length")) > maximum) reject(413, "Request too large");
  const text = await request.text();
  if (text.length > maximum) reject(413, "Request too large");
  try { return JSON.parse(text); } catch { reject(400, "Invalid request"); }
}
function context(request, account, session) {
  return {
    id: crypto.randomUUID(), at: new Date().toISOString(), account, session,
    ip: request.headers.get("CF-Connecting-IP") || "Unavailable"
  };
}
function audit(db, ctx, action, kind, subject, before = null, after = null, reason = "", grantId = null) {
  const sql = "INSERT INTO portal_audit(id,at,actor_id,actor_name,subject_id,subject_name,kind,action,ip,session_ref,before_json,after_json,reason) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?" +
    (grantId ? " WHERE EXISTS(SELECT 1 FROM portal_downloads WHERE id=?)" : "");
  const args = [crypto.randomUUID(), ctx.at, ctx.account?.id || null, ctx.account?.name || "Unknown",
      subject?.id || null, subject?.name || "", kind, action, ctx.ip, ctx.session?.audit_id || "",
      before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), reason];
  return db.prepare(sql).bind(...args, ...(grantId ? [grantId] : []));
}
async function authenticate(request, env) {
  const token = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) reject(401, "Sign in required");
  const hash = await keyedHash(env.PORTAL_PEPPER, "session:" + token);
  const session = await env.PORTAL_DB.prepare("SELECT * FROM portal_sessions WHERE hash=?").bind(hash).first();
  if (!session) reject(401, "Sign in required");
  const account = await env.PORTAL_DB.prepare("SELECT * FROM portal_accounts WHERE id=?").bind(session.account_id).first();
  const ctx = context(request, account, session);
  if (session.expires_at <= ctx.at || !account || account.status !== "active" || account.auth_version !== session.auth_version) {
    await env.PORTAL_DB.batch([
      env.PORTAL_DB.prepare("DELETE FROM portal_sessions WHERE hash=?").bind(hash),
      audit(env.PORTAL_DB, ctx, session.expires_at <= ctx.at ? "session_expired" : "session_revoked", "session", account, null, null)
    ]);
    reject(401, "Sign in required");
  }
  if (request.method !== "GET" && request.headers.get("X-Portal-CSRF") !== session.csrf) reject(403, "Request rejected");
  return ctx;
}
function checkOrigin(request, env) {
  const origin = env.PORTAL_ORIGIN || new URL(request.url).origin;
  if (new URL(request.url).origin !== origin) reject(403, "Request rejected");
  if (!["GET", "HEAD"].includes(request.method) && request.headers.get("Origin") !== origin) reject(403, "Request rejected");
}
async function login(request, env) {
  const db = env.PORTAL_DB;
  const data = await body(request);
  const ctx = context(request);
  const hourExpires = new Date(Date.now() + 3600000).toISOString();
  const pendingUntil = new Date(Date.now() + 120000).toISOString();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  // Reserve a slot atomically before checking a code, so concurrent requests cannot bypass the limits.
  const claims = await db.batch([
    db.prepare("INSERT INTO portal_login_guards(ip,hour_expires,day,pending_until,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(ip) DO UPDATE SET hour_failures=CASE WHEN hour_expires<=? THEN 0 ELSE hour_failures END,day_failures=CASE WHEN day<>excluded.day THEN 0 ELSE day_failures END,pending=CASE WHEN day<>excluded.day OR pending_until<=? THEN 0 ELSE pending END,hour_expires=CASE WHEN hour_expires<=? THEN excluded.hour_expires ELSE hour_expires END,day=excluded.day,updated_at=excluded.updated_at").bind(ctx.ip,hourExpires,day,pendingUntil,ctx.at,ctx.at,ctx.at,ctx.at),
    db.prepare("UPDATE portal_login_guards SET pending=pending+1,pending_until=? WHERE ip=? AND hour_failures+pending<5 AND day_failures+pending<12").bind(pendingUntil,ctx.ip)
  ]);
  if (!claims[1].meta.changes) {
    const guard = await db.prepare("SELECT * FROM portal_login_guards WHERE ip=?").bind(ctx.ip).first();
    await audit(db,ctx,"login_failed","session",null,null,null,guard.day_failures+guard.pending>=12 ? "Daily invalid-login limit reached (12)" : "Hourly invalid-login limit reached (5)").run();
    reject(429,"Sign in failed. Try again later.");
  }
  const hash = validCode(data.code) ? await keyedHash(env.PORTAL_PEPPER, "code:" + data.code) : "";
  const account = hash ? await db.prepare("SELECT * FROM portal_accounts WHERE code_hash=?").bind(hash).first() : null;
  if (!account || account.status !== "active") {
    await db.batch([
      db.prepare("UPDATE portal_login_guards SET pending=MAX(0,pending-1),hour_failures=hour_failures+1,day_failures=day_failures+1,updated_at=? WHERE ip=? AND day=?").bind(ctx.at,ctx.ip,day),
      audit(db, ctx, "login_failed", "session", account, null, null, account ? "Account " + account.status : "Invalid code")
    ]);
    reject(401, "Sign in failed");
  }
  const token = randomToken();
  const session = { audit_id: crypto.randomUUID(), csrf: randomToken() };
  const authenticated = { ...ctx, account, session };
  await db.batch([
    db.prepare("UPDATE portal_login_guards SET pending=MAX(0,pending-1),hour_failures=0,hour_expires=?,updated_at=? WHERE ip=? AND day=?").bind(hourExpires,ctx.at,ctx.ip,day),
    db.prepare("INSERT INTO portal_sessions(hash,audit_id,account_id,auth_version,csrf,created_at,expires_at) VALUES(?,?,?,?,?,?,?)")
      .bind(await keyedHash(env.PORTAL_PEPPER, "session:" + token), session.audit_id, account.id, account.auth_version,
        session.csrf, ctx.at, new Date(Date.now() + SESSION_MS).toISOString()),
    audit(db, authenticated, "login_succeeded", "session", account, null, { status: "Signed in" })
  ]);
  return response({ account: safeAccount(account), csrf: session.csrf }, 200, {
    "Set-Cookie": COOKIE + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + Math.floor(SESSION_MS / 1000)
  });
}
async function assignedMods(db, account) {
  const rows = account.role === "admin"
    ? await db.prepare("SELECT * FROM portal_mods ORDER BY name").all()
    : await db.prepare("SELECT m.* FROM portal_mods m JOIN portal_account_mods a ON a.mod_id=m.id WHERE a.account_id=? AND m.status='active' ORDER BY m.name").bind(account.id).all();
  return rows.results;
}
async function requireMod(db, account, id) {
  const mod = await db.prepare("SELECT * FROM portal_mods WHERE id=?").bind(id).first();
  if (!mod) reject(404, "Mod not found");
  if (account.role !== "admin" && (mod.status !== "active" || !await db.prepare("SELECT 1 FROM portal_account_mods WHERE account_id=? AND mod_id=?").bind(account.id, id).first())) reject(403, "Mod access unavailable");
  return mod;
}
async function settings(db, mod) {
  const row = await db.prepare("SELECT * FROM portal_settings WHERE id=1").first();
  return { limits: JSON.parse(row.limits_json), ...(mod?await readNotices(db,mod):{priorityTitle:row.priority_title,priorityText:row.priority_text}) };
}
function limit(value) {
  if (value === null || value === "" || value === undefined) return null;
  if (!Number.isInteger(value) || value < 0 || value > 100000) reject(400, "Invalid download limit");
  return value;
}
async function manageAccount(request, env, ctx, id) {
  const db = env.PORTAL_DB;
  const data = await body(request);
  const existing = id ? await db.prepare("SELECT * FROM portal_accounts WHERE id=?").bind(id).first() : null;
  if (id && !existing) reject(404, "Tester not found");
  const owner=accountRole(ctx.account)==='owner';
  if(!owner&&existing?.role==='admin')reject(403,'Only the Owner can manage privileged accounts');
  const accessLevel=data.accessLevel??(existing?accountRole(existing):'tester');
  if(!['owner','admin','tester','viewer'].includes(accessLevel)||accessLevel==='owner'&&accountRole(existing)!=='owner')reject(400,'Invalid access level');
  if(!owner&&!['tester','viewer'].includes(accessLevel))reject(403,'Only the Owner can grant Admin access');
  if(accountRole(existing)==='owner'&&accessLevel!=='owner')reject(403,'The Owner role cannot be changed here');
  const name = data.name ?? existing?.name;
  if (!NAME.test(name || "")) reject(400, "Username must contain 1–40 letters, numbers, dots, hyphens or underscores");
  const code = data.code;
  if (accountRole(existing) === "owner" && code !== undefined) reject(400, "Use Change Owner code in Settings");
  if ((!id || code !== undefined) && !validCode(code)) reject(400, "Code must contain 12–128 printable characters, with no spaces");
  const status = data.status ?? existing?.status ?? "active";
  if (!["active", "suspended", "revoked"].includes(status)) reject(400, "Invalid account status");
  if (existing?.id === ctx.account.id && status !== "active") reject(400, "The active administrator cannot suspend or revoke this account");
  const row = {
    id: existing?.id || crypto.randomUUID(), name, role: ['owner','admin'].includes(accessLevel)?'admin':'tester',access_level:accessLevel,status,
    full_limit: data.fullLimit === undefined ? existing?.full_limit ?? null : limit(data.fullLimit),
    update_limit: data.updateLimit === undefined ? existing?.update_limit ?? null : limit(data.updateLimit),
    created_at: existing?.created_at || ctx.at, updated_at: ctx.at
  };
  const version = (existing?.auth_version || 1) + (existing && (code !== undefined || status !== existing.status || accessLevel!==accountRole(existing)) ? 1 : 0);
  const hash = code === undefined ? existing.code_hash : await keyedHash(env.PORTAL_PEPPER, "code:" + code);
  const oldAssignments = existing ? (await db.prepare("SELECT mod_id,full_limit,update_limit FROM portal_account_mods WHERE account_id=?").bind(existing.id).all()).results : [];
  const assignments = data.assignments ?? (existing ? oldAssignments.map(a => ({ modId: a.mod_id, fullLimit: a.full_limit, updateLimit: a.update_limit })) : [{ modId: "raider" }]);
  if (!Array.isArray(assignments) || assignments.length > 100 || new Set(assignments.map(a => a.modId)).size !== assignments.length) reject(400, "Invalid mod assignments");
  for (const assignment of assignments) { await requireMod(db, ctx.account, assignment.modId); limit(assignment.fullLimit); limit(assignment.updateLimit); }
  const statements = [
    db.prepare("INSERT INTO portal_accounts(id,name,code_hash,role,status,auth_version,full_limit,update_limit,created_at,updated_at,access_level) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,code_hash=excluded.code_hash,role=excluded.role,access_level=excluded.access_level,status=excluded.status,auth_version=excluded.auth_version,full_limit=excluded.full_limit,update_limit=excluded.update_limit,updated_at=excluded.updated_at")
      .bind(row.id, name, hash, row.role, status, version, row.full_limit, row.update_limit, row.created_at, ctx.at,accessLevel),
    audit(db, ctx, !existing ? "tester_created" : (code !== undefined ? "code_changed" : (status !== existing.status ? "tester_" + status : "tester_updated")),
      "account", row, safeAccount(existing), safeAccount(row))
  ];
  if (row.role !== "admin") {
    statements.push(db.prepare("DELETE FROM portal_account_mods WHERE account_id=?").bind(row.id));
    for (const a of assignments) statements.push(db.prepare("INSERT INTO portal_account_mods(account_id,mod_id,full_limit,update_limit) VALUES(?,?,?,?)").bind(row.id, a.modId, limit(a.fullLimit), limit(a.updateLimit)));
    if (data.assignments !== undefined || !existing) statements.push(audit(db, ctx, "mod_assignments_changed", "account", row, oldAssignments, assignments));
  }
  if (existing && version !== existing.auth_version) {
    statements.push(db.prepare("DELETE FROM portal_sessions WHERE account_id=?").bind(row.id));
    statements.push(audit(db, ctx, "sessions_revoked", "session", row, null, null, "Account status, access level or credential changed"));
  }
  try { await db.batch(statements); } catch (error) {
    if (/UNIQUE constraint/i.test(error.message)) reject(409, "Username or code is already assigned");
    throw error;
  }
  return response({ account: safeAccount(row), signedOut: row.id === ctx.account.id && version !== existing?.auth_version }, existing ? 200 : 201);
}
export function easternMidnight(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) reject(400, "Invalid date");
  const desired = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(desired) || new Date(desired).toISOString().slice(0, 10) !== date) reject(400, "Invalid date");
  let guess = desired;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(part => [part.type, part.value]));
    guess += desired - Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  }
  return new Date(guess).toISOString();
}
async function history(url, db,ctx) {
  const p = url.searchParams;
  const visibility=accountRole(ctx.account)==='owner'?'':"NOT EXISTS(SELECT 1 FROM portal_accounts p WHERE p.role='admin' AND p.id<>? AND (p.id=actor_id OR p.id=subject_id OR p.name=actor_name OR p.name=subject_name OR EXISTS(SELECT 1 FROM json_tree(coalesce(before_json,'null')) j WHERE j.type='text' AND j.value IN (p.name,p.id)) OR EXISTS(SELECT 1 FROM json_tree(coalesce(after_json,'null')) j WHERE j.type='text' AND j.value IN (p.name,p.id))))";
  const clauses = visibility?[visibility]:[];
  const args = visibility?[ctx.account.id]:[];
  const add = (sql, value) => { clauses.push(sql); args.push(value); };
  if (p.get("q")) add("instr(lower(actor_name||' '||subject_name||' '||action||' '||kind||' '||ip||' '||reason||' '||coalesce(before_json,'')||' '||coalesce(after_json,'')),lower(?))>0", p.get("q").slice(0, 200));
  for (const [key, column] of [["kind", "kind"], ["action", "action"], ["actor", "actor_name"], ["subject", "subject_name"]]) {
    if (p.get(key)) add(column + "=?", p.get(key));
  }
  if (p.get("ip")) add("instr(ip,?)>0", p.get("ip").slice(0, 80));
  if (p.get("from")) add("at>=?", easternMidnight(p.get("from")));
  if (p.get("to")) {
    const day = p.get("to");
    easternMidnight(day);
    const next = new Date(day + "T12:00:00Z");
    next.setUTCDate(next.getUTCDate() + 1);
    add("at<?", easternMidnight(next.toISOString().slice(0, 10)));
  }
  const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
  const sort = { newest: "at DESC,id DESC", oldest: "at ASC,id ASC", testerAsc: "subject_name ASC,at DESC", testerDesc: "subject_name DESC,at DESC" }[p.get("sort")] || "at DESC,id DESC";
  const offset = Math.max(0, Math.min(1000000, Number(p.get("offset")) || 0));
  const rows = await db.prepare("SELECT * FROM portal_audit" + where + " ORDER BY " + sort + (p.get("export")==="1"?"":" LIMIT 50 OFFSET ?")).bind(...args,...(p.get("export")==="1"?[]:[offset])).all();
  const count = await db.prepare("SELECT count(*) total FROM portal_audit" + where).bind(...args).first();
  const actionOptions=(await db.prepare("SELECT DISTINCT action FROM portal_audit"+(visibility?" WHERE "+visibility:"")+" ORDER BY action").bind(...(visibility?[ctx.account.id]:[])).all()).results.map(r=>r.action);
  return response({ actionOptions, records: rows.results.map(row => ({ ...row, before: JSON.parse(row.before_json), after: JSON.parse(row.after_json), before_json: undefined, after_json: undefined })), total: count.total, offset });
}
async function secretKey(env) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(env.PORTAL_PEPPER + ":integration"));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encryptedConfig(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await secretKey(env), encoder.encode(JSON.stringify(value))));
  return JSON.stringify({ iv: Array.from(iv), data: Array.from(ciphertext) });
}
async function integration(env) {
  const saved = await env.PORTAL_DB.prepare("SELECT encrypted_config FROM portal_integration WHERE id=1").first();
  if (!saved) return {};
  return decryptConfig(env,saved.encrypted_config);
}
async function decryptConfig(env,encrypted) {
  const value = JSON.parse(encrypted);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(value.iv) }, await secretKey(env), new Uint8Array(value.data));
  return JSON.parse(new TextDecoder().decode(raw));
}
async function saveIntegration(env, config) {
  await env.PORTAL_DB.prepare("INSERT INTO portal_integration(id,encrypted_config,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET encrypted_config=excluded.encrypted_config,updated_at=excluded.updated_at")
    .bind(await encryptedConfig(env, config), new Date().toISOString()).run();
}
async function driveToken(env,upload=false) {
  const config = await integration(env);
  if (config.serviceAccount&&!upload) {
    const sa = config.serviceAccount;
    const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    const now = Math.floor(Date.now() / 1000);
    const head = b64(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
    const claims = b64(encoder.encode(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
    const bytes = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(head + "." + claims));
    const result = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + claims + "." + b64(new Uint8Array(signature)) }) });
    const value = await result.json();
    if (!result.ok || !value.access_token) reject(503, "Drive service authorization needs attention");
    return value.access_token;
  }
  if (!config.refreshToken) reject(503, upload ? "Connect Google Drive uploads first" : "Drive is not connected");
  const result = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken, grant_type: "refresh_token" })
  });
  const value = await result.json();
  if (!result.ok || !value.access_token) reject(503, "Drive authorization needs attention");
  return value.access_token;
}
async function driveRoute(request, env, ctx, path) {
  const config = await integration(env);
  if (path === "/drive/status" && request.method === "GET") return response({ configured: !!(config.clientId || config.serviceAccount), connected: !!(config.refreshToken || config.serviceAccount), uploadConfigured:!!config.clientId,uploadConnected:!!config.refreshToken, method: config.serviceAccount ? "service-account" : "oauth", serviceEmail: config.serviceAccount?.client_email || "", redirectUri: (env.PORTAL_ORIGIN || new URL(request.url).origin) + ROOT + "/drive/callback" });
  if (path === "/drive/service-account" && request.method === "PUT") {
    const data = await body(request), sa = data.serviceAccount;
    if (!sa || typeof sa.client_email !== "string" || !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(sa.client_email) || typeof sa.private_key !== "string" || !sa.private_key.startsWith("-----BEGIN PRIVATE KEY-----") || sa.private_key.length > 8000) reject(400, "Invalid service account settings");
    await saveIntegration(env, { ...config,serviceAccount: { client_email: sa.client_email, private_key: sa.private_key } });
    await audit(env.PORTAL_DB, ctx, "drive_connected", "integration", ctx.account, null, { method: "service-account", serviceEmail: sa.client_email }).run();
    return response({ connected: true });
  }
  if (path === "/drive/config" && request.method === "PUT") {
    const data = await body(request);
    if (!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(data.clientId || "") || typeof data.clientSecret !== "string" || data.clientSecret.length < 10 || data.clientSecret.length > 300) reject(400, "Invalid Google OAuth client settings");
    const {refreshToken,...preserved}=config;
    await saveIntegration(env, { ...preserved,clientId: data.clientId, clientSecret: data.clientSecret });
    await audit(env.PORTAL_DB, ctx, "drive_oauth_configured", "integration", ctx.account, null, { configured: true }, "OAuth credentials updated; authorization required").run();
    return response({ configured: true });
  }
  if (path === "/drive/start" && request.method === "POST") {
    if (!config.clientId) reject(409, "Configure the Google OAuth client first");
    const state = randomToken();
    await env.PORTAL_DB.prepare("INSERT INTO portal_oauth_states(id,account_id,expires_at) VALUES(?,?,?)")
      .bind(state, ctx.account.id, new Date(Date.now() + 600000).toISOString()).run();
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: config.clientId, redirect_uri: (env.PORTAL_ORIGIN || new URL(request.url).origin) + ROOT + "/drive/callback",
      response_type: "code", scope: "https://www.googleapis.com/auth/drive.file",
      access_type: "offline", prompt: "consent", state
    });
    return response({ url: url.href });
  }
  if (path === "/drive/callback" && request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const state = await env.PORTAL_DB.prepare("DELETE FROM portal_oauth_states WHERE id=? AND account_id=? AND expires_at>? RETURNING id")
      .bind(params.get("state") || "", ctx.account.id, ctx.at).first();
    if (!state || !params.get("code")) reject(400, "Google connection was not completed");
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, code: params.get("code"),
        redirect_uri: (env.PORTAL_ORIGIN || new URL(request.url).origin) + ROOT + "/drive/callback", grant_type: "authorization_code"
      })
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.refresh_token) reject(400, "Google connection needs to be authorized again");
    await saveIntegration(env, { ...config, refreshToken: tokens.refresh_token });
    await audit(env.PORTAL_DB, ctx, "drive_connected", "integration", ctx.account, null, { connected: true }).run();
    return new Response(null, { status: 303, headers: { Location: "/testing/#content", "Cache-Control": "no-store" } });
  }
  reject(404, "Not found");
}
function validateRelease(data, existing) {
  if (typeof data.version !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,39}$/.test(data.version)) reject(400, "Enter a version");
  if (!Array.isArray(data.notes) || data.notes.length > 100 || data.notes.some(note => !note || typeof note.title !== "string" || typeof note.text !== "string" || note.title.length > 120 || note.text.length > 2000 || (note.summary!==undefined&&(typeof note.summary!=="string"||!note.summary.trim()||note.summary.length>300||/[\r\n]/.test(note.summary))))) reject(400, "Invalid release notes");
  if (!["draft", "published", "withdrawn"].includes(data.status)) reject(400, "Invalid release status");
  const artifacts = data.artifacts || {};
  for (const [kind, item] of Object.entries(artifacts)) {
    if (!["full", "update", "kneeboard", "manifest", "updater"].includes(kind) || !/^[A-Za-z0-9_-]{10,160}$/.test(item.driveId || "") ||
      !Number.isSafeInteger(item.size) || item.size <= 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || "")) reject(400, "Artifact requires a Drive file ID, byte size and SHA-256 checksum");
  }
  if (data.status === "published" && !artifacts.full && !(existing?.status === "published" && !JSON.parse(existing.artifacts_json).full)) reject(400, "A complete full release is required for publication");
  return artifacts;
}
async function requestDownload(request, env, ctx) {
  const db = env.PORTAL_DB;
  const data = await body(request);
  const kind = data.kind;
  if (!["full", "update", "kneeboard", "manifest", "updater"].includes(kind)) reject(400, "Download Failed");
  const modId = data.modId || "raider";
  let mod;
  try { mod = await requireMod(db, ctx.account, modId); }
  catch { await audit(db, ctx, "download_failed", "download", ctx.account, null, { modId, kind }, "Mod assignment unavailable or archived").run(); return response({ error: "Download Failed" }, 403); }
  const release = await db.prepare("SELECT * FROM portal_releases WHERE mod_id=? AND status='published' ORDER BY published_at DESC LIMIT 1").bind(modId).first();
  const artifacts = release ? JSON.parse(release.artifacts_json) : {};
  let reason = !release || !artifacts[kind] ? "Requested release file has not been published" : "";
  const limits = { ...(await settings(db)).limits, ...JSON.parse(mod.limits_json) };
  const assignment = await db.prepare("SELECT * FROM portal_account_mods WHERE account_id=? AND mod_id=?").bind(ctx.account.id, modId).first();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const period = limits.period === "daily" ? day : (limits.period === "total" ? "total" : release?.id);
  const category = kind === "full" ? "full" : (kind === "update" ? "update" : kind);
  const testerLimit = category === "full" ? assignment?.full_limit ?? ctx.account.full_limit ?? limits.full : (category === "update" ? assignment?.update_limit ?? ctx.account.update_limit ?? limits.update : null);
  const ipLimit = category === "full" ? limits.ipFull : (category === "update" ? limits.ipUpdate : null);
  const id = crypto.randomUUID();
  if (!reason) {
    const claim = db.prepare("INSERT INTO portal_downloads(id,account_id,release_id,kind,period,ip,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE (? IS NULL OR (SELECT count(*) FROM portal_downloads WHERE account_id=? AND kind=? AND period=? AND release_id IN (SELECT id FROM portal_releases WHERE mod_id=?))<?) AND (? IS NULL OR (SELECT count(*) FROM portal_downloads WHERE ip=? AND kind=? AND period=? AND release_id IN (SELECT id FROM portal_releases WHERE mod_id=?))<?)")
      .bind(id, ctx.account.id, release.id, kind, period, ctx.ip, ctx.at, new Date(Date.now() + 86400000).toISOString(),
        testerLimit, ctx.account.id, kind, period, modId, testerLimit, ipLimit, ctx.ip, kind, period, modId, ipLimit);
    const results = await db.batch([claim, audit(db, ctx, "download_authorized", "download", ctx.account, null,
      { kind, version: release.version, releaseId: release.id, transferId: id }, "", id)]);
    const result = results[0];
    if (!result.meta.changes) {
      const used = await db.prepare("SELECT count(*) total FROM portal_downloads WHERE account_id=? AND kind=? AND period=? AND release_id IN (SELECT id FROM portal_releases WHERE mod_id=?)").bind(ctx.account.id, kind, period, modId).first();
      reason = testerLimit !== null && used.total >= testerLimit ? "Tester-code download limit reached" : "IP download limit reached";
    }
  }
  if (reason) await audit(db, ctx, "download_failed", "download", ctx.account, null,
    { kind, version: release?.version || null, releaseId: release?.id || null }, reason).run();
  if (reason) return response({ error: "Download Failed" }, 403);
  return response({ url: ROOT + "/downloads/" + id, transferId: id });
}
async function streamDownload(request, env, ctx, id) {
  const db = env.PORTAL_DB;
  const grant = await db.prepare("SELECT d.*,r.mod_id,r.version,r.status,r.artifacts_json FROM portal_downloads d JOIN portal_releases r ON r.id=d.release_id WHERE d.id=? AND d.account_id=?")
    .bind(id, ctx.account.id).first();
  let reason = !grant ? "Transfer authorization not found" : (grant.status !== "published" ? "Release was withdrawn" : (grant.expires_at < ctx.at ? "Transfer authorization expired" : ""));
  if (!reason) { try { await requireMod(db, ctx.account, grant.mod_id); } catch { reason = "Mod assignment removed or mod archived"; } }
  if (reason) {
    await audit(db, ctx, "download_failed", "download", ctx.account, null, { transferId: id }, reason).run();
    return response({ error: "Download Failed" }, 403);
  }
  const item = JSON.parse(grant.artifacts_json)[grant.kind];
  try {
    if(grant.kind==="updater"){const stored=await portalHelper(db,item,request.headers.get("Range"));if(!stored)throw Error('Current updater build is missing from private portal storage');return stored;}
    const headers = { Authorization: "Bearer " + await driveToken(env) };
    const range = request.headers.get("Range");
    if (range && !/^bytes=\d*-\d*$/.test(range)) reject(400, "Invalid range");
    if (range) headers.Range = range;
    const upstream = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(item.driveId) + "?alt=media", { headers });
    if (![200, 206].includes(upstream.status)) throw new Error("Drive returned HTTP " + upstream.status);
    const output = new Headers({
      "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store", "Accept-Ranges": "bytes",
      "Content-Disposition": 'attachment; filename="TPG-Mod-' + grant.version.replace(/[^A-Za-z0-9._-]/g, "_") + "-" + grant.kind + (grant.kind === "manifest" ? '.json"' : grant.kind === "updater" ? '.exe"' : '.zip"'),
      "X-Content-Type-Options": "nosniff"
    });
    for (const name of ["Content-Length", "Content-Range"]) if (upstream.headers.has(name)) output.set(name, upstream.headers.get(name));
    return new Response(upstream.body, { status: upstream.status, headers: output });
  } catch (error) {
    await audit(db, ctx, "download_failed", "download", ctx.account, null, { transferId: id, version: grant.version }, error.message).run();
    return response({ error: "Download Failed" }, 502);
  }
}
export async function handlePortal(request, env) {
  try {
    if (!env.PORTAL_DB || !env.PORTAL_PEPPER) return response({ error: "Portal temporarily unavailable" }, 503);
    checkOrigin(request, env);
    const url = new URL(request.url);
    const path = url.pathname.slice(ROOT.length).replace(/\/$/, "") || "/";
    if (path === "/login" && request.method === "POST") return await login(request, env);
    const companionDeps={response,reject,body,randomToken,keyedHash,requireMod,audit,context,requestDownload,streamDownload};
    if(path.startsWith('/companion/agent/'))return await companionRoute(request,env,null,path,companionDeps);
    const ctx = await authenticate(request, env);
    const db = env.PORTAL_DB;
    enforceAccess(ctx,path,request.method,reject);
    if(path==='/admin/manual-uploads')return await manualUploadRoute(request,env,ctx,{response,reject,body,requireMod,driveToken,audit,integration,encryptedConfig,decryptConfig});
    if(['/manuals/info','/manuals/download','/admin/manuals'].includes(path))return await manualRoute(request,env,ctx,path,{response,reject,body,requireMod,driveToken,audit,integration});
    if(path==='/alerts'||path.startsWith('/alerts/')||path==='/admin/alerts'||path.startsWith('/admin/alerts/'))return await alertRoute(request,env,ctx,path,{response,reject,body,requireMod});
    if(path.startsWith('/companion/'))return await companionRoute(request,env,ctx,path,companionDeps);
    if (path === "/me" && request.method === "GET") return response({ account: safeAccount(ctx.account), csrf: ctx.session.csrf });
    if (path === "/mods" && request.method === "GET") {
      const mods = await assignedMods(db, ctx.account);
      return response({ mods: mods.map(m => ({ id: m.id, name: m.name, description: m.description, status: m.status })) });
    }
    if (path === "/logout" && request.method === "POST") {
      await db.batch([db.prepare("DELETE FROM portal_sessions WHERE hash=?").bind(ctx.session.hash),
        audit(db, ctx, "logout", "session", ctx.account, { status: "Signed in" }, { status: "Signed out" })]);
      return response({ ok: true }, 200, { "Set-Cookie": COOKIE + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0" });
    }
    if (path === "/portal" && request.method === "GET") {
      const mod = await requireMod(db, ctx.account, url.searchParams.get("mod") || "raider");
      const releases = await db.prepare("SELECT * FROM portal_releases WHERE mod_id=? AND status='published' ORDER BY published_at DESC").bind(mod.id).all();
      const config = await settings(db, mod);
      const {limits,...notices}=config;
      return response({ mod: { id: mod.id, name: mod.name }, releases: releases.results.map(publicRelease), ...notices });
    }
    if (path === "/downloads/request" && request.method === "POST") return await requestDownload(request, env, ctx);
    if (path === "/updater/report" && request.method === "POST") {
      const data = await body(request);
      await requireMod(db, ctx.account, data.modId);
      if (!["version_checked", "files_checked", "update_completed", "update_failed"].includes(data.stage) || [data.installedVersion, data.latestVersion].some(v => typeof v !== "string" || v.length > 80) || (data.changedCount !== undefined && (!Number.isInteger(data.changedCount) || data.changedCount < 0 || data.changedCount > 20000))) reject(400, "Invalid updater report");
      await audit(db, ctx, "updater_" + data.stage, "download", ctx.account, null, { modId: data.modId, installedVersion: data.installedVersion, latestVersion: data.latestVersion, changedCount: data.changedCount ?? null, source: "Tester browser report" }, typeof data.detail === "string" ? data.detail.slice(0, 300) : "").run();
      return response({ ok: true });
    }
    if (/^\/downloads\/[a-f0-9-]+$/.test(path) && request.method === "GET") return await streamDownload(request, env, ctx, path.split("/").pop());
    if (ctx.account.role !== "admin") reject(403, "Request rejected");
    if(path.startsWith('/admin/issues'))return await issueRoute(request,env,ctx,path,{response,reject,body});
    if (path === "/admin/login-limits" && request.method === "GET") {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const result = await db.prepare("WITH known AS (SELECT h.ip,json_group_array(DISTINCT COALESCE(a.name,h.actor_name)) users FROM portal_audit h LEFT JOIN portal_accounts a ON a.id=h.actor_id WHERE h.action='login_succeeded' AND h.actor_id IS NOT NULL GROUP BY h.ip) SELECT g.*,COALESCE(known.users,'[]') known_users FROM portal_login_guards g LEFT JOIN known ON known.ip=g.ip WHERE instr(g.ip,?)>0 ORDER BY g.updated_at DESC LIMIT 100").bind((url.searchParams.get("ip") || "").slice(0, 60)).all();
      return response({ records: result.results.map(row => ({ ip: row.ip, users:JSON.parse(row.known_users||'[]').filter(Boolean).sort((a,b)=>a.localeCompare(b)), hourFailures: row.hour_expires > ctx.at ? row.hour_failures : 0, dayFailures: row.day === day ? row.day_failures : 0, hourResetsAt: row.hour_expires, day: row.day, updatedAt: row.updated_at })) });
    }
    if (path === "/admin/login-limits/reset" && request.method === "POST") {
      const data = await body(request);
      if (typeof data.ip !== "string" || data.ip.length > 60 || !["hour", "day", "all"].includes(data.period)) reject(400, "Invalid login-limit reset");
      const before = await db.prepare("SELECT * FROM portal_login_guards WHERE ip=?").bind(data.ip).first();
      if (!before) reject(404, "IP address not found");
      const fields = data.period === "hour" ? "hour_failures=0" : data.period === "day" ? "day_failures=0" : "hour_failures=0,day_failures=0";
      await db.batch([db.prepare("UPDATE portal_login_guards SET " + fields + ",updated_at=? WHERE ip=?").bind(ctx.at, data.ip),
        audit(db, ctx, "login_limits_reset", "session", ctx.account, { ip: before.ip, hourlyFailures: before.hour_failures, dailyFailures: before.day_failures }, { ip: data.ip, reset: data.period }, "Administrator reset login limits early")]);
      return response({ ok: true });
    }
    if (path === "/admin/mods" && request.method === "GET") return response({ mods: await assignedMods(db, ctx.account) });
    if (path === "/admin/mods" && request.method === "POST") {
      const data = await body(request);
      if (typeof data.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(data.id) || typeof data.name !== "string" || !data.name.trim() || data.name.length > 100 || typeof data.description !== "string" || data.description.length > 1000 || !["active", "archived"].includes(data.status)) reject(400, "Invalid mod details");
      const existing = await db.prepare("SELECT * FROM portal_mods WHERE id=?").bind(data.id).first();
      const limits = Object.fromEntries(["full", "update", "ipFull", "ipUpdate"].filter(k => data.limits?.[k] !== null && data.limits?.[k] !== undefined).map(k => [k, limit(data.limits[k])]));
      if(accountRole(ctx.account)!=='owner'&&JSON.stringify(limits)!==JSON.stringify(JSON.parse(existing?.limits_json||'{}')))reject(403,'Only the Owner can change shared download limits');
      const next = { id: data.id, name: data.name, description: data.description, status: data.status, limits };
      await db.batch([
        db.prepare("INSERT INTO portal_mods(id,name,description,status,limits_json) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,status=excluded.status,limits_json=excluded.limits_json").bind(data.id, data.name, data.description, data.status, JSON.stringify(limits)),
        audit(db, ctx, existing ? "mod_updated" : "mod_created", "mod", next, existing, next)
      ]);
      return response({ ok: true });
    }
    if (path === "/admin/code" && request.method === "POST") {
      const data = await body(request);
      const currentHash = validCode(data.currentCode) ? await keyedHash(env.PORTAL_PEPPER, "code:" + data.currentCode) : "";
      if (currentHash !== ctx.account.code_hash) {
        await audit(db, ctx, "admin_code_change_failed", "account", ctx.account, null, null, "Current code was incorrect").run();
        reject(403, "Current code is incorrect");
      }
      if (!validCode(data.newCode)) reject(400, "Code must contain 12–128 printable characters, with no spaces");
      const nextHash = await keyedHash(env.PORTAL_PEPPER, "code:" + data.newCode);
      if (nextHash === currentHash) reject(400, "Choose a different code");
      try {
        await db.batch([
          db.prepare("UPDATE portal_accounts SET code_hash=?,auth_version=auth_version+1,updated_at=? WHERE id=?").bind(nextHash, ctx.at, ctx.account.id),
          db.prepare("DELETE FROM portal_sessions WHERE account_id=?").bind(ctx.account.id),
          audit(db, ctx, "admin_code_changed", "account", ctx.account, null, { codeChanged: true }),
          audit(db, ctx, "sessions_revoked", "session", ctx.account, null, null, "Administrator changed their code")
        ]);
      } catch (error) {
        if (/UNIQUE constraint/i.test(error.message)) reject(409, "Code is already assigned");
        throw error;
      }
      return response({ ok: true, signedOut: true }, 200, { "Set-Cookie": COOKIE + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0" });
    }
    if (path.startsWith("/drive/")) return await driveRoute(request, env, ctx, path);
    if (path === "/admin/accounts" && request.method === "GET") {
      const accounts = await db.prepare("SELECT * FROM portal_accounts ORDER BY role,name").all();
      const assignments = (await db.prepare("SELECT * FROM portal_account_mods").all()).results;
      return response({ accounts: accounts.results.map(a => ({ ...safeAccount(a), assignments: assignments.filter(m => m.account_id === a.id).map(m => ({ modId: m.mod_id, fullLimit: m.full_limit, updateLimit: m.update_limit })) })) });
    }
    if (path === "/admin/accounts" && request.method === "POST") return await manageAccount(request, env, ctx);
    if (/^\/admin\/accounts\/[a-f0-9-]+$/.test(path) && request.method === "PUT") return await manageAccount(request, env, ctx, path.split("/").pop());
    if (path === "/admin/history" && request.method === "GET") return await history(url, db,ctx);
    if(path==='/admin/notice-order'&&request.method==='PUT'){
      const mod=await requireMod(db,ctx.account,url.searchParams.get('mod')||'raider'),data=await body(request);
      if(!['testing','dev'].includes(data.kind)||!Array.isArray(data.ids)||data.ids.some(id=>typeof id!=='string')||new Set(data.ids).size!==data.ids.length)reject(400,'Invalid section order');
      const config=await readNotices(db,mod),cards=data.kind==='testing'?config.testingSections:config.devSections;
      if(cards.length!==data.ids.length||cards.some(c=>!data.ids.includes(c.id)))reject(409,'Sections changed. Refresh before reordering.');
      await db.batch([db.prepare('INSERT INTO portal_notice_order(mod_id,kind,ids_json) VALUES(?,?,?) ON CONFLICT(mod_id,kind) DO UPDATE SET ids_json=excluded.ids_json').bind(mod.id,data.kind,JSON.stringify(data.ids)),audit(db,ctx,'priority_reordered','settings',ctx.account,{modId:mod.id,kind:data.kind,ids:cards.map(c=>c.id)},{modId:mod.id,kind:data.kind,ids:data.ids})]);
      return response({ok:true});
    }
    const cardRoute=path.match(/^\/admin\/notice-cards(?:\/([a-z0-9-]+))?$/);
    if(cardRoute&&['POST','PUT','DELETE'].includes(request.method)){
      const mod=await requireMod(db,ctx.account,url.searchParams.get('mod')||'raider'),id=cardRoute[1];
      if((!id&&request.method!=='POST')||(id&&request.method==='POST'))reject(404,'Section not found');
      const config=await readNotices(db,mod),current=id?[...config.testingSections,...config.devSections].find(c=>c.id===id):null;
      if(id&&!current)reject(404,'Section not found');
      const deleted=request.method==='DELETE',data=deleted?{}:await body(request,64000),kind=current?.kind||data.kind;
      if(!['testing','dev'].includes(kind))reject(400,'Choose testing or development');
      let next=null;if(!deleted){try{next=cleanNotice(data,'card');}catch(error){reject(400,error.message);}}
      const cardId=id||crypto.randomUUID(),primary=['testing-main','dev-main'].includes(cardId),statements=[];
      if(primary){
        statements.push(deleted?db.prepare('DELETE FROM portal_notices WHERE mod_id=? AND kind=?').bind(mod.id,kind):noticeWrite(db,mod.id,kind,next));
        if(kind==='testing')statements.push(db.prepare('UPDATE portal_mods SET priority_title=?,priority_text=? WHERE id=?').bind(next?.title||'',next?.text||'',mod.id));
      }else if(deleted)statements.push(db.prepare('DELETE FROM portal_notice_cards WHERE id=? AND mod_id=?').bind(cardId,mod.id));
      else if(id)statements.push(db.prepare('UPDATE portal_notice_cards SET title=?,body_text=?,title_color=?,title_bullet=?,document_json=?,updated_at=? WHERE id=? AND mod_id=?').bind(next.title,next.text,next.titleColor,next.titleBullet,JSON.stringify(next.document),new Date().toISOString(),cardId,mod.id));
      else{const at=new Date().toISOString();statements.push(db.prepare('INSERT INTO portal_notice_cards(id,mod_id,kind,title,body_text,title_color,title_bullet,document_json,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,COALESCE((SELECT MAX(sort_order)+1 FROM portal_notice_cards WHERE mod_id=? AND kind=?),0),?,?)').bind(cardId,mod.id,kind,next.title,next.text,next.titleColor,next.titleBullet,JSON.stringify(next.document),mod.id,kind,at,at));}
      const action=(kind==='testing'?'priority_':'dev_priority_')+(deleted?'deleted':id?'updated':'created');
      statements.push(audit(db,ctx,action,'settings',ctx.account,{modId:mod.id,sectionId:cardId,...current},{modId:mod.id,sectionId:cardId,...next}));await db.batch(statements);
      return response(deleted?{ok:true}:{card:{id:cardId,kind,...next}});
    }
    if(['/admin/priority','/admin/dev-priorities'].includes(path)&&['PUT','DELETE'].includes(request.method)){
      const mod=await requireMod(db,ctx.account,url.searchParams.get('mod')||'raider');
      const kind=path==='/admin/priority'?'testing':'dev',config=await readNotices(db,mod);
      const current=kind==='testing'?{title:config.priorityTitle,text:config.priorityText,titleColor:config.priorityTitleColor,titleBullet:config.priorityTitleBullet,document:config.priorityDocument}:config.devPriorities;
      const deleted=request.method==='DELETE';let next=null;
      if(!deleted){try{next=cleanNotice(await body(request,64000),kind);}catch(error){reject(400,error.message);}}
      const statements=[deleted?db.prepare('DELETE FROM portal_notices WHERE mod_id=? AND kind=?').bind(mod.id,kind):noticeWrite(db,mod.id,kind,next)];
      if(kind==='testing')statements.push(db.prepare('UPDATE portal_mods SET priority_title=?,priority_text=? WHERE id=?').bind(next?.title||'',next?.text||'',mod.id));
      const action=(kind==='testing'?'priority_':'dev_priority_')+(deleted?'deleted':current?.title||current?.text?'updated':'created');
      statements.push(audit(db,ctx,action,'settings',ctx.account,{modId:mod.id,...current},{modId:mod.id,...next}));
      await db.batch(statements);
      return response(kind==='testing'?{priorityTitle:next?.title||'',priorityText:next?.text||'',priorityTitleColor:next?.titleColor||'',priorityTitleBullet:next?.titleBullet||'',priorityDocument:next?.document||null}:next||{deleted:true});
    }
    if (path === "/admin/settings" && request.method === "GET") return response(await settings(db, await requireMod(db, ctx.account, url.searchParams.get("mod") || "raider")));
    if (path === "/admin/settings" && request.method === "PUT") {
      const data = await body(request);
      const mod = await requireMod(db, ctx.account, url.searchParams.get("mod") || "raider");
      const current = await settings(db, mod);
      const limits = { full: limit(data.limits?.full), update: limit(data.limits?.update), ipFull: limit(data.limits?.ipFull), ipUpdate: limit(data.limits?.ipUpdate), period: data.limits?.period };
      if (!["release", "daily", "total"].includes(limits.period)) reject(400, "Invalid counting period");
      data.priorityTitle ??= current.priorityTitle;data.priorityText ??= current.priorityText;
      if (typeof data.priorityTitle !== "string" || data.priorityTitle.length > 160 || typeof data.priorityText !== "string" || data.priorityText.length > 6000) reject(400, "Invalid Priority Testing content");
      const next = { limits, priorityTitle: data.priorityTitle, priorityText: data.priorityText };
      await db.batch([db.prepare("UPDATE portal_settings SET limits_json=? WHERE id=1").bind(JSON.stringify(limits)),
        db.prepare("UPDATE portal_mods SET priority_title=?,priority_text=? WHERE id=?").bind(data.priorityTitle, data.priorityText, mod.id),
        audit(db, ctx, "settings_updated", "settings", ctx.account, { modId: mod.id, ...current }, { modId: mod.id, ...next })]);
      return response(next);
    }
    if (path === "/admin/releases" && request.method === "GET") {
      const mod = await requireMod(db, ctx.account, url.searchParams.get("mod") || "raider");
      const releases = await db.prepare("SELECT * FROM portal_releases WHERE mod_id=? ORDER BY created_at DESC").bind(mod.id).all();
      return response({ releases: releases.results });
    }
    if (path === "/admin/releases" && request.method === "POST") {
      const data = await body(request);
      const mod = await requireMod(db, ctx.account, data.modId || "raider");
      const existing = data.id ? await db.prepare("SELECT * FROM portal_releases WHERE id=?").bind(data.id).first() : null;
      const artifacts = validateRelease(data, existing);
      if(accountRole(ctx.account)!=='owner'&&JSON.stringify(Object.entries(artifacts).map(([k,v])=>[k,v.driveId,v.size,v.sha256]).sort(([a],[b])=>a.localeCompare(b)))!==JSON.stringify(Object.entries(JSON.parse(existing?.artifacts_json||'{}')).map(([k,v])=>[k,v.driveId,v.size,v.sha256]).sort(([a],[b])=>a.localeCompare(b))))reject(403,'Only the Owner can change release file configuration');
      if (data.id && !existing) reject(404, "Release not found");
      if (existing && existing.mod_id !== mod.id) reject(400, "Release belongs to a different mod");
      const oldFiles=JSON.parse(existing?.artifacts_json||'{}');
      for(const [kind,file] of Object.entries(artifacts)){const old=oldFiles[kind],same=old&&old.driveId===file.driveId&&old.sha256===file.sha256&&old.size===file.size;file.updatedAt=same?(old.updatedAt||existing.published_at||ctx.at):ctx.at;}
      const id = existing?.id || crypto.randomUUID();
      const publishedAt = data.status === "published" ? existing?.published_at || ctx.at : existing?.published_at || null;
      await db.batch([
        db.prepare("INSERT INTO portal_releases(id,mod_id,version,variant,status,notes_json,artifacts_json,created_at,published_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,variant=excluded.variant,status=excluded.status,notes_json=excluded.notes_json,artifacts_json=excluded.artifacts_json,published_at=excluded.published_at")
          .bind(id, mod.id, data.version, String(data.variant || "Standard").slice(0, 60), data.status, JSON.stringify(data.notes), JSON.stringify(artifacts), existing?.created_at || ctx.at, publishedAt),
        audit(db, ctx, "release_" + data.status, "release", ctx.account,
          existing ? { id, modId: mod.id, version: existing.version, status: existing.status } : null, { id, modId: mod.id, version: data.version, status: data.status })
      ]);
      return response({ ok: true, id });
    }
    reject(404, "Not found");
  } catch (error) {
    if (error.status) return response({ error: error.message }, error.status);
    console.error("Portal request failed", error.message);
    return response({ error: "Request failed" }, 500);
  }
}
