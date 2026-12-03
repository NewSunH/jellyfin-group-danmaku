#!/usr/bin/env bash
# Install the actual distribution zip into a fresh, disposable Jellyfin instance.
set -euo pipefail
engine="${CONTAINER_ENGINE:-docker}"
archive="${1:?Usage: bash scripts/smoke.sh PLUGIN_ZIP}"
image_tag="$(python3 scripts/versions.py get JellyfinImageTag)"
work="$(mktemp -d)"
container=""
fixture=""
cleanup() {
    status=$?
    if [[ -n "$fixture" ]]; then "$engine" rm -fv "$fixture" >/dev/null || true; fi
    if [[ -n "$container" ]]; then
        if (( status != 0 )); then "$engine" logs --tail 100 "$container" >&2 || true; fi
        "$engine" rm -fv "$container" >/dev/null || true
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$work/plugin"
unzip -q "$archive" -d "$work/plugin"
hostname="danmaku-ci-$RANDOM-$RANDOM"
container="$("$engine" run --detach --hostname "$hostname" --env DANMAKU_DEFAULT_WEB_CULTURE=zh-CN --publish 127.0.0.1::8096/tcp \
    --volume "$work/plugin:/config/plugins/Danmaku:Z" "docker.io/jellyfin/jellyfin:$image_tag")"
fixture="$("$engine" run --detach --network "container:$container" \
    --volume "$PWD/tests/Sources:/fixture:ro,Z" docker.io/library/python:3.13-alpine python /fixture/provider.py)"
port="$("$engine" port "$container" 8096/tcp | head -n1)"
base="http://127.0.0.1:${port##*:}"
"$engine" exec "$container" mkdir -p /tmp/danmaku-ci-media
"$engine" exec "$container" /usr/lib/jellyfin-ffmpeg/ffmpeg -hide_banner -loglevel error \
    -f lavfi -i 'color=c=black:s=160x90:r=10:d=4' -c:v mpeg4 -threads 1 '/tmp/danmaku-ci-media/Danmaku CI (2025).mkv'
season='/tmp/danmaku-ci-episodes/Danmaku CI/Season 01'
"$engine" exec "$container" mkdir -p "$season"
for episode in 01 02; do
    "$engine" exec "$container" cp '/tmp/danmaku-ci-media/Danmaku CI (2025).mkv' "$season/Danmaku CI - S01E$episode.mkv"
done
python3 scripts/group-smoke.py "${port##*:}" "$hostname"
curl --fail --silent --show-error --retry 60 --retry-all-errors --retry-delay 2 \
    --max-time 3 --retry-max-time 150 "$base/System/Info/Public" -o "$work/server.json"
curl --fail --silent --show-error --max-time 15 "$base/web/index.html" -o "$work/index.html"
curl --fail --silent --show-error --compressed --location --max-time 15 "$base/web/" -o "$work/web.html"
asset="$(python3 - "$work" "$image_tag" <<'PY'
import json
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit


class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.plugin_sources = []
        self.culture = None

    def handle_starttag(self, tag, attrs):
        if tag == "html":
            self.culture = dict(attrs).get("data-culture")
        if tag != "script":
            return
        src = dict(attrs).get("src")
        if not src:
            return
        url = urlsplit(urljoin("/web/index.html", src))
        if not url.netloc and not url.scheme and url.path == "/Danmaku/client.js":
            self.plugin_sources.append(url.geturl())


work = Path(sys.argv[1])
server = json.loads((work / "server.json").read_text())
def version_tuple(value):
    parts = tuple(int(p) for p in value.split("."))
    return parts + (0,) * (4 - len(parts))
if version_tuple(server["Version"]) != version_tuple(sys.argv[2]):
    raise SystemExit(f"Image reports unexpected server version: {server['Version']}")
for name in ("index.html", "web.html"):
    scripts = Scripts()
    scripts.feed((work / name).read_text())
    assert scripts.culture == "zh-CN", "Expected configured default Jellyfin Web culture"
    if len(scripts.plugin_sources) != 1:
        raise SystemExit(f"Expected one Danmaku script tag in {name}, saw {scripts.plugin_sources!r}")
print(scripts.plugin_sources[0])
PY
)"
curl --fail --silent --show-error --max-time 15 "$base$asset" -o "$work/client.js"
test -s "$work/client.js"
python3 - "$work/client.js" <<'PY'
import sys
from pathlib import Path

bundle = Path(sys.argv[1]).read_bytes()
upstream = Path("vendor/jellyfin-danmaku/ede.user.js").read_bytes()
groups = Path("src/Jellyfin.Plugin.Danmaku/Groups/groups.js").read_bytes()
admin = Path("src/Jellyfin.Plugin.Danmaku/Dashboard/config-admin.js").read_bytes()
if not bundle.startswith(upstream) or not all(script and script in bundle[len(upstream):] for script in (groups, admin)):
    raise SystemExit("Served bundle is missing its renderer, group UI or administrator UI")
PY
node --check "$work/client.js"
echo "Jellyfin $image_tag loaded the plug-in and served its bundled JavaScript."
