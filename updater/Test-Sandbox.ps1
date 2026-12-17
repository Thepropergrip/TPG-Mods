$ErrorActionPreference = 'Stop'
# Positive Windows startup lookup must succeed before negative path tests count.
$startupProbe=Join-Path (Split-Path $PSScriptRoot -Parent) '.local\StartupProbe.exe'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo "/out:$startupProbe" (Join-Path $PSScriptRoot 'tests\StartupProbe.cs') (Join-Path $PSScriptRoot 'LaunchLink.cs') (Join-Path $PSScriptRoot 'Sandbox.cs')
if($LASTEXITCODE -ne 0){throw 'Startup probe compilation failed.'}
& $startupProbe
if($LASTEXITCODE -ne 0){throw 'Real Windows Saved Games startup lookup failed.'}
$testParent = Join-Path (Split-Path $PSScriptRoot -Parent) '.local\sandbox-tests'
$testRoot = Join-Path $testParent ([Guid]::NewGuid().ToString('N'))
$raider = Join-Path $testRoot 'DCS\Mods\aircraft\TPG_Raider_Drone'
$sibling = Join-Path $testRoot 'DCS\Mods\aircraft\OtherMod'
New-Item -ItemType Directory -Force $raider,$sibling | Out-Null
$outside = Join-Path $testRoot 'private.txt'
$allPackages = Join-Path $testRoot 'all-packages.txt'
$siblingFile = Join-Path $sibling 'entry.lua'
Set-Content -LiteralPath $outside -Value 'Must remain unchanged'
Set-Content -LiteralPath $allPackages -Value 'All packages sentinel'
Set-Content -LiteralPath $siblingFile -Value 'Other mod must remain unchanged'
$fileAcl = Get-Acl -LiteralPath $allPackages
$fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new([System.Security.Principal.SecurityIdentifier]::new('S-1-15-2-1'),[System.Security.AccessControl.FileSystemRights]::Read,[System.Security.AccessControl.AccessControlType]::Allow))
Set-Acl -LiteralPath $allPackages -AclObject $fileAcl
$probe = Join-Path $raider 'probe.exe'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /define:TPG_SANDBOX_TESTS "/out:$probe" (Join-Path $PSScriptRoot 'tests\SandboxProbe.cs') (Join-Path $PSScriptRoot 'Sandbox.cs')
if ($LASTEXITCODE -ne 0) { throw 'Sandbox probe compilation failed.' }
New-Item -ItemType HardLink -Path (Join-Path $raider 'shared.lua') -Target $outside | Out-Null
& $probe prepare $raider $outside
if($LASTEXITCODE -ne 0){throw 'Private-copy preparation changed an outside file.'}
$readOnlyRoot=Join-Path $testRoot 'read-only-case'
$readOnlySource=Join-Path $testRoot 'readonly-source.txt'
New-Item -ItemType Directory $readOnlyRoot | Out-Null
Set-Content -LiteralPath $readOnlySource -Value 'Readonly shared original'
(Get-Item -LiteralPath $readOnlySource).IsReadOnly=$true
New-Item -ItemType HardLink -Path (Join-Path $readOnlyRoot 'shared.lua') -Target $readOnlySource | Out-Null
& $probe prepare $readOnlyRoot $readOnlySource
if($LASTEXITCODE -ne 0){throw 'Readonly shared-file preparation failed.'}
& $probe $raider $outside $allPackages $siblingFile
if ($LASTEXITCODE -ne 0) { throw "Sandbox test failed with exit $LASTEXITCODE. Inspect $raider" }
$result = Get-Content -LiteralPath (Join-Path $raider 'result.txt') -Raw
if ($result -match '=False' -or (Get-Content -LiteralPath $outside -Raw).Trim() -ne 'Must remain unchanged' -or (Get-Content -LiteralPath $siblingFile -Raw).Trim() -ne 'Other mod must remain unchanged') { throw 'Sandbox allowed access outside Raider.' }
& $probe root $testRoot
if ($LASTEXITCODE -ne 0) { throw 'Production root validation failed.' }
$hardlinkRoot = Join-Path $testRoot 'hardlink-test'
New-Item -ItemType Directory $hardlinkRoot | Out-Null
New-Item -ItemType HardLink -Path (Join-Path $hardlinkRoot 'escape.txt') -Target $outside | Out-Null
& $probe paths $hardlinkRoot
if ($LASTEXITCODE -ne 0) { throw 'Hard-linked file was accepted.' }
$junctionRoot = Join-Path $testRoot 'junction-test'
New-Item -ItemType Directory $junctionRoot | Out-Null
New-Item -ItemType Junction -Path (Join-Path $junctionRoot 'escape') -Target $sibling | Out-Null
& $probe paths $junctionRoot
if ($LASTEXITCODE -ne 0) { throw 'Junction was accepted.' }
$result.Trim()
'HardLinksRejected=True;JunctionsRejected=True;NonRaiderRootRejected=True'
"Evidence: $testRoot"
