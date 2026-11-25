#!/usr/bin/env node
// ccboard: one board of every running Claude Code session: who is waiting for you, and token use.
// Read-only. Sources: `claude agents --json`, ~/.claude/sessions/<pid>.json, transcripts in ~/.claude/projects.
// In a terminal it is full-screen and refreshes every 5s (Ctrl-C to quit). Piped, it prints once as plain text.
// Look: catppuccin mocha (truecolor) + Nerd Font Material icons (nf-md), to match the tmux capsules.
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

const home = path.join(os.homedir(), '.claude');
const tty = process.stdout.isTTY;
// A subagent counts as running when it is not marked finished or stopped, and it wrote to its transcript
// this recently. The time limit is needed because a subagent that died with its session is never marked.
const RUNNING_WINDOW = 15 * 60e3;
const paths = new Map(); // sessionId -> transcript file
const cache = new Map(); // transcript file -> { mtimeMs, midnight, t }

function transcript(sessionId) {
  if (!paths.has(sessionId)) {
    for (const p of fs.readdirSync(path.join(home, 'projects'))) {
      const f = path.join(home, 'projects', p, sessionId + '.jsonl');
      if (fs.existsSync(f)) { paths.set(sessionId, f); break; }
    }
  }
  return paths.get(sessionId);
}

// Token sums for one transcript file. "in" = fresh input + cache writes + cache reads.
function usage(file) {
  const t = { todayOut: 0, todayIn: 0, allOut: 0, allIn: 0, model: '' };
  if (!file) return t;
  const mtimeMs = fs.statSync(file).mtimeMs, midnight = new Date().setHours(0, 0, 0, 0);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === mtimeMs && hit.midnight === midnight) return hit.t;

  const byMessage = new Map(); // one API message is written as several lines; keep the last
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"') && !line.includes('"turn_duration"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    // Claude Code writes this entry when a turn ends; keep the last one
    if (e.type === 'system' && e.subtype === 'turn_duration') t.turn = { end: Date.parse(e.timestamp), ms: e.durationMs };
    if (e.type === 'assistant' && e.message && e.message.usage) byMessage.set(e.message.id, e);
  }
  for (const e of byMessage.values()) {
    const u = e.message.usage, out = u.output_tokens || 0;
    const inp = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    t.allOut += out; t.allIn += inp;
    if (Date.parse(e.timestamp) >= midnight) { t.todayOut += out; t.todayIn += inp; }
    t.model = e.message.model || t.model;
  }
  cache.set(file, { mtimeMs, midnight, t });
  return t;
}

// One session: its own tokens plus its subagents' tokens, and the subagents that are running now.
// Subagents live next to the session transcript, in <session id>/subagents/agent-*.jsonl (+ .meta.json).
function session(sessionId) {
  const main = transcript(sessionId), t = { ...usage(main), subs: [] };
  if (!main) return t;
  const dir = main.replace(/\.jsonl$/, '/subagents');
  let files = []; try { files = fs.readdirSync(dir); } catch {}
  for (const f of files.filter(f => f.endsWith('.jsonl'))) {
    const file = path.join(dir, f), u = usage(file), st = fs.statSync(file);
    for (const key of ['todayOut', 'todayIn', 'allOut', 'allIn']) t[key] += u[key];
    if (Date.now() - st.mtimeMs > RUNNING_WINDOW) continue;
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch {}
    if (!meta.finished && !meta.stoppedByUser) t.subs.push({ ...u, type: meta.agentType || 'agent', task: meta.description || '', started: st.birthtimeMs });
  }
  return t;
}

// --- look ---
const M = { mauve: '#cba6f7', red: '#f38ba8', peach: '#fab387', yellow: '#f9e2af', green: '#a6e3a1', blue: '#89b4fa',
  teal: '#94e2d5', zebra: '#262637',
  text: '#cdd6f4', subtext: '#a6adc8', overlay: '#6c7086', surface1: '#45475a', surface0: '#313244', crust: '#11111b' };
