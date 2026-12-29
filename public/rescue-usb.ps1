<#
  rescue-usb.ps1 - builds a bootable IT rescue USB (Ventoy multiboot stick)

  What it does:
    1. Checks the target is a removable USB drive and not your system disk.
    2. Shows you the drive and makes you type ERASE before wiping it.
    3. Installs Ventoy, then downloads onto the stick:
         Hiren's BootCD PE, SystemRescue, Rescuezilla, Windows 11
    4. Checks every download against its publisher's SHA-256. The exception is
       the Windows ISO: its link comes straight from Microsoft, with no checksum.
    5. Writes README-RESCUE-USB.txt to the stick.

  Run it again at any time: it keeps an existing Ventoy stick, resumes broken
  downloads and only replaces tools that have a newer version.

  How to run (32 GB stick recommended, about 16 GB of downloads):
    powershell -ExecutionPolicy Bypass -File .\rescue-usb.ps1
    powershell -ExecutionPolicy Bypass -File .\rescue-usb.ps1 -DriveLetter F

  This script does not touch any passwords.
#>

param(
    [ValidatePattern('^[A-Za-z]:?$')]
    [string]$DriveLetter = "E",

    # Some large or fast USB sticks report themselves as hard disks.
    [switch]$AllowUsbHardDisk
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # the progress bar makes 5.1 downloads crawl
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$DL = $DriveLetter.Substring(0, 1).ToUpper()
$missing = @()

# ---------- self-elevate ----------
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator)) {
    if (-not $PSCommandPath) {
        Write-Host "Save this as a .ps1 file and run the file (it needs Administrator rights)." -ForegroundColor Red
        return
    }
    Write-Host "Asking for Administrator rights (a new window opens)..." -ForegroundColor Yellow
    $relaunch = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -DriveLetter $DL"
    if ($AllowUsbHardDisk) { $relaunch += " -AllowUsbHardDisk" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $relaunch
    return
}

function Say($Message, $Color = "Cyan") { Write-Host "`n$Message" -ForegroundColor $Color }

function Get-LatestAsset($Repo, $Pattern) {
    $release = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest" -UseBasicParsing
    $asset = $release.assets | Where-Object { $_.name -match $Pattern } | Select-Object -First 1
    if (-not $asset -or $asset.digest -notmatch '^sha256:') { throw "no usable download in the latest $Repo release" }
    @{ Url = $asset.browser_download_url; Sha256 = $asset.digest.Substring(7) }
}

# Downloads to <file>.part, verifies it, then renames it. So a finished name is always a good file.
function Save-Verified($Url, $Sha256, $Dest) {
    $part = "$Dest.part"
    # Without a checksum we cannot tell whether an old partial file is the same version.
    if (-not $Sha256) { Remove-Item $part -Force -ErrorAction SilentlyContinue }

    foreach ($try in 1..4) {
        curl.exe --fail --location --proto "=https" --ssl-revoke-best-effort --connect-timeout 30 --speed-limit 1000 --speed-time 60 `
            --continue-at - --progress-bar --output $part $Url
        $code = $LASTEXITCODE
        if ($code -eq 0) {
            Write-Host "      checking the file..."
            if ($Sha256) { $good = (Get-FileHash $part -Algorithm SHA256).Hash -eq $Sha256 }
            else { $good = (Get-Item $part).Length -gt 4GB }
            if ($good) { Move-Item $part $Dest -Force; return }
            Write-Host "      the file is damaged, starting it again" -ForegroundColor Yellow
        }
        # Bad content, or the server refused to resume (HTTP error / range error): start clean.
        if ($code -in 0, 22, 33, 36) { Remove-Item $part -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 3
    }
    throw "download failed (curl code $code)"
}

function Add-Iso($Name, $File, $Page, [scriptblock]$Lookup) {
    Write-Host "`n   -> $Name"
    $dest = Join-Path $USB $File
    try {
        $iso = & $Lookup
        if ((Test-Path $dest) -and (Get-FileHash $dest -Algorithm SHA256).Hash -eq $iso.Sha256) {
            Write-Host "      already on the stick and up to date." -ForegroundColor Green
            return
        }
        Save-Verified $iso.Url $iso.Sha256 $dest
        Write-Host "      done." -ForegroundColor Green
    } catch {
        Write-Host "      FAILED: $($_.Exception.Message)" -ForegroundColor Yellow
        if (Test-Path $dest) { Write-Host "      keeping the older copy on the stick." -ForegroundColor Yellow }
        else { $script:missing += "$Name -> $Page" }
    }
}

try {
    Say "============== RESCUE USB BUILDER ==============" "Green"

    if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { throw "curl.exe is missing. This needs Windows 10 (1803) or newer." }

    # ---------- check the target drive ----------
    try {
        $vol  = Get-Volume -DriveLetter $DL
        $disk = Get-Disk -Number (Get-Partition -DriveLetter $DL).DiskNumber
    } catch {
        $usb = Get-Volume | Where-Object { $_.DriveType -eq "Removable" -and $_.DriveLetter } | ForEach-Object { "$($_.DriveLetter):" }
        throw "No usable drive at ${DL}: - plug the stick in, or pick another letter with -DriveLetter. Removable drives found: $(if ($usb) { $usb -join ', ' } else { 'none' })"
    }
    if ($disk.IsSystem -or $disk.IsBoot) { throw "Drive ${DL}: is on your SYSTEM disk. Refusing to touch it." }
    if ($disk.BusType -ne "USB") { throw "Drive ${DL}: is on a '$($disk.BusType)' disk, not USB. Refusing to touch it." }
    if ($vol.DriveType -ne "Removable" -and -not $AllowUsbHardDisk) {
        throw "Drive ${DL}: looks like an external hard disk, not a stick. If you are sure it is the right one, run again with -AllowUsbHardDisk."
    }

    $sizeGB = [math]::Round($disk.Size / 1GB, 1)
    Say "Target drive:" "Yellow"
    Write-Host "   ${DL}:  '$($vol.FileSystemLabel)'  |  $($disk.FriendlyName)  |  $sizeGB GB  |  disk #$($disk.Number)"
    if ($sizeGB -lt 20) { Write-Host "   This is small: not every tool will fit (about 16 GB is needed)." -ForegroundColor Yellow }

    $isVentoy = [bool](Get-Partition -DiskNumber $disk.Number | Get-Volume -ErrorAction SilentlyContinue |
                       Where-Object { $_.FileSystemLabel -eq "VTOYEFI" })
    if ($isVentoy) {
        Write-Host "   This is already a Ventoy stick." -ForegroundColor Green
        $answer = Read-Host "`nPress Enter to keep it and add/update the tools, or type ERASE to wipe it and start over"
    } else {
        Write-Host "   EVERYTHING on this drive will be erased." -ForegroundColor Red
        $answer = Read-Host "`nType ERASE to wipe it and build the rescue USB (anything else cancels)"
    }
    $wipe = $answer -eq "ERASE"
    if (-not $wipe -and -not ($isVentoy -and $answer -eq "")) { throw "Cancelled. Nothing was changed." }

    $work = Join-Path $env:TEMP "rescue-usb-build"
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Path $work | Out-Null

    # ---------- Ventoy ----------
    if ($wipe) {
        Say "[1/3] Installing Ventoy..."
        $ventoy = Get-LatestAsset "ventoy/Ventoy" "windows\.zip$"
        $zip = Join-Path $work "ventoy.zip"
        Save-Verified $ventoy.Url $ventoy.Sha256 $zip
        Expand-Archive $zip -DestinationPath $work
        $exe = Get-ChildItem $work -Recurse -Filter "Ventoy2Disk.exe" | Select-Object -First 1
        if (-not $exe) { throw "Ventoy2Disk.exe was not in the Ventoy download." }

        # Same physical disk as the one you confirmed? (sticks can be swapped while downloading)
        $now = Get-Disk -Number $disk.Number
        if ($now.UniqueId -ne $disk.UniqueId -or $now.Size -ne $disk.Size) { throw "The USB drive changed since you confirmed it. Nothing was erased, run again." }

        Start-Process $exe.FullName -ArgumentList "VTOYCLI /I /PhyDrive:$($disk.Number)" -WorkingDirectory $exe.DirectoryName -Wait
        # Ventoy reports its result in cli_done.txt: 0 = success, 1 = failure.
        $done = Join-Path $exe.DirectoryName "cli_done.txt"
        if (-not (Test-Path $done) -or "$(Get-Content $done)".Trim() -ne "0") {
            Get-Content (Join-Path $exe.DirectoryName "cli_log.txt") -Tail 15 -ErrorAction SilentlyContinue | Write-Host
            throw "Ventoy could not be installed. Close any windows using the stick, plug it in again and retry."
        }
        Start-Sleep -Seconds 5
    } else {
        Say "[1/3] Keeping the Ventoy that is already installed."
    }

    # Ventoy's data partition is always number 1; its letter may have changed.
    $data = Get-Partition -DiskNumber $disk.Number -PartitionNumber 1
    if (-not [char]::IsLetter([char]$data.DriveLetter)) {
        $data | Add-PartitionAccessPath -AssignDriveLetter
        Start-Sleep -Seconds 2
        $data = Get-Partition -DiskNumber $disk.Number -PartitionNumber 1
    }
    if (-not [char]::IsLetter([char]$data.DriveLetter)) { throw "Windows gave the stick no drive letter. Unplug it, plug it in and run again." }
    $USB = "$($data.DriveLetter):\"
    Write-Host "   Ventoy is ready on $USB" -ForegroundColor Green

    # ---------- tools (most useful first) ----------
    Say "[2/3] Downloading the tools (about 16 GB, you can leave this running)..."

    Add-Iso "Hiren's BootCD PE" "HirensBootCD-PE.iso" "https://www.hirensbootcd.org/download/" {
        $html = (Invoke-WebRequest "https://www.hirensbootcd.org/download/" -UseBasicParsing).Content
        if ($html -notmatch 'href="(/files/HBCD_PE_x64[^"]*\.iso)"') { throw "download link not found on the page" }
        $path = $Matches[1]
        if ($html -notmatch 'id="sha256">\s*([0-9a-fA-F]{64})') { throw "checksum not found on the page" }
        @{ Url = "https://www.hirensbootcd.org$path"; Sha256 = $Matches[1] }
    }

    Add-Iso "SystemRescue" "SystemRescue.iso" "https://www.system-rescue.org/Download/" {
        $html = (Invoke-WebRequest "https://www.system-rescue.org/Download/" -UseBasicParsing).Content
        if ($html -notmatch 'href="(https://[^"]+/systemrescue-[^"/]+-amd64\.iso)"') { throw "download link not found on the page" }
        $url = $Matches[1]
        if ($html -notmatch 'href="(/releases/[^"]+-amd64\.iso\.sha256)"') { throw "checksum not found on the page" }
        $sum = "$(Invoke-RestMethod "https://www.system-rescue.org$($Matches[1])" -UseBasicParsing)"
        if ($sum -notmatch '^\s*([0-9a-fA-F]{64})') { throw "checksum file not readable" }
        @{ Url = $url; Sha256 = $Matches[1] }
    }

    Add-Iso "Rescuezilla" "Rescuezilla.iso" "https://rescuezilla.com/download" {
        Get-LatestAsset "rescuezilla/rescuezilla" "64bit.*\.iso$"
    }

    # There is no checksum to compare, so an existing Windows ISO is kept. Delete it to get a newer one.
    if (Test-Path (Join-Path $USB "Windows11.iso")) {
        Write-Host "`n   -> Windows 11`n      already on the stick." -ForegroundColor Green
    } else {
        Add-Iso "Windows 11" "Windows11.iso" "https://www.microsoft.com/software-download/windows11" {
            $fido = Join-Path $work "Fido.ps1"
            Invoke-WebRequest "https://raw.githubusercontent.com/pbatard/Fido/master/Fido.ps1" -OutFile $fido -UseBasicParsing
            $url = powershell.exe -NoProfile -ExecutionPolicy Bypass -File $fido -Win 11 -Arch x64 -GetUrl |
                   Where-Object { $_ -match '^https://\S+$' } | Select-Object -Last 1
            if (-not $url) { throw "Microsoft gave no download link (it blocks some networks; try again later)" }
            @{ Url = $url; Sha256 = $null }
        }
    }

    # ---------- readme ----------
    Say "[3/3] Writing README-RESCUE-USB.txt..."
    $readme = @"
RESCUE USB (Ventoy)

HOW TO USE
  1. Plug it in, power on the PC and tap the boot menu key (F12, F9, F10 or Esc).
  2. Pick the USB drive, then pick a tool from the Ventoy menu.
  Secure Boot: the first time on a PC, Ventoy may show a blue screen. Choose
  "Enroll key from disk" > VTOYEFI > ENROLL_THIS_KEY_IN_MOKMANAGER.cer, then reboot.

WHAT IS ON IT
  HirensBootCD-PE.iso   mini Windows: local password reset, file recovery, disk tools
  SystemRescue.iso      Linux rescue: GParted, ddrescue, disk health
  Rescuezilla.iso       back up, clone or restore a whole disk
  Windows11.iso         clean install

BEFORE YOU RESET A LOCAL PASSWORD
  - Only on PCs and accounts you are responsible for.
  - If the drive uses BitLocker or device encryption you need its recovery key first.
  - The user loses files encrypted with EFS and passwords saved in Windows.
  - It works on local accounts, not on Microsoft or school (domain/Entra) accounts.

ADD MORE TOOLS
  Copy any .iso onto this drive and it shows up in the menu. For example:
  Clonezilla  https://clonezilla.org/downloads.php
  Memtest86+  https://www.memtest.org/

UPDATE
  Run rescue-usb.ps1 again and press Enter when it asks.
"@
    if ($missing) { $readme += "`r`n`r`nMISSING (download by hand and copy here, or run the script again)`r`n  " + ($missing -join "`r`n  ") }
    Set-Content (Join-Path $USB "README-RESCUE-USB.txt") $readme -Encoding ASCII

    if ($missing) {
        Say "Finished, but these are MISSING:" "Yellow"
        $missing | ForEach-Object { Write-Host "   $_" -ForegroundColor Yellow }
        Write-Host "Run the script again (press Enter when it asks) to retry only these."
    } else {
        Say "ALL DONE. Your rescue USB is $USB" "Green"
    }
    Write-Host "Eject it from the taskbar before you unplug it."
} catch {
    Say "STOPPED: $($_.Exception.Message)" "Red"
} finally {
    if ($work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
    Read-Host "`nPress Enter to close" | Out-Null
}
