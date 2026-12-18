# Raider updater security boundary

The active entry point is CompanionApp. The unused older native UI and browser updater screen were removed. The portal supports only analysis, selective mod repair, kneeboard Add/Overwrite and a locally confirmed uninstall. There is no manual Restore action, command, advertised capability or historical version-backup feature.

## File operations

Sandbox.cs launches a Windows Less Privileged AppContainer worker. Its user-file grant is the validated Saved Games / DCS[.profile] / Mods / aircraft / TPG_Raider_Drone installation. Windows runtime resources, runtime registry reads and Windows-managed AppContainer storage are necessary exceptions. The small trusted setup/network/uninstall launcher runs with ordinary user permissions; do not describe the entire EXE as having zero outside access.

The worker has no network capability, inherits no handles, and is started suspended in a single-process Windows job before resuming. The job kills its worker if the launcher exits. There is no unrestricted fallback. Failure to establish the boundary stops the operation.

Setup rejects reparse points in the root, parents and descendants. Hard-linked files are privately copied inside Raider, flushed, SHA-256 verified and replaced only at their Raider directory entries. Readonly originals use FileRenameInfoEx with a terminated Unicode name. Outside originals retain content, attributes and ACLs. Every worker launch checks that links have not appeared.

The launcher keeps protected ACLs and existing rules. It adds this installation’s sandbox SID directly to protected files and inheritable on protected folders. Protected folders also receive CREATOR OWNER descendant read/write/delete rights so new files retain ordinary owner access alongside the LPAC grant. No worker WRITE_DAC or ownership-changing permission is granted. Existing unrelated explicit denials are not erased. A malicious process already running as the same Windows user is outside this threat model.

## Authorized tasks and temporary recovery

Browser/agent pairing uses five-minute one-use tickets. Waiting links renew without extending the 45-minute task. The server checks session, account status/auth_version, assignment, release stamp, protocol and the current helper checksum. Revocation, logout and changed artifacts stop subsequent requests. The helper does not save tester codes, Drive keys or signing private keys.

Only fixed operations and signed manifests from the fixed portal origin are accepted. Every payload is checked before installation; arbitrary paths, URLs, shell commands and downloaded code are not accepted. entry.lua labels version; non-DLL managed files are hashed; missing DLLs are repaired and all DLLs are selected when version/variant cannot be established as current. Mod repair excludes kneeboards. Kneeboard work is confined to Raider/KNEEBOARD and preserves unrelated pages.

Temporary compressed payloads, staging, journals and the safety copy for an in-progress operation stay under the current _TPGUpdater/Jobs task. A successful verified operation deletes its compressed payload, staging and previous-file copies. No prior-version ZIP or historical rollback archive is retained. Failed writes automatically undo incomplete changes; interrupted applying/verifying journals are recovered on the next matching check before further changes. Only an unfinished recovery keeps its required safety data. Scope-validated generated data from the retired manual Restore feature is removed on the next matching check without reverting a completed installation. Cleanup handles readonly and long paths and refuses links.

The worker uses durable MoveFileEx replace/write-through journals. All streams close before writing the terminal result and ExitProcess(actualResult), avoiding the Framework LPAC finalizer error without masking operation failures.

## Uninstall

Only tpg-raider://uninstall is accepted; no arbitrary parameters. Local confirmation precedes removal. The launcher discovers validated Raider roots, obtains their update mutexes, removes only updater sandbox grants/profiles, and unregisters the current-user URI handler when it points to a recognized installed tool. A hidden fixed PowerShell script waits for the running EXE to exit, revalidates canonical roots, known tool filenames and exact Jobs folders, rejects links, removes those software/working files, then deletes itself. Mod and kneeboards stay in place. Other user data is preserved.

## Verification

Test-Sandbox.ps1 positively tests the real Saved Games lookup, then inside read/write and outside read/write/delete/create denial, sibling-mod and ALL APPLICATION PACKAGES denial, child-process denial, readonly/normal hard-link isolation, junction and wrong-root rejection.

CompanionIntegration.cs starts with shared-file setup, verified production EXE copying, disposable registry registration and URI pairing, then executes the real contained worker. It covers protected root/folder/readonly files, Lua version, all 29 actual DLLs, selective repair, kneeboard Add/Overwrite, custom-file preservation, locked-file automatic recovery, interrupted-operation recovery, retired Restore-data cleanup, successful temporary-copy deletion, explicit rejection of the removed Restore command and grant removal. Outside originals stay unchanged. UninstallProbe.cs tests ten current/legacy copies across two isolated DCS profiles, preservation of mod/KB/other files, outside-path rejection and script self-cleanup. Tests do not change the user’s installed mod or real URI registration.


Completion UI: the worker reports current/repair-needed/failed outcomes accurately. Native and portal views show prominent success/attention results. Native Close waits for file operations, reports toolClosed on an idle terminal result, and ends the session; the server preserves the comparison, clears the agent verifier and rejects later actions until a fresh check. Help uses embedded static screenshots and fixed instructions only, with no external URLs or filesystem operations. Portal screenshots use CSS classes under the existing CSP. Priority Testing has separate administrator-only per-mod PUT/DELETE actions with CSRF and before/after audit records; deleting clears content and hides the tester section.

## Withdrawn helper — December 17, 2026

SHA-256 `2d4f4263708f3aaa2f2f90efa471867bee57f10b0b138421981154b94e94cca8` is withheld after browser/Defender Trojan:Win32/Wacatac.B!ml detections. Earlier local scan and HTTP-integrity checks did not establish clearance. Production artifact references were removed; source also blocks this exact hash in metadata, new/existing jobs and binary delivery, even if old references are accidentally restored. The sample is retained privately for owner-approved Microsoft review. No exclusions, warning bypass, or antivirus changes. Do not run release:prepare while .local/helper-security-hold.json is active. Native Help source changes in this commit are not a published replacement binary.

## Cleared build reactivation

Microsoft case ed556c0b-954b-43ac-9096-67b020a56736 determines the exact 289792-byte build above is Not malware and states the detection was removed. A fresh Defender 1.467.51.0 scan of identical D1 bytes also found no threats. The owner explicitly authorized reactivation for the existing administrator and one tester. Remove only this build from the withdrawal registry; restore its original artifact references through the audited admin API. Do not rebuild the executable or treat a new checksum as inheriting Microsoft clearance. The native Help source changes after this binary remain pending a later build; current portal Help includes the pinned close control.
