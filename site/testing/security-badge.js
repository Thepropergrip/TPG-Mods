export function securityBadgeHTML(id){
 return '<button type="button" class="ms-analysis-badge" data-ms-badge aria-haspopup="dialog" aria-expanded="false" aria-controls="'+id+'"><span class="ms-analysis-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="ms-analysis-copy"><strong>Analyzed by Microsoft</strong><span>No malware detected</span></span></button><div id="'+id+'" data-ms-popup class="ms-analysis-popup" popover="manual" role="dialog" aria-label="Microsoft analysis screenshot"><button type="button" class="ms-analysis-close" data-ms-close aria-label="Close analysis screenshot">×</button><div class="ms-analysis-image"><img src="/testing/assets/help/microsoft-analysis.png" alt="Microsoft submission results showing Not malware final determinations."></div></div>';
}
export function wireSecurityBadge(root){
 const badge=root.querySelector('[data-ms-badge]'),popup=root.querySelector('[data-ms-popup]');
 // The helper controller also has a small non-browser DOM adapter in its tests.
 if(!popup?.showPopover)return ()=>{};
 const doc=badge.ownerDocument,view=doc.defaultView,closeButton=popup.querySelector('[data-ms-close]');
 let open=false,pinned=false,timer;
 const clear=()=>{view.clearTimeout(timer);timer=undefined;};
 function place(){
  if(!open)return;const r=badge.getBoundingClientRect(),width=popup.offsetWidth,height=popup.offsetHeight;
  popup.style.left=Math.max(12,Math.min(view.innerWidth-width-12,r.left+r.width/2-width/2))+'px';
  popup.style.top=Math.max(12,Math.min(r.bottom+10,view.innerHeight-height-12))+'px';
 }
 function close(restore=false){
  clear();if(open)popup.hidePopover();open=false;pinned=false;badge.setAttribute('aria-expanded','false');
  if(restore)badge.focus({preventScroll:true});
 }
 function show(pin=false){
  clear();pinned=pin||pinned;if(!open){popup.showPopover();open=true;}badge.setAttribute('aria-expanded','true');place();
  if(pin)closeButton.focus({preventScroll:true});
 }
 function leave(event){
  if(pinned||badge.contains(event.relatedTarget)||popup.contains(event.relatedTarget))return;
  clear();timer=view.setTimeout(()=>{if(!badge.matches(':hover')&&!popup.matches(':hover'))close();},180);
 }
 function hover(event){if(event.pointerType==='mouse')show();}
 function click(){if(pinned)close(true);else show(true);}
 function outside(event){if(open&&!badge.contains(event.target)&&!popup.contains(event.target))close();}
 function key(event){if(open&&event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}}
 function focus(event){if(open&&pinned&&!badge.contains(event.target)&&!popup.contains(event.target))close();}
 const dismiss=()=>close(true);
 badge.addEventListener('pointerenter',hover);badge.addEventListener('pointerleave',leave);badge.addEventListener('click',click);
 popup.addEventListener('pointerenter',clear);popup.addEventListener('pointerleave',leave);closeButton.addEventListener('click',dismiss);
 doc.addEventListener('pointerdown',outside,true);doc.addEventListener('keydown',key,true);doc.addEventListener('focusin',focus,true);
 view.addEventListener('resize',place);popup.querySelector('img').addEventListener('load',place);
 return ()=>{
  close();badge.removeEventListener('pointerenter',hover);badge.removeEventListener('pointerleave',leave);badge.removeEventListener('click',click);
  popup.removeEventListener('pointerenter',clear);popup.removeEventListener('pointerleave',leave);closeButton.removeEventListener('click',dismiss);
  doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('keydown',key,true);doc.removeEventListener('focusin',focus,true);
  view.removeEventListener('resize',place);popup.querySelector('img').removeEventListener('load',place);
 };
}
