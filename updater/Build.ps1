$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
$output=Join-Path $repo '.local\TPG-Mod-Updater.exe'
$manifest=Join-Path $PSScriptRoot 'app.manifest'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/win32manifest:$manifest" /main:CompanionApp /optimize+ "/out:$output" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll (Join-Path $PSScriptRoot 'CompanionApp.cs') (Join-Path $PSScriptRoot 'CompanionSetup.cs') (Join-Path $PSScriptRoot 'CompanionUi.cs') (Join-Path $PSScriptRoot 'CompanionOutcome.cs') (Join-Path $PSScriptRoot 'CompanionHelp.cs') (Join-Path $PSScriptRoot 'CompanionUninstall.cs') (Join-Path $PSScriptRoot 'LaunchLink.cs') (Join-Path $PSScriptRoot 'CompanionWorker.cs') (Join-Path $PSScriptRoot 'Sandbox.cs') (Join-Path $PSScriptRoot 'Updater.cs') (Join-Path $PSScriptRoot 'PublicKey.cs') "/resource:$(Join-Path $repo 'site/testing/assets/help/windows-more-info.png'),help.windows-more-info.png" "/resource:$(Join-Path $repo 'site/testing/assets/help/windows-run-anyway.png'),help.windows-run-anyway.png" "/resource:$(Join-Path $repo 'site/testing/assets/help/choose-dcs-profile.png'),help.choose-dcs-profile.png" "/resource:$(Join-Path $repo 'site/testing/assets/help/checking-files.png'),help.checking-files.png" "/resource:$(Join-Path $repo 'site/testing/assets/help/finished-result.png'),help.finished-result.png"
if($LASTEXITCODE -ne 0){throw 'Helper build failed.'}
Get-Item -LiteralPath $output | Select-Object Name,Length

