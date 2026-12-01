#!/usr/bin/env bash
# Launches the shadcn MCP server for this project from WSL.
# shadcn is installed globally (pinned 4.23.1) instead of via npx: npx races
# between concurrent OpenCode starts corrupted its cache and was too slow.
set -euo pipefail
cd "$(dirname "$0")/.."
exec shadcn mcp
