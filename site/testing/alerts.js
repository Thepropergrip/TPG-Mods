import {escapeText as text,documentHTML,titleMarkerHTML,titleHTML} from './priority-content.js';
import {mountPriorityEditor} from './priority-editor.js';
function content(alert){return '<h3 class="notice-title '+(alert.titleColor?'text-color-'+alert.titleColor:'')+'">'+titleMarkerHTML(alert.titleBullet)+'<span>'+titleHTML(alert.title||'Alert')+'</span></h3><div class="rich-content">'+documentHTML(alert.document)+'</div>';}
export async function renderAlerts(root,{api,modId,readOnly=false}){
 root.replaceChildren();root.hidden=true;if(!modId)return;
 const {alerts}=await api('/alerts?mod='+encodeURIComponent(modId));
 root.hidden=!alerts.length;
 root.innerHTML=alerts.map(alert=>'<article class="alert-banner '+(alert.acknowledged?'is-acknowledged':'is-new')+'" data-alert="'+text(alert.id)+'"><div class="alert-copy">'+content(alert)+'</div><div class="alert-action">'+(readOnly?'<span class="small">View only</span>':alert.acknowledged?'<span class="small">Acknowledged</span>':'<button type="button" class="btn" data-ack="'+text(alert.id)+'">Acknowledge</button>')+'</div></article>').join('');
 root.querySelectorAll('[data-ack]').forEach(button=>button.onclick=async()=>{
  const alert=alerts.find(a=>a.id===button.dataset.ack);button.disabled=true;
  try{await api('/alerts/'+alert.id+'/ack?mod='+encodeURIComponent(modId),{method:'POST',body:{revision:alert.revision}});const article=button.closest('.alert-banner');article.classList.remove('is-new');article.classList.add('is-acknowledged');button.parentElement.innerHTML='<span class="small">Acknowledged</span>';}
  catch(error){button.disabled=false;let note=button.parentElement.querySelector('[role="alert"]');if(!note){note=document.createElement('p');note.setAttribute('role','alert');button.parentElement.append(note);}note.textContent=error.message;}
 });
}
export async function mountAlertAdmin(root,{api,message}){
 let state=await api('/admin/alerts');
 const scopeLabel=(ids,items,all)=>ids===null?all:ids.map(id=>items.find(item=>item.id===id)?.name||'Removed account').join(', ');
 function render(){
  root.innerHTML='<div class="row spread"><div><h2>Alerts</h2><p>Centered banners beside the portal greeting. Acknowledged alerts stay visible in gray; saving an edit highlights them again.</p></div><button class="btn" data-new-alert>Add alert</button></div><div data-alert-list>'+state.alerts.map(alert=>'<article class="notice-admin-row"><div>'+content(alert)+'<p class="small"><strong>Portals:</strong> '+text(scopeLabel(alert.modIds,state.mods,'All portals · includes future additions'))+'<br><strong>Audience:</strong> '+text(scopeLabel(alert.accountIds,state.accounts,'All testers · includes future accounts'))+'<br>Updated by '+text(alert.updatedBy)+' · '+text(new Date(alert.updatedAt).toLocaleString())+'</p></div><div class="row"><button class="textbtn" data-edit-alert="'+text(alert.id)+'">Edit alert</button><button class="textbtn" data-delete-alert="'+text(alert.id)+'">Delete alert</button></div></article>').join('')+'</div><p class="small" data-empty '+(state.alerts.length?'hidden':'')+'>No alerts published.</p><div data-alert-edit hidden></div>';
  root.querySelector('[data-new-alert]').onclick=()=>edit();
  root.querySelectorAll('[data-edit-alert]').forEach(button=>button.onclick=()=>edit(state.alerts.find(a=>a.id===button.dataset.editAlert)));
  root.querySelectorAll('[data-delete-alert]').forEach(button=>button.onclick=async()=>{
   const alert=state.alerts.find(a=>a.id===button.dataset.deleteAlert);if(!confirm('Delete “'+(alert.title||'Alert')+'” from every targeted portal?'))return;
   button.disabled=true;try{await api('/admin/alerts/'+alert.id,{method:'DELETE',body:{revision:alert.revision}});await refresh();message('Alert deleted.');}catch(error){message(error.message,true);button.disabled=false;}
  });
 }
 async function refresh(){state=await api('/admin/alerts');render();}
 function edit(alert={}){
  const host=root.querySelector('[data-alert-edit]');host.hidden=false;
  const group=(kind,label,items,selected)=>'<fieldset class="alert-targets"><legend>'+label+'</legend><div class="row"><label><input type="radio" name="alert-'+kind+'-mode" value="all" '+(selected==null?'checked':'')+'> All '+label.toLowerCase()+'</label><label><input type="radio" name="alert-'+kind+'-mode" value="selected" '+(selected!=null?'checked':'')+'> Selected '+label.toLowerCase()+'</label></div><div class="alert-target-choices" data-targets="'+kind+'" '+(selected==null?'hidden':'')+'>'+items.map(item=>'<label><input type="checkbox" value="'+text(item.id)+'" '+(selected?.includes(item.id)?'checked':'')+'> '+text(item.name)+(item.status!=='active'?' · '+text(item.status):'')+(item.role?' · '+text({owner:'Owner',admin:'Admin',tester:'Tester',viewer:'View only'}[item.role]||item.role):'')+'</label>').join('')+'</div></fieldset>';
  host.innerHTML='<h3>'+(alert.id?'Edit alert':'New alert')+'</h3><p class="small">Portal and tester selections both apply. “All” includes future portals and testers. Each tester acknowledges each alert version once across its targeted portals.</p>'+group('mods','Portals',state.mods,alert.modIds)+group('accounts','Testers',state.accounts,alert.accountIds)+'<div id="alert-rich-editor"></div>';
  host.querySelectorAll('input[type="radio"]').forEach(radio=>radio.onchange=()=>{for(const kind of['mods','accounts'])host.querySelector('[data-targets="'+kind+'"]').hidden=host.querySelector('[name="alert-'+kind+'-mode"]:checked').value==='all';});
  function selected(kind){return host.querySelector('[name="alert-'+kind+'-mode"]:checked').value==='all'?null:[...host.querySelectorAll('[data-targets="'+kind+'"] input:checked')].map(input=>input.value);}
  mountPriorityEditor(host.querySelector('#alert-rich-editor'),alert,{label:'Alert',onCancel:()=>{host.hidden=true;},onSave:async value=>{
   const modIds=selected('mods'),accountIds=selected('accounts');if(modIds?.length===0||accountIds?.length===0)throw Error('Select at least one portal/tester, or choose All.');
   await api('/admin/alerts'+(alert.id?'/'+alert.id:''),{method:alert.id?'PUT':'POST',body:{...value,modIds,accountIds,...(alert.id?{revision:alert.revision}:{})}});await refresh();message(alert.id?'Alert updated. It will be highlighted again for recipients.':'Alert published.');
  }});
  host.scrollIntoView({behavior:'smooth',block:'start'});
 }
 render();
}
