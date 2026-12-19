export const accountRole=row=>row?.role==='admin'?(row.access_level==='owner'?'owner':'admin'):(row?.access_level==='viewer'?'viewer':'tester');
export function enforceAccess(ctx,path,method,reject){
 const role=accountRole(ctx.account);
 if(role==='viewer'&&!(method==='GET'&&['/me','/mods','/portal','/alerts'].includes(path))&&!(method==='POST'&&path==='/logout'))reject(403,'This account has view-only portal access');
 if(role==='admin'){
  if(method==='DELETE')reject(403,'Only the Owner can delete content');
  if(path.startsWith('/drive/')||path==='/admin/code'||path.startsWith('/admin/login-limits')||path==='/admin/settings'&&method!=='GET')reject(403,'Only the Owner can change these settings');
 }
}
