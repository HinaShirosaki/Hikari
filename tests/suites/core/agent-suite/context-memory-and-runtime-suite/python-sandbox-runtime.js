module.exports = function registerAgentContextMemoryAndRuntimeSuitePythonSandboxRuntime(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();
  const {
    assert,
    fsPromises,
    path,
    test,
    agentPython
  } = scope;
    test('python sandbox executes deterministic readback payload and emits lifecycle callbacks', async () => {
      const lifecycle = {
        started: 0,
        heartbeats: 0,
        completed: 0
      };
      const result = await agentPython.runPythonSandbox({
        code: [
          'import json',
          'import time',
          'open("out.json", "w", encoding="utf-8").write(json.dumps({"ok": True, "value": 42}))',
          'print("sandbox-start")',
          'time.sleep(0.15)',
          'print("sandbox-end")'
        ].join('\n'),
        readback_paths: ['out.json'],
        timeout_ms: 4000
      }, {
        heartbeatIntervalMs: 25,
        onTaskStarted: async ({ process_id }) => {
          lifecycle.started += 1;
          assert.equal(Number(process_id) > 0, true);
        },
        onHeartbeat: async ({ elapsed_ms }) => {
          lifecycle.heartbeats += 1;
          assert.equal(Number.isFinite(Number(elapsed_ms)), true);
        },
        onTaskCompleted: async ({ process_id, exit_code }) => {
          lifecycle.completed += 1;
          assert.equal(Number(process_id) > 0, true);
          assert.equal(exit_code, 0);
        }
      });
      assert.equal(result.ok, true);
      assert.equal(result.status, 'ok');
      // The runner catches hook errors into warnings, so a failed assertion inside
      // a lifecycle callback above only surfaces here.
      assert.deepEqual(result.warnings, []);
      assert.equal(Array.isArray(result.readback_files), true);
      assert.equal(result.readback_files.length, 1);
      assert.match(String(result.readback_files[0].content || ''), /"value": 42/);
      assert.equal(Number(result.process_id) > 0, true);
      assert.equal(lifecycle.started, 1);
      assert.equal(lifecycle.completed, 1);
      assert.equal(lifecycle.heartbeats >= 1, true);
    });
    test('python sandbox exposes helper APIs for staged file reads and renderable outputs', async () => {
      const result = await agentPython.runPythonSandbox({
        code: [
          'import hikari_sandbox as sandbox',
          'payload = sandbox.read_json("input.json")',
          'sandbox.emit_text("Loaded " + payload["name"], title="Summary")',
          'sandbox.emit_json({"value": payload["value"]}, title="Structured")',
          'sandbox.emit_image_bytes(b"fake-image", mime_type="image/png", title="Plot")',
          'print("helper-finished")'
        ].join('\n'),
        files: [
          {
            path: 'input.json',
            content: JSON.stringify({ name: 'Atlas', value: 42 })
          }
        ],
        timeout_ms: 4000
      });

      assert.equal(result.ok, true);
      assert.equal(Array.isArray(result.render_outputs), true);
      assert.equal(result.render_outputs.length, 3);
      assert.equal(result.render_outputs[0].type, 'text');
      assert.equal(result.render_outputs[0].title, 'Summary');
      assert.match(String(result.render_outputs[0].content || ''), /Loaded Atlas/);
      assert.equal(result.render_outputs[1].type, 'text');
      assert.equal(result.render_outputs[1].format, 'application/json');
      assert.match(String(result.render_outputs[1].content || ''), /"value": 42/);
      assert.equal(result.render_outputs[2].type, 'image');
      assert.equal(result.render_outputs[2].mime_type, 'image/png');
      assert.equal(result.render_outputs[2].data_base64, Buffer.from('fake-image').toString('base64'));
      assert.match(String(result.stdout || ''), /helper-finished/);
    });
    test('python sandbox: Finder launches prefer standard user Python installs on macOS', async () => {
      const {
        platformPythonCandidates,
        resolvePythonExecutable
      } = require(path.join(__dirname, 'src', 'main', 'assay', 'python', 'runner.js'));
      // The candidate table is plain data, so its order is checked on every platform;
      // only the probe against real installs below needs a Mac.
      assert.deepEqual(platformPythonCandidates('darwin'), ['/opt/homebrew/bin/python3', '/usr/local/bin/python3']);
      assert.deepEqual(platformPythonCandidates('win32'), []);
      if (process.platform !== 'darwin') {
        return;
      }
      const available = [];
      for (const candidate of platformPythonCandidates('darwin')) {
        try {
          await fsPromises.access(candidate);
          available.push(candidate);
        } catch {
          // This standard installation is absent on the current Mac.
        }
      }
      if (!available.length) {
        return;
      }

      const saved = {
        path: process.env.PATH,
        executable: process.env.HIKARI_AGENT_PYTHON_EXECUTABLE,
        bin: process.env.HIKARI_AGENT_PYTHON_BIN
      };
      try {
        process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
        delete process.env.HIKARI_AGENT_PYTHON_EXECUTABLE;
        delete process.env.HIKARI_AGENT_PYTHON_BIN;
        assert.equal(
          await resolvePythonExecutable(),
          available[0],
          'a packaged-style PATH should not silently select Apple/Xcode Python first'
        );
      } finally {
        if (saved.path === undefined) delete process.env.PATH;
        else process.env.PATH = saved.path;
        if (saved.executable === undefined) delete process.env.HIKARI_AGENT_PYTHON_EXECUTABLE;
        else process.env.HIKARI_AGENT_PYTHON_EXECUTABLE = saved.executable;
        if (saved.bin === undefined) delete process.env.HIKARI_AGENT_PYTHON_BIN;
        else process.env.HIKARI_AGENT_PYTHON_BIN = saved.bin;
      }
    });
    test('python sandbox on Windows runs through Codex\'s sandbox with Hikari\'s Codex home', async () => {
      // The command line probed on GitHub's Windows runner (admin and standard
      // accounts, shared and per-user Python): writes outside the run folder fail.
      const { confinedCommand } = require(path.join(__dirname, 'src', 'main', 'assay', 'python', 'runner.js'));
      const root = await fsPromises.mkdtemp(path.join(__dirname, 'tmp', 'python-win-'));
      try {
        const codex = path.join(root, 'codex');
        await fsPromises.writeFile(codex, '', { mode: 0o755 });
        const env = { PATH: '/usr/bin:/bin', HIKARI_CODEX_CLI: codex, HIKARI_CODEX_HOME: path.join(root, 'codex-home') };
        const command = await confinedCommand('C:\\Python\\python.exe', 'C:\\run\\main.py', 'C:\\run', 'win32', env);
        assert.equal(await fsPromises.realpath(command.command), await fsPromises.realpath(codex));
        assert.deepEqual(command.args, ['sandbox', '-P', ':workspace', '-C', 'C:\\run', '--', 'C:\\Python\\python.exe', 'C:\\run\\main.py']);
        assert.deepEqual(command.env, { CODEX_HOME: env.HIKARI_CODEX_HOME });
        assert.equal((await fsPromises.stat(env.HIKARI_CODEX_HOME)).isDirectory(), true, 'codex sandbox needs an existing CODEX_HOME');
      } finally {
        await fsPromises.rm(root, { recursive: true, force: true });
      }
    });
    test('python sandbox on macOS writes only in its run folder and temp, and a timeout still kills the interpreter', async () => {
      if (process.platform !== 'darwin') {
        return;
      }
      // Outside the run folder and temp: a folder of the user's (here the repo's tmp/).
      const outside = await fsPromises.mkdtemp(path.join(__dirname, 'tmp', 'python-escape-'));
      try {
        const result = await agentPython.runPythonSandbox({
          code: [
            'import pathlib, subprocess, tempfile',
            'open("inside.txt", "w").write("kept")',
            'tempfile.NamedTemporaryFile().write(b"temp is allowed")',
            `for target in [${JSON.stringify(path.join(outside, 'python.txt'))}]:`,
            '    try: pathlib.Path(target).write_text("x"); print("WROTE")',
            '    except PermissionError: print("BLOCKED")',
            `subprocess.run(["/bin/sh", "-c", ${JSON.stringify(`echo x > '${path.join(outside, 'child.txt')}'`)}])`
          ].join('\n'),
          readback_paths: ['inside.txt'],
          timeout_ms: 4000
        });
        assert.equal(result.ok, true, result.error);
        assert.match(result.stdout, /^BLOCKED$/m);
        assert.equal(result.readback_files[0].content, 'kept');
        assert.deepEqual(await fsPromises.readdir(outside), []);

        const slow = await agentPython.runPythonSandbox({
          code: 'import os, sys, time\nprint(os.getpid()); sys.stdout.flush()\ntime.sleep(30)',
          timeout_ms: 500
        });
        assert.equal(slow.timed_out, true);
        // The tracked process is Python itself (sandbox-exec replaced itself), so the kill reached it.
        assert.equal(Number(slow.stdout.trim()), slow.process_id);
        assert.throws(() => process.kill(slow.process_id, 0), { code: 'ESRCH' });
      } finally {
        await fsPromises.rm(outside, { recursive: true, force: true });
      }
    });

};
