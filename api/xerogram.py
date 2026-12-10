"""Same-origin Xerogram API. Never return Instagram settings or raw upstream errors."""
import base64
import hashlib
import hmac
import io
import json
import logging
import math
import os
import re
import time
import zlib
from collections import OrderedDict
from datetime import timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from urllib.parse import urlsplit

import requests
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import Flask, g, has_request_context, jsonify, request
from PIL import Image, ImageOps, UnidentifiedImageError
from instagrapi import Client, exceptions as ig
from instagrapi.extractors import extract_direct_thread, extract_media_v1, extract_story_v1
from instagrapi.types import StoryHashtag, StoryLink, StoryLocation, StoryMedia, StoryMention, StoryPoll, Usertag
from instagrapi.utils.video import read_video_metadata

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024
SLOTS = ("a", "b", "c")
PHOTO_OPS = ("upload_post", "upload_story", "send_photo", "change_avatar", "change_highlight_cover")
VIDEO_OPS = ("upload_video", "upload_reel", "upload_story_video", "send_video")
UPLOAD_OPS = PHOTO_OPS + VIDEO_OPS + ("send_voice", "upload_album")
TTL = 7 * 86400
SITE_COOKIE = "__Host-xy_session"
logger = logging.getLogger("xerogram.instagram")
logger.disabled = True
limits = OrderedDict()
limit_lock = Lock()


class Failure(Exception):
    def __init__(self, code, status, *, retry_after=60, retry_scope=None):
        self.code = code
        self.status = status
        self.retry_after = retry_after
        self.retry_scope = retry_scope


def rate(key, count, seconds):
    now = time.monotonic()
    with limit_lock:
        events = [event for event in limits.pop(key, []) if now - event < seconds]
        limits[key] = events
        if len(limits) > 4096:
            limits.popitem(last=False)
        if len(events) >= count:
            retry_after = max(1, math.ceil(seconds - (now - events[0])))
            raise Failure("RATE_LIMIT", 429, retry_after=retry_after, retry_scope=key[0])
        events.append(now)


def upstream_retry_delay(error):
    response = getattr(error, "response", None)
    if response is None:
        return 60
    value = response.headers.get("Retry-After", "").strip()
    if re.fullmatch(r"[0-9]{1,9}", value):
        return max(1, min(86400, int(value)))
    try:
        date = parsedate_to_datetime(value)
        if date.tzinfo is None:
            date = date.replace(tzinfo=timezone.utc)
        seconds = math.ceil(date.timestamp() - time.time())
    except (ValueError, OverflowError, OSError):
        return 60
    return max(1, min(86400, seconds))


def setting_key():
    value = os.environ.get("XEROGRAM_SECRET", "")
    if len(value) < 43:
        raise Failure("UNCONFIGURED", 503)
    return hmac.digest(value.encode(), b"xerogram-workspace/session/v1", "sha256")


def site_owner():
    session = request.cookies.get(SITE_COOKIE, "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", session):
        raise Failure("SITE_LOGIN", 401)
    rate(("site", session), 70, 60)
    origin = os.environ.get("API_BASE_URL") or os.environ.get("API_BASE_URL_1", "")
    url = urlsplit(origin if "://" in origin else "https://" + origin)
    if (url.scheme != "https" or not (url.hostname or "").endswith(".workers.dev")
            or url.username or url.password or url.path not in ("", "/")
            or url.query or url.fragment or url.port not in (443, None)):
        raise Failure("UNCONFIGURED", 503)
    headers = {"Cookie": SITE_COOKIE + "=" + session, "Origin": request.headers["Origin"]}
    if secret := os.environ.get("API_SHARED_SECRET"):
        headers["Authorization"] = "Bearer " + secret
    try:
        result = requests.get(f"https://{url.hostname}/api/account/session", headers=headers,
                              timeout=(3, 5), allow_redirects=False)
    except requests.RequestException as error:
        g.xerogram_error_type = type(error).__name__
        raise Failure("SITE_UNAVAILABLE", 503) from None
    g.xerogram_upstream_status = result.status_code
    if result.status_code in (401, 403):
        raise Failure("SITE_LOGIN", 401)
    if result.status_code != 200:
        raise Failure("SITE_UNAVAILABLE", 503)
    try:
        owner = str(result.json()["user"]["id"])
    except (ValueError, KeyError, TypeError):
        raise Failure("SITE_UNAVAILABLE", 503) from None
    return owner, hashlib.sha256(session.encode()).hexdigest()


def b64(value):
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def cookie_name(slot):
    return "__Secure-xerogram-" + slot


def seal(key, binding, record, ttl):
    iv = os.urandom(12)
    payload = json.dumps({**record, "expires": int(time.time()) + ttl}, separators=(",", ":"))
    cipher = AESGCM(key).encrypt(iv, zlib.compress(payload.encode()), binding)
    return b64(iv + cipher)


def load(key, binding, slot):
    token = request.cookies.get(cookie_name(slot), "")
    if not token or len(token) > 3800:
        return None
    try:
        raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        payload = AESGCM(key).decrypt(raw[:12], raw[12:], binding + slot.encode())
        record = json.loads(zlib.decompress(payload))
        return record if record["expires"] > time.time() else None
    except Exception:
        return None


def set_session(response, key, binding, slot, record=None, ttl=TTL):
    value = seal(key, binding + slot.encode(), record, ttl) if record is not None else ""
    if len(value) > 3650:
        raise Failure("SESSION_SIZE", 502)
    response.set_cookie(cookie_name(slot), value, max_age=ttl if record is not None else 0,
                        path="/api/xerogram", secure=True, httponly=True, samesite="Strict")
    return response


LOGIN_ENDPOINTS = {
    "com.bloks.www.bloks.caa.login.process_client_data_and_redirect": "caa_prepare",
    "com.bloks.www.caa.login.oauth.token.fetch.async": "caa_oauth",
    "com.bloks.www.bloks.caa.login.async.send_login_request": "caa_credentials",
    "com.bloks.www.ap.two_step_verification.entrypoint_async": "profile_entry",
    "com.bloks.www.ap.two_step_verification.code_entry": "profile_code_entry",
    "com.bloks.www.ap.two_step_verification.code_entry_async": "profile_code_submit",
    "com.bloks.www.two_step_verification.entrypoint": "two_factor_entry",
    "com.bloks.www.two_step_verification.method_picker": "two_factor_methods",
    "com.bloks.www.two_step_verification.method_picker.navigation.async": "two_factor_select",
    "com.bloks.www.two_step_verification.verify_code.async": "two_factor_submit",
    "accounts/login": "legacy_credentials",
    "accounts/two_factor_login": "legacy_code_submit",
}


def http_status(response):
    status = getattr(response, "status_code", None)
    return status if type(status) is int and 100 <= status <= 599 else "-"


