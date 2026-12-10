"""Xerogram boundary checks with Instagram and XeroxYT substitutes."""
import json
import base64
from io import BytesIO
from PIL import Image
import os
import struct
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, PropertyMock, patch

from api import xerogram as x


class XerogramTest(unittest.TestCase):
    origin = "https://localhost"

    def setUp(self):
        env = patch.dict(os.environ, {"XEROGRAM_SECRET": "1" * 64,
                                      "API_BASE_URL": "https://account.example.workers.dev"})
        env.start()
        self.addCleanup(env.stop)
        self.browser = x.app.test_client()
        with x.limit_lock:
            x.limits.clear()

    def post(self, op, **args):
        return self.browser.post("/api/xerogram", headers={"Origin": self.origin}, json={"op": op, **args})

    def cookie(self, user="11", slot="a", owner="owner", digest="session"):
        binding = json.dumps([self.origin, owner, digest]).encode() + slot.encode()
        record = {"user": {"id": user, "username": "test"}, "settings": x.client().get_settings()}
        self.browser.set_cookie(x.cookie_name(slot), x.seal(x.setting_key(), binding, record, 400),
                                path="/api/xerogram")

    def test_origin_and_site_session_required(self):
        response = self.browser.post("/api/xerogram", headers={"Origin": "https://example.net"}, json={"op": "status"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.post("status").status_code, 401)

    def test_account_binding_and_cache_key_separation(self):
        self.cookie()
        self.cookie(user="22", slot="b")
        with patch.object(x, "site_owner", return_value=("owner", "session")):
            accounts = self.post("status").json["accounts"]
            self.assertEqual([account["user"]["id"] for account in accounts], ["11", "22"])
            self.assertNotEqual(accounts[0]["cache"], accounts[1]["cache"])
            with patch.object(x, "dispatch", return_value=x.page([{"id": "123"}])):
                self.assertEqual(self.post("feed", slot="a").json["items"], [{"id": "123"}])
        with patch.object(x, "site_owner", return_value=("other", "session")):
            self.assertEqual(self.post("status").json, {"accounts": []})
            self.assertEqual(self.post("feed", slot="a").status_code, 401)

    def test_fresh_login_matches_stock_instagram_client(self):
        stock = x.Client()
        actual = x.client()
        for key in ("device_settings", "locale", "country", "country_code", "timezone_offset",
                    "request_timeout", "session_retry_total", "push_disabled"):
            self.assertEqual(getattr(actual, key), getattr(stock, key), key)
        self.assertIs(x.XerogramClient.login_flow, x.Client.login_flow)
        self.assertFalse(actual.with_challenge_flow)

    def test_login_keeps_password_and_session_settings_out_of_response(self):
        client = Mock()
        client.login.return_value = True
        client.user_id = 11
        client.get_settings.return_value = x.client().get_settings()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=client):
            response = self.post("login", username="test", password="sample-password")
        self.assertEqual(response.json, {"slot": "a"})
        client.account_info.assert_not_called()
        cookies = response.headers.getlist("Set-Cookie")
        self.assertTrue(all("HttpOnly" in cookie and "Secure" in cookie for cookie in cookies))
        self.assertNotIn("sample-password", "".join(cookies))

    def test_login_restores_instagram_session_and_paginates_feed(self):
        site_session = "a" * 64
        self.browser.set_cookie(x.SITE_COOKIE, site_session)
        account_response = Mock(status_code=200)
        account_response.json.return_value = {"user": {"id": "site-owner"}}

        def login(client, username, password, verification_code):
            self.assertEqual((username, password, verification_code), ("sample", "test-password", ""))
            client.authorization_data = {"ds_user_id": "11"}
            return True

        def feed(client, reason, max_id, seen_posts=None):
            self.assertEqual(seen_posts, ["77_11"] if max_id else None)
            self.assertEqual(client.user_id, 11)
            self.assertEqual(reason, "paginating" if max_id else "pull_to_refresh")
            pk = "78" if max_id else "77"
            valid = {"pk": pk, "id": f"{pk}_11", "code": "example", "taken_at": 1720000000,
                     "media_type": 1, "user": {"pk": "11", "username": "sample"}}
            return {"feed_items": [None, {"media": "unsupported"}, {"media": {**valid, "user": {"username": "missing-id"}}},
                                   {"media": valid}], "next_max_id": "" if max_id else "next"}

        with patch.object(x.requests, "get", return_value=account_response) as site, \
             patch.object(x.XerogramClient, "login", autospec=True, side_effect=login), \
             patch.object(x.XerogramClient, "get_timeline_feed", autospec=True, side_effect=feed), \
             patch.object(x.XerogramClient, "logout", autospec=True) as logout:
            self.assertEqual(self.post("login", username="sample", password="test-password").json, {"slot": "a"})
            self.assertEqual(self.post("status").json["accounts"][0]["user"], {"id": "11", "username": "sample"})
            first = self.post("feed", slot="a")
            self.assertEqual([item["id"] for item in first.json["items"]], ["77_11"])
            self.assertEqual(first.json["cursor"], "next")
            second = self.post("feed", slot="a", cursor=first.json["cursor"], seenPosts=["77_11", "77_11"])
            self.assertEqual(self.post("feed", slot="a", cursor="next", seenPosts=["77,78"]).status_code, 400)
            self.assertEqual([item["id"] for item in second.json["items"]], ["78_11"])
            self.assertEqual(second.json["cursor"], "")
            self.assertEqual(self.post("logout", slot="a").json, {"ok": True})
            logout.assert_called_once()
            self.assertEqual(self.post("status").json["accounts"], [])
            self.assertEqual(self.post("feed", slot="a").json, {"error": "IG_SESSION"})
        self.assertEqual(site.call_args.args, ("https://account.example.workers.dev/api/account/session",))
        self.assertEqual(site.call_args.kwargs["headers"]["Cookie"], x.SITE_COOKIE + "=" + site_session)

    def test_logout_clears_only_target_cookie_when_instagram_disconnect_fails(self):
        self.cookie()
        self.cookie(user="22", slot="b")
        cl = Mock(spec=x.Client)
        cl.logout.side_effect = x.requests.Timeout()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("logout", slot="a")
            self.assertEqual(response.json, {"ok": True, "instagramLoggedOut": False})
            self.assertEqual([account["slot"] for account in self.post("status").json["accounts"]], ["b"])
            self.assertEqual(self.post("feed", slot="a").json, {"error": "IG_SESSION"})

    def test_new_account_and_media_operations_use_the_connected_client(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_clips_paginated_v1.return_value = ([{"pk": "77", "id": "77_11"}], "reel-cursor")
        cl.user_follow_requests_approve.return_value = {"22": True}
        cl.story_likers_chunk.return_value = ([{"pk": "22", "username": "sample"}], "")
        for method in ("comment_like", "comment_bulk_delete", "direct_thread_mute", "delete_note",
                       "story_unlike", "account_set_private", "media_pin", "user_unblock"):
            getattr(cl, method).return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("user_reels", slot="a", id="11").json["cursor"], "reel-cursor")
            self.assertEqual(self.post("story_likers", slot="a", id="77").json["items"][0]["id"], "22")
            for op, args in (
                ("approve_follow", {"id": "22"}), ("comment_like", {"id": "44"}),
                ("delete_comment", {"id": "77_11", "comment": "44"}), ("mute_thread", {"id": "33"}),
                ("delete_note", {"id": "55"}), ("story_unlike", {"id": "77_11"}),
                ("account_private", {}), ("pin_post", {"id": "77_11"}), ("unblock_user", {"id": "22"}),
            ):
                with self.subTest(op=op):
                    self.assertEqual(self.post(op, slot="a", **args).json, {"ok": True})
            self.assertEqual(self.post("comment_like", slot="a", id="44_55").status_code, 400)
        cl.comment_bulk_delete.assert_called_once_with("77_11", [44])
        cl.direct_thread_mute.assert_called_once_with(33)
        cl.media_pin.assert_called_once_with("77")

    def test_post_and_story_mute_actions_use_separate_library_methods(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        operations = {"mute_posts": "mute_posts_from_follow", "unmute_posts": "unmute_posts_from_follow",
                      "mute_stories": "mute_stories_from_follow", "unmute_stories": "unmute_stories_from_follow"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            for op, method in operations.items():
                with self.subTest(op=op):
                    self.assertEqual(self.post(op, slot="a", id="22").json, {"ok": True})
                    self.assertEqual(self.post(op, slot="a", id="22_11").status_code, 400)
                    getattr(cl, method).assert_called_once_with("22")

    def test_profile_photo_upload_decodes_and_normalizes_one_image(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        source = BytesIO()
        Image.new("RGBA", (2, 2), "purple").save(source, format="PNG")
        payload = base64.b64encode(source.getvalue()).decode()
        def change(path):
            with Image.open(path) as image:
                self.assertEqual((image.format, image.mode), ("JPEG", "RGB"))
            return {"pk": "11", "username": "sample"}
        cl.account_change_picture.side_effect = change
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("change_avatar", slot="a", photos=[payload]).json["user"]["id"], "11")
            self.assertEqual(self.post("change_avatar", slot="a", photos=[payload, payload]).status_code, 400)
        cl.account_change_picture.assert_called_once()

    def test_highlight_endpoints_expose_only_allowed_cover_images(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cover = "https://media.cdninstagram.com/cover.jpg"
        highlight = SimpleNamespace(pk="44", title="Weekend", items=[], cover_media={
            "cropped_image_version": {"url": cover}, "full_image_version": {"url": "https://example.com/full.jpg"},
        })
        cl.user_highlights_v1.return_value = [highlight] + [
            SimpleNamespace(pk=str(pk), title="Later highlight", items=[], cover_media={})
            for pk in range(45, 68)
        ]
        cl.highlight_info_v1.return_value = highlight
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            listing = self.post("highlights", slot="a", id="11").json["items"]
            self.assertEqual(listing[0]["coverImage"], cover)
            self.assertEqual(len(listing), 24)
            self.assertEqual(self.post("highlight", slot="a", id="44").json["title"], "Weekend")
            self.assertEqual(self.post("highlight", slot="a", id="44_11").status_code, 400)
            self.assertEqual(self.post("highlight", slot="a", id="44").json["coverImage"], cover)
            highlight.cover_media["cropped_image_version"]["url"] = "https://example.com/bad.jpg"
            self.assertIsNone(self.post("highlight", slot="a", id="44").json["coverImage"])
        cl.user_highlights_v1.assert_called_once_with("11")

    def test_highlight_cover_uses_one_normalized_image_and_the_selected_id(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        image = BytesIO()
        Image.new("RGBA", (24, 24)).save(image, "PNG")
        photo = base64.b64encode(image.getvalue()).decode()

        def change_cover(highlight_id, path):
            self.assertEqual(highlight_id, "44")
            with Image.open(path) as cover:
                self.assertEqual((cover.format, cover.mode), ("JPEG", "RGB"))
            return SimpleNamespace(pk=highlight_id)

        cl.highlight_change_cover.side_effect = change_cover
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("change_highlight_cover", slot="a", id="44", photos=[photo]).json, {"ok": True})
            self.assertEqual(self.post("change_highlight_cover", slot="a", id="44", photos=[photo, photo]).status_code, 400)
        cl.highlight_change_cover.assert_called_once()

    def test_liked_feed_uses_its_own_collection_and_cursor(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.collection_medias_v1_chunk.return_value = ([{"pk": "77", "id": "77_11"}], "next")
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("liked", slot="a", cursor="previous")
        self.assertEqual(response.json["items"][0]["id"], "77_11")
        self.assertEqual(response.json["cursor"], "next")
        cl.collection_medias_v1_chunk.assert_called_once_with("liked", max_id="previous")

    def test_post_archive_uses_validated_media_ids_and_paginates(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.archive_medias_paginated_v1.return_value = ([{"pk": "77", "id": "77_11"}], "next")
        cl.media_archive.return_value = True
        cl.media_unarchive.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("archived_posts", slot="a", cursor="previous")
            self.assertEqual(response.json["items"][0]["id"], "77_11")
            self.assertEqual(response.json["cursor"], "next")
            for op in ("archive_post", "restore_post"):
                self.assertEqual(self.post(op, slot="a", id="77_11").json, {"ok": True})
                self.assertEqual(self.post(op, slot="a", id="invalid").status_code, 400)
        cl.archive_medias_paginated_v1.assert_called_once_with(amount=24, end_cursor="previous")
        cl.media_archive.assert_called_once_with("77_11")
        cl.media_unarchive.assert_called_once_with("77_11")

    def test_story_archive_reads_from_the_connected_account(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        day_id = "archiveDay:2026-12-10"
        cl.archive_story_days_paginated_v1.return_value = ([SimpleNamespace(id=day_id)], "older")
        cl.with_default_data.side_effect = lambda data: data
        cl.private_request.return_value = {
            day_id: {"items": [{"pk": "77", "id": "77_11", "media_type": 1, "taken_at": 1720000000,
                               "user": {"pk": "11", "username": "sample"}}]},
        }
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("archived_stories", slot="a", cursor="previous")
        self.assertEqual(response.json["items"][0]["id"], "77_11")
        self.assertEqual(response.json["items"][0]["publishedAt"], "2024-07-03T09:46:40Z")
        self.assertIsNone(response.json["items"][0]["expires"])
        self.assertEqual(response.json["cursor"], "older")
        cl.archive_story_days_paginated_v1.assert_called_once_with(end_cursor="previous", include_memories=False)
        cl.private_request.assert_called_once_with("feed/reels_media_stream/", data={
            "reel_ids": [day_id], "reason": "on_tap", "source": "archive", "batch_size": 1,
        })

    def test_message_search_omits_pending_and_ephemeral_messages(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        thread = Mock(id="44", thread_title="Chat", pending=False)
        pending = Mock(id="45", thread_title="Pending", pending=True)
        visible = Mock(id="4", text="matching message", is_shh_mode=False, visual_media=None)
        hidden = Mock(id="5", text="hidden", is_shh_mode=True, visual_media=None)
        disappearing = Mock(id="6", text="disappearing", is_shh_mode=False, visual_media=object())
        cl.direct_message_search.return_value = [(visible, thread), (visible, pending), (hidden, thread), (disappearing, thread)]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("search_messages", slot="a", query="matching")
            self.assertEqual(self.post("search_messages", slot="a", query=" ").status_code, 400)
        self.assertEqual(response.json["items"], [{"id": "4", "thread": "44", "title": "Chat", "text": "matching message"}])
        cl.direct_message_search.assert_called_once_with("matching")

    def test_profile_and_story_shares_validate_target_and_recipient(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("share_profile", slot="a", id="11", thread="44").json, {"ok": True})
            self.assertEqual(self.post("share_story", slot="a", id="77_11", thread="44").json, {"ok": True})
            self.assertEqual(self.post("share_profile", slot="a", id="77_11", thread="44").status_code, 400)
            self.assertEqual(self.post("share_story", slot="a", id="77_11", thread="44_55").status_code, 400)
        cl.direct_profile_share.assert_called_once_with("11", thread_ids=[44])
        cl.direct_story_share.assert_called_once_with("77_11", thread_ids=[44])

    def test_comment_likers_return_only_public_profile_fields(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.comment_likers_gql_chunk.return_value = ([], "")
        cl.comment_likers.return_value = [{"pk": "22", "username": "sample", "email": "private@example.com"}]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("comment_likers", slot="a", id="44")
            self.assertEqual(response.json["items"][0]["username"], "sample")
            self.assertNotIn("email", response.json["items"][0])
            self.assertEqual(self.post("comment_likers", slot="a", id="44_11").status_code, 400)
        cl.comment_likers.assert_called_once_with("44")

    def test_comment_likers_forward_cursor_and_end_on_repeated_cursor(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.comment_likers_gql_chunk.side_effect = [
            ([{"id": "22", "username": "first"}], "next"),
            ([{"id": "23", "username": "second"}], "next"),
        ]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            first = self.post("comment_likers", slot="a", id="44")
            later = self.post("comment_likers", slot="a", id="44", cursor=first.json["cursor"])
        self.assertEqual((first.json["items"][0]["id"], later.json["items"][0]["id"]), ("22", "23"))
        self.assertEqual(later.json["cursor"], "")
        self.assertEqual([c.kwargs["end_cursor"] for c in cl.comment_likers_gql_chunk.call_args_list], ["", "next"])
        cl.comment_likers.assert_not_called()

    def test_save_to_collection_passes_validated_ids_to_instagram(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.collections.return_value = [
            SimpleNamespace(id="45", name="Weekend", media_count=2, type="MEDIA"),
            SimpleNamespace(id="46", name="Other", media_count=3, type="OTHER"),
        ]
        cl.media_save.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            targets = self.post("collection_targets", slot="a").json["items"]
            self.assertEqual(targets, [{"id": "45", "title": "Weekend", "count": 2}])
            result = self.post("save_to_collection", slot="a", id="77_11", collection="45")
            self.assertEqual(result.json, {"ok": True})
            for invalid in ("0", "45_11", "all"):
                self.assertEqual(self.post("save_to_collection", slot="a", id="77_11", collection=invalid).status_code, 400)
        cl.media_save.assert_called_once_with("77_11", collection_pk=45)

    def test_photo_story_adds_a_validated_link(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.photo_upload_to_story.return_value = {"id": "77_11"}
        image = BytesIO()
        Image.new("RGB", (16, 16)).save(image, "JPEG")
        photos = [base64.b64encode(image.getvalue()).decode()]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            result = self.post("upload_story", slot="a", photos=photos, link="https://example.com/story", resizeMode="fit")
            self.assertEqual(result.json["id"], "77_11")
            for url in ("javascript:alert(1)", "https://example.com:bad-port/story"):
                invalid = self.post("upload_story", slot="a", photos=photos, link=url)
                self.assertEqual(invalid.status_code, 400)
                self.assertEqual(invalid.json, {"error": "STORY_LINK_INPUT"})
        cl.photo_upload_to_story.assert_called_once()
        self.assertEqual(cl.photo_upload_to_story.call_args.kwargs["resize_mode"], "fit")
        self.assertEqual(str(cl.photo_upload_to_story.call_args.kwargs["links"][0].webUri), "https://example.com/story")

    def test_scheduled_photo_passes_a_future_timestamp_and_reports_scheduled(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        buffer = BytesIO()
        Image.new("RGB", (4, 4), "red").save(buffer, "PNG")
        photos = [base64.b64encode(buffer.getvalue()).decode()]
        future = int(x.time.time()) + 3600
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("upload_post", slot="a", photos=photos, scheduleAt=str(future))
            self.assertEqual(response.json, {"scheduled": True})
            old = self.post("upload_post", slot="a", photos=photos, scheduleAt=str(future - 7200))
            self.assertEqual(old.json, {"error": "SCHEDULE_INPUT"})
        cl.photo_upload.assert_called_once()
        self.assertEqual(cl.photo_upload.call_args.kwargs["schedule_at"], future)

    def test_story_reshare_resolves_and_exposes_the_original_post(self):
        cl = Mock(spec=x.Client)
        cl.media_pk_from_code.return_value = 77
        cl.media_info.return_value = SimpleNamespace(pk="77", user=SimpleNamespace(pk="22"),
                                                     code="Example", product_type="feed")
        sticker, = x.story_upload_options(cl, {"sharedPostCode": "Example"})["medias"]
        cl.media_pk_from_code.assert_called_once_with("Example")
        cl.media_info.assert_called_once_with("77")
        self.assertEqual((sticker.media_pk, sticker.user_id, sticker.media_code), (77, 22, "Example"))
        data = {"pk": "88", "medias": [sticker.model_dump(mode="json"), {"media_pk": 77}, {"media_pk": "bad"}]}
        self.assertEqual(x.media(data)["storySharedPosts"], ["77"])
        with self.assertRaises(x.Failure):
            x.story_upload_options(cl, {"sharedPostCode": "../Example"})

    def test_story_location_uses_a_resolved_place(self):
        cl = Mock(spec=x.Client)
        cl.location_info_v1.return_value = {"pk": 25, "name": "Park"}
        location, = x.story_upload_options(cl, {"location": "25"})["locations"]
        cl.location_info_v1.assert_called_once_with(25)
        self.assertEqual(location.location.name, "Park")
        post = x.media({"pk": "77", "locations": [location.model_dump(mode="json")]})
        self.assertEqual(post["place"], {"id": "25", "title": "Park"})
        with self.assertRaises(x.Failure):
            x.story_upload_options(cl, {"location": "25/invalid"})

    def test_story_poll_vote_preserves_option_index(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.story_poll_vote.return_value = True
        post = x.media({"pk": "77", "polls": [{"id": "poll-1", "question": "Where?",
                       "options": ["Park", "Beach"], "viewer_can_vote": True}]})
        self.assertEqual(post["storyPolls"][0]["choices"], ["Park", "Beach"])
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("story_poll_vote", slot="a", id="77_22", poll="poll-1", vote=1).status_code, 200)
            self.assertEqual(self.post("story_poll_vote", slot="a", id="77_22", poll="../poll", vote=1).status_code, 400)
            self.assertEqual(self.post("story_poll_vote", slot="a", id="77_22", poll="poll-1", vote=True).status_code, 400)
        cl.story_poll_vote.assert_called_once_with("77_22", "poll-1", 1)

    def test_story_poll_requires_a_question_and_distinct_choices(self):
        cl = Mock(spec=x.Client)
        question = {"pollQuestion": " Where? ", "pollFirst": " Park ", "pollSecond": "Beach"}
        poll, = x.story_upload_options(cl, question)["polls"]
        self.assertEqual((poll.question, poll.options), ("Where?", ["Park", "Beach"]))
        for invalid in ({**question, "pollSecond": "park"}, {"pollFirst": "Park"}, {"pollQuestion": "Where?"}):
            with self.assertRaises(x.Failure):
                x.story_upload_options(cl, invalid)

    def test_story_mentions_and_hashtags_use_resolved_instagram_entities(self):
        cl = Mock(spec=x.Client)
        cl.user_info_by_username_v1.return_value = {"pk": "22", "username": "sample"}
        cl.hashtag_info_v1.return_value = {"id": "30", "name": "旅行"}
        options = x.story_upload_options(cl, {"mention": "@sample", "hashtag": "#旅行"})
        self.assertEqual(options["mentions"][0].user.pk, "22")
        self.assertEqual(options["hashtags"][0].hashtag.name, "旅行")
        self.assertNotEqual(options["mentions"][0].y, options["hashtags"][0].y)
        cl.user_info_by_username_v1.assert_called_once_with("sample")
        cl.hashtag_info_v1.assert_called_once_with("旅行")
        with self.assertRaises(x.Failure):
            x.story_upload_options(cl, {"hashtag": "../example"})

    def test_photo_post_resolves_a_selected_location_before_upload(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        location = SimpleNamespace(pk=42)
        cl.location_info_v1.return_value = location
        cl.user_info_by_username_v1.return_value = {"pk": "22", "username": "friend"}
        cl.photo_upload.return_value = {"pk": "77", "id": "77_11"}
        image = BytesIO()
        Image.new("RGB", (16, 16)).save(image, "JPEG")
        photos = [base64.b64encode(image.getvalue()).decode()]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("upload_post", slot="a", photos=photos, location="42", text="New post", taggedUsername="@friend")
            self.assertEqual(response.json["id"], "77_11")
            self.assertEqual(self.post("upload_post", slot="a", photos=photos, location="42_11").status_code, 400)
        cl.location_info_v1.assert_called_once_with(42)
        cl.photo_upload.assert_called_once()
        self.assertEqual(cl.photo_upload.call_args.args[1], "New post")
        self.assertEqual(cl.photo_upload.call_args.kwargs["location"], location)
        tag, = cl.photo_upload.call_args.kwargs["usertags"]
        self.assertEqual(tag.user.pk, "22")
        cl.user_info_by_username_v1.assert_called_once_with("friend")

    def test_post_location_can_change_or_clear_without_changing_the_caption(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        current = SimpleNamespace(caption_text="Keep caption", title="Keep title", usertags=[object()])
        replacement = SimpleNamespace(pk=42)
        cl.media_info.return_value = current
        cl.location_info_v1.return_value = replacement
        cl.media_edit.return_value = {"status": "ok"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            for location in ("42", ""):
                result = self.post("edit_post_location", slot="a", id="77_11", location=location)
                self.assertEqual(result.json, {"ok": True})
            self.assertEqual(self.post("edit_post_location", slot="a", id="77_11").status_code, 400)
        cl.location_info_v1.assert_called_once_with(42)
        self.assertEqual([call.kwargs for call in cl.media_edit.call_args_list], [
            {"caption": "Keep caption", "title": "Keep title", "usertags": current.usertags, "location": replacement},
            {"caption": "Keep caption", "title": "Keep title", "usertags": current.usertags, "location": None},
        ])

    def test_caption_edit_keeps_the_existing_location_and_account_tags(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        existing = SimpleNamespace(usertags=[object()], location=object(), title="Existing title")
        cl.media_info.return_value = existing
        cl.media_edit.return_value = {"status": "ok"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("edit_post", slot="a", id="77_11", text="New caption")
        self.assertEqual(response.json, {"ok": True})
        cl.media_info.assert_called_once_with("77_11")
        cl.media_edit.assert_called_once_with("77_11", caption="New caption", title="Existing title",
                                             usertags=existing.usertags, location=existing.location)

    def test_own_post_tag_edits_preserve_other_fields_and_tags(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        existing = x.Usertag(user={"pk": "22", "username": "first"}, x=0.2, y=0.3)
        location = object()
        current = SimpleNamespace(user=SimpleNamespace(pk=11), resources=[], product_type="feed",
                                  usertags=[existing], caption_text="Caption", location=location, title="Title")
        cl.media_info.return_value = current
        cl.user_info_by_username_v1.return_value = {"pk": "33", "username": "second"}
        cl.media_edit.return_value = {"status": "ok"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            added = self.post("add_post_tag", slot="a", id="77_11", taggedUsername="@second")
            self.assertEqual([p["id"] for p in added.json["taggedPeople"]], ["22", "33"])
            updated = cl.media_edit.call_args.kwargs["usertags"]
            self.assertIs(updated[0], existing)
            current.usertags = updated
            removed = self.post("remove_post_tag", slot="a", id="77_11", user="33")
            self.assertEqual([p["id"] for p in removed.json["taggedPeople"]], ["22"])
            current.user.pk = 99
            self.assertEqual(self.post("remove_post_tag", slot="a", id="77_11", user="22").status_code, 400)
        self.assertEqual(cl.media_edit.call_count, 2)
        for call in cl.media_edit.call_args_list:
            self.assertEqual(call.kwargs["caption"], "Caption")
            self.assertEqual(call.kwargs["title"], "Title")
            self.assertIs(call.kwargs["location"], location)

    def test_media_only_returns_a_valid_shortcode(self):
        self.assertEqual(x.media({"pk": "77", "code": "Some_Post-1"})["code"], "Some_Post-1")
        self.assertIsNone(x.media({"pk": "77", "code": "../Example"})["code"])

    def test_hashtag_search_normalizes_prefix_and_returns_distinct_matches(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.search_hashtags.return_value = [
            SimpleNamespace(id="1", name="Travel", media_count=42),
            SimpleNamespace(id="2", name="travel", media_count=42),
        ]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            result = self.post("search_hashtags", slot="a", query=" #Trav ")
            self.assertEqual(result.json["items"], [{"id": "1", "name": "Travel", "count": 42}])
            self.assertEqual(self.post("search_hashtags", slot="a", query="# ").status_code, 400)
        cl.search_hashtags.assert_called_once_with("Trav")

    def test_reel_audio_returns_media_and_forwards_the_cursor(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.track_stream_info_by_id.return_value = {"items": [{"media": {
            "pk": "77", "id": "77_11", "code": "Example", "media_type": 2, "taken_at": 1720000000,
            "user": {"pk": "11", "username": "sample"},
        }}], "paging_info": {"max_id": "later"}}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("reel_audio", slot="a", id="123", cursor="earlier")
            self.assertEqual(response.json["items"][0]["id"], "77_11")
            self.assertEqual(response.json["cursor"], "later")
            self.assertEqual(self.post("reel_audio", slot="a", id="../123").status_code, 400)
        cl.track_stream_info_by_id.assert_called_once_with("123", max_id="earlier")

    def test_reel_music_exposes_attribution_without_audio_urls(self):
        reel = {"pk": "77", "clips_music_attribution_info": {"song_name": " Song ", "artist_name": "Artist"},
                "clips_metadata": {"music_info": {"music_asset_info": {"progressive_download_url": "https://example.com"}}}}
        self.assertEqual(x.media(reel)["music"], {"title": "Song", "artist": "Artist", "original": False})
        reel["clips_music_attribution_info"] = {}
        reel["clips_metadata"]["music_info"]["music_asset_info"].update(title="Track", display_artist="Second")
        self.assertEqual(x.media(reel)["music"], {"title": "Track", "artist": "Second", "original": False})
        reel["clips_metadata"] = {"audio_type": "original_sounds"}
        self.assertEqual(x.media(reel)["music"], {"original": True})

    def test_media_deduplicates_account_tags_across_carousel_images(self):
        first = {"user": {"pk": "22", "username": "first"}}
        second = {"user": {"pk": "33", "username": "second"}}
        item = {"id": "77_11", "usertags": [first],
                "resources": [{"usertags": [first, second]}, {"usertags": [second]}]}
        self.assertEqual([user["username"] for user in x.media(item)["taggedPeople"]], ["first", "second"])

    def test_story_metadata_includes_mentions_hashtags_and_valid_links(self):
        row = x.media({
            "id": "77_11", "mentions": [{"user": {"pk": "22", "username": "sample"}}],
            "hashtags": [{"hashtag": {"name": "旅行"}}, {"hashtag": {"name": "旅行"}}],
            "links": [{"webUri": "https://example.com/story"}, {"webUri": "javascript:alert(1)"}],
        })
        self.assertEqual([item["id"] for item in row["taggedPeople"]], ["22"])
        self.assertEqual(row["storyHashtags"], ["旅行"])
        self.assertEqual(row["storyLinks"], ["https://example.com/story"])

    def test_media_exposes_only_the_location_tag_name_and_id(self):
        item = {"id": "77_11", "location": {
            "pk": 42, "name": "Sample location", "address": "Fixture address", "lat": 1.23, "lng": 4.56,
        }}
        self.assertEqual(x.media(item)["place"], {"id": "42", "title": "Sample location"})
        self.assertIsNone(x.media({"id": "77_11", "location": {"name": "No ID"}})["place"])

    def test_location_posts_keep_the_selected_tab_and_cursor(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.location_medias_v1_chunk.return_value = ([{"pk": "77", "id": "77_11"}], "next")
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            result = self.post("place", slot="a", id="42", placeTab="recent", cursor="prev").json
            self.assertEqual(result["items"][0]["id"], "77_11")
            self.assertEqual(result["cursor"], "next")
            self.assertEqual(self.post("place", slot="a", id="42", placeTab="clips").status_code, 400)
            self.assertEqual(self.post("place", slot="a", id="42_11").status_code, 400)
        cl.location_medias_v1_chunk.assert_called_once_with(42, max_amount=24, tab_key="recent", max_id="prev")

    def test_hashtag_search_selects_the_requested_tab_and_passes_the_cursor(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.hashtag_medias_paginated.return_value = ([{"pk": "77", "id": "77_11"}], "next")
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("search", slot="a", query="#旅行", tagTab="clips", cursor="prev")
            self.assertEqual(response.json["items"][0]["id"], "77_11")
            self.assertEqual(response.json["cursor"], "next")
            self.assertEqual(self.post("search", slot="a", query="#旅行", tagTab="invalid").status_code, 400)
            self.assertEqual(self.post("search", slot="a", query="#").status_code, 400)
        cl.hashtag_medias_paginated.assert_called_once_with("旅行", amount=20, tab_key="clips", end_cursor="prev")

    def test_story_permalink_resolves_only_numeric_story_identifiers(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        now = datetime.now(timezone.utc)
        cl.user_info_by_username_v1.return_value = SimpleNamespace(pk="11")
        cl.story_info_v1.return_value = Mock(taken_at=now, **{
            "model_dump.return_value": {"pk": "77", "id": "77_11"},
        })
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("story_by_id", slot="a", id="77", username="sample")
            self.assertEqual(response.json["items"][0]["id"], "77_11")
            self.assertEqual(response.json["items"][0]["expires"], (now + timedelta(hours=24)).isoformat())
            self.assertEqual(self.post("story_by_id", slot="a", id="77_11", username="sample").status_code, 400)
            self.assertEqual(self.post("story_by_id", slot="a", id="77", username="https://sample").status_code, 400)
        cl.user_info_by_username_v1.assert_called_once_with("sample")
        cl.story_info_v1.assert_called_once_with("77_11")

    def test_story_permalink_reports_expired_and_missing_stories(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_info_by_username_v1.return_value = SimpleNamespace(pk="11")
        cl.story_info_v1.side_effect = [
            SimpleNamespace(taken_at=datetime.now(timezone.utc) - timedelta(days=2)),
            x.ig.StoryNotFound(story_pk="77"),
        ]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            for _ in range(2):
                response = self.post("story_by_id", slot="a", id="77", username="sample")
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json, {"error": "STORY_UNAVAILABLE"})

    def test_post_shortcode_resolves_without_accepting_a_url(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.media_pk_from_code.return_value = "77"
        cl.media_info_v1.return_value = {"pk": "77", "id": "77_11"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("post_by_shortcode", slot="a", code="Abc_12")
            self.assertEqual(response.json["items"][0]["id"], "77_11")
            self.assertEqual(self.post("post_by_shortcode", slot="a", code="https://example.com/p").status_code, 400)
        cl.media_pk_from_code.assert_called_once_with("Abc_12")
        cl.media_info_v1.assert_called_once_with("77")

    def test_comment_replies_paginate_and_post_to_the_parent(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        row = Mock(pk="3", text="reply", user={"pk": "11", "username": "sample"}, has_liked=False, like_count=0)
        cl.media_comment_replies_chunk.return_value = ([row], "next")
        cl.media_comment.return_value = row
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            result = self.post("comment_replies", slot="a", id="77_11", parent="2", cursor="prev").json
            self.assertEqual(result["cursor"], "next")
            self.assertEqual(result["items"][0]["text"], "reply")
            response = self.post("comment", slot="a", id="77_11", parent="2", text="reply")
            self.assertEqual(response.json["id"], "3")
            self.assertEqual(self.post("comment", slot="a", id="77_11", parent="2_4", text="reply").status_code, 400)
        cl.media_comment_replies_chunk.assert_called_once_with("77_11", "2", max_amount=24, min_id="prev")
        cl.media_comment.assert_called_once_with("77_11", "reply", replied_to_comment_id=2)

    def test_add_profile_link_only_when_no_link_is_already_present(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        cl.user_info_v1.side_effect = [{"pk": "11"}, {"pk": "11", "bio_links": [{"link_id": "12"}]}]
        cl.set_external_url.return_value = {"status": "ok"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("add_profile_link", slot="a", url="javascript:alert(1)").status_code, 400)
            response = self.post("add_profile_link", slot="a", url="https://example.com/path")
            self.assertEqual(response.json, {"ok": True})
            response = self.post("add_profile_link", slot="a", url="https://elsewhere.example/")
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json, {"error": "PROFILE_LINK_EXISTS"})
        cl.set_external_url.assert_called_once_with("https://example.com/path")
        self.assertEqual([call.args for call in cl.user_info_v1.call_args_list], [("11",), ("11",)])

    def test_profile_lookup_by_username_loads_posts_for_the_resolved_account(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        cl.user_info_by_username_v1.return_value = {"pk": "22", "username": "sample"}
        cl.user_medias_paginated_v1.return_value = ([{"pk": "77", "id": "77_22"}], "next")
        cl.user_friendship_v1.return_value = None
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("profile", slot="a", username="sample", cursor="prev")
            self.assertEqual(response.json["user"]["id"], "22")
            self.assertEqual(response.json["items"][0]["id"], "77_22")
            self.assertEqual(response.json["cursor"], "next")
            self.assertEqual(self.post("profile", slot="a", username="https://example.com/").status_code, 400)
        cl.user_info_by_username_v1.assert_called_once_with("sample")
        cl.user_medias_paginated_v1.assert_called_once_with("22", amount=18, end_cursor="prev")
        cl.user_info_v1.assert_not_called()

    def test_profile_links_filter_unsafe_urls_and_validate_removal(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = "11"
        cl.user_medias_paginated_v1.return_value = ([], "")
        cl.user_info_v1.return_value = {
            "pk": "11", "bio_links": [
                {"link_id": "23", "url": "https://example.com/page", "title": "Website"},
                {"link_id": "24", "url": "javascript:alert(1)"},
                {"link_id": "25", "url": "https://name@example.com/path"},
            ],
        }
        cl.remove_bio_links.return_value = {"status": "ok"}
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("profile", slot="a", id="11")
            self.assertEqual(response.json["user"]["links"], [{"id": "23", "url": "https://example.com/page", "title": "Website"}])
            self.assertEqual(self.post("remove_profile_link", slot="a", id="23").json, {"ok": True})
            self.assertEqual(self.post("remove_profile_link", slot="a", id="24_25").status_code, 400)
        cl.remove_bio_links.assert_called_once_with([23])

    def test_thread_media_reads_recent_attachments_from_the_selected_conversation(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.direct_media.return_value = [{"id": "7", "thumbnail_url": "https://media.cdninstagram.com/photo.jpg"}]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            result = self.post("thread_media", slot="a", id="44")
            self.assertEqual(result.json["items"][0]["image"], "https://media.cdninstagram.com/photo.jpg")
            self.assertEqual(self.post("thread_media", slot="a", id="44_11").status_code, 400)
        cl.direct_media.assert_called_once_with(44, amount=20)

    def test_hidden_dm_requests_use_the_spam_folder(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.direct_spam_chunk.return_value = ([], "next")
        cl.direct_thread_hide.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("hidden_inbox", slot="a", cursor="previous")
            self.assertEqual(response.json, {"items": [], "cursor": "next"})
            self.assertEqual(self.post("move_request_to_hidden", slot="a", id="44").json, {"ok": True})
            self.assertEqual(self.post("move_request_to_hidden", slot="a", id="44_11").status_code, 400)
        cl.direct_spam_chunk.assert_called_once_with(cursor="previous")
        cl.direct_thread_hide.assert_called_once_with(44, move_to_spam=True)

    def test_notifications_only_mark_seen_when_requested(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.news_inbox_v1.return_value = {
            "new_stories": [{"pk": "1", "args": {"text": "New"}}, {"args": {}}],
            "old_stories": [{"pk": "2", "args": {"text": "Old"}}],
        }
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            unread = self.post("notifications", slot="a")
            seen = self.post("mark_notifications_seen", slot="a")
        self.assertEqual(unread.status_code, 200)
        self.assertEqual(seen.status_code, 200)
        self.assertEqual([row["unread"] for row in unread.json["items"]], [True, False])
        self.assertEqual([row["unread"] for row in seen.json["items"]], [False, False])
        self.assertEqual([c.kwargs for c in cl.news_inbox_v1.call_args_list],
                         [{"mark_as_seen": False}, {"mark_as_seen": True}])

    def test_call_notifications_use_separate_mute_methods(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.direct_thread_mute_video_call.return_value = True
        cl.direct_thread_unmute_video_call.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("mute_calls", slot="a", id="44").json, {"ok": True})
            self.assertEqual(self.post("unmute_calls", slot="a", id="44").json, {"ok": True})
        cl.direct_thread_mute_video_call.assert_called_once_with(44)
        cl.direct_thread_unmute_video_call.assert_called_once_with(44)
        cl.direct_thread_mute.assert_not_called()
        cl.direct_thread_unmute.assert_not_called()

    def test_dm_link_preserves_text_and_ignores_unsafe_destination(self):
        from instagrapi.extractors import extract_direct_message

        def direct_link(url):
            return extract_direct_message({
                "item_id": "7", "user_id": "11", "timestamp": 1720000000000000, "item_type": "link",
                "link": {"text": "Example message", "link_context": {"link_url": url, "link_title": "Example"}},
            })

        result = x.message(direct_link("https://example.com/path"))
        self.assertEqual(result["text"], "Example message")
        self.assertEqual(result["link"], {"url": "https://example.com/path", "title": "Example"})
        unsafe = x.message(direct_link("javascript:alert(1)"))
        self.assertIsNone(unsafe["link"])
        self.assertEqual(unsafe["text"], "Example message")

    def test_voice_upload_passes_an_m4a_to_the_selected_thread(self):
        from instagrapi.extractors import extract_direct_message

        self.cookie()
        cl = Mock(spec=x.Client)
        voice = b"\x00\x00\x00\x18ftypM4A " + b"\x00" * 12
        encoded = base64.b64encode(voice).decode()

        def send_voice(path, thread_ids):
            self.assertEqual(path.suffix, ".m4a")
            self.assertEqual(path.read_bytes(), voice)
            self.assertEqual(thread_ids, [44])
            return extract_direct_message({"item_id": "7", "user_id": "11", "timestamp": 1720000000000000})

        cl.direct_send_voice.side_effect = send_voice
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("send_voice", slot="a", id="44", audio=encoded).json["id"], "7")
            self.assertEqual(self.post("send_voice", slot="a", id="44", audio="ZGF0YQ==").json, {"error": "AUDIO_INPUT"})
            self.assertEqual(self.post("send_voice", slot="a", id="44_11", audio=encoded).status_code, 400)
        cl.direct_send_voice.assert_called_once()
        self.assertFalse(cl.direct_send_voice.call_args.args[0].exists())

    def test_dm_attachments_use_normalized_library_media_urls(self):
        cdn = "https://media.cdninstagram.com/"
        base = {"item_id": "7", "user_id": "11", "timestamp": 1720000000000000}
        from instagrapi.extractors import extract_direct_message
        voice = extract_direct_message({**base, "item_type": "voice_media", "voice_media": {
            "media": {"id": "8", "media_type": 11, "audio": {"audio_src": cdn + "voice.m4a"}},
        }})
        self.assertEqual(x.message(voice)["audio"], cdn + "voice.m4a")
        attachment = extract_direct_message({**base, "item_type": "media", "media": {
            "id": "9", "media_type": 2,
            "image_versions2": {"candidates": [{"url": cdn + "preview.jpg", "height": 120, "width": 120}]},
            "video_versions": [{"url": cdn + "video.mp4", "height": 120, "width": 120}],
        }})
        result = x.message(attachment)
        self.assertEqual(result["image"], cdn + "preview.jpg")
        self.assertEqual(result["video"], cdn + "video.mp4")
        self.assertIsNone(result["audio"])

    def test_account_details_do_not_expose_contact_values(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        from instagrapi.types import Account
        account = Account(
            pk="11", username="sample", full_name="Sample", is_private=True,
            profile_pic_url="https://media.cdninstagram.com/avatar.jpg", is_verified=True,
            is_business=False, email="private@example.com", phone_number=None,
        )
        cl.account_info.return_value = account
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("account_info", slot="a")
            self.assertEqual(response.status_code, 200)
            self.assertEqual((response.json["verified"], response.json["hasEmail"], response.json["hasPhone"]),
                             (True, True, False))
            self.assertNotIn(b"private@example.com", response.data)
            account.pk = "99"
            self.assertEqual(self.post("account_info", slot="a").json, {"error": "IG_SESSION"})

    def test_profile_notification_settings_use_the_selected_method(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        cl.enable_posts_notifications.return_value = True
        cl.disable_reels_notifications.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("profile_notifications", slot="a", id="22", kind="posts",
                                       enabled=True).json, {"ok": True})
            self.assertEqual(self.post("profile_notifications", slot="a", id="22", kind="reels",
                                       enabled=False).json, {"ok": True})
            self.assertEqual(self.post("profile_notifications", slot="a", id="22", kind="posts",
                                       enabled="false").status_code, 400)
            self.assertEqual(self.post("profile_notifications", slot="a", id="11", kind="posts",
                                       enabled=True).status_code, 400)
        cl.enable_posts_notifications.assert_called_once_with("22")
        cl.disable_reels_notifications.assert_called_once_with("22")

    def test_related_profiles_use_suggestions_for_the_requested_profile(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        suggestion = {"pk": "33", "username": "related"}
        cl.user_suggested_profiles.side_effect = [
            {"users": [suggestion, suggestion, {"pk": "22", "username": "target"}]},
            x.ig.InvalidTargetUser("Not eligible for chaining."),
        ]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            visible = self.post("related_profiles", slot="a", id="22")
            ineligible = self.post("related_profiles", slot="a", id="44")
        self.assertEqual([person["id"] for person in visible.json["items"]], ["33"])
        self.assertEqual(ineligible.json["items"], [])
        self.assertEqual([c.args for c in cl.user_suggested_profiles.call_args_list], [("22",), ("44",)])

    def test_remove_follower_passes_only_a_valid_other_user_id(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = 11
        cl.user_remove_follower.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("remove_follower", slot="a", id="22").json, {"ok": True})
            self.assertEqual(self.post("remove_follower", slot="a", id="11").status_code, 400)
            self.assertEqual(self.post("remove_follower", slot="a", id="22_11").status_code, 400)
        cl.user_remove_follower.assert_called_once_with("22")

    def test_follow_and_cancel_preserve_pending_request_status(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_follow.return_value = True
        cl.user_unfollow.return_value = True
        cl.user_friendship_v1.side_effect = [
            SimpleNamespace(following=False, outgoing_request=True),
            SimpleNamespace(following=False, outgoing_request=False),
        ]
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("follow", slot="a", id="22").json,
                             {"ok": True, "follows": False, "followRequested": True})
            self.assertEqual(self.post("unfollow", slot="a", id="22").json,
                             {"ok": True, "follows": False, "followRequested": False})
        cl.user_follow.assert_called_once_with("22")
        cl.user_unfollow.assert_called_once_with("22")

    def test_existing_group_invite_validates_member_ids(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.user_id = "11"
        cl.direct_thread_add_users.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("add_thread_members", slot="a", id="44", users=["22", "33"]).json,
                             {"ok": True})
            for users in ([], ["22", "22"], ["11"], ["32_11"]):
                self.assertEqual(self.post("add_thread_members", slot="a", id="44", users=users).status_code, 400)
        cl.direct_thread_add_users.assert_called_once_with(44, [22, 33])

    def test_dm_reactions_are_json_safe_and_can_be_removed(self):
        now = datetime.now(timezone.utc)
        item = SimpleNamespace(id=31, user_id=22, item_type="text", text="Sample",
                               timestamp=now, reply=None, media=None, media_share=None, clip=None, link=None,
                               reactions=SimpleNamespace(emojis=[SimpleNamespace(
                                   sender_id=11, emoji="👍", timestamp=now, client_context="private")]))
        message = x.message(item)
        self.assertEqual(message["reactions"], [{"user": "11", "emoji": "👍"}])
        self.assertNotIn("private", json.dumps(message))
        self.assertEqual(len(message["revision"]), 24)
        self.cookie()
        cl = Mock(spec=x.Client)
        cl.direct_send_reaction.return_value = True
        cl.direct_delete_reaction.return_value = True
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("reaction", slot="a", id="44", message="31", emoji="👍").json, {"ok": True})
            self.assertEqual(self.post("remove_reaction", slot="a", id="44", message="31", emoji="👍").json, {"ok": True})
            self.assertEqual(self.post("reaction", slot="a", id="44_1", message="31").status_code, 400)
        cl.direct_delete_reaction.assert_called_once_with(44, 31, emoji="👍")

    def test_highlight_operations_send_only_validated_identifiers(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        created = Mock(pk="78", title="Weekend")
        cl.highlight_create.return_value = created
        cl.highlight_add_stories.return_value = created
        cl.highlight_remove_stories.return_value = created
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            self.assertEqual(self.post("create_highlight", slot="a", title="Weekend", story="77_11").json,
                             {"id": "78", "title": "Weekend"})
            self.assertEqual(self.post("add_highlight_story", slot="a", id="78", story="79_11").status_code, 200)
            self.assertEqual(self.post("remove_highlight_story", slot="a", id="78", story="79_11").status_code, 200)
            self.assertEqual(self.post("add_highlight_story", slot="a", id="78", story="../79").status_code, 400)
        cl.highlight_create.assert_called_once_with("Weekend", ["77_11"])
        cl.highlight_add_stories.assert_called_once_with("78", ["79_11"])
        cl.highlight_remove_stories.assert_called_once_with("78", ["79_11"])

    def test_video_upload_routes_share_mp4_validation_and_clean_up_files(self):
        from instagrapi.extractors import extract_direct_message

        def box(kind, payload):
            return struct.pack(">I4s", len(payload) + 8, kind) + payload

        duration = box(b"mvhd", bytes(12) + struct.pack(">II", 1000, 5000))
        dimensions = box(b"tkhd", bytes(76) + struct.pack(">II", 320 << 16, 180 << 16))
        handler = box(b"mdia", box(b"hdlr", bytes(8) + b"vide"))
        video = box(b"ftyp", b"isom" + bytes(12)) + box(b"moov", duration + box(b"trak", dimensions + handler))
        cover = BytesIO()
        Image.new("RGB", (16, 16)).save(cover, "JPEG")
        fields = {"video": base64.b64encode(video).decode(), "cover": base64.b64encode(cover.getvalue()).decode()}
        self.cookie()
        cl = Mock(spec=x.Client)
        temporary_paths = []

        def inspect_file(path):
            temporary_paths.append(path)
            self.assertEqual(path.read_bytes(), video)

        def publish(path, caption, thumbnail, links=None, location=None, usertags=None):
            inspect_file(path)
            self.assertEqual(caption, "Test video")
            temporary_paths.append(thumbnail)
            with Image.open(thumbnail) as image:
                self.assertEqual((image.format, image.size), ("JPEG", (16, 16)))
            return {"id": "77_11", "pk": "77"}

        def send(path, thread_ids):
            inspect_file(path)
            self.assertEqual(thread_ids, [44])
            return extract_direct_message({"item_id": "8", "user_id": "11", "timestamp": 1720000000000000})

        def publish_album(paths, caption):
            self.assertEqual([path.suffix for path in paths], [".jpg", ".mp4"])
            self.assertEqual(caption, "Mixed album")
            with Image.open(paths[0]) as photo, Image.open(paths[1].with_suffix(".cover.jpg")) as cover:
                self.assertEqual((photo.format, cover.format), ("JPEG", "JPEG"))
            with patch.object(x.Client, "video_rupload") as rupload:
                x.XerogramClient().video_rupload(paths[1], to_album=True)
                rupload.assert_called_once_with(paths[1], paths[1].with_suffix(".cover.jpg"), True, False, False)
            inspect_file(paths[1])
            temporary_paths.extend([paths[0], paths[1].with_suffix(".cover.jpg")])
            return {"id": "88_11", "pk": "88"}

        cl.album_upload.side_effect = publish_album
        cl.video_upload.side_effect = publish
        cl.clip_upload.side_effect = publish
        place = x.StoryLocation(location={"pk": 25, "name": "Park"}).location
        cl.location_info_v1.return_value = place
        cl.user_info_by_username_v1.return_value = {"pk": "22", "username": "friend"}
        cl.video_upload_to_story.side_effect = publish
        cl.direct_send_video.side_effect = send
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            for op in ("upload_video", "upload_reel", "upload_story_video"):
                with self.subTest(op=op):
                    options = {"link": "https://example.com/video"} if op == "upload_story_video" else {}
                    if op == "upload_reel":
                        options = {"location": "25", "taggedUsername": "@friend"}
                    response = self.post(op, slot="a", text="Test video", **fields, **options)
                    self.assertEqual(response.json["id"], "77_11")
            mixed = self.post("upload_album", slot="a", text="Mixed album", items=[
                {"kind": "photo", "data": fields["cover"]},
                {"kind": "video", "data": fields["video"], "cover": fields["cover"]},
            ])
            self.assertEqual(mixed.json["id"], "88_11")
            response = self.post("send_video", slot="a", id="44", video=fields["video"])
            self.assertEqual(response.json["id"], "8")
        for method in (cl.video_upload, cl.clip_upload, cl.video_upload_to_story, cl.direct_send_video):
            method.assert_called_once()
        self.assertEqual(str(cl.video_upload_to_story.call_args.kwargs["links"][0].webUri), "https://example.com/video")
        self.assertIs(cl.clip_upload.call_args.kwargs["location"], place)
        self.assertEqual(cl.clip_upload.call_args.kwargs["usertags"][0].user.pk, "22")
        cl.location_info_v1.assert_called_once_with(25)
        self.assertEqual(len(temporary_paths), 10)
        self.assertTrue(all(not path.exists() for path in temporary_paths))

    def test_video_upload_rejects_unrecognized_file_before_upload(self):
        self.cookie()
        cl = Mock(spec=x.Client)
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "client", return_value=cl):
            response = self.post("upload_reel", slot="a", video="bm90LXZpZGVv")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json, {"error": "VIDEO_INPUT"})
        cl.clip_upload.assert_not_called()

    def test_login_rate_limit_reports_remaining_window_without_blocking_status(self):
        key = ("login", "owner")
        with x.limit_lock:
            x.limits[key] = [950.1, 960, 970, 980, 990]
        with patch.object(x, "site_owner", return_value=("owner", "session")), \
             patch.object(x.time, "monotonic", return_value=1000):
            response = self.post("login", username="sample", password="mock")
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.headers["Retry-After"], "251")
            self.assertEqual(response.json, {"error": "RATE_LIMIT", "retryScope": "login"})
            self.assertEqual(self.post("status").status_code, 200)

    def test_instagram_not_found_errors_map_to_missing_content_without_upstream_details(self):
        self.cookie()
        errors = (
            x.ig.MediaNotFound("upstream details"),
            x.ig.UserNotFound("upstream details"),
            x.ig.HighlightNotFound("upstream details"),
            x.ig.DirectMessageNotFound("upstream details"),
        )
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "dispatch", side_effect=errors):
            for op in ("post", "profile", "highlight", "thread"):
                with self.subTest(op=op):
                    response = self.post(op, slot="a", id="44")
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(response.json, {"error": "NOT_FOUND"})

    def test_rate_errors_have_retry_after(self):
        self.cookie()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(x, "dispatch", side_effect=x.ig.RateLimitError()):
            response = self.post("feed", slot="a")
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers.get("Retry-After"), "60")

    def test_instagram_retry_after_supports_seconds_and_http_dates(self):
        self.cookie()
        for header in ("120", "Thu, 01 Jan 1970 00:02:00 GMT"):
            with self.subTest(header=header):
                upstream = x.requests.Response()
                upstream.status_code = 429
                upstream.headers["Retry-After"] = header
                error = x.ig.RateLimitError(response=upstream)
                with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
                    x, "dispatch", side_effect=error
                ), patch.object(x.time, "time", return_value=0):
                    response = self.post("feed", slot="a")
                self.assertEqual(response.status_code, 429)
                self.assertEqual(response.headers["Retry-After"], "120")

    def test_verification_code_requires_a_live_challenge_for_the_same_user(self):
        instance = x.client()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", return_value=instance
        ) as factory, patch.object(instance, "login", side_effect=x.ig.TwoFactorRequired("Verification")) as login:
            expired = self.post("login", username="sample", password="mock", code="123456")
            self.assertEqual(expired.json, {"error": "VERIFY_EXPIRED"})
            factory.assert_not_called()
            self.assertEqual(self.post("login", username="sample", password="mock").json["error"], "TWO_FACTOR")
            mismatch = self.post("login", username="other", password="mock", code="123456")
            self.assertEqual(mismatch.json, {"error": "VERIFY_EXPIRED"})
        login.assert_called_once_with("sample", "mock", verification_code="")

    def test_two_factor_uses_standard_login_with_password_and_code(self):
        initial, restored = x.client(), x.client()
        challenge = x.ig.TwoFactorRequired("verification required")
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", side_effect=[initial, restored]
        ) as factory, patch.object(initial, "login", side_effect=challenge):
            response = self.post("login", username="test", password="sample-password")
            self.assertEqual(response.json, {"error": "TWO_FACTOR", "passwordRequired": True})
            with patch.object(restored, "login", return_value=True) as login, patch.object(
                type(restored), "user_id", new_callable=PropertyMock, return_value=11,
            ):
                response = self.post("login", username="test", password="sample-password", code="123456")
            self.assertEqual(response.json, {"slot": "a"})
            login.assert_called_once_with("test", "sample-password", verification_code="123456")
            self.assertIsNotNone(factory.call_args.args[0])

    def test_profile_verification_requests_code_and_submits_it_through_login(self):
        initial, restored = x.client(), x.client()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", side_effect=[initial, restored]
        ) as factory, patch.object(
            initial, "bloks_caa_login",
            side_effect=lambda **_: initial.challenge_code_handler("test", None),
        ):
            response = self.post("login", username="test", password="sample-password")
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json, {"error": "TWO_FACTOR", "passwordRequired": True})
            with patch.object(restored, "login", return_value=True) as login, patch.object(
                type(restored), "user_id", new_callable=PropertyMock, return_value=11,
            ):
                response = self.post("login", username="test", password="sample-password", code="123456")
            self.assertEqual(response.json, {"slot": "a"})
            login.assert_called_once_with("test", "sample-password", verification_code="123456")
            self.assertIsNotNone(factory.call_args.args[0])

    def test_login_diagnostic_omits_credentials_and_raw_instagram_errors(self):
        instance = x.client()
        error = x.ig.BadPassword("sensitive upstream detail", response=Mock(status_code=400))
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", return_value=instance
        ), patch.object(instance, "login", side_effect=[x.ig.TwoFactorRequired("Verification"), error]):
            self.assertEqual(self.post("login", username="private_user", password="private_password").json["error"], "TWO_FACTOR")
            with self.assertLogs(x.app.logger, "WARNING") as logs:
                response = self.post("login", username="private_user", password="private_password", code="123456")
        self.assertEqual(response.json, {"error": "LOGIN_FAILED"})
        entry, = logs.output
        self.assertIn("stage=instagram_code result=LOGIN_FAILED http=401 error_type=BadPassword upstream_http=400", entry)
        for value in ("private_user", "private_password", "123456", "sensitive upstream detail"):
            self.assertNotIn(value, entry)

    def test_caa_fallback_logs_status_and_allowlisted_stages_only(self):
        instance = x.client()
        error = x.ig.ClientNeedsUpgradeError(response=Mock(status_code=400))
        error.caa_initial_outcome = {"result": "private Instagram payload"}
        error.caa_initial_response = Mock(status_code=200)

        def instagram_request(_client, endpoint, *args, **kwargs):
            instance.last_response = Mock(status_code=200 if endpoint.startswith("bloks/") else 400)
            if endpoint == "accounts/login/":
                raise error

        def login(*args, **kwargs):
            instance.private_request("bloks/async_action/com.bloks.www.bloks.caa.login.async.send_login_request/")
            instance.private_request("unknown/private/path/")
            instance.private_request("accounts/login/")

        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", return_value=instance
        ), patch.object(instance, "login", side_effect=login), patch.object(
            x.Client, "private_request", autospec=True, side_effect=instagram_request
        ), self.assertLogs(x.app.logger, "WARNING") as logs:
            response = self.post("login", username="test", password="example-password")
        self.assertEqual(response.json, {"error": "IG_CLIENT_UPGRADE"})
        entry, = logs.output
        self.assertIn("caa_fallback=True caa_initial_http=200", entry)
        self.assertIn("steps=caa_credentials:200,legacy_credentials:400", entry)
        self.assertNotIn("private", entry)

    def test_upgrade_rejection_is_not_reported_as_connection_failure(self):
        instance = x.client()
        with patch.object(x, "site_owner", return_value=("owner", "session")), patch.object(
            x, "client", return_value=instance
        ), patch.object(instance, "login", side_effect=x.ig.ClientNeedsUpgradeError()):
            response = self.post("login", username="test", password="sample-password")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json, {"error": "IG_CLIENT_UPGRADE"})
