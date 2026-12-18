param([string]$FilePath)
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
$file=if($FilePath){[IO.Path]::GetFullPath($FilePath)}else{Join-Path $repo '.local\TPG-Mod-Updater.exe'}
$bytes=[IO.File]::ReadAllBytes($file)
if($bytes.Length -gt 1048576){throw 'Private helper exceeds the 1 MiB limit.'}
$digest=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
$securityFile=Join-Path $repo 'server\helper-security.mjs'
& node --input-type=module -e 'import { pathToFileURL } from "node:url"; const { helperWithheld } = await import(pathToFileURL(process.argv[1]).href); process.exit(helperWithheld(process.argv[2]) ? 3 : 0);' $securityFile $digest
if($LASTEXITCODE -ne 0){throw 'The updater security policy did not allow publication.'}
$base64=[Convert]::ToBase64String($bytes)
$credential=(& npm exec --yes --package wrangler@4 -- wrangler auth token --json 2>$null | Out-String) | ConvertFrom-Json
if(-not $credential.token){throw 'Cloudflare credential unavailable'}
$headers=@{Authorization='Bearer '+$credential.token}
$uri='https://api.cloudflare.com/client/v4/accounts/86bf21a85c27c232eaaab0eacf4130c8/d1/database/217db52c-cd58-4073-a980-fdf26b33cc0b/query'
function Query([string]$sql,$values=@()){
 $body=@{sql=$sql;params=@($values)}|ConvertTo-Json -Depth 8 -Compress
 $response=Invoke-RestMethod -Method Post -Uri $uri -Headers $headers -ContentType 'application/json' -Body $body
 if(-not $response.success){throw 'Private helper storage update failed'}
}
Query ([IO.File]::ReadAllText((Join-Path $repo 'server\migrations\005-helper-files.sql')))
$count=0
for($offset=0;$offset -lt $base64.Length;$offset+=56000){
 $chunk=$base64.Substring($offset,[Math]::Min(56000,$base64.Length-$offset))
 Query 'INSERT OR REPLACE INTO portal_helper_parts(sha256,part,data_base64) VALUES(?,?,?)' @($digest,$count,$chunk)
 $count++
}
Query 'INSERT OR REPLACE INTO portal_helper_files(sha256,size,parts,updated_at) VALUES(?,?,?,?)' @($digest,$bytes.Length,$count,[DateTime]::UtcNow.ToString('o'))
Write-Output ('Stored private helper: '+$bytes.Length+' bytes, '+$count+' chunks, SHA-256 '+$digest)