class XerogramClient(Client):
    def video_rupload(self, path, thumbnail=None, to_album=False, to_story=False, to_direct=False):
        if to_album and thumbnail is None:
            cover = path.with_suffix(".cover.jpg")
            if cover.is_file():
                thumbnail = cover
        return super().video_rupload(path, thumbnail, to_album, to_story, to_direct)

    def private_request(self, endpoint, *args, **kwargs):
        trail = g.get("xerogram_login_trail") if has_request_context() else None
        path = endpoint.strip("/")
        label = LOGIN_ENDPOINTS.get(path.rsplit("/", 1)[-1] if path.startswith("bloks/") else path)
        if trail is None or label is None:
            return super().private_request(endpoint, *args, **kwargs)
        previous = self.last_response
        try:
            return super().private_request(endpoint, *args, **kwargs)
        finally:
            if len(trail) < 24:
                response = self.last_response if self.last_response is not previous else None
                trail.append(f"{label}:{http_status(response)}")

    def bloks_caa_login(self, *args, **kwargs):
        outcome = super().bloks_caa_login(*args, **kwargs)
        outcomes = g.get("xerogram_caa_outcomes") if has_request_context() else None
        if outcomes is not None and len(outcomes) < 3:
            outcomes.append(outcome)
        return outcome



def require_login_code(_username, _choice):
    # A web request cannot read a verification code from the server console.
    if has_request_context() and g.get("xerogram_login_trail") is not None:
        g.xerogram_profile_code_requested = True
    raise ig.TwoFactorRequired("Instagram requested a profile verification code")


def client(settings=None):
    # Match the working local API's default app profile and login flow.
    # The web service handles verification explicitly and silences upstream logs.
    instance = XerogramClient(settings=settings, logger=logger, with_challenge_flow=False)
    instance.challenge_code_handler = require_login_code
    instance.private.trust_env = False
    instance.public.trust_env = False
    return instance


def field(body, key, limit, pattern=None, optional=False):
    value = body.get(key, "")
    if (not isinstance(value, str) or len(value) > limit or (not optional and not value.strip())
            or (value and pattern and not re.fullmatch(pattern, value))):
        raise Failure("INPUT", 400)
    return value


def ident(body, key="id"):
    return field(body, key, 100, r"[0-9]+(?:_[0-9]+)?")


def as_dict(item):
    return item if isinstance(item, dict) else item.model_dump(mode="json")


def media_url(value):
    if not value:
        return None
    try:
        url = urlsplit(str(value))
        if (url.scheme == "https" and not url.username and not url.password
                and url.port in (None, 443) and (url.hostname or "").endswith((".cdninstagram.com", ".fbcdn.net"))):
            return url.geturl()
    except ValueError:
        pass
    return None


def external_link(value):
    if not isinstance(value, str) or not value or any(ch.isspace() for ch in value) or chr(92) in value:
        return None
    try:
        url = urlsplit(value)
        if url.scheme in ("http", "https") and url.hostname and not url.username and not url.password:
            return value
    except ValueError:
        pass
    return None


def person(item):
    item = as_dict(item)
    return {"id": str(item.get("pk") or item.get("id") or ""), "username": item.get("username"),
            "name": item.get("full_name"), "avatar": media_url(item.get("profile_pic_url")),
            "bio": item.get("biography"), "followers": item.get("follower_count"),
            "following": item.get("following_count"), "private": item.get("is_private")}


def media(item):
    item = as_dict(item)
    locations = [item.get("location"), *(entry.get("location") for entry in item.get("locations") or [])]
    place = next(({"id": str(location["pk"]), "title": location["name"]} for location in locations
                  if isinstance(location, dict) and location.get("pk") and location.get("name")), None)
    tagged_people = {}
    resources = item.get("resources") or []
    for entry in [item, *resources]:
        for tag in (entry.get("usertags") or []) + (entry.get("mentions") or []):
            if isinstance(tag, dict) and tag.get("user"):
                tagged = person(tag["user"])
                if tagged["id"] and tagged["username"]:
                    tagged_people.setdefault(tagged["id"], tagged)
    links = {
        url for link in item.get("links") or []
        if isinstance(link, dict) and (url := external_link(link.get("webUri")))
    }
    hashtags = {
        name for tag in item.get("hashtags") or []
        if isinstance(tag, dict) and isinstance(tag.get("hashtag"), dict)
        and isinstance(name := tag["hashtag"].get("name"), str) and 0 < len(name) <= 100
    }
    polls = []
    for poll in item.get("polls") or []:
        poll = as_dict(poll)
        poll_id = poll.get("id")
        question = poll.get("question")
        choices = poll.get("options")
        if (isinstance(poll_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,100}", poll_id)
                and isinstance(question, str) and isinstance(choices, list) and 2 <= len(choices) <= 10
                and all(isinstance(choice, str) and choice.strip() for choice in choices)):
            polls.append({"id": poll_id, "question": question, "choices": choices,
                          "canVote": bool(poll.get("viewer_can_vote")) and not poll.get("finished")})
    shared_posts = list(dict.fromkeys(
        str(post["media_pk"]) for post in item.get("medias") or []
        if isinstance(post, dict) and re.fullmatch(r"[1-9][0-9]{0,29}", str(post.get("media_pk")))
    ))
    attribution = item.get("clips_music_attribution_info") or {}
    metadata = item.get("clips_metadata") or {}
    music_info = metadata.get("music_info")
    asset = music_info.get("music_asset_info") if isinstance(music_info, dict) else None
    if not isinstance(asset, dict):
        asset = {}
    title = attribution.get("song_name") or asset.get("title")
    artist = attribution.get("artist_name") or asset.get("display_artist")
    original = attribution.get("uses_original_audio") is True or metadata.get("audio_type") == "original_sounds"
    music = None
    if isinstance(title, str) and title.strip():
        music = {"title": title.strip(), "artist": artist.strip() if isinstance(artist, str) else "", "original": original}
    elif original:
        music = {"original": True}
    if music is not None:
        sound = metadata.get("original_sound_info")
        original_id = sound.get("audio_asset_id") if isinstance(sound, dict) else None
        track_id = asset.get("audio_asset_id") or original_id or asset.get("audio_cluster_id") or attribution.get("audio_id")
        if re.fullmatch(r"[1-9][0-9]{0,29}", str(track_id)):
            music["id"] = str(track_id)
    code = item.get("code")
    if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,24}", code):
        code = None
    published_at = item.get("taken_at")
    return {"place": place, "code": code, "music": music,
            "publishedAt": published_at if isinstance(published_at, str) else None, "taggedPeople": list(tagged_people.values()), "storyLinks": sorted(links),
            "storyHashtags": sorted(hashtags), "storyPolls": polls, "storySharedPosts": shared_posts, "id": str(item.get("id") or item.get("pk")), "pk": str(item.get("pk") or ""),
            "caption": item.get("caption_text"), "user": person(item["user"]) if item.get("user") else None,
            "image": media_url(item.get("thumbnail_url")), "video": media_url(item.get("video_url")),
            "items": [{"image": media_url(x.get("thumbnail_url")), "video": media_url(x.get("video_url"))}
                      for x in resources],
            "likes": item.get("like_count"), "liked": item.get("has_liked"), "saved": item.get("viewer_has_saved"),
            "expires": item.get("expiring_at"), "product": item.get("product_type")}


def feed_media(rows):
    posts = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        raw = row.get("media_or_ad") or row.get("media") or row
        if not isinstance(raw, dict) or not raw.get("id") or not isinstance(raw.get("user"), dict) or raw.get("ad_id"):
            continue
        try:
            posts.append(media(extract_media_v1(raw)))
        except (ValueError, KeyError, TypeError, AssertionError):
            continue
    return posts


