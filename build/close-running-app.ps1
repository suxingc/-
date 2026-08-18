param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Check', 'Close')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'
# Keep this script ASCII-only: Windows PowerShell 5 reads UTF-8 files without
# a BOM using the system code page, which corrupts a literal Chinese name.
$processName = 'AI' + [char]0x5C0F + [char]0x8BF4 + 'IP' +
    [char]0x5B75 + [char]0x5316 + [char]0x5E73 + [char]0x53F0
$currentSessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId

function Get-CurrentSessionAppProcesses {
    @(Get-Process -Name $processName -ErrorAction SilentlyContinue |
        Where-Object { $_.SessionId -eq $currentSessionId })
}

try {
    $processes = Get-CurrentSessionAppProcesses
    if ($Action -eq 'Check') {
        if ($processes.Count -gt 0) { exit 0 }
        exit 1
    }

    foreach ($process in $processes) {
        & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F 2>$null | Out-Null
    }
    Start-Sleep -Milliseconds 200
    if ((Get-CurrentSessionAppProcesses).Count -eq 0) { exit 0 }
    exit 2
} catch {
    exit 2
}
