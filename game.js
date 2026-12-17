/* Mancala by PewPlay — original PewPlay game, revised.
   Kalah rules kept from the original: six pits per side, 3-6 seeds per pit,
   sow counter-clockwise skipping the rival store, extra turn when the last
   seed lands in your store, capture from an empty pit on your side, the side
   that empties first ends the game and the rest is swept to its owner.
   Computer levels and logic are the original ones (Easy/Medium/Hard =
   minimax depth 1/4/8 on the store difference, Easy plays at random half
   the time). Old save keys kept: mode, level, seeds, stats-<level>, muted.
   Rifacimento: stuoia terracotta, modalità alto sinistra, magazzini
   grandi alto centro, fullscreen rosso anche in menu (nascosto se
   non supportato), ping mini basso sinistra solo online, niente chip.
   Turn-based multiplayer: no pewplay-net.js, no latency rule 4a, no
   lag-test. Online uses the common lobby; the host arbitrates every move
   (the guest sends only the pit it wants to sow) and broadcasts the public
   board plus the sowing animation. Nothing is hidden in Mancala.
   Indices: 0-5 Coral pits, 6 Coral store, 7-12 Teal pits, 13 Teal store. */
(function () {
  'use strict';

  var GAME_ID = 'mancala';
  var LEVELS = ['Easy', 'Medium', 'Hard'];
  var DEPTH = [1, 4, 8];
  var SEED_COLS = ['#e94f4f', '#3fb6e8', '#f2c14e', '#6fd06b', '#b57bef', '#ff8f3f'];
  var MARKS = { 1: '●', 2: '■' };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { /* storage full or blocked */ }
    return null;
  }

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null, master = null;
  function audio() {
    if (!AC) {
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        master = AC.createGain(); master.gain.value = 0.5; master.connect(AC.destination);
      } catch (e) { AC = null; }
    }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide, delay) {
    if (muted || !audio()) return;
    var t0 = AC.currentTime + (delay || 0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t0 + dur);
    g.gain.setValueAtTime(vol || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sPick() { tone(380, 0.05, 'triangle', 0.07); }
  function sDrop(left) { tone(500 + left * 25, 0.04, 'sine', 0.07); }
  function sCapture() { [523, 659, 784].forEach(function (f, i) { tone(f, 0.15, 'triangle', 0.08, null, i * 0.05); }); }
  function sExtra() { [660, 990].forEach(function (f, i) { tone(f, 0.12, 'triangle', 0.07, null, i * 0.05); }); }
  function sBad() { tone(170, 0.08, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.2, 'triangle', 0.07, null, i * 0.11); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- rules (original) ---------- */
  function storeOf(p) { return p === 1 ? 6 : 13; }
  function sideOf(p, i) { return p === 1 ? (i >= 0 && i <= 5) : (i >= 7 && i <= 12); }
  function sideEmpty(b, p) {
    var idx = p === 1 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12];
    return idx.every(function (i) { return !b[i]; });
  }
  function sweep(b) {
    for (var i = 0; i < 6; i++) { b[6] += b[i]; b[i] = 0; }
    for (var j = 7; j < 13; j++) { b[13] += b[j]; b[j] = 0; }
  }
  function validPits(b, p) {
    return (p === 1 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12])
      .filter(function (i) { return b[i] > 0; });
  }
  /* Sow pit i for player p on board b (mutated). Returns the move record. */
  function simulate(b, p, i) {
    var n = b[i]; b[i] = 0; var k = i, path = [];
    while (n > 0) {
      k = (k + 1) % 14;
      if (k === storeOf(3 - p)) continue;
      b[k]++; n--; path.push(k);
    }
    var extra = k === storeOf(p), capture = null;
    if (sideOf(p, k) && b[k] === 1 && b[12 - k] > 0) {
      capture = { at: k, opp: 12 - k, gain: b[12 - k] + 1 };
      b[storeOf(p)] += capture.gain; b[12 - k] = 0; b[k] = 0;
    }
    return { from: i, path: path, last: k, extra: extra, capture: capture };
  }
  function minimax(b, depth, alpha, beta, p) {
    if (sideEmpty(b, 1) || sideEmpty(b, 2)) {
      var c = b.slice(); sweep(c); return (c[13] - c[6]) * 100;
    }
    if (depth === 0) return b[13] - b[6];
    var best = p === 2 ? -Infinity : Infinity;
    var opts = validPits(b, p);
    for (var n = 0; n < opts.length; n++) {
      var cc = b.slice(); var r = simulate(cc, p, opts[n]);
      var v = minimax(cc, depth - 1, alpha, beta, r.extra ? p : 3 - p);
      if (p === 2) { best = Math.max(best, v); alpha = Math.max(alpha, v); }
      else { best = Math.min(best, v); beta = Math.min(beta, v); }
      if (beta <= alpha) break;
    }
    return best;
  }
  function shuffled(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /* Original computer move (player 2). */
  function aiMove() {
    var opts = shuffled(validPits(S.pits, 2));
    if (level === 0 && Math.random() < 0.5) return opts[0];
    var best = opts[0], bv = -Infinity;
    opts.forEach(function (i) {
      var c = S.pits.slice(); var r = simulate(c, 2, i);
      var v = minimax(c, DEPTH[level] - 1, -Infinity, Infinity, r.extra ? 2 : 1) + (r.extra ? 0.5 : 0);
      if (v > bv) { bv = v; best = i; }
    });
    return best;
  }
  /* Best pit for player p by the same search, full depth (for Hint). */
  function bestPit(b, p) {
    var sign = p === 2 ? 1 : -1, best = null, bv = -Infinity;
    validPits(b, p).forEach(function (i) {
      var c = b.slice(); var r = simulate(c, p, i);
      var v = sign * minimax(c, 7, -Infinity, Infinity, r.extra ? p : 3 - p) + (r.extra ? 0.5 : 0);
      if (v > bv) { bv = v; best = { pit: i, rec: r }; }
    });
    return best;
  }

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), hudEl = $('scoreboard');
  var modeEl = $('hud-mode'), pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var overlayEl = $('overlay'), resultEl = $('result'), hintEl = $('hint');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score'), recordEl = $('record');
  var boardEl = $('board'), pitBtnsEl = $('pit-btns'), hintBtn = $('btn-hint');

  /* ---------- state ---------- */
  var mode = 'cpu';                 // cpu | duo | online
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var seedsPer = clamp(store('seeds') === null ? 4 : store('seeds'), 3, 6);
  var playing = false, paused = false, panelOpen = false, counted = false;
  var room = null, mySeat = 1, hostSeat = 1;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)
  var anim = null, animId = 0;      // sowing animation (local visual)
  var hintPit = -1;

  function resetGame() {
    var pits = [];
    for (var i = 0; i < 14; i++) pits.push(i === 6 || i === 13 ? 0 : seedsPer);
    S = { pits: pits, turn: 1, phase: 'choose', last: { kind: 'start' }, over: false, winner: 0 };
    anim = null; hintPit = -1;
  }
  function view() { return (mode === 'online' && mySeat !== hostSeat) ? G : S; }
  function names() {
    if (mode === 'cpu') return { 1: 'You', 2: 'Computer' };
    if (mode === 'duo') return { 1: 'Player 1', 2: 'Player 2' };
    var n = {};
    n[mySeat] = 'You'; n[3 - mySeat] = 'Rival';
    return n;
  }
  function colorName(p) { return p === 1 ? 'Coral' : 'Teal'; }
  function isYou(p) { return mode !== 'duo' && p === (mode === 'cpu' ? 1 : mySeat); }
  function humanTurnSeat() {
    /* whose pits the numbered buttons show */
    var v = view(); if (!v) return 1;
    if (mode === 'cpu') return 1;
    if (mode === 'online') return mySeat;
    return v.turn;
  }
  function canAct() {
    var v = view();
    if (!playing || !v || panelOpen || localLock || anim || v.over) return false;
    if (v.phase !== 'choose') return false;
    if (mode === 'cpu') return v.turn === 1;
    if (mode === 'online') return v.turn === mySeat;
    return true;
  }

  /* ---------- move flow (authoritative side) ---------- */
  function doMove(p, i) {
    if (!S || S.over || S.phase !== 'choose' || S.turn !== p) return false;
    if (!sideOf(p, i) || !S.pits[i]) return false;
    var pre = S.pits.slice();
    var rec = simulate(S.pits, p, i);
    rec.mover = p;
    var ended = sideEmpty(S.pits, 1) || sideEmpty(S.pits, 2);
    if (ended) {
      sweep(S.pits);
      S.over = true;
      S.winner = S.pits[6] > S.pits[13] ? 1 : S.pits[13] > S.pits[6] ? 2 : 3;
    }
    S.phase = 'sowing';
    S.last = { kind: 'move', mover: p, from: rec.from, last: rec.last,
               extra: rec.extra, capture: rec.capture ? rec.capture.gain : 0, ended: ended };
    hintPit = -1; hintEl.textContent = '';
    startAnim(pre, rec);
    broadcast(); render();
    return true;
  }
  function startAnim(pre, rec) {
    anim = { id: ++animId, pre: pre, from: rec.from, path: rec.path,
             capture: rec.capture, mover: rec.mover, extra: rec.extra,
             t: 0, step: 0, sounded: 0 };
    sPick();
  }
  function animDuration(a) {
    var iv = reduced ? 0.04 : 0.16;
    return a.path.length * iv + (a.capture ? 0.5 : 0.28);
  }
  function resolveAfterAnim() {
    /* authoritative side only */
    if (!S || S.phase !== 'sowing') return;
    var last = S.last;
    if (S.over) {
      S.phase = 'over';
      finishGame();
    } else {
      S.phase = 'choose';
      if (!last.extra) S.turn = 3 - S.turn;
      saveContinue();
    }
    broadcast(); render();
    if (S.over) after(reduced ? 0.3 : 1.1, gameOverPanel);
    else advance();
  }
  function advance() {
    if (!playing || !S || S.over || S.phase !== 'choose') return;
    if (mode === 'cpu' && S.turn === 2) {
      after(reduced ? 0.25 : 0.7, function () {
        if (playing && mode === 'cpu' && S && !S.over && S.phase === 'choose' && S.turn === 2)
          doMove(2, aiMove());
      });
    }
  }
  function finishGame() {
    store('save', null); syncContinue();
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('stats-' + level) || { w: 0, l: 0 };
      if (S.winner === 1) st.w++;
      if (S.winner === 2) st.l++;
      store('stats-' + level, st); updateRecord();
    }
    if (mode === 'duo' || S.winner === 3 || isYou(S.winner)) sWin(); else sLose();
  }
  function saveContinue() {
    if (mode === 'online' || !S || S.over) return;
    store('save', { mode: mode, level: level, seedsPer: seedsPer, pits: S.pits, turn: S.turn });
    syncContinue();
  }

  /* ---------- texts ---------- */
  function lastText(v) {
    var n = names(), last = v.last || { kind: 'start' };
    if (v.over) {
      if (v.winner === 3) return 'Draw! ' + v.pits[6] + ' – ' + v.pits[13] + '.';
      var w = v.winner;
      return MARKS[w] + ' ' + (mode === 'duo' ? n[w] + ' wins' : isYou(w) ? 'You win' : n[w] + ' wins') +
        ' ' + v.pits[6] + ' – ' + v.pits[13] + '!';
    }
    if (last.kind === 'start')
      return MARKS[v.turn] + ' ' + (isYou(v.turn) ? 'Your turn' : n[v.turn] + ' to move') +
        ' — sow one of the ' + colorName(v.turn) + ' pits.';
    var who = isYou(last.mover) ? 'You' : n[last.mover];
    var msg = '';
    if (last.capture) msg = who + (isYou(last.mover) ? ' capture' : ' captures') + ' ' + last.capture + ' seeds! ';
    if (last.extra && !last.ended)
      msg += who + (isYou(last.mover) ? ' land' : ' lands') + ' in the store — extra turn.';
    if (msg) return msg;
    return MARKS[v.turn] + ' ' + (isYou(v.turn) ? 'Your turn.' : n[v.turn] + ' to move.');
  }
  function hintText() {
    var v = view();
    if (!v || v.over) return '';
    if (mode === 'cpu' && v.turn === 2) return 'The computer is thinking…';
    if (canAct()) return 'Tap a glowing pit, or press 1–6. Land in your store for an extra turn.';
    if (mode === 'online' && v.turn !== mySeat) return 'Waiting for your rival…';
    return '';
  }

  /* ---------- board drawing ---------- */
  var geo = null;
  function layout() {
    var w = boardEl.clientWidth, h = boardEl.clientHeight;
    if (!w || !h) return null;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (boardEl.width !== Math.round(w * dpr)) {
      boardEl.width = Math.round(w * dpr); boardEl.height = Math.round(h * dpr);
    }
    var vertical = h > w;
    var unit = Math.min((vertical ? h : w) / 8.4, (vertical ? w : h) / 2.9);
    geo = { w: w, h: h, dpr: dpr, vertical: vertical, unit: unit, cx: w / 2, cy: h / 2 };
    return geo;
  }
  function pitPos(i) {
    var lx, ly;
    if (i === 6) { lx = 3.55; ly = 0; }
    else if (i === 13) { lx = -3.55; ly = 0; }
    else if (i < 6) { lx = -2.5 + i; ly = 0.68; }
    else { lx = 2.5 - (i - 7); ly = -0.68; }
    lx *= geo.unit; ly *= geo.unit;
    return geo.vertical ? { x: geo.cx - ly, y: geo.cy + lx } : { x: geo.cx + lx, y: geo.cy + ly };
  }
  function displayPits(v) {
    if (!anim) return v.pits;
    var cur = anim.pre.slice();
    cur[anim.from] = 0;
    for (var j = 0; j < anim.step && j < anim.path.length; j++) cur[anim.path[j]]++;
    if (anim.step >= anim.path.length && anim.capture && anim.t > anim.path.length * (reduced ? 0.04 : 0.16) + 0.18) {
      cur[anim.capture.at] = 0; cur[anim.capture.opp] = 0;
      cur[storeOf(anim.mover)] += anim.capture.gain;
    }
    return cur;
  }
  function seedOffset(pit, k, big) {
    var a = k * 2.4 + pit * 1.7, rr = Math.min(1, Math.sqrt(k) * 0.24) * (big ? 1 : 0.8);
    var ox = Math.cos(a) * rr, oy = Math.sin(a) * rr;
    if (big) { if (geo.vertical) ox *= 1.9; else oy *= 1.9; }
    return { x: ox, y: oy };
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawBoard() {
    var v = view(); if (!v) return;
    if (!layout()) return;
    var ctx = boardEl.getContext('2d');
    ctx.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0);
    ctx.clearRect(0, 0, geo.w, geo.h);
    var light = document.documentElement.dataset.theme === 'light';
    var unit = geo.unit, vertical = geo.vertical;
    var bw = unit * 8.4, bh = unit * 2.9;
    var w = vertical ? bh : bw, hh = vertical ? bw : bh;
    var x0 = geo.cx - w / 2, y0 = geo.cy - hh / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 10;
    var wood = ctx.createLinearGradient(x0, y0, x0 + w, y0 + hh);
    if (light) { wood.addColorStop(0, '#c98d4e'); wood.addColorStop(0.5, '#b0763a'); wood.addColorStop(1, '#96602c'); }
    else { wood.addColorStop(0, '#b8763f'); wood.addColorStop(0.5, '#9a5e2e'); wood.addColorStop(1, '#7d4a22'); }
    rr(ctx, x0, y0, w, hh, unit * 0.55); ctx.fillStyle = wood; ctx.fill();
    ctx.restore();
    ctx.save(); rr(ctx, x0, y0, w, hh, unit * 0.55); ctx.clip();
    ctx.strokeStyle = 'rgba(60,30,10,.18)'; ctx.lineWidth = 2;
    for (var k = -10; k < 10; k++) {
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(geo.cx + k * unit * 0.35, y0);
        ctx.bezierCurveTo(geo.cx + k * unit * 0.35 + 16, geo.cy, geo.cx + k * unit * 0.35 - 16, geo.cy, geo.cx + k * unit * 0.35, y0 + hh);
      } else {
        ctx.moveTo(x0, geo.cy + k * unit * 0.35);
        ctx.bezierCurveTo(geo.cx, geo.cy + k * unit * 0.35 + 16, geo.cx, geo.cy + k * unit * 0.35 - 16, x0 + w, geo.cy + k * unit * 0.35);
      }
      ctx.stroke();
    }
    ctx.restore();
    rr(ctx, x0 + unit * 0.16, y0 + unit * 0.16, w - unit * 0.32, hh - unit * 0.32, unit * 0.42);
    ctx.strokeStyle = 'rgba(255,231,194,.28)'; ctx.lineWidth = 2; ctx.stroke();
    rr(ctx, x0, y0, w, hh, unit * 0.55);
    ctx.strokeStyle = 'rgba(58,32,12,.55)'; ctx.lineWidth = 2.5; ctx.stroke();

    var pits = displayPits(v);
    var act = canAct();
    for (var i = 0; i < 14; i++) {
      var p = pitPos(i), big = i === 6 || i === 13;
      var g = ctx.createRadialGradient(p.x, p.y - unit * 0.1, unit * 0.05, p.x, p.y, unit * 0.52);
      g.addColorStop(0, '#2e1a0c'); g.addColorStop(1, '#5e3418');
      ctx.fillStyle = g;
      if (big) {
        var ew = vertical ? unit * 1.15 : unit * 0.48, eh = vertical ? unit * 0.48 : unit * 1.15;
        rr(ctx, p.x - ew, p.y - eh, ew * 2, eh * 2, unit * 0.45); ctx.fill();
        ctx.strokeStyle = i === 6 ? 'rgba(228,87,46,.85)' : 'rgba(31,158,143,.85)';
        ctx.lineWidth = 3; ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * 0.42, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255,231,194,.30)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * 0.42, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
        ctx.strokeStyle = 'rgba(40,20,6,.5)';
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * 0.42, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      }
      if (act && sideOf(v.turn, i) && pits[i] > 0) {
        ctx.strokeStyle = 'rgba(255,209,102,.9)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * 0.46, 0, 7); ctx.stroke();
      }
      if (i === hintPit) {
        ctx.strokeStyle = '#7ee08a'; ctx.lineWidth = 3.5; ctx.setLineDash([7, 5]);
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * 0.5, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      }
      if (!anim && v.last && v.last.kind === 'move' && v.last.last === i && !v.over) {
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 2.5; ctx.setLineDash([4, 5]);
        ctx.beginPath(); ctx.arc(p.x, p.y, unit * (big ? 0.52 : 0.5), 0, 7); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    /* seeds */
    var r = Math.max(3.5, unit * 0.085);
    function drawSeed(x, y, col) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1.5;
      var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
      g.addColorStop(0, '#fff'); g.addColorStop(0.35, col); g.addColorStop(1, col);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      ctx.restore();
    }
    for (var pi = 0; pi < 14; pi++) {
      var pp = pitPos(pi), big2 = pi === 6 || pi === 13;
      for (var s = 0; s < pits[pi]; s++) {
        var o = seedOffset(pi, s, big2);
        drawSeed(pp.x + o.x * unit * 0.42, pp.y + o.y * unit * 0.42,
                 SEED_COLS[(pi * 7 + s * 3) % 6]);
      }
    }
    /* seeds still in hand hover over the current pit */
    if (anim && anim.step < anim.path.length) {
      var cur = anim.step === 0 ? anim.from : anim.path[anim.step - 1];
      var cp = pitPos(cur), left = anim.path.length - anim.step;
      for (var hnd = 0; hnd < left; hnd++) {
        var hx = cp.x + ((hnd % 3) - 1) * r * 1.7;
        var hy = cp.y - unit * 0.55 - Math.floor(hnd / 3) * r * 1.7;
        if (vertical) { hx = cp.x - unit * 0.55 - Math.floor(hnd / 3) * r * 1.7; hy = cp.y + ((hnd % 3) - 1) * r * 1.7; }
        drawSeed(hx, hy, SEED_COLS[(anim.from * 7 + hnd * 3) % 6]);
      }
    }
    /* counts */
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (var ci = 0; ci < 14; ci++) {
      var cp2 = pitPos(ci);
      if (ci === 6 || ci === 13) {
        ctx.font = '900 ' + Math.round(unit * 0.62) + 'px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255,231,194,.30)';
        ctx.fillText(String(pits[ci]), cp2.x, cp2.y + 2);
      } else {
        var mine = ci < 6 ? 1 : -1;
        var tx = vertical ? cp2.x - mine * unit * 0.64 : cp2.x;
        var ty = vertical ? cp2.y : cp2.y + mine * unit * 0.64;
        ctx.font = '800 ' + Math.round(Math.max(12, unit * 0.27)) + 'px system-ui, sans-serif';
        ctx.fillStyle = '#ffe7c2';
        ctx.fillText(String(pits[ci]), tx, ty);
      }
    }
    /* side marks */
    ctx.font = '900 ' + Math.round(Math.max(13, unit * 0.3)) + 'px system-ui, sans-serif';
    var m1 = pitPos(6), m2 = pitPos(13);
    ctx.fillStyle = '#ffb59d';
    ctx.fillText(MARKS[1], vertical ? m1.x + unit * 0.78 : m1.x, vertical ? m1.y : m1.y - unit * 0.82);
    ctx.fillStyle = '#9fe8dc';
    ctx.fillText(MARKS[2], vertical ? m2.x - unit * 0.78 : m2.x, vertical ? m2.y : m2.y + unit * 0.82);
  }

  /* ---------- render ---------- */
  function render() {
    var v = view(); if (!v) return;
    var n = names();
    hudTurn.textContent = v.over ? 'Game over'
      : MARKS[v.turn] + ' ' + (isYou(v.turn) ? 'Your turn' : n[v.turn] + ' to move');
    hudScore.textContent = MARKS[1] + ' ' + n[1] + ' ' + v.pits[6] + ' · ' + MARKS[2] + ' ' + n[2] + ' ' + v.pits[13];
    $('sb-name-1').textContent = MARKS[1] + ' ' + n[1];
    $('sb-name-2').textContent = MARKS[2] + ' ' + n[2];
    $('sb-store-1').textContent = v.pits[6];
    $('sb-store-2').textContent = v.pits[13];
    $('sb-side-1').classList.toggle('turn', !v.over && v.turn === 1);
    $('sb-side-2').classList.toggle('turn', !v.over && v.turn === 2);
    $('hud-mode-name').textContent = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 players' : 'Online';
    $('hud-mode-sub').textContent = (mode === 'cpu' ? LEVELS[level] + ' · ' : mode === 'online'
      ? 'You are ' + colorName(mySeat) + ' ' + MARKS[mySeat] + ' · ' : '')
      + seedsPer + ' seeds per pit';
    updatePing();
    if (!panelOpen) resultEl.textContent = lastText(v);
    hintEl.textContent = hintPit >= 0 ? hintEl.textContent : hintText();
    /* numbered pit buttons for the human side, left to right on screen */
    var seat = humanTurnSeat();
    var order = seat === 1 ? [0, 1, 2, 3, 4, 5] : [12, 11, 10, 9, 8, 7];
    pitBtnsEl.innerHTML = '';
    order.forEach(function (pit, idx) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'pit-btn';
      btn.dataset.pit = String(pit);
      btn.style.background = seat === 1 ? '#c94f26' : '#177e70';
      btn.innerHTML = (idx + 1) + '<small>' + v.pits[pit] + ' seeds</small>';
      btn.setAttribute('aria-label', 'Pit ' + (idx + 1) + ', ' + v.pits[pit] + ' seeds');
      if (canAct() && v.turn === seat && v.pits[pit] > 0) btn.classList.add('can');
      if (pit === hintPit) btn.classList.add('hinted');
      btn.addEventListener('click', function (e) { e.currentTarget.blur(); humanPit(pit); });
      pitBtnsEl.appendChild(btn);
    });
    hintBtn.disabled = !canAct();
    drawBoard();
  }

  /* ---------- human input ---------- */
  function explainPit(pit) {
    var v = view();
    if (!v || v.over) return 'The game is over.';
    if (anim || v.phase !== 'choose') return 'Wait for the seeds to settle.';
    if (mode === 'cpu' && v.turn === 2) return 'The computer is thinking…';
    if (mode === 'online' && v.turn !== mySeat) return 'It is your rival\u2019s turn.';
    if (pit === 6 || pit === 13) return 'That is a store — sow from a small pit.';
    if (!sideOf(v.turn, pit)) return 'That pit belongs to ' + names()[3 - v.turn] + '.';
    if (!v.pits[pit]) return 'That pit is empty.';
    return 'You cannot sow that pit now.';
  }
  function humanPit(pit) {
    var v = view(); if (!v || !playing || panelOpen) return;
    if (!canAct() || !sideOf(v.turn, pit) || !v.pits[pit]) {
      resultEl.textContent = explainPit(pit); sBad(); return;
    }
    sendMove(pit);
  }
  function sendMove(pit) {
    if (mode === 'online' && mySeat !== hostSeat) {
      localLock = true; render();
      var m = { k: 'move', pit: pit };
      if (!room.sendDirect(m, { reliable: true })) room.send('move', m);
      return;
    }
    doMove(view().turn, pit);
  }
  function showHint() {
    var v = view();
    if (!canAct()) { resultEl.textContent = explainPit(humanTurnSeat() === 1 ? 0 : 12); sBad(); return; }
    var best = bestPit(v.pits, v.turn);
    if (!best) return;
    hintPit = best.pit;
    var seat = humanTurnSeat();
    var num = seat === 1 ? best.pit + 1 : 13 - best.pit;
    var why = best.rec.capture ? 'captures ' + best.rec.capture.gain + ' seeds'
      : best.rec.extra ? 'lands in your store — extra turn'
      : 'the strongest sow by search';
    hintEl.textContent = '★ Pit ' + num + ': ' + why + '.';
    sClick(); render();
    hintEl.textContent = '★ Pit ' + num + ': ' + why + '.';
  }
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); showHint(); });
  boardEl.addEventListener('pointerdown', function (e) {
    var v = view(); if (!v || !playing || panelOpen) return;
    if (!layout()) return;
    var rect = boardEl.getBoundingClientRect();
    var x = e.clientX - rect.left, y = e.clientY - rect.top;
    var best = -1, bd = geo.unit * 0.58;
    for (var i = 0; i < 14; i++) {
      var p = pitPos(i), d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) humanPit(best);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (e.key === 'm' || e.key === 'M') { toggleSound(); return; }
    if (!playing || panelOpen) return;
    if (e.key === 'h' || e.key === 'H') { showHint(); return; }
    if (/^[1-6]$/.test(e.key)) {
      var v = view(); if (!v) return;
      var seat = humanTurnSeat(), num = +e.key;
      humanPit(seat === 1 ? num - 1 : 13 - num);
    }
  });

  /* ---------- panels ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over || panelOpen) return;
    var n = names();
    var lines = MARKS[1] + ' ' + n[1] + ' ' + v.pits[6] + ' seeds\n' +
                MARKS[2] + ' ' + n[2] + ' ' + v.pits[13] + ' seeds';
    if (mode === 'cpu') {
      var st = store('stats-' + level) || { w: 0, l: 0 };
      lines += '\n' + LEVELS[level] + ': ' + st.w + ' wins · ' + st.l + ' losses';
    }
    if (mode === 'online') lines += '\nPlay again if your rival agrees too — you swap sides.';
    var title = v.winner === 3 ? 'Draw!'
      : mode === 'duo' ? n[v.winner] + ' wins!'
      : isYou(v.winner) ? 'You win!' : n[v.winner] + ' wins';
    showPanel('Game over', title, lines,
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch();
        else startLocal(mode);
      },
      'Main menu', openMenu);
  }

  /* ---------- mini ping (online only) ---------- */
  var pingRtt = null, pingTimer = null;
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingProbe() { pingSend({ k: 'ping', t: performance.now() }); }
  function pingReceive(m) {
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.k === 'pong') {
      if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
      return true;
    }
    return false;
  }

  /* ---------- online: host arbitrates moves (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, hostSeat: hostSeat, seedsPer: seedsPer,
      pits: S.pits, turn: S.turn, phase: S.phase, last: S.last,
      over: S.over, winner: S.winner,
      anim: anim ? { id: anim.id, pre: anim.pre, from: anim.from, path: anim.path,
                     capture: anim.capture, mover: anim.mover, extra: anim.extra } : null
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (pingReceive(m)) return; // older clients simply ignore ping/pong
    if (!room || !room.isHost || !S) return;
    var guestSeat = 3 - hostSeat;
    if (m.k === 'move') {
      if (S.turn === guestSeat) doMove(guestSeat, m.pit);  // validates turn and pit
    } else if (m.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    appliedSeq = snap.seq; G = snap; localLock = false;
    hostSeat = snap.hostSeat; mySeat = 3 - hostSeat; seedsPer = snap.seedsPer;
    if (snap.anim && (!anim || anim.id !== snap.anim.id)) {
      anim = { id: snap.anim.id, pre: snap.anim.pre, from: snap.anim.from,
               path: snap.anim.path, capture: snap.anim.capture,
               mover: snap.anim.mover, extra: snap.anim.extra, t: 0, step: 0, sounded: 0 };
      sPick();
    }
    if (!snap.anim && snap.phase !== 'sowing') anim = null;
    if (snap.last && snap.last.kind === 'move' && snap.phase !== 'sowing') {
      if (snap.last.capture) sCapture();
      else if (snap.last.extra && !snap.over) sExtra();
    }
    if (!snap.over && panelOpen) hidePanel();   // rematch started
    if (!snap.over) { againMe = false; againPeer = false; }
    render();
    if (snap.over && !wasOver) {
      if (snap.winner === 3 || isYou(snap.winner)) sWin(); else sLose();
      after(reduced ? 0.3 : 1.1, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    hostSeat = 3 - hostSeat;               // swap sides for the rematch
    mySeat = hostSeat;
    resetGame();                           // Coral (now the guest) starts
    broadcast(); render(); advance();
  }
  function startOnline(r) {
    room = r; mode = 'online'; hostSeat = 1;
    mySeat = r.isHost ? 1 : 2;
    playing = true; paused = false; counted = false;
    localLock = false; againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; anim = null; waitingShown = false;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    pingRtt = null; updatePing();
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); hudEl.classList.remove('hidden');
    modeEl.classList.remove('hidden'); $('btn-pause').classList.remove('hidden');
    hidePanel();
    if (r.isHost) {
      resetGame();
      broadcast(); render(); advance();
    } else {
      resultEl.textContent = 'Setting up the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, pit: d.pit };
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    pingProbe();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(pingProbe, 2000);
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); hudEl.classList.remove('hidden');
    modeEl.classList.remove('hidden'); $('btn-pause').classList.remove('hidden');
    hidePanel();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    hostSeat = 1; mySeat = 1;
    store('mode', m === 'cpu' ? 0 : 1);
    store('played', (store('played') || 0) + 1);
    showStage();
    resetGame();
    saveContinue();
    render(); advance();
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.pits) return;
    leaveOnline();
    mode = sv.mode === 'duo' ? 'duo' : 'cpu';
    level = clamp(sv.level || 0, 0, 2);
    seedsPer = clamp(sv.seedsPer || 4, 3, 6);
    playing = true; paused = false; counted = false; timers = [];
    hostSeat = 1; mySeat = 1;
    showStage();
    S = { pits: sv.pits.slice(), turn: sv.turn === 2 ? 2 : 1, phase: 'choose',
          last: { kind: 'start' }, over: false, winner: 0 };
    anim = null; hintPit = -1;
    syncSegs();
    render(); advance();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = []; anim = null;
    hidePanel();
    stageEl.classList.add('hidden'); hudEl.classList.add('hidden');
    modeEl.classList.add('hidden'); $('btn-pause').classList.add('hidden'); updatePing();
    startEl.classList.remove('hidden');
    updateRecord(); syncContinue();
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view(); if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Mancala', 'Online games keep going — the board can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Mancala', hudScore.textContent + '.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function updateRecord() {
    var st = store('stats-' + level) || { w: 0, l: 0 };
    var played = store('played') || 0;
    recordEl.textContent = played
      ? LEVELS[level] + ': ' + st.w + ' wins · ' + st.l + ' losses · games started: ' + played : '';
  }
  function syncContinue() {
    var sv = store('save');
    var btn = $('btn-continue');
    if (sv && sv.pits) {
      btn.classList.remove('hidden');
      btn.textContent = 'Continue ' + (sv.mode === 'duo' ? '2-player' : LEVELS[clamp(sv.level || 0, 0, 2)]) +
        ' game · ' + sv.pits[6] + ' – ' + sv.pits[13];
    } else btn.classList.add('hidden');
  }
  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      b.classList.toggle('on', +b.dataset.level === level);
      b.setAttribute('aria-pressed', String(+b.dataset.level === level));
    });
    document.querySelectorAll('.seg-btn.sed').forEach(function (b) {
      b.classList.toggle('on', +b.dataset.seeds === seedsPer);
      b.setAttribute('aria-pressed', String(+b.dataset.seeds === seedsPer));
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('level', v); updateRecord(); });
  segGroup('.seg-btn.sed', 'seeds', seedsPer, function (v) { seedsPer = v; store('seeds', v); syncSegs(); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  $('btn-continue').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Mancala', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  // fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); toggleSound(); });
  syncSound(); updateRecord(); syncContinue();
  window.addEventListener('resize', function () { if (playing) render(); });
  document.addEventListener('pewplay-theme', function () { if (playing) render(); });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* demo positions for screenshots, as in the original (?demo=1..3) */
  function demo(n) {
    mode = 'cpu'; playing = true; paused = false; timers = [];
    showStage();
    var sets = { 1: [5, 0, 6, 6, 5, 5, 2, 5, 5, 4, 0, 6, 5, 0],
                 2: [2, 7, 0, 3, 1, 4, 14, 0, 3, 5, 1, 2, 4, 6],
                 3: [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0] };
    S = { pits: sets[n].slice(), turn: 1, phase: 'choose', over: false, winner: 0,
          last: n === 1 ? { kind: 'move', mover: 1, from: 5, last: 6, extra: true, capture: 0 }
              : n === 2 ? { kind: 'move', mover: 1, from: 1, last: 2, extra: false, capture: 6 }
              : { kind: 'start' } };
    anim = null; hintPit = -1;
    render();
  }

  /* ---------- main loop: timers, sowing animation, heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      if (anim) {
        anim.t += dt;
        var iv = reduced ? 0.04 : 0.16;
        var step = Math.min(anim.path.length, Math.floor(anim.t / iv));
        if (step !== anim.step) {
          anim.step = step;
          sDrop(anim.path.length - step);
          render();
        }
        if (anim.t >= animDuration(anim)) {
          var doneAnim = anim; anim = null;
          if (mode === 'online' && mySeat !== hostSeat) {
            if (doneAnim.capture) sCapture();
            else if (doneAnim.extra) sExtra();
            render();
          } else {
            if (doneAnim.capture) sCapture();
            else if (doneAnim.extra && S && !S.over) sExtra();
            resolveAfterAnim();
          }
        } else drawBoard();
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var vv = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && vv && !vv.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && vv && !vv.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetGame();
  playing = false;
  var demoN = /[?&]demo=([1-3])/.exec(location.search);
  if (demoN) demo(+demoN[1]);
  requestAnimationFrame(frame);
})();
