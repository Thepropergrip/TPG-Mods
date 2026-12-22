const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function noteSummary(note){
 const summary=String(note.summary||'').replace(/\s+/g,' ').trim();
 if(summary)return summary;
 const value=String(note.text||'').replace(/\s+/g,' ').trim();
 // Preserve version/build numbers: sentence punctuation must end the text or
 // be followed by whitespace, rather than another digit.
 return value.match(/^.*?[.!?](?=\s|$)/)?.[0]||value;
}
export function notesHTML(notes){
 return notes.map(note=>'<li><p class="note-summary"><strong>'+escape(note.title)+':</strong> '+escape(noteSummary(note))+'</p></li>').join('');
}
function groupedNotesHTML(notes,full=false){
 const groups=[];
 for(const note of notes){const name=String(note.group||'').trim();if(groups.at(-1)?.name!==name)groups.push({name,notes:[]});groups.at(-1).notes.push(note);}
 return groups.map(group=>(group.name?'<h4>'+escape(group.name)+'</h4>':'')+'<ul class="'+(full?'full-notes-list':'changes-list')+'">'+(full?group.notes.map(note=>'<li><strong>'+escape(note.title)+'</strong><p>'+escape(note.text||note.summary||'')+'</p></li>').join(''):notesHTML(group.notes))+'</ul>').join('');
}
export function releaseNotesHTML(releases,showVersions=true){
 const shown=releases.filter(release=>release.notes?.length);
 if(!shown.length)return '';
 const heading=release=>showVersions?'<h3>Version '+escape(release.version)+'</h3>':'';
 const brief=shown.map(release=>heading(release)+groupedNotesHTML(release.notes)).join('');
 if(!shown.some(release=>release.notes.some(note=>note.text&&note.text.trim()!==noteSummary(note))))return brief;
 const full=shown.map(release=>heading(release)+groupedNotesHTML(release.notes,true)).join('');
 return brief+'<details class="note-details release-details"><summary><span class="show-details-label">Show details</span><span class="hide-details-label">Hide details</span></summary><div class="full-notes-writeup">'+full+'</div></details>';
}
export function noteEditorHTML(note={}){
 return '<fieldset class="release-note-editor" data-note-editor><legend>Change</legend><input type="hidden" data-note-group value="'+escape(note.group)+'"><label class="field">Title<input data-note-title required maxlength="120" value="'+escape(note.title)+'" placeholder="AP Route Mode"></label><label class="field">One-sentence summary<input data-note-summary required maxlength="300" value="'+escape(noteSummary(note))+'" placeholder="Increased maximum climb rate from 1,000 ft/min to 1,500 ft/min."></label><label class="field">Full details<textarea data-note-details rows="4" maxlength="2000" placeholder="Conditions, limitations and supporting explanation">'+escape(note.text)+'</textarea></label><button class="textbtn" type="button" data-remove-note>Remove change</button></fieldset>';
}
