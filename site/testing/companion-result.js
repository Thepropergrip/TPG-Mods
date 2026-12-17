const unchanged=r=>['matching','present'].includes(r.status);
export function resultSummary(report,kb=false){
 const rows=report.rows||[],needed=rows.filter(r=>!unchanged(r)),n=needed.length;
 if(report.stage==='failed')return {kind:'error',title:'The check or update could not finish',detail:report.message||'Start a new check to try again.',needed:n};
 if(!rows.length)return {kind:'waiting',title:'Waiting for file results',detail:'Keep the Raider Updater Tool open.',needed:0};
 const count=n+' file'+(n===1?'':'s');
 if(n)return {kind:'attention',title:kb?'Kneeboard pages are missing':'Update or repair needed',detail:kb?count+' missing. Add them below, or overwrite the current-release pages.':count+' need updating or repair · '+(needed.reduce((sum,r)=>sum+r.bytes,0)/1048576).toFixed(1)+' MB to download. Your other files will be kept.',needed:n};
 if(kb)return {kind:'success',title:report.stage==='complete'?'Kneeboard update complete':'Kneeboard filenames are all present',detail:report.stage==='complete'?report.message:'All '+rows.length+' current filenames are present. This check compares names, not page contents.',needed:0};
 if(report.installedVersion!==report.latestVersion)return {kind:'attention',title:'Version could not be confirmed',detail:'Start a new check before making changes.',needed:0};
 return {kind:'success',title:report.stage==='complete'?'Raider update complete':'Your Raider files are up to date',detail:report.stage==='complete'?'The required files were installed and verified. No further update or repair is needed.':'Your installed version matches the latest release. No update or repair is needed.',needed:0};
}
