# CloudDeck Windows Native CLI (WSL 2 Integration)
# Automatically forwards commands into CloudDeck running inside WSL 2
# Usage:
#   clouddeck status [--json]
#   clouddeck doctor [--fix]
#   clouddeck open
#   clouddeck restart [service]
#   clouddeck logs [service] [-f]
#   clouddeck site ...
#   clouddeck app ...
#   clouddeck db ...
#   clouddeck cache ...
#   clouddeck ssl ...
#   clouddeck backup ...
#   clouddeck fleet ...
#   clouddeck security ...
#   clouddeck user ...
#   clouddeck wsl
#   clouddeck version [--json]

# Note: Do not declare [CmdletBinding()] here so PowerShell does NOT intercept
# command-line flags (e.g. -f, --json, --fix, --version, -v) as unknown script parameters!
$Arguments = @($args)

$ErrorActionPreference = "Continue"

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding          = [System.Text.Encoding]::UTF8
} catch {}

function Write-Line([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray) {
    if ([Console]::IsOutputRedirected -or (Test-Path Env:NO_COLOR) -or $env:TERM -eq "dumb") {
        Write-Output $Text
    } else {
        Write-Host $Text -ForegroundColor $Color
    }
}

$configPath = Join-Path $env:USERPROFILE ".clouddeck\config.json"
$distro = ""
$panelPort = 2083

if (Test-Path $configPath) {
    try {
        $rawCfg = Get-Content -Raw -Path $configPath | ConvertFrom-Json
        if ($rawCfg.Distro) { $distro = $rawCfg.Distro }
        if ($rawCfg.PanelPort) { $panelPort = [int]$rawCfg.PanelPort }
    } catch {}
}

if (-not $distro) {
    try {
        $wslList = (wsl.exe -l -q 2>$null) -replace "`0", ""
        foreach ($d in $wslList) {
            $td = $d.Trim()
            if ($td -match "Ubuntu|Debian") {
                $distro = $td
                break
            }
        }
        if (-not $distro -and $wslList.Count -gt 0) {
            $distro = $wslList[0].Trim()
        }
    } catch {}
}

if (-not $distro) {
    $distro = "Ubuntu"
}

$cmd = if ($Arguments -and $Arguments.Count -gt 0) { $Arguments[0].ToLower() } else { "help" }

switch ($cmd) {
    { ($_ -in "help", "--help", "-h") -and $Arguments.Count -le 1 } {
        Write-Line "  CloudDeck  /  Windows" Cyan
        Write-Line "  WSL 2  $distro"
        Write-Line "  Panel  http://localhost:$panelPort"
        Write-Line ""
        Write-Line "  Getting started" Cyan
        Write-Line "    open             Open the panel"
        Write-Line "    status           Services and resources"
        Write-Line "    doctor           Check server health"
        Write-Line "    logs panel -f    Follow panel logs"
        Write-Line "    restart panel    Restart the panel"
        Write-Line ""
        Write-Line "  Manage your server" Cyan
        Write-Line "    site   app     db       ssl     backup"
        Write-Line "    cache  fleet   tunnel   user    security"
        Write-Line "    start  stop    restart  update  version"
        Write-Line ""
        Write-Line "  Windows tools" Cyan
        Write-Line "    config           Show WSL settings"
        Write-Line "    wsl              Open the WSL shell"
        Write-Line ""
        Write-Line "  Examples" Cyan
        Write-Line "    clouddeck site --help"
        Write-Line "    clouddeck status --json"
        Write-Line ""
        exit 0
    }

    "open" {
        $url = "http://localhost:$panelPort"
        Write-Line "  > Opening CloudDeck Web Panel: $url..." Cyan
        Start-Process $url
        exit 0
    }

    { $_ -in "wsl", "shell", "bash" } {
        Write-Line "  > Entering CloudDeck environment inside WSL ($distro)..." Cyan
        & wsl.exe -d $distro -u root
        exit $LASTEXITCODE
    }

    "config" {
        Write-Line "  CloudDeck  /  Windows settings" Cyan
        Write-Line "  Config     $configPath"
        Write-Line "  WSL 2      $distro"
        Write-Line "  Panel      http://localhost:$panelPort"
        exit 0
    }

    default {
        if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
            Write-Line "  [X] wsl.exe was not found. Please install WSL 2: wsl --install" Red
            exit 1
        }

        # Format and escape arguments safely for bash -c execution inside WSL
        $escapedArgs = @()
        foreach ($a in $Arguments) {
            $escapedArgs += "'$($a.Replace("'", "'\''"))'"
        }
        $argString = $escapedArgs -join " "

        & wsl.exe -d $distro -u root bash -c "if [ -x /opt/clouddeck/bin/clouddeck ]; then /opt/clouddeck/bin/clouddeck $argString; elif [ -x /usr/local/bin/clouddeck ]; then /usr/local/bin/clouddeck $argString; elif command -v clouddeck >/dev/null 2>&1; then clouddeck $argString; else echo 'CloudDeck is not yet installed in WSL distribution ''$distro''. Run: irm https://clouddeck.dakshraman.in/install.ps1 | iex'; exit 127; fi"
        exit $LASTEXITCODE
    }
}
