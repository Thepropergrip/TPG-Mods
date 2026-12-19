import {COLORS,STANDARD_COLORS,EARTH_COLORS,BULLETS,escapeText,colorId,titleBulletId,titleMarkerHTML,plainDocument,documentHTML,validateDocument,documentText,inlineMarkerHTML,titleHTML,titleLength} from './priority-content.js';

function paletteHTML(id,label,value='') {
  const swatch=c=>'<button type="button" class="color-swatch '+(c.id?'swatch-'+c.id:'swatch-default')+'" data-'+id+'="'+c.id+'" aria-label="'+c.name+'" title="'+c.name+'" aria-pressed="'+(c.id===value)+'"><span aria-hidden="true">'+(c.id===value?'✓':'')+'</span></button>';
  return '<fieldset class="color-picker"><legend>'+label+'</legend><div class="color-default">'+swatch({id:'',name:'Default'})+'<span class="small">Default</span></div>'+[[STANDARD_COLORS,'Standard colors'],[EARTH_COLORS,'Earth tones']].map(([colors,name])=>'<div class="color-family"><p>'+name+'</p><div class="color-swatches" role="group" aria-label="'+name+' · '+label+'">'+colors.map(swatch).join('')+'</div></div>').join('')+'<span class="small" data-color-label="'+id+'">'+(COLORS.find(c=>c.id===value)?.name||'Default')+'</span></fieldset>';
}
function inheritedFormat(node,format) {
  const next={...format},tag=node.nodeName;
  if(['B','STRONG'].includes(tag))next.bold=true;
  if(['I','EM'].includes(tag))next.italic=true;
  if(tag==='U')next.underline=true;
  if(node.style?.fontWeight==='bold'||Number(node.style?.fontWeight)>=600)next.bold=true;
  if(node.style?.fontStyle==='italic')next.italic=true;
  if(node.style?.textDecoration?.includes('underline'))next.underline=true;
  const named=COLORS.find(c=>node.classList?.contains('text-color-'+c.id));
  const raw=node.getAttribute?.('color')||node.style?.color;
  if(named)next.color=named.id;
  else if(raw){
    const probe=document.createElement('span');probe.style.color=raw;
    const match=COLORS.find(c=>{const el=document.createElement('span');el.style.color=c.hex;return el.style.color===probe.style.color;});
    if(match)next.color=match.id;
  }
  return next;
}
export function editorDocument(editor) {
  const blocks=[];
  function runs(node,format={},out=[]) {
    if(node.nodeType===3){const text=node.textContent.replace(/\u200b/g,'');if(text)out.push({text,...format});return out;}
    if(node.nodeType!==1||['SCRIPT','STYLE','IFRAME','OBJECT','SVG','IMG'].includes(node.nodeName))return out;
    if(node.dataset.inlineMarker){out.push({marker:titleBulletId(node.dataset.inlineMarker)});return out;}
    if(['UL','OL'].includes(node.nodeName))return out;
    if(node.nodeName==='BR'){out.push({text:'\n',...format});return out;}
    const next=inheritedFormat(node,format);for(const child of node.childNodes)runs(child,next,out);return out;
  }
  function add(node,type='p',bullet,level=0){
    const value=runs(node);if(value.at(-1)?.text==='\n')value.pop();
    blocks.push({type,runs:value.length?value:[{text:''}],...(type==='li'?{bullet,level:Math.min(level,3)}:{})});
  }
  function walk(parent,depth=0){
    let loose=[];
    const flush=()=>{if(loose.length){const span=document.createElement('span');for(const n of loose)span.append(n.cloneNode(true));add(span);loose=[];}};
    for(const node of parent.childNodes){
      if(node.nodeType===1&&['UL','OL'].includes(node.nodeName)){
        flush();const bullet=node.nodeName==='OL'?'number':BULLETS.some(b=>b.id===node.dataset.bullet)?node.dataset.bullet:'disc';
        for(const li of node.children){if(li.nodeName!=='LI')continue;add(li,'li',bullet,Number(node.dataset.level??depth));for(const nested of li.children)if(['UL','OL'].includes(nested.nodeName))walkList(nested,depth+1);}
      }else if(node.nodeType===1&&['P','DIV','H1','H2','H3','H4','BLOCKQUOTE'].includes(node.nodeName)){
        flush();if(node.querySelector('ul,ol,p,div'))walk(node,depth);else add(node,/^H/.test(node.nodeName)?'h3':'p');
      }else loose.push(node);
    }flush();
  }
  function walkList(list,depth){const wrapper=document.createElement('div');const clone=list.cloneNode(true);clone.dataset.level=String(Math.min(depth,3));wrapper.append(clone);walk(wrapper,depth);}
  walk(editor);return validateDocument({version:1,blocks});
}
export const titleSource=title=>documentText(editorDocument(title)).replace(/\n/g,' ');
function insertionRange(container,previous){
  const range=previous&&container.contains(previous.commonAncestorContainer)?previous.cloneRange():document.createRange();
  if(!previous||!container.contains(previous.commonAncestorContainer)){range.selectNodeContents(container);range.collapse(false);}
  const markerAt=node=>(node.nodeType===1?node:node.parentElement)?.closest('[data-inline-marker]');
  const start=markerAt(range.startContainer),end=markerAt(range.endContainer),collapsed=range.collapsed;
  if(collapsed&&start){if(range.startOffset===0)range.setStartBefore(start);else range.setStartAfter(start);range.collapse(true);}
  else{if(start)range.setStartBefore(start);if(end)range.setEndAfter(end);}
  return range;
}
export function mountPriorityEditor(root,value,{label,onSave,onCancel}) {
  const id=root.id;let selectedRange,titleRange,titleColor=colorId(value.titleColor||''),titleBullet=titleBulletId(value.titleBullet||'');
  const markerOptions=BULLETS.filter(b=>b.id!=='number').map(b=>'<option value="'+b.id+'">'+b.name+'</option>').join('');
  root.innerHTML='<form class="notice-editor"><label class="field">'+(label==='Alert'?'Alert title':label==='Priority Testing'?'Testing focus':'Development focus')+'<span class="notice-title-entry"><span data-title-marker-preview aria-hidden="true"></span><span class="notice-title-editor" data-title contenteditable="true" role="textbox" aria-label="'+(label==='Alert'?'Alert title':label==='Priority Testing'?'Testing focus':'Development focus')+'" aria-multiline="false">'+titleHTML(value.title||'')+'</span></span></label><label class="field">Insert marker in title<select data-title-insert aria-label="Insert marker in title"><option value="">Choose a marker…</option>'+markerOptions+'</select></label><label class="field">Leading title marker<select data-title-bullet><option value="">No marker</option>'+BULLETS.filter(b=>b.id!=='number').map(b=>'<option value="'+b.id+'" '+(b.id===titleBullet?'selected':'')+'>'+b.name+'</option>').join('')+'</select></label>'+paletteHTML('title-color','Title color',titleColor)+
    '<label class="editor-label" id="'+id+'-label">'+(label==='Alert'?'Alert message':label==='Priority Testing'?'Testing instructions':'Development notes')+'</label><div class="rich-toolbar" role="toolbar" aria-label="Text formatting">'+
    '<button type="button" data-command="bold" title="Bold (Ctrl+B)" aria-label="Bold"><strong>B</strong></button><button type="button" data-command="italic" title="Italic (Ctrl+I)" aria-label="Italic"><em>I</em></button><button type="button" data-command="underline" title="Underline (Ctrl+U)" aria-label="Underline"><u>U</u></button>'+
    '<select data-inline-insert aria-label="Insert marker in text"><option value="">Insert marker…</option>'+markerOptions+'</select><select data-block aria-label="Paragraph style"><option value="p">Paragraph</option><option value="h3">Heading</option></select><select data-bullets aria-label="Bullet style"><option value="">List style…</option><option value="none">No list</option>'+BULLETS.map(b=>'<option value="'+b.id+'">'+b.name+'</option>').join('')+'</select>'+
    '<button type="button" data-command="undo" aria-label="Undo" title="Undo">↶</button><button type="button" data-command="redo" aria-label="Redo" title="Redo">↷</button><button type="button" data-clear title="Remove text formatting">Clear format</button></div>'+
    '<details class="text-colors"><summary>Text color</summary>'+paletteHTML('text-color','Selected text color')+'</details>'+
    '<div class="rich-content rich-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="'+id+'-label" spellcheck="true">'+documentHTML(value.document??plainDocument(value.text||''))+'</div>'+
    '<div class="editor-foot"><span class="small" data-count></span><span class="small">Select text to format it. Paste inserts plain text.</span></div><p class="form-error" role="alert"></p><div class="form-actions"><button type="button" class="textbtn" data-cancel>Cancel</button><button class="btn primary">Save '+label+'</button></div></form>';
  root.hidden=false;
  const editor=root.querySelector('.rich-editor'),title=root.querySelector('[data-title]');
  function historyFor(element,onRestore){
    let entries=[element.innerHTML],index=0;
    const record=()=>{if(entries[index]===element.innerHTML)return;entries=entries.slice(0,index+1);entries.push(element.innerHTML);if(entries.length>100)entries.shift();index=entries.length-1;};
    const move=direction=>{const next=index+direction;if(next<0||next>=entries.length)return;index=next;element.innerHTML=entries[index];element.focus();const range=document.createRange();range.selectNodeContents(element);range.collapse(false);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);onRestore();};
    element.addEventListener('input',record);
    element.addEventListener('keydown',event=>{if(!(event.ctrlKey||event.metaKey)||event.altKey)return;const key=event.key.toLowerCase();if(key==='z'||key==='y'){event.preventDefault();move(key==='y'||event.shiftKey?1:-1);}});
    return {record,undo:()=>move(-1),redo:()=>move(1)};
  }
  const titleHistory=historyFor(title,()=>{titleRange=null;rememberTitle();}),bodyHistory=historyFor(editor,()=>{selectedRange=null;remember();updateCount();});
  const rememberTitle=()=>{const selection=window.getSelection();if(selection.rangeCount&&title.contains(selection.anchorNode))titleRange=selection.getRangeAt(0).cloneRange();};
  for(const event of ['keyup','mouseup','blur','input'])title.addEventListener(event,rememberTitle);
  title.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
  title.addEventListener('paste',event=>{event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain').replace(/[\r\n]+/g,' '));rememberTitle();});
  title.addEventListener('drop',event=>event.preventDefault());
  const markerPreview=()=>{const preview=root.querySelector('[data-title-marker-preview]');preview.innerHTML=titleMarkerHTML(titleBullet);preview.hidden=!titleBullet;preview.className=titleColor?'text-color-'+titleColor:'';};
  root.querySelector('[data-title-bullet]').onchange=event=>{titleBullet=titleBulletId(event.target.value);markerPreview();};
  const remember=()=>{const selection=window.getSelection();if(selection.rangeCount&&editor.contains(selection.anchorNode)){selectedRange=selection.getRangeAt(0).cloneRange();for(const cmd of ['bold','italic','underline'])root.querySelector('[data-command="'+cmd+'"]').setAttribute('aria-pressed',String(document.queryCommandState(cmd)));}};
  const restore=()=>{editor.focus();const sel=window.getSelection();sel.removeAllRanges();sel.addRange(insertionRange(editor,selectedRange));};
  const command=(name,arg)=>{if(name==='undo'||name==='redo'){bodyHistory[name]();return;}restore();document.execCommand(name,false,arg);remember();bodyHistory.record();updateCount();};
  function insertMarker(container,range,marker){
    const template=document.createElement('template');template.innerHTML=inlineMarkerHTML(marker);const node=template.content.firstChild,gap=document.createTextNode('\u200b');
    range.deleteContents();range.insertNode(node);node.after(gap);range.setStart(gap,1);range.collapse(true);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);container.dispatchEvent(new Event('input',{bubbles:true}));
  }
  root.querySelector('[data-title-insert]').onchange=event=>{
    const marker=event.target.value;if(!marker)return;title.focus();const selection=window.getSelection();
    const range=insertionRange(title,titleRange);selection.removeAllRanges();selection.addRange(range);
    insertMarker(title,range,marker);rememberTitle();titleHistory.record();event.target.value='';
  };
  root.querySelector('[data-inline-insert]').onchange=event=>{const marker=event.target.value;if(!marker)return;restore();insertMarker(editor,window.getSelection().getRangeAt(0),marker);remember();bodyHistory.record();updateCount();event.target.value='';};
  function updateCount(){try{root.querySelector('[data-count]').textContent=titleLength(documentText(editorDocument(editor))).toLocaleString()+' / 6,000 characters';}catch(error){root.querySelector('[data-count]').textContent=error.message;}}
  editor.addEventListener('keyup',remember);editor.addEventListener('mouseup',remember);editor.addEventListener('blur',remember);editor.addEventListener('input',()=>{remember();updateCount();});
  editor.addEventListener('paste',event=>{event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));updateCount();});
  editor.addEventListener('drop',event=>event.preventDefault());
  root.querySelectorAll('[data-command]').forEach(button=>{button.onmousedown=e=>e.preventDefault();button.onclick=()=>command(button.dataset.command);});
  root.querySelector('[data-clear]').onclick=()=>command('removeFormat');
  root.querySelector('[data-block]').onchange=e=>command('formatBlock',e.target.value);
  root.querySelector('[data-bullets]').onchange=event=>{
    const style=event.target.value;if(!style)return;restore();
    const sel=window.getSelection(),anchor=sel.anchorNode?.nodeType===1?sel.anchorNode:sel.anchorNode?.parentElement;
    const existing=anchor?.closest('ul,ol'),desired=style==='number'?'OL':'UL';
    if(style==='none'){if(existing)document.execCommand(existing.nodeName==='OL'?'insertOrderedList':'insertUnorderedList');remember();updateCount();event.target.value='';return;}
    if(!existing||existing.nodeName!==desired)document.execCommand(style==='number'?'insertOrderedList':'insertUnorderedList');
    // A selection can cover multiple lists after a paste or a prior style change.
    const current=window.getSelection();editor.querySelectorAll('ul,ol').forEach(list=>{
      if(current.containsNode(list,true)||list.contains(current.anchorNode)){
        if(list.nodeName===desired){list.dataset.bullet=style;list.className='rich-list bullet-'+style+' list-level-'+(list.dataset.level||'0');}
      }
    });remember();bodyHistory.record();updateCount();event.target.value='';
  };
  function selectColor(kind,color){
    root.querySelectorAll('[data-'+kind+']').forEach(button=>{const active=button.dataset[kind==='title-color'?'titleColor':'textColor']===color;button.setAttribute('aria-pressed',String(active));button.firstElementChild.textContent=active?'✓':'';});
    root.querySelector('[data-color-label="'+kind+'"]').textContent=COLORS.find(c=>c.id===color)?.name||'Default';
  }
  root.querySelectorAll('[data-title-color]').forEach(button=>button.onclick=()=>{titleColor=button.dataset.titleColor;selectColor('title-color',titleColor);title.className='notice-title-editor '+(titleColor?'text-color-'+titleColor:'');markerPreview();});
  root.querySelectorAll('[data-text-color]').forEach(button=>{button.onmousedown=e=>e.preventDefault();button.onclick=()=>{const color=button.dataset.textColor;command('foreColor',COLORS.find(c=>c.id===color)?.hex||'#292e2b');selectColor('text-color',color);};});
  title.className='text-color-'+titleColor;markerPreview();
  root.querySelector('[data-cancel]').onclick=()=>{root.hidden=true;onCancel?.();};
  root.querySelector('form').onsubmit=async event=>{
    event.preventDefault();const submit=root.querySelector('button[type="submit"],.form-actions .primary');submit.disabled=true;
    try{const document=editorDocument(editor),titleValue=titleSource(title);if(titleLength(titleValue)>160||titleValue.length>4000)throw Error('Use a title of at most 160 characters');await onSave({title:titleValue,text:documentText(document),titleColor,titleBullet,document});}
    catch(error){root.querySelector('.form-error').textContent=error.message;}
    finally{submit.disabled=false;}
  };
  updateCount();title.focus();return {editor};
}
