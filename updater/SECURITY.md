# Shared helper security boundary

Status: CompanionApp.cs connects the portal to CompanionWorker.cs through one-use tickets and scoped server jobs. Build.ps1 explicitly selects CompanionApp as the executable entry point. Updater.cs supplies shared models/transaction routines; its older prototype UI is not the shipped entry point.

The owner requires a helper limited to Raider maintenance, not a general remote agent. One executable must handle both mod checking/repair and Raider kneeboard operations after one setup.

## Implemented boundary

Sandbox.cs starts a file worker in a Windows Less Privileged AppContainer (LPAC). Its only explicit user-file grant is a specific Raider installation. The production entry point validates Windows' actual Saved Games known folder followed by `DCS[.profile]/Mods/aircraft/TPG_Raider_Drone`. Arbitrary roots are rejected. A test-only launch entry point is excluded from normal builds.

The worker receives no Internet capability. It is launched suspended, placed in a Windows job with a one-process limit, then resumed. The job terminates the worker if its launcher exits. No handles are inherited. Failure to create either boundary stops the operation; there is no unrestricted fallback. The worker can check its AppContainer token before handling requests.

Before granting access, setup rejects reparse points in the root and its parents and recursively rejects junctions and symbolic links. Hard-linked files are made private inside Raider first: copy to a new same-folder file, flush and verify its SHA-256, then atomically replace only the Raider directory entry. The original object's attributes and ACL are never changed. Readonly originals use FileRenameInfoEx with replace/ignore-readonly flags and a terminated Unicode name; the Raider copy becomes writable. Tests verify outside content, attributes and permissions remain unchanged. Every worker launch still refuses an unprepared linked tree. The sandbox is an additional boundary, not a substitute for validating every operation and file path. An already malicious process running as the same Windows user is outside this threat model; it can independently change that user's files and permissions.

Windows runtime files, runtime registry reads, and AppContainer's own Windows-managed storage are exceptions to a literal zero-access-outside-Raider promise. The test proves denial for representative private files, an ALL APPLICATION PACKAGES-only file, and another mod; it does not prove that no readable system object exists elsewhere.

The small setup/network/launch component necessarily runs with the user's ordinary permissions. It must remain a narrow trusted component. Do not describe the entire downloaded EXE as incapable of all outside access. The OS restriction applies to its contained file worker.

## Integration rules

- The portal may request only predefined operations: analyze, apply the checked update, add missing kneeboard filenames, overwrite current-release kneeboard pages, or restore that operation's backup. Never accept shell commands, scripts, executables, arbitrary URLs or absolute file paths from the portal.
- Pair browser and helper with short-lived, single-use tickets; scope subsequent authorization to account, assigned mod, selected operation and release. Recheck suspension, revocation and assignment at every server request. Do not put tester/admin codes or Drive credentials into launch URLs or local files.
- Download only through the fixed portal origin. Verify signed release metadata and every payload hash before installation. The network component must treat worker/browser reports as untrusted and revalidate requested relative paths against the signed manifest.
- Keep transactions, staged files, logs and backups inside Raider. Mod repair excludes all kneeboard content. Kneeboard maintenance is confined to Raider/KNEEBOARD; personal kneeboards elsewhere are outside this grant. Standard browser downloads remain available for manual use.
- entry.lua labels the installed version. Analyze all managed non-DLL files by content, not just version. Restore missing DLLs; replace all DLLs when the installed version/variant differs or cannot be established. Do not execute downloaded DLLs, Lua or release scripts.
- Refuse unexpected commands and linked paths. Require DCS to be closed before installation. Use durable journals, verified backups, staged payloads and recovery after interruption. Preserve unrelated custom files.
- Do not silently weaken the sandbox for compatibility. Test the actual final helper through its real entry point before enabling its release artifact and portal buttons.

## Verification

Run `updater/Test-Sandbox.ps1` on Windows. It compiles a separate test harness with `TPG_SANDBOX_TESTS`, creates only disposable files under ignored `.local/sandbox-tests`, and deletes the temporary Windows AppContainer profile after each run. No installed mod is changed and no administrator elevation is required by the helper design.

Verified on the development PC: inside read/write succeeded; outside read, overwrite, delete and creation were denied; another mod was denied; ALL APPLICATION PACKAGES access was denied; child process creation was denied by the job quota; hard links, junctions and non-Raider production roots were rejected. The sandbox module also compiles without test-only entry points.

The production executable's real worker entry point passed an isolated latest-release integration test with three managed Lua files, all 29 actual DLLs and the actual three kneeboard pages: old-version safety replacement, changed/missing file repair, mod/KB separation, add without replacing existing names, overwrite with custom-page preservation, and independent mod/KB restores. No installed mod was changed. The full release's 2,180 paths also pass report validation. Tests do not establish immunity to all exploits.

The worker uses same-volume MoveFileEx with replace/write-through for journal updates instead of ReplaceFile's ACL merging; permission to change ACLs is not granted. Once all worker streams are disposed and the terminal result is written, it exits through Win32 ExitProcess with the actual operation's result. This avoids a Framework TimerQueue finalizer error during LPAC teardown without masking operation failures. The network/UI process uses the normal application lifecycle.

CompanionSetup.cs is shared by the real launcher and the integration harness. The test sequence now begins with a linked managed file, runs private-copy preparation and verified production EXE installation, writes and checks launch registration in a disposable test registry key, validates URI pairing, then runs the production LPAC worker through mod repair, kneeboard add/overwrite, preservation and independent restores. Outside original content and ACL are verified after the entire sequence. Real Saved Games discovery and readonly hard-link isolation are separate required checks. The user's actual installed mod and real protocol registration are not modified by these tests.


Protected ACL support: setup keeps DACL protection and existing rules. The launcher adds the per-install sandbox SID directly to protected files and inheritable on protected folders, as inherited root grants cannot reach them. Protected folders also receive a CREATOR OWNER descendant rule for read/write/delete operations so new files remain accessible through both halves of LPAC authorization and to their ordinary owner. No worker WRITE_DAC/ownership permission is granted. Readonly targets are backed up before clearing the in-root readonly flag for repair/restore. Actual protected OWNER RIGHTS/SYSTEM/Administrators ACLs are covered by the integration test.

Uninstall uses only the fixed tpg-raider://uninstall URI, without path or command parameters, and requires local confirmation. It discovers validated Saved Games Raider roots, obtains each per-root update mutex, removes only the updater principal’s grants/AppContainer profile, and unregisters the current-user URI handler only when it points to a recognized installed helper. A hidden fixed PowerShell cleanup waits for this EXE to exit, checks canonical root/name/path and reparse-point constraints, and removes allowlisted tool binaries and exact working Jobs folders. It keeps mod/KB/backups and removes its script. No arbitrary cleanup paths come from the portal. A malicious process running as the same Windows user remains outside the threat model.
