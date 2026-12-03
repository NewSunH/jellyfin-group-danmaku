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
        if parts[:1] not in (["normal"], ["ambiguous"], ["fallback"], ["empty"]) or parts[1:4] != ["fixture", "api", "v2"]:
            self.send_error(404)
            return
        if parts[4:] == ["search", "episodes"]:
            title = parse_qs(url.query).get("anime", [""])[0]
            if not title.startswith("Danmaku CI"):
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
            result = {"success": True, "animes": rows}
        elif len(parts) == 6 and parts[4] == "comment" and parts[5] in ("120", "121"):
            conversion = parse_qs(url.query)["chConvert"][0]
            label = {"0": "Public source ", "1": "简体弹幕 ", "2": "繁體彈幕 "}[conversion]
            self.reads[self.path] = self.reads.get(self.path, 0) + 1
            result = {"comments": [{"p": "1.25,1,16777215,fixture", "m": label + parts[5], "cid": 44 + self.reads[self.path]},
                                   {"p": "-1,1,16777215,user", "m": "Invalid time is discarded", "cid": 46}]}
            if parts[0] == "empty" or (parts[0] == "fallback" and parts[5] == "120"):
                result = {"comments": []}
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
