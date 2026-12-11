'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { hash } = require('./files');

const execute = promisify(execFile);
const shellQuote = value => `'${String(value).replace(/'/g, `'"'"'`)}'`;
const xml = value => String(value).replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]));
function unitQuote(value) {
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('Service paths cannot contain control characters.');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;
}

function servicePlan({ root, cli = path.join(__dirname, 'cli.js'), node = process.execPath,
  platform = process.platform, home = os.homedir(), uid = process.getuid?.(), service = 'auto' }) {
  if (!['auto', 'none'].includes(service)) throw new Error('--service must be auto or none.');
  if (service === 'none') return null;
  if (!['linux', 'darwin'].includes(platform)) throw new Error('Automatic services support Linux and macOS. Use --service none.');
  if (uid === 0) throw new Error('Run service setup as your service account, without sudo. Use --service none for an externally managed service.');
  for (const value of [root, cli, node, home]) {
    if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('Service paths cannot contain control characters.');
  }
  const suffix = hash(root).slice(0, 12);
  const args = [node, cli, 'serve', '--root', root];
  if (platform === 'linux') {
    const name = `hikari-server-${suffix}.service`;
    return { platform, name, file: path.join(home, '.config/systemd/user', name),
      content: `[Unit]\nDescription=Hikari Server Terminal\nAfter=network.target\n\n[Service]\nType=simple\nExecStart=${args.map(unitQuote).join(' ')}\nRestart=on-failure\nRestartSec=5\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`,
      check: ['systemctl', ['--user', 'show-environment']],
      activate: [['systemctl', ['--user', 'daemon-reload']], ['systemctl', ['--user', 'enable', name]], ['systemctl', ['--user', 'restart', name]]],
      status: ['systemctl', ['--user', 'is-active', name]],
      commands: { status: `systemctl --user status ${name}`, stop: `systemctl --user stop ${name}`, logs: `journalctl --user -u ${name} -f` },
      startup: 'Starts at login. For startup at boot and operation after logout, enable lingering: loginctl enable-linger' };
  }
  const name = `com.hikari.server.${suffix}`, domain = `gui/${uid}`;
  const file = path.join(home, 'Library/LaunchAgents', `${name}.plist`);
  const logs = path.join(root, 'logs');
  return { platform, name, file, domain, logs,
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${name}</string>\n<key>ProgramArguments</key><array>${args.map(arg => `<string>${xml(arg)}</string>`).join('')}</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n<key>ThrottleInterval</key><integer>5</integer>\n<key>Umask</key><integer>63</integer>\n<key>StandardOutPath</key><string>${xml(path.join(logs, 'server.log'))}</string>\n<key>StandardErrorPath</key><string>${xml(path.join(logs, 'server-error.log'))}</string>\n</dict></plist>\n`,
    check: ['launchctl', ['print', domain]],
    activate: [['launchctl', ['enable', `${domain}/${name}`]], ['launchctl', ['bootstrap', domain, file]], ['launchctl', ['kickstart', `${domain}/${name}`]]],
    status: ['launchctl', ['print', `${domain}/${name}`]],
    commands: { status: `launchctl print ${domain}/${name}`, stop: `launchctl bootout ${domain} ${shellQuote(file)}`, logs: `tail -f ${shellQuote(path.join(logs, 'server.log'))} ${shellQuote(path.join(logs, 'server-error.log'))}` },
    startup: 'Starts at login and runs while this macOS user is logged in.' };
}

async function run(command, runner = execute) {
  return runner(command[0], command[1], { timeout: 15000, maxBuffer: 1024 * 1024 });
}

async function checkService(plan, runner) {
  if (!plan) return;
  try { await run(plan.check, runner); }
  catch (error) {
    const hint = plan.platform === 'linux' ? 'A working systemd user session is required.' : 'Log in to the macOS desktop as the service user first.';
    throw new Error(`${hint} Use --service none to configure without autostart. ${error.stderr?.trim() || error.message}`);
  }
}

async function installService(plan, runner) {
  if (!plan) return;
  await fs.mkdir(path.dirname(plan.file), { recursive: true, mode: 0o700 });
  if (plan.logs) await fs.mkdir(plan.logs, { recursive: true, mode: 0o700 });
  if (plan.platform === 'darwin') {
    let loaded = false;
    try { await run(plan.status, runner); loaded = true; } catch { /* New service. */ }
    if (loaded) {
      await run(['launchctl', ['bootout', `${plan.domain}/${plan.name}`]], runner);
      // launchd can acknowledge bootout while the old process is still exiting.
      // Registering its replacement immediately then fails with error 5.
      for (let attempt = 0; ; attempt++) {
        try { await run(plan.status, runner); }
        catch { break; }
        if (attempt >= 40) throw new Error('The previous launchd job is still stopping. Retry setup after it exits.');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
  }
  // Replacing the file does not follow an existing symlink.
  const temporary = `${plan.file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, plan.content, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, plan.file);
  } finally { await fs.rm(temporary, { force: true }); }
  for (const command of plan.activate) await run(command, runner);
  await run(plan.status, runner);
}

async function checkRunning(plan, runner) {
  const { stdout } = await run(plan.status, runner);
  if (plan.platform === 'darwin' && !/state = running\b/.test(stdout)) {
    throw new Error('The launchd job is registered but is not running.');
  }
}

module.exports = { servicePlan, checkService, installService, checkRunning, shellQuote };
