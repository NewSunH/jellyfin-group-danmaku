"""Exercise the group API on the fresh loopback container created by smoke.sh."""

import json
from pathlib import Path
import runpy
import secrets
import sys
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


class Session:
    def __init__(self, base):
        self.base = base
        self.device = uuid.uuid4().hex
        self.token = None

    def call(self, method, path, body=None, expected=200, raw=False):
        auth = f'MediaBrowser Client="Danmaku CI", Device="Runner", DeviceId="{self.device}", Version="1"'
        if self.token:
            auth += f', Token="{self.token}"'
        request = Request(self.base + path, method=method,
                          headers={"Authorization": auth, "Content-Type": "application/json"},
                          data=json.dumps(body).encode() if body is not None else None)
        try:
            with urlopen(request, timeout=15) as response:
                status, data = response.status, response.read()
        except HTTPError as error:
            status, data = error.code, b""
        if status != expected:
            raise RuntimeError(f"{method} {path.partition('?')[0]} returned {status}, expected {expected}")
        if raw:
            return data
        return json.loads(data) if data else None

    def login(self, name, password):
        response = self.call("POST", "/Users/AuthenticateByName", {"Username": name, "Pw": password})
        self.token = response["AccessToken"]


def wait_for_wizard(admin, expected_name):
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        try:
            info = admin.call("GET", "/System/Info/Public")
        except (ConnectionError, URLError, RuntimeError, TimeoutError):
            time.sleep(1)
            continue
        if "StartupWizardCompleted" in info:
            if info["StartupWizardCompleted"] is not False or info["ServerName"] != expected_name:
                raise RuntimeError("Group test requires its own unconfigured, ephemeral Jellyfin container")
            return
        time.sleep(1)
    raise RuntimeError("Jellyfin did not finish initializing the setup wizard")


def find_media(admin):
    options = {"TypeOptions": [{"Type": kind, "MetadataFetchers": [], "ImageFetchers": []}
                               for kind in ("Movie", "Series", "Season", "Episode")],
               "EnableInternetProviders": False, "DisabledSubtitleFetchers": []}
    for collection, folder in (("movies", "/tmp/danmaku-ci-media"), ("tvshows", "/tmp/danmaku-ci-episodes")):
        params = urlencode({"name": "Danmaku CI " + collection, "collectionType": collection, "paths": folder,
                            "refreshLibrary": "false"})
        admin.call("POST", "/Library/VirtualFolders?" + params, {"LibraryOptions": options}, expected=204)
    deadline = time.monotonic() + 120
    next_refresh = 0
    while time.monotonic() < deadline:
        rows = admin.call("GET", "/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=MediaSources")["Items"]
        movies = [r for r in rows if r["Type"] == "Movie" and r.get("MediaSources")
                  and r["MediaSources"][0].get("RunTimeTicks")]
        episodes = {r.get("IndexNumber"): r["Id"] for r in rows if r["Type"] == "Episode"}
        if movies and 1 in episodes and 2 in episodes:
            return movies[0]["Id"], movies[0]["MediaSources"][0]["Id"], [episodes[1], episodes[2]]
        # Finishing the setup wizard starts a scan of the empty library. A new
        # refresh can be coalesced into that scan; request it again after it exits.
        if time.monotonic() >= next_refresh:
            tasks = admin.call("GET", "/ScheduledTasks")
            if not any(t.get("Key") == "RefreshLibrary" and t["State"] != "Idle" for t in tasks):
                admin.call("POST", "/Library/Refresh", expected=204)
            next_refresh = time.monotonic() + 8
        time.sleep(1)
    raise RuntimeError("Jellyfin did not index the generated movie and two episodes")


def peer_view(comment):
    return {key: value for key, value in comment.items() if key != "requestId"} | {"isMine": False}


