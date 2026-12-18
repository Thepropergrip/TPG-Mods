import{test}from'node:test';import assert from'node:assert/strict';
import{csvReport,xlsxReport}from'../site/testing/report-export.js';
const report={title:'Test report',filters:'Mod: Altay',columns:['Title','Notes'],rows:[['AKKOR & lamps','Line one\nLine two'],['=FORMULA()','Turkish: Türkiye']]};
test('CSV exports preserve quoted multiline text and protect spreadsheet formula cells',async()=>{
 const csv=await csvReport(report).text();assert(csv.includes('"Line one\nLine two"'));assert(csv.includes('"\'=FORMULA()"'));assert(csv.includes('Türkiye'));assert(csv.includes('"Title","Notes"'));
});
test('XLSX exports contain real OOXML sheets, frozen headings, metadata, all rows and safe text cells',async()=>{
 const bytes=new Uint8Array(await(await xlsxReport(report)).arrayBuffer()),view=new DataView(bytes.buffer),files=new Map();let at=0;
 while(view.getUint32(at,true)===0x04034b50){const length=view.getUint32(at+18,true),nameLength=view.getUint16(at+26,true),extra=view.getUint16(at+28,true),start=at+30+nameLength+extra;files.set(new TextDecoder().decode(bytes.slice(at+30,at+30+nameLength)),new TextDecoder().decode(bytes.slice(start,start+length)));at=start+length;}
 assert(files.has('xl/workbook.xml'));const sheet=files.get('xl/worksheets/sheet1.xml');assert(sheet.includes('AKKOR &amp; lamps'));assert(sheet.includes('Türkiye'));assert(sheet.includes('=FORMULA()'));assert(!sheet.includes('<f>'));assert(sheet.includes('state="frozen"'));assert(sheet.includes('<row r="3">'));assert(files.get('xl/worksheets/sheet2.xml').includes('Mod: Altay'));
});
