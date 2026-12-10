"""HTTPS fixture for the built Xerogram page and real Flask routes."""
import logging
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image
from flask import jsonify, send_from_directory
from werkzeug.serving import make_server

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from api import xerogram as service

os.environ["XEROGRAM_SECRET"] = "test-only-key" * 5
os.environ["API_BASE_URL"] = "https://account.example.workers.dev"

def site_session(url, headers, **kwargs):
    assert url == "https://account.example.workers.dev/api/account/session"
    assert headers["Cookie"] == service.SITE_COOKIE + "=" + "a" * 64
    return SimpleNamespace(status_code=200, json=lambda: {"user": {"id": "test"}})

def login(client, username, password, verification_code):
    assert password == "fixture-only"
    if username == "sample_2fa":
        if not verification_code:
            client.uuid = "fixture-verification-device"
        assert client.uuid == "fixture-verification-device"
        if verification_code != "123456":
            raise service.ig.TwoFactorRequired("Fixture verification")
    else:
        assert username == "sample" and not verification_code
    client.authorization_data = {"ds_user_id": "33"}
    return True

def feed(client, reason, max_id):
    assert client.user_id == 33
    return {"feed_items": [{"media": {
        "id": "77_33", "pk": "77", "code": "sample", "taken_at": 1720000000, "media_type": 1,
        "user": {"pk": "33", "username": "sample"}, "caption": {"text": "Real API fixture item"},
    }}]}

def upload_photo(client, path, caption):
    assert client.user_id == 33
    assert caption == "Integration test photo"
    with Image.open(path) as image:
        assert image.format == "JPEG" and image.mode == "RGB" and image.size == (3, 2)
    return {"id": "78_33", "pk": "78", "caption_text": caption, "user": {"pk": "33", "username": "sample_2fa"}}

def stories(client):
    assert client.user_id == 33
    return {"tray": []}

@service.app.get("/api/account/<path:route>")
def account(route):
    return jsonify(user={"id": "test", "username": "test", "termsAccepted": True},
                   history=[], accepted=True, version=0)

@service.app.get("/")
@service.app.get("/<path:route>")
def frontend(route=""):
    dist = root / "dist"
    candidate = dist / route
    return send_from_directory(dist, route if candidate.is_file() else "index.html")

with patch.object(service.requests, "get", side_effect=site_session), \
     patch.object(service.XerogramClient, "login", login), \
     patch.object(service.XerogramClient, "get_timeline_feed", feed), \
     patch.object(service.XerogramClient, "get_reels_tray_feed", stories), \
     patch.object(service.XerogramClient, "photo_upload", upload_photo), \
     patch.object(service.XerogramClient, "logout", lambda client: True):
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    with make_server("127.0.0.1", 0, service.app, ssl_context="adhoc") as server:
        print(f"XEROGRAM_FIXTURE_PORT={server.server_port}", flush=True)
        server.serve_forever()