def exercise(port, expected_name):
    if not expected_name.startswith("danmaku-ci-"):
        raise ValueError("Expected an ephemeral CI container name")
    base = f"http://127.0.0.1:{int(port)}"
    admin = Session(base)
    wait_for_wizard(admin, expected_name)
    admin.call("GET", "/Startup/User")
    password = secrets.token_urlsafe(24)
    admin.call("POST", "/Startup/User", {"Name": "ci-admin", "Password": password}, expected=204)
    admin.call("POST", "/Startup/Complete", expected=204)
    admin.login("ci-admin", password)
    plugins = admin.call("GET", "/Plugins")
    match = [p for p in plugins if uuid.UUID(p["Id"]) == uuid.UUID("eacf6d84-f801-414b-b699-10aa9c6d72e4")]
    assert len(match) == 1 and match[0]["Status"] == "Active", "Jellyfin must report an active Danmaku plug-in"
    config = admin.call("GET", "/web/ConfigurationPage?name=Danmaku", raw=True)
    assert all(field in config for field in [b"DanmakuGroupConfig", b"dm-mode", b"dm-provider", b"dm-source-id"])
    assert b"data-member-editor" not in config
    item, source, episodes = find_media(admin)

    def create_user(name, password):
        user = admin.call("POST", "/Users/New", {"Name": name, "Password": password})
        session = Session(base)
        session.login(name, password)
        return user["Id"], session

    preference = "/Danmaku/Group/Preference"
    enabled, disabled = {"enabled": True}, {"enabled": False}
    sender_password = secrets.token_urlsafe(24)
    a_id, sender = create_user("sender", sender_password)
    _, outsider = create_user("outsider", secrets.token_urlsafe(24))
    assert sender.call("GET", preference) == outsider.call("GET", preference) == enabled
    anonymous = Session(base)
    anonymous.call("GET", preference, expected=401)
    anonymous.call("PUT", preference, disabled, expected=401)
    sender.call("PUT", preference, {}, expected=400)
    sender.call("PUT", preference, {"enabled": None}, expected=400)
    admin.call("PUT", "/Danmaku/Group/MembershipPolicy", {"mode": "allowlist", "userIds": []}, expected=404)
    admin.call("PUT", "/Danmaku/Group/Members", [], expected=404)

    comments = f"/Danmaku/Group/Items/{item}/Comments"
    url = comments + "?" + urlencode({"mediaSourceId": source})
    assert sender.call("GET", url) == outsider.call("GET", url) == []
    # An extra query parameter cannot change which account owns this operation.
    outsider.call("PUT", preference + "?" + urlencode({"userId": a_id}), disabled, expected=204)
    assert outsider.call("GET", preference) == disabled and sender.call("GET", preference) == enabled
    b_id, reader = create_user("reader", secrets.token_urlsafe(24))
    assert reader.call("GET", preference) == enabled
    payload = {"id": str(uuid.uuid4()), "positionMs": 1000, "text": "A timed group comment"}
    comment = sender.call("POST", url, payload)
    assert comment["positionMs"] == 1000 and comment["text"] == payload["text"]
    assert comment["color"] == "#ffffff" and comment["mode"] == "scroll"
    assert comment["isMine"] is True and uuid.UUID(comment["requestId"]) == uuid.UUID(payload["id"])
    assert "authorId" not in comment
    assert sender.call("POST", url, payload) == comment, "A retry must be idempotent"
    assert reader.call("GET", url) == [peer_view(comment)], "A peer sees the comment without author identifiers"
    top_payload = dict(payload, id=str(uuid.uuid4()), mode="top", color="#F0a81C")
    top = sender.call("POST", url, top_payload)
    assert top["color"] == "#f0a81c" and top["mode"] == "top"
    assert sender.call("POST", url, dict(top_payload, color="#ffffff", positionMs=2000)) == top
    # A different author can use the same request id without aliasing either public comment.
    bottom = reader.call("POST", url, dict(top_payload, mode="bottom", color="#80ddff"))
    assert bottom["mode"] == "bottom" and bottom["color"] == "#80ddff" and bottom["isMine"]
    assert uuid.UUID(bottom["requestId"]) == uuid.UUID(top_payload["id"]) and bottom["id"] != top["id"]
    for invalid in ({"color": "#fff"}, {"color": "#fffzzz"}, {"color": "#ffffff\n"}, {"mode": "left"}):
        sender.call("POST", url, dict(payload, id=str(uuid.uuid4()), **invalid), expected=400)
    sender_rows = [comment, top, peer_view(bottom)]
    reader_rows = [peer_view(comment), peer_view(top), bottom]
    assert sender.call("GET", url) == sender_rows
    assert reader.call("GET", url) == reader_rows
    outsider.call("GET", url, expected=403)
    outsider.call("POST", url, payload, expected=403)
    anonymous.call("GET", url, expected=401)
    anonymous.call("POST", url, payload, expected=401)
    sender.call("GET", comments + "?mediaSourceId=missing", expected=404)
    sender.call("PUT", preference, disabled, expected=204)
    second_device = Session(base)
    second_device.login("sender", sender_password)
    assert second_device.call("GET", preference) == disabled and reader.call("GET", preference) == enabled
    second_device.call("GET", url, expected=403)
    sender.call("POST", url, payload, expected=403)
    assert reader.call("GET", url) == reader_rows
    second_device.call("PUT", preference, enabled, expected=204)
    assert sender.call("GET", preference) == enabled
    assert sender.call("GET", url) == sender_rows
    outsider.call("PUT", preference, enabled, expected=204)
    assert outsider.call("GET", url) == [peer_view(row) for row in (comment, top, bottom)]
    policy = admin.call("GET", f"/Users/{b_id}")["Policy"]
    policy.update(EnableAllFolders=False, EnabledFolders=[], BlockedMediaFolders=[])
    admin.call("POST", f"/Users/{b_id}/Policy", policy, expected=204)
    reader.call("GET", url, expected=404)
    reader.call("POST", url, payload, expected=404)
    settings = "/Danmaku/Settings"
    assert sender.call("GET", settings) == {"mode": "all"}
    sender.call("PUT", settings, {"mode": "off"}, expected=403)
    admin.call("PUT", settings, {"mode": "unknown"}, expected=400)
    admin.call("PUT", settings, {"mode": "internal"}, expected=204)
    assert sender.call("GET", url) == sender_rows
    admin.call("PUT", settings, {"mode": "off"}, expected=204)
    assert sender.call("GET", preference) == enabled
    sender.call("GET", url, expected=403)
    sender.call("POST", url, payload, expected=403)
    admin.call("PUT", settings, {"mode": "all"}, expected=204)
    assert sender.call("GET", url) == sender_rows
    check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "tests/Sources/check.py"))
    check["check_sources"](admin, sender, outsider, reader, second_device, item, episodes)
    print("Verified per-account preferences across sessions, library access, styled comments and idempotent replay.")


if __name__ == "__main__":
    exercise(*sys.argv[1:])
