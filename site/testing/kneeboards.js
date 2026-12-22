import {companionHelp,wireHelpTopics,showHelpTopic} from './companion-help.js';
import { mountCompanion } from './companion.js';
import { verifyManifest } from './updater-engine.js';
import { selectedZip,browserDownload } from './zip-download.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountKneeboards(container,{api,modId,modName,releases=[],helperAvailable=true,onClose=()=>{}}){
 container.innerHTML='<div data-kb-helper></div><section class="process-panel regular-downloads"><p class="process-label">Regular downloads</p><h3>Download kneeboards for manual use</h3><p>These options save files through your browser. They do not change your Raider installation.</p><section><h4>Complete kneeboard folder</h4><p>The latest complete folder as a ZIP.</p><button class="btn" data-kb-full>Download whole folder (.zip)</button></section><section><h4>Choose individual pages</h4><p>Select the pages you want to download.</p><div data-kb-options></div><button class="btn" data-kb-selected disabled>Download selected files</button></section><p data-kb-status class="small" role="status">Loading available pages...</p></section><div data-kb-maintenance></div>';
 const helperRoot=container.querySelector('[data-kb-helper]');
 let helper={busy:false,dispose(){}};
 if(!helperAvailable){
  helperRoot.innerHTML='<section class="process-panel"><div class="helper-heading"><p class="process-label">Automatic install</p><button class="btn secondary" data-kb-help aria-expanded="false">Help &middot; step by step</button></div><section data-kb-help-panel hidden>'+companionHelp('kneeboard')+'</section><h3>Automatic kneeboard checks are temporarily unavailable</h3><p>Use the regular downloads below to save the complete folder or individual pages.</p></section>';
  const panel=helperRoot.querySelector('[data-kb-help-panel]'),button=helperRoot.querySelector('[data-kb-help]');
  button.onclick=()=>{panel.hidden=false;button.setAttribute('aria-expanded','true');showHelpTopic(panel,'kneeboard');};
  wireHelpTopics(panel,()=>{panel.hidden=true;button.setAttribute('aria-expanded','false');});
 }
 let manifest,grant,downloading=false,disposed=false;
 const state={get busy(){return helper.busy||downloading;},dispose(){disposed=true;helper.dispose();}};
 const $=s=>container.querySelector(s),tell=t=>{$('[data-kb-status]').textContent=t;};
 $('[data-kb-full]').onclick=async()=>{try{const result=await api('/downloads/request',{method:'POST',body:{kind:'kneeboard',modId}});window.location.assign(result.url);}catch{tell('Download Failed');}};
 $('[data-kb-options]').onchange=()=>{$('[data-kb-selected]').disabled=downloading||!container.querySelector('[data-kb-file]:checked');};
 $('[data-kb-selected]').onclick=async()=>{
  if(downloading||!manifest)return;downloading=true;$('[data-kb-selected]').disabled=true;
  try{
   const selected=Array.from(container.querySelectorAll('[data-kb-file]:checked')).map(input=>manifest.kneeboard.files[Number(input.dataset.kbFile)]),files=[];
   grant ||=await api('/downloads/request',{method:'POST',body:{kind:'kneeboard',modId}});
   for(const file of selected){
    const response=await fetch(grant.url,{credentials:'same-origin',cache:'no-store',headers:{Range:'bytes='+file.offset+'-'+(file.offset+file.compressedSize-1)}});
    if(response.status!==206||response.headers.get('Content-Range')!=='bytes '+file.offset+'-'+(file.offset+file.compressedSize-1)+'/'+manifest.kneeboard.archiveSize)throw Error('Download Failed');
    let stream=response.body;if(file.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
    const blob=await new Response(stream).blob(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
    if(blob.size!==file.size||digest!==file.sha256)throw Error('Download Failed');files.push({name:file.chapterPath?'KNEEBOARD/'+file.chapterPath:file.path,blob});
   }
   if(files.length===1)browserDownload(files[0].blob,files[0].name.split('/').at(-1));else browserDownload(await selectedZip(files),modId+'-selected-kneeboards.zip');
   tell(files.length+' page'+(files.length===1?'':'s')+' sent to your browser downloads.');
  }catch(error){tell(error.message||'Download Failed');}
  finally{downloading=false;$('[data-kb-selected]').disabled=!container.querySelector('[data-kb-file]:checked');}
 };
 (async()=>{try{
  const file=await api('/downloads/request',{method:'POST',body:{kind:'manifest',modId}});if(disposed)return;
  const response=await fetch(file.url,{credentials:'same-origin',cache:'no-store'});if(!response.ok)throw Error('Download Failed');manifest=await verifyManifest(await response.json());if(disposed)return;
  if(!manifest.kneeboard?.files.length)throw Error('Kneeboards are not available for this release.');
  const chapters=manifest.kneeboard.files.some(file=>file.chapterPath?.includes('/'));
  if(chapters)helperRoot.innerHTML='<section class="process-panel"><p class="process-label">Chaptered kneeboards</p><h3>Install the complete chapter folder</h3><p>Use the complete folder ZIP below. Extract its KNEEBOARD folder into your Raider mod folder, retaining its subfolders. Selected-page ZIPs also retain their chapter folders.</p><p>Automatic chapter installation is waiting for Microsoft clearance of the updated tool. The current aircraft updater remains available in Auto Update or Repair.</p></section>';
  else if(helperAvailable)helper=mountCompanion(helperRoot,{api,modId,mode:'kneeboard',releases,onClose,maintenanceContainer:container.querySelector('[data-kb-maintenance]')});
  $('[data-kb-options]').innerHTML=manifest.kneeboard.files.map((file,i)=>'<label class="check-label"><input type="checkbox" data-kb-file="'+i+'" checked><span>'+escape(file.chapterPath||file.path)+'</span></label>').join('');
  let supported=true;try{new DecompressionStream('deflate-raw');}catch{supported=false;}
  $('[data-kb-selected]').disabled=!supported;tell(supported?manifest.kneeboard.files.length+' current pages available for '+modName+'.':'This browser supports the complete ZIP download. Use that option for manual installation.');
 }catch(error){if(!disposed)tell(error.message);}})();
 return state;
}
