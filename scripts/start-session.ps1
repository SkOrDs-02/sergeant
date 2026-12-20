# Status: Active. Windows PowerShell 5.1 / PowerShell 7.
[CmdletBinding()]
param(
    [ValidateSet('codex','claude','desktop')][string]$Agent='desktop',
    [ValidateSet('web','server','full','docs')][string]$Surface='full',
    [ValidatePattern('^[a-z0-9][a-z0-9-]{0,30}$')][string]$Topic='task',
    [switch]$PrepareOnly,
    [switch]$Offline,
    [string]$ResumePath,
    [switch]$WithDatabase,
    [switch]$Upgrade
)
$ErrorActionPreference='Stop'
if ($Upgrade -and !$ResumePath) {throw 'Upgrade requires ResumePath'}
$repo='D:\Sergeant'
$parent='D:\sergeant-wt'
if (!(Test-Path -LiteralPath "$repo\.git" -PathType Container)) { throw 'D:\Sergeant unavailable' }
if (!$env:TEMP -or !(Test-Path -LiteralPath $env:TEMP -ErrorAction SilentlyContinue) -or !$env:TMP -or !(Test-Path -LiteralPath $env:TMP -ErrorAction SilentlyContinue)) {
    $env:TEMP=Join-Path $env:LOCALAPPDATA 'Temp'
    $env:TMP=$env:TEMP
}
function Invoke-CheckedTool {
    param([string]$Program)
    & $Program @args
    if ($LASTEXITCODE -ne 0) { throw "$Program exited $LASTEXITCODE in $PWD" }
}
function Get-LocalSecret {
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes).Replace('/','_').Replace('+','-').TrimEnd('=')
}
function Write-NewSettings([string]$File,[string[]]$Lines) {
    $stream=[IO.File]::Open($File,'CreateNew','Write','None')
    try {
        $bytes=[Text.Encoding]::UTF8.GetBytes(($Lines -join "`n") + "`n")
        $stream.Write($bytes,0,$bytes.Length)
    } finally { $stream.Dispose() }
}
$tool=if ($Agent -eq 'claude') {'claude'} else {'codex'}
$store=(Invoke-CheckedTool pnpm.cmd -C $repo store path | Select-Object -Last 1)
if ($store -notmatch '^D:[\\/]') { throw "Expected pnpm store on D:, got $store" }
if ($ResumePath) {
    $tree=(Resolve-Path -LiteralPath $ResumePath).Path
    if ((Split-Path $tree -Parent) -ne $parent) {throw 'Unexpected worktree root'}
    $common=Invoke-CheckedTool git -C $tree rev-parse --path-format=absolute --git-common-dir
    if ([IO.Path]::GetFullPath($common) -ne "$repo\.git") {throw 'Wrong repository'}
    $meta=Get-Content -LiteralPath "$tree\.sergeant-session.json" -Raw | ConvertFrom-Json
    if ($meta.tree -ne $tree -or $meta.tool -ne $tool -or $meta.id -notmatch '^[0-9a-f]{10}$' -or !(Split-Path $tree -Leaf).EndsWith("-$($meta.id)") -or $meta.db -lt 15103 -or $meta.db -ge 25000 -or ($meta.db % 4) -ne 3) {throw 'Session mismatch'}
    if ($Upgrade) {
        $meta.surface='full'
        $meta | ConvertTo-Json -Compress | Set-Content -LiteralPath "$tree\.sergeant-session.json" -Encoding ascii
    }
    $Surface=$meta.surface
} else {
    if (!$Offline) {
        Invoke-CheckedTool git -C $repo fetch --no-tags --no-write-fetch-head origin refs/heads/main:refs/remotes/origin/main
    }
    $base=Invoke-CheckedTool git -C $repo rev-parse --verify 'refs/remotes/origin/main^{commit}'
    $id=[guid]::NewGuid().ToString('N').Substring(0,10)
    $name="$tool-$Topic-$id"
    $tree=Join-Path $parent $name
    $branch="$tool/$Topic-$id"
    Invoke-CheckedTool git -C $repo worktree add --quiet --no-track -b $branch $tree $base
    Write-Host "Created $tree ($branch from $base)"
    $lock=New-Object Threading.Mutex($false,'Local\SergeantSessionPorts')
    $held=$false
    try {
        try { $held=$lock.WaitOne(30000) } catch [Threading.AbandonedMutexException] {$held=$true}
        if (!$held) { throw 'Port allocation busy' }
        $used=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | ForEach-Object { $_.Port })
        foreach ($file in Get-ChildItem -Path "$parent\*\.sergeant-session.json" -File -Force) {
            $other=Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
            $used+=@($other.web,$other.api,$other.preview,$other.db)
        }
        for ($p=15100; $p -lt 25000; $p+=4) {
            if (!($p..($p+3) | Where-Object { $used -contains $_ })) { break }
        }
        if ($p -ge 25000) {throw 'No available port set'}
        $meta=[ordered]@{tree=$tree;tool=$tool;branch=$branch;base=$base;surface=$Surface;web=$p;api=$p+1;preview=$p+2;db=$p+3;id=$id}
        $exclude=Join-Path (Join-Path $repo '.git') 'info\exclude'
        if (!(Test-Path $exclude) -or !(Select-String -LiteralPath $exclude -SimpleMatch '/.sergeant-session.json' -Quiet)) {
            Add-Content -LiteralPath $exclude -Encoding ascii -Value "`n/.sergeant-session.json"
        }
        Write-NewSettings "$tree\.sergeant-session.json" @($meta | ConvertTo-Json -Compress)
    } finally {if ($held) {$lock.ReleaseMutex()}; $lock.Dispose()}
    $web="http://127.0.0.1:$($meta.web)"
    $api="http://127.0.0.1:$($meta.api)"
    $db="postgresql://hub:$(Get-LocalSecret)@127.0.0.1:$($meta.db)/hub"
    Write-NewSettings "$tree\apps\web\.env.local" @("VITE_API_PROXY_TARGET=$api","SERGEANT_WEB_PORT=$($meta.web)")
    Write-NewSettings "$tree\apps\server\.env" @("PG_CONNECTION_TIMEOUT_MS=30000","PORT=$($meta.api)","DATABASE_URL=$db","MIGRATE_DATABASE_URL=$db","BETTER_AUTH_SECRET=$(Get-LocalSecret)","BETTER_AUTH_URL=$api","ALLOWED_ORIGINS=$web,http://127.0.0.1:$($meta.preview)")
}
$originalPath=$env:Path
Push-Location -LiteralPath $tree
try {
    if ((Invoke-CheckedTool git branch --show-current) -ne $meta.branch) {throw 'Branch changed'}
    # Optional private runtime, scoped to the launcher and its child processes.
    $runtime=Join-Path $env:LOCALAPPDATA 'SergeantSessions\node-22.24.0'
    if ((Test-Path "$runtime\node.exe") -and (Test-Path "$runtime\pnpm.cmd")) {
        $env:Path="$runtime;$env:Path"
        if ((Invoke-CheckedTool node.exe --version) -ne 'v22.24.0') {throw 'Unexpected local Node version'}
        Write-Host 'Sergeant Node v22.24.0'
    }
    foreach ($key in 'DATABASE_URL','DATABASE_URL_POOL','MIGRATE_DATABASE_URL','BETTER_AUTH_SECRET','BETTER_AUTH_URL','ALLOWED_ORIGINS','PORT','VITE_API_PROXY_TARGET','VITE_API_BASE_URL','PW_BASE_URL','PW_SKIP_WEBSERVER','PW_PORT','SERGEANT_WEB_PORT','SERGEANT_SMOKE_ISOLATED') {
        [Environment]::SetEnvironmentVariable($key,$null,'Process')
    }
    if ($Surface -ne 'docs') {
        $install=@('install','--frozen-lockfile','--prefer-offline','--reporter=append-only')
        if ($Surface -ne 'full') { $install+=@('--filter',"@sergeant/$Surface...",'--include-workspace-root') }
        if ($Offline) { $install+='--offline' }
        if ($Upgrade -or !$ResumePath -or !(Test-Path 'node_modules/.modules.yaml')) {
            Invoke-CheckedTool pnpm.cmd @install
        }
    }
    if ($Surface -ne 'docs') {
        Invoke-CheckedTool pnpm.cmd --filter '@sergeant/db-schema' build
    }
    $env:PG_CONNECTION_TIMEOUT_MS='30000'
    if ($WithDatabase -or $Surface -in @('server','full')) {
        $container="sergeant-$($meta.id)"
        if ($container -notmatch '^sergeant-[0-9a-f]{10}$') {throw 'Invalid session id'}
        $image='pgvector/pgvector:pg17@sha256:feb68f4f15446397d8cac7f4fe48fe4586de83160d1fc48b46283312d1a33966'
        $urls=@(Get-Content -LiteralPath 'apps/server/.env' | Where-Object {$_ -match '^\s*(MIGRATE_)?DATABASE_URL\s*='})
        $line=$urls | Where-Object {$_ -like 'DATABASE_URL=*'}
        if ($urls.Count -ne 2 -or !$line -or $line -notmatch '^DATABASE_URL=postgresql://hub:([a-zA-Z0-9_-]+)@127\.0\.0\.1:(\d+)/hub$' -or [int]$Matches[2] -ne $meta.db -or $urls -cnotcontains "MIGRATE_$line") {throw 'Unexpected database. No migrations were run.'}
        $password=$Matches[1]
        $containers=@(Invoke-CheckedTool docker ps -a --format '{{.Names}}')
        if ($containers -contains $container) {
            $owner=(Invoke-CheckedTool docker inspect --format '{{json .Config.Labels}}' $container | ConvertFrom-Json).'sergeant-session'
            if ($owner -ne $meta.id) {throw 'Container ownership mismatch'}
            Invoke-CheckedTool docker start $container
        } else {
            $saved=$env:POSTGRES_PASSWORD
            try {
                $env:POSTGRES_PASSWORD=$password
                Invoke-CheckedTool docker run -d --name $container --label "sergeant-session=$($meta.id)" --publish "127.0.0.1:$($meta.db):5432" -e POSTGRES_USER=hub -e POSTGRES_PASSWORD -e POSTGRES_DB=hub $image
            } finally {$env:POSTGRES_PASSWORD=$saved}
        }
        for ($i=0; $i -lt 60; $i++) {
            & docker exec $container pg_isready -h 127.0.0.1 -U hub -q
            if ($LASTEXITCODE -eq 0) {break}
            Start-Sleep -Seconds 1
        }
        if ($i -eq 60) {throw 'PostgreSQL did not start'}
        if ($Surface -in @('server','full')) {
            Push-Location apps/server
            try {
                $env:DATABASE_URL=$line.Substring('DATABASE_URL='.Length)
                $env:MIGRATE_DATABASE_URL=$env:DATABASE_URL
                Invoke-CheckedTool node --import tsx ./migrate.mjs
            } finally {
                $env:DATABASE_URL=$null
                $env:MIGRATE_DATABASE_URL=$null
                Pop-Location
            }
        }
    }
    Write-Host "Web $($meta.web) | API $($meta.api) | Preview $($meta.preview) | PostgreSQL $($meta.db)"
    if ($PrepareOnly) {return}
    switch ($Agent) {
        'desktop' {
            $uri='codex://threads/new?path='+[uri]::EscapeDataString($tree)
            Write-Host "Check the selected project in Codex. If needed, Ctrl+O and open: $tree"
            Start-Process -FilePath $uri
        }
        'codex'   { Invoke-CheckedTool codex.cmd -C $tree }
        'claude'  { Invoke-CheckedTool claude.cmd }
    }
} finally { $env:Path=$originalPath; Pop-Location }
