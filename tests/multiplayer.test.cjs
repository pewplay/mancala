// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// mancala online relay, finto Firebase semantica RTDB vera, diretto off.
// Partita completa + rivincita doppio consenso (ospite accetta per primo, lati scambiati) giocata fino in fondo.
// Bot DOM: pulsanti buca .can, preferenza turno extra poi buca più piena.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
let errCount = 0;
function logErr(s) { errCount++; if (logs.length < 25) logs.push(s); }

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 640 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('mancala:muted', 'true'); localStorage.setItem('mancala:seeds', '3'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logErr(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logErr(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(2500);

  const dom = p => p.evaluate(() => {
    const score = document.getElementById('hud-score').textContent;
    const nums = (score.match(/\d+/g) || []).map(Number);
    return {
      turn: document.getElementById('hud-turn').textContent,
      score, stores: nums.length >= 2 ? [nums[0], nums[1]] : null,
      result: document.getElementById('result').textContent,
      panel: !document.getElementById('overlay').classList.contains('hidden'),
      panelName: document.getElementById('ov-name').textContent,
      panelText: document.getElementById('ov-text').textContent,
      can: [...document.querySelectorAll('.pit-btn.can')].map(b => +b.dataset.pit),
      pits: [...document.querySelectorAll('.pit-btn')].map(b => [+b.dataset.pit, parseInt(b.querySelector('small').textContent, 10)]),
    };
  });
  const slim = d => JSON.stringify({ turn: d.turn, stores: d.stores, result: d.result, panel: d.panel, panelName: d.panelName, can: d.can });
  console.log('join HOST', slim(await dom(host)));
  console.log('join GUEST', slim(await dom(guest)));
  console.log('errors at join', errCount); logs.slice(0, 5).forEach(l => console.log(l));

  // Bot: turno extra se possibile, altrimenti buca più piena (deterministico).
  const botMove = () => {
    const btns = [...document.querySelectorAll('.pit-btn.can')];
    if (!btns.length) return false;
    const info = btns.map(b => ({ b, pit: +b.dataset.pit, seeds: parseInt(b.querySelector('small').textContent, 10) }));
    const store = info[0].pit < 6 ? 6 : 13;
    const extra = info.find(x => x.pit + x.seeds === store);
    const pick = extra || info.slice().sort((a, b) => b.seeds - a.seeds || a.pit - b.pit)[0];
    pick.b.click();
    return pick.pit;
  };

  async function playMatch(label, timeoutMs) {
    const t0 = Date.now();
    let moves = 0, firstMover = null, stuck = 0, lastSig = '', captures = 0, extras = 0;
    while (Date.now() - t0 < timeoutMs) {
      const h = await dom(host), g = await dom(guest);
      if (/capture/.test(h.result) || /capture/.test(g.result)) captures = Math.max(captures, 1);
      if (h.panel && g.panel && h.turn === 'Game over' && g.turn === 'Game over') {
        console.log(label, 'ms', Date.now() - t0, 'moves', moves, 'firstMover', firstMover, 'captureSeen', captures);
        console.log(label, 'HOST', slim(h), '|', h.panelName, '|', h.panelText.replace(/\n/g, ' / '));
        console.log(label, 'GUEST', slim(g), '|', g.panelName, '|', g.panelText.replace(/\n/g, ' / '));
        return { h, g, moves, firstMover };
      }
      const hTurn = !h.panel && /Your turn/.test(h.turn) && h.can.length;
      const gTurn = !g.panel && /Your turn/.test(g.turn) && g.can.length;
      if (hTurn || gTurn) {
        const page = hTurn ? host : guest;
        const pit = await page.evaluate(botMove).catch(e => { console.log(label, 'bot err', e.message); return false; });
        if (pit !== false) {
          if (firstMover === null) firstMover = hTurn ? 'host' : 'guest';
          moves++;
          if (moves % 20 === 0) console.log(label, 'move', moves, 'HOST', h.turn, h.stores, '|| GUEST', g.turn, g.stores, 'errors', errCount);
          await sleep(120);
          continue;
        }
      }
      const sig = JSON.stringify([h.turn, h.stores, h.can, g.turn, g.stores, g.can, h.panel, g.panel, h.result, g.result]);
      if (sig === lastSig) { if (++stuck > 120) { console.log(label, 'STUCK moves', moves, slim(h), slim(g)); return null; } }
      else { stuck = 0; lastSig = sig; }
      await sleep(150);
    }
    console.log(label, 'TIMEOUT moves', moves, slim(await dom(host)), slim(await dom(guest)));
    return null;
  }

  const m1 = await playMatch('match1', 300000);
  let m2 = null, rematchStarted = false;
  if (m1) {
    await guest.click('#ov-primary'); // guest accepts first
    await sleep(800);
    const gWait = await dom(guest);
    console.log('rematch guest waiting panel:', gWait.panel, '|', gWait.panelName);
    await host.click('#ov-primary');
    for (let i = 0; i < 80 && !rematchStarted; i++) {
      const h = await dom(host), g = await dom(guest);
      rematchStarted = !h.panel && !g.panel
        && JSON.stringify(h.stores) === '[0,0]' && JSON.stringify(g.stores) === '[0,0]'
        && /Your turn/.test(g.turn) && g.can.length > 0 && g.can.every(p => p < 6);
      if (!rematchStarted) await sleep(300);
    }
    console.log('rematch started (guest Coral first, 0-0):', rematchStarted,
      slim(await dom(host)), slim(await dom(guest)), 'errors', errCount);
    if (rematchStarted) m2 = await playMatch('match2', 300000);
  }

  const mirrored = m => m && JSON.stringify(m.h.stores) === JSON.stringify(m.g.stores)
    && m.h.stores[0] + m.h.stores[1] === 36;
  const ok = !!(m1 && m2 && rematchStarted && mirrored(m1) && mirrored(m2)
    && m1.firstMover === 'host' && m2.firstMover === 'guest');
  console.log('mirrored complete:', ok,
    'm1 stores', m1 && JSON.stringify(m1.h.stores), 'moves', m1 && m1.moves,
    'm2 stores', m2 && JSON.stringify(m2.h.stores), 'moves', m2 && m2.moves);
  console.log('ERRORS', errCount);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && errCount === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
