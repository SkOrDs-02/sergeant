# Status: Active. Install launch shortcuts for this Windows account only.
[CmdletBinding()]
param([switch]$Shell)
$ErrorActionPreference='Stop'
$target=Join-Path $env:LOCALAPPDATA 'SergeantSessions'
New-Item -ItemType Directory -Force -Path $target | Out-Null
$start=Join-Path $target 'start-session.ps1'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'start-session.ps1') -Destination $start -Force
$wsh=New-Object -ComObject WScript.Shell
$desktop=[Environment]::GetFolderPath('Desktop')
$exe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
foreach ($agent in 'codex','claude','desktop') {
    $label=@{codex='Codex CLI';claude='Claude Code';desktop='Codex Desktop'}[$agent]
    $path=Join-Path $desktop "Sergeant - $label.lnk"
    $item=$wsh.CreateShortcut($path)
    if ((Test-Path -LiteralPath $path) -and !$item.Arguments.Contains($start)) {throw "Existing shortcut $path"}
    $item.TargetPath=$exe
    $item.Arguments="-NoProfile -NoExit -File ""$start"" -Agent $agent"
    $item.WorkingDirectory='D:\Sergeant'
    $item.Description="New isolated Sergeant worktree on D: for $label"
    $item.Save()
    Write-Host $path
}
if ($Shell) {
    # Only redirect bare interactive commands from the primary checkout.
    $snippet=@'
# >>> Sergeant sessions
function global:codex {
    if (!$args.Count -and $PWD.Path -eq 'D:\Sergeant' -and ![Console]::IsInputRedirected) {
        powershell.exe -NoProfile -File "$env:LOCALAPPDATA\SergeantSessions\start-session.ps1" -Agent codex
    } else { & codex.ps1 @args }
}
function global:claude {
    if (!$args.Count -and $PWD.Path -eq 'D:\Sergeant' -and ![Console]::IsInputRedirected) {
        powershell.exe -NoProfile -File "$env:LOCALAPPDATA\SergeantSessions\start-session.ps1" -Agent claude
    } else { & claude.ps1 @args }
}
# <<< Sergeant sessions
'@
    foreach ($dir in 'PowerShell','WindowsPowerShell') {
        $folder=Join-Path ([Environment]::GetFolderPath('MyDocuments')) $dir
        $file=Join-Path $folder 'Microsoft.PowerShell_profile.ps1'
        New-Item -ItemType Directory -Force -Path $folder | Out-Null
        if (Test-Path -LiteralPath $file) {
            $old=Get-Content -LiteralPath $file -Raw
            if ($old -match '# >>> Sergeant sessions') {continue}
            if ($old -match '(?im)^\s*(function|set-alias|new-alias)\s+(global:)?(codex|claude)\b') {throw "Command already configured in $file"}
            Copy-Item -LiteralPath $file -Destination ($file+'.before-sergeant-'+[guid]::NewGuid().ToString('N'))
        }
        Add-Content -LiteralPath $file -Value ([Environment]::NewLine+$snippet)
        Write-Host $file
    }
}