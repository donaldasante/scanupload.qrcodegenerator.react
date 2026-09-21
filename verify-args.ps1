$demos = 'react-demo', 'vue-demo', 'angular-demo', 'svelte-demo', 'vanilla-js'
$origins = @{
    'react-demo'   = 'https://react-example.scanupload.net'
    'vue-demo'     = 'https://vue-example.scanupload.net'
    'angular-demo' = 'https://angular-example.scanupload.net'
    'svelte-demo'  = 'https://svelte-example.scanupload.net'
    'vanilla-js'   = 'https://vanilla-example.scanupload.net'
}
$logDir = Join-Path $env:TEMP 'scanupload-builds2'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$pass = @(); $fail = @()

foreach ($d in $demos) {
    $log = Join-Path $logDir "$d.log"
    Write-Host "=== $d ==="
    docker build --no-cache `
        -f "examples/$d/Dockerfile_Prod" `
        --build-arg VITE_CLIENT_ID=test-client-id `
        --build-arg VITE_SESSION_URL=https://hub.scanupload.net/api/v2/front-end/session `
        --build-arg "VITE_PUBLIC_ORIGIN=$($origins[$d])" `
        -t "scanupload-verify2:$d" . *> $log

    if ($LASTEXITCODE -eq 0) { $pass += $d; Write-Host "  OK" }
    else {
        $fail += $d
        Write-Host "  FAILED:"
        Select-String -Path $log -Pattern 'ERROR|error during|parse error' |
            Select-Object -First 8 | ForEach-Object { Write-Host "    $($_.Line)" }
    }
}

Write-Host ""
Write-Host "PASS: $($pass -join ', ')"
if ($fail.Count -gt 0) { Write-Host "FAIL: $($fail -join ', ')" }
