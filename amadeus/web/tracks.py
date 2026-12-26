"""Uploaded and demo audio tracks: list, upload (raw binary), switch playback, and check status."""

from __future__ import annotations

import re
import threading
from pathlib import Path
from urllib.parse import unquote

from amadeus import paths

ALLOWED = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".aiff", ".aif"}
MAX_BYTES = 150 * 1024 * 1024  # 150 MB

_lock = threading.Lock()
_status: dict = {"loading": False, "name": "", "error": None, "path": None}
_on_switch = None  # callback(Path) registered by player.py while a show is running


def uploads_dir() -> Path:
    d = paths.DATA / "uploads"
    d.mkdir(parents=True, exist_ok=True)
    return d


def set_switch_handler(fn):
    global _on_switch
    _on_switch = fn


def set_status(loading: bool, name: str = "", error: str | None = None, path: str | None = None):
    with _lock:
        _status.update({"loading": loading, "name": name, "error": error, "path": path})


def _safe_filename(name: str) -> str:
    base = Path(unquote(name or "track.wav")).name
    stem = re.sub(r"[^A-Za-z0-9._ \-()\[\]]+", "_", base).strip(" ._") or "track.wav"
    ext = Path(stem).suffix.lower()
    if ext not in ALLOWED:
        raise ValueError(f"Unsupported audio format '{ext}'. Allowed: {', '.join(sorted(ALLOWED))}")
    return stem


def list_tracks(req=None) -> dict:
    out = []
    for label, folder in (("upload", uploads_dir()), ("demo", paths.ROOT / "demo")):
        if not folder.exists():
            continue
        for p in sorted(folder.iterdir()):
            if p.is_file() and p.suffix.lower() in ALLOWED:
                out.append({
                    "name": p.name,
                    "path": str(p),
                    "source": label,
                    "size_mb": round(p.stat().st_size / (1024 * 1024), 2),
                })
    with _lock:
        status = dict(_status)
    return {"tracks": out, "can_switch": _on_switch is not None, "status": status}


def track_status(req=None) -> dict:
    with _lock:
        return dict(_status)


def upload_track(req):
    n = int(req.headers.get("Content-Length", 0))
    if n <= 0:
        return {"error": "Empty upload body"}, 400
    if n > MAX_BYTES:
        return {"error": f"File too large (max {MAX_BYTES // (1024 * 1024)} MB)"}, 413
    raw_name = req.headers.get("X-Filename") or req.query.get("name") or "track.wav"
    try:
        safe = _safe_filename(raw_name)
    except ValueError as e:
        return {"error": str(e)}, 400
    dest = uploads_dir() / safe
    data = req.rfile.read(n)
    dest.write_bytes(data)

    switched = False
    if _on_switch is not None and req.query.get("play", "1") != "0":
        set_status(True, safe, None, str(dest))
        threading.Thread(target=_on_switch, args=(dest,), daemon=True).start()
        switched = True
    return {"ok": True, "name": safe, "path": str(dest), "size_mb": round(len(data) / (1024 * 1024), 2), "switching": switched}


def play_track(req):
    b = req.body()
    raw = b.get("path") or ""
    p = Path(raw).resolve()
    allowed_roots = (uploads_dir().resolve(), (paths.ROOT / "demo").resolve())
    if not p.is_file() or p.suffix.lower() not in ALLOWED:
        return {"error": "Audio file not found"}, 404
    if not any(str(p).startswith(str(r)) for r in allowed_roots):
        return {"error": "Track path outside allowed folders"}, 403
    if _on_switch is None:
        return {"error": "No live player running — start with `luminous play`"}, 409
    set_status(True, p.name, None, str(p))
    threading.Thread(target=_on_switch, args=(p,), daemon=True).start()
    return {"ok": True, "name": p.name, "path": str(p), "switching": True}


GET = {
    "/api/tracks": list_tracks,
    "/api/tracks/status": track_status,
}
POST = {
    "/api/tracks/upload": upload_track,
    "/api/tracks/play": play_track,
}
