#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
exec podman build -t localhost/mezclaensayo-demucs:local -f Containerfile .
