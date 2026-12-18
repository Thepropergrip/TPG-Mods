import {selectedZip,browserDownload} from './zip-download.js';
const text=v=>v===null||v===undefined?'':typeof v==='object'?JSON.stringify(v):String(v);
const xml=v=>text(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const cellName=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
export function csvReport({columns,rows}){
 const cell=v=>{let s=text(v);if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 return new Blob(['\uFEFF'+[columns,...rows].map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
}
function sheetXML(rows,width=26){
 const expanded=rows.flatMap(row=>{const n=Math.max(1,...row.map(v=>Math.ceil(text(v).length/32000)));return Array.from({length:n},(_,k)=>row.map(v=>text(v).slice(k*32000,(k+1)*32000)));});
 return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+rows[0].map((_,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')+'</cols><sheetData>'+expanded.map((row,r)=>`<row r="${r+1}">${row.map((v,c)=>`<c r="${cellName(c)}${r+1}" t="inlineStr" s="${r===0?1:0}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')}</row>`).join('')+'</sheetData><autoFilter ref="A1:'+cellName(rows[0].length-1)+expanded.length+'"/></worksheet>';
}
export async function xlsxReport({title,filters,columns,rows}){
 const files={
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Results" sheetId="1" r:id="rId1"/><sheet name="Export details" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml':'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF43513B"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  'xl/worksheets/sheet1.xml':sheetXML([columns,...rows]),
  'xl/worksheets/sheet2.xml':sheetXML([['Export','Value'],['Report',title],['Scope',filters||'All items · all time'],['Matching records',rows.length],['Generated (UTC)',new Date().toISOString()],['Long values','Values over Excel’s per-cell length are continued on following rows.']],60)
 };
 const zip=await selectedZip(Object.entries(files).map(([name,value])=>({name,blob:new Blob([value])})));
 return new Blob([zip],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
// Render print pages at twice their physical PDF resolution. Canvas preserves
// names and notes in the browser's full Unicode font set without remote fonts.
export async function pdfReport({title,filters,columns,rows}){
 const pages=[],canvas=document.createElement('canvas');canvas.width=1190;canvas.height=1684;const ctx=canvas.getContext('2d');let y=0,page=0;
 const begin=()=>{page++;ctx.setTransform(2,0,0,2,0,0);ctx.fillStyle='#fff';ctx.fillRect(0,0,595,842);ctx.fillStyle='#43513b';ctx.fillRect(0,0,595,8);ctx.font='bold 17px sans-serif';ctx.fillText(title,40,47);ctx.font='9px sans-serif';ctx.fillStyle='#62675e';ctx.fillText(rows.length+' matching records · generated '+new Date().toISOString(),40,66);y=86;};
 const finish=()=>{ctx.font='8px sans-serif';ctx.fillStyle='#62675e';ctx.fillText('TPG Mods · Admin export',40,817);ctx.fillText('Page '+page,510,817);const raw=atob(canvas.toDataURL('image/jpeg',0.94).split(',')[1]);pages.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));};
 const line=(value,bold=false)=>{ctx.font=(bold?'bold ':'')+(bold?'10':'9')+'px sans-serif';const paragraphs=text(value).split(/\r?\n/);for(const paragraph of paragraphs){let part='';for(const ch of paragraph){if(ctx.measureText(part+ch).width>510){if(y>785){finish();begin();ctx.font=(bold?'bold ':'')+(bold?'10':'9')+'px sans-serif';}ctx.fillStyle='#292e2b';ctx.fillText(part,40,y);y+=13;part=ch;}else part+=ch;}if(y>785){finish();begin();ctx.font=(bold?'bold ':'')+(bold?'10':'9')+'px sans-serif';}ctx.fillStyle='#292e2b';ctx.fillText(part,40,y);y+=13;}};
 begin();line('Scope: '+(filters||'All items · all time'));y+=12;
 if(!rows.length)line('No matching records.');
 rows.forEach((row,n)=>{if(y>710){finish();begin();}ctx.fillStyle='#eef0e9';ctx.fillRect(35,y-11,525,20);line('Record '+(n+1),true);y+=10;columns.forEach((col,c)=>{if(text(row[c]))line(col+': '+text(row[c]));});y+=20;});finish();
 const enc=new TextEncoder(),objects=[null,enc.encode('<< /Type /Catalog /Pages 2 0 R >>'),enc.encode('<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,n)=>(3+n*3)+' 0 R').join(' ')+'] >>')];
 pages.forEach((jpg,n)=>{const id=3+n*3;objects[id]=enc.encode('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Img '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');objects[id+1]=new Blob([enc.encode('<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n'),jpg,enc.encode('\nendstream')]);const content='q 595 0 0 842 0 0 cm /Img Do Q';objects[id+2]=enc.encode('<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');});
 const chunks=[enc.encode('%PDF-1.4\n')],offsets=[0];let length=chunks[0].length;
 for(let n=1;n<objects.length;n++){offsets[n]=length;const blob=new Blob([n+' 0 obj\n',objects[n],'\nendobj\n']);chunks.push(blob);length+=blob.size;}
 const xref=length;chunks.push('xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
 return new Blob(chunks,{type:'application/pdf'});
}
export async function downloadReport(format,report){
 const blob=format==='csv'?csvReport(report):format==='xlsx'?await xlsxReport(report):await pdfReport(report);
 browserDownload(blob,report.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+new Date().toISOString().slice(0,10)+'.'+format);
}
