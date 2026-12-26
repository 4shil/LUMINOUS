"""Play one track: audio out, DMX out, and the visualiser feed. Clocked by the audio that is audible."""

from __future__ import annotations

import asyncio
import queue
import time
from pathlib import Path

from amadeus import aikey
from amadeus.audio.model import Analysis
from amadeus.director import Decision
from amadeus.dmx.outputs import drives_real_lights, open_output
from amadeus.engine import Engine
from amadeus.engine.realism import Realism
from amadeus.pipeline import get_plan
from amadeus.show import feed as feedlib
from amadeus.show.arc import countdown_drop
from amadeus.show.clock import AudioClock, WallClock, light_lead
from amadeus.web import tracks as tracks_api
from amadeus.web.server import serve as serve_http


async def play(
    a: Analysis,
    plan: list[Decision],
    rig: dict,
    *,
    director: str,
    audio: bool = True,
    artnet_ip: str | None = None,
    start: float = 0.0,
    http_port: int = 8080,
    ws_port: int = 8765,
):
    """`artnet_ip`: None = visualiser only, "rig" = the set's output, an IP = that network node."""
    from websockets.asyncio.server import serve

    sender = open_output(rig, None if artnet_ip == "rig" else artnet_ip) if artnet_ip else None
    engine = Engine(a, plan, rig, real_output=drives_real_lights(sender, rig))
    universes = sorted({f["universe"] for f in rig["fixtures"]})
    period = 1.0 / rig["artnet"]["fps"]
    lead = light_lead(rig)
    real = Realism(rig)
    feed = feedlib.Feed(rig, real, period)
    title = feedlib.track_title(a.path)  # one track on its own: its main drop is the moment (no night to save it for)
    engine.surprise = countdown_drop(a, plan)  # the wall uplighters lean in where the wall counts (engine/uplights.py)
    feed.set_hello(feedlib.hello(a, plan, rig, real, title=title, director=director, countdown=engine.surprise))
    bands = [a.band_norm(k) for k in a.bands_db]

    httpd = serve_http(http_port)
    print(f"Visualiser: http://localhost:{http_port}   (Ctrl+C to stop)")
    if sender:
        print(f"{sender.describe()}, universes {universes}")

    current_path = Path(a.path)
    clock = AudioClock(str(current_path), start) if audio else WallClock(start)
    console = {"blackout": False, "master": 1.0, "palette": None, "overrides": {}}
    switch_q: queue.Queue = queue.Queue()
    real_out = drives_real_lights(sender, rig)

    def prepare_switch(new_path: Path):
        try:
            tracks_api.set_status(True, new_path.name, None, str(new_path))
            print(f"Analysing uploaded track: {new_path.name} …", flush=True)
            new_a, new_plan = get_plan(new_path, director, False, rig=rig)
            new_engine = Engine(new_a, new_plan, rig, real_output=real_out)
            new_engine.surprise = countdown_drop(new_a, new_plan)
            switch_q.put((new_path, new_a, new_plan, new_engine))
        except Exception as e:  # noqa: BLE001
            print(f"Track switch failed ({new_path.name}): {e}", flush=True)
            tracks_api.set_status(False, new_path.name, str(e), str(new_path))

    tracks_api.set_switch_handler(prepare_switch)

    def on_ws_message(msg: dict):
        cmd = msg.get("cmd") or msg.get("type")
        if cmd == "toggle_play":
            clock.resume() if clock.paused else clock.pause()
        elif cmd == "play":
            clock.resume()
        elif cmd == "pause":
            clock.pause()
        elif cmd == "seek" and "t" in msg:
            clock.seek(max(0.0, min(float(msg["t"]), max(0.0, a.duration - 0.1))))
        elif cmd == "blackout":
            console["blackout"] = bool(msg.get("on", not console["blackout"]))
        elif cmd == "master" and "value" in msg:
            console["master"] = max(0.0, min(1.0, float(msg["value"])))
        elif cmd == "palette":
            val = msg.get("palette")
            console["palette"] = str(val) if val else None
        elif cmd == "auto_sync":
            console["palette"] = None
            console["overrides"].clear()
            console["blackout"] = False
            console["master"] = 1.0
        elif cmd == "override" and msg.get("fixture"):
            fid = str(msg["fixture"])
            cur = dict(console["overrides"].get(fid, {}))
            for k in ("dim", "r", "g", "b", "pan", "tilt", "zoom"):
                if k in msg:
                    if msg[k] is None:
                        cur.pop(k, None)
                    else:
                        cur[k] = float(msg[k])
            if cur:
                console["overrides"][fid] = cur
            else:
                console["overrides"].pop(fid, None)
        elif cmd == "clear_override":
            fid = msg.get("fixture")
            if fid:
                console["overrides"].pop(str(fid), None)
            else:
                console["overrides"].clear()

    feed.on_message = on_ws_message

    async with serve(feed.handler, "127.0.0.1", ws_port):
        clock.begin()
        last_phrase = -1
        next_tick = time.monotonic()
        try:
            while True:
                # Check if a newly uploaded/selected track is ready to swap in
                try:
                    new_path, new_a, new_plan, new_engine = switch_q.get_nowait()
                    clock.stop()
                    current_path = new_path
                    a, plan, engine = new_a, new_plan, new_engine
                    bands = [a.band_norm(k) for k in a.bands_db]
                    title = feedlib.track_title(new_path)
                    feed.set_hello(
                        feedlib.hello(a, plan, rig, real, title=title, director=director, countdown=engine.surprise)
                    )
                    clock = AudioClock(str(new_path), 0.0) if audio else WallClock(0.0)
                    clock.begin()
                    last_phrase = -1
                    next_tick = time.monotonic()
                    tracks_api.set_status(False, new_path.name, None, str(new_path))
                    print(f"Switched live to: {title} ({a.bpm:.1f} BPM)", flush=True)
                except queue.Empty:
                    pass

                next_tick += period  # absolute schedule: sleep jitter doesn't accumulate
                if time.monotonic() - next_tick > period:  # fell behind: skip the missed frames, no burst
                    next_tick = time.monotonic()
                t = clock.now() + (0.0 if clock.paused else lead)  # the lights a little ahead, so they show on the beat
                if t >= a.duration or clock.finished.is_set():
                    # Keep serving the web console & uploaded tracks by looping back cleanly
                    if clock.finished.is_set():
                        clock.stop()
                        clock = AudioClock(str(current_path), 0.0) if audio else WallClock(0.0)
                        clock.begin()
                    else:
                        clock.seek(0.0)
                    t = 0.0
                    last_phrase = -1
                i, states = engine.render(t)
                if console["overrides"]:
                    for eid, s in states.items():
                        ov = console["overrides"].get(eid) or console["overrides"].get(eid.split("#")[0])
                        if not ov:
                            continue
                        if "dim" in ov:
                            s.dimmer = max(0.0, min(1.0, ov["dim"]))
                            s.gate = 1.0
                        if "r" in ov:
                            s.r = max(0.0, min(1.0, ov["r"]))
                        if "g" in ov:
                            s.g = max(0.0, min(1.0, ov["g"]))
                        if "b" in ov:
                            s.b = max(0.0, min(1.0, ov["b"]))
                        if "pan" in ov:
                            s.pan = max(0.0, min(1.0, ov["pan"]))
                        if "tilt" in ov:
                            s.tilt = max(0.0, min(1.0, ov["tilt"]))
                        if "zoom" in ov:
                            s.zoom = max(0.0, min(1.0, ov["zoom"]))
                scale = 0.0 if console["blackout"] else console["master"]
                if scale < 0.999:
                    for s in states.values():
                        s.dimmer *= scale
                        s.white *= scale
                if i != last_phrase:
                    d = plan[i]
                    print(
                        f"  {int(t // 60)}:{int(t % 60):02d}  {d.section:<9} {d.summary()} "
                        f"int={d.intensity} [{d.source}]"
                    )
                    last_phrase = i
                if sender:
                    sender.send(engine.dmx(states))
                if feed.watched:
                    beat, phase, _ = engine.beat_info(t)
                    guard = feedlib.guard_notes(engine)
                    status = {
                        "t": round(t, 3),
                        "phrase": i,
                        "beat": beat,
                        "bp": round(beat + phase, 3),
                        "paused": clock.paused,
                        "blackout": console["blackout"],
                        "master": round(console["master"], 3),
                        **({"palette_override": console["palette"]} if console["palette"] else {}),
                        **({"overrides": list(console["overrides"].keys())} if console["overrides"] else {}),
                        **({"guard": guard} if guard else {}),
                        **({"ai_key": aikey.problem()} if aikey.problem() else {}),
                    }

                    def fixtures(t=t, states=states):
                        f = min(int(t * a.fps), len(bands[0]) - 1)
                        lasers = engine.laser_beams(states, t) if engine.lasers else None
                        return {"bands": [round(float(b[f]), 3) for b in bands], **feed.fixture_fields(states, lasers)}

                    feed.send(status, fixtures, states)
                await asyncio.sleep(max(0.0, next_tick - time.monotonic()))
        finally:
            tracks_api.set_switch_handler(None)
            clock.stop()
            if sender:
                sender.blackout(universes)
                sender.close()
            httpd.shutdown()
            print("Stopped" + (" (DMX blacked out)" if sender else ""))
