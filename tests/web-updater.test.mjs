import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { safeParts, verifyManifest, hash, checkFiles, stageFile, applyFiles, restoreFiles, maybeFile, readJournal } from '../site/testing/updater-engine.js';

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
test('browser update repairs changed and missing files, preserves custom files and restores previous files', async () => {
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
  await restoreFiles(root,transaction);
  assert.equal(await (await maybeFile(root,'entry.lua')).text(),'old');
  assert.equal(await maybeFile(root,'Cockpit/new.lua'),null);
  assert.equal((await readJournal(transaction)).status,'restored');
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
  await restoreFiles(root,transaction);assert.equal(await (await maybeFile(root,'old.lua')).text(),'known obsolete');
});
