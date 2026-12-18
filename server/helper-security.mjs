// Future withdrawn builds stay blocked even if old metadata is restored.
// Microsoft cleared the previously withheld build in case
// ed556c0b-954b-43ac-9096-67b020a56736. The owner authorized its reactivation.
// The executable is unchanged; a rebuild does not inherit that determination.
const withheld = new Set();
export const helperWithheld = sha256 => withheld.has(String(sha256 || '').toLowerCase());
export function availableArtifacts(json) {
 const files=JSON.parse(json);
 if(helperWithheld(files.updater?.sha256)){delete files.updater;delete files.update;}
 return files;
}
