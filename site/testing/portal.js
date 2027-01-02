import {modArt} from './mod-art.js';
import {renderManualDownload,mountManualAdmin} from './manuals.js';
import {renderAlerts,mountAlertAdmin} from './alerts.js';
import {downloadReport} from './report-export.js';
import {mountIssues} from './issues.js';
import {altayHelp} from './altay-help.js';
import {companionHelp,showHelpTopic,wireHelpTopics} from './companion-help.js';
import { mountCompanion } from './companion.js';
import { mountKneeboards } from './kneeboards.js';
import { releaseNotesHTML,noteEditorHTML } from './release-notes.js';
import {documentHTML,plainDocument,titleMarkerHTML,titleHTML} from './priority-content.js';
import {mountPriorityEditor} from './priority-editor.js';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
let account, csrf, portal, config, accounts = [], releases = [], historyOffset = 0, historyTotal = 0;
let mods = [], adminMods = [], modId = "raider";
const isAdmin=()=>['owner','admin'].includes(account?.role);
const isOwner=()=>account?.role==='owner';
const roleLabel=role=>({owner:'Owner',admin:'Admin',tester:'Tester',viewer:'View only'}[role]||role);
let updaterUI;
let issuesUI;
let pendingNotice;
let displayedHistoryParams='';
const modPath = path => path + "?mod=" + encodeURIComponent(modId);
async function refreshMods() {
  mods = (await api("/mods")).mods;
  if (!mods.some(m => m.id === modId)) modId = mods[0]?.id || "";
  $("#mod-switcher").innerHTML = mods.map(m => '<option value="' + text(m.id) + '">' + text(m.name) + (m.status === "archived" ? " · Archived" : "") + '</option>').join("");
  $("#mod-switcher").value = modId; $("#mod-switcher").disabled = !mods.length;
  $("#content-mod-switcher").innerHTML=$("#mod-switcher").innerHTML;$("#content-mod-switcher").value=modId;$("#content-mod-switcher").disabled=!mods.length;
  $("#mod-description").textContent = mods.find(m => m.id === modId)?.description || (mods.length ? "" : "No mods are currently assigned. Contact TPG for access.");
}
const text = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eastern = value => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "medium" }).format(new Date(value)) + " Eastern";
const releaseDate = value => value && Number.isFinite(Date.parse(value)) ? " · " + new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York",month:"short",day:"numeric",year:"numeric"}).format(new Date(value)) : "";
const number = value => value === "" ? null : Number(value);
function message(value, error = false) {
  $("#page-message").hidden = !value;
  $("#page-message").textContent = value;
  $("#page-message").classList.toggle("error", error);
}
async function api(path, options = {}) {
  const method = options.method || "GET";
  const res = await fetch("/testing/api" + path, {
    method, credentials: "same-origin", headers: { "Content-Type": options.raw ? "application/pdf" : "application/json", ...(method !== "GET" ? { "X-Portal-CSRF": csrf || "" } : {}) },
    ...(options.body === undefined ? {} : { body: options.raw ? options.body : JSON.stringify(options.body) })
  });
  const value = await res.json().catch(() => ({ error: "Request failed" }));
  if (!res.ok) {
    if (res.status === 401 && path !== "/login") showLogin();
    throw new Error(value.error || "Request failed");
  }
  return value;
}
function showLogin() {
  issuesUI?.dispose();issuesUI=null;
  document.body.classList.remove('is-admin','is-owner','is-viewer');
  account = null; csrf = null;
  $$("[data-signed],[data-admin],[data-view]").forEach(e => { e.hidden = true; });
  $("#login-view").hidden = false; $("[data-account]").textContent = "";
  $("#login-code").value = ""; $("#modal").close();
}
function signedIn(value) {
  account = value.account; csrf = value.csrf;
  document.body.classList.toggle('is-admin',isAdmin());document.body.classList.toggle('is-owner',isOwner());document.body.classList.toggle('is-viewer',account.role==='viewer');
  $("#login-view").hidden = true;
  $$("[data-signed]").forEach(e => { e.hidden = false; });
  $$("[data-admin]").forEach(e => { e.hidden = !isAdmin(); });
  $("[data-account]").textContent = account.name+" · "+roleLabel(account.role);
  $("#welcome-name").textContent = account.name;
}
function dialog(title, html) {
  $("#modal-title").textContent = title; $("#modal-body").innerHTML = html;
  if (!$("#modal").open) $("#modal").showModal();
}
function close() { if (!updaterUI?.busy) { updaterUI?.dispose?.();$("#modal").close(); updaterUI = null; } }
async function loadPortal() {
  $('#portal-alerts').replaceChildren();$('#portal-alerts').hidden=true;
  if (!modId) { $("#portal-view .portal-layout").hidden = true; return; }
  $("#portal-view .portal-layout").hidden = false;
  $("#portal-view .stack").hidden = false;
  portal = await api(modPath("/portal"));
  $("#mod-name").textContent = portal.mod.name;
  const altay = modId === "altay",beam=modId==='beam',pershing=modId==='pershing';
  const artwork=modArt(modId);$("#mod-art").hidden=!artwork;
  $("#mod-art").classList.toggle('hero-art-tall',!!artwork?.tall);
  if(artwork){$("#mod-art").src=artwork.src;$("#mod-art").alt=artwork.alt;}
  $(".gallery-card").hidden = modId !== "raider";
  $("#download-akkor").hidden = !altay;
  $("#portal-help").hidden = !["raider","altay"].includes(modId);
  $("#open-updater").textContent = altay ? "Start Altay Update" : beam ? "Start TPG Beam Update" : pershing ? "Start Pershing II Update" : "Start Raider Update";
  $("#open-kneeboards strong").textContent = altay ? "AKKOR script updates" : beam ? "Beam hook updates" : pershing ? "Pershing II hook updates" : "Kneeboard tools";
  $("#open-kneeboards span").textContent = altay ? "Automatic AKKOR checks and updates coming later" : beam ? "Automatic Beam hook checks and updates coming later" : pershing ? "Both hooks are included in the full mod download" : "Compare, add, replace or download pages";
  const latest = portal.releases[0];
  const kbUpdated=$('#kneeboard-updated'),kbDate=latest?.files.kneeboard?(latest.files.kneeboard.updatedAt||latest.publishedAt):null;kbUpdated.hidden=modId!=='raider'||!kbDate;kbUpdated.textContent=kbDate?'Last updated · '+new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(kbDate)):'';
  $("#latest-version").textContent = latest ? "Latest version " + latest.version + releaseDate(latest.publishedAt) : "Release files are being prepared.";
  $("#release-status").textContent = latest ? "Latest release · " + latest.version + releaseDate(latest.publishedAt) : "Release pending";
  $("#variant").textContent = latest?.variant || "Standard";
  $("#download-meta").textContent = latest?.files.full ? "Full ZIP · " + (latest.files.full.size / 1073741824).toFixed(2) + " GB · Manual installation" : "Downloads will be available when a release is published.";
  $("#notes-version").textContent = latest ? "Version " + latest.version : "";
  $("#latest-notes").innerHTML = releaseNotesHTML(latest?[latest]:[],false);
  $("#notes-empty").hidden = !!latest?.notes.length;
  $$("[data-download]").forEach(button => { button.disabled = account.role==='viewer'||!latest?.available[button.dataset.download]; });
  $("#open-kneeboards").disabled = account.role==='viewer'||modId!=='raider' ? true : !latest?.available.kneeboard || !latest?.available.manifest;
  const helperAvailable = account.role!=='viewer'&&modId === "raider" && !!(latest?.available.manifest && latest?.available.update && latest?.available.updater);
  $("#open-updater").disabled = !helperAvailable;
  $("#updater-availability").textContent = helperAvailable ? "Check and install only the files needed." : (altay ? "Automatic Altay updates are coming later. Use Download full mod for manual installation." : beam ? "Automatic TPG Beam updates are coming later. Use Download full mod for manual installation." : pershing ? "Automatic Pershing II updates are not available. Use Download full mod for manual installation." : "Automatic updates are temporarily unavailable. Use Download full mod for manual installation.");
  $("#installed-status").textContent = "Installed version has not been checked." + (helperAvailable ? " Click Start Raider Update below to check your current version." : "");
  renderPriority('priority',noticeCards(portal,'testing'),'testing');
  renderPriority('dev',noticeCards(portal,'dev'),'dev');
  await renderAlerts($('#portal-alerts'),{api,modId,readOnly:account.role==='viewer'});
  if(account.role==='viewer'){const manual=$('#download-manual');manual.removeAttribute('href');manual.setAttribute('aria-disabled','true');manual.querySelector('span').textContent='Downloads unavailable with view-only access';$$('[data-download]').forEach(b=>b.disabled=true);$('#open-updater').disabled=true;$('#open-kneeboards').disabled=true;$('#portal-help').hidden=true;$('.gallery-card').hidden=true;$('#updater-availability').textContent='View-only access. Downloads and updater tools are unavailable.';}else await renderManualDownload($('#download-manual'),{api,modId});
}
function noticeCards(value,kind){
  if(kind==='testing')return value.testingSections??(value.priorityTitle||value.priorityText?[{id:'testing-main',kind,title:value.priorityTitle,text:value.priorityText,titleColor:value.priorityTitleColor,titleBullet:value.priorityTitleBullet,document:value.priorityDocument}]:[]);
  return value.devSections??(value.devPriorities?[{id:'dev-main',kind,...value.devPriorities}]:[]);
}
function noticeTitle(card){return '<h3 class="notice-title '+(card.titleColor?'text-color-'+card.titleColor:'')+'">'+titleMarkerHTML(card.titleBullet)+'<span>'+titleHTML(card.title||'Untitled section')+'</span></h3>';}
function renderPriority(prefix,cards,kind){
  $('#'+prefix+'-section').hidden=!cards.length&&!isAdmin();
  $('#'+prefix+'-cards').innerHTML=cards.map(card=>'<article class="panel priority-column '+(kind==='dev'?'dev-column':'')+'" data-notice-card="'+text(card.id)+'">'+noticeTitle(card)+'<div class="rich-content">'+documentHTML(card.document??plainDocument(card.text||''))+'</div>'+(isAdmin()?'<a class="textbtn" href="#content" data-open-notice="'+kind+'" data-notice-id="'+text(card.id)+'">Edit section</a>':'')+'</article>').join('')||(isAdmin()?'<p class="small">No sections posted yet.</p>':'');
}
function renderNoticeAdmin(prefix,kind){
  const cards=noticeCards(config,kind);$('#'+prefix+'-admin-status').textContent=cards.length+' section'+(cards.length===1?'':'s')+' shown on this mod’s tester page.';
  $('#'+prefix+'-form').hidden=true;
  $('#'+prefix+'-admin-list').innerHTML=cards.map(card=>'<article class="notice-admin-row" data-order-id="'+text(card.id)+'"><button type="button" class="notice-drag-handle" draggable="true" aria-label="Drag to reorder section" title="Drag to reorder">⠿</button><div>'+noticeTitle(card)+'<div class="rich-content notice-summary">'+documentHTML(card.document??plainDocument(card.text||''))+'</div></div><div class="row"><button class="textbtn" data-edit-notice="'+kind+'" data-notice-id="'+text(card.id)+'">Edit section</button><button class="textbtn" data-remove-notice="'+kind+'" data-notice-id="'+text(card.id)+'">Remove section</button></div></article>').join('');
  const list=$('#'+prefix+'-admin-list');let dragging;
  list.ondragstart=event=>{const handle=event.target.closest('.notice-drag-handle');if(!handle)return;dragging=handle.closest('[data-order-id]');event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',dragging.dataset.orderId);dragging.classList.add('dragging');};
  list.ondragover=event=>{if(!dragging)return;event.preventDefault();event.dataTransfer.dropEffect='move';const target=event.target.closest('[data-order-id]');list.querySelectorAll('.drop-target').forEach(e=>e.classList.remove('drop-target'));if(target&&target!==dragging)target.classList.add('drop-target');};
  list.ondrop=async event=>{if(!dragging)return;event.preventDefault();const target=event.target.closest('[data-order-id]'),source=dragging;dragging=null;list.querySelectorAll('.dragging,.drop-target').forEach(e=>e.classList.remove('dragging','drop-target'));if(!target||target===source)return;
    const ids=cards.map(c=>c.id),from=ids.indexOf(source.dataset.orderId),to=ids.indexOf(target.dataset.orderId);ids.splice(from,1);ids.splice(to,0,source.dataset.orderId);
    list.classList.add('order-saving');try{await api(modPath('/admin/notice-order'),{method:'PUT',body:{kind,ids}});await navigate();message('Section order saved.');}catch(error){message(error.message,true);}finally{list.classList.remove('order-saving');}
  };
  list.ondragend=()=>{dragging=null;list.querySelectorAll('.dragging,.drop-target').forEach(e=>e.classList.remove('dragging','drop-target'));};
}
async function navigate() {
  if (!account) return;
  message("");
  const page = location.hash.slice(1) || "portal";
  if(page!=='issues'&&issuesUI){if(!issuesUI.canLeave()){location.hash='issues';return;}issuesUI.dispose();issuesUI=null;}
  $('#main').classList.toggle('portal-wide',page==='portal');
  $('#main').classList.toggle('issues-wide',page==='issues');
  $('.mod-bar').hidden=['issues','content'].includes(page);
  const allowed = ["portal", ...(isAdmin() ? ["testers", "mods", "settings", "content", "issues", "history", ...(isOwner()?["integration"]:[])] : [])];
  if (!allowed.includes(page)) { location.hash = "portal"; return; }
  $$("[data-view]").forEach(e => { e.hidden = e.id !== page + "-view"; });
  $$(".toplinks a").forEach(e => {
    if (e.hash === "#" + page) e.setAttribute("aria-current", "page"); else e.removeAttribute("aria-current");
  });
  try {
    await refreshMods();
    if (page === "mods") {
      adminMods = (await api("/admin/mods")).mods;
      $("#mod-list").innerHTML = adminMods.map(m => '<article class="panel padded"><div class="row spread"><div><h2>' + text(m.name) + '</h2><span class="tag">' + text(m.status) + '</span><p>' + text(m.description) + '</p></div><button class="btn" data-edit-mod="' + text(m.id) + '">Manage mod</button></div></article>').join("");
    }
    if (page === "issues") {if(!issuesUI)issuesUI=mountIssues($("#issues-view"),{api,account});else await issuesUI.refresh();}
    if (page === "portal") await loadPortal();
    if (page === "testers") { accounts = (await api("/admin/accounts")).accounts; renderTesters(); }
    if (page === "settings" || page === "content") {
      if (page === "settings"&&isOwner()) await loadLoginLimits();
      config = await api(modPath("/admin/settings"));
      for (const key of ["full", "update", "ipFull", "ipUpdate", "period"]) $("#setting-" + key).value = config.limits[key] ?? "";
      if (page === "content") {
        await mountAlertAdmin($('#alerts-admin'),{api,message});
        await mountManualAdmin($('#manual-admin'),{api,modId,message});
        renderNoticeAdmin('priority','testing');renderNoticeAdmin('dev','dev');
        releases = (await api(modPath("/admin/releases"))).releases;
        $("#release-list").innerHTML = releases.map(r => '<article class="panel padded"><div class="row spread"><div><h2>' + text(r.version) + '</h2><span class="tag">' + text(r.status) + '</span></div><button class="btn" data-edit-release="' + r.id + '">Edit release</button></div></article>').join("") || '<p class="notice">No releases have been created.</p>';
        if(pendingNotice){const next=pendingNotice;pendingNotice=null;openPriorityEditor(next.kind,next.id);}
      }
    }
    if (page === "history") await loadHistory();
    if (page === "integration") {
      const drive = await api("/drive/status");
      $("#drive-status").textContent = drive.connected ? "Google Drive connected" + (drive.serviceEmail ? " · " + drive.serviceEmail : "") : (drive.configured ? "OAuth settings saved. Authorization required." : "Google Drive connection is not configured.");
      $("#drive-redirect").textContent = "Authorized redirect URI · " + drive.redirectUri;
      $("#connect-drive").disabled = !drive.uploadConfigured;
      $("#drive-redirect").hidden = false;$("#drive-upload-status").textContent=drive.uploadConnected?"PDF uploads connected":"PDF uploads need a one-time Google connection.";
    }
  } catch (error) { message(error.message, true); }
}
function generateCode(length = 16) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  while (value.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 248 && value.length < length) value += alphabet[byte % 62];
    }
  }
  return value;
}
function editMod(id) {
  const mod = adminMods.find(m => m.id === id), limits = JSON.parse(mod?.limits_json || "{}");
  dialog(mod ? "Manage " + mod.name : "Create mod", '<form id="mod-form"><label class="field">Mod name<input id="edit-mod-name" required maxlength="100" value="' + text(mod?.name || "") + '"></label><label class="field">Mod ID<input id="edit-mod-id" required maxlength="60" pattern="[a-z0-9][a-z0-9-]{0,59}" value="' + text(mod?.id || "") + '" ' + (mod ? 'readonly' : '') + '></label><p class="small">A permanent ID using lowercase letters, numbers and hyphens.</p><label class="field">Description<textarea id="edit-mod-description" maxlength="1000">' + text(mod?.description || "") + '</textarea></label><label class="field">Availability<select id="edit-mod-status"><option value="active">Active</option><option value="archived">Archived</option></select></label><p class="small">Archiving hides the mod from testers and blocks existing download authorizations. Restore it by selecting Active.</p><fieldset><legend>Mod download limits</legend><p class="small">Blank uses the general Settings defaults.</p><div class="split">' + [["full","Full downloads per tester"],["update","Updates per tester"],["ipFull","Full downloads per IP"],["ipUpdate","Updates per IP"]].map(([key,label]) => '<label class="field">' + label + '<input id="mod-limit-' + key + '" type="number" min="0" max="100000" value="' + (limits[key] ?? '') + '"></label>').join('') + '</div></fieldset><div class="form-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save mod</button></div><p class="form-error" role="alert"></p></form>');
  $("#edit-mod-status").value = mod?.status || "active";
  if(!isOwner())$('#mod-form fieldset').hidden=true;
  $("#mod-form").onsubmit = async event => {
    event.preventDefault();
    try {
      await api("/admin/mods", { method: "POST", body: { id: $("#edit-mod-id").value, name: $("#edit-mod-name").value, description: $("#edit-mod-description").value, status: $("#edit-mod-status").value, limits: Object.fromEntries(["full","update","ipFull","ipUpdate"].map(k => [k,number($("#mod-limit-" + k).value)])) } });
      close(); await navigate(); message("Mod saved.");
    } catch (error) { $("#mod-form .form-error").textContent = error.message; }
  };
}
async function loadLoginLimits() {
  const result = await api('/admin/login-limits?ip=' + encodeURIComponent($('#login-limit-ip').value));
  $('#login-limit-list').innerHTML = result.records.map(row => '<article class="login-guard-row"><div><strong>' + text(row.ip) + '</strong><p class="login-guard-user">'+text(row.users?.length?(row.users.length===1?'User: ':'Known users: ')+row.users.join(', '):'User Unknown')+'</p><p class="small">Hourly failures · ' + row.hourFailures + '/5 · Daily failures · ' + row.dayFailures + '/12</p><p class="small">Last activity · ' + eastern(row.updatedAt) + '</p></div><div class="row"><button class="btn" data-login-reset="hour" data-ip="' + text(row.ip) + '">Reset hourly</button><button class="btn" data-login-reset="all" data-ip="' + text(row.ip) + '">Reset both limits</button></div></article>').join('') || '<p class="small">No matching login records.</p>';
}
$('#login-limit-search').onsubmit = async event => { event.preventDefault();try { await loadLoginLimits(); } catch(error) { message(error.message,true); } };
function renderTesters() {
  const query = $("#tester-search").value.toLowerCase();
  $("#tester-list").innerHTML = accounts.filter(a => (a.name + " " + a.status).toLowerCase().includes(query)).map(a =>
    '<article class="panel padded"><div class="row spread"><div><h2>' + text(a.name) + '</h2><div class="row"><span class="tag">' + text(a.status) + '</span><span class="small">' + text(roleLabel(a.role)) + '</span></div></div>'+(!isOwner()&&['owner','admin'].includes(a.role)?'<span class="small">Owner managed</span>':'<button class="btn" data-edit-account="'+a.id+'">Manage</button>')+'</div></article>'
  ).join("") || '<p class="notice">No matching testers.</p>';
}
function editAccount(id) {
  const existing = accounts.find(a => a.id === id);
  if(existing?.role==='owner'){location.hash='settings';return;}if(existing?.role==='admin'&&!isOwner())return;
  dialog(existing ? "Manage " + existing.name : "Create tester", '<form id="account-form"><div class="field"><label for="account-name">Assigned username</label><input id="account-name" required maxlength="40" pattern="[A-Za-z0-9._-]{1,40}" value="' + text(existing?.name || "") + '"></div><div class="field"><label for="account-code">' + (existing ? "Replacement code (leave blank to keep current code)" : "Assigned access code") + '</label><div class="row"><input id="account-code" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="128" ' + (existing ? "" : "required") + '><button class="btn" type="button" id="generate-code">Generate code</button></div><p class="small">12–128 characters. Punctuation is allowed. Case-sensitive. Spaces are rejected. Copy an assigned code before closing.</p></div>' + (existing ? '<div class="field"><label for="account-status">Account status</label><select id="account-status"><option value="active">Active</option><option value="suspended">Suspended</option><option value="revoked">Revoked</option></select></div>' : "") + '<div class="split"><label class="field">Full-download limit override<input id="account-full" type="number" min="0" max="100000" value="' + (existing?.fullLimit ?? "") + '"></label><label class="field">Update limit override<input id="account-update" type="number" min="0" max="100000" value="' + (existing?.updateLimit ?? "") + '"></label></div><p class="small">Blank uses the default limits. Status or code changes revoke active sessions.</p><div class="form-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary">Save tester</button></div><p class="form-error" role="alert"></p></form>');
  $("#account-name").closest('.field').insertAdjacentHTML('afterend','<label class="field">Access level<select id="account-access"><option value="tester">Tester</option><option value="viewer">View only</option>'+(isOwner()?'<option value="admin">Admin</option>':'')+'</select></label><p class="small">View-only users can see assigned mod portal pages, with no downloads or changes.</p>');
  $('#account-access').value=existing?.role||'tester';
  if (existing) $("#account-status").value = existing.status;
  else $("#account-code").value = generateCode();
  const assigned = new Map((existing?.assignments || [{ modId: "raider" }]).map(a => [a.modId, a]));
  $("#account-form .form-actions").insertAdjacentHTML("beforebegin", '<fieldset><legend>Assigned mods</legend><p class="small">Unchecked mods are hidden and inaccessible. Per-mod limits override this tester’s general limits. Blank uses the general limits.</p>' + mods.map(m => '<div class="assignment-row"><label><input type="checkbox" data-assigned-mod="' + text(m.id) + '" ' + (assigned.has(m.id) ? 'checked' : '') + '>' + text(m.name) + (m.status === 'archived' ? ' · Archived' : '') + '</label><div class="split"><label class="field">Full limit<input type="number" min="0" max="100000" data-assignment-full="' + text(m.id) + '" value="' + (assigned.get(m.id)?.fullLimit ?? '') + '"></label><label class="field">Update limit<input type="number" min="0" max="100000" data-assignment-update="' + text(m.id) + '" value="' + (assigned.get(m.id)?.updateLimit ?? '') + '"></label></div></div>').join('') + '</fieldset>');
  $("#generate-code").onclick = () => { $("#account-code").value = generateCode(); };
  $("#account-form").onsubmit = async event => {
    event.preventDefault();
    const data = { accessLevel:$("#account-access").value,name: $("#account-name").value, fullLimit: number($("#account-full").value), updateLimit: number($("#account-update").value) };
    data.assignments = $$("[data-assigned-mod]:checked").map(input => ({ modId: input.dataset.assignedMod, fullLimit: number($('[data-assignment-full="' + input.dataset.assignedMod + '"]').value), updateLimit: number($('[data-assignment-update="' + input.dataset.assignedMod + '"]').value) }));
    if (existing) data.status = $("#account-status").value;
    if ($("#account-code").value) data.code = $("#account-code").value;
    try {
      const result = await api("/admin/accounts" + (existing ? "/" + existing.id : ""), { method: existing ? "PUT" : "POST", body: data });
      const assigned = data.code;
      if (result.signedOut) {
        showLogin(); message("Code changed. Sign in with the new code."); return;
      }
      accounts = (await api("/admin/accounts")).accounts; renderTesters();
      if (assigned) dialog("Tester saved", '<p>' + text(result.account.name) + '</p><p class="code-value">' + text(assigned) + '</p><p class="small">Send this code to the tester privately. Stored credentials are not retrievable.</p><button class="btn primary" data-close>Close</button>');
      else { close(); message("Tester updated."); }
    } catch (error) { $(".form-error", $("#account-form")).textContent = error.message; }
  };
}
async function saveSettings(values) {
  config = await api(modPath("/admin/settings"), { method: "PUT", body: values });
  message("Settings saved.");
}
function releaseEditor(id) {
  const release = releases.find(item => item.id === id);
  const notes = release ? JSON.parse(release.notes_json) : [];
  const artifacts = release ? JSON.parse(release.artifacts_json) : {};
  dialog(release ? "Edit release" : "New draft release", '<form id="release-form"><div class="split"><label class="field">Version<input id="release-version" required maxlength="40" value="' + text(release?.version || "") + '"></label><label class="field">Variant<input id="release-variant" maxlength="60" value="' + text(release?.variant || "Standard") + '"></label></div><label class="field">Status<select id="release-status-edit"><option value="draft">Draft</option><option value="published">Published</option><option value="withdrawn">Withdrawn</option></select></label><h3 class="notes-editor-title">Release notes</h3><p class="small">Use a short title and one sentence that states what changed. Include amounts or before/after values when useful. Full details stay collapsed for testers.</p><div id="release-note-entries"></div><button class="btn" id="add-release-note" type="button">Add change</button><details><summary>Release file references</summary><p class="small">Add private Drive references when the release files are ready. No files are uploaded here.</p>' + ["full", "update", "kneeboard", "manifest", "updater"].map(kind => '<fieldset><legend>' + (kind==='update'&&modId==='altay'?'AKKOR script ZIP (update)':kind==='update'&&modId==='beam'?'Beam hook files (future)':kind) + '</legend><label class="field">Drive file ID<input id="file-' + kind + '" value="' + text(artifacts[kind]?.driveId || "") + '"></label><div class="split"><label class="field">Size in bytes<input id="size-' + kind + '" type="number" min="1" value="' + (artifacts[kind]?.size || "") + '"></label><label class="field">SHA-256<input id="hash-' + kind + '" value="' + text(artifacts[kind]?.sha256 || "") + '"></label></div></fieldset>').join("") + '</details><div class="form-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary">Save release</button></div><p class="form-error" role="alert"></p></form>');
  $('#release-form details').hidden=!isOwner();$('#release-form details').querySelectorAll('input').forEach(input=>input.disabled=!isOwner());
  $("#release-status-edit").value = release?.status || "draft";
  $("#release-note-entries").innerHTML = notes.map(noteEditorHTML).join("");
  $("#add-release-note").onclick = () => $("#release-note-entries").insertAdjacentHTML("beforeend",noteEditorHTML());
  $("#release-note-entries").onclick = event => { if(event.target.closest("[data-remove-note]"))event.target.closest("[data-note-editor]").remove(); };
  $("#release-form").onsubmit = async event => {
    event.preventDefault();
    try {
      const files = {};
      for (const kind of ["full", "update", "kneeboard", "manifest", "updater"]) if ($("#file-" + kind).value) files[kind] = { driveId: $("#file-" + kind).value, size: Number($("#size-" + kind).value), sha256: $("#hash-" + kind).value };
      const entries = $$("[data-note-editor]",$("#release-note-entries")).map(row => ({group:$("[data-note-group]",row).value.trim()||undefined,title:$("[data-note-title]",row).value.trim(),summary:$("[data-note-summary]",row).value.trim(),text:$("[data-note-details]",row).value.trim() || $("[data-note-summary]",row).value.trim()}));
      await api("/admin/releases", { method: "POST", body: { id: release?.id, modId, version: $("#release-version").value, variant: $("#release-variant").value, status: $("#release-status-edit").value, notes: entries, artifacts: files } });
      close(); await navigate(); message("Release saved.");
    } catch (error) { $(".form-error", $("#release-form")).textContent = error.message; }
  };
}
const actions = {
  mod_created: "Mod created", mod_updated: "Mod updated", mod_assignments_changed: "Mod assignments changed",
  login_succeeded: "Login successful", login_failed: "Login failed", logout: "Logged out",
  session_expired: "Session expired", sessions_revoked: "Sessions revoked", session_revoked: "Session revoked",
  tester_created: "Tester created", tester_updated: "Tester updated", tester_active: "Tester activated",
  tester_suspended: "Tester suspended", tester_revoked: "Tester revoked", code_changed: "Code changed",
  download_failed: "Download failed", download_authorized: "Download authorized", priority_created:"Priority Testing added",priority_updated:"Priority Testing edited",priority_deleted:"Priority Testing removed", dev_priority_created:"Dev Priorities added",dev_priority_updated:"Dev Priorities edited",dev_priority_deleted:"Dev Priorities removed",settings_updated: "Settings updated",
  release_draft: "Draft release saved", release_published: "Release published", release_withdrawn: "Release withdrawn",
  helper_closed: "Updater window closed",
  drive_connected: "Google Drive connected", drive_oauth_configured: "Google OAuth settings saved",
  admin_code_changed: "Admin code changed", admin_code_change_failed: "Admin code change failed"
};
function readable(value) {
  if (value === null || value === undefined) return "Blank";
  if (typeof value !== "object") return String(value);
  return Object.entries(value).map(([key, item]) => key + " · " + (item === null ? "Default / unlimited" : (typeof item === "object" ? readable(item) : item))).join("\n");
}
function historyParams() {
  const params = new URLSearchParams({ offset: historyOffset });
  for (const [id, key] of [["query", "q"], ["kind", "kind"], ["action", "action"], ["sort", "sort"], ["actor", "actor"], ["subject", "subject"], ["ip", "ip"], ["from", "from"], ["to", "to"]]) if ($("#history-" + id).value) params.set(key, $("#history-" + id).value);
  return params;
}
async function loadHistory() {
  const query=historyParams();
  const result = await api("/admin/history?" + query);displayedHistoryParams=query.toString();
  const selectedAction=$("#history-action").value;
  $("#history-action").innerHTML='<option value="">All recorded actions</option>'+(result.actionOptions||[]).map(action=>'<option value="'+text(action)+'">'+text(actions[action]||action.replaceAll("_"," "))+'</option>').join("");
  if(selectedAction&&!result.actionOptions?.includes(selectedAction))$("#history-action").add(new Option(selectedAction+" · no longer recorded",selectedAction));
  $("#history-action").value=selectedAction;
  historyTotal = result.total;
  $("#history-count").textContent = result.total + " matching actions";
  $("#history-list").innerHTML = result.records.map(record =>
    '<article class="history-card"><div class="history-heading"><h2>' + text(actions[record.action] || record.action.replaceAll("_", " ")) + '</h2><time>' + eastern(record.at) + '</time></div><div class="history-context"><strong>' + text(record.subject_name || "Unknown account") + '</strong>' + (record.modName ? '<strong>Mod · ' + text(record.modName) + '</strong>' : '') + '<span>Action by ' + text(record.actor_name) + '</span><span>Request IP ' + text(record.ip) + '</span></div>' + (record.reason ? '<p class="notice">' + text(record.reason) + "</p>" : "") + '<div class="history-change"><div><span>Before</span><p>' + text(readable(record.before)) + '</p></div><div><span>After</span><p>' + text(readable(record.after)) + '</p></div></div><details><summary>Full record</summary><p class="small">UTC · ' + text(record.at) + '<br>Session reference · ' + text(record.session_ref) + '<br>Record ID · ' + text(record.id) + "</p></details></article>"
  ).join("") || '<p class="notice">No matching actions.</p>';
  $("#history-prev").disabled = !historyOffset; $("#history-next").disabled = historyOffset + 50 >= historyTotal;
}
async function download(kind) {
  try { const result = await api("/downloads/request", { method: "POST", body: { kind, modId } }); window.location.assign(result.url); }
  catch { dialog("Download Failed", '<button class="btn" data-close>Close</button>'); }
}
$("#login-form").onsubmit = async event => {
  event.preventDefault(); $("#login-error").hidden = true;
  const button = $("button", event.currentTarget); button.disabled = true;
  try {
    signedIn(await api("/login", { method: "POST", body: { code: $("#login-code").value } }));
    $("#login-code").value = ""; await navigate();
  } catch (error) { $("#login-error").textContent = error.message; $("#login-error").hidden = false; }
  finally { button.disabled = false; }
};
$("#signout").onclick = async () => {
  try { await api("/logout", { method: "POST", body: {} }); showLogin(); location.hash = "portal"; }
  catch (error) { message(error.message, true); }
};
$("#open-updater").onclick = async () => {
  if (!portal) await loadPortal();
  if(updaterUI?.busy)return;
  updaterUI?.dispose?.();updaterUI=null;
  dialog("Start Raider Update · " + portal.mod.name, '<div id="web-updater"></div>');
  updaterUI = mountCompanion($("#web-updater"), { api, modId, mode:'mod', releases:portal.releases,onClose:close,onReport:report=>{$('#installed-status').textContent='Installed version '+report.installedVersion+' · Latest version '+report.latestVersion;} });
};
$("#modal").addEventListener("cancel", event => { if (updaterUI?.busy) event.preventDefault(); else {updaterUI?.dispose?.();updaterUI = null;} });
$("#open-kneeboards").onclick = () => {
  if(modId === 'altay') return;
  if(updaterUI?.busy)return;
  updaterUI?.dispose?.();updaterUI=null;
  dialog("Kneeboard tools · " + portal.mod.name, '<div id="kneeboard-tools"></div>');
  updaterUI = mountKneeboards($("#kneeboard-tools"), { api, modId, modName: portal.mod.name,releases:portal.releases,helperAvailable:!!(portal.releases[0]?.available.update && portal.releases[0]?.available.updater),onClose:close });
};
$("#mod-switcher").onchange = $("#content-mod-switcher").onchange = async event => { modId = event.target.value; close(); await navigate(); };
$("#new-mod").onclick = () => editMod();
$("#all-notes").onclick = async () => {
  if (!portal) await loadPortal();
  dialog("All release notes", releaseNotesHTML(portal.releases) || "<p>Release notes have not been published yet.</p>");
};
$("#new-tester").onclick = () => editAccount();
$("#admin-code-form").onsubmit = async event => {
  event.preventDefault();
  const errorMessage = $("#admin-code-error"); errorMessage.hidden = true;
  const submit = $("button", event.currentTarget); submit.disabled = true;
  try {
    if ($("#admin-new-code").value !== $("#admin-confirm-code").value) throw new Error("New codes do not match");
    await api("/admin/code", { method: "POST", body: { currentCode: $("#admin-current-code").value, newCode: $("#admin-new-code").value } });
    event.target.reset(); showLogin(); location.hash = "portal"; message("Admin code changed. Sign in with your new code.");
  } catch (error) { errorMessage.textContent = error.message; errorMessage.hidden = false; }
  finally { $("#admin-current-code").value = ""; submit.disabled = false; }
};
$("#tester-search").oninput = renderTesters;
$("#new-release").onclick = () => releaseEditor();
$("#settings-form").onsubmit = async event => {
  event.preventDefault();
  try {
    const limits = Object.fromEntries(["full", "update", "ipFull", "ipUpdate"].map(key => [key, number($("#setting-" + key).value)]));
    limits.period = $("#setting-period").value;
    await saveSettings({ limits });
  } catch (error) { message(error.message, true); }
};
function openPriorityEditor(kind,id){
  const testing=kind==='testing',prefix=testing?'priority':'dev',label=testing?'Priority Testing':'Dev Priorities';
  const value=id?noticeCards(config,kind).find(card=>card.id===id):{};if(!value){message('Section no longer exists.',true);return;}
  mountPriorityEditor($('#'+prefix+'-form'),value,{label,onSave:async next=>{
    await api(modPath('/admin/notice-cards'+(id?'/'+encodeURIComponent(id):'')),{method:id?'PUT':'POST',body:{kind,...next}});
    await navigate();message((testing?'Testing':'Development')+' section saved.');
  }});
}
$('#priority-edit-button').onclick=()=>openPriorityEditor('testing');
$('#dev-edit-button').onclick=()=>openPriorityEditor('dev');
document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-open-notice],[data-edit-notice],[data-remove-notice]');if(!control||!isAdmin())return;
  const id=control.dataset.noticeId;
  if(control.dataset.openNotice){pendingNotice={kind:control.dataset.openNotice,id};return;}
  if(control.dataset.editNotice){openPriorityEditor(control.dataset.editNotice,id);return;}
  if(control.dataset.removeNotice){
    if(!confirm('Remove this '+(control.dataset.removeNotice==='testing'?'testing':'development')+' section?'))return;
    control.disabled=true;try{await api(modPath('/admin/notice-cards/'+encodeURIComponent(id)),{method:'DELETE'});await navigate();message('Section removed.');}catch(error){message(error.message,true);control.disabled=false;}
  }
});
$("#history-export").onclick=async()=>{const button=$("#history-export");button.disabled=true;try{const p=new URLSearchParams(displayedHistoryParams);p.delete('offset');p.set('export','1');const result=await api('/admin/history?'+p);await downloadReport($("#history-export-format").value,{title:'TPG Transaction History',filters:[...p].filter(([k,v])=>k!=='export'&&v).map(([k,v])=>k+': '+v).join(' · ')||'All history · all time',columns:['ID','Time (UTC)','Actor','Subject','Mod','Type','Action','IP','Session reference','Reason','Before','After'],rows:result.records.map(r=>[r.id,r.at,r.actor_name,r.subject_name,r.modName,r.kind,r.action,r.ip,r.session_ref,r.reason,r.before,r.after])});}catch(e){message(e.message,true);}finally{button.disabled=false;}};
$("#history-action").onchange=async()=>{historyOffset=0;try{await loadHistory();}catch(e){message(e.message,true);}};
$("#history-form").onsubmit = async event => { event.preventDefault(); historyOffset = 0; try { await loadHistory(); } catch (e) { message(e.message, true); } };
$("#history-form").onreset = () => { historyOffset = 0; setTimeout(() => loadHistory().catch(e => message(e.message, true)), 0); };
$("#history-prev").onclick = async () => { historyOffset = Math.max(0, historyOffset - 50); await loadHistory(); };
$("#history-next").onclick = async () => { historyOffset += 50; await loadHistory(); };
$("#drive-form").onsubmit = async event => {
  event.preventDefault();
  try {
    await api("/drive/config", { method: "PUT", body: { clientId: $("#drive-client").value, clientSecret: $("#drive-secret").value } });
    $("#drive-secret").value = ""; await navigate(); message("Connection settings saved.");
  } catch (error) { message(error.message, true); }
};
$("#connect-drive").onclick = async () => {
  try { window.location.assign((await api("/drive/start", { method: "POST", body: {} })).url); }
  catch (error) { message(error.message, true); }
};
$("#portal-help").onclick=()=>{const altay=modId==='altay';dialog(altay?"Help · Altay and AKKOR":"Help · Raider Updater",altay?altayHelp():companionHelp());wireHelpTopics($("#modal-body"),close);$("#modal").scrollTop=0;};
$('#login-help').onclick=()=>{dialog('Help · Raider Updater',companionHelp());wireHelpTopics($('#modal-body'),close);showHelpTopic($('#modal-body'),'sign-in');};
$(".close").onclick = close;
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-close")) close();
  if (button.dataset.download) download(button.dataset.download);
  if (button.dataset.editAccount) editAccount(button.dataset.editAccount);
  if (button.dataset.editRelease) releaseEditor(button.dataset.editRelease);
  if (button.dataset.editMod) editMod(button.dataset.editMod);
  if (button.dataset.loginReset) {
    button.disabled = true;
    api('/admin/login-limits/reset', { method:'POST',body:{ip:button.dataset.ip,period:button.dataset.loginReset} }).then(loadLoginLimits).then(() => message('Login limits reset.')).catch(error => message(error.message,true)).finally(() => { button.disabled=false; });
  }
});
window.addEventListener("hashchange", () => navigate());
try { signedIn(await api("/me")); await navigate(); } catch { showLogin(); }
