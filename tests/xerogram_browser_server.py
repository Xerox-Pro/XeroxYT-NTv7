"""HTTPS fixture for the built Xerogram page and real Flask routes."""
import logging
import os
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image
from flask import Response, jsonify, send_from_directory
from werkzeug.serving import make_server
from instagrapi.extractors import extract_direct_message, extract_direct_thread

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
        assert username in ("sample", "other") and not verification_code
    client.authorization_data = {"ds_user_id": "99" if username == "other" else "33"}
    return True

def feed(client, reason, max_id):
    if client.user_id == 99:
        return {"feed_items": [{"media": {
            "id": "79_99", "pk": "79", "code": "other", "taken_at": 1720000000, "media_type": 1,
            "user": {"pk": "99", "username": "other"}, "caption": {"text": "Other account fixture item"},
        }}]}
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

def upload_album(client, paths, caption, schedule_at):
    assert client.user_id == 33 and caption == "Scheduled mixed album"
    assert [path.suffix for path in paths] == [".jpg", ".mp4"]
    assert 3400 < schedule_at - time.time() < 3800
    with Image.open(paths[0]) as photo, Image.open(paths[1].with_suffix(".cover.jpg")) as cover:
        assert photo.format == cover.format == "JPEG"
    video = service.read_video_metadata(paths[1])
    assert (video.width, video.height) == (64, 48)
    # Scheduled media need not return the same fields as an already published post.
    return {"id": "80_33"}

def stories(client):
    assert client.user_id in (33, 99)
    return {"tray": []}

def profile(client, user_id):
    assert str(client.user_id) == user_id == "33"
    return {"pk": "33", "username": "sample"}

def profile_media(client, user_id, amount, end_cursor):
    assert str(client.user_id) == user_id == "33"
    return [], ""

notifications_seen = False

def news_inbox(client, mark_as_seen):
    global notifications_seen
    assert client.user_id == 33
    if mark_as_seen:
        notifications_seen = True
    entry = {"pk": "1", "args": {"text": "Fixture notification"}}
    return {"old_stories" if notifications_seen else "new_stories": [entry]}

seen_messages = set()

def received_message():
    return {"item_id": "7", "user_id": "22", "timestamp": 1720000000000000,
            "item_type": "text", "text": "Fixture incoming message"}

def thread_data():
    return {"thread_id": "44", "thread_v2_id": "44", "thread_title": "Fixture conversation",
            "items": [received_message()], "users": [{"pk": "22", "username": "sample_contact"}],
            "last_activity_at": 1720000000000000, "admin_user_ids": ["22"], "muted": False, "named": True,
            "canonical": True, "pending": False, "archived": False, "thread_type": "private",
            "folder": 0, "vc_muted": False, "is_group": True, "mentions_muted": False,
            "approval_required_for_new_members": False, "input_mode": 0, "read_state": 1}

def inbox(client, thread_message_limit, cursor):
    assert client.user_id == 33 and thread_message_limit == 1 and cursor is None
    return [extract_direct_thread(thread_data())], ""

def direct_request(client, endpoint, params):
    assert client.user_id == 33 and endpoint == "direct_v2/threads/44/"
    assert params["direction"] == "older"
    return {"thread": thread_data()}

def mark_seen(client, thread_id, message_id):
    assert client.user_id == 33
    seen_messages.add((thread_id, message_id))
    return True

def direct_message(client, thread_id, message_id, amount):
    assert client.user_id == 33 and (thread_id, message_id, amount) == (44, 7, 80)
    return extract_direct_message(received_message())

def send_reply(client, text, thread_ids, reply_to_message):
    assert client.user_id == 33 and thread_ids == [44]
    assert str(reply_to_message.id) == "7" and (44, 7) in seen_messages
    return extract_direct_message({"item_id": "8", "user_id": "33", "timestamp": 1720000001000000,
                                   "item_type": "text", "text": text})

@service.app.get("/api/account/<path:route>")
def account(route):
    return jsonify(user={"id": "test", "username": "test", "termsAccepted": True},
                   history=[], accepted=True, version=0)

worker_revision = 0

@service.app.get("/sw.js")
def service_worker():
    script = (root / "dist" / "sw.js").read_bytes()
    return Response(script + f"\n// fixture revision {worker_revision}\n".encode(), mimetype="application/javascript")

@service.app.post("/__fixture__/update-worker")
def update_worker():
    global worker_revision
    worker_revision += 1
    return jsonify(revision=worker_revision)

@service.app.get("/")
@service.app.get("/<path:route>")
def frontend(route=""):
    dist = root / "dist"
    candidate = dist / route
    return send_from_directory(dist, route if candidate.is_file() else "index.html")

with patch.object(service.requests, "get", side_effect=site_session), \
     patch.object(service.XerogramClient, "login", login), \
     patch.object(service.XerogramClient, "get_timeline_feed", feed), \
     patch.object(service.XerogramClient, "user_info_v1", profile), \
     patch.object(service.XerogramClient, "user_medias_paginated_v1", profile_media), \
     patch.object(service.XerogramClient, "news_inbox_v1", news_inbox), \
     patch.object(service.XerogramClient, "get_reels_tray_feed", stories), \
     patch.object(service.XerogramClient, "photo_upload", upload_photo), \
     patch.object(service.XerogramClient, "album_upload", upload_album), \
     patch.object(service.XerogramClient, "direct_threads_chunk", inbox), \
     patch.object(service.XerogramClient, "private_request", direct_request), \
     patch.object(service.XerogramClient, "direct_message_seen", mark_seen), \
     patch.object(service.XerogramClient, "direct_message", direct_message), \
     patch.object(service.XerogramClient, "direct_send", send_reply), \
     patch.object(service.XerogramClient, "logout", lambda client: True):
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    with make_server("127.0.0.1", 0, service.app, ssl_context="adhoc") as server:
        print(f"XEROGRAM_FIXTURE_PORT={server.server_port}", flush=True)
        server.serve_forever()
