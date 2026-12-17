let selectedProfile;
export function chooseDcsFolder(force = false) {
  if (selectedProfile && !force) return Promise.resolve(selectedProfile);
  return window.showDirectoryPicker({ id: 'tpg-dcs-profile', mode: 'readwrite' }).then(handle => { selectedProfile = handle; return handle; });
}
export function hasDcsFolder() { return !!selectedProfile; }
async function directory(root, parts, create = false) { for (const part of parts) root = await root.getDirectoryHandle(part,{create}); return root; }
export async function findModFolder(profile, name) {
  if (profile.name.toLowerCase() === name.toLowerCase()) return profile;
  try { return await directory(profile,['Mods','aircraft',name]); }
  catch(error) { if(error.name !== 'NotFoundError') throw error; throw Error('The mod was not found under Mods → aircraft in this folder. Choose the DCS profile in Saved Games where the mod is installed.'); }
}
export async function findKneeboardFolders(profile, manifest) {
  const folders = [], names = manifest.kneeboard.profileFolders || [manifest.root];
  if (names.some(name => name.toLowerCase() === profile.name.toLowerCase())) return [{name:profile.name,handle:profile}];
  for (const name of names) {
    try { folders.push({ name:'Personal pages · Kneeboard / '+name, handle:await directory(profile,['Kneeboard',name]) }); }
    catch(error) { if(error.name !== 'NotFoundError') throw error; }
  }
  try { const mod = await findModFolder(profile,manifest.root);folders.push({ name:'Installed mod pages · '+manifest.root+' / KNEEBOARD',handle:await directory(mod,['KNEEBOARD']) }); }
  catch(error) { if(error.name !== 'NotFoundError' && !error.message.startsWith('The mod was not found')) throw error; }
  if (!folders.length) { await findModFolder(profile,manifest.root); folders.push({name:'Personal pages · Kneeboard / '+names[0],handle:await directory(profile,['Kneeboard',names[0]],true)}); }
  return folders;
}
