#!/usr/bin/env node
// Produce the npm archive and a single-file installer from the same bytes.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

const run = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.resolve(process.argv[2] || path.join(repo, 'artifacts/server-sync'));
await fs.mkdir(destination, { recursive: true });
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-server-pack-'));
try {
  const { stdout } = await run('npm', ['pack', '--ignore-scripts', '--cache', path.join(temporary, 'npm-cache'), '--pack-destination', destination, '--json', path.join(repo, 'src/server-terminal')]);
  const [packed] = JSON.parse(stdout);
  const archive = await fs.readFile(path.join(destination, packed.filename));
  const checksum = createHash('sha256').update(archive).digest('hex');
  const header = `#!/bin/sh
# Hikari Server Terminal ${packed.version}: self-contained Linux/macOS installer.
set -eu
umask 077
server_stage=$(mktemp -d)
trap 'rm -rf "$server_stage"' 0
trap 'exit 130' INT
trap 'exit 143' TERM
server_line=$(awk '/^__HIKARI_SERVER_ARCHIVE__$/ { print NR + 1; exit }' "$0")
[ -n "$server_line" ] || { echo 'Missing server archive.' >&2; exit 1; }
tail -n +"$server_line" "$0" > "$server_stage/server.tgz"
printf '%s  server.tgz\\n' '${checksum}' > "$server_stage/checksum"
(cd "$server_stage" && if command -v sha256sum >/dev/null 2>&1; then sha256sum -c checksum; else shasum -a 256 -c checksum; fi)
tar -xzf "$server_stage/server.tgz" -C "$server_stage"
sh "$server_stage/package/install.sh" "$@"
exit 0
__HIKARI_SERVER_ARCHIVE__
`;
  const installer = `hikari-server-install-${packed.version}.sh`;
  const bytes = Buffer.concat([Buffer.from(header), archive]);
  await fs.writeFile(path.join(destination, installer), bytes, { mode: 0o755 });
  await fs.writeFile(path.join(destination, `${installer}.sha256`), `${createHash('sha256').update(bytes).digest('hex')}  ${installer}\n`);
  console.log(JSON.stringify({ archive: path.join(destination, packed.filename), installer: path.join(destination, installer), version: packed.version, files: packed.files.length }, null, 2));
} finally { await fs.rm(temporary, { recursive: true, force: true }); }
