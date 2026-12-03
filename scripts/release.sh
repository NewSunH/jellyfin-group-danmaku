#!/usr/bin/env bash
# Invoked after the tag's actual package has passed the Docker smoke test.
set -euo pipefail
tag="${1:?release tag}"
archive="${2:?tested zip}"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
latest="$(gh release list --repo "$GITHUB_REPOSITORY" --exclude-drafts --exclude-pre-releases \
    --limit 1 --json tagName --jq '.[0].tagName // empty')"
previous=()
if [[ -n "$latest" ]]; then
    mkdir "$work/previous"
    gh release download "$latest" --repo "$GITHUB_REPOSITORY" \
       --pattern manifest.json --pattern 'Danmaku_*.zip' --dir "$work/previous"
    python3 scripts/package.py verify "$work/previous/manifest.json" \
       "$work"/previous/Danmaku_*.zip "$GITHUB_REPOSITORY" "$latest"
    if [[ "$latest" = "$tag" ]]; then
        echo "Release $tag is already published and its catalog MD5 is valid."
        exit 0
    fi
    previous=(--previous "$work/previous/manifest.json")
fi
python3 scripts/package.py manifest "$archive" "$GITHUB_REPOSITORY" "$tag" \
    "$work/manifest.json" "${previous[@]}"

# Keep the prior catalog accessible until both assets are in place.
if gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json isDraft > "$work/existing" 2>/dev/null; then
    jq -e '.isDraft == true' "$work/existing" >/dev/null
else
    gh release create "$tag" --repo "$GITHUB_REPOSITORY" --verify-tag --draft \
       --title "Danmaku $tag" --generate-notes
fi
gh release upload "$tag" --repo "$GITHUB_REPOSITORY" "$archive" "$work/manifest.json" --clobber
gh release edit "$tag" --repo "$GITHUB_REPOSITORY" --draft=false --latest
