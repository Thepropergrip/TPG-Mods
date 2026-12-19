import {accountRole} from './access.mjs';
export const issueTypes=['Bug','Feature','Improvement','Issue','Task'];
export const issueStatuses=['Roadmap','Open','In progress','Blocked','Testing','Completed','Cancelled'];
export const issueSeverities=['Low','Medium','High','Critical'];
const item=r=>r&&({...r,tags:JSON.parse(r.tags_json)});
const dateOK=v=>v===null||(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number(v.slice(0,4))>=1900&&Number(v.slice(0,4))<=9999&&Number.isFinite(Date.parse(v+'T12:00:00Z'))&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v);
export async function issueRoute(request,env,ctx,path,{response,reject,body}){
 if(ctx.account.role!=='admin')reject(403,'Administrator access required');
 const db=env.PORTAL_DB,url=new URL(request.url),method=request.method;
 if(path==='/admin/issues/bulk'&&method==='POST')return bulkIssues(request,db,ctx,{response,reject,body});
 if(path==='/admin/issues/import-releases'&&method==='POST')return importReleases(request,db,ctx,{response,reject,body});
 const match=path.match(/^\/admin\/issues(?:\/([a-f0-9-]{36})(?:\/(events|notes|restore))?)?$/);
 if(!match)reject(404,'Not found');
 const [,id,operation]=match;
 const mods=(await db.prepare('SELECT id,name FROM portal_mods ORDER BY name').all()).results;
 if(!id&&method==='GET'){
  const q=url.searchParams,where=['deleted_at IS '+(q.get('trash')==='1'?'NOT NULL':'NULL')],args=[];
  const filters={mod:'mod_id',type:'type',status:'status',severity:'severity',category:'category',subcategory:'subcategory',submitter:'submitter',touched:'updated_by',assignee:'assignee'};
  for(const [key,col]of Object.entries(filters)){const v=q.get(key);if(v){if(v.length>160)reject(400,'Filter too long');where.push(key==='mod'&&v==='general'?'mod_id IS NULL':key==='status'&&v==='active'?"status NOT IN ('Completed','Cancelled','Roadmap')":col+'=?');if(!(key==='mod'&&v==='general')&&!(key==='status'&&v==='active'))args.push(v);}}
  const search=(q.get('q')||'').trim();if(search.length>300)reject(400,'Search too long');
  for(const word of search.split(/\s+/).filter(Boolean).slice(0,12)){where.push("instr(lower(title||' '||description||' '||category||' '||subcategory||' '||tags_json||' '||submitter||' '||updated_by||' '||assignee||' '||id||' '||COALESCE((SELECT group_concat(note,' ') FROM portal_issue_events WHERE issue_id=portal_issues.id),'')),lower(?))>0");args.push(word);}
  if(q.get('tag')){where.push('EXISTS(SELECT 1 FROM json_each(tags_json) WHERE lower(value)=lower(?))');args.push(q.get('tag').slice(0,50));}
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ctx.at));
  if(q.get('dates')==='overdue'){where.push("due_date<? AND status NOT IN ('Completed','Cancelled')");args.push(today);}
  if(q.get('dates')==='undated')where.push('due_date IS NULL AND expected_date IS NULL');
  if(q.get('dates')==='scheduled')where.push('(due_date IS NOT NULL OR expected_date IS NOT NULL)');
  if(q.get('dates')==='week'){where.push("due_date>=? AND due_date<=date(?,'+7 days') AND status NOT IN ('Completed','Cancelled')");args.push(today,today);}
  const clause=' WHERE '+where.join(' AND '),sort={updated:'updated_at DESC,id',oldest:'created_at,id',due:'due_date IS NULL,due_date,id',expected:'expected_date IS NULL,expected_date,id',severity:"CASE severity WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,updated_at DESC,id",title:'title COLLATE NOCASE,id'}[q.get('sort')]||'updated_at DESC,id';
  const offset=Math.max(0,Math.min(1000000,Number(q.get('offset'))||0));
  const total=(await db.prepare('SELECT count(*) n FROM portal_issues'+clause).bind(...args).first()).n;
  const exporting=q.get('export')==='1';
  const rows=(await db.prepare("SELECT *"+(exporting?",(SELECT group_concat(at||' '||actor||': '||note,char(10)) FROM portal_issue_events WHERE issue_id=portal_issues.id AND note<>'') notes":'')+' FROM portal_issues'+clause+' ORDER BY '+sort+(exporting?'':' LIMIT 50 OFFSET ?')).bind(...args,...(exporting?[]:[offset])).all()).results;
  const scopeWhere=[where[0]],scopeArgs=[];const scopeMod=q.get('mod');if(scopeMod==='general')scopeWhere.push('mod_id IS NULL');else if(scopeMod){scopeWhere.push('mod_id=?');scopeArgs.push(scopeMod);}
  const summary=await db.prepare("SELECT count(*) total,COALESCE(sum(status NOT IN ('Completed','Cancelled','Roadmap')),0) active,COALESCE(sum(status='Roadmap'),0) roadmap,COALESCE(sum(status='Blocked'),0) blocked,COALESCE(sum(status='Completed'),0) completed,COALESCE(sum(due_date<? AND status NOT IN ('Completed','Cancelled')),0) overdue,COALESCE(sum(severity='Critical' AND status NOT IN ('Completed','Cancelled')),0) critical FROM portal_issues WHERE "+scopeWhere.join(' AND ')).bind(today,...scopeArgs).first();
  const dimensions=(await db.prepare('SELECT mod_id,type,status,severity,category,subcategory,submitter,updated_by,assignee,tags_json FROM portal_issues WHERE deleted_at IS NULL').all()).results;
  return response({items:rows.map(item),total,summary,offset,mods,dimensions,types:issueTypes,statuses:issueStatuses,severities:issueSeverities});
 }
 const existing=id?await db.prepare('SELECT * FROM portal_issues WHERE id=?').bind(id).first():null;
 if(id&&!existing)reject(404,'Item not found');
 if(id&&method==='GET'){
  const events=(await db.prepare('SELECT * FROM portal_issue_events WHERE issue_id=? ORDER BY at DESC,id DESC LIMIT 200').bind(id).all()).results;
  return response({item:item(existing),events,mods});
 }
 if(!['POST','PUT','DELETE'].includes(method))reject(405,'Method not allowed');
 const data=await body(request),at=new Date().toISOString();
 if(id&&data.revision!==existing.revision)reject(409,'This item changed in another window. Reopen it to review the latest version before saving.');
 const text=(value,label,max=160,required=false)=>{if(typeof value!=='string'||value.length>max||(required&&!value.trim()))reject(400,'Check '+label+' (maximum '+max+' characters)');return value.trim();};
 let next,action,note='';
 if(operation==='notes'&&method==='POST'){
  if(existing.deleted_at)reject(409,'Restore this item before adding notes');
  note=text(data.note,'note',6000,true);next={...existing};action='note_added';
 }else if(operation==='restore'&&method==='POST'){if(!existing.deleted_at)reject(409,'Item is not deleted');next={...existing,deleted_at:null};action='restored';}
 else if(!operation&&id&&method==='DELETE'){if(existing.deleted_at)reject(409,'Item is already deleted');next={...existing,deleted_at:at};action='deleted';}
 else if(!operation&&((id&&method==='PUT')||(!id&&method==='POST'))){
  if(existing?.deleted_at)reject(409,'Restore this item before editing');
  const mod=data.mod_id||null;if(mod&&!mods.some(m=>m.id===mod))reject(400,'Choose an existing mod');
  if(!issueTypes.includes(data.type)||!issueStatuses.includes(data.status)||!issueSeverities.includes(data.severity))reject(400,'Choose valid type, status and severity');
  if(!dateOK(data.due_date??null)||!dateOK(data.expected_date??null))reject(400,'Use valid calendar dates');
  if(!Array.isArray(data.tags)||data.tags.length>20||data.tags.some(t=>typeof t!=='string'||!t.trim()||t.length>50))reject(400,'Use up to 20 tags of 50 characters');
  next={...(existing||{}),id:id||crypto.randomUUID(),mod_id:mod,title:text(data.title,'title',180,true),description:text(data.description??'','description',12000),type:data.type,status:data.status,severity:data.severity,category:text(data.category??'','category',100),subcategory:text(data.subcategory??'','subcategory',100),tags_json:JSON.stringify([...new Set(data.tags.map(t=>t.trim().toLowerCase()))]),submitter:text(data.submitter||ctx.account.name,'submitter',160,true),assignee:text(data.assignee??'','assignee'),due_date:data.due_date||null,expected_date:data.expected_date||null,created_by:existing?.created_by||ctx.account.name,created_at:existing?.created_at||at,deleted_at:null};action=existing?'updated':'created';
 }else reject(405,'Method not allowed');
 next.updated_at=at;next.updated_by=ctx.account.name;next.revision=(existing?.revision||0)+1;
 next.completed_at=next.status==='Completed'?(existing?.completed_at||at):null;
 const keys=['mod_id','title','description','type','severity','status','category','subcategory','tags_json','submitter','assignee','due_date','expected_date','created_by','created_at','updated_by','updated_at','revision','deleted_at','completed_at'];
 const write=existing?db.prepare('UPDATE portal_issues SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=? AND revision=?').bind(...keys.map(k=>next[k]),id,existing.revision):db.prepare('INSERT INTO portal_issues(id,'+keys.join(',')+') VALUES('+['?',...keys.map(()=>'?')].join(',')+')').bind(next.id,...keys.map(k=>next[k]));
 const event=db.prepare('INSERT INTO portal_issue_events(id,issue_id,at,actor,action,note,before_json,after_json) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),next.id,at,ctx.account.name,action,note,existing?JSON.stringify(item(existing)):null,JSON.stringify(item(next)));
 const results=await db.batch([write,event,issueAudit(db,ctx,'issue_'+action,next.id,next.title,existing?item(existing):null,item(next),1)]);if(!Number(results[0].meta.changes))reject(409,'This item changed in another window. Reopen it before saving.');
 return response({item:item(next)},existing?200:201);
}
async function bulkIssues(request,db,ctx,{response,reject,body}){
 const data=await body(request,64000),targets=data.items,patch=data.patch||{},deleting=data.action==='delete';
 if(deleting&&accountRole(ctx.account)!=='owner')reject(403,'Only the Owner can delete content');
 if(data.action!==undefined&&!deleting)reject(400,'Invalid bulk action');
 if(!Array.isArray(targets)||!targets.length||targets.length>500||new Set(targets.map(i=>i.id)).size!==targets.length||targets.some(i=>typeof i.id!=='string'||!Number.isInteger(i.revision)))reject(400,'Select between 1 and 500 distinct items');
 const keys=Object.keys(patch),allowed=['type','status','severity','category','subcategory','assignee','due_date','expected_date','addTags','removeTags'];
 if((!keys.length&&!deleting)||keys.some(k=>!allowed.includes(k))||(deleting&&keys.length))reject(400,'Choose fields to change');
 for(const [key,values]of [['type',issueTypes],['status',issueStatuses],['severity',issueSeverities]])if(key in patch&&!values.includes(patch[key]))reject(400,'Invalid '+key);
 for(const key of ['category','subcategory','assignee'])if(key in patch&&(typeof patch[key]!=='string'||patch[key].length>(key==='assignee'?160:100)))reject(400,'Invalid '+key);
 for(const key of ['due_date','expected_date'])if(key in patch&&!dateOK(patch[key]))reject(400,'Use valid dates');
 for(const key of ['addTags','removeTags'])if(key in patch&&(!Array.isArray(patch[key])||patch[key].length>20||patch[key].some(t=>typeof t!=='string'||!t.trim()||t.length>50)))reject(400,'Use up to 20 tags of 50 characters');
 const ids=targets.map(t=>t.id),rows=(await db.prepare('SELECT * FROM portal_issues WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results;
 if(rows.length!==targets.length||targets.some(t=>!rows.some(r=>r.id===t.id&&r.revision===t.revision&&!r.deleted_at)))reject(409,'One or more selected items changed or were deleted. Refresh the list and select them again. Nothing was changed.');
 const now=new Date().toISOString(),changes=rows.map(before=>{
  const after={...before};for(const key of keys.filter(k=>!['addTags','removeTags'].includes(k)))after[key]=typeof patch[key]==='string'?patch[key].trim():patch[key];
  const remove=new Set((patch.removeTags||[]).map(t=>t.trim().toLowerCase()));after.tags_json=JSON.stringify([...new Set([...JSON.parse(before.tags_json),...(patch.addTags||[]).map(t=>t.trim().toLowerCase())])].filter(t=>!remove.has(t)));
  if(JSON.parse(after.tags_json).length>20)reject(400,'An item would exceed 20 tags; remove some tags first');
  if(deleting)after.deleted_at=now;
  after.updated_by=ctx.account.name;after.updated_at=now;after.revision++;return{before,after,event:crypto.randomUUID()};
 });
 // The guard and all edits/events share one D1 transaction. If any revision
 // changed after preflight, no selected item or event can be written.
 for(const c of changes)c.after.completed_at=c.after.status==='Completed'?(c.before.completed_at||now):null;
 const guard=crypto.randomUUID(),payload=JSON.stringify(changes),fields=['type','status','severity','category','subcategory','assignee','due_date','expected_date','tags_json','updated_by','updated_at','revision','completed_at','deleted_at'];
 const result=await db.batch([
  db.prepare("INSERT INTO portal_issue_bulk_guard(id) SELECT ? WHERE (SELECT count(*) FROM portal_issues i JOIN json_each(?) v ON i.id=json_extract(v.value,'$.id') AND i.revision=json_extract(v.value,'$.revision') WHERE i.deleted_at IS NULL)=?").bind(guard,JSON.stringify(targets),targets.length),
  db.prepare("WITH edits AS (SELECT json_extract(value,'$.after.id') id,value FROM json_each(?)) UPDATE portal_issues SET "+fields.map(k=>k+"=(SELECT json_extract(value,'$.after."+k+"') FROM edits WHERE edits.id=portal_issues.id)").join(',')+' WHERE id IN (SELECT id FROM edits) AND EXISTS(SELECT 1 FROM portal_issue_bulk_guard WHERE id=?)').bind(payload,guard),
  db.prepare("INSERT INTO portal_issue_events(id,issue_id,at,actor,action,note,before_json,after_json) SELECT json_extract(value,'$.event'),json_extract(value,'$.after.id'),?,?,?,'',json_extract(value,'$.before'),json_extract(value,'$.after') FROM json_each(?) WHERE EXISTS(SELECT 1 FROM portal_issue_bulk_guard WHERE id=?)").bind(now,ctx.account.name,deleting?'bulk_deleted':'bulk_updated',payload,guard),
  issueAudit(db,ctx,deleting?'issue_bulk_deleted':'issue_bulk_updated',null,changes.length+' selected items',null,{ids,patch,action:deleting?'delete':'edit'},changes.length),
  db.prepare('DELETE FROM portal_issue_bulk_guard WHERE id=?').bind(guard)
 ]);
 if(!Number(result[0].meta.changes))reject(409,'A selected item changed before saving. Nothing was changed. Refresh and select the items again.');
 return response({updated:changes.length});
}
async function importReleases(request,db,ctx,{response,reject,body}){
 const data=await body(request);if(!Array.isArray(data.releaseIds)||!data.releaseIds.length||data.releaseIds.length>10||data.releaseIds.some(id=>typeof id!=='string'||id.length>160))reject(400,'Choose up to 10 published releases');
 const releases=(await db.prepare("SELECT * FROM portal_releases WHERE status='published' AND id IN ("+data.releaseIds.map(()=>'?').join(',')+')').bind(...data.releaseIds).all()).results;
 if(releases.length!==new Set(data.releaseIds).size)reject(400,'A published release was not found');
 const at=new Date().toISOString(),statements=[],imported=[];
 for(const release of releases){
  const notes=JSON.parse(release.notes_json);if(!Array.isArray(notes))continue;
  for(const [index,note]of notes.entries()){
   const title=String(note.title||note.summary||note.text||'').trim().slice(0,180);if(!title)continue;
   const sourceKey=release.id+':'+index,prior=await db.prepare('SELECT id FROM portal_issues WHERE source_key=?').bind(sourceKey).first();if(prior)continue;
   const all=[title,note.summary,note.text].filter(Boolean).join('\n'),lower=all.toLowerCase();
   const type=/fixed|correction|failures/.test(lower)?'Bug':/manual|documentation|user guide/.test(title.toLowerCase())?'Task':'Improvement';
   const category=/manual|documentation|user guide/i.test(title)?'Documentation':/radio/i.test(title)?'Avionics':/dcs/i.test(title)?'Compatibility':/akkor/i.test(title)?'Protection':/lamp/i.test(title)?'Visuals':'Flight Operations';
   const subcategory={Documentation:'Manuals',Avionics:'Radio',Compatibility:'DCS',Protection:'AKKOR',Visuals:'Model','Flight Operations':'Autopilot'}[category];
   const tags=['release-import','v'+release.version,...(category==='Documentation'?['manual']:category==='Flight Operations'?['autopilot','route-tracking']:category==='Avionics'?['radio']:category==='Protection'?['akkor','aps','hook']:category==='Compatibility'?['dcs','native-adapters']:['rear-lamps','model'])];
   const complete=release.published_at;if(!complete||!Number.isFinite(Date.parse(complete)))reject(400,'Release has no valid publication date');
   const i={id:crypto.randomUUID(),mod_id:release.mod_id,title,description:all+'\n\nImported from published release '+release.version+'. Completion reference: the recorded publication date; an exact work completion time was not recorded. No due date or estimate was supplied.',type,severity:category==='Documentation'?'Low':'Medium',status:'Completed',category,subcategory,tags_json:JSON.stringify(tags),submitter:'Release notes',assignee:'',due_date:null,expected_date:null,created_by:ctx.account.name,created_at:at,updated_by:ctx.account.name,updated_at:at,revision:1,deleted_at:null,completed_at:complete,source_release_id:release.id,source_version:release.version,source_key:sourceKey};
   const keys=Object.keys(i);statements.push(db.prepare('INSERT OR IGNORE INTO portal_issues('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>i[k])));
   statements.push(db.prepare("INSERT INTO portal_issue_events(id,issue_id,at,actor,action,note,after_json) SELECT ?,?,?,?,'release_imported',?,? WHERE changes()=1").bind(crypto.randomUUID(),i.id,at,ctx.account.name,'Completion date references publication of '+release.version+'; severity is an initial tracking classification, not recorded historical severity.',JSON.stringify(item(i))));statements.push(issueAudit(db,ctx,'issue_release_imported',i.id,i.title,null,item(i),1));imported.push(i);
  }
 }
 if(statements.length>80)reject(400,'Import fewer releases at once');
 const results=statements.length?await db.batch(statements):[];
 return response({imported:results.filter((r,n)=>n%3===0&&Number(r.meta.changes)).length,items:imported.map(item)});
}
function issueAudit(db,ctx,action,id,title,before,after,count){
 return db.prepare('INSERT INTO portal_audit(id,at,actor_id,actor_name,subject_id,subject_name,kind,action,ip,session_ref,before_json,after_json,reason) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=?').bind(crypto.randomUUID(),new Date().toISOString(),ctx.account.id,ctx.account.name,id,title,'issue',action,ctx.ip,ctx.session?.audit_id||'',before?JSON.stringify(before):null,after?JSON.stringify(after):null,'Admin issue tracker',count);
}
