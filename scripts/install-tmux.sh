#!/usr/bin/env bash
# Idempotent tmux installer. Used by workspace bootstrap.
set -euo pipefail

if command -v tmux >/dev/null 2>&1; then
  echo "tmux already installed: $(tmux -V)"
  exit 0
fi

if ! command -v brew >/dev/null 2>&1; then
  echo "ERROR: Homebrew not found. Install from https://brew.sh first." >&2
  exit 1
fi

echo "Installing tmux via Homebrew..."
brew install tmux
tmux -V
