# Installs Noyau on Windows: Noyau runs in WSL2 (Ubuntu), with a Start menu shortcut to http://localhost:4242.
#   irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 | iex
# Uninstall: $env:NOYAU_UNINSTALL = "1"; irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 | iex
# Optional variables: $env:NOYAU_REPO, $env:NOYAU_REF, $env:NOYAU_PORT, $env:NOYAU_ENGINES (claude, codex, claude,codex or none), $env:NOYAU_DISTRO (default Ubuntu), $env:NOYAU_INSTALL_SH.
$ErrorActionPreference = "Stop"

$Repo = if ($env:NOYAU_REPO) { $env:NOYAU_REPO } else { "https://github.com/getnoyau/noyau.git" }
$Ref = if ($env:NOYAU_REF) { $env:NOYAU_REF } else { "main" }
# install.sh gets NOYAU_REF only when set here: empty means the latest signed release.
$Port = if ($env:NOYAU_PORT) { $env:NOYAU_PORT } else { "4242" }
# Only letters and commas reach the bash command line.
$Engines = if ($env:NOYAU_ENGINES -match '^[a-z,]+$') { $env:NOYAU_ENGINES } else { "ask" }
$Distro = if ($env:NOYAU_DISTRO) { $env:NOYAU_DISTRO } else { "Ubuntu" }
$Raw = "https://raw.githubusercontent.com/getnoyau/noyau/$Ref/scripts/install.sh"
if ($env:NOYAU_INSTALL_SH) { $Raw = $env:NOYAU_INSTALL_SH }
$Again = "irm https://raw.githubusercontent.com/getnoyau/noyau/$Ref/scripts/install.ps1 | iex"
$TaskName = "Noyau (WSL)"
$Shortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "Noyau.url"

function Say($Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

# Windows PowerShell 5.1 change la sortie d'erreur d'un programme en exception quand ErrorActionPreference vaut Stop :
# wsl.exe écrit sur stderr sans que ce soit fatal (aucune distribution, mise à jour proposée…).
function Wsl {
  $previous = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try { & wsl.exe @args 2>$null } finally { $ErrorActionPreference = $previous }
}

# wsl.exe écrit en UTF-16 : on retire les octets nuls avant de lire.
function WslLines { Wsl @args | ForEach-Object { ($_ -replace "`0", "").Trim() } | Where-Object { $_ } }

if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
  throw "WSL not found: Windows 10 version 2004 or later is required."
}

if ($env:NOYAU_UNINSTALL -eq "1") {
  Say "Uninstalling Noyau from $Distro (data stay in ~/.noyau/data)"
  if ((WslLines --list --quiet) -contains $Distro) { wsl.exe -d $Distro -- bash -lc '~/.local/bin/noyau uninstall --yes' }
  # Absente (jamais créée ou déjà retirée) : rien à faire.
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop; Say "Task '$TaskName' removed" } catch { $null = $_ }
  if (Test-Path $Shortcut) { Remove-Item $Shortcut; Say "Start menu shortcut removed" }
  Write-Host "WSL and $Distro are kept (wsl --unregister $Distro would delete them, with all their files)."
  return
}

if (-not ((WslLines --list --quiet) -contains $Distro)) {
  Say "Installing WSL2 and $Distro (administrator rights requested)"
  try { Start-Process wsl.exe -ArgumentList "--install", "-d", $Distro -Verb RunAs -Wait }
  catch { throw "WSL installation refused or impossible ($($_.Exception.Message)). Run the command again and accept the administrator prompt." }
  Write-Host ""
  Write-Host "If Windows asks, restart the computer. Then open '$Distro' once to create your Linux user,"
  Write-Host "then run this command again:"
  Write-Host "  $Again"
  return
}

# Une distribution restée en WSL 1 n'a ni systemd ni le réseau localhost de WSL 2.
$row = WslLines --list --verbose | Where-Object { ($_ -replace "^\*\s*", "") -match "^$([regex]::Escape($Distro))\s" } | Select-Object -First 1
if ($row -and $row -match "\s1$") {
  throw "$Distro tourne en WSL 1. Convertis-la (wsl --set-version $Distro 2, quelques minutes), puis relance : $Again"
}
Wsl --set-default-version 2 | Out-Null

$runInstall = "set -o pipefail; curl -fsSL '$Raw' | NOYAU_REPO='$Repo' NOYAU_REF='$($env:NOYAU_REF)' NOYAU_PORT='$Port' NOYAU_ENGINES='$Engines' bash -s -- --no-open"
Say "Installation de Noyau dans $Distro"
wsl.exe -d $Distro -- bash -lc $runInstall
if ($LASTEXITCODE -eq 10) {
  # install.sh vient d'activer systemd dans /etc/wsl.conf : WSL doit redémarrer (toutes les distributions s'arrêtent un instant).
  Say "Restarting WSL to enable systemd"
  wsl.exe --shutdown
  Start-Sleep -Seconds 3
  wsl.exe -d $Distro -- bash -lc $runInstall
}
if ($LASTEXITCODE -ne 0) { throw "Installation in $Distro failed (code $LASTEXITCODE)." }

$Url = "http://localhost:$Port"
Say "Start menu shortcut"
Set-Content -Path $Shortcut -Value "[InternetShortcut]`r`nURL=$Url`r`n" -Encoding ASCII

# WSL s'arrête quand aucun processus Windows ne le retient : la tâche le garde éveillé, systemd y lance Noyau.
# PowerShell masqué en parent : sinon une fenêtre de console wsl.exe reste ouverte après chaque ouverture de session.
Say "Automatic start at sign-in"
$keepAwake = "-NoProfile -WindowStyle Hidden -Command `"wsl.exe -d '$Distro' --exec sleep infinity`""
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $keepAwake
# USERDOMAIN is wrong over SSH or with some accounts (WORKGROUP); the token identity always maps to a SID.
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
} catch {
  Write-Host "Scheduled task not created ($($_.Exception.Message)): open $Distro once after each restart."
}

Start-Process "$Url/?view=setup"
Say "Noyau is installed: $Url (Start menu: Noyau)"
Write-Host "Uninstall: `$env:NOYAU_UNINSTALL = `"1`"; $Again"
