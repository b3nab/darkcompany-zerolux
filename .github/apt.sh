#!/usr/bin/env bash
# apt-get on a runner with Ubuntu's own archive and the lists in $RUNNER_TEMP/apt-sources only.
# The runner's image lists repositories of its own besides, Microsoft's among them, and one of
# them refusing (403) failed the whole update, though nothing is installed from them. Ubuntu
# keeps its archive in sources.list up to 22.04, in sources.list.d/ubuntu.sources since 24.04.
# https://bugs.debian.org/714877 (updating a few sources: Dir::Etc::SourceParts, no list cleanup)
#   bash .github/apt.sh update
#   bash .github/apt.sh install -y --no-install-recommends <packages>
set -euo pipefail
sources="$RUNNER_TEMP/apt-sources"
mkdir -p "$sources"
if [[ -f /etc/apt/sources.list.d/ubuntu.sources ]]; then
  cp /etc/apt/sources.list.d/ubuntu.sources "$sources/"
fi
exec sudo apt-get -o Dir::Etc::SourceParts="$sources" -o APT::Get::List-Cleanup=0 "$@"
