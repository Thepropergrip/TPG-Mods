// Shared by the browser and server. Stored content is a bounded text document,
// never administrator-supplied HTML, CSS, image URLs or executable markup.
export const COLORS = [
  ['charcoal','Charcoal','#292e2b'],['black','Black','#111111'],['slate','Slate','#475569'],
  ['gray','Gray','#6b7280'],['silver','Silver','#cbd5e1'],['white','White','#ffffff'],
  ['burgundy','Burgundy','#881337'],['red','Red','#dc2626'],['coral','Coral','#f97360'],
  ['orange','Orange','#ea580c'],['amber','Amber','#b45309'],['yellow','Yellow','#eab308'],
  ['olive','Olive','#657337'],['green','Green','#15803d'],['mint','Mint','#6ee7b7'],
  ['teal','Teal','#0f766e'],['cyan','Cyan','#0891b2'],['sky','Sky blue','#38bdf8'],
  ['blue','Blue','#2563eb'],['navy','Navy','#1e3a8a'],['indigo','Indigo','#4f46e5'],
  ['purple','Purple','#9333ea'],['magenta','Magenta','#c026d3'],['pink','Pink','#ec4899']
].map(([id,name,hex])=>({id,name,hex}));
export const BULLETS = [
  ['disc','Solid dot'],['circle','Open circle'],['square','Square'],['dash','Dash'],
  ['check','Check mark'],['arrow','Arrow'],['diamond','Diamond'],['star','Star'],
  ['tolun','Tolun AP · points right'],['mam-l','MAM-L · upright'],['number','Numbered list']
].map(([id,name])=>({id,name}));
export const escapeText = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function colorId(value) {
  if(value===''||value==null)return '';
  if(typeof value!=='string'||!COLORS.some(c=>c.id===value))throw Error('Choose a standard color');
  return value;
}
export function plainDocument(text='') {
  return {version:1,blocks:String(text).split('\n').map(line=>({type:'p',runs:[{text:line}]}))};
}
export function validateDocument(value) {
  if(!value||value.version!==1||!Array.isArray(value.blocks)||value.blocks.length>250)throw Error('Invalid formatted content');
  if(JSON.stringify(value).length>40000)throw Error('Formatted content is too large');
  let characters=0,runCount=0;
  const blocks=value.blocks.map(block=>{
    if(!block||!['p','h3','li'].includes(block.type)||!Array.isArray(block.runs))throw Error('Invalid text block');
    const out={type:block.type,runs:block.runs.map(run=>{
      if(!run||typeof run.text!=='string')throw Error('Invalid text');
      characters+=run.text.length;if(characters>6000||++runCount>1500)throw Error('Use at most 6,000 characters');
      const clean={text:run.text};
      for(const mark of ['bold','italic','underline']){if(run[mark]!==undefined&&typeof run[mark]!=='boolean')throw Error('Invalid text format');if(run[mark])clean[mark]=true;}
      if(run.color)clean.color=colorId(run.color);
      return clean;
    })};
    if(block.type==='li'){
      if(!BULLETS.some(b=>b.id===block.bullet)||!Number.isInteger(block.level??0)||(block.level??0)<0||(block.level??0)>3)throw Error('Invalid list style');
      out.bullet=block.bullet;out.level=block.level??0;
    }
    return out;
  });
  if(blocks.map(b=>b.runs.map(r=>r.text).join('')).join('\n').length>6000)throw Error('Use at most 6,000 characters');
  return {version:1,blocks};
}
export const documentText = doc => doc.blocks.map(b=>b.runs.map(r=>r.text).join('')).join('\n');
function runHTML(run) {
  let value=escapeText(run.text).replace(/\n/g,'<br>');
  if(run.bold)value='<strong>'+value+'</strong>';
  if(run.italic)value='<em>'+value+'</em>';
  if(run.underline)value='<u>'+value+'</u>';
  return run.color?'<span class="text-color-'+run.color+'">'+value+'</span>':value;
}
export function documentHTML(value) {
  const doc=validateDocument(value);let html='',list='',level=-1;
  function endList(){if(list)html+=list==='number'?'</ol>':'</ul>';list='';}
  for(const block of doc.blocks){
    const content=block.runs.map(runHTML).join('')||'<br>';
    if(block.type==='li'){
      if(block.bullet!==list||block.level!==level){endList();list=block.bullet;level=block.level;html+='<'+(list==='number'?'ol':'ul')+' class="rich-list bullet-'+list+' list-level-'+level+'" data-bullet="'+list+'" data-level="'+level+'">';}
      html+='<li>'+content+'</li>';
    }else{endList();html+='<'+block.type+'>'+content+'</'+block.type+'>';}
  }
  endList();return html||'<p><br></p>';
}
