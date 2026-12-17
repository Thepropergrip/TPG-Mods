const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function noteSummary(note){
 const value=String(note.summary||note.text||'').replace(/\s+/g,' ').trim();
 // Preserve version/build numbers: sentence punctuation must end the text or
 // be followed by whitespace, rather than another digit.
 return value.match(/^.*?[.!?](?=\s|$)/)?.[0]||value;
}
export function notesHTML(notes){
 return notes.map(note=>'<li><p class="note-summary"><strong>'+escape(note.title)+':</strong> '+escape(noteSummary(note))+'</p><details class="note-details"><summary aria-label="Details: '+escape(note.title)+'">Details</summary><p>'+escape(note.text||note.summary||'')+'</p></details></li>').join('');
}
export function noteEditorHTML(note={}){
 return '<fieldset class="release-note-editor" data-note-editor><legend>Change</legend><label class="field">Title<input data-note-title required maxlength="120" value="'+escape(note.title)+'" placeholder="AP Route Mode"></label><label class="field">One-sentence summary<input data-note-summary required maxlength="300" value="'+escape(noteSummary(note))+'" placeholder="Increased maximum climb rate from 1,000 ft/min to 1,500 ft/min."></label><label class="field">Full details<textarea data-note-details rows="4" maxlength="2000" placeholder="Conditions, limitations and supporting explanation">'+escape(note.text)+'</textarea></label><button class="textbtn" type="button" data-remove-note>Remove change</button></fieldset>';
}
