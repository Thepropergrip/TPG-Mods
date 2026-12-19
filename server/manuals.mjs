const publicManual=row=>row?{filename:row.filename,size:row.size,sha256:row.sha256,lastUpdated:row.document_date,revision:row.revision}:null;
export async function manualRoute(request,env,ctx,path,{response,reject,body,requireMod,driveToken,audit,integration}){
 const db=env.PORTAL_DB,admin=path==='/admin/manuals';if(admin&&ctx.account.role!=='admin')reject(403,'Request rejected');
 const mod=await requireMod(db,ctx.account,new URL(request.url).searchParams.get('mod')||'raider');
 const current=await db.prepare('SELECT * FROM portal_manuals WHERE mod_id=?').bind(mod.id).first();
 if(path==='/manuals/info'&&request.method==='GET')return response({manual:publicManual(current)});
 if(path==='/manuals/download'&&request.method==='GET'){
  if(!current)reject(404,'Owner’s manual is not available');
  const headers={Authorization:'Bearer '+await driveToken(env)},range=request.headers.get('Range');if(range){if(!/^bytes=\d*-\d*$/.test(range))reject(416,'Invalid download range');headers.Range=range;}
  const upstream=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(current.drive_id)+'?alt=media',{headers});
  if(![200,206].includes(upstream.status))reject(502,'Manual download is temporarily unavailable');
  const filename=current.filename.replace(/[^A-Za-z0-9._ -]/g,'_');
  const out=new Headers({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'});
  for(const key of ['Content-Length','Content-Range'])if(upstream.headers.has(key))out.set(key,upstream.headers.get(key));
  await audit(db,ctx,'manual_downloaded','manual',ctx.account,null,{modId:mod.id,filename:current.filename,documentDate:current.document_date,revision:current.revision}).run();
  return new Response(upstream.body,{status:upstream.status,headers:out});
 }
 if(!admin)reject(405,'Method not allowed');
 const folders=(await db.prepare('SELECT drive_folder FROM portal_manual_folders WHERE mod_id=? UNION SELECT drive_folder FROM portal_manual_upload_folders WHERE mod_id=?').bind(mod.id,mod.id).all()).results;const folder=folders[0];
 if(request.method==='GET'){
  let files=[],warning='';if(folder){try{const query=new URLSearchParams({q:"("+folders.map(f=>"'"+f.drive_folder+"' in parents").join(" or ")+") and trashed=false and mimeType='application/pdf'",fields:'files(id,name,size,modifiedTime,sha256Checksum),nextPageToken',pageSize:'100',orderBy:'modifiedTime desc'});const r=await fetch('https://www.googleapis.com/drive/v3/files?'+query,{headers:{Authorization:'Bearer '+await driveToken(env)}});if(!r.ok)throw Error('Drive listing unavailable');const value=await r.json();files=value.files||[];if(value.nextPageToken)warning='Showing the 100 most recently modified PDFs.';}catch{warning='Could not refresh the Drive PDF list. The currently published manual is unchanged.';}}
  const config=await integration(env);return response({uploadConfigured:!!config.clientId,uploadConnected:!!(config.refreshToken&&config.serviceAccount),manual:current?{...publicManual(current),driveId:current.drive_id,updatedBy:current.updated_by}:null,files,folderUrl:folder?'https://drive.google.com/drive/folders/'+folder.drive_folder:null,warning});
 }
 if(request.method!=='PUT')reject(405,'Method not allowed');
 if(!folder)reject(409,'Private manual storage is not configured for this mod');
 const data=await body(request);if(!Number.isInteger(data.revision)||data.revision!==(current?.revision||0))reject(409,'The manual changed. Refresh before publishing.');
 if(typeof data.driveId!=='string'||!/^[A-Za-z0-9_-]{10,160}$/.test(data.driveId)||typeof data.lastUpdated!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(data.lastUpdated)||!Number.isFinite(Date.parse(data.lastUpdated+'T12:00:00Z'))||new Date(data.lastUpdated+'T12:00:00Z').toISOString().slice(0,10)!==data.lastUpdated)reject(400,'Choose a PDF and valid last-updated date');
 const r=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(data.driveId)+'?fields=id,name,mimeType,size,sha256Checksum,parents,trashed,permissions(type,role)',{headers:{Authorization:'Bearer '+await driveToken(env)}});if(!r.ok)reject(400,'The portal cannot read this PDF from Drive');const file=await r.json();
 if(file.trashed||file.mimeType!=='application/pdf'||!folders.some(f=>file.parents?.includes(f.drive_folder))||!file.name?.toLowerCase().endsWith('.pdf')||!Number.isSafeInteger(Number(file.size))||Number(file.size)<5||Number(file.size)>536870912||!/^[a-f0-9]{64}$/i.test(file.sha256Checksum||'')||file.permissions?.some(p=>p.type==='anyone'||p.type==='domain'))reject(400,'Choose a private PDF from this mod’s Drive folder (up to 512 MB)');
 const values=[file.id,file.name.slice(0,200),Number(file.size),file.sha256Checksum.toLowerCase(),data.lastUpdated,(current?.revision||0)+1,ctx.at,ctx.account.name];
 const write=current?db.prepare('UPDATE portal_manuals SET drive_id=?,filename=?,size=?,sha256=?,document_date=?,revision=?,updated_at=?,updated_by=? WHERE mod_id=? AND revision=?').bind(...values,mod.id,current.revision):db.prepare('INSERT OR IGNORE INTO portal_manuals(drive_id,filename,size,sha256,document_date,revision,updated_at,updated_by,mod_id) VALUES(?,?,?,?,?,?,?,?,?)').bind(...values,mod.id);
 const results=await db.batch([write]);if(!Number(results[0].meta.changes))reject(409,'The manual changed. Refresh before publishing.');
 await audit(db,ctx,'manual_published','manual',ctx.account,current?publicManual(current):null,{modId:mod.id,filename:file.name,lastUpdated:data.lastUpdated,revision:values[5]}).run();
 return response({manual:publicManual(await db.prepare('SELECT * FROM portal_manuals WHERE mod_id=?').bind(mod.id).first())});
}
