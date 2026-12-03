"""Create a Jellyfin plug-in zip, or build its catalog using past published versions."""

import argparse
import hashlib
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from versions import ROOT, numeric_parts, read_pins

GUID = "eacf6d84-f801-414b-b699-10aa9c6d72e4"
DLL = "Jellyfin.Plugin.Danmaku.dll"


def package(publish_dir, out):
    plugin_version = read_pins()["PluginVersion"]
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"Danmaku_{plugin_version}.zip"
    assets = {
        DLL: publish_dir / DLL,
        "LICENSE": ROOT / "LICENSE",
        "licenses/Izumiko-MIT.txt": ROOT / "vendor/jellyfin-danmaku/LICENSE",
    }
    notices = ROOT / "THIRD_PARTY_NOTICES.md"
    if notices.is_file():
        assets[notices.name] = notices
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, source in assets.items():
            archive.write(source, name)
    print(path)


def checksum(archive):
    # Jellyfin's catalog protocol uses MD5 for the downloaded zip.
    return hashlib.md5(archive.read_bytes(), usedforsecurity=False).hexdigest()


def verify_published(catalog_file, archive, repository, tag):
    catalog = json.loads(catalog_file.read_text())
    if len(catalog) != 1 or catalog[0]["guid"] != GUID:
        raise ValueError("Unexpected package in published catalog")
    source = f"https://github.com/{repository}/releases/download/{tag}/{archive.name}"
    versions = [v for v in catalog[0]["versions"] if v["sourceUrl"] == source]
    if len(versions) != 1 or versions[0]["checksum"].lower() != checksum(archive):
        raise ValueError(f"Published archive does not match the catalog MD5 for {tag}")


def manifest(archive, repository, tag, previous, out):
    pins = read_pins()
    version = pins["PluginVersion"]
    if not tag.startswith("v") or numeric_parts(tag[1:]) != numeric_parts(version):
        raise ValueError(f"Release tag {tag} must match PluginVersion {version}")
    if archive.name != f"Danmaku_{version}.zip":
        raise ValueError(f"Unexpected zip filename for {version}: {archive.name}")
    owner, repo = repository.split("/")
    release = f"https://github.com/{owner}/{repo}/releases"
    entry = {
        "guid": GUID,
        "name": "Danmaku",
        "owner": owner,
        "overview": "Display danmaku and share timed comments with your group.",
        "description": "Adds an overlay and private group comments to Jellyfin Web.",
        "category": "General",
        "versions": [],
    }
    if previous:
        catalog = json.loads(previous.read_text())
        if len(catalog) != 1 or catalog[0]["guid"] != GUID:
            raise ValueError("The preceding release manifest is for a different plug-in")
        entry["versions"] = catalog[0]["versions"]
        if any(numeric_parts(v["version"]) >= numeric_parts(version) for v in entry["versions"]):
            raise ValueError("Published plug-in versions must strictly increase")
    entry["versions"].insert(0, {
        "version": version,
        "targetAbi": ".".join(map(str, numeric_parts(pins["JellyfinVersion"]))),
        "sourceUrl": f"{release}/download/{tag}/{archive.name}",
        "checksum": checksum(archive),
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "changelog": f"{release}/tag/{tag}",
    })
    out.write_text(json.dumps([entry], indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    pack = commands.add_parser("zip")
    pack.add_argument("publish_dir", type=Path)
    pack.add_argument("out", type=Path)
    catalog = commands.add_parser("manifest")
    catalog.add_argument("archive", type=Path)
    catalog.add_argument("repository")
    catalog.add_argument("tag")
    catalog.add_argument("out", type=Path)
    catalog.add_argument("--previous", type=Path)
    verify = commands.add_parser("verify")
    verify.add_argument("catalog", type=Path)
    verify.add_argument("archive", type=Path)
    verify.add_argument("repository")
    verify.add_argument("tag")
    args = parser.parse_args()
    if args.command == "zip":
        package(args.publish_dir, args.out)
    elif args.command == "manifest":
        manifest(args.archive, args.repository, args.tag, args.previous, args.out)
    else:
        verify_published(args.catalog, args.archive, args.repository, args.tag)
