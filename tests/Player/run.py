"""Run the stand-alone player regression in Firefox, listening only on loopback."""
import json
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FILES = {
    "/": (ROOT / "tests/Player/submission.html", "text/html"),
    "/groups.js": (ROOT / "src/Jellyfin.Plugin.Danmaku/Groups/groups.js", "text/javascript"),
}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in FILES:
            self.send_error(404)
            return
        path, kind = FILES[self.path]
        self.send_response(200)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.end_headers()
        self.wfile.write(path.read_bytes())

    def do_POST(self):
        if self.path != "/result":
            self.send_error(404)
            return
        self.server.result = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


with HTTPServer(("127.0.0.1", 0), Handler) as server, tempfile.TemporaryDirectory() as profile:
    server.timeout = 0.5
    server.result = None
    address = f"http://127.0.0.1:{server.server_port}/"
    browser = subprocess.Popen(["firefox", "--headless", "--no-remote", "--profile", profile, address],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 50
        while server.result is None and browser.poll() is None and time.monotonic() < deadline:
            server.handle_request()
        if server.result != {"passed": True}:
            raise SystemExit(f"Firefox player test failed: {server.result or 'no result received'}")
        print("Firefox verified control mounting, policy recovery, submission time, formats, retries and refresh races.")
    finally:
        browser.terminate()
        try:
            browser.wait(timeout=8)
        except subprocess.TimeoutExpired:
            browser.kill()
            browser.wait()
