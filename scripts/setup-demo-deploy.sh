#!/usr/bin/env bash
# Run by the key owner on the Mac. Never print a private key or create a file containing a second copy.
set -euo pipefail
umask 077
dir="$HOME/.config/dams-demo"
mkdir -p "$dir"
chmod 700 "$dir"
key="$dir/lighthouse_ed25519"
backup="$dir/lighthouse.agekey"
for tool in ssh-keygen age-keygen; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. On macOS install age using Homebrew."; exit 1; }
done
if [[ ! -f "$key" ]]; then
  ssh-keygen -q -t ed25519 -N '' -C dams-demo-gha -f "$key"
fi
chmod 600 "$key"
if [[ ! -f "$backup" ]]; then
  age-keygen -o "$backup"
fi
chmod 600 "$backup"
echo 'Public SSH authorization line for the dams account:'
printf 'restrict,command="/home/dams/.config/dams/receive-demo.sh" '
ssh-keygen -y -P '' -f "$key"
echo 'AGE_RECIPIENT public value:'
age-keygen -y "$backup"
printf 'Copy the private key directly to GitHub using: pbcopy < "%s"\n' "$key"
