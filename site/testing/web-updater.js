import { verifyManifest, checkFiles, maybeFile, stageFile, applyFiles, readJournal, restoreFiles, saveJournal, modFilesOnly } from './updater-engine.js';
import { chooseDcsFolder, findModFolder, hasDcsFolder } from './dcs-location.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size = bytes => (bytes / 1048576).toFixed(1) + ' MB';
export async function recoveryStore(modId, value) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tpg-updater-recovery', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('handles');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, transaction = db.transaction('handles', value ? 'readwrite' : 'readonly');
      const operation = value ? transaction.objectStore('handles').put(value, modId) : transaction.objectStore('handles').get(modId);
      let result; operation.onsuccess = () => { result = operation.result; };
      transaction.oncomplete = () => { db.close(); resolve(result); }; transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  });
}
export function mountUpdater(container, { api, modId, modName, releases }) {
  let root, backupParent, transaction, manifest, changed = [], installed = '', transfer, recovery;
  const state = { busy: false };
  let supported = !!window.showDirectoryPicker && typeof DecompressionStream === 'function';
  try { new DecompressionStream('deflate-raw'); } catch { supported = false; }
  container.innerHTML = '<p>Check your installation and apply the latest files here. No app installation is required. Local file contents stay on your computer. Kneeboard files are managed separately and are left alone by this tool.</p>' +
    (supported ? '<ol class="updater-steps"><li>Choose your <strong>Saved Games → DCS</strong> folder. The tool finds ' + escape(modName) + ' automatically.</li><li>Review the actual file comparison.</li><li>Choose a backup folder in Documents, close DCS and install.</li></ol>' : '<p class="notice">Automatic updates need a desktop browser with folder access, such as current Chrome, Edge or Brave. You can check the version label by selecting entry.lua below, or use Download full mod for manual installation.</p>') +
    '<div class="row"><button class="btn primary" id="web-choose" ' + (supported ? '' : 'hidden') + '>' + (hasDcsFolder()?'Analyze selected DCS folder':'Choose DCS Saved Games folder') + '</button><button class="textbtn" id="web-change-folder" ' + (supported ? '' : 'hidden') + '>Change folder</button>' + (supported ? '' : '<label class="btn file-button">Check version label from entry.lua<input id="web-version-file" type="file" accept=".lua"></label>') + '</div>' +
    '<p id="web-status" role="status" class="notice">Choose the DCS profile where your mod is installed.</p><div id="web-version" class="version-summary"></div><section id="web-comparison" hidden><h3>Installed files compared with latest</h3><p id="web-comparison-summary"></p><label class="field">Find a file<input type="search" id="web-file-search" placeholder="File name, folder, changed, missing or matching"></label><div id="web-file-list" class="comparison-list"></div><button id="web-more-files" class="textbtn" hidden>Show more files</button></section><details id="web-notes"><summary>Release notes</summary><div id="web-notes-content"></div></details>' +
    '<div id="web-install-setup" hidden><p id="web-required"></p><button class="btn" id="web-backup">Choose backup folder in Documents</button><p id="web-backup-name" class="small"></p><label class="check-label"><input id="web-dcs" type="checkbox">DCS is closed.</label><p class="small">Changed files are backed up before replacement. Custom files and saved captures are preserved. Keep this page open until the update finishes.</p><button id="web-install" class="btn primary" disabled>Apply update or repair</button></div>' +
    '<button id="web-restore" class="btn" hidden>Restore previous files</button><p id="web-backup-status" class="small"></p>';
  const $ = selector => container.querySelector(selector);
  const tell = message => { $('#web-status').textContent = message; };
  const report = (stage, detail = {}) => api('/updater/report', { method: 'POST', body: { modId, stage, installedVersion: installed, latestVersion: releases[0]?.version || '', ...detail } }).catch(() => {});
  function versionReport(value) {
    installed = value;
    const index = releases.findIndex(r => r.version === installed), latest = releases[0];
    let behind = index === 0 ? 'Your version is current.' : index > 0 ? index + ' release' + (index === 1 ? '' : 's') + ' behind.' : 'This version is outside the recorded release history; its exact release count is unknown.';
    if (index < 0 && latest) {
      const from = installed.split('.'), to = latest.version.split('.');
      if (from.length === to.length && from.length > 1 && from.slice(0,-1).join('.') === to.slice(0,-1).join('.') && /^\d+$/.test(from.at(-1)) && /^\d+$/.test(to.at(-1)) && Number(to.at(-1)) > Number(from.at(-1))) behind = (Number(to.at(-1)) - Number(from.at(-1))) + ' numbered versions behind. Some older release notes are unavailable.';
    }
    $('#web-version').innerHTML = '<p><strong>Installed version</strong> ' + escape(installed) + '</p><p><strong>Latest version</strong> ' + escape(latest?.version || 'Not published') + '</p><p>' + escape(behind) + '</p>';
    $('#web-notes-content').innerHTML = '<h3>' + (index === 0 ? 'Latest release notes' : 'Changes since your version') + '</h3>' + releases.slice(0,index > 0 ? index : index === 0 ? 1 : releases.length).map(r => '<h4>Version ' + escape(r.version) + '</h4><ul class="changes-list">' + r.notes.map(n => '<li><strong>' + escape(n.title) + '</strong><p>' + escape(n.text) + '</p></li>').join('') + '</ul>').join('');
  }
  let comparisonRows = [], visibleFiles = 50;
  function renderComparison() {
    const query = $('#web-file-search').value.toLowerCase();
    const rows = comparisonRows.filter(row => (row.path + ' ' + row.comparison).toLowerCase().includes(query));
    $('#web-file-list').innerHTML = rows.slice(0,visibleFiles).map(row => '<div class="comparison-row ' + (row.comparison === 'matching' ? '' : 'file-difference') + '"><div><strong>' + escape(row.path.split('/').at(-1)) + '</strong><span class="small">' + escape(row.path) + '</span></div><span class="comparison-state">' + (row.comparison === 'missing' ? 'New / missing in your copy' : row.comparison === 'changed' ? 'Different from latest' : 'Matches latest') + '</span></div>').join('') || '<p>No matching files.</p>';
    $('#web-more-files').hidden = rows.length <= visibleFiles;
  }
  function scannedFiles(candidate, differences) {
    const results = new Map(differences.map(f => [f.path,f.comparison]));
    comparisonRows = candidate.files.map(f => ({ path:f.path, comparison:results.get(f.path) || 'matching' })).sort((a,b) => Number(a.comparison === 'matching') - Number(b.comparison === 'matching') || a.path.localeCompare(b.path));
    visibleFiles = 50; $('#web-file-search').value = ''; $('#web-comparison').hidden = false;
    const missing = differences.filter(f => f.comparison === 'missing').length;
    $('#web-comparison-summary').textContent = (differences.length - missing) + ' different · ' + missing + ' new / missing · ' + (candidate.files.length - differences.length) + ' matching. Changed and missing files appear first in yellow.';
    renderComparison();
  }
  $('#web-file-search').oninput = () => { visibleFiles=50;renderComparison(); };
  $('#web-more-files').onclick = () => { visibleFiles+=100;renderComparison(); };
  const detectVersion = source => source.match(/version\s*=\s*["']([^"']+)["']/)?.[1] || 'Unknown';
  function buttons() {
    $('#web-install').disabled = state.busy || !root || !manifest || !changed.length || !backupParent || !$('#web-dcs').checked;
    for (const selector of ['#web-choose','#web-change-folder','#web-backup','#web-dcs','#web-version-file','#web-restore']) if ($(selector)) $(selector).disabled = state.busy;
    container.closest('dialog').querySelector('.close').disabled = state.busy;
  }
  async function run(action) {
    if (state.busy) return; state.busy = true; buttons();
    const unload = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', unload);
    try { await action(); }
    catch (error) { if (error.name !== 'AbortError') tell(error.message === 'Download Failed' ? 'Download Failed' : error.message || 'The operation could not be completed.'); }
    finally { state.busy = false; window.removeEventListener('beforeunload', unload); buttons(); }
  }
  if ($('#web-version-file')) $('#web-version-file').onchange = () => run(async () => {
    const file = $('#web-version-file').files[0]; if (!file) return;
    if (file.name.toLowerCase() !== 'entry.lua' || file.size > 1048576) throw Error('Select entry.lua from the installed mod folder.');
    versionReport(detectVersion(await file.text())); tell('Version checked.'); await report('version_checked');
  });
  function analyzeLocation(force = false) {
    // Start the picker directly in the button gesture, before any network work.
    const picker = chooseDcsFolder(force);
    run(async () => {
      manifest = null; changed = []; transfer = null; $('#web-install-setup').hidden = true;
      $('#web-comparison').hidden = true;
      const profile = await picker;
      tell('Finding the current release and installed mod...');
      const grant = await api('/downloads/request', { method: 'POST', body: { kind: 'manifest', modId } });
      const result = await fetch(grant.url, { credentials: 'same-origin', cache: 'no-store' });
      if (!result.ok) throw Error('Download Failed');
      const candidate = modFilesOnly(await verifyManifest(await result.json()));
      root = await findModFolder(profile,candidate.root);
      const entry = await maybeFile(root,'entry.lua'); if(!entry || entry.size>1048576) throw Error('The installed mod is missing entry.lua. Use Download full mod for a new installation.');
      versionReport(detectVersion(await entry.text()));
      if (candidate.version !== releases[0]?.version) throw Error('The current release changed. Close this tool and reopen it.');
      changed = await checkFiles(root, candidate, (done,total) => { if (done % 25 === 0 || done === total) tell('Checking installed files · ' + done + ' of ' + total); });
      manifest = candidate;
      scannedFiles(candidate, changed);
      $('#web-required').textContent = changed.length + ' files to replace or repair · ' + size(changed.reduce((total,f) => total + f.compressedSize,0)) + ' to download.';
      $('#web-install-setup').hidden = !changed.length;
      tell(changed.length ? 'Check complete. Review the changes, choose a backup folder and close DCS.' : 'All managed files match the latest release.');
      await report('files_checked', { changedCount: changed.length });
    });
  }
  $('#web-choose').onclick = () => analyzeLocation();
  $('#web-change-folder').onclick = () => analyzeLocation(true);
  $('#web-backup').onclick = () => {
    const picker = window.showDirectoryPicker({ id: 'tpg-mod-backups', mode: 'readwrite', startIn: 'documents' });
    run(async () => {
      const selected = await picker;
      if (await root.isSameEntry(selected) || await root.resolve(selected) || await selected.resolve(root)) throw Error('Choose a separate backup folder outside the mod, preferably in Documents.');
      backupParent = selected; $('#web-backup-name').textContent = 'Backup location · ' + selected.name;
    });
  };
  $('#web-dcs').onchange = buttons;
  $('#web-install').onclick = () => run(async () => {
    if (!$('#web-dcs').checked || !manifest || !changed.length || !backupParent) throw Error('Choose a backup folder and confirm DCS is closed.');
    if (recovery?.transaction) {
      const permission = await recovery.transaction.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted') throw Error('Review the previous backup using Restore previous files before starting another update.');
      const journal = await readJournal(recovery.transaction); if (['applying','recovery-needed'].includes(journal.status)) throw Error('Restore the interrupted update before starting another update.');
    }
    transaction = await backupParent.getDirectoryHandle('TPG_Update_' + new Date().toISOString().replace(/[:.]/g,'-') + '_' + modId, { create: true });
    await saveJournal(transaction, { format: 1, root: root.name, version: manifest.version, status: 'downloading', changes: [] });
    try {
      transfer ||= await api('/downloads/request', { method: 'POST', body: { kind: 'update', modId } });
      let done = 0;
      for (const entry of changed) {
        tell('Downloading changed files · ' + (++done) + ' of ' + changed.length);
        if (!entry.compressedSize) { await stageFile(transaction, entry, new Blob([]).stream()); continue; }
        const response = await fetch(transfer.url, { headers: { Range: 'bytes=' + entry.offset + '-' + (entry.offset + entry.compressedSize - 1) }, credentials: 'same-origin', cache: 'no-store' });
        if (response.status !== 206 || response.headers.get('Content-Range') !== 'bytes ' + entry.offset + '-' + (entry.offset + entry.compressedSize - 1) + '/' + manifest.archiveSize) throw Error('Download Failed');
        await stageFile(transaction, entry, response.body);
      }
      tell('Installing verified files and saving backups...');
      recovery = { root, transaction }; await recoveryStore(modId,recovery);
      $('#web-restore').hidden = false; $('#web-backup-status').textContent = 'Backup folder · ' + transaction.name;
      await applyFiles(root, transaction, manifest, changed, (done,total) => tell('Installing verified files · ' + done + ' of ' + total));
      changed = []; scannedFiles(manifest,changed); versionReport(manifest.version); $('#web-install-setup').hidden = true;
      tell('Update complete. Installed version ' + manifest.version + '. Previous files are available using Restore previous files.');
      await report('update_completed', { changedCount: 0 });
    } catch (error) { await report('update_failed', { detail: error.message }); throw error; }
  });
  $('#web-restore').onclick = () => {
    if (!recovery) return;
    const permissions = Promise.all([recovery.root.requestPermission({ mode: 'readwrite' }), recovery.transaction.requestPermission({ mode: 'readwrite' })]);
    run(async () => {
      if ((await permissions).some(p => p !== 'granted')) throw Error('Folder access is required to restore these files.');
      if (!confirm('Close DCS before continuing. Restore the files saved before the last update?')) return;
      tell('Restoring previous files...'); await restoreFiles(recovery.root, recovery.transaction);
      manifest = null; changed = []; $('#web-install-setup').hidden = true; $('#web-restore').hidden = true;
      tell('Previous files restored. Check the mod folder again before updating.'); await report('files_restored');
    });
  };
  recoveryStore(modId).then(value => {
    if (!value?.transaction) return; recovery = value; $('#web-restore').hidden = false;
    $('#web-backup-status').textContent = 'A previous local backup is available · ' + value.transaction.name;
  }).catch(() => {});
  return state;
}
