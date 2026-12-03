#!/usr/bin/env bash
# Propose the exact tree that was tested, preserving any maintainer commits.
set -euo pipefail
branch="automation/jellyfin-$UPSTREAM_TAG"
base_commit="$(git rev-parse HEAD)"
pins=(Directory.Build.props deploy/jellyfin-danmaku.container)
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
python3 scripts/versions.py set-server "$UPSTREAM_TAG"
git add -- "${pins[@]}"
if git diff --cached --quiet; then exit 0; fi
tested_tree="$(git write-tree)"
if git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    git restore --staged --worktree -- "${pins[@]}"
    git switch -c "$branch" "origin/$branch"
    if ! git diff --quiet HEAD "$tested_tree"; then
        git merge --no-edit --no-ff --no-commit "$base_commit"
        python3 scripts/versions.py set-server "$UPSTREAM_TAG"
        git add -- "${pins[@]}"
        if [[ "$(git write-tree)" != "$tested_tree" ]]; then
            echo "::error::The existing proposal branch has independent changes. Review it before retrying."
            exit 1
        fi
        git commit -m "Refresh Jellyfin $UPSTREAM_TAG compatibility proposal"
        git push origin "HEAD:refs/heads/$branch"
    fi
else
    git switch -c "$branch"
    git commit -m "Test against Jellyfin $UPSTREAM_TAG"
    git push origin "HEAD:refs/heads/$branch"
fi

title="Jellyfin $UPSTREAM_TAG compatibility update"
body="$RUNNER_TEMP/jellyfin-update.md"
compare="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/compare/$BASE...$branch?expand=1"
{
    echo "The packaged plug-in passed the build and startup checks against Jellyfin $UPSTREAM_TAG."
    echo
    echo "[Review the NuGet and container image changes]($compare) and test playback before releasing."
    echo
    echo "Tested base commit: \`$base_commit\`."
} > "$body"
# Match only this bot's exact version-specific issue, including a closed one.
existing="$(gh issue list --repo "$GITHUB_REPOSITORY" --state all --search "\"$title\" in:title" \
    --json number,title,author,body,state | jq --arg title "$title" \
    '[.[] | select(.title == $title and (.author.login == "github-actions[bot]" or .author.login == "app/github-actions"))] | first // empty')"
if [[ -z "$existing" ]]; then
    gh issue create --repo "$GITHUB_REPOSITORY" --title "$title" --body-file "$body"
elif [[ "$(jq -r '.state' <<< "$existing")" == "OPEN" && "$(jq -r '.body' <<< "$existing")" != "$(cat "$body")" ]]; then
    number="$(jq -r '.number' <<< "$existing")"
    gh issue edit "$number" --repo "$GITHUB_REPOSITORY" --body-file "$body"
fi
echo "[Review $UPSTREAM_TAG]($compare)" >> "$GITHUB_STEP_SUMMARY"
