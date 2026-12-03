'use strict';
/**
 * Starts one local MT5 bridge (Python + MetaTrader5 package) per MT5 account.
 * - Listens on 127.0.0.1 only, random port.
 * - Every request must carry a random per-session token, so other programs on
 *   the PC cannot drive the bridge.
 * - Login/password are passed through stdin (never command line / env, which
 *   other processes can read).
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const net = require('net');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

class Mt5Client {
  constructor(port, token) { this.port = port; this.token = token; }
  async call(method, p, body) {
    const r = await fetch(`http://127.0.0.1:${this.port}${p}`, {
      method,
      headers: { 'X-Token': this.token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({ error: 'BAD_RESPONSE' }));
    if (!r.ok || j.error) throw new Error(j.error || ('MT5 HTTP ' + r.status));
    return j.result;
  }
}

class Mt5Manager {
  constructor(bridgeDir, log) {
    this.bridgeDir = bridgeDir;
    this.log = log || (() => {});
    this.procs = new Map();
  }

  pythonCandidates() {
    return process.platform === 'win32' ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]];
  }

  async start(acc) {
    const script = path.join(this.bridgeDir, 'bridge.py');
    if (!fs.existsSync(script)) throw new Error('MT5_BRIDGE_MISSING');
    const port = await freePort();
    const token = crypto.randomBytes(24).toString('hex');
    let lastErr;
    for (const [cmd, pre] of this.pythonCandidates()) {
      try {
        const proc = await this._spawn(cmd, [...pre, script], { token, port, acc });
        this.procs.set(acc.id, proc);
        const client = new Mt5Client(port, token);
        // wait for bridge to come up and MT5 to initialize
        const t0 = Date.now();
        while (Date.now() - t0 < 20000) {
          try { await client.call('GET', '/status'); return client; } catch (e) {
            lastErr = e;
            if (proc.exitCode !== null) break;
            await new Promise((r) => setTimeout(r, 500));
          }
        }
        if (proc.exitCode === null) proc.kill();
        if (proc._stderr) lastErr = new Error(proc._stderr.split('\n').filter(Boolean).pop() || lastErr.message);
      } catch (e) { lastErr = e; }
    }
    throw new Error('MT5_START_FAILED: ' + (lastErr ? lastErr.message : 'python not found'));
  }

  _spawn(cmd, args, { token, port, acc }) {
    return new Promise((resolve, reject) => {
      let proc;
      try {
        proc = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) { reject(e); return; }
      proc._stderr = '';
      proc.on('error', reject);
      proc.stderr.on('data', (d) => { proc._stderr += d.toString(); this.log('[mt5]', d.toString().trim()); });
      proc.stdout.on('data', (d) => this.log('[mt5]', d.toString().trim()));
      const cfg = {
        token, port,
        path: acc.terminalPath || null,
        login: acc.login ? Number(acc.login) : null,
        password: acc.secrets && acc.secrets.password ? acc.secrets.password : null,
        server: acc.server || null,
      };
      proc.stdin.write(JSON.stringify(cfg) + '\n');
      proc.stdin.end();
      setTimeout(() => resolve(proc), 300);
    });
  }

  async stop(id) {
    const p = this.procs.get(id);
    if (p && p.exitCode === null) p.kill();
    this.procs.delete(id);
  }
}

module.exports = { Mt5Manager };
