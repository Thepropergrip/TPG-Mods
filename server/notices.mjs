import {colorId,plainDocument,validateDocument,documentText} from '../site/testing/priority-content.js';

export async function readNotices(db,mod) {
  const rows=(await db.prepare('SELECT * FROM portal_notices WHERE mod_id=?').bind(mod.id).all()).results;
  const testing=rows.find(r=>r.kind==='testing'),dev=rows.find(r=>r.kind==='dev');
  const decode=row=>row?{title:row.title,text:row.body_text,titleColor:row.title_color,document:validateDocument(JSON.parse(row.document_json)),updatedAt:row.updated_at}:null;
  // The existing plain text remains authoritative for older admin clients.
  const compatible=testing&&testing.title===mod.priority_title&&testing.body_text===mod.priority_text;
  return {priorityTitle:mod.priority_title,priorityText:mod.priority_text,
    priorityTitleColor:compatible?testing.title_color:'',
    priorityDocument:compatible?decode(testing).document:plainDocument(mod.priority_text),
    devPriorities:decode(dev)};
}
export function cleanNotice(data,kind) {
  const legacy=kind==='testing';
  const title=legacy?data.priorityTitle:data.title;
  const rawText=legacy?data.priorityText:data.text;
  const document=legacy?data.priorityDocument:data.document;
  if(typeof title!=='string'||title.length>160)throw Error('Use a title of at most 160 characters');
  if(rawText!==undefined&&(typeof rawText!=='string'||rawText.length>6000))throw Error('Use at most 6,000 characters');
  const clean=validateDocument(document??plainDocument(rawText??''));
  const text=documentText(clean);
  if(!title.trim()&&!text.trim())throw Error('Add a title or instructions');
  return {title:title.trim(),text,document:clean,titleColor:colorId(legacy?data.priorityTitleColor:data.titleColor)};
}
export function noticeWrite(db,modId,kind,value) {
  return db.prepare('INSERT INTO portal_notices(mod_id,kind,title,body_text,title_color,document_json,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(mod_id,kind) DO UPDATE SET title=excluded.title,body_text=excluded.body_text,title_color=excluded.title_color,document_json=excluded.document_json,updated_at=excluded.updated_at')
    .bind(modId,kind,value.title,value.text,value.titleColor,JSON.stringify(value.document),new Date().toISOString());
}