const I = { board: '\u{F056E}', wait: '\u{F009E}', work: '\u{F0493}', stale: '\u{F04B2}', tokens: '\u{F0238}' };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(';');
const fg = (h, s) => `\x1b[38;2;${rgb(h)}m${s}\x1b[39m`;
const bg = (h, s) => `\x1b[48;2;${rgb(h)}m${s}\x1b[49m`;
const bold = s => `\x1b[1m${s}\x1b[22m`;
const capsule = (color, icon, text) => // same shape as the catppuccin tmux capsules
  fg(color, '') + bg(color, fg(M.crust, icon + ' ')) + bg(M.surface0, fg(M.text, ' ' + text)) + fg(M.surface0, '');
const bar = (v, max, n = 10) => { // thin line in half-cell steps; any use shows at least one step
  const h = v ? Math.max(1, Math.round(v / max * n * 2)) : 0, full = h >> 1;
  return fg(M.peach, '━'.repeat(full) + (h & 1 ? '╸' : '')) + fg(M.surface1, '━'.repeat(n - full - (h & 1)));
};
const dw = s => s.replace(/\p{M}/gu, '').length; // Thai vowel and tone marks take no column
const fit = (s, n) => { // pad or cut to exactly n columns
  while (dw(s) > n) s = s.slice(0, -2) + '…';
  return s + ' '.repeat(n - dw(s));
};
const vis = s => [...s.replace(/\x1b\[[0-9;]*m/g, '').replace(/\p{M}/gu, '')].length; // columns a styled line takes
const pair = (out, inn, cOut, cIn, n) => // "out / in" with its own color per side, padded to n columns
  fg(cOut, k(out)) + fg(cIn, ' / ' + k(inn)) + ' '.repeat(Math.max(0, n - `${k(out)} / ${k(inn)}`.length));
const k = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
const ago = ms => { const m = (Date.now() - ms) / 60000; return m < 1 ? Math.floor(m * 60) + 's' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };

const GROUPS = [ // key, title, note, icon, color
  ['wait', 'NEEDS YOU', '', I.wait, M.yellow],
  ['work', 'WORKING', '', I.work, M.green],
  ['stale', 'STALE', 'waiting over a day', I.stale, M.overlay],
];

function render() {
  const agents = JSON.parse(execFileSync('claude', ['agents', '--json'], { encoding: 'utf8' }));
  const rows = agents.filter(a => a.pid).map(a => {
    let reg = {};
    try { reg = JSON.parse(fs.readFileSync(path.join(home, 'sessions', a.pid + '.json'), 'utf8')); } catch {}
    const since = reg.statusUpdatedAt || a.startedAt;
    return {
      group: a.status === 'busy' ? 'work' : Date.now() - since > 864e5 ? 'stale' : 'wait',
      since,
      tmux: reg.tmux || '-',
      dir: a.cwd.split('/').slice(-2).join('/'),
      name: a.name + (a.status === 'busy' || a.status === 'idle' ? '' : ` · ${a.status}`) + (a.state ? ` · bg ${a.state}` : ''),
      ...session(a.sessionId),
    };
  }).sort((x, y) => y.since - x.since); // newest on top inside each group

  const sum = f => rows.reduce((n, r) => n + r[f], 0);
  const count = g => rows.filter(r => r.group === g).length;
  const maxOut = Math.max(...rows.map(r => r.todayOut));
  const width = process.stdout.columns || 160;

  const lines = ['',
    ' ' + [capsule(M.mauve, I.board, 'ccboard ' + new Date().toTimeString().slice(0, 8)),
      capsule(M.yellow, I.wait, `${count('wait')} need you`),
      capsule(M.green, I.work, `${count('work')} working`),
      capsule(M.overlay, I.stale, `${count('stale')} stale`),
      capsule(M.peach, I.tokens, `today ${k(sum('todayOut'))} out · ${k(sum('todayIn'))} in`),
    ].join(' ') + fg(M.overlay, `  ${agents.length - rows.length} stopped hidden`),
    '',
    fg(M.subtext, '    ' + [fit('FOR', 4), fit('RAN', 4), fit('SESSION', 32), fit('OUTPUT', 10), fit('TODAY out / in', 16), fit('TOTAL out / in', 16), fit('TMUX', 8), 'DIR'].join(' ')),
  ];
  for (const [key, title, note, icon, color] of GROUPS) {
    const group = rows.filter(r => r.group === key);
    if (!group.length) continue;
    const stale = key === 'stale';
    const label = `${icon} ${title}`, tail = ` ${group.length}${note ? ' · ' + note : ''} `;
    lines.push('', ' ' + fg(color, bold(label)) + fg(M.overlay, tail) + fg(M.surface1, '─'.repeat(Math.max(0, width - title.length - tail.length - 4))));
    group.forEach((r, i) => {
      const used = r.todayOut > 0; // zeros stay grey so real use stands out
      // RAN: a working session counts up; a waiting one shows how long the turn that just ended took.
      // Empty when the last turn has no recorded duration (it was interrupted, or no turn ran yet).
      const ran = key === 'work' ? ago(r.since) : r.turn && Math.abs(r.since - r.turn.end) < 5000 ? ago(Date.now() - r.turn.ms) : '';
      const line = '  ' + fg(color, icon + ' ' + fit(ago(r.since), 4)) + ' ' + fg(stale ? M.overlay : M.subtext, fit(ran, 4)) + ' ' +
        (stale ? fg(M.subtext, fit(r.name, 32)) : fg(M.text, bold(fit(r.name, 32)))) + ' ' +
        (stale ? fit('', 27) : bar(r.todayOut, maxOut) + ' ' + pair(r.todayOut, r.todayIn, used ? M.peach : M.overlay, used ? M.subtext : M.overlay, 16)) + ' ' +
        pair(r.allOut, r.allIn, stale ? M.subtext : M.text, stale ? M.overlay : M.subtext, 16) + ' ' +
        fg(r.tmux === '-' ? M.surface1 : M.blue, fit(r.tmux, 8)) + ' ' + fg(stale ? M.overlay : M.teal, r.dir);
      // every second row gets a faint background, so the eye can follow a row across the wide table
      const put = l => lines.push(tty && i % 2 ? bg(M.zebra, l + ' '.repeat(Math.max(0, width - vis(l)))) : l);
      put(line);
      r.subs.forEach((s, j) => { // running subagents, as a small tree under their session
        put('              ' + fg(M.overlay, j < r.subs.length - 1 ? '├ ' : '└ ') + fg(M.subtext, fit(s.task || s.type, 30)) + ' ' +
          bar(s.todayOut, maxOut) + ' ' + pair(s.todayOut, s.todayIn, M.peach, M.subtext, 16) + ' ' +
          fg(M.mauve, s.type) + fg(M.overlay, ` · ${s.model.replace('claude-', '')} · running ${ago(s.started)}`));
      });
    });
  }

  if (!tty) return process.stdout.write(lines.join('\n').replace(/\x1b\[[0-9;]*m/g, '') + '\n');
  // no line wrap while drawing, so a narrow pane clips the right side instead of breaking rows
  process.stdout.write('\x1b[?7l\x1b[H' + lines.slice(0, process.stdout.rows).join('\x1b[K\n') + '\x1b[K\x1b[J\x1b[?7h');
}

if (tty) {
  process.stdout.write('\x1b[?1049h\x1b[?25l'); // own screen, hidden cursor
  process.on('exit', () => process.stdout.write('\x1b[?25h\x1b[?1049l'));
  process.on('SIGINT', () => process.exit());
  process.stdout.on('resize', render);
  setInterval(render, 5000);
}
render();
