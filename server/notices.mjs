import {colorId,titleBulletId,plainDocument,validateDocument,documentText,titleLength} from '../site/testing/priority-content.js';

export async function readNotices(db,mod) {
  const rows=(await db.prepare('SELECT * FROM portal_notices WHERE mod_id=?').bind(mod.id).all()).results;
  const testing=rows.find(r=>r.kind==='testing'),dev=rows.find(r=>r.kind==='dev');
  const decode=row=>row?{title:row.title,text:row.body_text,titleColor:row.title_color,titleBullet:row.title_bullet||'',document:validateDocument(JSON.parse(row.document_json)),updatedAt:row.updated_at}:null;
  // The existing plain text remains authoritative for older admin clients.
  const compatible=testing&&testing.title===mod.priority_title&&testing.body_text===mod.priority_text;
  const extra=(await db.prepare('SELECT * FROM portal_notice_cards WHERE mod_id=? ORDER BY sort_order,created_at,id').bind(mod.id).all()).results;
  const primaryTesting={id:'testing-main',kind:'testing',title:mod.priority_title,text:mod.priority_text,titleColor:compatible?testing.title_color:'',titleBullet:compatible?testing.title_bullet||'':'',document:compatible?decode(testing).document:plainDocument(mod.priority_text)};
  const saved=(await db.prepare('SELECT * FROM portal_notice_order WHERE mod_id=?').bind(mod.id).all()).results;
  const ordered=(kind,cards)=>{const ids=JSON.parse(saved.find(r=>r.kind===kind)?.ids_json||'[]'),rank=new Map(ids.map((id,i)=>[id,i]));return cards.sort((a,b)=>(rank.get(a.id)??ids.length)-(rank.get(b.id)??ids.length));};
  return {priorityTitle:mod.priority_title,priorityText:mod.priority_text,
    priorityTitleColor:compatible?testing.title_color:'',
    priorityTitleBullet:primaryTesting.titleBullet,
    priorityDocument:compatible?decode(testing).document:plainDocument(mod.priority_text),
    devPriorities:decode(dev),
    testingSections:ordered('testing',[...(mod.priority_title||mod.priority_text?[primaryTesting]:[]),...extra.filter(r=>r.kind==='testing').map(r=>({id:r.id,kind:r.kind,...decode(r)}))]),
    devSections:ordered('dev',[...(dev?[{id:'dev-main',kind:'dev',...decode(dev)}]:[]),...extra.filter(r=>r.kind==='dev').map(r=>({id:r.id,kind:r.kind,...decode(r)}))])};
}
export function cleanNotice(data,kind) {
  const legacy=kind==='testing';
  const title=legacy?data.priorityTitle:data.title;
  const rawText=legacy?data.priorityText:data.text;
  const document=legacy?data.priorityDocument:data.document;
  if(typeof title!=='string'||title.length>4000||titleLength(title)>160)throw Error('Use a title of at most 160 characters');
  if(rawText!==undefined&&(typeof rawText!=='string'||rawText.length>(document?40000:6000)))throw Error('Use at most 6,000 characters');
  const clean=validateDocument(document??plainDocument(rawText??''));
  const text=documentText(clean);
  if(!title.trim()&&!text.trim())throw Error('Add a title or instructions');
  return {title:title.trim(),text,document:clean,titleColor:colorId(legacy?data.priorityTitleColor:data.titleColor),titleBullet:titleBulletId(legacy?data.priorityTitleBullet:data.titleBullet)};
}
export function noticeWrite(db,modId,kind,value) {
  return db.prepare('INSERT INTO portal_notices(mod_id,kind,title,body_text,title_color,title_bullet,document_json,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(mod_id,kind) DO UPDATE SET title=excluded.title,body_text=excluded.body_text,title_color=excluded.title_color,title_bullet=excluded.title_bullet,document_json=excluded.document_json,updated_at=excluded.updated_at')
    .bind(modId,kind,value.title,value.text,value.titleColor,value.titleBullet||'',JSON.stringify(value.document),new Date().toISOString());
}
