import {test} from 'node:test';
import assert from 'node:assert/strict';
import {COLORS,STANDARD_COLORS,EARTH_COLORS,BULLETS,validateDocument,documentHTML,plainDocument,documentText,titleMarkerHTML} from '../site/testing/priority-content.js';

test('priority renderer escapes markup and only renders named formats and fixed weapon markers',()=>{
 const doc=validateDocument({version:1,blocks:[{type:'p',runs:[{text:'<img src=x onerror=alert(1)> & -J',color:'red',bold:true,style:'background:url(https://bad.test)'}]},{type:'li',bullet:'tolun',level:0,runs:[{text:'Right-facing Tolun'}]},{type:'li',bullet:'mam-l',level:0,runs:[{text:'Upright MAM-L'}]}]});
 const html=documentHTML(doc);assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('https://bad.test'));assert.ok(html.includes('bullet-tolun'));assert.ok(html.includes('bullet-mam-l'));assert.ok(html.includes('text-color-red'));
 assert.equal(COLORS.length,48);assert.equal(STANDARD_COLORS.length,24);assert.equal(EARTH_COLORS.length,24);assert.equal(new Set(COLORS.map(c=>c.hex)).size,48);assert.equal(BULLETS.length,12);
 assert.throws(()=>validateDocument({version:1,blocks:[{type:'li',bullet:'url(bad)',runs:[]}]}));
 assert.equal(documentText(plainDocument('First line\n\nLast -J -J')),'First line\n\nLast -J -J');
 assert.ok(titleMarkerHTML('tolun').includes('title-marker-tolun'));assert.ok(titleMarkerHTML('mam-l').includes('title-marker-mam-l'));assert.ok(titleMarkerHTML('small-airburst').includes('title-marker-small-airburst'));assert.ok(documentHTML({version:1,blocks:[{type:'li',bullet:'small-airburst',runs:[{text:'Airburst detail'}]}]}).includes('bullet-small-airburst'));assert.equal(titleMarkerHTML(''),'');assert.throws(()=>titleMarkerHTML('" onclick="bad'));
});

test('inline markers render safely in repeated title and text positions and preserve bounded documents',async()=>{
 const {inlineMarkerHTML,titleHTML,titleLength}=await import('../site/testing/priority-content.js');
 const title='[[small-airburst]] Start [[tolun]] middle [[mam-l]]';
 assert.equal((titleHTML(title).match(/data-inline-marker=/g)||[]).length,3);assert.ok(titleHTML(title).startsWith('<span'));assert.ok(titleHTML(title).includes('Start '));assert.ok(titleHTML('<img onerror=bad> [[unknown]]').includes('&lt;img'));assert.throws(()=>inlineMarkerHTML('url(https://bad.test)'));
 assert.equal(titleLength('[[tolun]]abc[[mam-l]]'),5);
 const value={version:1,blocks:[{type:'p',runs:[{marker:'small-airburst'},{text:' beginning ',bold:true},{marker:'tolun'},{text:' middle '},{marker:'mam-l'},{marker:'small-airburst'}]}]};
 const clean=validateDocument(value);assert.deepEqual(clean,value);assert.equal((documentHTML(clean).match(/data-inline-marker=/g)||[]).length,4);assert.ok(documentText(clean).includes('[[tolun]] middle [[mam-l]]'));
 for(const run of [{marker:'evil'},{marker:'number'},{marker:'tolun',text:'ambiguous'},{marker:{url:'bad'}}])assert.throws(()=>validateDocument({version:1,blocks:[{type:'p',runs:[run]}]}));
 assert.throws(()=>validateDocument({version:1,blocks:[{type:'p',runs:Array.from({length:1501},()=>({marker:'tolun'}))}]}));
});

test('legacy leading title markers become editable inline markers without dropping title text or existing inline markers',async()=>{
 const {editableTitle,titleHTML}=await import('../site/testing/priority-content.js');
 assert.equal(editableTitle({title:'Existing heading',titleBullet:'tolun'}),'[[tolun]] Existing heading');
 assert.equal(editableTitle({title:'Existing [[mam-l]] heading',titleBullet:'small-airburst'}),'[[small-airburst]] Existing [[mam-l]] heading');
 const migrated={title:editableTitle({title:'Existing heading',titleBullet:'tolun'}),titleBullet:''};assert.equal(editableTitle(migrated),migrated.title);assert.equal((titleHTML(editableTitle(migrated)).match(/data-inline-marker=/g)||[]).length,1);
 assert.equal(editableTitle({title:'Normal heading'}),'Normal heading');
});
