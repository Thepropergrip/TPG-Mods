// Shared by the browser and server. Stored content is a bounded text document,
// never administrator-supplied HTML, CSS, image URLs or executable markup.
const standardColors = [
  ['charcoal','Charcoal','#292e2b'],['black','Black','#111111'],['slate','Slate','#475569'],
  ['gray','Gray','#6b7280'],['silver','Silver','#cbd5e1'],['white','White','#ffffff'],
  ['burgundy','Burgundy','#881337'],['red','Red','#dc2626'],['coral','Coral','#f97360'],
  ['orange','Orange','#ea580c'],['amber','Amber','#b45309'],['yellow','Yellow','#eab308'],
  ['olive','Olive','#657337'],['green','Green','#15803d'],['mint','Mint','#6ee7b7'],
  ['teal','Teal','#0f766e'],['cyan','Cyan','#0891b2'],['sky','Sky blue','#38bdf8'],
  ['blue','Blue','#2563eb'],['navy','Navy','#1e3a8a'],['indigo','Indigo','#4f46e5'],
  ['purple','Purple','#9333ea'],['magenta','Magenta','#c026d3'],['pink','Pink','#ec4899']
];
const earthColors = [
  ['ivory','Ivory','#fff8e7'],['linen','Linen','#e6d5b8'],['stone','Stone','#9c9589'],['taupe','Taupe','#8b7d6b'],
  ['sand','Sand','#d4b483'],['wheat','Wheat','#c8ad7f'],['bark','Bark','#5c4033'],['umber','Umber','#6f4e37'],
  ['sienna','Sienna','#a0522d'],['clay','Clay','#b66a50'],['terracotta','Terracotta','#c65d3b'],['ochre','Ochre','#b08d27'],
  ['mustard','Mustard','#9d8428'],['khaki','Khaki','#a59b6b'],['moss','Moss','#6b7b3e'],['sage','Sage','#8a9a7b'],
  ['fern','Fern','#4f6f52'],['forest','Forest','#284b36'],['sea-glass','Sea glass','#7f9c96'],['dusty-teal','Dusty teal','#4f7776'],
  ['slate-blue','Slate blue','#607d8b'],['denim','Denim','#486b80'],['dusty-plum','Dusty plum','#7d6477'],['dusty-rose','Dusty rose','#b17a7e']
];
const neutralIds=new Set(['black','charcoal','slate','gray','silver','white','ivory','linen','stone','taupe']);
function colorOrder(hex){
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
  const hue=!delta?0:max===r?((g-b)/delta+6)%6:max===g?(b-r)/delta+2:(r-g)/delta+4;
  return {hue:hue*60,light:(max+min)/2};
}
function palette(rows,palette){return rows.map(([id,name,hex])=>({id,name,hex,palette})).sort((a,b)=>{
  const neutralA=neutralIds.has(a.id),neutralB=neutralIds.has(b.id);if(neutralA!==neutralB)return neutralA?-1:1;
  const x=colorOrder(a.hex),y=colorOrder(b.hex);return neutralA?x.light-y.light:x.hue-y.hue||x.light-y.light;
});}
export const STANDARD_COLORS=palette(standardColors,'standard');
export const EARTH_COLORS=palette(earthColors,'earth');
export const COLORS=[...STANDARD_COLORS,...EARTH_COLORS];
export const BULLETS = [
  ['disc','Solid dot'],['circle','Open circle'],['square','Square'],['dash','Dash'],
  ['check','Check mark'],['arrow','Arrow'],['diamond','Diamond'],['star','Star'],
  ['tolun','Tolun AP · points right'],['mam-l','MAM-L · upright'],['small-airburst','Small airburst'],['number','Numbered list']
].map(([id,name])=>({id,name}));
export const escapeText = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function colorId(value) {
  if(value===''||value==null)return '';
  if(typeof value!=='string'||!COLORS.some(c=>c.id===value))throw Error('Choose a standard color');
  return value;
}
export function titleBulletId(value){
  if(value===''||value==null)return '';
  if(typeof value!=='string'||!BULLETS.some(b=>b.id===value&&b.id!=='number'))throw Error('Choose a title marker');
  return value;
}
export function titleMarkerHTML(value){
  const id=titleBulletId(value);if(!id)return '';
  const symbols={disc:'•',circle:'○',square:'▪',dash:'–',check:'✓',arrow:'➜',diamond:'◆',star:'★'};
  return '<span aria-hidden="true" class="notice-title-marker title-marker-'+id+'">'+(symbols[id]||'')+'</span>';
}
export function inlineMarkerHTML(value){
  const id=titleBulletId(value);if(!id)throw Error('Choose a marker');
  const symbols={disc:'•',circle:'○',square:'▪',dash:'–',check:'✓',arrow:'➜',diamond:'◆',star:'★'};
  const name=BULLETS.find(b=>b.id===id).name;
  return '<span class="inline-marker inline-marker-'+id+'" data-inline-marker="'+id+'" contenteditable="false" role="img" aria-label="'+escapeText(name)+'">'+(symbols[id]||'')+'</span>';
}
const markerToken=/\[\[(disc|circle|square|dash|check|arrow|diamond|star|tolun|mam-l|small-airburst)\]\]/g;
export function titleHTML(value=''){
  let html='',offset=0;for(const match of String(value).matchAll(markerToken)){html+=escapeText(value.slice(offset,match.index))+inlineMarkerHTML(match[1]);offset=match.index+match[0].length;}
  return html+escapeText(String(value).slice(offset));
}
export const titleLength=value=>String(value).replace(markerToken,'\ufffc').length;
export const editableTitle=value=>(value.titleBullet?'[['+titleBulletId(value.titleBullet)+']] ':'')+(value.title||'');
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
      if(run?.marker!==undefined){
        if(typeof run.marker!=='string'||!run.marker||!BULLETS.some(b=>b.id===run.marker&&b.id!=='number')||run.text!==undefined)throw Error('Invalid inline marker');
        if(++characters>6000||++runCount>1500)throw Error('Use at most 6,000 characters');
        return {marker:run.marker};
      }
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
  if(blocks.map(b=>b.runs.map(r=>r.marker?'\ufffc':r.text).join('')).join('\n').length>6000)throw Error('Use at most 6,000 characters');
  return {version:1,blocks};
}
export const documentText = doc => doc.blocks.map(b=>b.runs.map(r=>r.marker?'[['+r.marker+']]':r.text).join('')).join('\n');
function runHTML(run) {
  if(run.marker)return inlineMarkerHTML(run.marker);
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
