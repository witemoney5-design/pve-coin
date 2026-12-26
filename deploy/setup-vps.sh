#!/usr/bin/env bash
# Installs or updates the PVE flywheel bot on an Ubuntu/Debian server.
# Usage, as root: bash pve-coin/deploy/setup-vps.sh
# Expects .env and flywheel.json uploaded next to the pve-coin folder (first run only).
set -euo pipefail
umask 022 # the bot runs as its own user and must be able to read its code

APP=/opt/pve-coin
NODE=/opt/node22
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
UPLOADS=$(dirname "$SRC")
stop() { echo "ERROR: $*" >&2; exit 1; }

install_node() {
  if [ ! -x "$NODE/bin/node" ]; then
    echo "==> Installing Node.js 22"
    if ! command -v curl >/dev/null || ! command -v xz >/dev/null; then
      apt-get update -qq && apt-get install -y -qq curl xz-utils ca-certificates
    fi
    case $(uname -m) in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) stop "Unsupported processor $(uname -m)" ;; esac
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    base=https://nodejs.org/dist/latest-v22.x
    curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
    file=$(grep -oE "node-v22[0-9.]+-linux-$arch\.tar\.xz" "$tmp/sums" | head -1)
    [ -n "$file" ] || stop "Could not find a Node.js 22 download"
    curl -fsSL "$base/$file" -o "$tmp/$file"
    (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet) || stop "The Node.js download is damaged"
    mkdir -p "$NODE" && tar -xJf "$tmp/$file" -C "$NODE" --strip-components=1
  fi
}

[ "$(id -u)" = 0 ] || stop "Run this as root (try: sudo bash $0)"
[ "$SRC" != "$APP" ] || stop "Run this from the unzipped folder, not from $APP"
if [ "${1:-}" = --node-only ]; then install_node; exit 0; fi
command -v systemctl >/dev/null || stop "This server has no systemd. Use Ubuntu 22.04 or newer."
for f in "$UPLOADS/launcher.json"; do
  [ ! -e "$f" ] || stop "$f is here. The launcher key does not belong on a server; delete it and run this again."
done
[ -f "$UPLOADS/.env" ] || [ -f "$APP/.env" ] || stop "Upload your .env file to $UPLOADS first"
[ -f "$UPLOADS/flywheel.json" ] || [ -f "$APP/keys/flywheel.json" ] || stop "Upload keys/flywheel.json to $UPLOADS first"

env_file=$APP/.env
if [ -f "$UPLOADS/.env" ]; then env_file=$UPLOADS/.env; fi
sed -i 's/\r$//' "$env_file" # files edited on Windows
grep -Eq '^MINT=[1-9A-HJ-NP-Za-km-z]{32,44}[[:space:]]*$' "$env_file" || stop "MINT is not filled in in $env_file. Launch the coin first."

install_node
export PATH=$NODE/bin:$PATH

echo "==> Installing the bot in $APP"
id pve >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin pve
systemctl stop pve-flywheel 2>/dev/null || true # finishes its current cycle first
install -d -m 755 "$APP"
install -d -m 750 -g pve "$APP/keys"
rm -rf "$APP/bot"
cp -r "$SRC/bot" "$SRC/package.json" "$SRC/package-lock.json" "$APP/"
if [ -f "$UPLOADS/.env" ]; then
  install -m 640 -g pve "$UPLOADS/.env" "$APP/.env" && rm "$UPLOADS/.env"
fi
if [ -f "$UPLOADS/flywheel.json" ]; then
  install -m 640 -g pve "$UPLOADS/flywheel.json" "$APP/keys/flywheel.json" && rm "$UPLOADS/flywheel.json"
fi
touch "$APP/burns.jsonl" && chown pve:pve "$APP/burns.jsonl"
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)

echo "==> Starting it, now and after every reboot"
install -m 644 "$SRC/deploy/pve-flywheel.service" /etc/systemd/system/pve-flywheel.service
systemctl daemon-reload
systemctl enable pve-flywheel
systemctl restart pve-flywheel
sleep 5
systemctl is-active --quiet pve-flywheel || { journalctl -u pve-flywheel -n 20 --no-pager; stop "The bot did not stay running; see the lines above"; }
journalctl -u pve-flywheel -n 5 --no-pager
printf '\nRunning. Watch it live with: journalctl -u pve-flywheel -f\n'
