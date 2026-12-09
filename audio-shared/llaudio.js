/* Little Learners shared audio runtime (LLA) v1 - natural pre-recorded voice, pure phonics sounds, looping music, sfx.
   Plain ES2017, no dependencies. Load with <script src="../audio-shared/llaudio.js"><\/script> before the game script.
   Packs are small JS files that call LLA.addPack(name, {v: {textKey: base64mp3}, p: {soundId: base64mp3}, f: [[pre|suf, frame]], m: {track: {d, ls, le}}, s: {sfx: base64}}).
   Text spoken by a game may contain pure-sound tokens like "\u27e6s\u27e7". Lines with no clip fall back to the game's Web Speech function.
   Docs: /workspace/audio-shared/README.md */
(function () {
  "use strict";
  if (typeof window === "undefined" || window.LLA) return;
  var W = window, doc = document;
  var musicMeter = null;
  var LOG = { v: 1, state: "none", packs: [], played: 0, fallbacks: 0, fbTexts: [], music: "", errors: [], unlocks: 0, said: [] };
  W.__llaLog = LOG;
  var cfg = { base: "./", shared: "../audio-shared/", musicMap: {}, musicK: 0.55, voiceVol: 1, gap: 0.07, phGap: 0.14 };
  var ctx = null, master = null, comp = null, voiceG = null, musicG = null, duckG = null, sfxG = null, jingG = null;
  var clips = {}, phon = {}, frames = [], tracks = {}, sfxs = {}, bufs = {};
  var packWait = {}, packState = {};
  var musicOn = true, musicVol = 0.6, sfxOn = true, sfxVol = 0.8;

  function norm(t) { return String(t).toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").replace(/(^| )'+|'+( |$)/g, " ").trim(); }
  function segs(text) {
    var out = [], parts = String(text).split(/(\u27e6[a-z0-9]+\u27e7)/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i]; if (!p) continue;
      var m = /^\u27e6([a-z0-9]+)\u27e7$/.exec(p);
      if (m) { out.push({ ph: m[1] }); continue; }
      var ss = p.replace(/([.!?])\s+/g, "$1|").split("|");
      for (var j = 0; j < ss.length; j++) { var s = ss[j].trim(); var k = norm(s); if (k) out.push({ t: s, k: k }); }
    }
    return out;
  }
  /* ---------- audio context, unlock and resume (iOS: suspended / interrupted) ---------- */
  function ensureCtx() {
    if (ctx) return ctx;
    var C = W.AudioContext || W.webkitAudioContext; if (!C) { LOG.state = "unsupported"; return null; }
    try {
      ctx = new C();
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) { /* */ }
      comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.25; comp.connect(ctx.destination);
      master = ctx.createGain(); master.gain.value = 0.95; master.connect(comp);
      musicMeter = ctx.createAnalyser(); musicMeter.fftSize = 512;
      voiceG = ctx.createGain(); voiceG.gain.value = cfg.voiceVol; voiceG.connect(master);
      duckG = ctx.createGain(); duckG.gain.value = 1; duckG.connect(master); duckG.connect(musicMeter);
      musicG = ctx.createGain(); musicG.gain.value = musicOn ? musicVol * cfg.musicK : 0; musicG.connect(duckG);
      jingG = ctx.createGain(); jingG.gain.value = musicOn ? Math.max(0.35, musicVol) * 0.8 : 0; jingG.connect(master);
      sfxG = ctx.createGain(); sfxG.gain.value = sfxOn ? sfxVol * 0.7 : 0; sfxG.connect(master);
      ctx.onstatechange = function () { LOG.state = ctx.state; };
      LOG.state = ctx.state;
    } catch (e) { LOG.errors.push("ctx " + e); ctx = null; }
    return ctx;
  }
  function resume() {
    if (!ctx) return;
    try { if (ctx.state !== "running" && ctx.state !== "closed") ctx.resume().then(function () { LOG.state = ctx.state; }, function () {}); } catch (e) { /* */ }
  }
  function unlock() {
    LOG.unlocks++;
    if (!ensureCtx()) return;
    resume();
    try { var b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); } catch (e) { /* */ }
    if (wantTrack && !curTrack) startTrack(wantTrack);
  }
  ["pointerdown", "touchstart", "touchend", "mousedown", "keydown", "click"].forEach(function (ev) { W.addEventListener(ev, unlock, { capture: true, passive: true }); });
  doc.addEventListener("visibilitychange", function () { if (!doc.hidden) resume(); });
  W.addEventListener("pageshow", resume); W.addEventListener("focus", resume);

  /* ---------- packs ---------- */
  function addPack(name, data) {
    data = data || {};
    var k; if (data.v) for (k in data.v) clips[k] = data.v[k];
    if (data.p) for (k in data.p) phon[k] = data.p[k];
    if (data.f) { frames = frames.concat(data.f); frames.sort(function (a, b) { return b[1].length - a[1].length; }); }
    if (data.m) for (k in data.m) tracks[k] = data.m[k];
    if (data.s) for (k in data.s) sfxs[k] = data.s[k];
    packState[name] = "ok"; LOG.packs.push(name);
    if (data.next) loadPack(data.next); // big packs are split into parts that chain-load
    var w = packWait[name]; if (w) { delete packWait[name]; w.forEach(function (f) { f(true); }); }
    if (wantTrack && curTrack !== wantTrack && trackId(wantTrack) && tracks[trackId(wantTrack)]) startTrack(wantTrack);
  }
  function packUrl(name) { return (/^(phonemes-|sfx-)/.test(name) ? cfg.shared : /^music-/.test(name) ? (cfg.musicBase || cfg.shared) : cfg.base) + name + ".js"; }
  function loadPack(name, url) {
    if (packState[name] === "ok") return Promise.resolve(true);
    return new Promise(function (res) {
      (packWait[name] = packWait[name] || []).push(res);
      if (packState[name] === "loading") return;
      packState[name] = "loading";
      var s = doc.createElement("script"); s.async = true; s.src = url || packUrl(name);
      var fail = function () { if (packState[name] !== "ok") { packState[name] = "failed"; LOG.errors.push("pack " + name); var w = packWait[name]; delete packWait[name]; (w || []).forEach(function (f) { f(false); }); } };
      s.onerror = fail; setTimeout(fail, 45000);
      (doc.head || doc.documentElement).appendChild(s);
    });
  }
  /* ---------- decoding ---------- */
  function b64buf(b64) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
  function decode(id, b64) {
    if (bufs[id]) return bufs[id];
    var p = new Promise(function (res, rej) {
      if (!ensureCtx()) { rej("noctx"); return; }
      try {
        var r = ctx.decodeAudioData(b64buf(b64), res, rej);
        if (r && r.then) r.then(res, rej);
      } catch (e) { rej(e); }
    });
    p.catch(function (e) { delete bufs[id]; LOG.errors.push("decode " + id); });
    bufs[id] = p; return p;
  }
  /* ---------- voice ---------- */
  var gen = 0, curSrc = null, speaking = false, voiceOn = true, duckOn = false;
  function duck(on) { duckOn = on; if (!ctx || !duckG) return; duckG.gain.cancelScheduledValues(ctx.currentTime); duckG.gain.setTargetAtTime(on ? 0.3 : 1, ctx.currentTime, on ? 0.05 : 0.25); }
  function clipFor(seg) {
    if (seg.ph) return phon[seg.ph] ? [{ id: "p:" + seg.ph, b: phon[seg.ph], ph: 1 }] : null;
    if (clips[seg.k]) return [{ id: "v:" + seg.k, b: clips[seg.k] }];
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i], fk = f[0] + ":" + f[1];
      if (!clips[fk]) continue;
      if (f[0] === "pre" && seg.k.indexOf(f[1] + " ") === 0) { var rest = seg.k.slice(f[1].length + 1); if (clips[rest]) return [{ id: "v:" + fk, b: clips[fk] }, { id: "v:" + rest, b: clips[rest] }]; }
      if (f[0] === "suf" && seg.k.length > f[1].length + 1 && seg.k.slice(-(f[1].length + 1)) === " " + f[1]) { var first = seg.k.slice(0, seg.k.length - f[1].length - 1); if (clips[first]) return [{ id: "v:" + first, b: clips[first] }, { id: "v:" + fk, b: clips[fk] }]; }
    }
    return null;
  }
  function plan(text, o) {
    var out = [], ss = segs(text);
    for (var i = 0; i < ss.length; i++) {
      var c = voiceOn ? clipFor(ss[i]) : null;
      if (c) { for (var j = 0; j < c.length; j++) out.push(c[j]); continue; }
      var fb = ss[i].ph ? (o && o.phFallback ? o.phFallback(ss[i].ph) : ss[i].ph) : ss[i].t;
      var last = out[out.length - 1];
      if (last && last.fb !== undefined) last.fb += " " + fb; else out.push({ fb: fb });
    }
    return out;
  }
  function has(text) { var p = plan(text); for (var i = 0; i < p.length; i++) if (p[i].fb !== undefined) return false; return p.length > 0; }
  function playBuf(buf, my, done) {
    if (my !== gen) return;
    try {
      var s = ctx.createBufferSource(); s.buffer = buf; s.connect(voiceG); curSrc = s;
      var fired = false, fin = function () { if (fired) return; fired = true; if (curSrc === s) curSrc = null; done(); };
      s.onended = fin; setTimeout(fin, buf.duration * 1000 + 600);
      s.start(0); LOG.played++;
    } catch (e) { LOG.errors.push("play " + e); done(); }
  }
  function say(text, o) {
    o = o || {};
    var my = ++gen; stopSrc();
    var items = plan(text, o);
    LOG.said.push(String(text).slice(0, 80)); if (LOG.said.length > 40) LOG.said.shift();
    var useCtx = ensureCtx(); resume();
    // decode everything up front (fast) so playback is gapless
    items.forEach(function (it) { if (it.b && useCtx) it.p = decode(it.id, it.b); });
    speaking = true; duck(true);
    var i = 0;
    var end = function () { if (my !== gen) return; speaking = false; duck(false); if (o.onEnd) try { o.onEnd(); } catch (e) { /* */ } };
    var next = function () {
      if (my !== gen) return;
      if (i >= items.length) { end(); return; }
      var it = items[i++], prevPh = i > 1 && items[i - 2].ph;
      var go = function () {
        if (it.fb !== undefined || !it.p || !ctx || ctx.state !== "running") {
          var t = it.fb !== undefined ? it.fb : null;
          if (t === null) { // clip exists but audio not ready: fall back for this piece only
            t = it.id.indexOf("p:") === 0 ? (o.phFallback ? o.phFallback(it.id.slice(2)) : "") : it.id.replace(/^v:(pre:|suf:)?/, "");
          }
          LOG.fallbacks++; LOG.fbTexts.push(t.slice(0, 60)); if (LOG.fbTexts.length > 30) LOG.fbTexts.shift();
          if (o.fallback && t) { var fired = false; o.fallback(t, function () { if (!fired) { fired = true; next(); } }); } else next();
          return;
        }
        it.p.then(function (buf) { playBuf(buf, my, next); }, function () { it.p = null; go(); });
      };
      var gap = it.ph || prevPh ? cfg.phGap : (i > 1 ? cfg.gap : 0);
      if (gap) setTimeout(go, gap * 1000); else go();
    };
    // give a suspended context a moment to resume after the tap that triggered this line
    if (useCtx && ctx.state !== "running") setTimeout(next, 120); else next();
  }
  function stopSrc() { if (curSrc) { try { curSrc.onended = null; curSrc.stop(0); } catch (e) { /* */ } curSrc = null; } }
  function stop() { gen++; stopSrc(); if (speaking) { speaking = false; duck(false); } }

  /* ---------- music ---------- */
  var wantTrack = "", curTrack = "", curNode = null, curGain = null, rateV = 1;
  function trackId(name) { return cfg.musicMap[name] || (tracks[name] ? name : ""); }
  function startTrack(name) {
    var id = trackId(name); if (!id) return;
    if (!tracks[id]) { loadPack("music-" + id); return; }
    if (!ensureCtx()) return;
    var t = tracks[id];
    decode("m:" + id, t.d).then(function (buf) {
      if (wantTrack !== name || curTrack === name) return;
      var old = curNode, oldG = curGain, now = ctx.currentTime;
      var g = ctx.createGain(); g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(1, now + 0.5); g.connect(musicG);
      var s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      var ls = t.ls || 0, le = t.le || buf.duration; if (le > buf.duration - 0.01) le = buf.duration - 0.01;
      s.loopStart = ls; s.loopEnd = le; s.playbackRate.value = rateV; s.connect(g); s.start(now, ls);
      curNode = s; curGain = g; curTrack = name; LOG.music = name;
      if (old && oldG) { oldG.gain.cancelScheduledValues(now); oldG.gain.setTargetAtTime(0.0001, now, 0.15); try { old.stop(now + 1); } catch (e) { /* */ } }
    }, function () {});
  }
  var music = {
    has: function (name) { return !!trackId(name); },
    play: function (name) { if (!trackId(name)) return false; wantTrack = name; if (curTrack !== name) { if (ctx) startTrack(name); else if (!tracks[trackId(name)]) loadPack("music-" + trackId(name)); } return true; },
    stop: function () { wantTrack = ""; curTrack = ""; LOG.music = ""; if (curNode && ctx) { var g = curGain, n = curNode; g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12); try { n.stop(ctx.currentTime + 0.8); } catch (e) { /* */ } } curNode = null; curGain = null; },
    playing: function () { return curTrack; },
    wanted: function () { return wantTrack; },
    rate: function (r) { rateV = r; if (curNode && ctx) curNode.playbackRate.setTargetAtTime(r, ctx.currentTime, 0.12); },
    preload: function (name) { var id = trackId(name); if (id && !tracks[id]) return loadPack("music-" + id); return Promise.resolve(!!id); }
  };
  function setMusic(on, vol) { musicOn = !!on; musicVol = vol == null ? musicVol : vol; if (ctx && musicG) { musicG.gain.setTargetAtTime(musicOn ? musicVol * cfg.musicK : 0, ctx.currentTime, 0.1); jingG.gain.setTargetAtTime(musicOn ? Math.max(0.35, musicVol) * 0.8 : 0, ctx.currentTime, 0.05); } }
  function setSfx(on, vol) { sfxOn = !!on; sfxVol = vol == null ? sfxVol : vol; if (ctx && sfxG) sfxG.gain.setTargetAtTime(sfxOn ? sfxVol * 0.7 : 0, ctx.currentTime, 0.05); }
  function playOne(id, b64, dest, after) {
    if (!b64 || !ensureCtx() || ctx.state !== "running") return false;
    decode(id, b64).then(function (buf) { var s = ctx.createBufferSource(); s.buffer = buf; s.connect(dest); s.start(0); if (after) after(buf.duration); }, function () {});
    return true;
  }
  function sfx(name) { return sfxOn ? playOne("s:" + name, sfxs[name], sfxG) : !!sfxs[name]; }
  function jingle(name) {
    var t = tracks["jingle-" + name] || tracks[name]; if (!t) return false;
    if (!musicOn) return true;
    return playOne("m:jingle-" + name, t.d, jingG, function (d) { if (curGain && ctx) { var now = ctx.currentTime; curGain.gain.cancelScheduledValues(now); curGain.gain.setTargetAtTime(0.15, now, 0.05); curGain.gain.setTargetAtTime(1, now + d, 0.4); } });
  }
  W.LLA = {
    version: 1, norm: norm, segs: segs,
    init: function (o) { for (var k in o) cfg[k] = o[k]; (o.packs || []).forEach(function (p) { loadPack(p); }); return W.LLA; },
    addPack: addPack, loadPack: loadPack, packState: function (n) { return packState[n] || ""; },
    has: has, hasPh: function (id) { return !!phon[id]; }, hasClip: function (k) { return !!clips[norm(k)]; },
    say: say, stop: stop, speaking: function () { return speaking; },
    setVoice: function (on) { voiceOn = !!on; }, voiceOn: function () { return voiceOn; },
    music: music, setMusic: setMusic, setSfx: setSfx, sfx: sfx, hasSfx: function (n) { return !!sfxs[n]; }, jingle: jingle, duck: duck,
    unlock: unlock, resume: resume, ctx: function () { return ctx; }, log: LOG,
    musicLevel: function () { if (!musicMeter) return 0; var d = new Float32Array(musicMeter.fftSize); musicMeter.getFloatTimeDomainData(d); var e = 0; for (var i = 0; i < d.length; i++) e += d[i] * d[i]; return Math.sqrt(e / d.length); } // test hook
  };
})();
