# Shared helper security boundary

Status: the Windows boundary is implemented and tested in isolation. It is not yet connected to the portal. The older Updater.cs UI is a prototype, is not offered by the live release, and must not be shipped as the restricted helper.

The owner requires a helper limited to Raider maintenance, not a general remote agent. One executable must handle both mod checking/repair and Raider kneeboard operations after one setup.

## Implemented boundary

Sandbox.cs starts a file worker in a Windows Less Privileged AppContainer (LPAC). Its only explicit user-file grant is a specific Raider installation. The production entry point validates Windows' actual Saved Games known folder followed by `DCS[.profile]/Mods/aircraft/TPG_Raider_Drone`. Arbitrary roots are rejected. A test-only launch entry point is excluded from normal builds.

The worker receives no Internet capability. It is launched suspended, placed in a Windows job with a one-process limit, then resumed. The job terminates the worker if its launcher exits. No handles are inherited. Failure to create either boundary stops the operation; there is no unrestricted fallback. The worker can check its AppContainer token before handling requests.

Before granting access, setup rejects reparse points in the root and its parents and recursively rejects junctions, symbolic links and hard-linked files below the root. These checks stop supported links from redirecting folder grants to other files. The sandbox is an additional boundary, not a substitute for validating every operation and file path. An already malicious process running as the same Windows user is outside this threat model; it can independently change that user's files and permissions.

Windows runtime files, runtime registry reads, and AppContainer's own Windows-managed storage are exceptions to a literal zero-access-outside-Raider promise. The test proves denial for representative private files, an ALL APPLICATION PACKAGES-only file, and another mod; it does not prove that no readable system object exists elsewhere.

The small setup/network/launch component necessarily runs with the user's ordinary permissions. It must remain a narrow trusted component. Do not describe the entire downloaded EXE as incapable of all outside access. The OS restriction applies to its contained file worker.

## Required integration rules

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
