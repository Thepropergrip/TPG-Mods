import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { safeParts, verifyManifest, hash, checkFiles, stageFile, applyFiles, maybeFile, readJournal, modFilesOnly } from '../site/testing/updater-engine.js';
import { selectedZip } from '../site/testing/zip-download.js';
import { findModFolder, findKneeboardFolders } from '../site/testing/dcs-location.js';

class Directory {
  constructor(name, state = { files: new Map(), directories: new Set(['']), fail: null }, prefix = '') { this.name = name; this.state = state; this.prefix = prefix; }
  async getDirectoryHandle(name, { create = false } = {}) {
    const path = this.prefix + name + '/';
    if (!this.state.directories.has(path)) { if (!create) throw new DOMException('Not found', 'NotFoundError'); this.state.directories.add(path); }
    return new Directory(name, this.state, path);
  }
  async getFileHandle(name, { create = false } = {}) {
    const state = this.state, path = this.prefix + name;
    if (!state.files.has(path)) { if (!create) throw new DOMException('Not found', 'NotFoundError'); state.files.set(path, new Blob([])); }
    return {
      async getFile() { return state.files.get(path); },
      async createWritable() {
        if (state.fail === path) { state.fail = null; throw new DOMException('File locked', 'NoModificationAllowedError'); }
        const chunks = [];
        const stream = new WritableStream({ write(chunk) { chunks.push(chunk); }, close() { state.files.set(path, new Blob(chunks)); }, abort() {} });
        for (const method of ['write','close','abort']) stream[method] = async (...args) => { const writer = stream.getWriter(); try { return await writer[method](...args); } finally { writer.releaseLock(); } };
        return stream;
      }
    };
  }
  async removeEntry(name) { if (!this.state.files.delete(this.prefix + name)) throw new DOMException('Not found','NotFoundError'); }
  async put(path, value) { const parts = path.split('/'); let dir = this; while (parts.length > 1) dir = await dir.getDirectoryHandle(parts.shift(),{create:true}); const writer = await (await dir.getFileHandle(parts[0],{create:true})).createWritable(); await writer.write(value); await writer.close(); }
}
const entry = async (path, value) => ({ path, size: new Blob([value]).size, sha256: await hash(new Blob([value])), method: 8, offset: 0, compressedSize: deflateRawSync(Buffer.from(value)).length });
const stage = (transaction, entry, value) => stageFile(transaction,entry,new Blob([deflateRawSync(Buffer.from(value))]).stream());
test('browser updater rejects unsafe paths, signatures and duplicate Windows file names', async () => {
  for (const path of ['../entry.lua','/absolute','dir\\entry.lua','dir/file:ads','CON.txt','dir/../file','dir./file','dir//file']) assert.throws(() => safeParts(path));
  const pair = generateKeyPairSync('rsa',{modulusLength:2048}), publicKey = pair.publicKey.export({format:'jwk'});
  const file = await entry('entry.lua','version = "1.0"');
  const manifest = { format:1, root:'Test_Mod', version:'1.0', archiveSize:1000, files:[file], obsolete:[] };
  const envelope = data => { const payload=Buffer.from(JSON.stringify(data)); return { payload:payload.toString('base64'),signature:sign('sha256',payload,pair.privateKey).toString('base64') }; };
  assert.equal((await verifyManifest(envelope(manifest),publicKey)).version,'1.0');
  const altered = envelope(manifest); altered.payload = Buffer.from('{}').toString('base64');
  await assert.rejects(() => verifyManifest(altered,publicKey), /signature/);
  await assert.rejects(() => verifyManifest(envelope({...manifest,files:[file,{...file,path:'ENTRY.LUA'}]}),publicKey),/Invalid release/);
});
test('browser update repairs changed and missing files, preserves custom files', async () => {
  const root = new Directory('Test_Mod'), transaction = new Directory('Backup');
  await root.put('entry.lua','old'); await root.put('LidarArchive/custom.txt','my capture');
  const first = await entry('entry.lua','new'), second = await entry('Cockpit/new.lua','added');
  const manifest={version:'1.0',files:[first,second],obsolete:[]};
  const changed=await checkFiles(root,manifest);assert.equal(changed.length,2);
  await stage(transaction,first,'new');await stage(transaction,second,'added');
  await applyFiles(root,transaction,manifest,changed);
  assert.equal((await checkFiles(root,manifest)).length,0);
  assert.equal(await (await maybeFile(root,'LidarArchive/custom.txt')).text(),'my capture');
  assert.equal((await readJournal(transaction)).status,'complete');
});

