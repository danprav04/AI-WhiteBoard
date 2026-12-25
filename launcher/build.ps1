<#
.SYNOPSIS
    Build the Windows AI Whiteboard launcher executable and install its Start Menu shortcut.
#>
[CmdletBinding()]
param(
    [switch]$NoShortcut
)

$ErrorActionPreference = "Stop"

$here = $PSScriptRoot
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$src = Join-Path $here "AIWhiteboardLauncher.cs"
$ico = Join-Path $here "icon.ico"
$exe = Join-Path $here "AIWhiteboardLauncher.exe"

if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc" }
if (-not (Test-Path $src)) { throw "Source not found at $src" }

$args = @(
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/out:$exe",
    "/r:System.Windows.Forms.dll",
    "/r:System.Drawing.dll"
)
if (Test-Path $ico) {
    $args += "/win32icon:$ico"
}
$args += $src

& $csc @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Built: $exe"

if (-not $NoShortcut) {
    $startMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
    $shortcutPath = Join-Path $startMenuDir "AI Whiteboard.lnk"
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut($shortcutPath)
    $lnk.TargetPath = $exe
    $lnk.WorkingDirectory = $here
    $lnk.Description = "Start AI Whiteboard and its Cloudflare Tunnel profile"
    $lnk.IconLocation = "$exe,0"
    $lnk.Save()
    Write-Host "Start Menu shortcut: $shortcutPath"
}
