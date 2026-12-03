"""Integration checks using the actual Jellyfin authentication and configuration APIs."""
import secrets


def check_sources(admin, sender, outsider, item):
    provider = "/Danmaku/Sources/Provider"
    item_path = "/Danmaku/Sources/Items/" + item
    override = item_path + "/Override"
    read = item_path + "/Comments"
    settings = "/Danmaku/Settings"
    def configure(mode):
        admin.call("PUT", provider, {"baseUrl": f"http://127.0.0.1:19491/{mode}/fixture/api/v2"}, expected=204)

    outsider.call("GET", provider, expected=403)
    sender.call("PUT", override, {"episodeId": 121}, expected=403)
    assert sender.call("GET", read)["status"] == "unconfigured"
    # No request to the official service; only exercise masked storage/rotation.
    secret = secrets.token_urlsafe(24)
    official = {"baseUrl": "https://api.dandanplay.net", "appId": "ci-app"}
    admin.call("PUT", provider, {**official, "appSecret": secret}, expected=204)
    stored = admin.call("GET", provider)
    assert stored["hasSecret"] is True and secret not in str(stored)
    admin.call("PUT", provider, official, expected=204)
    assert admin.call("GET", provider)["hasSecret"]
    configure("normal")
    assert admin.call("GET", provider)["hasSecret"] is False
    matched = sender.call("GET", read)
    assert matched["status"] == "matched" and matched["episodeId"] == 120, matched["status"]
    assert matched["comments"] == [{"p": "1.25,1,16777215,fixture", "m": "Public source 120", "cid": "45"}]
    assert sender.call("GET", read) == matched
    assert sender.call("GET", read + "?chConvert=1")["comments"][0]["m"] == "简体弹幕 120"
    assert sender.call("GET", read + "?chConvert=2")["comments"][0]["m"] == "繁體彈幕 120"
    assert sender.call("GET", read + "?chConvert=0") == matched
    sender.call("GET", read + "?chConvert=3", expected=400)
    configure("fallback")
    fallback = sender.call("GET", read)
    assert fallback["status"] == "matched" and fallback["episodeId"] == 121 and fallback["comments"]
    admin.call("PUT", override, {"episodeId": 120}, expected=204)
    strict = sender.call("GET", read)
    assert strict["status"] == "manual" and strict["episodeId"] == 120 and not strict["comments"]
    admin.call("PUT", override, {"episodeId": None}, expected=204)
    configure("empty")
    assert sender.call("GET", read)["status"] == "empty"
    configure("ambiguous")
    assert sender.call("GET", read)["status"] == "ambiguous"
    options = admin.call("GET", item_path + "/Candidates")
    assert {c["episodeId"] for c in options["candidates"]} == {120, 121}
    admin.call("PUT", override, {"episodeId": 121, "kind": "dandanplay"}, expected=204)
    manual = sender.call("GET", read)
    assert manual["status"] == "manual" and manual["comments"][0]["m"] == "Public source 121"
    for mode in ["internal", "off"]:
        admin.call("PUT", settings, {"mode": mode}, expected=204)
        blocked = sender.call("GET", read)
        assert blocked["status"] == "disabled" and not blocked["comments"]
    admin.call("PUT", settings, {"mode": "all"}, expected=204)
    admin.call("PUT", override, {"episodeId": None}, expected=204)
    assert sender.call("GET", read)["status"] == "ambiguous"
    print("Verified metadata matching, candidate choice, persisted override, masked credentials and source modes.")
