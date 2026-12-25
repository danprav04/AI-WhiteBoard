# Windows Launcher

A tiny, zero-dependency Windows GUI launcher (`AIWhiteboardLauncher.exe`) that starts the local AI Whiteboard server and its Cloudflare Tunnel profile together.

## What it does

- Detects this repository automatically (parent folder containing `server.js`).
- Looks for a sibling `cf-prototype-tunnel` directory containing `tunnel.ps1` and reads the hostname and local port from `configs\ai-whiteboard.yml`.
- Starts `node server.js` on the configured port (if not already healthy) and runs `tunnel.ps1 start -App ai-whiteboard`.
- Shows live status dots with **Open Public**, **Open Local**, **Copy URL**, **Ensure Running**, and **Stop All**.
- Closing the window leaves both services running; logs live under `%LOCALAPPDATA%\AIWhiteboardLauncher\logs\`.

## Install Start Menu shortcut / rebuild

Requires Windows with .NET Framework 4.x (`csc.exe`, built into Windows).

```powershell
.\launcher\build.ps1
```

This recompiles `launcher\AIWhiteboardLauncher.exe` and creates an **AI Whiteboard** shortcut under `%APPDATA%\Microsoft\Windows\Start Menu\Programs`. Pass `-NoShortcut` to compile only.

## Optional local overrides

Create a gitignored `launcher\launcher.local.ini` (or `%LOCALAPPDATA%\AIWhiteboardLauncher\launcher.local.ini`) if your tunnel repo or profile lives elsewhere:

```ini
tunnelRepo=C:\path\to\cf-prototype-tunnel
appProfile=ai-whiteboard
```

Supported keys: `whiteboardDir`, `tunnelRepo`, `appProfile`, `hostname`, `port`.

## Headless status check

```powershell
.\launcher\AIWhiteboardLauncher.exe --status
```
