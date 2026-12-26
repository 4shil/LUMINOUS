"""Whether OpenAI still takes the key. A key that expired, or ran out of credit, never stops a show (the rules take
over), so without this nobody would know: the refusal is kept here and the apps show `problem()` as a warning.
Credit can be added while the engine runs, with the same key: a refusal is tried again after RETRY_S, and the first
answer OpenAI gives clears it."""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request

DEFAULT_BASE_URL = "https://api.openai.com/v1"

REJECTED = (
    "OpenAI no longer accepts your API key: it expired, was revoked or is wrong. Tracks without an AI plan get the "
    "rule-based show. Enter a new key in Settings › Director."
)
NO_CREDIT = (
    "Your OpenAI API key is out of credit. Tracks without an AI plan get the rule-based show. Add credit at OpenAI, "
    "or enter another key in Settings › Director."
)

NO_KEY = (
    "This set's decision model is OpenAI, but there is no API key on this computer: the rule-based director lights "
    "the tracks. Enter a key, or choose the rule-based director, in Settings › Director."
)

RETRY_S = 120.0  # a refused key is asked again this much later: credit added, or the key fixed at OpenAI
CREDIT_WORDS = ("quota", "credit", "billing")

_problem: str | None = None
_refused_at = 0.0  # time.monotonic() of the last refusal
_checked = False


def classify(e: BaseException) -> str | None:
    """The warning for this error from OpenAI, None when it says nothing about the key (a timeout, an outage)."""
    status = getattr(e, "status_code", None)
    if status == 401:
        return REJECTED
    if status == 402:
        return NO_CREDIT
    if status in (400, 403, 429):  # out of credit, whichever way an endpoint words it; a plain rate limit isn't
        said = " ".join(str(getattr(e, k, None) or "") for k in ("code", "type", "message")).lower()
        if any(w in said for w in CREDIT_WORDS):
            return NO_CREDIT
    return None


def note(e: BaseException) -> bool:
    """Keep what this error says about the key. True if it was about the key."""
    global _problem, _refused_at
    found = classify(e)
    if found:
        _refused_at = time.monotonic()
        if found != _problem:
            _problem = found
            print(f"  ⚠ {found}", flush=True)
    return found is not None


def has_custom_endpoint() -> bool:
    """True when the user configured a custom OpenAI-compatible base URL (may run keyless)."""
    return bool(os.environ.get("OPENAI_BASE_URL", "").strip())


def missing() -> bool:
    """Is there no key AND no custom keyless endpoint configured?"""
    return not os.environ.get("OPENAI_API_KEY", "").strip() and not has_custom_endpoint()


def selected_model(default: str) -> str:
    """The configured model from OPENAI_MODEL, or `default`."""
    return os.environ.get("OPENAI_MODEL", "").strip() or default


def make_client(**kwargs):
    """Build an OpenAI client honoring OPENAI_BASE_URL and allowing keyless custom endpoints."""
    from openai import OpenAI

    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if has_custom_endpoint():
        return OpenAI(base_url=base_url(), api_key=key or "not-needed", **kwargs)
    return OpenAI(**kwargs)


def note_missing():
    """OpenAI is chosen, without a key: the apps say so (once in the log), and the rules light the tracks."""
    global _problem
    if _problem != NO_KEY:
        _problem = NO_KEY
        print(f"  ⚠ {NO_KEY}", flush=True)


def not_needed():
    """Another decision model was chosen: no key isn't a problem any more."""
    global _problem
    if _problem == NO_KEY:
        _problem = None


def answered():
    """OpenAI answered: the key works (again), the warning goes."""
    global _problem
    if _problem is not None:
        _problem = None
        print("  ✓ OpenAI takes the key again: the AI plans the tracks", flush=True)


def may_ask() -> bool:
    """Ask OpenAI? Not without a key, nor while a refusal is fresh (not once more for every phrase); after RETRY_S
    once more."""
    if missing():
        return False
    return _problem in (None, NO_KEY) or time.monotonic() - _refused_at >= RETRY_S


def problem() -> str | None:
    return _problem


def stood_in(plan: list, director: str = "openai") -> bool:
    """Did the rules decide phrases of this model's plan? Only when the model failed to answer (the key refused,
    no network, an outage): such a plan is never kept, or played, as the model's."""
    model = director.split(":", 1)[0]  # "openai", "ollama:nimble" → "ollama"
    return any(not d.source.startswith(model) for d in plan)


def base_url(override: str | None = None) -> str:
    """The OpenAI-compatible provider base URL (trailing slash stripped)."""
    raw = (override if override is not None else os.environ.get("OPENAI_BASE_URL", "")).strip()
    return (raw or DEFAULT_BASE_URL).rstrip("/")


def test_connection(api_key: str | None = None, endpoint: str | None = None, timeout: float = 10.0) -> dict:
    """Test an OpenAI-compatible provider endpoint by calling GET <endpoint>/models.

    Works with or without an API key (for keyless local servers like Ollama, LM Studio, or vLLM).
    Returns ``{"ok", "status", "endpoint", "latency_ms", "models_count", "models", "error"}``.
    """
    ep = base_url(endpoint)
    key = (api_key if api_key is not None else os.environ.get("OPENAI_API_KEY", "")).strip()
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    url = f"{ep}/models"
    req = urllib.request.Request(url, method="GET", headers=headers)
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            body = json.loads(resp.read() or b"{}")
            ms = round((time.monotonic() - t0) * 1000)
            data = body.get("data") if isinstance(body, dict) else None
            models = [m["id"] for m in data if isinstance(m, dict) and isinstance(m.get("id"), str)][:200] if isinstance(data, list) else []
            count = len(data) if isinstance(data, list) else None
            return {"ok": True, "status": status, "endpoint": ep, "latency_ms": ms, "models_count": count,
                    "models": models, "error": None}
    except urllib.error.HTTPError as e:
        ms = round((time.monotonic() - t0) * 1000)
        if e.code == 401:
            msg = "Provider rejected this API key (401 Unauthorized)."
        elif e.code == 429:
            return {"ok": True, "status": 429, "endpoint": ep, "latency_ms": ms, "models_count": None,
                    "models": [], "error": "Key accepted, but quota or rate limit is reached (429)."}
        else:
            msg = f"Provider answered HTTP {e.code}."
        return {"ok": False, "status": e.code, "endpoint": ep, "latency_ms": ms, "models_count": None,
                "models": [], "error": msg}
    except Exception as e:  # noqa: BLE001
        ms = round((time.monotonic() - t0) * 1000)
        return {"ok": False, "status": None, "endpoint": ep, "latency_ms": ms, "models_count": None,
                "models": [], "error": f"Could not reach {ep}: {e}"}


def check() -> str | None:
    """Ask the configured provider once per process whether it answers (lists the models, nothing more)."""
    global _checked
    if not _checked and _problem is None and not missing():
        try:
            make_client(timeout=10, max_retries=0).models.list()
            _checked = True
        except Exception as e:  # noqa: BLE001 - only what it says about the key counts
            _checked = note(e)
    return _problem
