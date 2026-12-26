<div align="center">

<img src="docs/logo/luminous-256.png" alt="LUMINOUS" width="128">

# LUMINOUS

### AI-directed sound-to-light for DJ sets and live stages.

LUMINOUS listens to the music you play and runs your lights like a lighting designer would —
from a gentle warm-up to the final drop, beat-exact, phrase by phrase.

Based on [Amadeus DMX](https://github.com/mathijs-b2m/AmadeusDMX).

![Windows 10 22H2 · 11](https://img.shields.io/badge/Windows-10_22H2_·_11-0078d4?style=flat-square)
![macOS 26](https://img.shields.io/badge/macOS-26%2B-555?style=flat-square)
![Art-Net · sACN · USB DMX](https://img.shields.io/badge/Art--Net_·_sACN_·_USB_DMX-555?style=flat-square)
![License: PolyForm Shield](https://img.shields.io/badge/license-PolyForm_Shield-2ea44f?style=flat-square)

<br>

<img src="docs/screenshots/show-drop.png" alt="LUMINOUS native desktop app on a drop: 60 moving heads, 10 lasers, and an LED wall reading DROP!" width="100%">

<sub>Native desktop app on a drop using the built-in <code>concert60</code> rig (60 moving heads, 10 lasers, LED wall).</sub>

</div>

---

## Features

- **Native Desktop App (`LUMINOUS.exe`)** — WinUI 3 + Direct3D 11 3D stage visualiser, full rig editor, DMX output, LED wall output over HDMI, and one-click full-screen stage mode (`Ctrl+Shift+C` / `Esc`).
- **DJ Laptop Companion (`LUMINOUSLink.exe`)** — pairs a separate DJ laptop with the lighting PC over the network (VirtualDJ, djay Pro, Mixxx).
- **Obsidian Bento Web Console (`web/`)** — browser-based 3D volumetric Three.js stage with drag-and-drop music upload, **Auto Sync**, live per-fixture **Dimmer / Pan / Tilt / Color** inspector, **Space-to-drag** positioning, and an interactive **3D XYZ Transform Gizmo**.
- **AI Director** — decides the look for every musical phrase using OpenAI, a free local Ollama model, or the instant offline rule-based director.
- **Exact to the Beat** — offline track analysis for beats, bars, phrases, build-ups, drops, and snare rolls.
- **~3,000 Built-in Fixtures** — plus GDTF import, manual DMX mapper, MVR/CSV/Excel/PDF venue import, and printable hang sheets.
- **Safety First** — optional flash-rate cap (e.g. 3–4 Hz), strobe-free mode, keep-out zones, laser guard, and global brightness limiter.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/show-buildup.png" alt="Build-up with warm beams and LED wall countdown">
<p align="center"><sub>Build-up with LED wall countdown to the drop</sub></p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/show-crowd.png" alt="Drop seen from the dance floor with moving heads and rainbow lasers">
<p align="center"><sub>Drop from the dance floor (<code>concert60</code>)</sub></p>
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<img src="docs/screenshots/rig-editor.png" alt="3D rig editor showing concert60 with 3 trusses, 2 towers, and 70 fixtures">
<p align="center"><sub>3D Rig Editor with trusses, towers, and venue settings</sub></p>
</td>
</tr>
</table>

---

## Quick Start

### 1. Native Windows App (`LUMINOUS.exe`)

```powershell
# Launch the built app
.\windows\build\LUMINOUS\LUMINOUS.exe

# Launch the DJ laptop companion
.\windows\build\LUMINOUSLink\LUMINOUSLink.exe
```

Inside **LUMINOUS**, open **Rigs › `concert60`** (or **Sets › `concert60`**) for the 60-head, 10-laser concert stage shown above.

To rebuild from source (requires **.NET 10 SDK**):

```powershell
dotnet publish windows\AmadeusDMX\AmadeusDMX.csproj -c Release -r win-x64 --self-contained -o windows\build\LUMINOUS --nologo
dotnet publish windows\AmadeusLink\AmadeusLink.csproj -c Release -r win-x64 --self-contained -o windows\build\LUMINOUSLink --nologo
```

### 2. Python Engine & Web Console

```powershell
# Setup virtual environment
python -m venv .venv
.venv\Scripts\pip install -e ".[openai]"   # optional: ",ml", ",usb"

# Run the demo show with the Obsidian Bento web console (http://localhost:8090/?ws=8775)
.\run_luminous.ps1

# Or run a specific track
.venv\Scripts\luminous play "path\to\track.mp3" --port 8090 --ws-port 8775
.venv\Scripts\luminous play "path\to\track.mp3" --dmx   # drive real Art-Net / sACN / USB DMX
```

In the web console:
- **Drag & drop** any `.mp3`, `.wav`, `.flac`, `.ogg`, or `.m4a` onto the window to analyse and switch tracks live.
- **Click any fixture** to open the live adjuster and attach the **3D XYZ Transform Gizmo** (`X` red, `Y` green, `Z` blue).
- **Hold `Space` + drag** to reposition fixtures (`Shift` for depth `Z`).
- Click **AUTO SYNC** to clear manual overrides and lock every light back to the beat.

---

## Repository Layout

| Path | Description |
|---|---|
| `amadeus/` | Core Python lighting engine, audio analysis, AI director, DMX output, HTTP/WebSocket server |
| `luminous/` | `luminous` CLI entry point (`luminous` / `python -m luminous`) |
| `web/` | Obsidian Bento browser console & Three.js 3D volumetric visualiser |
| `windows/` | Native Windows desktop apps (`LUMINOUS.exe`, `LUMINOUSLink.exe`) in C#, WinUI 3, Direct3D 11 |
| `mac/` | Native macOS desktop apps (Swift / Metal) |
| `examples/` | Sample rigs and sets (`concert60`, `showcase`, `melkweg-max`) |
| `fixtures/` | Built-in fixture definitions and catalog |
| `docs/` | Architecture, protocols, setup guides, and logo assets |

---

## License

Free and source-available under the [PolyForm Shield License 1.0.0](LICENSE). Based on [Amadeus DMX](https://github.com/mathijs-b2m/AmadeusDMX).
