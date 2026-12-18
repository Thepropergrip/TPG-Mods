import {resultSummary} from './companion-result.js';
import {securityBadgeHTML,wireSecurityBadge} from './security-badge.js';
import {companionHelp,showHelpTopic,wireHelpTopics} from './companion-help.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={matching:'Matches latest',changed:'Different / needs replacement',missing:'New / missing',safety:'DLL safety replacement',present:'Filename present'};
export function mountCompanion(container,{api,modId,mode='mod',releases=[],onReport=()=>{},onClose=()=>{}}){
 const state={busy:false};let job,timer,disposed=false,rows=[],shown=50,last='',polling=false,refreshAt=0,launched=false,stage='waiting',starting=false,sending=false,epoch=0;
 const kb=mode==='kneeboard',windows=/Windows/i.test(navigator.userAgent),startLabel=kb?'Start Kneeboard Check':'Start Raider Update';
 container.innerHTML=`<section class="process-panel"><div class="helper-heading"><p class="process-label">Automatic install</p>${securityBadgeHTML(kb?'ms-analysis-kneeboard':'ms-analysis-raider')}<button class="btn secondary" data-helper-help aria-expanded="false">Help · step by step</button></div><section data-helper-help-panel hidden>${companionHelp()}</section><section data-helper-result class="helper-result" role="status" aria-live="polite" hidden><div class="helper-result-icon" data-helper-icon aria-hidden="true"></div><div class="helper-result-copy"><h3 data-helper-title></h3><p data-helper-summary></p><p data-helper-version class="result-version"></p><div class="helper-actions">${kb?'<button class="btn primary" data-helper-command="add" disabled>Add missing Pages</button><button class="btn" data-helper-command="overwrite" disabled>Overwrite current-release pages</button>':'<button class="btn primary" data-helper-command="apply" hidden disabled>Apply update or repair</button>'}<button class="btn primary" data-helper-reconnect hidden>${startLabel}</button><button class="btn secondary" data-helper-close>Close</button></div></div></section><div data-helper-start><h3>${kb?'Add or replace Raider kneeboards':'Auto Update or Repair'}</h3><p>${kb?'Checks Raider’s KNEEBOARD folder. Add keeps your existing pages. Overwrite replaces current-release pages and keeps other pages.':'Checks your Raider installation and downloads only the files it needs. Kneeboards are left alone.'}</p><p class="notice helper-requirement">Use of updater requires you have a TPG Raider installed in your DCS mod folder. If this is your first time, go back and use full mod download option.</p><ol class="updater-steps"><li>Close DCS. First use only: download and open <strong>TPG Raider Updater Tool.exe</strong> to complete setup.</li><li>Choose <strong>${startLabel}</strong> below. Allow your browser to open it if asked.</li><li>${kb?'Choose Add missing Pages or Overwrite current-release pages in the result. Keep the Raider tool open until installation finishes.':'Read the result. A green check means no mod repair is needed. If changes are needed, use the action at the top. Keep the Raider tool open until installation finishes.'}</li></ol><div class="helper-download"><p><strong>First Use? Download the Raider Updater below:</strong></p><a class="btn" data-helper-setup hidden>Download Raider Update Tool</a><p class="small">First use or a tool update: close any Raider Updater windows, then download and open the EXE.</p><button class="textbtn" data-context-help="download">Help with download and setup</button></div><div class="row helper-launch"><a class="btn primary" data-helper-open hidden>${startLabel}</a><button class="textbtn" data-context-help="check">Help starting the check</button></div></div><progress data-helper-progress class="helper-progress" aria-label="File check progress" hidden></progress><p data-helper-status class="notice" role="status">Preparing your check...</p><details data-helper-comparison class="helper-file-details" hidden><summary data-helper-file-heading>View file details</summary><div data-helper-files class="comparison-list"></div><button class="textbtn" data-helper-more hidden>Show more files</button></details><p data-helper-explanation class="helper-explanation" hidden></p><div class="helper-maintenance"><a class="btn" data-helper-uninstall href="tpg-raider://uninstall">Uninstall Raider Updater Tool</a><p class="small">Removes installed updater versions from all Raider profiles. Your mod and kneeboards are kept.</p></div></section>`;
 const disposeBadge=wireSecurityBadge(container);
 const $=selector=>container.querySelector(selector),status=text=>{$('[data-helper-status]').hidden=false;$('[data-helper-status]').textContent=text;};
 function display(){
  const selected=rows;
  $('[data-helper-files]').innerHTML=selected.slice(0,shown).map(r=>'<div class="comparison-row '+(!['matching','present'].includes(r.status)?'file-difference':'')+'"><div><strong>'+escape(r.path)+'</strong></div><span class="comparison-state">'+escape(labels[r.status])+'</span></div>').join('');
  $('[data-helper-more]').hidden=selected.length<=shown;
 }
 async function poll(){
  if(disposed||!container.isConnected||!job||polling)return;
  polling=true;const id=job.id,generation=epoch,sendingAtRequest=sending;
  try{
   const value=await api('/companion/jobs/'+id),report=value.report;
   if(disposed||job?.id!==id||generation!==epoch||sendingAtRequest&&!sending)return;stage=value.stage;
   if(value.stage==='waiting'&&Date.now()>=refreshAt){
    try{const links=await api('/companion/jobs/'+job.id,{method:'POST',body:{renewLink:true}});if(!disposed){$('[data-helper-open]').href=links.launch;launched=false;$('[data-helper-setup]').href=links.setup;}refreshAt=Date.now()+240000;}catch{}
   }
   const offline=value.offline&&!report.toolClosed;
   state.busy=sending||(!offline&&(value.pending||['analyzing','downloading','installing'].includes(value.stage)));
   $('[data-helper-progress]').hidden=!state.busy;
   for(const control of [$('[data-helper-open]'),$('[data-helper-uninstall]')]){control.setAttribute('aria-disabled',String(state.busy));control.classList.toggle('disabled',state.busy);}
   if(offline){status('Raider tools are no longer connected. Choose '+startLabel+' to reconnect.');state.busy=sending;}
   else status(report.message||(value.stage==='waiting'?'Complete first-use setup if needed, then choose '+startLabel+' to start this check.':'Checking Raider files...'));
   if(report.rows){
    onReport(report);
    const signature=JSON.stringify(report.rows);if(signature!==last){last=signature;rows=report.rows.slice().sort((a,b)=>Number(['matching','present'].includes(a.status))-Number(['matching','present'].includes(b.status))||a.path.localeCompare(b.path));display();}
    $('[data-helper-comparison]').hidden=false;
    const index=releases.findIndex(r=>r.version===report.installedVersion);let behind=index===0?'Current version':index>0?index+' recorded release'+(index===1?'':'s')+' behind':'Earlier version is outside the recorded release history';
    const from=String(report.installedVersion||'').split('.'),to=String(report.latestVersion||'').split('.');
    if(index<0&&from.length===to.length&&from.slice(0,-1).join('.')===to.slice(0,-1).join('.')&&/^\d+$/.test(from.at(-1))&&Number(to.at(-1))>Number(from.at(-1)))behind=(Number(to.at(-1))-Number(from.at(-1)))+' numbered versions behind; some notes are unavailable';
    $('[data-helper-version]').textContent='Installed: '+report.installedVersion+' · Latest: '+report.latestVersion+' · '+behind;
   }
   const finished=!!report.rows||value.stage==='failed',disconnected=offline||report.toolClosed;
   $('[data-helper-reconnect]').hidden=!finished||!disconnected;$('[data-helper-reconnect]').disabled=state.busy;
   $('[data-helper-start]').hidden=finished;
   $('[data-helper-result]').hidden=!finished;
   if(finished){const result=resultSummary({...report,stage:value.stage},kb);$('[data-helper-result]').className='helper-result '+(state.busy?'working':result.kind);$('[data-helper-title]').textContent=state.busy?'Working on your Raider files…':result.title;$('[data-helper-summary]').textContent=state.busy?(report.message||'Keep the Raider Updater Tool open until this finishes.'):result.detail;$('[data-helper-icon]').textContent=state.busy?'…':result.kind==='success'?'✓':result.kind==='error'?'!':'!';$('[data-helper-close]').disabled=state.busy;$('[data-helper-status]').hidden=!offline;$('[data-helper-file-heading]').textContent='View file details ('+rows.length+' files)';}
   const baseReady=!offline&&!report.toolClosed&&!state.busy&&['analyzed','complete'].includes(value.stage),ready=baseReady&&!!report.rows;
   container.querySelectorAll('[data-helper-command]').forEach(button=>{const cmd=button.dataset.helperCommand;button.hidden=kb&&disconnected||cmd==='apply'&&(!ready||!rows.some(r=>!['matching','present'].includes(r.status))||report.toolClosed===true);button.disabled=(!ready||(cmd==='add'?!rows.some(r=>r.status==='missing'):cmd==='apply'?!rows.some(r=>!['matching','present'].includes(r.status)):false));});
   $('[data-helper-explanation]').hidden=!finished;
   $('[data-helper-explanation]').textContent=report.toolClosed?'The Raider tool is closed. Choose '+startLabel+' above to reconnect. Keep its window open until installation finishes.':value.stage==='failed'?'Close this dialog and start a new check.':offline?'The Raider tool is disconnected. Choose '+startLabel+' above to reconnect.':!ready?'Keep the helper open and wait for the check to finish.':kb?(rows.some(r=>r.status==='missing')?'Add installs only missing pages. Overwrite replaces the current-release pages. Other pages are kept.':'All current pages are present. Add has nothing to install. Overwrite is available to replace their contents.'):rows.some(r=>!['matching','present'].includes(r.status))?'Close DCS, then apply the checked files. Temporary working files are cleared after verification.':'DLLs marked Filename present were checked for presence.';
   const close=container.closest('dialog')?.querySelector('.close');if(close)close.disabled=state.busy;
  }catch(error){if(disposed||generation!==epoch)return;status(error.message);state.busy=sending;container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);$('[data-helper-reconnect]').hidden=false;$('[data-helper-reconnect]').disabled=state.busy;clearInterval(timer);}
  finally{polling=false;}
 }
 async function start(){
  if(state.busy||starting)return false;starting=true;epoch++;clearInterval(timer);rows=[];last='';$('[data-helper-comparison]').hidden=true;$('[data-helper-comparison]').open=false;$('[data-helper-result]').hidden=true;$('[data-helper-start]').hidden=false;$('[data-helper-reconnect]').hidden=true;$('[data-helper-explanation]').hidden=true;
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
 $('[data-helper-reconnect]').onclick=async()=>{if(state.busy||starting)return;if(!await start())return;launched=true;window.location.assign(job.launch);};
 $('[data-helper-uninstall]').onclick=async event=>{
  if(state.busy||starting){event.preventDefault();return;}
  event.preventDefault();clearInterval(timer);launched=true;
  if(job)try{await api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}});}catch{}
  window.location.assign('tpg-raider://uninstall');status('Confirm uninstall in the Raider Updater Tool window.');
 };
 function openHelp(topic){const help=$('[data-helper-help-panel]');help.hidden=false;$('[data-helper-help]').setAttribute('aria-expanded','true');showHelpTopic(help,topic);}
 wireHelpTopics($('[data-helper-help-panel]'),()=>{$('[data-helper-help-panel]').hidden=true;$('[data-helper-help]').setAttribute('aria-expanded','false');});
 $('[data-helper-help]').onclick=()=>openHelp(stage==='downloading'||stage==='installing'||state.busy&&stage!=='analyzing'?'install':stage==='analyzing'?'check':rows.length||stage==='failed'?(kb?'kneeboard':'result'):'download');
 container.querySelectorAll('[data-context-help]').forEach(button=>button.onclick=()=>openHelp(button.dataset.contextHelp));
 $('[data-helper-close]').onclick=()=>{if(!state.busy)onClose();};
 $('[data-helper-more]').onclick=()=>{shown+=100;display();};
 container.querySelectorAll('[data-helper-command]').forEach(button=>button.onclick=async()=>{
  if(state.busy||starting||!job)return;const command=button.dataset.helperCommand;
  if(!confirm(command==='overwrite'?'Close DCS. Replace all current-release kneeboard pages? Other pages will be kept.':'Close DCS before continuing. Install the checked files now?'))return;
  epoch++;sending=true;state.busy=true;container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);
  try{await api('/companion/jobs/'+job.id,{method:'POST',body:{command}});status('Action sent to Raider tools...');}catch(error){state.busy=false;status(error.message);$('[data-helper-reconnect]').hidden=false;$('[data-helper-reconnect]').disabled=false;}finally{sending=false;}
 });
 state.dispose=()=>{disposed=true;disposeBadge();clearInterval(timer);if(job&&!state.busy)api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}}).catch(()=>{});};
 start();return state;
}
