// Withdrawn builds cannot be restored by accidentally re-saving old metadata.
// Keep the exact sample for vendor review; do not redistribute it to testers.
const withheld = new Set(['2d4f4263708f3aaa2f2f90efa471867bee57f10b0b138421981154b94e94cca8']);
export const helperWithheld = sha256 => withheld.has(String(sha256 || '').toLowerCase());
export function availableArtifacts(json) {
 const files=JSON.parse(json);
 if(helperWithheld(files.updater?.sha256)){delete files.updater;delete files.update;}
 return files;
}
