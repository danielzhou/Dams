#!/usr/bin/env bash
# Run by the key owner on the Mac. Never print a private key or create a file containing a second copy.
set -euo pipefail
umask 077
# One-time offline migration. Package only tracked public deployment files,
# never the working tree, private configuration or credentials.
if [[ "${1:-}" == --copy-upgrade ]]; then
  cd "$(dirname "$0")/.."
  sha="$(git log -1 --format=%H -- . ':(exclude)docs/**' ':(exclude)memory/**' ':(exclude)README.md')"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || exit 1
  {
    cat <<'START'
(
set -euo pipefail
umask 077
[[ "$(id -un)" == dams ]]
cd "$(mktemp -d)"
base64 -d <<'DAMS_PUBLIC_OPS' | tar xzf -
START
    git archive --format=tar.gz "$sha" deploy/{dams.service,receive-demo.sh} \
      scripts/{deploy-dams,deploy-lighthouse,backup,check-smoke}.sh scripts/lib/{lighthouse-config.sh,retention.py} |
      base64 | fold -w 76
    printf '\nDAMS_PUBLIC_OPS\nbash scripts/deploy-lighthouse.sh migrate %s\n)\n' "$sha"
  } | pbcopy
  echo "已复制 $sha 的公开运维文件安装命令。在 Lighthouse 的 dams 终端粘贴执行。"
  exit 0
fi
[[ $# == 0 ]] || exit 2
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
