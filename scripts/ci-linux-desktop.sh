#!/usr/bin/env bash
# Runs a command inside the desktop a church's Linux computer has, on a bare
# CI runner: a display with a window manager (maximize needs one), speakers
# and a microphone (silent ones), and an unlocked keyring (licensed Bible
# translations are sealed with it). Without these the suite tests the runner,
# not the app.
#
#   bash scripts/ci-linux-desktop.sh npx playwright test ...
#
# Needs: xvfb openbox pulseaudio gnome-keyring dbus-x11
set -e

case "$1" in
  --in-session)
    shift
    echo -n ci | gnome-keyring-daemon --unlock --components=secrets > /dev/null
    exec xvfb-run -a bash "$0" --in-display "$@"
    ;;
  --in-display)
    shift
    openbox &
    sleep 1
    exec "$@"
    ;;
esac

XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_RUNTIME_DIR
chmod 700 "$XDG_RUNTIME_DIR"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=speakers > /dev/null
# Chromium lists no monitor of a sink as a microphone, so the microphone is a source of its own.
pactl load-module module-null-source source_name=microphone > /dev/null
pactl set-default-source microphone

# The keyring Chromium picks follows the desktop it finds; the harness then
# undoes Playwright's plain-text store (tests/e2e/keyring-preload.cjs).
export XDG_CURRENT_DESKTOP=GNOME AUTOSERMON_E2E_KEYRING=1
exec dbus-run-session -- bash "$0" --in-session "$@"