def message(item):
    shared = item.media_share or item.clip
    info = as_dict(item.media) if item.media else {}
    link = item.link
    url = external_link(link.link_context.link_url) if link else None
    result = {"id": str(item.id), "user": str(item.user_id),
            "text": item.text or (link.text if link else None), "type": item.item_type,
            "link": {"url": url, "title": link.link_context.link_title} if url else None,
            "date": item.timestamp.isoformat(), "reply": str(item.reply.id) if item.reply else None,
            "image": media_url(info.get("thumbnail_url")),
            "video": media_url(info.get("video_url")),
            "audio": media_url(info.get("audio_url")),
            "shared": media(shared) if shared else None,
            "reactions": [{"user": str(reaction.sender_id), "emoji": reaction.emoji}
                          for reaction in item.reactions.emojis] if item.reactions else []}
    result["revision"] = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()[:24]
    return result


def page(items, cursor=None):
    return {"items": items, "cursor": cursor or ""}


def highlight_cover_url(item):
    cover = item.cover_media or {}
    for key in ("cropped_image_version", "full_image_version"):
        image = cover.get(key)
        if isinstance(image, dict):
            url = media_url(image.get("url"))
            if url:
                return url
    return None


def story_upload_options(cl, body):
    value = field(body, "link", 2048, optional=True)
    username = field(body, "mention", 31, r"@?[A-Za-z0-9_.]{1,30}", optional=True).removeprefix("@")
    hashtag = field(body, "hashtag", 100, r"#?\w{1,99}", optional=True).removeprefix("#")
    options = {}
    if value:
        url = external_link(value)
        if not url:
            raise Failure("STORY_LINK_INPUT", 400)
        try:
            options["links"] = [StoryLink(webUri=url)]
        except ValueError:
            raise Failure("STORY_LINK_INPUT", 400) from None
    if hashtag:
        tag = cl.hashtag_info_v1(hashtag)
        options["hashtags"] = [StoryHashtag(hashtag=tag, x=0.5, y=0.68, width=0.45, height=0.1, rotation=0)]
    if username:
        user = cl.user_info_by_username_v1(username)
        options["mentions"] = [StoryMention(user=as_dict(user), x=0.5, y=0.82, width=0.45, height=0.1, rotation=0)]
    shortcode = field(body, "sharedPostCode", 24, r"[A-Za-z0-9_-]+", optional=True)
    question = field(body, "pollQuestion", 80, optional=True).strip()
    choices = [field(body, key, 40, optional=True).strip() for key in ("pollFirst", "pollSecond")]
    if question or any(choices):
        if not question or not all(choices) or choices[0].casefold() == choices[1].casefold():
            raise Failure("STORY_POLL_INPUT", 400)
        options["polls"] = [StoryPoll(question=question, options=choices, x=0.5, y=0.55 if shortcode else 0.4,
                                     width=0.75, height=0.16 if shortcode else 0.22)]
    location = upload_location(cl, body).get("location")
    if location is not None:
        options["locations"] = [StoryLocation(location=location, x=0.5, y=0.16, width=0.45,
                                             height=0.1, rotation=0)]
    if shortcode:
        post = cl.media_info(str(cl.media_pk_from_code(shortcode)))
        options["medias"] = [StoryMedia(media_pk=int(post.pk), user_id=int(post.user.pk),
                                       media_code=post.code, product_type=post.product_type,
                                       y=0.34, width=0.62, height=0.22)]
    return options


def upload_location(cl, body):
    location_id = field(body, "location", 100, r"[1-9][0-9]*", optional=True)
    return {"location": cl.location_info_v1(int(location_id))} if location_id else {}


def upload_usertag(cl, body):
    username = field(body, "taggedUsername", 31, r"@?[A-Za-z0-9_.]{1,30}", optional=True).removeprefix("@")
    if not username:
        return {}
    user = cl.user_info_by_username_v1(username)
    return {"usertags": [Usertag(user=as_dict(user), x=0.5, y=0.5)]}


def scheduled_post_options(body):
    value = field(body, "scheduleAt", 11, r"[1-9][0-9]*", optional=True)
    if not value:
        return {}
    timestamp = int(value)
    if timestamp <= time.time():
        raise Failure("SCHEDULE_INPUT", 400)
    return {"schedule_at": timestamp}


def write_photo(path, photo):
    if not isinstance(photo, str) or len(photo) > 4_000_000:
        raise Failure("INPUT", 400)
    try:
        with Image.open(io.BytesIO(base64.b64decode(photo, validate=True)), formats=("JPEG", "PNG", "WEBP")) as image:
            if image.width * image.height > 16_000_000 or getattr(image, "is_animated", False):
                raise Failure("INPUT", 400)
            clean = ImageOps.exif_transpose(image).convert("RGB")
            clean.thumbnail((1800, 1800))
            clean.save(path, "JPEG", quality=87)
    except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise Failure("INPUT", 400) from None


def upload_photo(cl, op, body):
    photos = body.get("photos")
    max_count = 6 if op == "upload_post" else 1
    if not isinstance(photos, list) or not 1 <= len(photos) <= max_count:
        raise Failure("INPUT", 400)
    with TemporaryDirectory(prefix="xerogram-") as directory:
        paths = []
        for index, photo in enumerate(photos):
            path = Path(directory) / f"{index}.jpg"
            write_photo(path, photo)
            paths.append(path)
        if op == "change_highlight_cover":
            item = cl.highlight_change_cover(field(body, "id", 100, r"[0-9]+"), paths[0])
            return {"ok": bool(item.pk)}
        if op == "change_avatar":
            return {"user": person(cl.account_change_picture(paths[0]))}
        if op == "send_photo":
            return message(cl.direct_send_photo(paths[0], thread_ids=[int(ident(body))]))
        caption = field(body, "text", 2200, optional=True)
        if op == "upload_story":
            resize_mode = field(body, "resizeMode", 4, r"fill|fit", optional=True)
            options = story_upload_options(cl, body)
            if resize_mode:
                options["resize_mode"] = resize_mode
            return media(cl.photo_upload_to_story(paths[0], caption=caption, **options))
        schedule = scheduled_post_options(body)
        options = {**upload_location(cl, body), **upload_usertag(cl, body), **schedule}
        result = cl.photo_upload(paths[0], caption, **options) if len(paths) == 1 else cl.album_upload(paths, caption, **options)
        return {"scheduled": True} if schedule else media(result)


def write_video(path, encoded, cover=None, fields=None):
    try:
        source = base64.b64decode(encoded, validate=True)
        if not source[4:8] == b"ftyp" or len(source) > 2_700_000:
            raise ValueError("Invalid MP4")
        path.write_bytes(source)
        info = read_video_metadata(path)
        if not (0 < info.duration <= 60 and 1 <= info.width <= 1920 and 1 <= info.height <= 1920):
            raise ValueError("Unsupported MP4 dimensions")
        if cover is not None:
            data = base64.b64decode(field(fields, "cover", 350_000), validate=True)
            with Image.open(io.BytesIO(data), formats=("JPEG",)) as image:
                if image.width * image.height > 4_000_000:
                    raise ValueError("Oversized cover")
                image.convert("RGB").save(cover, "JPEG", quality=88)
    except (ValueError, OSError, Image.DecompressionBombError):
        raise Failure("VIDEO_INPUT", 400) from None