test('chapter download metadata must match a signed full-release file', async () => {
  const pair=generateKeyPairSync('rsa',{modulusLength:2048}),publicKey=pair.publicKey.export({format:'jwk'});
  const file=await entry('KNEEBOARD/02 Navigation and AP/06 ROUTE_TRACKING.png','guide');
  const page={...file,path:'06 ROUTE_TRACKING.png',chapterPath:'02 Navigation and AP/06 ROUTE_TRACKING.png'};
  const manifest={format:1,root:'Test_Mod',version:'1.0',archiveSize:1000,files:[file],obsolete:[],kneeboard:{archiveSize:1000,files:[page]}};
  const envelope=data=>{const payload=Buffer.from(JSON.stringify(data));return{payload:payload.toString('base64'),signature:sign('sha256',payload,pair.privateKey).toString('base64')};};
  assert.equal((await verifyManifest(envelope(manifest),publicKey)).kneeboard.files[0].chapterPath,page.chapterPath);
  for(const chapterPath of ['../entry.lua','missing.png'])await assert.rejects(()=>verifyManifest(envelope({...manifest,kneeboard:{archiveSize:1000,files:[{...page,chapterPath}]}}),publicKey));
  await assert.rejects(()=>verifyManifest(envelope({...manifest,kneeboard:{archiveSize:1000,files:[{...page,sha256:'0'.repeat(64)}]}}),publicKey),/chapter information/);
  const zip=Buffer.from(await(await selectedZip([{name:'KNEEBOARD/'+page.chapterPath,blob:new Blob(['guide'])}])).arrayBuffer());
  assert.equal(zip.subarray(30,30+zip.readUInt16LE(26)).toString(),'KNEEBOARD/'+page.chapterPath);
});
test('browser updater rolls back after a locked file and rejects corrupt staged data before modifying installation', async () => {
  const root = new Directory('Test_Mod'), transaction = new Directory('Backup');
  await root.put('entry.lua','old');await root.put('locked.dll','old native');
  const first=await entry('entry.lua','new'),second=await entry('locked.dll','new native');
  const manifest={version:'1.0',files:[first,second],obsolete:[]};
  await stage(transaction,first,'new');await stage(transaction,second,'new native');
  root.state.fail='locked.dll';
  await assert.rejects(() => applyFiles(root,transaction,manifest,[first,second]),/Previous files were restored/);
  assert.equal(await (await maybeFile(root,'entry.lua')).text(),'old');assert.equal(await (await maybeFile(root,'locked.dll')).text(),'old native');
  const corrupt=new Directory('Corrupt');
  await assert.rejects(() => stage(corrupt,first,'bad'),/checksum/);
  await assert.rejects(() => applyFiles(root,corrupt,{...manifest,files:[first]},[first]),/staged file/);
  assert.equal(await (await maybeFile(root,'entry.lua')).text(),'old');
});
test('browser updater removes only obsolete files that match a signed known hash', async () => {
  const root=new Directory('Test_Mod'),transaction=new Directory('Backup');
  await root.put('old.lua','known obsolete');await root.put('custom.lua','user modified');
  const current=await entry('entry.lua','current');await stage(transaction,current,'current');
  const knownHash=await hash(new Blob(['known obsolete']));
  const manifest={version:'1.0',files:[current],obsolete:[{path:'old.lua',hashes:[knownHash]},{path:'custom.lua',hashes:[knownHash]}]};
  await applyFiles(root,transaction,manifest,[current]);
  assert.equal(await maybeFile(root,'old.lua'),null);assert.equal(await (await maybeFile(root,'custom.lua')).text(),'user modified');
});
test('whole-mod repair excludes kneeboard pages and documentation from both replacements and deletions', async () => {
  const root=new Directory('Test_Mod'),transaction=new Directory('Backup');
  await root.put('KNEEBOARD/personal.png','personal current page');await root.put('Documentation/Kneeboard/custom.pdf','my manual');
  const current=await entry('entry.lua','current'),page=await entry('KNEEBOARD/personal.png','release page');
  const manifest=modFilesOnly({version:'1.0',files:[current,page],obsolete:[{path:'Documentation/Kneeboard/custom.pdf',hashes:[await hash(new Blob(['my manual']))]}]});
  assert.equal(manifest.files.length,1);assert.equal(manifest.obsolete.length,0);
  await stage(transaction,current,'current');await applyFiles(root,transaction,manifest,[current]);
  assert.equal(await (await maybeFile(root,'KNEEBOARD/personal.png')).text(),'personal current page');
  assert.equal(await (await maybeFile(root,'Documentation/Kneeboard/custom.pdf')).text(),'my manual');
});
test('selected kneeboard downloads produce a standard ZIP containing only selected files', async () => {
  const archive=new Uint8Array(await (await selectedZip([{name:'Guide.png',blob:new Blob(['first page'])},{name:'Second.png',blob:new Blob(['second page'])}])).arrayBuffer());
  const view=new DataView(archive.buffer),decoder=new TextDecoder();let offset=0;const entries=[];
  while(view.getUint32(offset,true)===0x04034b50){const length=view.getUint16(offset+26,true),size=view.getUint32(offset+18,true);entries.push({name:decoder.decode(archive.slice(offset+30,offset+30+length)),text:decoder.decode(archive.slice(offset+30+length,offset+30+length+size))});offset+=30+length+size;}
  assert.deepEqual(entries,[{name:'Guide.png',text:'first page'},{name:'Second.png',text:'second page'}]);
  assert.equal(view.getUint32(offset,true),0x02014b50);assert.equal(view.getUint16(archive.length-12,true),2);
});
test('selecting a DCS profile locates its mod and personal kneeboards without an entry-file picker', async () => {
  const profile=new Directory('DCS');await profile.put('Mods/aircraft/Test_Mod/entry.lua','current');await profile.put('Kneeboard/Test_Type/personal.png','my page');await profile.put('Mods/aircraft/Test_Mod/KNEEBOARD/default.png','mod page');
  const mod=await findModFolder(profile,'Test_Mod');assert.equal(await (await maybeFile(mod,'entry.lua')).text(),'current');
  const folders=await findKneeboardFolders(profile,{root:'Test_Mod',kneeboard:{profileFolders:['Test_Type','Test_Mod']}});
  assert.equal(folders.length,2);assert.equal(await (await maybeFile(folders[0].handle,'personal.png')).text(),'my page');
  await assert.rejects(()=>findModFolder(new Directory('DCS World'),'Test_Mod'),/Saved Games/);
});
