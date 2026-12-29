<#
================================================================================
  Build-RescueUSB.ps1   —   One-shot IT rescue / multiboot USB builder
================================================================================
  WHAT IT DOES (safe, legitimate parts, fully automatic):
    1. Self-elevates to Administrator (or tells you if it can't).
    2. Verifies your target USB is REMOVABLE and is NOT your system disk,
       shows you the model + size, and makes you type ERASE to continue.
    3. Installs Ventoy to the drive  -> turns it into a multiboot stick.
    4. Downloads the OFFICIAL Windows 11 ISO from Microsoft (via Fido).
    5. Best-effort downloads a few open-source rescue ISOs onto the drive.
    6. Writes a checklist file to the drive for the few tools you grab by hand.

  WHAT IT DOES NOT DO:
    - It does not touch, bypass, or reset any passwords. Hiren's BootCD PE
      (which you add by hand) is the tool for resetting LOCAL accounts you own.

  HOW TO RUN:
    Right-click this file -> "Run with PowerShell", OR open an Admin PowerShell
    and run:   powershell -ExecutionPolicy Bypass -File .\Build-RescueUSB.ps1
    Default target is drive E:. To target another, add:  -DriveLetter F
================================================================================
#>

param(
    [string]$DriveLetter = "E"
)

# ---------- self-elevate ----------
$identity  = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)) {
    if ([string]::IsNullOrEmpty($PSCommandPath)) {
        Write-Host "This needs Administrator rights. Please SAVE this as a .ps1 file and run that file (don't paste it)." -ForegroundColor Red
        return
    }
    Write-Host "Not running as Administrator - relaunching elevated..." -ForegroundColor Yellow
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-ExecutionPolicy Bypass -NoProfile -File `"$PSCommandPath`" -DriveLetter $DriveLetter"
    return
}

$ErrorActionPreference = "Stop"
$DL = $DriveLetter.TrimEnd(":").ToUpper()

function Say($msg, $color="Cyan") { Write-Host "`n$msg" -ForegroundColor $color }

Say "============== RESCUE USB BUILDER ==============" "Green"

# ---------- verify the target drive ----------
try {
    $vol  = Get-Volume -DriveLetter $DL
    $part = Get-Partition -DriveLetter $DL
    $disk = Get-Disk -Number $part.DiskNumber
} catch {
    Write-Host "Could not find drive $DL`: - is the USB plugged in and does it have that letter?" -ForegroundColor Red
    return
}

if ($disk.IsSystem -or $disk.IsBoot) {
    Write-Host "REFUSING: drive $DL`: lives on your SYSTEM/BOOT disk. Aborting to protect your PC." -ForegroundColor Red
    return
}
if ($disk.BusType -ne "USB") {
    Write-Host "SAFETY STOP: drive $DL`: is on a '$($disk.BusType)' disk, not USB." -ForegroundColor Red
    Write-Host "I will not wipe a non-removable disk automatically. Double-check the letter." -ForegroundColor Red
    return
}

$sizeGB = [math]::Round($disk.Size/1GB, 1)
Say "Target disk found:" "Yellow"
Write-Host "   Disk #$($disk.Number)  |  $($disk.FriendlyName)  |  $sizeGB GB  |  Bus: $($disk.BusType)"
Write-Host "   Everything on this disk will be ERASED." -ForegroundColor Red

$confirm = Read-Host "`nType  ERASE  to wipe this disk and build the rescue USB (anything else cancels)"
if ($confirm -ne "ERASE") { Write-Host "Cancelled. Nothing was changed." -ForegroundColor Yellow; return }

# ---------- workspace ----------
$work = Join-Path $env:TEMP "rescue-usb-build"
New-Item -ItemType Directory -Force -Path $work | Out-Null
$headers = @{ "User-Agent" = "rescue-usb-builder" }

# ================= STEP 1: VENTOY =================
Say "[1/4] Installing Ventoy..."
$rel    = Invoke-RestMethod "https://api.github.com/repos/ventoy/Ventoy/releases/latest" -Headers $headers
$asset  = $rel.assets | Where-Object { $_.name -match "windows\.zip$" } | Select-Object -First 1
$vzip   = Join-Path $work $asset.name
Write-Host "   Downloading $($asset.name)..."
Invoke-WebRequest $asset.browser_download_url -OutFile $vzip
$vdir = Join-Path $work "ventoy"
Remove-Item $vdir -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive $vzip -DestinationPath $vdir -Force
$v2d = Get-ChildItem $vdir -Recurse -Filter "Ventoy2Disk.exe" | Select-Object -First 1
if (-not $v2d) { Write-Host "Could not find Ventoy2Disk.exe after extracting." -ForegroundColor Red; return }

Write-Host "   Writing Ventoy to disk $($disk.Number) (this reformats the stick)..."
$p = Start-Process -FilePath $v2d.FullName `
     -ArgumentList "VTOYCLI /I /Drive:$DL`: /NOUSBCHECK" `
     -Wait -PassThru -NoNewWindow
Start-Sleep -Seconds 5

# ---------- re-detect the Ventoy data partition (letter may have changed) ----------
$dataPart = Get-Partition -DiskNumber $disk.Number |
            Where-Object { $_.Size -gt 1GB } |
            Sort-Object Size -Descending | Select-Object -First 1
