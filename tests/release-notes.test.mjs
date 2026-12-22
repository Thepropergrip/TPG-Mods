import {test} from 'node:test';
import assert from 'node:assert/strict';
import {releaseNotesHTML,notesHTML,noteSummary,noteEditorHTML} from '../site/testing/release-notes.js';
test('changelogs show an explicit concise summary and preserve the full writeup collapsed',()=>{
 const note={title:'AP Route Mode',summary:'Increased maximum climb rate from 1,000 ft/min to 1,500 ft/min.',text:'Climbs up to 1,500 ft/min. Airspeed and flight limits still apply.'};
 const html=releaseNotesHTML([{version:'1',notes:[note]},{version:'2',notes:[{title:'Another change',summary:'Fixed another item.',text:'Complete second writeup.'}]}]);
 assert.ok(html.includes('<strong>AP Route Mode:</strong> Increased maximum climb rate from 1,000 ft/min to 1,500 ft/min.'));
 assert.equal((html.match(/<details\b/g)||[]).length,1);assert.ok(!html.includes('<details open'));
 assert.ok(html.includes('Show details'));assert.ok(html.includes('Hide details'));
 assert.ok(html.indexOf(note.text)>html.indexOf('<summary'));
});
test('older entries get one sentence without breaking decimal version numbers',()=>{
 assert.equal(noteSummary({text:'Updated DCS 2.9.34.31370 compatibility. Older processors remain supported.'}),'Updated DCS 2.9.34.31370 compatibility.');
 const html=releaseNotesHTML([{version:'1',notes:[{title:'<script>',summary:'<img src=x>',text:'<iframe>Full details</iframe>'}]}]);
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.ok(html.includes('&lt;iframe&gt;'));
 assert.ok(noteEditorHTML({title:'"',summary:'<b>',text:'</textarea><script>'}).includes('&lt;/textarea&gt;'));
});

test('an administrator summary is displayed and reopened exactly after its first sentence',()=>{
 const note={title:'User Guide Updates',summary:'Updated the guide. -J',text:'Full explanation stays in details.'};
 assert.equal(noteSummary(note),note.summary);
 assert.ok(notesHTML([note]).includes('Updated the guide. -J'));
 assert.ok(noteEditorHTML(note).includes('value="Updated the guide. -J"'));
});

test('sectioned concise notes retain headings without repeating identical expanded details',()=>{
 const notes=[{group:'Bug fixes',title:'Controls',summary:'Fixed the controls.',text:'Fixed the controls.'},{group:'Additions and refinements',title:'Guides',summary:'Added chapter navigation.',text:'Added chapter navigation.'}];
 const html=releaseNotesHTML([{version:'1',notes}],false);
 assert.ok(html.includes('<h4>Bug fixes</h4>'));assert.ok(html.includes('<h4>Additions and refinements</h4>'));
 assert.equal((html.match(/<li>/g)||[]).length,2);assert.ok(!html.includes('<details'));
 assert.ok(noteEditorHTML(notes[0]).includes('data-note-group value="Bug fixes"'));
 assert.ok(!releaseNotesHTML([{version:'1',notes:[{...notes[0],group:'<script>'}]}]).includes('<script>'));
});