def upload_video(cl, op, body):
    encoded = field(body, "video", 3_600_000)
    with TemporaryDirectory(prefix="xerogram-video-") as directory:
        path = Path(directory) / "upload.mp4"
        cover = Path(directory) / "cover.jpg"
        if op == "send_video":
            write_video(path, encoded)
            return message(cl.direct_send_video(path, thread_ids=[int(ident(body))]))
        write_video(path, encoded, cover, body)
        caption = field(body, "text", 2200, optional=True)
        method = {"upload_video": cl.video_upload, "upload_reel": cl.clip_upload,
                  "upload_story_video": cl.video_upload_to_story}[op]
        schedule = scheduled_post_options(body) if op == "upload_video" else {}
        if op == "upload_story_video":
            options = story_upload_options(cl, body)
        else:
            options = {**upload_location(cl, body), **upload_usertag(cl, body), **schedule}
        result = method(path, caption, thumbnail=cover, **options)
        return {"scheduled": True} if schedule else media(result)


def upload_album(cl, body):
    items = body.get("items")
    if not isinstance(items, list) or not 2 <= len(items) <= 6:
        raise Failure("INPUT", 400)
    with TemporaryDirectory(prefix="xerogram-album-") as directory:
        paths = []
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                raise Failure("INPUT", 400)
            kind = field(item, "kind", 5, r"photo|video")
            if kind == "photo":
                path = Path(directory) / f"{index}.jpg"
                write_photo(path, item.get("data"))
            else:
                path = Path(directory) / f"{index}.mp4"
                write_video(path, field(item, "data", 3_600_000), path.with_suffix(".cover.jpg"), item)
            paths.append(path)
        caption = field(body, "text", 2200, optional=True)
        schedule = scheduled_post_options(body)
        options = {**upload_location(cl, body), **upload_usertag(cl, body), **schedule}
        result = cl.album_upload(paths, caption, **options)
        return {"scheduled": True} if schedule else media(result)


