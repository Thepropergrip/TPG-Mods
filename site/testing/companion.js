const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={matching:'Matches latest',changed:'Different / needs replacement',missing:'New / missing',safety:'DLL safety replacement',present:'Filename present'};
export function mountCompanion(container,{api,modId,mode='mod',releases=[],onReport=()=>{}}){
 const state={busy:false};let job,timer,disposed=false,rows=[],shown=50,last='',polling=false,refreshAt=0,launched=false,stage='waiting',starting=false,epoch=0;
 const kb=mode==='kneeboard',windows=/Windows/i.test(navigator.userAgent),startLabel=kb?'Start Kneeboard Check':'Start Raider Update';
 container.innerHTML='<section class="process-panel"><p class="process-label">Automatic install</p><h3>'+(kb?'Add or replace Raider kneeboards':'Auto Update or Repair')+'</h3><p>'+(kb?'Checks Raider’s KNEEBOARD folder. Add keeps pages with existing filenames. Overwrite replaces current-release pages and keeps other pages.':'Checks your Raider installation and downloads only the files it needs. Kneeboards are left alone.')+'</p><ol class="updater-steps"><li>Close DCS. First use only: download and open <strong>TPG Raider Updater Tool.exe</strong> to complete setup.</li><li>Choose <strong>'+startLabel+'</strong> below. Allow your browser to open it if asked.</li><li>Review the comparison here, then choose an install action.</li></ol><p class="small">The same helper handles mod updates and kneeboards. Keep its window open. It stores backups inside Raider.</p><div class="helper-download"><p><strong>First Use? Download the Raider Updater below:</strong></p><a class="btn" data-helper-setup hidden>Download Raider Update Tool</a><p class="small">First use or a tool update: download and open the EXE.</p></div><div class="row helper-launch"><a class="btn primary" data-helper-open hidden>'+startLabel+'</a></div><progress data-helper-progress class="helper-progress" aria-label="File check progress" hidden></progress><p data-helper-status class="notice" role="status">Preparing your check...</p><p data-helper-version class="version-summary"></p><section data-helper-comparison hidden><h3>What this check found</h3><p data-helper-summary></p><label class="field">Find a file<input data-helper-filter type="search" placeholder="Filename, missing, different or matching"></label><div data-helper-files class="comparison-list"></div><button class="textbtn" data-helper-more hidden>Show more files</button></section><div class="helper-actions">'+(kb?'<button class="btn primary" data-helper-command="add" disabled>Add missing filenames</button><button class="btn" data-helper-command="overwrite" disabled>Overwrite current-release pages</button>':'<button class="btn primary" data-helper-command="apply" disabled>Apply update or repair</button>')+'<button class="btn" data-helper-command="restore" disabled>Restore previous files</button></div><p class="small" data-helper-explanation>The install buttons become available after the helper connects and finishes its check.</p><div class="helper-maintenance"><a class="btn" data-helper-uninstall href="tpg-raider://uninstall">Uninstall Raider Updater Tool</a><p class="small">Removes installed updater versions from all Raider profiles. Your mod, kneeboards and saved backups are kept.</p></div></section>';
 const $=selector=>container.querySelector(selector),status=text=>{$('[data-helper-status]').textContent=text;};
 function display(){
  const q=$('[data-helper-filter]').value.toLowerCase();const selected=rows.filter(r=>(r.path+' '+labels[r.status]).toLowerCase().includes(q));
  $('[data-helper-files]').innerHTML=selected.slice(0,shown).map(r=>'<div class="comparison-row '+(!['matching','present'].includes(r.status)?'file-difference':'')+'"><div><strong>'+escape(r.path)+'</strong></div><span class="comparison-state">'+escape(labels[r.status])+'</span></div>').join('');
  $('[data-helper-more]').hidden=selected.length<=shown;
 }
 async function poll(){
  if(disposed||!container.isConnected||!job||polling)return;
  polling=true;const id=job.id,generation=epoch;
  try{
   const value=await api('/companion/jobs/'+id),report=value.report;
   if(disposed||job?.id!==id||generation!==epoch)return;stage=value.stage;
   if(value.stage==='waiting'&&Date.now()>=refreshAt){
    try{const links=await api('/companion/jobs/'+job.id,{method:'POST',body:{renewLink:true}});if(!disposed){$('[data-helper-open]').href=links.launch;launched=false;$('[data-helper-setup]').href=links.setup;}refreshAt=Date.now()+240000;}catch{}
   }
   state.busy=!value.offline&&(value.pending||['analyzing','downloading','installing'].includes(value.stage));
   $('[data-helper-progress]').hidden=!state.busy;
   for(const control of [$('[data-helper-open]'),$('[data-helper-uninstall]')]){control.setAttribute('aria-disabled',String(state.busy));control.classList.toggle('disabled',state.busy);}
   if(value.offline){status('Raider tools are no longer connected. Choose '+startLabel+' to reconnect.');state.busy=false;}
   else status(report.message||(value.stage==='waiting'?'Complete first-use setup if needed, then choose '+startLabel+' to start this check.':'Checking Raider files...'));
   if(report.rows){
    onReport(report);
    const signature=JSON.stringify(report.rows);if(signature!==last){last=signature;rows=report.rows.slice().sort((a,b)=>Number(['matching','present'].includes(a.status))-Number(['matching','present'].includes(b.status))||a.path.localeCompare(b.path));display();}
    $('[data-helper-comparison]').hidden=false;
    const changed=rows.filter(r=>!['matching','present'].includes(r.status));
    $('[data-helper-summary]').textContent=changed.length+' '+(kb?'missing filenames':'files need replacement')+' · '+(rows.length-changed.length)+' '+(kb?'filenames already present':'matching or present')+(kb?'': ' · '+(changed.reduce((n,r)=>n+r.bytes,0)/1048576).toFixed(1)+' MB to download');
    const index=releases.findIndex(r=>r.version===report.installedVersion);let behind=index===0?'Current version':index>0?index+' recorded release'+(index===1?'':'s')+' behind':'Earlier version is outside the recorded release history';
    const from=String(report.installedVersion||'').split('.'),to=String(report.latestVersion||'').split('.');
    if(index<0&&from.length===to.length&&from.slice(0,-1).join('.')===to.slice(0,-1).join('.')&&/^\d+$/.test(from.at(-1))&&Number(to.at(-1))>Number(from.at(-1)))behind=(Number(to.at(-1))-Number(from.at(-1)))+' numbered versions behind; some notes are unavailable';
    $('[data-helper-version]').textContent='Installed: '+report.installedVersion+' · Latest: '+report.latestVersion+' · '+behind;
   }
   const baseReady=!value.offline&&!state.busy&&['analyzed','complete','failed'].includes(value.stage),ready=baseReady&&!!report.rows;
   container.querySelectorAll('[data-helper-command]').forEach(button=>{const cmd=button.dataset.helperCommand;button.disabled=cmd==='restore'?(!baseReady||!report.canRestore):(!ready||(cmd==='add'?!rows.some(r=>r.status==='missing'):cmd==='apply'?!rows.some(r=>!['matching','present'].includes(r.status)):false));});
   $('[data-helper-explanation]').textContent=value.offline?'Reconnect the helper before installing.':!ready?'Keep the helper open and wait for the check to finish.':kb?(rows.some(r=>r.status==='missing')?'Add installs missing filenames only. Overwrite replaces the current-release pages. Other pages are kept.':'All current filenames are present. Add has nothing to install. Overwrite is available to replace their contents.'):rows.some(r=>!['matching','present'].includes(r.status))?'Close DCS, then apply the checked files. A backup is saved first.':'The checked files are current. DLLs marked Filename present were checked for presence.';
   const close=container.closest('dialog')?.querySelector('.close');if(close)close.disabled=state.busy;
  }catch(error){if(disposed||generation!==epoch)return;status(error.message);state.busy=false;container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);clearInterval(timer);}
  finally{polling=false;}
 }
 async function start(){
  if(state.busy||starting)return false;starting=true;epoch++;clearInterval(timer);rows=[];last='';$('[data-helper-comparison]').hidden=true;
  container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);
  if(!windows){status('Automatic installation requires a Windows PC with DCS. Regular downloads remain available.');starting=false;$('[data-helper-uninstall]').hidden=true;return false;}
  try{job=await api('/companion/jobs',{method:'POST',body:{modId,mode}});refreshAt=Date.now()+240000;launched=false;stage='waiting';if(disposed)return false;$('[data-helper-open]').href=job.launch;$('[data-helper-open]').hidden=false;$('[data-helper-setup]').href=job.setup;$('[data-helper-setup]').hidden=false;status('Complete first-use setup if needed, then choose '+startLabel+' to start this check.');timer=setInterval(poll,3000);await poll();return true;}catch(error){status(error.message);return false;}finally{starting=false;}
 }
 $('[data-helper-open]').onclick=async event=>{
  if(state.busy||starting){event.preventDefault();return;}
  if(launched||stage!=='waiting'){
   event.preventDefault();if(!await start())return;launched=true;window.location.assign(job.launch);
  }else{launched=true;}
 };
 $('[data-helper-uninstall]').onclick=async event=>{
  if(state.busy||starting){event.preventDefault();return;}
  event.preventDefault();clearInterval(timer);launched=true;
  if(job)try{await api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}});}catch{}
  window.location.assign('tpg-raider://uninstall');status('Confirm uninstall in the Raider Updater Tool window.');
 };
 $('[data-helper-filter]').oninput=()=>{shown=50;display();};$('[data-helper-more]').onclick=()=>{shown+=100;display();};
 container.querySelectorAll('[data-helper-command]').forEach(button=>button.onclick=async()=>{
  if(state.busy||!job)return;const command=button.dataset.helperCommand;
  if(!confirm(command==='restore'?'Close DCS. Restore the files saved before the last change?':command==='overwrite'?'Close DCS. Replace all current-release kneeboard pages? Other pages will be kept.':'Close DCS before continuing. Install the checked files now?'))return;
  state.busy=true;container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);
  try{await api('/companion/jobs/'+job.id,{method:'POST',body:{command}});status('Action sent to Raider tools...');}catch(error){state.busy=false;status(error.message);}
 });
 state.dispose=()=>{disposed=true;clearInterval(timer);if(job&&!state.busy)api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}}).catch(()=>{});};
 start();return state;
}
