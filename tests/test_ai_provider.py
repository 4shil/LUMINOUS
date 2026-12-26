"""Tests for custom OpenAI-compatible provider endpoint, keyless mode, model selection, and connection testing."""

from __future__ import annotations

import http.server
import json
import threading

from amadeus import aikey
from amadeus.web import rig as web_rig


class _MockProvider(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/v1/models":
            self.send_response(404)
            self.end_headers()
            return
        auth = self.headers.get("Authorization", "")
        if auth in ("Bearer good-key", ""):
            body = json.dumps({"data": [{"id": "gpt-4o-mini"}, {"id": "custom-model"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif auth == "Bearer quota-key":
            self.send_response(429)
            self.end_headers()
        else:
            self.send_response(401)
            self.end_headers()

    def log_message(self, *args):
        pass


def _start_mock():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _MockProvider)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    port = srv.server_address[1]
    return srv, f"http://127.0.0.1:{port}/v1"


def test_base_url_and_model_helpers(monkeypatch):
    monkeypatch.delenv("OPENAI_BASE_URL", raising=False)
    monkeypatch.delenv("OPENAI_MODEL", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    assert aikey.base_url() == aikey.DEFAULT_BASE_URL
    assert aikey.missing() is True
    assert aikey.selected_model("gpt-4o-mini") == "gpt-4o-mini"

    monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:11434/v1///")
    monkeypatch.setenv("OPENAI_MODEL", "llama3.2")
    assert aikey.base_url() == "http://localhost:11434/v1"
    assert aikey.has_custom_endpoint() is True
    assert aikey.missing() is False  # keyless custom endpoint is valid
    assert aikey.selected_model("gpt-4o-mini") == "llama3.2"


def test_connection_keyed_and_keyless():
    srv, url = _start_mock()
    try:
        ok = aikey.test_connection(api_key="good-key", endpoint=url)
        assert ok["ok"] is True
        assert ok["status"] == 200
        assert ok["models_count"] == 2
        assert ok["models"] == ["gpt-4o-mini", "custom-model"]

        keyless = aikey.test_connection(api_key="", endpoint=url)
        assert keyless["ok"] is True
        assert keyless["status"] == 200
        assert keyless["models"] == ["gpt-4o-mini", "custom-model"]

        bad = aikey.test_connection(api_key="wrong-key", endpoint=url)
        assert bad["ok"] is False
        assert bad["status"] == 401

        quota = aikey.test_connection(api_key="quota-key", endpoint=url)
        assert quota["ok"] is True
        assert quota["status"] == 429
    finally:
        srv.shutdown()


def test_web_route_registered():
    assert "/api/ai-key/test" in web_rig.POST
    srv, url = _start_mock()
    try:
        class _Req:
            def body(self):
                return {"base_url": url}

        res = web_rig.test_ai_key(_Req())
        assert res["ok"] is True
        assert res["models"] == ["gpt-4o-mini", "custom-model"]
    finally:
        srv.shutdown()
