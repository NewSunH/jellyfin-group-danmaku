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
    configure("limited")
    assert sender.call("GET", read)["status"] == "unavailable"
    configure("catalog")
    film = sender.call("GET", read)
    assert (film["status"], film["episodeId"]) == ("matched", 120)
    for path, episode_id in ((first, 120), (second, 121)):
        episode = sender.call("GET", path + "/Comments?chConvert=1")
        assert (episode["status"], episode["episodeId"]) == ("matched", episode_id)
        assert episode["comments"][0]["m"] == f"简体弹幕 {episode_id}"
    assert 122 in {c["episodeId"] for c in sender.call("GET", first + "/Candidates")["candidates"]}
    admin.call("PUT", first + "/Override", {"episodeId": 122}, expected=204)
    extra = sender.call("GET", first + "/Comments")
    assert (extra["status"], extra["episodeId"]) == ("manual", 122)
    admin.call("PUT", first + "/Override", {"episodeId": None}, expected=204)
    configure("normal")
    alternate = "http://127.0.0.1:19491/catalog/fixture/api/v2"
    lookup = {"baseUrl": alternate, "title": "修正片名", "episodeNumber": 7}
    sender.call("POST", first + "/Candidates", lookup, expected=403)
    choices = admin.call("POST", first + "/Candidates", lookup)
    assert [c["episodeId"] for c in choices["candidates"]] == [122]
    binding = {"episodeId": 122, "kind": "dandanplay", "baseUrl": alternate}
    sender.call("PUT", first + "/Preference", binding, expected=400)
    admin.call("PUT", first + "/Override", {**binding, "baseUrl": "invalid"}, expected=400)
    admin.call("PUT", first + "/Override", binding, expected=204)
    assert admin.call("GET", first + "/Override")["baseUrl"] == alternate
    pinned = outsider.call("GET", first + "/Comments")
    assert pinned["binding"] == "admin" and pinned["comments"][0]["m"] == "Catalog correction 122"
    assert "baseUrl" not in outsider.call("GET", first + "/Preference")
    assert admin.call("GET", second + "/Override").get("episodeId") is None
    assert sender.call("GET", read)["comments"][0]["m"] == "Public source 120"
    admin.call("PUT", first + "/Override", clear, expected=204)
    assert sender.call("GET", first + "/Comments")["binding"] == "auto"
    # The localized name returns only one platform. The original title returns both, with an overlapping comment.
    movie = admin.call("GET", "/Items/" + item)
    movie["OriginalTitle"] = "星轨"
    admin.call("POST", "/Items/" + item, movie, expected=204)
    configure("aliases")
    combined = sender.call("GET", read)
    assert [s["episodeId"] for s in combined["sources"]] == [120, 121] and combined["retryAfterSeconds"] == 0
    assert [c["m"] for c in combined["comments"]] == ["Shared copy", "Public source 120", "Public source 121"]
    for convert in (1, 2):
        partial = sender.call("GET", read + f"?chConvert={convert}")
        assert partial["status"] == "matched" and [s["episodeId"] for s in partial["sources"]] == [121]
        assert 0 < partial["retryAfterSeconds"] <= 60
    admin.call("PUT", override, selected, expected=204)
    for viewer in (sender, outsider):
        locked = viewer.call("GET", read)
        assert locked["binding"] == "admin" and locked["episodeId"] == 121
        assert "Public source 120" not in [c["m"] for c in locked["comments"]]
    admin.call("PUT", override, clear, expected=204)
    assert len(outsider.call("GET", read)["sources"]) == 2
    print("Verified automatic, personal and locked sources, account and episode isolation, and provider settings.")
