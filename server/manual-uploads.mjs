// Small authenticated chunks keep large manuals below proxy request limits.
export const MANUAL_CHUNK=4*1024*1024;
export async function manualUploadRoute(request,env,ctx,{response,reject,body,requireMod,driveToken,audit,integration,encryptedConfig,decryptConfig}){
 if(ctx.account.role!=='admin')reject(403,'Request rejected');
 const db=env.PORTAL_DB,params=new URL(request.url).searchParams,mod=await requireMod(db,ctx.account,params.get('mod')||'raider');
 const config=await integration(env);
 if(!config.refreshToken||!config.serviceAccount)reject(409,'Connect Google Drive uploads in Drive connection first. Existing downloads remain available.');
 const auth=async()=>({Authorization:'Bearer '+await driveToken(env,true)});
 if(request.method==='POST'){
  const data=await body(request);
  if(typeof data.filename!=='string'||!data.filename.toLowerCase().endsWith('.pdf')||data.filename.length>200||/[\x00-\x1f\\/]/.test(data.filename)||!Number.isSafeInteger(data.size)||data.size<5||data.size>536870912)reject(400,'Choose a PDF up to 512 MB');
  await db.prepare('DELETE FROM portal_manual_uploads WHERE expires_at<?').bind(ctx.at).run();
  const pending=await db.prepare('SELECT count(*) n FROM portal_manual_uploads WHERE account_id=? AND drive_id IS NULL').bind(ctx.account.id).first();if(pending.n>=5)reject(409,'Finish or cancel an existing upload first');
  const headers=await auth();
  let folder=await db.prepare('SELECT drive_folder FROM portal_manual_upload_folders WHERE mod_id=?').bind(mod.id).first();
  if(!folder){
   // drive.file can create its own private folder without access to unrelated files.
   const created=await fetch('https://www.googleapis.com/drive/v3/files?fields=id',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({name:'TPG Portal Manuals · '+mod.name,mimeType:'application/vnd.google-apps.folder'})});
   if(!created.ok)reject(502,'Could not create private manual storage');const value=await created.json();
   if(!/^[A-Za-z0-9_-]{10,160}$/.test(value.id||''))reject(502,'Could not create private manual storage');
   const share=await fetch('https://www.googleapis.com/drive/v3/files/'+value.id+'/permissions?sendNotificationEmail=false',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({type:'user',role:'reader',emailAddress:config.serviceAccount.client_email})});
   if(!share.ok)reject(502,'Could not give the portal read access to its manual folder');
   await db.prepare('INSERT OR IGNORE INTO portal_manual_upload_folders(mod_id,drive_folder) VALUES(?,?)').bind(mod.id,value.id).run();
   folder=await db.prepare('SELECT drive_folder FROM portal_manual_upload_folders WHERE mod_id=?').bind(mod.id).first();
  }
  const meta=await fetch('https://www.googleapis.com/drive/v3/files/'+folder.drive_folder+'?fields=id,trashed,permissions(type,role)',{headers});
  if(!meta.ok)reject(409,'Reconnect Google Drive uploads to access the manual folder');const folderMeta=await meta.json();
  if(folderMeta.trashed||!folderMeta.permissions?.length||folderMeta.permissions.some(p=>['anyone','domain'].includes(p.type)))reject(409,'The manual upload folder must remain private');
  const start=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Upload-Content-Type':'application/pdf','X-Upload-Content-Length':String(data.size)},body:JSON.stringify({name:data.filename,mimeType:'application/pdf',parents:[folder.drive_folder]})});
  const location=start.headers.get('Location');
  if(!start.ok||!location)reject(502,'Could not start the PDF upload');
  const url=new URL(location);if(url.origin!=='https://www.googleapis.com'||url.pathname!=='/upload/drive/v3/files')reject(502,'Invalid upload response');
  const id=crypto.randomUUID();await db.prepare('INSERT INTO portal_manual_uploads(id,mod_id,account_id,filename,size,session_encrypted,expires_at) VALUES(?,?,?,?,?,?,?)').bind(id,mod.id,ctx.account.id,data.filename,data.size,await encryptedConfig(env,{url:location}),new Date(Date.now()+86400000).toISOString()).run();
  return response({id,uploaded:0,size:data.size,chunkSize:MANUAL_CHUNK},201);
 }
 const job=await db.prepare('SELECT * FROM portal_manual_uploads WHERE id=? AND mod_id=? AND account_id=? AND expires_at>?').bind(params.get('id')||'',mod.id,ctx.account.id,ctx.at).first();if(!job)reject(404,'Upload expired or unavailable. Choose the PDF again.');
 if(request.method==='DELETE'){await db.prepare('DELETE FROM portal_manual_uploads WHERE id=?').bind(job.id).run();return response({cancelled:true});}
 if(!['GET','PUT'].includes(request.method))reject(405,'Method not allowed');
 const result=()=>response({id:job.id,uploaded:job.uploaded,size:job.size,complete:!!job.drive_id,driveId:job.drive_id||null});
 if(job.drive_id)return result();
 const lease=Date.now(),locked=await db.prepare('UPDATE portal_manual_uploads SET lease_until=? WHERE id=? AND lease_until<?').bind(lease+120000,job.id,lease).run();if(!Number(locked.meta.changes))reject(409,'Upload is still processing. Wait a moment and retry.');
 try{
  const headers=await auth(),{url}=await decryptConfig(env,job.session_encrypted);
  let upstream=await fetch(url,{method:'PUT',headers:{...headers,'Content-Length':'0','Content-Range':'bytes */'+job.size},body:new Uint8Array()});
  const accept=async r=>{
   if(r.status===308){const range=r.headers.get('Range');if(range&&!/^bytes=0-\d+$/.test(range))reject(502,'Unexpected upload progress');job.uploaded=range?Number(range.split('-')[1])+1:0;if(job.uploaded>job.size)reject(502,'Unexpected upload progress');}
   else if(r.ok){const value=await r.json();if(!/^[A-Za-z0-9_-]{10,160}$/.test(value.id||''))reject(502,'Invalid completed upload');job.drive_id=value.id;job.uploaded=job.size;}
   else reject([404,410].includes(r.status)?410:502,'Google upload is unavailable. Retry, or choose the PDF again.');
   await db.prepare('UPDATE portal_manual_uploads SET uploaded=?,drive_id=? WHERE id=?').bind(job.uploaded,job.drive_id||null,job.id).run();
  };
  await accept(upstream);
  if(request.method==='GET'||job.drive_id)return result();
  const offset=Number(params.get('offset'));if(!Number.isSafeInteger(offset)||offset<0)reject(400,'Invalid upload offset');
  if(offset!==job.uploaded)return result(); // A retry may have reached Drive even if its response was lost.
  const length=Number(request.headers.get('Content-Length'));if(length>MANUAL_CHUNK)reject(413,'Upload chunk is too large');
  const reader=request.body?.getReader();if(!reader)reject(400,'Missing PDF data');let count=0,chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>MANUAL_CHUNK){await reader.cancel();reject(413,'Upload chunk is too large');}chunks.push(value);}
  if(count!==Math.min(MANUAL_CHUNK,job.size-job.uploaded))reject(400,'Incomplete upload chunk');
  const bytes=new Uint8Array(count);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
  if(offset===0&&new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')reject(400,'This file is not a PDF');
  upstream=await fetch(url,{method:'PUT',headers:{...headers,'Content-Type':'application/pdf','Content-Length':String(count),'Content-Range':'bytes '+offset+'-'+(offset+count-1)+'/'+job.size},body:bytes});await accept(upstream);
  if(job.drive_id)await audit(db,ctx,'manual_uploaded','manual',ctx.account,null,{modId:mod.id,filename:job.filename,size:job.size}).run();
  return result();
 }finally{await db.prepare('UPDATE portal_manual_uploads SET lease_until=0 WHERE id=? AND lease_until=?').bind(job.id,lease+120000).run();}
}
