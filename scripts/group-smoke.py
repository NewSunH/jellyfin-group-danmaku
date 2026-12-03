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


def find_movie(admin):
    options = {"TypeOptions": [{"Type": "Movie", "MetadataFetchers": [], "ImageFetchers": []}],
               "EnableInternetProviders": False, "DisabledSubtitleFetchers": []}
    params = urlencode({"name": "Danmaku CI", "collectionType": "movies", "paths": "/tmp/danmaku-ci-media",
                        "refreshLibrary": "false"})
    admin.call("POST", "/Library/VirtualFolders?" + params, {"LibraryOptions": options}, expected=204)
    deadline = time.monotonic() + 120
    next_refresh = 0
    while time.monotonic() < deadline:
        rows = admin.call("GET", "/Items?Recursive=true&IncludeItemTypes=Movie&Fields=MediaSources")["Items"]
        for item in rows:
            if item.get("MediaSources") and item["MediaSources"][0].get("RunTimeTicks"):
                return item["Id"], item["MediaSources"][0]["Id"]
        # Finishing the setup wizard starts a scan of the empty library. A new
        # refresh can be coalesced into that scan; request it again after it exits.
        if time.monotonic() >= next_refresh:
            tasks = admin.call("GET", "/ScheduledTasks")
            if not any(t.get("Key") == "RefreshLibrary" and t["State"] != "Idle" for t in tasks):
                admin.call("POST", "/Library/Refresh", expected=204)
            next_refresh = time.monotonic() + 8
        time.sleep(1)
    raise RuntimeError("The generated movie was not indexed with its media source")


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
    item, source = find_movie(admin)

    def create_user(name):
        password = secrets.token_urlsafe(24)
        user = admin.call("POST", "/Users/New", {"Name": name, "Password": password})
        session = Session(base)
        session.login(name, password)
        return user["Id"], session

    membership = "/Danmaku/Group/MembershipPolicy"
    assert admin.call("GET", membership) == {"mode": "denylist", "userIds": []}
    a_id, sender = create_user("sender")
    outsider_id, outsider = create_user("outsider")
    members = "/Danmaku/Group/Members"
    comments = f"/Danmaku/Group/Items/{item}/Comments"
    url = comments + "?" + urlencode({"mediaSourceId": source})
    assert sender.call("GET", url) == outsider.call("GET", url) == []
    Session(base).call("GET", membership, expected=401)
    outsider.call("GET", membership, expected=403)
    outsider.call("PUT", membership, {"mode": "denylist", "userIds": []}, expected=403)
    admin.call("PUT", membership, {"mode": "invalid", "userIds": []}, expected=400)
    admin.call("PUT", membership, {"mode": "denylist", "userIds": [str(uuid.uuid4())]}, expected=400)
    admin.call("PUT", membership, {"mode": "denylist", "userIds": [outsider_id]}, expected=204)
    b_id, reader = create_user("reader")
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
    Session(base).call("GET", url, expected=401)
    Session(base).call("POST", url, payload, expected=401)
    sender.call("GET", comments + "?mediaSourceId=missing", expected=404)
    reader.call("GET", members, expected=403)
    effective = {uuid.UUID(i) for i in admin.call("GET", members)}
    assert uuid.UUID(a_id) in effective and uuid.UUID(b_id) in effective and uuid.UUID(outsider_id) not in effective
    admin.call("PUT", membership, {"mode": "allowlist", "userIds": []}, expected=204)
    for session in (admin, sender, outsider):
        session.call("GET", url, expected=403)
    sender.call("POST", url, payload, expected=403)
    admin.call("PUT", membership, {"mode": "allowlist", "userIds": [a_id, b_id]}, expected=204)
    assert reader.call("GET", url) == reader_rows
    outsider.call("GET", url, expected=403)
    policy = admin.call("GET", f"/Users/{b_id}")["Policy"]
    policy.update(EnableAllFolders=False, EnabledFolders=[], BlockedMediaFolders=[])
    admin.call("POST", f"/Users/{b_id}/Policy", policy, expected=204)
    reader.call("GET", url, expected=404)
    reader.call("POST", url, payload, expected=404)
    admin.call("PUT", members, [a_id], expected=204)
    saved = admin.call("GET", membership)
    assert saved["mode"] == "allowlist" and [uuid.UUID(id_) for id_ in saved["userIds"]] == [uuid.UUID(a_id)]
    reader.call("GET", url, expected=403)
    assert sender.call("GET", url) == sender_rows
    settings = "/Danmaku/Settings"
    assert sender.call("GET", settings) == {"mode": "all"}
    sender.call("PUT", settings, {"mode": "off"}, expected=403)
    admin.call("PUT", settings, {"mode": "unknown"}, expected=400)
    admin.call("PUT", settings, {"mode": "internal"}, expected=204)
    assert sender.call("GET", url) == sender_rows
    admin.call("PUT", settings, {"mode": "off"}, expected=204)
    sender.call("GET", url, expected=403)
    sender.call("POST", url, payload, expected=403)
    admin.call("PUT", settings, {"mode": "all"}, expected=204)
    check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "tests/Sources/check.py"))
    check["check_sources"](admin, sender, outsider, item)
    print("Verified membership, library access, styled comments, per-viewer ownership and idempotent replay.")


if __name__ == "__main__":
    exercise(*sys.argv[1:])
