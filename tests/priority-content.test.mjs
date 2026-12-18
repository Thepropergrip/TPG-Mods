import {test} from 'node:test';
import assert from 'node:assert/strict';
import {COLORS,BULLETS,validateDocument,documentHTML,plainDocument,documentText} from '../site/testing/priority-content.js';

test('priority renderer escapes markup and only renders named formats and fixed weapon markers',()=>{
 const doc=validateDocument({version:1,blocks:[{type:'p',runs:[{text:'<img src=x onerror=alert(1)> & -J',color:'red',bold:true,style:'background:url(https://bad.test)'}]},{type:'li',bullet:'tolun',level:0,runs:[{text:'Right-facing Tolun'}]},{type:'li',bullet:'mam-l',level:0,runs:[{text:'Upright MAM-L'}]}]});
 const html=documentHTML(doc);assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('https://bad.test'));assert.ok(html.includes('bullet-tolun'));assert.ok(html.includes('bullet-mam-l'));assert.ok(html.includes('text-color-red'));
 assert.equal(COLORS.length,24);assert.equal(new Set(COLORS.map(c=>c.hex)).size,24);assert.equal(BULLETS.length,11);
 assert.throws(()=>validateDocument({version:1,blocks:[{type:'li',bullet:'url(bad)',runs:[]}]}));
 assert.equal(documentText(plainDocument('First line\n\nLast -J -J')),'First line\n\nLast -J -J');
});
