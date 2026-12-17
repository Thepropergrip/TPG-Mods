import {helperWithheld} from './helper-security.mjs';
// The small updater is private database content, never a public site asset.
// The caller must complete the normal session/assignment/download-grant checks.
export async function portalHelper(db,file,range){
 if(helperWithheld(file.sha256))throw Error('Updater withheld: unresolved Windows Defender malware detection');
 const meta=await db.prepare('SELECT * FROM portal_helper_files WHERE sha256=?').bind(file.sha256).first();
 if(!meta)return null;
 if(meta.size!==file.size||meta.size<1||meta.size>1048576||meta.parts<1||meta.parts>32)throw Error('Private updater metadata does not match the release');
 const result=await db.prepare('SELECT part,data_base64 FROM portal_helper_parts WHERE sha256=? ORDER BY part').bind(file.sha256).all();
 if(result.results.length!==meta.parts||result.results.some((r,i)=>r.part!==i))throw Error('Private updater upload is incomplete');
 const bytes=Uint8Array.from(atob(result.results.map(r=>r.data_base64).join('')),c=>c.charCodeAt(0));
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(bytes.length!==meta.size||sha!==file.sha256)throw Error('Private updater checksum does not match the release');
 let start=0,end=bytes.length-1;
 if(range){const match=range.match(/^bytes=(\d*)-(\d*)$/);if(!match||!match[1]&&!match[2])return new Response(null,{status:416});
  if(!match[1])start=Math.max(0,bytes.length-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=bytes.length)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+bytes.length}});
 }
 const headers={'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','Accept-Ranges':'bytes','Content-Length':String(end-start+1),'X-Content-Type-Options':'nosniff','Content-Disposition':'attachment; filename="TPG Raider Updater Tool.exe"'};
 if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;
 return new Response(bytes.slice(start,end+1),{status:range?206:200,headers});
}
