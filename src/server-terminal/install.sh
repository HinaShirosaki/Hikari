#!/bin/sh
# Run from the checkout or the extracted standalone server archive.
set -eu
umask 077

server_source=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
server_prefix=${HIKARI_SERVER_PREFIX:-$HOME/.local/share/hikari-server}
server_expect_prefix=0
for server_arg in "$@"; do
  if [ "$server_expect_prefix" = 1 ]; then server_prefix=$server_arg; server_expect_prefix=0
  elif [ "$server_arg" = --prefix ]; then server_expect_prefix=1
  elif [ "$server_arg" = --help ]; then
    echo 'Install and configure Hikari Server Terminal on Linux or macOS.'
    echo 'Usage: sh install.sh [--prefix FOLDER] [--root DATA_FOLDER] [--client admin]'
    echo '       [--name NAME] [--port 8787] [--host HOST --tls-cert CERT --tls-key KEY]'
    echo '       [--service auto|none]'
    echo 'Default: ~/.local/share/hikari-server, loopback port 8787, automatic user service.'
    exit 0
  fi
done
[ "$server_expect_prefix" = 0 ] && [ -n "$server_prefix" ] || { echo '--prefix requires a folder.' >&2; exit 1; }
case "$(uname -s)" in
  Darwin) server_os=darwin ;;
  Linux) server_os=linux ;;
  *) echo 'The installer supports Linux and macOS.' >&2; exit 1 ;;
esac

server_node=''
server_tmp=''
server_lock=''
cleanup() {
  [ -z "$server_tmp" ] || rm -rf "$server_tmp"
  [ -z "$server_lock" ] || rmdir "$server_lock"
}
trap cleanup 0
trap 'exit 130' INT
trap 'exit 143' TERM
valid_node() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' >/dev/null 2>&1; }
if command -v node >/dev/null 2>&1 && valid_node "$(command -v node)"; then
  server_node=$(command -v node)
elif [ -x "$server_prefix/runtime/bin/node" ] && valid_node "$server_prefix/runtime/bin/node"; then
  server_node=$server_prefix/runtime/bin/node
else
  case "$(uname -m)" in
    arm64|aarch64) server_arch=arm64 ;;
    x86_64|amd64) server_arch=x64 ;;
    *) echo 'Automatic Node installation supports x64 and arm64. Install Node.js 22+ manually for this CPU.' >&2; exit 1 ;;
  esac
  command -v curl >/dev/null 2>&1 || { echo 'Install curl, then rerun this command.' >&2; exit 1; }
  if command -v sha256sum >/dev/null 2>&1; then server_checksum=sha256sum
  elif command -v shasum >/dev/null 2>&1; then server_checksum=shasum
  else echo 'Install sha256sum or shasum, then rerun this command.' >&2; exit 1; fi
  mkdir -p "$server_prefix"
  mkdir "$server_prefix/.runtime-lock" 2>/dev/null || { echo 'Another runtime installation is running.' >&2; exit 1; }
  server_lock=$server_prefix/.runtime-lock
  [ ! -e "$server_prefix/runtime" ] && [ ! -L "$server_prefix/runtime" ] || { echo 'The private runtime is invalid. Move it aside, then retry.' >&2; exit 1; }
  server_tmp=$(mktemp -d "$server_prefix/.node-install.XXXXXX")
  download() { curl --proto '=https' --tlsv1.2 -fSL --retry 3 --connect-timeout 15 --max-time 300 "$1" -o "$2"; }
  download 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt' "$server_tmp/sums"
  server_archive=$(awk -v target="$server_os-$server_arch" '$2 ~ ("^node-v24\\.[0-9]+\\.[0-9]+-" target "\\.tar\\.gz$") { print $2; exit }' "$server_tmp/sums")
  [ -n "$server_archive" ] || { echo 'No matching Node.js runtime found.' >&2; exit 1; }
  server_version=${server_archive%-${server_os}-*}
  echo "Installing private Node.js runtime: $server_archive"
  download "https://nodejs.org/dist/${server_version#node-}/$server_archive" "$server_tmp/$server_archive"
  (cd "$server_tmp" && awk -v file="$server_archive" '$2 == file' sums > selected-sum &&
    if [ "$server_checksum" = shasum ]; then shasum -a 256 -c selected-sum; else sha256sum -c selected-sum; fi)
  mkdir "$server_tmp/runtime"
  tar -xzf "$server_tmp/$server_archive" -C "$server_tmp/runtime" --strip-components=1
  valid_node "$server_tmp/runtime/bin/node" || { echo 'The downloaded Node.js runtime cannot run on this system.' >&2; exit 1; }
  mv "$server_tmp/runtime" "$server_prefix/runtime"
  server_node=$server_prefix/runtime/bin/node
fi
"$server_node" "$server_source/install.js" "$@"
