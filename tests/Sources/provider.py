"""Fixed local provider for the disposable Jellyfin CI container. No internet or accounts."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit


class Provider(BaseHTTPRequestHandler):
    reads = {}

    def do_GET(self):
        url = urlsplit(self.path)
        parts = url.path.strip("/").split("/")
        if self.headers.get("Authorization") or self.headers.get("X-AppId"):
            self.send_error(403)
            return
        if parts[:1] not in (["normal"], ["ambiguous"], ["fallback"], ["empty"], ["catalog"], ["limited"], ["aliases"]) or parts[1:4] != ["fixture", "api", "v2"]:
            self.send_error(404)
            return
        if parts[4:] == ["search", "episodes"]:
            if parts[0] in ("catalog", "limited"):
                self.send_error(404 if parts[0] == "catalog" else 429)
                return
            title = parse_qs(url.query).get("anime", [""])[0]
            if not title.startswith("Danmaku CI") and not (parts[0] == "aliases" and title == "星轨"):
                self.send_error(400)
                return
            def hit(number, source="bilibili"):
                return {"animeTitle": f"Danmaku CI (2025)【电影】from {source}", "typeDescription": "电影",
                        "episodes": [{"episodeId": number, "episodeTitle": f"【{source}】完整版"}]}
            rows = [hit(120)]
            if parts[0] == "ambiguous":
                rows.append(hit(121))
            elif parts[0] in ("fallback", "empty"):
                rows.append(hit(121, "bahamut"))
            elif parts[0] == "aliases" and title == "星轨":
                other = hit(121, "bahamut")
                other["animeTitle"] = "星轨 (2025)【电影】from bahamut"
                rows.append(other)
            result = {"success": True, "animes": rows}
        elif parts[4:] == ["search", "anime"] and parts[0] in ("catalog", "limited"):
            keyword = parse_qs(url.query).get("keyword", [""])[0]
            if not keyword.startswith("Danmaku CI") and keyword != "修正片名":
                self.send_error(400)
                return
            result = {"success": True, "animes": [
                {"bangumiId": "show-9", "animeId": 9, "animeTitle": "星轨", "type": "tvseries"},
                {"animeId": 8, "animeTitle": "Danmaku CI", "type": "movie", "startDate": "2025-04-18T00:00:00"}]}
            if keyword == "修正片名":
                result["animes"] = [{"animeId": 99, "animeTitle": keyword, "type": "tvseries"}]
        elif parts[4:6] == ["bangumi", "99"]:
            result = {"success": True, "bangumi": {"animeId": 99, "animeTitle": "修正片名", "type": "tvseries",
                      "episodes": [{"episodeId": 122, "episodeNumber": "7", "episodeTitle": "第七集"}]}}
        elif parts[4:6] == ["bangumi", "show-9"]:
            result = {"success": True, "bangumi": {"bangumiId": "show-9", "animeTitle": "星轨", "type": "tvseries",
                      "titles": [{"title": "Danmaku CI"}], "episodes": [
                          {"episodeId": 122, "episodeNumber": "S1", "episodeTitle": "第1话 特典"},
                          {"episodeId": 120, "episodeNumber": "1", "episodeTitle": "开场"},
                          {"episodeId": 121, "episodeNumber": "2", "episodeTitle": "回家"}]}}
        elif parts[4:6] == ["bangumi", "8"]:
            result = {"success": True, "bangumi": {"animeId": 8, "animeTitle": "Danmaku CI", "type": "movie",
                      "episodes": [{"episodeId": 120, "episodeNumber": "1", "episodeTitle": "正片"},
                                   {"episodeId": 122, "episodeNumber": "C1", "episodeTitle": "预告片"}]}}
        elif len(parts) == 6 and parts[4] == "comment" and parts[5] in ("120", "121", "122"):
            assert parse_qs(url.query)["withRelated"] == ["true"]
            conversion = parse_qs(url.query)["chConvert"][0]
            label = {"0": "Public source ", "1": "简体弹幕 ", "2": "繁體彈幕 "}[conversion]
            if parts[0] == "catalog" and parts[5] == "122":
                label = "Catalog correction "
            self.reads[self.path] = self.reads.get(self.path, 0) + 1
            result = {"comments": [{"p": "1.25,1,16777215,fixture", "m": label + parts[5], "cid": 44 + self.reads[self.path]},
                                   {"p": "-1,1,16777215,user", "m": "Invalid time is discarded", "cid": 46}]}
            if parts[0] == "empty" or (parts[0] == "fallback" and parts[5] == "120"):
                result = {"comments": []}
            if parts[0] == "aliases":
                if conversion == "1" and parts[5] == "120":
                    self.send_error(503)
                    return
                if conversion == "2" and parts[5] == "120":
                    result = {"comments": []}
                else:
                    time = "0.25" if parts[5] == "120" else "0.250"
                    result["comments"].append({"p": time + ",1,16777215,sender", "m": "Shared copy", "cid": parts[5]})
        else:
            self.send_error(404)
            return
        data = json.dumps(result, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 19491), Provider).serve_forever()
