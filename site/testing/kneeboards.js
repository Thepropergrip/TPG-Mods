import { verifyManifest, checkFiles, maybeFile, stageFile, applyFiles, saveJournal, restoreFiles, readJournal } from './updater-engine.js';
import { recoveryStore } from './web-updater.js';
import { selectedZip, browserDownload } from './zip-download.js';
import { chooseDcsFolder, findKneeboardFolders, hasDcsFolder } from './dcs-location.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountKneeboards(container,{api,modId,modName}) {
  const state={busy:false};let manifest,root,backupParent,recovery,grant,missing=[],locations=[];
  const supported=!!window.showDirectoryPicker;
  container.innerHTML='<p>Kneeboards are managed separately from Auto Update or Repair. Choose your <strong>Saved Games → DCS</strong> folder. The tool finds your Raider kneeboard folders automatically.</p><p id="kb-status" class="notice" role="status">Loading current pages...</p><div class="kb-options"><section><h3>Add or replace local pages</h3>'+(supported?'<button id="kb-analyze" class="btn primary">Find and analyze kneeboard folders</button><p id="kb-folder-name" class="small"></p><div id="kb-comparison" class="comparison-list" hidden></div><button id="kb-backup" class="btn" disabled>Choose backup folder in Documents</button><p id="kb-backup-name" class="small"></p><div class="row"><button id="kb-add" class="btn primary" disabled>Add missing filenames</button><button id="kb-overwrite" class="btn" disabled>Overwrite current-release pages</button></div><p class="small">Add keeps any page with the same filename. Overwrite replaces matching filenames and adds missing pages. Other pages are kept. Previous files are backed up.</p>':'<p>Adding or replacing local pages needs a desktop browser with folder access, such as Chrome, Edge or Brave. Downloads work through your normal browser.</p>')+'</section><section><h3>Download kneeboard folder</h3><p>The complete current folder as a ZIP, for manual use.</p><button id="kb-full-download" class="btn">Download whole folder (.zip)</button></section><section><h3>Choose files to download</h3><p>Select one or more current pages. This only downloads files.</p><div id="kb-file-options"></div><button id="kb-selected-download" class="btn" disabled>Download selected files</button></section></div><button id="kb-restore" class="btn" hidden>Restore previous kneeboard files</button><p id="kb-recovery-name" class="small"></p>';
  const $=s=>container.querySelector(s),tell=text=>{$('#kb-status').textContent=text;};
  function buttons() {
    for(const selector of ['#kb-analyze','#kb-backup','#kb-add','#kb-overwrite','#kb-selected-download','#kb-full-download','#kb-restore']){
      const button=$(selector);if(!button)continue;button.disabled=state.busy || !manifest;
    }
    if(supported){$('#kb-backup').disabled ||= !root;$('#kb-add').disabled ||= !root||!backupParent||!missing.length;$('#kb-overwrite').disabled ||= !root||!backupParent;}
    $('#kb-selected-download').disabled ||= !container.querySelector('[data-kb-file]:checked');
    container.closest('dialog').querySelector('.close').disabled=state.busy;
  }
  async function run(action){
    if(state.busy)return;state.busy=true;buttons();const unload=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',unload);
    try{await action();}catch(error){if(error.name!=='AbortError')tell(error.message||'The operation could not be completed.');}
    finally{state.busy=false;window.removeEventListener('beforeunload',unload);buttons();}
  }
  const report=(stage,detail,changedCount=0)=>api('/updater/report',{method:'POST',body:{modId,stage,installedVersion:'Kneeboard folder',latestVersion:manifest?.version||'',changedCount,detail}}).catch(()=>{});
  async function analyze(){
    const names=new Set();for await(const file of root.values())if(file.kind==='file')names.add(file.name.toLowerCase());
    missing=manifest.kneeboard.files.filter(file=>!names.has(file.path.toLowerCase()));
    const rows=manifest.kneeboard.files.map(file=>({...file,missing:!names.has(file.path.toLowerCase())})).sort((a,b)=>Number(b.missing)-Number(a.missing)||a.path.localeCompare(b.path));
    $('#kb-comparison').hidden=false;$('#kb-folder-name').textContent='Selected folder · '+root.name;
    $('#kb-comparison').innerHTML=rows.map(file=>'<div class="comparison-row '+(file.missing?'file-difference':'')+'"><div><strong>'+escape(file.path)+'</strong></div><span class="comparison-state">'+(file.missing?'New / missing filename':'Filename already present')+'</span></div>').join('');
    tell(missing.length+' missing filename'+(missing.length===1?'':'s')+' · '+(rows.length-missing.length)+' already present.');
  }
  async function source(){grant ||= await api('/downloads/request',{method:'POST',body:{kind:'kneeboard',modId}});return grant.url;}
  async function pageStream(file){
    if(!file.compressedSize)return new Blob([]).stream();
    const result=await fetch(await source(),{credentials:'same-origin',cache:'no-store',headers:{Range:'bytes='+file.offset+'-'+(file.offset+file.compressedSize-1)}});
    if(result.status!==206||result.headers.get('Content-Range')!=='bytes '+file.offset+'-'+(file.offset+file.compressedSize-1)+'/'+manifest.kneeboard.archiveSize)throw Error('Download Failed');return result.body;
  }
  async function install(mode){
    if(!root||!backupParent)throw Error('Choose the kneeboard folder and a separate backup folder.');
    if(recovery?.transaction){
      if(await recovery.transaction.queryPermission({mode:'readwrite'})!=='granted')throw Error('Review the previous backup using Restore previous kneeboard files first.');
      if(['applying','recovery-needed'].includes((await readJournal(recovery.transaction)).status))throw Error('Restore the interrupted kneeboard update before starting another one.');
    }
    await analyze();
    let selected=mode==='add'?missing:await checkFiles(root,{files:manifest.kneeboard.files});
    if(!selected.length){tell(mode==='add'?'Every current filename is already present. No files were changed.':'The current-release pages already match. No files were changed.');return;}
    const transaction=await backupParent.getDirectoryHandle('TPG_Kneeboards_'+new Date().toISOString().replace(/[:.]/g,'-')+'_'+modId,{create:true});
    await saveJournal(transaction,{format:1,root:root.name,version:manifest.version,status:'downloading',changes:[]});
    let done=0;for(const file of selected){tell('Downloading page '+(++done)+' of '+selected.length+'...');await stageFile(transaction,file,await pageStream(file));}
    // Recheck names after downloading so Add never replaces an existing filename.
    if(mode==='add'){await analyze();const names=new Set(missing.map(f=>f.path.toLowerCase()));selected=selected.filter(f=>names.has(f.path.toLowerCase()));}
    const subset={version:manifest.version,files:mode==='add'?selected:manifest.kneeboard.files,obsolete:[]};
    recovery={root,transaction};await recoveryStore('kneeboard:'+modId,recovery);$('#kb-restore').hidden=false;$('#kb-recovery-name').textContent='Backup folder · '+transaction.name;
    await applyFiles(root,transaction,subset,selected);await analyze();tell('Kneeboard '+(mode==='add'?'add':'overwrite')+' complete. '+selected.length+' page'+(selected.length===1?'':'s')+' installed. Other pages were kept.');await report('update_completed','Kneeboard '+mode,selected.length);
  }
  if(supported){
    $('#kb-analyze').onclick=()=>{const picker=chooseDcsFolder();run(async()=>{const profile=await picker;locations=await findKneeboardFolders(profile,manifest);root=locations[0].handle;const existing=$('#kb-location');if(existing)existing.remove();$('#kb-folder-name').insertAdjacentHTML('beforebegin','<label class="field" id="kb-location">Kneeboard folder<select id="kb-location-select">'+locations.map((location,index)=>'<option value="'+index+'">'+escape(location.name)+'</option>').join('')+'</select></label>');$('#kb-location-select').onchange=()=>run(async()=>{root=locations[Number($('#kb-location-select').value)].handle;await analyze();});await analyze();await report('files_checked','Kneeboard filename analysis',missing.length);});};
    $('#kb-backup').onclick=()=>{const picker=window.showDirectoryPicker({id:'tpg-kneeboard-backup',mode:'readwrite',startIn:'documents'});run(async()=>{const selected=await picker;if(await root.isSameEntry(selected)||await root.resolve(selected)||await selected.resolve(root))throw Error('Choose a separate backup folder outside the kneeboard folder.');backupParent=selected;$('#kb-backup-name').textContent='Backup location · '+selected.name;});};
    $('#kb-add').onclick=()=>run(()=>install('add'));$('#kb-overwrite').onclick=()=>run(()=>install('overwrite'));
  }
  $('#kb-full-download').onclick=async()=>{try{const result=await api('/downloads/request',{method:'POST',body:{kind:'kneeboard',modId}});window.location.assign(result.url);}catch{tell('Download Failed');}};
  $('#kb-file-options').onchange=buttons;
  $('#kb-selected-download').onclick=()=>run(async()=>{
    const selected=Array.from(container.querySelectorAll('[data-kb-file]:checked')).map(input=>manifest.kneeboard.files[Number(input.dataset.kbFile)]),files=[];
    for(const file of selected){
      let stream=await pageStream(file);if(file.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
      const blob=await new Response(stream).blob();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
      if(blob.size!==file.size||digest!==file.sha256)throw Error('Download Failed');files.push({name:file.path,blob});
    }
    if(files.length===1)browserDownload(files[0].blob,files[0].name);else browserDownload(await selectedZip(files),modId+'-selected-kneeboards.zip');tell('Selected '+files.length+' file'+(files.length===1?'':'s')+' sent to browser downloads.');
  });
  $('#kb-restore').onclick=()=>{if(!recovery)return;const permissions=Promise.all([recovery.root.requestPermission({mode:'readwrite'}),recovery.transaction.requestPermission({mode:'readwrite'})]);run(async()=>{if((await permissions).some(p=>p!=='granted'))throw Error('Folder access is required to restore these files.');if(!confirm('Restore the kneeboard files saved before the last change?'))return;await restoreFiles(recovery.root,recovery.transaction);$('#kb-restore').hidden=true;tell('Previous kneeboard files restored.');await report('files_restored','Kneeboard restore');});};
  run(async()=>{
    const grant=await api('/downloads/request',{method:'POST',body:{kind:'manifest',modId}}),result=await fetch(grant.url,{credentials:'same-origin',cache:'no-store'});if(!result.ok)throw Error('Download Failed');manifest=await verifyManifest(await result.json());
    if(!manifest.kneeboard?.files.length)throw Error('Separate kneeboard pages are not available for this release.');
    $('#kb-file-options').innerHTML=manifest.kneeboard.files.map((file,index)=>'<label class="check-label"><input type="checkbox" data-kb-file="'+index+'" checked><span><strong>'+escape(file.path)+'</strong><span class="small"> · '+(file.size/1024).toFixed(0)+' KB</span></span></label>').join('');
    tell(manifest.kneeboard.files.length+' current kneeboard pages available for '+modName+'.');
    recovery=await recoveryStore('kneeboard:'+modId);if(recovery?.transaction){$('#kb-restore').hidden=false;$('#kb-recovery-name').textContent='A previous backup is available · '+recovery.transaction.name;}
  });
  return state;
}