def dispatch(cl, op, body):
    if op == "upload_album":
        return upload_album(cl, body)
    if op == "send_voice":
        thread = int(field(body, "id", 100, r"[0-9]+"))
        try:
            source = base64.b64decode(field(body, "audio", 3_600_000), validate=True)
            if len(source) < 16 or source[4:8] != b"ftyp":
                raise ValueError("Invalid audio container")
        except ValueError:
            raise Failure("AUDIO_INPUT", 400) from None
        with TemporaryDirectory(prefix="xerogram-voice-") as directory:
            path = Path(directory) / "voice.m4a"
            path.write_bytes(source)
            return message(cl.direct_send_voice(path, thread_ids=[thread]))
    if op in VIDEO_OPS:
        return upload_video(cl, op, body)
    if op in PHOTO_OPS:
        return upload_photo(cl, op, body)
    cursor = field(body, "cursor", 2000, optional=True)
    if op == "feed":
        options = {}
        if cursor and "seenPosts" in body:
            ids = body["seenPosts"]
            if (not isinstance(ids, list) or len(ids) > 100
                    or any(not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,30}(?:_[0-9]{1,30})?", value) for value in ids)):
                raise Failure("INPUT", 400)
            options["seen_posts"] = list(dict.fromkeys(ids))
        data = cl.get_timeline_feed(reason="paginating" if cursor else "pull_to_refresh",
                                    max_id=cursor or None, **options)
        return page(feed_media(data.get("feed_items", [])), data.get("next_max_id"))
    if op == "reels":
        data = cl.private_request("clips/discover/", data=" ", params={"max_id": cursor} if cursor else {})
        return page(feed_media(data.get("items") or data.get("items_with_ads") or []),
                    (data.get("paging_info") or {}).get("max_id"))
    if op == "reel_audio":
        track_id = field(body, "id", 30, r"[1-9][0-9]*")
        result = cl.track_stream_info_by_id(track_id, max_id=cursor)
        paging = result.get("paging_info") or {}
        next_id = paging.get("max_id") or result.get("next_max_id")
        return page(feed_media(result.get("items") or result.get("clips") or []), next_id)
    if op == "search":
        query = field(body, "query", 100)
        if query.startswith("#"):
            tag = query[1:]
            if not tag.strip("# ").strip():
                raise Failure("INPUT", 400)
            tab = field(body, "tagTab", 6, r"recent|top|clips", optional=True) or "recent"
            items, next_id = cl.hashtag_medias_paginated(tag, amount=20, tab_key=tab, end_cursor=cursor or None)
            return page([media(item) for item in items], next_id)
        return page([person(row) for row in cl.search_users(query, count=20)])
    if op == "search_hashtags":
        query = field(body, "query", 100).strip().removeprefix("#").strip()
        if not query:
            raise Failure("INPUT", 400)
        matches = {}
        for item in cl.search_hashtags(query)[:30]:
            if isinstance(item.name, str) and 0 < len(item.name) <= 99:
                matches.setdefault(item.name.casefold(), {"id": str(item.id), "name": item.name,
                                                          "count": item.media_count})
        return page(list(matches.values()))
    if op == "search_places":
        results = cl.location_search_name(field(body, "query", 100))
        return page([{"id": str(item.pk), "title": item.name, "detail": item.city or item.address}
                     for item in results[:25] if item.pk])
    if op == "place":
        location_id = int(field(body, "id", 100, r"[0-9]+"))
        tab = field(body, "placeTab", 6, r"ranked|recent", optional=True) or "ranked"
        items, next_id = cl.location_medias_v1_chunk(location_id, max_amount=24, tab_key=tab, max_id=cursor)
        return page([media(item) for item in items], next_id)
    if op == "tagged":
        items, next_id = cl.usertag_medias_paginated_v1(ident(body), amount=18, end_cursor=cursor)
        return page([media(item) for item in items], next_id)
    if op == "related_profiles":
        target = field(body, "id", 100, r"[1-9][0-9]*")
        try:
            result = cl.user_suggested_profiles(target)
        except ig.InvalidTargetUser:
            return page([])
        profiles = {}
        for item in result.get("users") or []:
            user = person(item)
            if user["id"] and user["username"] and user["id"] not in (target, str(cl.user_id)):
                profiles.setdefault(user["id"], user)
        return page(list(profiles.values())[:30])
    if op == "suggestions":
        return page([person(row) for row in cl.fbsearch_suggested_profiles(str(cl.user_id))[:30]])
    if op in ("post", "post_by_shortcode"):
        media_id = ident(body) if op == "post" else cl.media_pk_from_code(field(body, "code", 24, r"[A-Za-z0-9_-]+"))
        return page([media(cl.media_info_v1(media_id))])
    if op == "profile":
        username = field(body, "username", 30, r"[A-Za-z0-9_.]+", optional=True)
        if username:
            info = as_dict(cl.user_info_by_username_v1(username))
            user = str(info["pk"])
        else:
            user = ident(body)
            info = as_dict(cl.user_info_v1(user))
        items, next_id = cl.user_medias_paginated_v1(user, amount=18, end_cursor=cursor)
        profile = person(info)
        links = []
        for item in info.get("bio_links") or []:
            link = as_dict(item)
            url = external_link(link.get("url"))
            if url:
                links.append({"id": link.get("link_id"), "url": url, "title": link.get("title")})
        fallback = external_link(info.get("external_url"))
        profile["links"] = links or ([{"url": fallback}] if fallback else [])
        if str(cl.user_id) != user and not cursor:
            relationship = cl.user_friendship_v1(user)
            if relationship:
                profile.update(follows=relationship.following, followRequested=relationship.outgoing_request,
                               blocked=relationship.blocking, closeFriend=relationship.is_bestie,
                               postsMuted=relationship.muting, storiesMuted=relationship.is_muting_reel)
        return {**page([media(row) for row in items], next_id), "user": profile}
    if op in ("followers", "following"):
        getter = cl.user_followers_v1_chunk if op == "followers" else cl.user_following_v1_chunk
        items, next_id = getter(ident(body), max_amount=30, max_id=cursor)
        return page([person(item) for item in items], next_id)
    if op == "profile_notifications":
        user_id = field(body, "id", 100, r"[1-9][0-9]*")
        kind = field(body, "kind", 7, r"posts|videos|reels|stories")
        enabled = body.get("enabled")
        if type(enabled) is not bool or user_id == str(cl.user_id):
            raise Failure("INPUT", 400)
        methods = {
            "posts": (cl.enable_posts_notifications, cl.disable_posts_notifications),
            "videos": (cl.enable_videos_notifications, cl.disable_videos_notifications),
            "reels": (cl.enable_reels_notifications, cl.disable_reels_notifications),
            "stories": (cl.enable_stories_notifications, cl.disable_stories_notifications),
        }
        enable, disable = methods[kind]
        return {"ok": bool((enable if enabled else disable)(user_id))}
    if op == "remove_follower":
        follower = field(body, "id", 100, r"[1-9][0-9]*")
        if follower == str(cl.user_id):
            raise Failure("INPUT", 400)
        return {"ok": bool(cl.user_remove_follower(follower))}
    if op in ("follow", "unfollow"):
        user = ident(body)
        ok = (cl.user_follow if op == "follow" else cl.user_unfollow)(user)
        relationship = cl.user_friendship_v1(user)
        if not relationship:
            return {"ok": bool(ok)}
        follows, requested = relationship.following, relationship.outgoing_request
        return {"ok": (follows or requested) == (op == "follow"),
                "follows": follows, "followRequested": requested}
    if op == "add_profile_link":
        url = external_link(field(body, "url", 2048))
        if not url:
            raise Failure("INPUT", 400)
        profile = as_dict(cl.user_info_v1(str(cl.user_id)))
        if profile.get("bio_links") or profile.get("external_url"):
            raise Failure("PROFILE_LINK_EXISTS", 409)
        result = cl.set_external_url(url)
        return {"ok": result.get("status") == "ok"}
    if op == "remove_profile_link":
        link_id = int(field(body, "id", 30, r"[0-9]+"))
        result = cl.remove_bio_links([link_id])
        return {"ok": result.get("status") == "ok"}
    if op == "account_info":
        account = cl.account_info()
        if str(account.pk) != str(cl.user_id):
            raise Failure("IG_SESSION", 401)
        return {"verified": bool(account.is_verified), "business": bool(account.is_business),
                "hasEmail": bool(account.email), "hasPhone": bool(account.phone_number)}
    if op == "edit_profile":
        return {"user": person(cl.account_edit(full_name=field(body, "name", 64),
                                               biography=field(body, "bio", 150, optional=True)))}
    if op == "user_reels":
        items, next_id = cl.user_clips_paginated_v1(ident(body), amount=18, end_cursor=cursor)
        return page([media(item) for item in items], next_id)
    if op == "post_likers":
        return page([person(item) for item in cl.media_likers(ident(body))[:60]])
    if op in ("collections", "collection_targets"):
        return page([{"id": item.id, "title": item.name, "count": item.media_count}
                     for item in cl.collections() if item.type == "MEDIA"])
    if op == "collection":
        items, next_id = cl.collection_medias_v1_chunk(ident(body), max_id=cursor)
        return page([media(item) for item in items], next_id)
    if op == "follow_requests":
        items, next_id = cl.user_follow_requests_chunk(max_amount=30, max_id=cursor)
        return page([person(item) for item in items], next_id)
    if op in ("approve_follow", "decline_follow"):
        user = ident(body)
        method = cl.user_follow_requests_approve if op == "approve_follow" else cl.user_follow_requests_decline
        return {"ok": bool(method([user]).get(user))}
    if op in ("block_user", "unblock_user"):
        method = cl.user_block if op == "block_user" else cl.user_unblock
        return {"ok": bool(method(ident(body)))}
    if op in ("account_private", "account_public"):
        method = cl.account_set_private if op == "account_private" else cl.account_set_public
        return {"ok": bool(method())}
    if op == "archived_posts":
        items, next_id = cl.archive_medias_paginated_v1(amount=24, end_cursor=cursor)
        return page([media(item) for item in items], next_id)
    if op in ("archive_post", "restore_post"):
        method = cl.media_archive if op == "archive_post" else cl.media_unarchive
        return {"ok": bool(method(ident(body)))}
    if op in ("saved", "liked"):
        collection = "liked" if op == "liked" else "all"
        items, next_id = cl.collection_medias_v1_chunk(collection, max_id=cursor)
        return page([media(item) for item in items], next_id)
    if op in ("mute_posts", "unmute_posts", "mute_stories", "unmute_stories"):
        actions = {"mute_posts": cl.mute_posts_from_follow, "unmute_posts": cl.unmute_posts_from_follow,
                   "mute_stories": cl.mute_stories_from_follow, "unmute_stories": cl.unmute_stories_from_follow}
        return {"ok": bool(actions[op](field(body, "id", 100, r"[0-9]+")))}
    if op in ("close_add", "close_remove"):
        method = cl.close_friend_add if op == "close_add" else cl.close_friend_remove
        return {"ok": bool(method(ident(body)))}
    if op in ("notifications", "mark_notifications_seen"):
        mark_seen = op == "mark_notifications_seen"
        data = cl.news_inbox_v1(mark_as_seen=mark_seen)
        rows = []
        groups = ((not mark_seen, data.get("new_stories")), (False, data.get("old_stories")))
        for unread, notifications in groups:
            for row in notifications or []:
                text = (row.get("args") or {}).get("text")
                if isinstance(text, str) and text:
                    rows.append({"id": str(row.get("pk") or f"notification-{len(rows)}"),
                                 "text": text, "unread": unread})
        return page(rows[:50])
    if op == "save_to_collection":
        collection_id = int(field(body, "collection", 100, r"[1-9][0-9]*"))
        return {"ok": bool(cl.media_save(ident(body), collection_pk=collection_id))}
    if op in ("like", "unlike", "save", "unsave", "delete_post"):
        methods = {"like": cl.media_like, "unlike": cl.media_unlike, "save": cl.media_save,
                   "unsave": cl.media_unsave, "delete_post": cl.media_delete}
        return {"ok": methods[op](ident(body))}
    if op in ("edit_post", "edit_post_location", "add_post_tag", "remove_post_tag"):
        media_id = ident(body)
        current = cl.media_info(media_id)
        usertags = current.usertags
        editing_tags = op in ("add_post_tag", "remove_post_tag")
        if editing_tags:
            if str(current.user.pk) != str(cl.user_id) or current.resources or current.product_type == "igtv":
                raise Failure("INPUT", 400)
            caption, location = current.caption_text or "", current.location
            if op == "add_post_tag":
                update = upload_usertag(cl, body).get("usertags")
                if not update:
                    raise Failure("INPUT", 400)
                tag, = update
                if not any(existing.user.pk == tag.user.pk for existing in usertags):
                    usertags = [*usertags, tag]
            else:
                user_id = field(body, "user", 100, r"[0-9]+")
                usertags = [tag for tag in usertags if str(tag.user.pk) != user_id]
        elif op == "edit_post_location":
            if "location" not in body:
                raise Failure("INPUT", 400)
            location = upload_location(cl, body).get("location")
            caption = current.caption_text or ""
        else:
            caption = field(body, "text", 2200, optional=True)
            location = current.location
        result = cl.media_edit(media_id, caption=caption, title=current.title or "",
                               usertags=usertags, location=location)
        response = {"ok": result.get("status") == "ok"}
        if editing_tags and response["ok"]:
            response["taggedPeople"] = [person(tag.user) for tag in usertags]
        return response
    if op in ("comments", "comment_replies"):
        media_id = ident(body)
        if op == "comment_replies":
            parent = field(body, "parent", 100, r"[0-9]+")
            comments, next_id = cl.media_comment_replies_chunk(media_id, parent, max_amount=24, min_id=cursor or None)
        else:
            comments, next_id = cl.media_comments_chunk(media_id, max_amount=24, min_id=cursor or None)
        return page([{"id": str(row.pk), "text": row.text, "user": person(row.user),
                      "liked": row.has_liked, "likes": row.like_count} for row in comments], next_id)
    if op == "comment":
        parent = field(body, "parent", 100, r"[0-9]+", optional=True)
        row = cl.media_comment(ident(body), field(body, "text", 2200), replied_to_comment_id=int(parent) if parent else None)
        return {"id": str(row.pk), "text": row.text, "user": person(row.user)}
    if op == "comment_likers":
        comment_id = field(body, "id", 100, r"[0-9]+")
        try:
            items, next_id = cl.comment_likers_gql_chunk(comment_id, end_cursor=cursor)
        except (ig.ClientForbiddenError, ig.ClientNotFoundError, ig.ClientLoginRequired):
            if cursor:
                raise
            items, next_id = [], ""
        if not items and not cursor:
            return page([person(item) for item in cl.comment_likers(comment_id)])
        return page([person(item) for item in items], next_id if items and next_id != cursor else "")
    if op in ("comment_like", "comment_unlike"):
        method = cl.comment_like if op == "comment_like" else cl.comment_unlike
        return {"ok": bool(method(int(field(body, "id", 100, r"[0-9]+"))))}
    if op in ("delete_comment", "pin_comment", "unpin_comment"):
        post_id, comment_id = ident(body), int(ident(body, "comment"))
        if op == "delete_comment":
            return {"ok": bool(cl.comment_bulk_delete(post_id, [comment_id]))}
        method = cl.comment_pin if op == "pin_comment" else cl.comment_unpin
        return {"ok": bool(method(post_id, comment_id))}
    if op in ("pin_post", "unpin_post"):
        method = cl.media_pin if op == "pin_post" else cl.media_unpin
        return {"ok": bool(method(ident(body).split("_", 1)[0]))}
    if op in ("inbox", "pending_inbox", "hidden_inbox", "share_post_targets"):
        if op == "pending_inbox":
            threads, next_id = cl.direct_pending_chunk(cursor=cursor or None)
        elif op == "hidden_inbox":
            threads, next_id = cl.direct_spam_chunk(cursor=cursor or None)
        else:
            threads, next_id = cl.direct_threads_chunk(thread_message_limit=1, cursor=cursor or None)
        return page([{"id": str(row.id), "title": row.thread_title, "group": row.is_group,
                      "date": row.last_activity_at.isoformat(), "unread": row.read_state == 1,
                      "person": person(row.users[0]) if len(row.users) == 1 else None,
                      "preview": row.messages[0].text if row.messages and not row.messages[0].is_shh_mode else None} for row in threads], next_id)
    if op == "search_messages":
        query = field(body, "query", 120)
        results = cl.direct_message_search(query)
        return page([
            {"id": str(item.id), "thread": str(thread.id), "title": thread.thread_title, "text": item.text}
            for item, thread in results
            if not thread.pending and not item.is_shh_mode and not item.visual_media and item.text
        ][:30])
    if op == "approve_chat":
        return {"ok": bool(cl.direct_pending_approve(int(field(body, "id", 100, r"[0-9]+"))))}
    if op in ("share_profile", "share_story"):
        thread_id = int(field(body, "thread", 100, r"[0-9]+"))
        target = field(body, "id", 100, r"[0-9]+") if op == "share_profile" else ident(body)
        method = cl.direct_profile_share if op == "share_profile" else cl.direct_story_share
        method(target, thread_ids=[thread_id])
        return {"ok": True}
    if op == "share_post":
        thread_id = int(field(body, "thread", 100, r"[0-9]+"))
        media_type = field(body, "type", 10, r"(photo|video)")
        return message(cl.direct_media_share(ident(body), thread_ids=[thread_id], media_type=media_type))
    if op == "thread_media":
        thread_id = int(field(body, "id", 100, r"[0-9]+"))
        items = [media(item) for item in cl.direct_media(thread_id, amount=20)]
        return page([item for item in items if item["image"] or item["video"]])
    if op == "thread":
        thread_id = ident(body)
        params = {"direction": "older", "limit": "20", "visual_message_return_type": "unseen"}
        if cursor:
            params["cursor"] = cursor
        raw = cl.private_request(f"direct_v2/threads/{thread_id}/", params=params)["thread"]
        thread = extract_direct_thread(raw)
        messages = [message(item) for item in thread.messages if not item.is_shh_mode and not item.visual_media]
        if body.get("seen") is True and not cursor and thread.messages:
            try:
                cl.direct_message_seen(int(thread_id), int(thread.messages[0].id))
            except ig.ClientError:
                pass
        known = body.get("known", {})
        if not isinstance(known, dict) or len(known) > 20:
            raise Failure("INPUT", 400)
        changed = [row for row in messages if row["revision"] != known.get(row["id"])]
        return {**page(changed, raw.get("oldest_cursor")), "order": [row["id"] for row in messages],
                "title": thread.thread_title, "group": thread.is_group, "messagesMuted": thread.muted, "callsMuted": thread.vc_muted,
                "users": [person(item) for item in thread.users],
                "admins": [str(user_id) for user_id in thread.admin_user_ids],
                "seen": {k: str(v.item_id) for k, v in thread.last_seen_at.items()}}
    if op == "move_request_to_hidden":
        thread_id = int(field(body, "id", 100, r"[0-9]+"))
        return {"ok": bool(cl.direct_thread_hide(thread_id, move_to_spam=True))}
    if op in ("mute_thread", "unmute_thread", "mute_calls", "unmute_calls", "mark_thread_unread", "hide_thread", "rename_thread"):
        thread_id = int(ident(body))
        methods = {
            "mute_thread": cl.direct_thread_mute, "unmute_thread": cl.direct_thread_unmute,
            "mute_calls": cl.direct_thread_mute_video_call, "unmute_calls": cl.direct_thread_unmute_video_call,
            "mark_thread_unread": cl.direct_thread_mark_unread, "hide_thread": cl.direct_thread_hide,
        }
        if op == "rename_thread":
            return {"ok": bool(cl.direct_thread_update_title(thread_id, field(body, "title", 64)))}
        return {"ok": bool(methods[op](thread_id))}
    if op == "send_to":
        user = int(ident(body))
        sent = cl.direct_send(field(body, "text", 2000), user_ids=[user])
        return {"id": str(sent.thread_id or ""), "message": message(sent)}
    if op == "send":
        thread_id = int(ident(body))
        reply_id = field(body, "reply", 100, r"[0-9]+", optional=True)
        reply = cl.direct_message(thread_id, int(reply_id), amount=80) if reply_id else None
        if reply_id and not reply:
            raise Failure("REPLY_UNAVAILABLE", 409)
        return message(cl.direct_send(field(body, "text", 2000), thread_ids=[thread_id], reply_to_message=reply))
    if op in ("unsend", "reaction", "remove_reaction"):
        ids = [int(field(body, key, 100, r"[0-9]+")) for key in ("id", "message")]
        if op == "unsend":
            return {"ok": bool(cl.direct_message_unsend(*ids))}
        emoji = field(body, "emoji", 8, optional=True) or "❤️"
        if emoji not in ("❤️", "👍", "😂", "😮", "😢", "🔥"):
            raise Failure("INPUT", 400)
        method = cl.direct_send_reaction if op == "reaction" else cl.direct_delete_reaction
        return {"ok": bool(method(*ids, emoji=emoji))}
    if op in ("start_chat", "add_thread_members"):
        users = body.get("users")
        minimum = 2 if op == "start_chat" else 1
        if not isinstance(users, list) or not minimum <= len(users) <= 8:
            raise Failure("INPUT", 400)
        ids = [int(field({"id": value}, "id", 100, r"[0-9]+")) for value in users]
        if len(set(ids)) != len(ids) or str(cl.user_id) in map(str, ids):
            raise Failure("INPUT", 400)
        if op == "add_thread_members":
            thread_id = int(field(body, "id", 100, r"[0-9]+"))
            return {"ok": bool(cl.direct_thread_add_users(thread_id, ids))}
        return {"id": str(cl.direct_thread_create(ids, title=field(body, "title", 64, optional=True)))}
    if op == "stories":
        tray = cl.get_reels_tray_feed().get("tray", [])
        return page([person(item["user"]) for item in tray[:60] if item.get("user")])
    if op == "archived_stories":
        days, next_id = cl.archive_story_days_paginated_v1(end_cursor=cursor, include_memories=False)
        items = []
        for start in range(0, len(days), 50):
            day_ids = [day.id for day in days[start:start + 50]]
            # Use the library's archive batch protocol for just the present page of days.
            data = cl.with_default_data({"reel_ids": day_ids, "reason": "on_tap",
                                         "source": "archive", "batch_size": len(day_ids)})
            result = cl.private_request("feed/reels_media_stream/", data=data)
            for reel in Client._archive_story_reels(result):
                items.extend(media(extract_story_v1(row)) for row in reel.get("items", []))
        return page(items, next_id)
    if op == "story_by_id":
        story_id = field(body, "id", 30, r"[0-9]+")
        username = field(body, "username", 30, r"[A-Za-z0-9_.]+")
        try:
            owner = cl.user_info_by_username_v1(username)
            story = cl.story_info_v1(f"{story_id}_{owner.pk}")
        except (ig.StoryNotFound, ig.UserNotFound, ig.ClientNotFoundError):
            raise Failure("STORY_UNAVAILABLE", 404) from None
        expires = story.taken_at + timedelta(hours=24)
        if expires.timestamp() <= time.time():
            raise Failure("STORY_UNAVAILABLE", 404)
        return page([{**media(story), "expires": expires.isoformat()}])
    if op == "story":
        return page([{**media(row), "expires": (row.taken_at + timedelta(hours=24)).isoformat()}
                     for row in cl.user_stories_v1(ident(body), amount=24)])
    if op in ("story_like", "story_seen", "story_viewers"):
        target = ident(body)
        if op == "story_like":
            return {"ok": cl.story_like(target)}
        pk = int(target.split("_")[0])
        if op == "story_seen":
            cl.story_seen([pk])
            return {"ok": True}
        items, next_id = cl.story_viewers_chunk(pk, max_amount=30, max_id=cursor)
        return page([person(row.user if hasattr(row, "user") else row) for row in items], next_id)
    if op == "story_poll_vote":
        story_id = ident(body)
        poll_id = field(body, "poll", 100, r"[A-Za-z0-9_-]+")
        vote = body.get("vote")
        if type(vote) is not int or not 0 <= vote < 10:
            raise Failure("INPUT", 400)
        return {"ok": bool(cl.story_poll_vote(story_id, poll_id, vote))}
    if op == "story_unlike":
        return {"ok": bool(cl.story_unlike(ident(body)))}
    if op == "delete_story":
        return {"ok": bool(cl.story_delete(ident(body).split("_", 1)[0]))}
    if op == "story_likers":
        items, next_id = cl.story_likers_chunk(int(ident(body).split("_", 1)[0]), max_amount=30, max_id=cursor)
        return page([person(item) for item in items], next_id)
    if op == "highlights":
        items = cl.user_highlights_v1(ident(body))
        return page([{"id": str(row.pk).split(":")[-1], "title": row.title, "coverImage": highlight_cover_url(row)}
                     for row in items])
    if op == "highlight":
        highlight_id = field(body, "id", 30, r"[1-9][0-9]*")
        highlight = cl.highlight_info_v1(highlight_id)
        return {**page([media(row) for row in highlight.items]), "title": highlight.title,
                "coverImage": highlight_cover_url(highlight)}
    if op == "create_highlight":
        title = field(body, "title", 64)
        item = cl.highlight_create(title, [ident(body, "story")])
        return {"id": str(item.pk), "title": item.title}
    if op in ("add_highlight_story", "remove_highlight_story"):
        method = cl.highlight_add_stories if op == "add_highlight_story" else cl.highlight_remove_stories
        item = method(ident(body), [ident(body, "story")])
        return {"id": str(item.pk), "title": item.title}
    if op == "rename_highlight":
        updated = cl.highlight_change_title(ident(body), field(body, "title", 64))
        return {"title": updated.title}
    if op == "delete_highlight":
        return {"ok": bool(cl.highlight_delete(ident(body)))}
    if op == "notes":
        return page([{"id": str(row.id), "text": row.text, "user": person(row.user) if row.user else None}
                     for row in cl.get_notes()])
    if op == "delete_note":
        return {"ok": bool(cl.delete_note(int(ident(body))))}
    if op == "note":
        return {"ok": bool(cl.create_note(field(body, "text", 60)))}
    raise Failure("INPUT", 400)


def caa_verification_context(client, outcome):
    identifier = client._extract_two_step_verification_context(outcome)
    result = outcome.get("result")
    if not identifier and isinstance(result, dict):
        layout = result.get("layout")
        if isinstance(layout, dict) and isinstance(layout.get("bloks_payload"), dict):
            identifier = client.bloks_extract_two_step_verification_context(result)
    return identifier


def caa_outcome_label(client, outcome):
    if not isinstance(outcome, dict):
        return "unrecognized_response"
    if outcome.get("logged_in"):
        return "session"
    if caa_verification_context(client, outcome):
        return "two_factor_context"
    result = outcome.get("result")
    if isinstance(result, dict) and client.bloks_caa_login_needs_two_step(result):
        return "profile_code_route"
    if any(marker.startswith("CAA_LOGIN_FALLBACK:") for marker in client._caa_result_action_markers(outcome)):
        return "legacy_fallback"
    return "no_supported_continuation"


def record_login_error(error):
    if g.get("xerogram_login_stage"):
        g.xerogram_error_type = type(error).__name__
        g.xerogram_upstream_status = getattr(getattr(error, "response", None), "status_code", None)
        if isinstance(getattr(error, "caa_initial_outcome", None), dict):
            g.xerogram_caa_fallback = True
            g.xerogram_caa_initial_http = http_status(getattr(error, "caa_initial_response", None))


@app.after_request
def headers(response):
    stage = g.get("xerogram_login_stage")
    if stage and response.status_code >= 400:
        status = g.get("xerogram_upstream_status")
        app.logger.warning(
            "xerogram login stage=%s result=%s http=%s error_type=%s upstream_http=%s "
            "caa_fallback=%s caa_initial_http=%s profile_code_requested=%s steps=%s caa_outcomes=%s",
            stage, g.get("xerogram_result", "UNKNOWN"),
            response.status_code, g.get("xerogram_error_type", "-"),
            status if type(status) is int and 100 <= status <= 599 else "-",
            g.get("xerogram_caa_fallback", False), g.get("xerogram_caa_initial_http", "-"),
            g.get("xerogram_profile_code_requested", False),
            ",".join(g.get("xerogram_login_trail", ())) or "-",
            ",".join(g.get("xerogram_caa_labels", ())) or "-",
        )
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.errorhandler(Failure)
def expected(error):
    g.xerogram_result = error.code
    data = {"error": error.code}
    if error.retry_scope:
        data["retryScope"] = error.retry_scope
    response = jsonify(data)
    if error.status == 429:
        response.headers["Retry-After"] = str(error.retry_after)
    return response, error.status


@app.errorhandler(413)
def too_large(_error):
    g.xerogram_result = "INPUT"
    return jsonify(error="INPUT"), 413


@app.post("/api/xerogram")
def xerogram():
    expected_origin = "https://" + request.host
    if request.headers.get("Origin") != expected_origin or request.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
        raise Failure("ORIGIN", 403)
    if not request.is_json:
        raise Failure("INPUT", 400)
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise Failure("INPUT", 400)
    op = field(body, "op", 30, r"[a-z_]+")
    if op == "login":
        g.xerogram_login_stage = "configuration"
    if op not in UPLOAD_OPS and (request.content_length or 0) > 48 * 1024:
        raise Failure("INPUT", 413)
    key = setting_key()
    if op == "login":
        g.xerogram_login_stage = "xeroxyt_session"
    owner, session_digest = site_owner()
    binding = json.dumps([expected_origin, owner, session_digest]).encode()
    try:
        if op == "status":
            accounts = []
            for slot in SLOTS:
                if record := load(key, binding, slot):
                    user = record["user"]
                    cache_key = hmac.digest(key, json.dumps(["cache", expected_origin, owner, user["id"]]).encode(), "sha256")
                    account = {"slot": slot, "user": user, "cache": b64(cache_key)}
                    accounts.append(account)
            return jsonify(accounts=accounts)
        if op == "login":
            g.xerogram_login_stage = "validate_login"
            g.xerogram_upstream_status = None
            rate(("login", owner), 5, 300)
            username = field(body, "username", 30, r"[A-Za-z0-9_.]+")
            code = field(body, "code", 8, r"(?:[0-9]{6}|[0-9]{8})", optional=True)
            pending = load(key, binding, "verify") if code else None
            if code and (not pending or pending["username"].casefold() != username.casefold()):
                raise Failure("VERIFY_EXPIRED", 409)
            password = field(body, "password", 512)
            cl = client(pending["settings"] if pending else None)
            existing = [(slot, load(key, binding, slot)) for slot in SLOTS]
            slot = next((s for s, r in existing if r and (r["user"]["username"] or "").lower() == username.lower()), None)
            slot = slot or next((s for s, r in existing if r is None), None)
            if slot is None:
                raise Failure("ACCOUNT_LIMIT", 409)
            g.xerogram_login_stage = "instagram_code" if code else "instagram_login"
            g.xerogram_login_trail = []
            g.xerogram_caa_outcomes = []
            try:
                accepted = cl.login(username, password, verification_code=code)
                g.xerogram_upstream_status = getattr(cl.last_response, "status_code", None)
                if not accepted:
                    raise Failure("VERIFY_REJECTED" if code else "LOGIN_FAILED", 401)
            except ig.TwoFactorRequired as error:
                record_login_error(error)
                g.xerogram_result = "VERIFY_REJECTED" if code else "TWO_FACTOR"
                response = jsonify(error=g.xerogram_result, passwordRequired=True)
                response.status_code = 409
                return set_session(response, key, binding, "verify", {
                    "username": username, "settings": cl.get_settings(),
                }, 300)
            except ig.ClientNeedsUpgradeError as error:
                record_login_error(error)
                raise Failure("IG_CLIENT_UPGRADE", 409) from None
            finally:
                outcomes = g.pop("xerogram_caa_outcomes")
                try:
                    g.xerogram_caa_labels = [caa_outcome_label(cl, outcome) for outcome in outcomes]
                except (AttributeError, TypeError, ValueError):
                    g.xerogram_caa_labels = ["unrecognized_response"]
            if not cl.user_id:
                raise Failure("LOGIN_FAILED", 401)
            g.xerogram_login_stage = "save_session"
            user = {"id": str(cl.user_id), "username": username}
            response = jsonify(slot=slot)
            set_session(response, key, binding, "verify")
            return set_session(response, key, binding, slot, {"settings": cl.get_settings(), "user": user})
        slot = field(body, "slot", 1, r"[abc]")
        record = load(key, binding, slot)
        if op == "logout":
            result = {"ok": True}
            if record:
                try:
                    if not client(record["settings"]).logout():
                        result["instagramLoggedOut"] = False
                except (ig.ClientError, requests.RequestException):
                    result["instagramLoggedOut"] = False
            return set_session(jsonify(result), key, binding, slot)
        if not record:
            raise Failure("IG_SESSION", 401)
        cl = client(record["settings"])
        if op in UPLOAD_OPS:
            rate(("upload", owner), 6, 300)
        data = dispatch(cl, op, body)
        return jsonify(data)
    except Failure:
        raise
    except (ig.PleaseWaitFewMinutes, ig.RateLimitError, ig.FeedbackRequired) as error:
        record_login_error(error)
        raise Failure("RATE_LIMIT", 429, retry_after=upstream_retry_delay(error)) from None
    except (ig.ChallengeRequired, ig.CaptchaChallengeRequired) as error:
        record_login_error(error)
        raise Failure("CHALLENGE", 409) from None
    except (ig.BadPassword, ig.BadCredentials, ig.TwoFactorRequired) as error:
        record_login_error(error)
        raise Failure("LOGIN_FAILED", 401) from None
    except (ig.LoginRequired, ig.ClientLoginRequired) as error:
        record_login_error(error)
        raise Failure("IG_SESSION", 401) from None
    except (ig.ClientNotFoundError, ig.NotFoundError) as error:
        record_login_error(error)
        raise Failure("NOT_FOUND", 404) from None
    except (ig.ClientError, requests.RequestException) as error:
        if op == "login":
            record_login_error(error)
        else:
            upstream_status = getattr(getattr(error, "response", None), "status_code", None)
            app.logger.warning("xerogram upstream op=%s category=%s status=%s",
                               op, type(error).__name__, upstream_status)
        code = "IG_LOGIN_UPSTREAM" if op == "login" else "UPSTREAM"
        raise Failure(code, 502) from None
    except Exception as error:
        if op == "login":
            record_login_error(error)
        else:
            app.logger.error("xerogram internal op=%s category=%s", op, type(error).__name__)
        raise Failure("INTERNAL", 500) from None
