import { signingKey } from './signing-key.js';

export function safeParts(path) {
  if (typeof path !== 'string' || !path || path.length > 500 || /[\\:\x00-\x1f<>"|?*]/.test(path)) throw Error('Unsafe release file path.');
  const parts = path.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) throw Error('Unsafe release file path.');
  return parts;
}
export async function fileHandle(root, path, create = false) {
  const parts = safeParts(path), name = parts.pop();
  let directory = root;
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create });
  return directory.getFileHandle(name, { create });
}
export async function maybeFile(root, path) {
  try { return await (await fileHandle(root, path)).getFile(); }
  catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
}
export async function hash(file) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
export async function verifyManifest(envelope, publicKey = signingKey) {
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const payload = decode(envelope.payload);
  const key = await crypto.subtle.importKey('jwk', publicKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(envelope.signature), payload)) throw Error('The release signature could not be verified.');
  const manifest = JSON.parse(new TextDecoder().decode(payload)), paths = new Set();
  if (manifest.format !== 1 || !/^[A-Za-z0-9_-]+$/.test(manifest.root || '') || !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 20000 || !Number.isSafeInteger(manifest.archiveSize) || manifest.archiveSize <= 0) throw Error('Unsupported release manifest.');
  for (const file of manifest.files) {
    safeParts(file.path);
    const path = file.path.toLowerCase();
    if (paths.has(path) || !/^[a-f0-9]{64}$/.test(file.sha256) || ![0, 8].includes(file.method) || ![file.size, file.offset, file.compressedSize].every(n => Number.isSafeInteger(n) && n >= 0) || file.size > 10737418240 || file.offset > manifest.archiveSize - file.compressedSize) throw Error('Invalid release file information.');
    paths.add(path);
  }
  for (const old of manifest.obsolete || []) {
    safeParts(old.path);
    if (paths.has(old.path.toLowerCase()) || !Array.isArray(old.hashes) || old.hashes.some(h => !/^[a-f0-9]{64}$/.test(h))) throw Error('Invalid obsolete file information.');
  }
  if (manifest.kneeboard) {
    const kb = manifest.kneeboard, names = new Set();
    if (kb.profileFolders && (!Array.isArray(kb.profileFolders) || kb.profileFolders.length > 10 || kb.profileFolders.some(name => safeParts(name).length !== 1))) throw Error('Invalid kneeboard folder information.');
    if (!Number.isSafeInteger(kb.archiveSize) || kb.archiveSize <= 0 || !Array.isArray(kb.files) || kb.files.length > 1000) throw Error('Invalid kneeboard manifest.');
    for (const file of kb.files) {
      if (safeParts(file.path).length !== 1 || names.has(file.path.toLowerCase()) || !/^[a-f0-9]{64}$/.test(file.sha256) || ![0,8].includes(file.method) || ![file.size,file.offset,file.compressedSize].every(n => Number.isSafeInteger(n) && n >= 0) || file.size > 104857600 || file.offset > kb.archiveSize-file.compressedSize) throw Error('Invalid kneeboard file information.');
      names.add(file.path.toLowerCase());
      if (file.chapterPath !== undefined) {
        safeParts(file.chapterPath);
        const original = manifest.files.find(entry => entry.path.toLowerCase() === ('KNEEBOARD/' + file.chapterPath).toLowerCase());
        if (!original || original.size !== file.size || original.sha256 !== file.sha256) throw Error('Invalid kneeboard chapter information.');
      }
    }
  }
  return manifest;
}
export async function checkFiles(root, manifest, progress = () => {}) {
  const changed = [];
  let completed = 0;
  for (const entry of manifest.files) {
    const file = await maybeFile(root, entry.path);
    if (!file) changed.push({ ...entry, comparison: 'missing' });
    else if (file.size !== entry.size || await hash(file) !== entry.sha256) changed.push({ ...entry, comparison: 'changed' });
    progress(++completed, manifest.files.length);
  }
  return changed;
}
export function modFilesOnly(manifest) {
  const isKneeboard = path => path.split('/').some(part => part.toLowerCase() === 'kneeboard');
  return { ...manifest, files: manifest.files.filter(file => !isKneeboard(file.path)), obsolete: (manifest.obsolete || []).filter(file => !isKneeboard(file.path)) };
}
export async function writeFile(root, path, content) {
  const handle = await fileHandle(root, path, true), writer = await handle.createWritable();
  try { await writer.write(content); await writer.close(); }
  catch (error) { try { await writer.abort(); } catch {} throw error; }
}
export async function copyFile(source, destination, path) {
  const file = await (await fileHandle(source, path)).getFile();
  const target = await fileHandle(destination, path, true), writer = await target.createWritable();
  await file.stream().pipeTo(writer);
}
export async function deleteFile(root, path) {
  const parts = safeParts(path), name = parts.pop(); let directory = root;
  for (const part of parts) directory = await directory.getDirectoryHandle(part);
  try { await directory.removeEntry(name); } catch (error) { if (error.name !== 'NotFoundError') throw error; }
}
export async function stageFile(transaction, entry, compressedStream) {
  const staged = await transaction.getDirectoryHandle('staged', { create: true });
  const writer = await (await fileHandle(staged, entry.path, true)).createWritable();
  let received = 0;
  const bounded = new TransformStream({ transform(chunk, controller) {
    received += chunk.byteLength;
    if (received > entry.size) throw Error('Release file exceeded its expected size.');
    controller.enqueue(chunk);
  }});
  const decoded = entry.method === 8 ? compressedStream.pipeThrough(new DecompressionStream('deflate-raw')) : compressedStream;
  await decoded.pipeThrough(bounded).pipeTo(writer);
  const file = await (await fileHandle(staged, entry.path)).getFile();
  if (received !== entry.size || await hash(file) !== entry.sha256) throw Error('Release file checksum did not match. Your installation has not been changed.');
}
export async function saveJournal(transaction, journal) { await writeFile(transaction, 'journal.json', JSON.stringify(journal)); }
export async function readJournal(transaction) { return JSON.parse(await (await (await fileHandle(transaction, 'journal.json')).getFile()).text()); }
async function recoverFiles(root, transaction) {
  const journal = await readJournal(transaction), backup = await transaction.getDirectoryHandle('backup', { create: true });
  if (journal.root !== root.name) throw Error('Select the mod folder used for this backup.');
  const failures = [];
  for (const change of [...journal.changes].reverse()) {
    try {
      const current = await maybeFile(root, change.path);
      if (change.existed) {
        const original = await maybeFile(backup, change.path);
        if (!original || await hash(original) !== change.beforeHash) throw Error('Backup checksum did not match.');
        if (!current || await hash(current) !== change.beforeHash) await copyFile(backup, root, change.path);
      } else if (current) await deleteFile(root, change.path);
    } catch { failures.push(change.path); }
  }
  journal.status = failures.length ? 'recovery-needed' : 'restored'; await saveJournal(transaction, journal);
  if (failures.length) throw Error('Some files could not be restored. Close DCS and retry the interrupted operation. Backup folder: ' + transaction.name);
}
export async function applyFiles(root, transaction, manifest, changed, progress = () => {}) {
  const staged = await transaction.getDirectoryHandle('staged'), backup = await transaction.getDirectoryHandle('backup', { create: true });
  // Every replacement must be fully verified before the first installed file changes.
  for (const entry of changed) { const file = await maybeFile(staged, entry.path); if (!file || file.size !== entry.size || await hash(file) !== entry.sha256) throw Error('A staged file could not be verified. Your installation has not been changed.'); }
  const journal = { format: 1, root: root.name, version: manifest.version, status: 'applying', changes: [] };
  const plan = changed.map(entry => ({ path: entry.path, remove: false }));
  for (const old of manifest.obsolete || []) { const file = await maybeFile(root, old.path); if (file && old.hashes.includes(await hash(file))) plan.push({ path: old.path, remove: true }); }
  await saveJournal(transaction, journal);
  try {
    let completed = 0;
    for (const item of plan) {
      const original = await maybeFile(root, item.path);
      const change = { ...item, existed: !!original, beforeHash: original ? await hash(original) : null };
      if (original) {
        await copyFile(root, backup, item.path);
        if (await hash(await maybeFile(backup, item.path)) !== change.beforeHash) throw Error('Could not verify an installation backup.');
      }
      journal.changes.push(change); await saveJournal(transaction, journal);
      if (item.remove) await deleteFile(root, item.path); else await copyFile(staged, root, item.path);
      progress(++completed, plan.length);
    }
    if ((await checkFiles(root, manifest)).length) throw Error('The final file check did not match the release.');
    journal.status = 'complete'; await saveJournal(transaction, journal);
  } catch (error) {
    try { await recoverFiles(root, transaction); }
    catch (recovery) { throw recovery; }
    throw Error('The update stopped. Previous files were restored. Close DCS and retry. ' + (error.name === 'NotAllowedError' ? 'Folder access was denied.' : ''));
  }
}
