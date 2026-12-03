"""Read the tested server/plugin pins and update them from a stable Jellyfin tag."""

import argparse
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROPS = ROOT / "Directory.Build.props"
TEST_CONTAINER = ROOT / "deploy/jellyfin-danmaku.container"


def numeric_parts(version):
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", version):
        raise ValueError(f"Expected a numeric version, got {version!r}")
    parts = [int(part) for part in version.split(".")]
    return tuple(parts + [0] * (4 - len(parts)))


def read_pins():
    props = ET.parse(PROPS)
    return {
        key: props.findtext(f"./PropertyGroup/{key}")
        for key in ("JellyfinVersion", "JellyfinImageTag", "PluginVersion")
    }


def set_server(tag):
    if not re.fullmatch(r"v[0-9]+(?:\.[0-9]+){1,2}", tag):
        raise ValueError(f"Expected a stable upstream release tag, got {tag!r}")
    image = tag.removeprefix("v")
    new = numeric_parts(image)
    old = numeric_parts(read_pins()["JellyfinImageTag"])
    if new < old:
        raise ValueError("Refusing to move the server pin backwards")
    nuget = ".".join(map(str, new[:3]))
    contents = PROPS.read_text()
    for element, value in (("JellyfinVersion", nuget), ("JellyfinImageTag", image)):
        contents, count = re.subn(
            rf"<{element}>[^<]*</{element}>", f"<{element}>{value}</{element}>", contents
        )
        if count != 1:
            raise ValueError(f"Expected exactly one {element} element")
    service, count = re.subn(
        r"(?m)^Image=docker\.io/jellyfin/jellyfin:[^\s]+$",
        f"Image=docker.io/jellyfin/jellyfin:{image}", TEST_CONTAINER.read_text(),
    )
    if count != 1:
        raise ValueError("Expected one official Jellyfin image in the test service")
    PROPS.write_text(contents)
    TEST_CONTAINER.write_text(service)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="command", required=True)
    read = subcommands.add_parser("get")
    read.add_argument("key", choices=read_pins())
    update = subcommands.add_parser("set-server")
    update.add_argument("tag")
    args = parser.parse_args()
    if args.command == "get":
        print(read_pins()[args.key])
    else:
        set_server(args.tag)
