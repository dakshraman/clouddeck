#!/usr/bin/env bash
# Deterministic tests for the destructive-safe portions of install.sh.
#
# These tests never download releases or touch the host's normal CloudDeck
# paths. They exercise argument validation and uninstall/purge boundaries in
# isolated temporary directories.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALLER="$ROOT/scripts/install.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

help="$(sh "$INSTALLER" --help)"
printf '%s\n' "$help" | grep -q -- '--uninstall'
printf '%s\n' "$help" | grep -q -- '--no-systemd'
printf '%s\n' "$help" | grep -q -- '--fast'
printf '%s\n' "$help" | grep -q -- '--minimal'
printf '%s\n' "$help" | grep -q -- '--system-node'

# Exercise the real update UI without provisioning any services.
(
  for fn in init_colors check_existing_installation setup_interactive_tty phase run_task verify_service_health print_completion; do
    eval "$(sed -n "/^$fn() {$/,/^}/p" "$INSTALLER")"
  done
  eval "$(sed -n '/^say() /p; /^item.*() /p; /^warn() /p' "$INSTALLER")"
  NO_COLOR=1
  init_colors
  PREFIX=$TMP ETCDIR=$TMP PANEL_PORT_EXPLICIT=0 PROFILE_EXPLICIT=0
  NON_INTERACTIVE=1 HAS_TTY=0 IS_UPDATE=0 INSTALL_PROFILE=recommended
  DO_AGENT=1 DO_PANEL=1 AGENT_PORT=9090 PANEL_PORT=2083 OS_TYPE=linux
  PANEL_URL=http://localhost:2083 VERSION=v0.7.5
  printf 'PREFIX=/opt/clouddeck\nPROFILE=PREFIX=/old\nPROFILE=fast\r\n' > "$PREFIX/.clouddeck-install"
  setup_interactive_tty
  check_existing_installation
  [[ $IS_UPDATE == 1 && $INSTALL_PROFILE == fast && $HAS_TTY == 0 ]]
  run_task "Testing unattended input" bash -c '! read -r answer' <<<"unexpected input"
  curl() { return 0; }
  { verify_service_health; print_completion; } > "$TMP/output"
  grep -q 'Update complete' "$TMP/output"
  grep -q 'Profile   fast' "$TMP/output"
  if grep -Eq $'PREFIX=|83%|finish setup|\033|\r' "$TMP/output"; then exit 1; fi
  sleep() { :; }
  curl() { return 1; }
  verify_service_health >/dev/null
  [[ $HEALTH_OK == 0 ]]
  echo "Installer update UI checks passed"
)

if [[ "${EUID}" -ne 0 ]]; then
  echo "installer lifecycle tests require root; argument/syntax checks passed"
  exit 0
fi

PREFIX="$TMP/prefix"
DATA="$TMP/data"
ETC="$TMP/etc"

if sh "$INSTALLER" --prefix "$TMP/with space" --uninstall >/dev/null 2>&1; then
  echo "expected whitespace path validation to fail" >&2
  exit 1
fi

mkdir -p "$PREFIX" "$DATA/panel" "$DATA/agent" "$ETC"
printf '#!/bin/sh\nexit 0\n' > "$PREFIX/clouddeck-agent"
chmod 0755 "$PREFIX/clouddeck-agent"
touch "$ETC/agent.env" "$ETC/panel.env"
printf 'sentinel\n' > "$DATA/panel/sentinel"
sh "$INSTALLER" --prefix "$PREFIX" --datadir "$DATA" --etcdir "$ETC" --uninstall >/dev/null

[ ! -e "$PREFIX" ]
[ -e "$DATA/panel/sentinel" ]
[ -e "$ETC/agent.env" ]

mkdir -p "$PREFIX" "$DATA/panel" "$DATA/agent" "$ETC"
printf '#!/bin/sh\nexit 0\n' > "$PREFIX/clouddeck-agent"
chmod 0755 "$PREFIX/clouddeck-agent"
touch "$ETC/agent.env" "$ETC/panel.env"
sh "$INSTALLER" --prefix "$PREFIX" --datadir "$DATA" --etcdir "$ETC" --uninstall --purge >/dev/null

[ ! -e "$PREFIX" ]
[ ! -e "$DATA" ]
[ ! -e "$ETC" ]

echo "installer lifecycle tests passed"
