import {accountRole} from './access.mjs';
import {cleanNotice} from './notices.mjs';
const decode=row=>({id:row.id,title:row.title,text:row.body_text,titleColor:row.title_color,titleBullet:row.title_bullet,document:JSON.parse(row.document_json),modIds:row.mod_ids_json===null?null:JSON.parse(row.mod_ids_json),accountIds:row.account_ids_json===null?null:JSON.parse(row.account_ids_json),revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at,updatedBy:row.updated_by});
const visible=(row,accountId,modId)=>(row.mod_ids_json===null||JSON.parse(row.mod_ids_json).includes(modId))&&(row.account_ids_json===null||JSON.parse(row.account_ids_json).includes(accountId));
function event(db,ctx,action,before,after){return db.prepare("INSERT INTO portal_audit(id,at,actor_id,actor_name,subject_id,subject_name,kind,action,ip,session_ref,before_json,after_json,reason) SELECT ?,?,?,?,?,?,'alert',?,?,?,?,?,'' WHERE changes()=1").bind(crypto.randomUUID(),ctx.at,ctx.account.id,ctx.account.name,(after||before).id,(after||before).title,action,ctx.ip,ctx.session.audit_id,before?JSON.stringify(before):null,after?JSON.stringify(after):null);}
export async function alertRoute(request,env,ctx,path,{response,reject,body,requireMod}){
 const db=env.PORTAL_DB,url=new URL(request.url),admin=path.startsWith('/admin/alerts'),method=request.method;
 if(admin&&ctx.account.role!=='admin')reject(403,'Request rejected');
 const match=path.match(/^\/(?:admin\/)?alerts(?:\/([a-f0-9-]+)(?:\/(ack))?)?$/);if(!match)reject(404,'Alert not found');
 const [,id,operation]=match;
 if(!admin){
  const mod=await requireMod(db,ctx.account,url.searchParams.get('mod')||'raider');
  if(!id&&method==='GET'){
   const rows=(await db.prepare('SELECT a.*,k.revision ack_revision FROM portal_alerts a LEFT JOIN portal_alert_acks k ON k.alert_id=a.id AND k.account_id=? WHERE a.deleted_at IS NULL ORDER BY a.created_at DESC,a.id').bind(ctx.account.id).all()).results;
   return response({alerts:rows.filter(row=>visible(row,ctx.account.id,mod.id)).map(row=>{const {modIds,accountIds,...value}=decode(row);return {...value,acknowledged:row.ack_revision===row.revision};})});
  }
  if(id&&operation==='ack'&&method==='POST'){
   const row=await db.prepare('SELECT * FROM portal_alerts WHERE id=? AND deleted_at IS NULL').bind(id).first();
   if(!row||!visible(row,ctx.account.id,mod.id))reject(404,'Alert not found');
   const data=await body(request);if(data.revision!==row.revision)reject(409,'This alert changed. Read the latest version before acknowledging it.');
   const write=db.prepare('INSERT INTO portal_alert_acks(alert_id,account_id,revision,acknowledged_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM portal_alerts WHERE id=? AND revision=? AND deleted_at IS NULL) ON CONFLICT(alert_id,account_id) DO UPDATE SET revision=excluded.revision,acknowledged_at=excluded.acknowledged_at WHERE portal_alert_acks.revision<excluded.revision').bind(id,ctx.account.id,row.revision,ctx.at,id,row.revision);
   await db.batch([write,event(db,ctx,'alert_acknowledged',null,{id,title:row.title,revision:row.revision})]);
   const current=await db.prepare('SELECT revision,deleted_at FROM portal_alerts WHERE id=?').bind(id).first();if(current.deleted_at||current.revision!==data.revision)reject(409,'This alert changed. Read the latest version before acknowledging it.');
   return response({ok:true,revision:row.revision});
  }
  reject(405,'Method not allowed');
 }
 if(!id&&method==='GET'){
  const rows=(await db.prepare('SELECT * FROM portal_alerts WHERE deleted_at IS NULL ORDER BY created_at DESC,id').all()).results;
  const mods=(await db.prepare('SELECT id,name,status FROM portal_mods ORDER BY name').all()).results;
  const accounts=(await db.prepare('SELECT id,name,role,access_level,status FROM portal_accounts ORDER BY name').all()).results;
  return response({alerts:rows.map(decode),mods,accounts:accounts.map(({access_level,...a})=>({...a,role:accountRole({...a,access_level})}))});
 }
 const row=id?await db.prepare('SELECT * FROM portal_alerts WHERE id=? AND deleted_at IS NULL').bind(id).first():null;
 if(id&&!row)reject(404,'Alert not found');
 const data=await body(request);if(row&&data.revision!==row.revision)reject(409,'This alert changed in another window. Reopen it before saving.');
 if(id&&method==='DELETE'&&!operation){
  const write=db.prepare('UPDATE portal_alerts SET deleted_at=?,updated_at=?,updated_by=?,revision=revision+1 WHERE id=? AND revision=? AND deleted_at IS NULL').bind(ctx.at,ctx.at,ctx.account.name,id,row.revision);
  const result=await db.batch([write,event(db,ctx,'alert_deleted',decode(row),null)]);if(!Number(result[0].meta.changes))reject(409,'This alert changed. Reopen it before deleting.');return response({ok:true});
 }
 if(operation||!((!id&&method==='POST')||(id&&method==='PUT')))reject(405,'Method not allowed');
 let value;try{value=cleanNotice(data,'alert');}catch(error){reject(400,error.message);}
 async function scope(value,table,label){
  if(value===null||value===undefined)return null;
  if(!Array.isArray(value)||!value.length||value.length>500||value.some(id=>typeof id!=='string'||id.length>80))reject(400,'Select at least one '+label+' or choose all');
  const unique=[...new Set(value)],existing=(await db.prepare('SELECT id FROM '+table).all()).results;
  if(unique.some(id=>!existing.some(row=>row.id===id)))reject(400,'Choose existing '+label);return unique.sort();
 }
 value.modIds=await scope(data.modIds,'portal_mods','portals');value.accountIds=await scope(data.accountIds,'portal_accounts','testers');
 const next={id:id||crypto.randomUUID(),...value,revision:(row?.revision||0)+1,createdAt:row?.created_at||ctx.at,updatedAt:ctx.at,updatedBy:ctx.account.name};
 const fields=[next.title,next.text,next.titleColor,next.titleBullet,JSON.stringify(next.document),next.modIds===null?null:JSON.stringify(next.modIds),next.accountIds===null?null:JSON.stringify(next.accountIds),next.revision,next.updatedAt,next.updatedBy];
 const write=row?db.prepare('UPDATE portal_alerts SET title=?,body_text=?,title_color=?,title_bullet=?,document_json=?,mod_ids_json=?,account_ids_json=?,revision=?,updated_at=?,updated_by=? WHERE id=? AND revision=? AND deleted_at IS NULL').bind(...fields,id,row.revision):db.prepare('INSERT INTO portal_alerts(title,body_text,title_color,title_bullet,document_json,mod_ids_json,account_ids_json,revision,updated_at,updated_by,id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(...fields,next.id,next.createdAt);
 const result=await db.batch([write,event(db,ctx,row?'alert_updated':'alert_created',row?decode(row):null,next)]);if(!Number(result[0].meta.changes))reject(409,'This alert changed. Reopen it before saving.');
 return response({alert:next},row?200:201);
}