if (-not $dataPart.DriveLetter) {
    # assign a free letter if Windows didn't
    $free = (68..90 | ForEach-Object {[char]$_} | Where-Object { -not (Test-Path "$_`:") })[0]
    Set-Partition -DiskNumber $disk.Number -PartitionNumber $dataPart.PartitionNumber -NewDriveLetter $free
    $dataPart = Get-Partition -DiskNumber $disk.Number -PartitionNumber $dataPart.PartitionNumber
}
$USB = "$($dataPart.DriveLetter):"
Say "   Ventoy installed. Data partition is now $USB" "Green"

# ================= STEP 2: WINDOWS 11 ISO =================
Say "[2/4] Downloading the official Windows 11 ISO from Microsoft (big, ~6 GB)..."
try {
    $fido = Join-Path $work "Fido.ps1"
    Invoke-WebRequest "https://raw.githubusercontent.com/pbatard/Fido/master/Fido.ps1" -OutFile $fido
    $winUrl = & $fido -Win 11 -GetUrl
    if ($winUrl) {
        $winIso = Join-Path $USB "Windows11.iso"
        Write-Host "   Fetching... you can let this run in the background."
        Start-BitsTransfer -Source $winUrl -Destination $winIso -DisplayName "Windows 11 ISO"
        Say "   Windows 11 ISO saved to the drive." "Green"
    } else { throw "Fido returned no URL" }
} catch {
    Write-Host "   Windows ISO auto-download failed ($($_.Exception.Message))." -ForegroundColor Yellow
    Write-Host "   Grab it by hand: https://www.microsoft.com/software-download/windows11" -ForegroundColor Yellow
}

# ================= STEP 3: OPEN-SOURCE RESCUE ISOs (best effort) =================
Say "[3/4] Downloading open-source rescue ISOs (best effort - failures are skipped)..."

function Get-Tool($name, $url, $outName) {
    try {
        Write-Host "   -> $name ..."
        $out = Join-Path $USB $outName
        Start-BitsTransfer -Source $url -Destination $out -DisplayName $name -ErrorAction Stop
        Write-Host "      done." -ForegroundColor Green
    } catch {
        Write-Host "      skipped (grab by hand, see checklist)." -ForegroundColor Yellow
    }
}

# SystemRescue: SourceForge 'latest' redirect is version-proof. Bundles GParted,
# ddrescue, Clonezilla-style tools, smartctl, nvme, memtest - a lot in one ISO.
Get-Tool "SystemRescue" "https://sourceforge.net/projects/systemrescuecd/files/latest/download" "SystemRescue.iso"

# Rescuezilla: friendly GUI drive-imaging / backup (Clonezilla front-end)
try {
    $rz = Invoke-RestMethod "https://api.github.com/repos/rescuezilla/rescuezilla/releases/latest" -Headers $headers
    $rzIso = $rz.assets | Where-Object { $_.name -match "\.iso$" } | Select-Object -First 1
    if ($rzIso) { Get-Tool "Rescuezilla" $rzIso.browser_download_url "Rescuezilla.iso" }
} catch { Write-Host "   Rescuezilla lookup failed - see checklist." -ForegroundColor Yellow }

# ================= STEP 4: CHECKLIST for hand-grabbed tools =================
Say "[4/4] Writing your download checklist to the drive..."
$checklist = @"
=== RESCUE USB - TOOLS TO DROP ON HERE BY HAND ===
(With Ventoy, "install" = just copy the .iso/.wim file onto this drive. That's it.)

PASSWORD RESET + ALL-PURPOSE WINDOWS TOOLKIT
  Hiren's BootCD PE  ->  https://www.hirensbootcd.org/download/
    Boots a mini Windows 11. Includes NT Password Edit / PCUnlocker-style
    tools for LOCAL accounts, disk tools, data recovery, partition editors.
    This is your "change the kid's local password without reformatting" tool.

ALREADY DOWNLOADED BY THE SCRIPT (if they succeeded):
  Windows11.iso      - clean install / reimage
  SystemRescue.iso   - Linux rescue: GParted, ddrescue, smartctl, memtest, etc.
  Rescuezilla.iso    - point-and-click backup / clone / restore a whole disk

NICE EXTRAS (optional, drag onto the drive):
  Clonezilla         -> https://clonezilla.org/downloads.php   (bare-metal imaging)
  GParted Live       -> https://gparted.org/download.php       (partitioning; also in SystemRescue)
  Memtest86+         -> https://www.memtest.org/               (RAM testing)
  Ultimate Boot CD   -> https://www.ultimatebootcd.com/        (hardware diagnostics)
  A Linux live ISO (Ubuntu / Mint) -> browse files on a dead PC to rescue data

HOW TO USE AT A PC:
  1. Plug in. Boot the PC and tap the boot-menu key (F12 / F9 / Esc / F10 - varies).
  2. Pick the USB. Ventoy shows a menu of every ISO on the drive.
  3. Pick the tool. Done.
"@
Set-Content -Path (Join-Path $USB "_GET-THESE-TOOLS.txt") -Value $checklist -Encoding UTF8

Say "============== ALL DONE ==============" "Green"
Write-Host "Your rescue USB is at $USB"
Write-Host "Open _GET-THESE-TOOLS.txt on the drive for the short list of hand-grabbed tools (mainly Hiren's)."
Write-Host "To add anything later: just copy its .iso onto $USB - no rebuild needed."
