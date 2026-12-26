#!/usr/bin/env bash
# Guided setup, run on the server from a phone: bash pve-coin/deploy/phone.sh
# Safe to close and run again at any point.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ "$(id -u)" = 0 ] || { echo "Run it with sudo: sudo bash $0"; exit 1; }
umask 077

SAFE=/root/pve-keys   # wallets live here, outside the code folder
mkdir -p "$SAFE" && chmod 700 "$SAFE"
[ -e keys ] || ln -s "$SAFE" keys

bash deploy/setup-vps.sh --node-only
export PATH=/opt/node22/bin:$PATH
[ -d node_modules ] || npm ci --omit=dev --no-audit --no-fund --loglevel=error
[ -f .env ] || cp .env.example .env

get() { sed -n "s/^$1=//p" .env | head -1; }
put() { V="$2" node -e 'const fs=require("fs"),k=process.argv[1];const s=fs.readFileSync(".env","utf8");fs.writeFileSync(".env",s.replace(new RegExp("^"+k+"=.*$","m"),()=>k+"="+process.env.V))' "$1"; }
ask() { local a; read -rp "$1" a; printf '%s' "$a"; }

launch() { # $1 = devnet or mainnet
  if [ -n "$(get MINT)" ]; then
    echo "A coin is already set up: $(get MINT)"
    [ "$(ask 'Type NEW to launch a different one: ')" = NEW ] || return 0
    put MINT ""
  fi
  if [ "$1" = mainnet ]; then
    local rpc; rpc=$(ask 'Paste your private RPC link (or press Enter for the free public one): ')
    put RPC_URL "${rpc:-https://api.mainnet-beta.solana.com}"
  else
    put RPC_URL https://api.devnet.solana.com
  fi
  local uri; uri=$(ask "Metadata link [$(get METADATA_URI)]: ")
  [ -z "$uri" ] || put METADATA_URI "$uri"
  echo; npm run -s wallets; echo
  if [ "$1" = mainnet ]; then
    echo "Send about 0.05 SOL to EACH address above, from your phone wallet."
  else
    echo "Get free test SOL for EACH address above at https://faucet.solana.com (choose devnet)."
  fi
  ask 'Press Enter when it has arrived. ' >/dev/null; echo
  npm run -s launch || { echo "Not launched. Fix the message above, then try again."; return 0; }
  echo
  [ "$(ask "Type LAUNCH to create the coin on $1: ")" = LAUNCH ] || { echo "Cancelled, nothing was sent."; return 0; }
  npm run -s launch -- --live || { echo "Something went wrong. Look up the launcher address on solscan.io before trying again."; return 0; }
  if [ "$1" = devnet ]; then
    echo; echo "Running the bot once:"; npm run -s bot:once || true
    echo "To see a burn, send the flywheel 0.1 test SOL, then choose 'Run the bot once'."
  else
    start_bot
  fi
}

start_bot() {
  [ -n "$(get MINT)" ] || { echo "Launch a coin first."; return 0; }
  cp .env ../.env && cp "$SAFE/flywheel.json" ../flywheel.json
  bash deploy/setup-vps.sh || echo "The bot is not running yet. See the message above."
}

while true; do
  cat <<'M'

PVE COIN
 1  Practise with play money (devnet)
 2  Launch for real (mainnet)
 3  Run the bot once
 4  Start or restart the bot, day and night
 5  Fees waiting and coins burned
 6  Show recent bot activity
 7  Back up a wallet
 0  Exit
M
  read -rp "Choose: " c || exit 0
  case $c in
    1) launch devnet ;;
    2) launch mainnet ;;
    3) npm run -s bot:once || true ;;
    4) start_bot ;;
    5) npm run -s status || true ;;
    6) journalctl -u pve-flywheel -n 15 --no-pager || true ;;
    7) node bot/backup.js || true ;;
    0) exit 0 ;;
  esac
done
