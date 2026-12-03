"""Integration checks using the actual Jellyfin authentication and configuration APIs."""
import secrets


def check_sources(admin, sender, outsider, restricted, second_device, item, episodes):
    provider = "/Danmaku/Sources/Provider"
    item_path = "/Danmaku/Sources/Items/" + item
    override = item_path + "/Override"
    preference = item_path + "/Preference"
    read = item_path + "/Comments"
    settings = "/Danmaku/Settings"
    def configure(mode):
        admin.call("PUT", provider, {"baseUrl": f"http://127.0.0.1:19491/{mode}/fixture/api/v2"}, expected=204)

    outsider.call("GET", provider, expected=403)
    sender.call("PUT", override, {"episodeId": 121}, expected=403)
    restricted.call("GET", item_path + "/Candidates", expected=404)
    restricted.call("GET", preference, expected=404)
    restricted.call("PUT", preference, {"kind": "dandanplay", "episodeId": 121}, expected=404)
    restricted.call("GET", read, expected=404)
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
    assert matched["status"] == "matched" and matched["episodeId"] == 120 and matched["binding"] == "auto"
    assert matched["comments"] == [{"p": "1.25,1,16777215,fixture", "m": "Public source 120", "cid": "45"}]
    assert sender.call("GET", read) == matched
    assert sender.call("GET", read + "?chConvert=1")["comments"][0]["m"] == "简体弹幕 120"
    assert sender.call("GET", read + "?chConvert=2")["comments"][0]["m"] == "繁體彈幕 120"
    assert sender.call("GET", read + "?chConvert=0") == matched
    sender.call("GET", read + "?chConvert=3", expected=400)
    selected = {"episodeId": 121, "kind": "dandanplay"}
    clear = {"episodeId": None}
    assert sender.call("GET", preference)["locked"] is False
    sender.call("PUT", preference, selected, expected=204)
    stored = second_device.call("GET", preference)
    assert not stored["locked"] and stored["kind"] == "dandanplay" and stored["episodeId"] == 121
    custom = sender.call("GET", read)
    assert custom["status"] == "personal" and custom["binding"] == "personal"
    assert custom["comments"][0]["m"] == "Public source 121"
    auto = outsider.call("GET", read)
    assert auto["binding"] == "auto" and auto["comments"][0]["m"] == "Public source 120"
    assert second_device.call("GET", read) == custom
    admin.call("PUT", override, {"kind": "dandanplay", "episodeId": 120}, expected=204)
    assert sender.call("GET", preference)["locked"]
    sender.call("PUT", preference, clear, expected=409)
    for account in (sender, outsider):
        pinned = account.call("GET", read)
        assert pinned["status"] == "manual" and pinned["binding"] == "admin" and pinned["episodeId"] == 120
    admin.call("PUT", override, clear, expected=204)
    restored = second_device.call("GET", read)
    assert restored["binding"] == "personal" and restored["episodeId"] == 121
    second_device.call("PUT", preference, clear, expected=204)
    assert sender.call("GET", read)["binding"] == "auto"

    # Two episodes from the same season have separate personal selections.
    first, second = ["/Danmaku/Sources/Items/" + episode for episode in episodes]
    sender.call("PUT", first + "/Preference", selected, expected=204)
    assert second_device.call("GET", first + "/Comments")["episodeId"] == 121
    assert sender.call("GET", second + "/Preference").get("episodeId") is None
    assert outsider.call("GET", first + "/Preference").get("episodeId") is None
    second_device.call("PUT", first + "/Preference", clear, expected=204)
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
    options = sender.call("GET", item_path + "/Candidates")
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
    print("Verified automatic, personal and locked sources, account and episode isolation, and provider settings.")
