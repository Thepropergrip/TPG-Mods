import {resultSummary} from './companion-result.js';
import {securityBadgeHTML,wireSecurityBadge} from './security-badge.js';
import {companionHelp,showHelpTopic,wireHelpTopics} from './companion-help.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={matching:'Matches latest',changed:'Different / needs replacement',missing:'New / missing',safety:'DLL safety replacement',present:'Filename present'};
export function mountCompanion(container,{api,modId,mode='mod',releases=[],onReport=()=>{},onClose=()=>{},maintenanceContainer=null}){
 const state={busy:false};let job,timer,disposed=false,rows=[],shown=50,last='',polling=false,refreshAt=0,launched=false,stage='waiting',starting=false,sending=false,epoch=0,lastResult=null,lastValue=null,pendingAction=null,actionMessage='',blocked=false,commandUncertain=false,requestedAction=null;
 const kb=mode==='kneeboard',windows=/Windows/i.test(navigator.userAgent),startLabel=kb?'Start Kneeboard Check':'Start Raider Update';
 container.innerHTML=`<section class="process-panel"><div class="helper-heading"><p class="process-label">Automatic install</p>${securityBadgeHTML(kb?'ms-analysis-kneeboard':'ms-analysis-raider')}<button class="btn secondary" data-helper-help aria-expanded="false">Help · step by step</button></div><section data-helper-help-panel hidden>${companionHelp(mode)}</section><section data-helper-result class="helper-result" role="status" aria-live="polite" hidden><div class="helper-result-icon" data-helper-icon aria-hidden="true"></div><div class="helper-result-copy"><h3 data-helper-title></h3><p data-helper-summary></p><p data-helper-version class="result-version"></p><div class="helper-actions">${kb?'<button class="btn primary" data-helper-command="add" disabled>Add missing Pages</button><button class="btn" data-helper-command="overwrite" disabled>Overwrite current-release pages</button>':'<button class="btn primary" data-helper-command="apply" hidden disabled>Apply update or repair</button>'}<button class="btn primary" data-helper-reconnect hidden>${startLabel}</button><button class="btn secondary" data-helper-retry-status hidden>Retry connection</button><button class="btn secondary" data-helper-cancel-action hidden>Cancel pending action</button><button class="btn secondary" data-helper-close>Close</button></div></div></section><div data-helper-start><h3>${kb?'Add or replace Raider kneeboards':'Auto Update or Repair'}</h3><p>${kb?'Checks Raider’s KNEEBOARD folder. Add keeps your existing pages. Overwrite replaces current-release pages and keeps other pages.':'Checks your Raider installation and downloads only the files it needs. Kneeboards are left alone.'}</p><p class="notice helper-requirement">Use of updater requires you have a TPG Raider installed in your DCS mod folder. If this is your first time, go back and use full mod download option.</p><ol class="updater-steps"><li>Close DCS. First use only: download and open <strong>TPG Raider Updater Tool.exe</strong> to complete setup.</li><li>Choose <strong>${startLabel}</strong> below. Allow your browser to open it if asked.</li><li>${kb?'Choose Add missing Pages or Overwrite current-release pages in the result. Keep the Raider tool open until installation finishes.':'Read the result. A green check means no mod repair is needed. If changes are needed, use the action at the top. Keep the Raider tool open until installation finishes.'}</li></ol><div class="helper-download"><p><strong>First Use? Download the Raider Updater below:</strong></p><a class="btn" data-helper-setup hidden>Download Raider Update Tool</a><p class="small">First use or a tool update: close any Raider Updater windows, then download and open the EXE.</p></div><div class="row helper-launch"><a class="btn primary" data-helper-open hidden>${startLabel}</a></div></div><progress data-helper-progress class="helper-progress" aria-label="File check progress" hidden></progress><p data-helper-status class="notice" role="status">Preparing your check...</p><details data-helper-comparison class="helper-file-details" hidden><summary data-helper-file-heading>View file details</summary><div data-helper-files class="comparison-list"></div><button class="textbtn" data-helper-more hidden>Show more files</button></details><p data-helper-explanation class="helper-explanation" hidden></p><div class="helper-maintenance"><p class="small">Keep the updater on your computer for future updates. If you wish to uninstall, click below.</p><a class="btn updater-uninstall" data-helper-uninstall href="tpg-raider://uninstall">Uninstall TPG Updater Tool</a><p class="small">Removes installed updater versions from all Raider profiles. Your mod and kneeboards are kept.</p></div></section>`;
 const disposeBadge=wireSecurityBadge(container);
 if(maintenanceContainer)maintenanceContainer.append(container.querySelector('.helper-maintenance'));
 const $=selector=>container.querySelector(selector)||maintenanceContainer?.querySelector(selector),status=text=>{$('[data-helper-status]').hidden=false;$('[data-helper-status]').textContent=text;};
 function display(){
  const selected=rows;
  $('[data-helper-files]').innerHTML=selected.slice(0,shown).map(r=>'<div class="comparison-row '+(!['matching','present'].includes(r.status)?'file-difference':'')+'"><div><strong>'+escape(r.path)+'</strong></div><span class="comparison-state">'+escape(labels[r.status])+'</span></div>').join('');
  $('[data-helper-more]').hidden=selected.length<=shown;
 }
 function hasWork(command){return command==='overwrite'?rows.length>0:rows.some(r=>command==='add'?r.status==='missing':!['matching','present'].includes(r.status));}
 function disconnected(value=lastValue){return !value||value.offline||value.report?.toolClosed||value.stage==='failed';}
 function render(value){
  lastValue=value;stage=value.stage;const report=value.report||{},offline=value.offline&&!report.toolClosed;
  if(report.rows){
   lastResult={...report};onReport(report);
   const signature=JSON.stringify(report.rows);if(signature!==last){last=signature;rows=report.rows.slice().sort((a,b)=>Number(['matching','present'].includes(a.status))-Number(['matching','present'].includes(b.status))||a.path.localeCompare(b.path));display();}
   $('[data-helper-comparison]').hidden=false;
   const index=releases.findIndex(r=>r.version===report.installedVersion);let behind=index===0?'Current version':index>0?index+' recorded release'+(index===1?'':'s')+' behind':'Earlier version is outside the recorded release history';
   const a=String(report.installedVersion||'').split('.'),b=String(report.latestVersion||'').split('.');
   if(index<0&&a.length===b.length&&a.slice(0,-1).join('.')===b.slice(0,-1).join('.')&&/^\d+$/.test(a.at(-1))&&Number(b.at(-1))>Number(a.at(-1)))behind=(Number(b.at(-1))-Number(a.at(-1)))+' numbered versions behind; some notes are unavailable';
   $('[data-helper-version]').textContent='Installed: '+report.installedVersion+' · Latest: '+report.latestVersion+' · '+behind;
  }
  state.busy=!!pendingAction||sending||commandUncertain||(!offline&&!report.toolClosed&&(value.pending||['analyzing','downloading','installing'].includes(stage)));
  $('[data-helper-progress]').hidden=!state.busy;
  for(const control of [$('[data-helper-open]'),$('[data-helper-uninstall]')]){control.setAttribute('aria-disabled',String(state.busy));control.classList.toggle('disabled',state.busy);}
  const shownReport=report.rows?report:{...(lastResult||{}),...report},finished=!!lastResult||stage==='failed';
  $('[data-helper-start]').hidden=finished;$('[data-helper-result]').hidden=!finished;
  if(finished){const result=resultSummary({...shownReport,stage},kb);$('[data-helper-result]').className='helper-result '+(state.busy?'working':result.kind);$('[data-helper-title]').textContent=pendingAction?'Reopening the Raider tool…':state.busy?'Working on your Raider files…':result.title;$('[data-helper-summary]').textContent=pendingAction?'Your selected action will continue after the tool opens and finishes its scan.':state.busy?(report.message||'Keep the Raider Updater Tool open until this finishes.'):result.detail;$('[data-helper-icon]').textContent=state.busy?'…':result.kind==='success'?'✓':result.kind==='error'?'!':'!';$('[data-helper-file-heading]').textContent='View file details ('+rows.length+' files)';}
  const canChoose=!!lastResult&&!blocked&&!state.busy&&!value.pending&&(disconnected(value)||['analyzed','complete'].includes(stage));
  container.querySelectorAll('[data-helper-command]').forEach(button=>{const work=hasWork(button.dataset.helperCommand);button.hidden=button.dataset.helperCommand==='apply'&&!work;button.disabled=!canChoose||!work;});
  const anyAction=container.querySelectorAll('[data-helper-command]');const available=Array.from(anyAction).some(b=>!b.hidden&&!b.disabled);
  $('[data-helper-reconnect]').hidden=!finished||(!blocked&&(!disconnected(value)||available));$('[data-helper-reconnect]').disabled=state.busy;
  $('[data-helper-cancel-action]').hidden=!pendingAction;$('[data-helper-close]').disabled=state.busy;
  $('[data-helper-explanation]').hidden=!finished;
  $('[data-helper-explanation]').textContent=actionMessage||pendingAction?'':disconnected(value)?'Your results are kept. Choose an action above to reopen the Raider tool and continue.':kb?(hasWork('add')?'Add installs only missing pages. Overwrite replaces the current-release pages. Other pages are kept.':'All current pages are present. Add has nothing to install. Overwrite is available to replace their contents.'):hasWork('apply')?'Close DCS, then apply the checked files. Temporary working files are cleared after verification.':'DLLs marked Filename present were checked for presence.';
  if(actionMessage){status(actionMessage);$('[data-helper-explanation]').textContent=actionMessage;}
  else if(pendingAction)status('Opening the Raider tool for your selected action. Allow the browser to open it if asked.');
  else if(!finished)status(report.message||(stage==='waiting'?'Complete first-use setup if needed, then choose '+startLabel+' to start this check.':'Checking Raider files...'));
  else $('[data-helper-status]').hidden=true;
  const close=container.closest('dialog')?.querySelector('.close');if(close)close.disabled=state.busy;
 }
 async function send(command,{afterResume=false}={}){
  const id=job.id;epoch++;pendingAction=null;requestedAction={command,canReconnect:!afterResume,started:false};sending=true;state.busy=true;actionMessage='';container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);$('[data-helper-cancel-action]').hidden=true;$('[data-helper-close]').disabled=true;
  try{await api('/companion/jobs/'+id,{method:'POST',body:{command}});if(disposed||job?.id!==id)return;status('Action sent to Raider tools...');}
  catch(error){if(!disposed&&job?.id===id){commandUncertain=!/Start a new check to reconnect the Raider tool|release changed/i.test(error.message);state.busy=commandUncertain;throw error;}}
  finally{sending=false;}
 }
 function stopPending(message){
  const id=job?.id;epoch++;pendingAction=null;commandUncertain=false;requestedAction=null;actionMessage=message;sending=false;state.busy=false;clearInterval(timer);
  if(lastValue)render({...lastValue,pending:false,offline:true,report:{...lastValue.report,toolClosed:true}});
  if(id)api('/companion/jobs/'+id,{method:'POST',body:{command:'close'}}).catch(()=>{});
 }
 async function poll(){
  if(disposed||!container.isConnected||!job||polling)return;
  polling=true;const id=job.id,generation=epoch,sendingAtRequest=sending;
  try{
   const value=await api('/companion/jobs/'+id);if(disposed||job?.id!==id||generation!==epoch||sendingAtRequest&&!sending)return;
   if(value.stage==='waiting'&&!pendingAction&&Date.now()>=refreshAt){try{const links=await api('/companion/jobs/'+id,{method:'POST',body:{renewLink:true}});if(!disposed&&job?.id===id){$('[data-helper-open]').href=links.launch;launched=false;$('[data-helper-setup]').href=links.setup;}refreshAt=Date.now()+240000;}catch{}}
   $('[data-helper-retry-status]').hidden=true;
   if(requestedAction){
    if(['complete','failed'].includes(value.stage)){requestedAction=null;if(value.stage==='complete')actionMessage='';}
    else if(['downloading','installing'].includes(value.stage))requestedAction.started=true;
    else if(value.report?.toolClosed){const retry=requestedAction.canReconnect&&!requestedAction.started,command=requestedAction.command;requestedAction=null;render(value);if(retry){await resume(command);return;}actionMessage='The tool closed before the action finished. Your results are kept; choose the action again when ready.';}
   }
   if(commandUncertain){commandUncertain=false;actionMessage=value.pending||['downloading','installing'].includes(value.stage)?'The tool received the action. Waiting for it to finish.':'The action was not confirmed. Your results are kept; choose the action again if needed.';}
   render(value);
   if(pendingAction){
    if(value.report?.toolClosed||value.offline||value.stage==='failed'){stopPending('The tool closed or could not finish. Your results are kept; choose the action again when ready.');return;}
    if(Date.now()>pendingAction.until){stopPending('The tool did not connect in time. Your results are kept; choose the action again to retry.');return;}
    if(value.stage==='analyzed'&&Array.isArray(value.report?.rows)&&!value.pending){const command=pendingAction.command;if(hasWork(command)){try{await send(command,{afterResume:true});}catch(error){if(disposed||job?.id!==id)return;actionMessage=error.message;blocked=/release changed/i.test(error.message);status(commandUncertain?'Checking whether the tool received the action...':error.message);if(!commandUncertain)render({...value,offline:true,pending:false});}}else{pendingAction=null;actionMessage='The new scan found nothing to install for that action.';render(value);}}
   }
  }catch(error){
   if(disposed||job?.id!==id||generation!==epoch)return;
   if(pendingAction){stopPending(error.message+' Your selected action was not sent.');return;}
   if((requestedAction||commandUncertain)&&!/release changed|session expired|session ended|Mod access unavailable/i.test(error.message)){commandUncertain=true;state.busy=true;clearInterval(timer);status('The action status could not be confirmed. Keep the tool open and choose Retry connection.');$('[data-helper-retry-status]').hidden=false;$('[data-helper-retry-status]').disabled=false;return;}
   requestedAction=null;commandUncertain=false;actionMessage=error.message;blocked=/release changed/i.test(error.message);clearInterval(timer);if(lastValue)render({...lastValue,pending:false,offline:true});else{status(error.message);state.busy=false;$('[data-helper-reconnect]').hidden=false;$('[data-helper-reconnect]').disabled=false;}
  }finally{polling=false;}
 }
 async function start({action=null,resumeFrom=null}={}){
  if(state.busy||starting)return false;starting=true;epoch++;clearInterval(timer);actionMessage='';blocked=false;commandUncertain=false;requestedAction=null;$('[data-helper-retry-status]').hidden=true;
  if(!action){rows=[];last='';lastResult=null;lastValue=null;$('[data-helper-comparison]').hidden=true;$('[data-helper-comparison]').open=false;$('[data-helper-result]').hidden=true;$('[data-helper-start]').hidden=false;$('[data-helper-reconnect]').hidden=true;$('[data-helper-explanation]').hidden=true;}
  pendingAction=action?{command:action,until:Date.now()+5*60000}:null;state.busy=!!action;
  container.querySelectorAll('[data-helper-command]').forEach(b=>b.disabled=true);
  if(!windows){status('Automatic installation requires a Windows PC with DCS. Regular downloads remain available.');starting=false;pendingAction=null;state.busy=false;$('[data-helper-uninstall]').hidden=true;return false;}
  try{
   const created=await api('/companion/jobs',{method:'POST',body:{modId,mode,...(resumeFrom?{resumeFrom}:{})}});if(disposed){api('/companion/jobs/'+created.id,{method:'POST',body:{command:'close'}}).catch(()=>{});return false;}
   job=created;refreshAt=Date.now()+240000;launched=false;stage='waiting';$('[data-helper-open]').href=job.launch;$('[data-helper-open]').hidden=false;$('[data-helper-setup]').href=job.setup;$('[data-helper-setup]').hidden=false;
   if(action)render({stage:'waiting',report:{}});else status('Complete first-use setup if needed, then choose '+startLabel+' to start this check.');
   timer=setInterval(poll,3000);if(!action)await poll();return true;
  }catch(error){pendingAction=null;state.busy=false;actionMessage=error.message;blocked=/release changed/i.test(error.message);if(lastValue)render({...lastValue,pending:false,offline:true});else status(error.message);return false;}
  finally{starting=false;}
 }
 async function resume(command){const from=job?.id;if(!from)return;if(await start({action:command,resumeFrom:from})){launched=true;window.location.assign(job.launch);}}
 $('[data-helper-open]').onclick=async event=>{if(state.busy||starting){event.preventDefault();return;}if(launched||stage!=='waiting'){event.preventDefault();if(!await start())return;launched=true;window.location.assign(job.launch);}else launched=true;};
 $('[data-helper-reconnect]').onclick=async()=>{if(state.busy||starting)return;if(await start()){launched=true;window.location.assign(job.launch);}};
 $('[data-helper-retry-status]').onclick=()=>{if(disposed||starting||polling)return;clearInterval(timer);timer=setInterval(poll,3000);poll();};
 $('[data-helper-cancel-action]').onclick=()=>{if(pendingAction)stopPending('Pending action cancelled. No installation action was sent.');};
 $('[data-helper-uninstall]').onclick=async event=>{
  if(state.busy||starting){event.preventDefault();return;}
  event.preventDefault();clearInterval(timer);launched=true;
  if(job)try{await api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}});}catch{}
  window.location.assign('tpg-raider://uninstall');status('Confirm uninstall in the Raider Updater Tool window.');
 };
 function openHelp(topic){const help=$('[data-helper-help-panel]');help.hidden=false;$('[data-helper-help]').setAttribute('aria-expanded','true');showHelpTopic(help,topic);}
 wireHelpTopics($('[data-helper-help-panel]'),()=>{$('[data-helper-help-panel]').hidden=true;$('[data-helper-help]').setAttribute('aria-expanded','false');});
 $('[data-helper-help]').onclick=()=>openHelp(kb?'kneeboard':'portal');
 $('[data-helper-close]').onclick=()=>{if(!state.busy)onClose();};
 $('[data-helper-more]').onclick=()=>{shown+=100;display();};
 container.querySelectorAll('[data-helper-command]').forEach(button=>button.onclick=async()=>{
  const command=button.dataset.helperCommand;if(state.busy||starting||blocked||!job||!lastResult||!hasWork(command))return;
  if(!confirm(command==='overwrite'?'Close DCS. Replace all current-release kneeboard pages? Other pages will be kept.':'Close DCS before continuing. Install the checked files now?'))return;
  if(disconnected()||!lastValue?.report?.rows){await resume(command);return;}
  try{await send(command);}catch(error){if(/Start a new check to reconnect the Raider tool/i.test(error.message))await resume(command);else{actionMessage=error.message;blocked=/release changed/i.test(error.message);if(commandUncertain)status('Checking whether the tool received the action...');else if(lastValue)render({...lastValue,offline:true,pending:false});}}
 });
 state.dispose=()=>{const cancelling=!!pendingAction;pendingAction=null;requestedAction=null;disposed=true;epoch++;disposeBadge();clearInterval(timer);if(job&&(!state.busy||cancelling))api('/companion/jobs/'+job.id,{method:'POST',body:{command:'close'}}).catch(()=>{});};
 start();return state;
}
