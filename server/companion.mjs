import {helperWithheld} from './helper-security.mjs';
const ID=/^[a-f0-9-]{36}$/;
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const PATH=/^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*[\\:\x00-\x1f])[A-Za-z0-9 _().+@!,'\[\]{}%&=;#~^$`|-]+(?:\/[A-Za-z0-9 _().+@!,'\[\]{}%&=;#~^$`|-]+)*$/;
export function cleanCompanionReport(data) {
 if(!data||typeof data!=='object'||!["analyzing","analyzed","downloading","installing","complete","failed"].includes(data.stage))throw Object.assign(new Error('Invalid helper report'),{status:400});
 const result={stage:data.stage,message:String(data.message||'').slice(0,240),installedVersion:String(data.installedVersion||'Unknown').slice(0,80),latestVersion:String(data.latestVersion||'').slice(0,80),toolClosed:data.toolClosed===true};
 if(result.toolClosed&&!['analyzed','complete','failed'].includes(result.stage))throw Object.assign(new Error('Invalid close report'),{status:400});
 if(data.rows!=null){
  if(!Array.isArray(data.rows)||data.rows.length>6000)throw Object.assign(new Error('Invalid helper report'),{status:400});
  result.rows=data.rows.map(r=>{
   if(typeof r.path!=='string'||r.path.length>300||!PATH.test(r.path)||r.path.split('/').some(p=>/[. ]$/.test(p))||!["matching","changed","missing","safety","present"].includes(r.status)||!Number.isSafeInteger(r.bytes)||r.bytes<0)throw Object.assign(new Error('Invalid helper report'),{status:400});
   return {path:r.path,status:r.status,bytes:r.bytes};
  });
 }
 return result;
}
export async function companionRoute(request,env,ctx,path,deps) {
 const {response,reject,body,randomToken,keyedHash,requireMod,audit,context,requestDownload,streamDownload}=deps;
 const db=env.PORTAL_DB,now=new Date().toISOString();
 const hash=value=>keyedHash(env.PORTAL_PEPPER,'companion:'+value);
 const stamp=r=>JSON.stringify([r.id,r.version,r.variant,r.artifacts_json]);
 async function active(job) {
  // An authenticated browser can have an old helper job without losing its
  // portal login (for example, another tab started a newer check).
  const endedStatus=ctx?409:401;
  if(!job||job.expires_at<=now)reject(endedStatus,'Helper session expired. Open the tool from the portal again.');
  const account=await db.prepare('SELECT * FROM portal_accounts WHERE id=?').bind(job.account_id).first();
  const session=await db.prepare('SELECT * FROM portal_sessions WHERE hash=?').bind(job.session_hash).first();
  if(!account||account.status!=='active'||account.auth_version!==job.auth_version||!session||session.expires_at<=now)reject(endedStatus,'Helper session ended');
  await requireMod(db,account,job.mod_id);
  const release=await db.prepare("SELECT * FROM portal_releases WHERE mod_id=? AND status='published' ORDER BY published_at DESC LIMIT 1").bind(job.mod_id).first();
  if(!release||stamp(release)!==job.release_stamp)reject(409,'The release changed. Open the tool again.');
  if(helperWithheld(JSON.parse(release.artifacts_json).updater?.sha256))reject(409,'Automatic updates are temporarily unavailable');
  return {account,session,release};
 }
 async function grant(job,auth,kind) {
  const grants=JSON.parse(job.grants_json);
  if(!grants[kind]){
   const req=new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify({modId:job.mod_id,kind})});
   const res=await requestDownload(req,env,context(request,auth.account,auth.session));
   const value=await res.json();if(!res.ok)reject(res.status,value.error||'Download Failed');
   grants[kind]=value.transferId;
   await db.prepare('UPDATE portal_companion_jobs SET grants_json=? WHERE id=?').bind(JSON.stringify(grants),job.id).run();job.grants_json=JSON.stringify(grants);
  }
  return grants[kind];
 }
 if(path==='/companion/jobs'&&request.method==='POST') {
  const data=await body(request);if(data.modId!=='raider'||!['mod','kneeboard'].includes(data.mode))reject(400,'Helper is currently available for Raider only');
  await requireMod(db,ctx.account,data.modId);
  const release=await db.prepare("SELECT * FROM portal_releases WHERE mod_id=? AND status='published' ORDER BY published_at DESC LIMIT 1").bind(data.modId).first();
  const files=release?JSON.parse(release.artifacts_json):{};
  if(!files.manifest||!files.updater||!files.update)reject(409,'The helper is not available for this release yet');
  if(helperWithheld(files.updater.sha256))reject(409,'Automatic updates are temporarily unavailable');
  if(data.resumeFrom!==undefined){
   if(!ID.test(data.resumeFrom))reject(400,'Invalid previous check');
   const previous=await db.prepare('SELECT * FROM portal_companion_jobs WHERE id=?').bind(data.resumeFrom).first();
   if(!previous||previous.account_id!==ctx.account.id||previous.session_hash!==ctx.session.hash||previous.mod_id!==data.modId||previous.mode!==data.mode)reject(409,'This check cannot be resumed. Start a new check.');
   if(previous.release_stamp!==stamp(release))reject(409,'The release changed. Start a new check and review its results before installing.');
  }
  const ticket=randomToken(),id=crypto.randomUUID();
  // Only one active helper job per tester session, so an abandoned page cannot later install.
  await db.batch([db.prepare('DELETE FROM portal_companion_jobs WHERE expires_at<?').bind(now),
   db.prepare("UPDATE portal_companion_jobs SET expires_at=? WHERE session_hash=?").bind(now,ctx.session.hash),
   db.prepare('INSERT INTO portal_companion_jobs(id,account_id,session_hash,auth_version,mod_id,release_id,release_stamp,mode,ticket_hash,ticket_expires,created_at,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id,ctx.account.id,ctx.session.hash,ctx.account.auth_version,data.modId,release.id,stamp(release),data.mode,await hash(ticket),new Date(Date.now()+5*60000).toISOString(),now,new Date(Date.now()+45*60000).toISOString(),now),
   audit(db,ctx,'helper_started','download',ctx.account,null,{jobId:id,modId:data.modId,mode:data.mode})]);
  return response({id,launch:'tpg-raider://start?ticket='+ticket,setup:'/testing/api/companion/setup/'+id+'?ticket='+ticket,expiresIn:300});
 }
 if(path==='/companion/agent/redeem'&&request.method==='POST') {
  const data=await body(request);if(!TOKEN.test(data.ticket||''))reject(401,'Helper link expired');
  const ticketHash=await hash(data.ticket),job=await db.prepare('SELECT * FROM portal_companion_jobs WHERE ticket_hash=?').bind(ticketHash).first();
  const auth=await active(job);if(job.ticket_expires<=now)reject(401,'Helper link expired');
  const helperHash=JSON.parse(auth.release.artifacts_json).updater?.sha256;
  if(data.protocol!==2||data.helperHash!==helperHash){
   const message='A newer Raider helper is required. Use Download Raider Update Tool, then open the new download.';
   await db.prepare('UPDATE portal_companion_jobs SET report_json=?,updated_at=? WHERE id=?').bind(JSON.stringify({message}),now,job.id).run();
   reject(409,message);
  }
  const token=randomToken();
  const result=await db.prepare("UPDATE portal_companion_jobs SET ticket_hash=NULL,agent_hash=?,stage='analyzing',updated_at=? WHERE id=? AND ticket_hash=?").bind(await hash(token),now,job.id,ticketHash).run();
  if(!result.meta.changes)reject(401,'Helper link already used');
  await audit(db,context(request,auth.account,auth.session),'helper_connected','download',auth.account,null,{jobId:job.id,modId:job.mod_id,mode:job.mode}).run();
  return response({id:job.id,token,mode:job.mode,version:auth.release.version,variant:auth.release.variant,helperHash});
 }
 const match=path.match(/^\/companion\/(agent\/jobs|jobs|setup)\/([a-f0-9-]+)(?:\/(file)\/([a-f0-9-]+))?$/);
 if(!match||!ID.test(match[2]))reject(404,'Not found');
 const [,type,id,,fileId]=match;
 const job=await db.prepare('SELECT * FROM portal_companion_jobs WHERE id=?').bind(id).first();
 const agent=type==='agent/jobs';
 if(agent){const token=request.headers.get('Authorization')?.replace(/^Bearer /,'');if(!TOKEN.test(token||'')||!job?.agent_hash||await hash(token)!==job.agent_hash)reject(401,'Helper authorization required');}
 else if(!ctx||!job||job.account_id!==ctx.account.id)reject(404,'Tool session not found');
 const auth=await active(job);
 const agentCtx=context(request,auth.account,auth.session);
 if(type==='setup'&&request.method==='GET') {
  if(job.stage!=='waiting'||job.ticket_expires<=now)reject(409,'Choose Start Raider Update or Start Kneeboard Check, then download the tool');
  // The EXE performs setup only. Authenticated pairing happens on the separate
  // Open action; no credential or one-use token is carried in the filename.
  const ticket=new URL(request.url).searchParams.get('ticket');
  if(!TOKEN.test(ticket||'')||await hash(ticket)!==job.ticket_hash)reject(403,'Setup link expired');
  const grantId=await grant(job,auth,'updater');const res=await streamDownload(request,env,agentCtx,grantId);
  if(!res.ok)return res;
  const headers=new Headers(res.headers);headers.set('Content-Disposition','attachment; filename="TPG Raider Updater Tool.exe"');
  return new Response(res.body,{status:res.status,headers});
 }
 if(fileId&&agent&&request.method==='GET') {
  if(!Object.values(JSON.parse(job.grants_json)).includes(fileId))reject(403,'Download Failed');
  return streamDownload(request,env,agentCtx,fileId);
 }
 if(request.method==='GET') {
  if(agent){if(Date.now()-Date.parse(job.updated_at)>15000)await db.prepare('UPDATE portal_companion_jobs SET updated_at=? WHERE id=?').bind(now,id).run();return response({command:job.command,stage:job.stage});}
  return response({id:job.id,stage:job.stage,pending:!!job.command,offline:job.agent_hash!==null&&Date.now()-Date.parse(job.updated_at)>60000,report:JSON.parse(job.report_json)});
 }
 if(request.method!=='POST')reject(405,'Method not allowed');
 const data=await body(request,950000);
 if(!agent&&data.renewLink===true){
  if(job.stage!=='waiting'||job.agent_hash)reject(409,'The helper has already connected');
  const ticket=randomToken(),changed=await db.prepare("UPDATE portal_companion_jobs SET ticket_hash=?,ticket_expires=?,updated_at=? WHERE id=? AND stage='waiting' AND agent_hash IS NULL AND ticket_hash=?").bind(await hash(ticket),new Date(Math.min(Date.now()+5*60000,Date.parse(job.expires_at))).toISOString(),now,id,job.ticket_hash).run();
  if(!changed.meta.changes)reject(409,'The helper has already connected');
  return response({launch:'tpg-raider://start?ticket='+ticket,setup:'/testing/api/companion/setup/'+id+'?ticket='+ticket});
 }
 if(agent&&data.download) {
  if(!['manifest',job.mode==='mod'?'update':'kneeboard'].includes(data.download))reject(403,'Download Failed');
  const grantId=await grant(job,auth,data.download);
  const artifact=JSON.parse(auth.release.artifacts_json)[data.download];
  return response({url:'/testing/api/companion/agent/jobs/'+id+'/file/'+grantId,size:artifact.size,sha256:artifact.sha256});
 }
 if(agent) {
  const report=cleanCompanionReport(data);
  // Keep the comparison while receiving progress/completion updates.
  const previous=JSON.parse(job.report_json),merged={...previous,...report};delete merged.canRestore;
  if(data.ack===true)job.command='';
  await db.prepare('UPDATE portal_companion_jobs SET report_json=?,stage=?,command=?,updated_at=?,agent_hash=? WHERE id=?').bind(JSON.stringify(merged),report.stage,job.command,now,report.toolClosed?null:job.agent_hash,id).run();
  if(report.toolClosed&&!previous.toolClosed)
   await audit(db,agentCtx,'helper_closed','download',auth.account,null,{jobId:id,modId:job.mod_id,mode:job.mode,stage:report.stage,source:'Local helper report'},'The Raider Updater Tool reported that its window closed').run();
  if(['analyzed','complete','failed'].includes(report.stage)&&job.stage!==report.stage)
   await audit(db,agentCtx,'helper_'+report.stage,'download',auth.account,null,{jobId:id,modId:job.mod_id,mode:job.mode,installedVersion:report.installedVersion,latestVersion:report.latestVersion,changedCount:merged.rows?.filter(r=>!['matching','present'].includes(r.status)).length||0,source:'Local helper report'},report.message).run();
  return response({ok:true});
 }
 const allowed=job.mode==='mod'?['apply','close']:['add','overwrite','close'];
 if(JSON.parse(job.report_json).toolClosed&&data.command!=='close')reject(409,'Start a new check to reconnect the Raider tool');
 if(!allowed.includes(data.command)||job.command||(!['analyzed','complete','failed'].includes(job.stage)&&data.command!=='close'))reject(409,'Check files again before continuing');
 const result=await db.prepare("UPDATE portal_companion_jobs SET command=?,updated_at=? WHERE id=? AND command='' AND stage=?").bind(data.command,now,id,job.stage).run();
 if(!result.meta.changes)reject(409,'Another action is in progress');
 await audit(db,ctx,'helper_action_requested','download',ctx.account,null,{jobId:id,modId:job.mod_id,mode:job.mode,command:data.command}).run();
 return response({ok:true});
}
