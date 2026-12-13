/* "Kafka, Drawn" (_posts/2026-12-13-Kafka-Drawn.md): the live topic in the hero
   and the five "Try it" explainers. Styles: assets/css/kafka-drawn.css.
   The post reads fine without this script: the hero stays a still image and
   the explainers, which are `hidden` in the markup, never appear. */
(function () {
  'use strict';

  /* ---- Kafka's partitioner hash: Utils.murmur2, 32-bit, seed 0x9747b28c ---- */

  function murmur2(b) {
    var m = 0x5bd1e995;
    var h = (0x9747b28c ^ b.length) | 0;
    var l4 = b.length >> 2;
    for (var i = 0; i < l4; i++) {
      var j = i * 4;
      var k = (b[j] & 255) | ((b[j + 1] & 255) << 8) | ((b[j + 2] & 255) << 16) | ((b[j + 3] & 255) << 24);
      k = Math.imul(k, m); k ^= k >>> 24; k = Math.imul(k, m);
      h = Math.imul(h, m); h ^= k;
    }
    var r = b.length & 3, o = b.length & ~3;
    if (r === 3) h ^= (b[o + 2] & 255) << 16;
    if (r >= 2) h ^= (b[o + 1] & 255) << 8;
    if (r >= 1) { h ^= b[o] & 255; h = Math.imul(h, m); }
    h ^= h >>> 13; h = Math.imul(h, m); h ^= h >>> 15;
    return h | 0;
  }
  function utf8(s) { return Array.prototype.slice.call(new TextEncoder().encode(s)); }
  function toPositive(h) { return h & 0x7fffffff; }

  var reducedMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return n.toLocaleString('en-US'); };
  var $ = function (sel, el) { return el.querySelector(sel); };

  /* ---- hero: a live topic ----
     Two producers append keyed records (the key picks the partition, with the
     real hash), two consumer groups read at their own offsets, and retention
     drops the oldest segment whether it was read or not. render() is pure, so
     a single frame can be drawn for readers who asked for reduced motion and
     for the still image (tools: see the post's image, 00-live-topic.webp). */

  var KEYS = ['user-1', 'user-2', 'user-4', 'user-5', 'user-8', 'user-12'];
  var PART = KEYS.map(function (k) { return toPositive(murmur2(utf8(k))) % 3; });
  var G = { x0: 304, step: 28, cw: 23, ch: 36, rows: [136, 240, 344], max: 20, drop: 5, chipX: 936, anaY: 464 };
  var PROD = [{ name: 'checkout-svc', y: 188 }, { name: 'payments-svc', y: 292 }];
  var VIEW = { wide: '0 0 1200 540', narrow: '246 22 650 364' };
  var ease = function (t) { return t < 0 ? 0 : t > 1 ? 1 : 1 - Math.pow(1 - t, 3); };

  function initialState() {
    var seed = 11;
    var rnd = function () { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    var P = [0, 1, 2].map(function () { return { start: 0, cells: [], dropT: null }; });
    for (var i = 0; i < 60; i++) {
      var ki = Math.floor(rnd() * KEYS.length), p = PART[ki];
      if (P[p].cells.length < [12, 9, 11][p]) P[p].cells.push({ k: ki, t: -1e9 });
    }
    return { P: P, bill: [9, 6, 8], ana: [4, 3, 5], fly: [], dots: [], flash: [] };
  }

  function viewStart(p, now) { return p.start + (p.dropT === null ? 0 : G.drop * ease((now - p.dropT) / 600)); }
  function cellX(p, off, now) { return G.x0 + (off - viewStart(p, now)) * G.step; }

  function legend() {
    // keys grouped by the partition they hash to, one partition per line,
    // stacked in the same order as the tracks above: "p0 ← ■ user-8 ■ user-12"
    var o = [];
    [0, 1, 2].forEach(function (p) {
      var x = 292, y = 434 + p * 24;
      o.push('<text x="' + x + '" y="' + (y + 5) + '" class="kd-h-t kd-h-p">p' + p + '</text>');
      o.push('<text x="' + (x + 30) + '" y="' + (y + 5) + '" class="kd-h-t kd-h-s">←</text>');
      x += 56;
      KEYS.forEach(function (k, ki) {
        if (PART[ki] !== p) return;
        o.push('<rect x="' + x + '" y="' + (y - 8) + '" width="15" height="17" rx="4" class="kd-h-cell kd-hk' + ki + '"/>');
        o.push('<text x="' + (x + 21) + '" y="' + (y + 5) + '" class="kd-h-t kd-h-k">' + k + '</text>');
        x += 21 + k.length * 8.1 + 18;
      });
    });
    return o.join('');
  }
  var LEGEND = legend();

  function render(S, now) {
    var o = [];
    o.push('<text x="292" y="58" class="kd-h-t kd-h-b">topic <tspan class="kd-h-m">orders</tspan> · 3 partitions</text>');
    o.push('<text x="884" y="58" class="kd-h-t kd-h-s" text-anchor="end">offsets grow →</text>');
    o.push('<text x="108" y="144" text-anchor="middle" class="kd-h-t kd-h-s">producers</text>');
    PROD.forEach(function (p) {
      o.push('<rect x="24" y="' + (p.y - 26) + '" width="168" height="52" rx="12" class="kd-h-card"/>');
      o.push('<text x="108" y="' + (p.y + 5) + '" text-anchor="middle" class="kd-h-c">' + p.name + '</text>');
    });
    G.rows.forEach(function (y) {
      o.push('<rect x="292" y="' + (y - 32) + '" width="592" height="64" rx="14" class="kd-h-track"/>');
    });
    o.push('<clipPath id="kd-hclip"><rect x="294" y="' + (G.rows[0] - 40) + '" width="588" height="' + (G.rows[2] - G.rows[0] + 80) + '"/></clipPath><g clip-path="url(#kd-hclip)">');
    S.P.forEach(function (p, i) {
      var y = G.rows[i];
      p.cells.forEach(function (c, j) {
        var off = p.start + j, x = cellX(p, off, now), op = 1, sc = 1;
        if (p.dropT !== null && j < G.drop) op = 1 - ease((now - p.dropT) / 450);
        var age = now - c.t;
        if (age < 260) sc = 0.55 + 0.45 * (age / 260);
        var fl = S.flash.some(function (f) { return f.p === i && f.off === off && now - f.t < 380; });
        var w = G.cw * sc, h = G.ch * sc;
        o.push('<rect x="' + (x + (G.cw - w) / 2).toFixed(1) + '" y="' + (y - h / 2 - 2).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) +
          '" rx="5" class="kd-h-cell kd-hk' + c.k + (fl ? ' kd-h-fl' : '') + '" opacity="' + op.toFixed(2) + '"/>');
        if (off % 5 === 0 && op > 0.3) o.push('<text x="' + (x + G.cw / 2) + '" y="' + (y + 28) + '" text-anchor="middle" class="kd-h-t kd-h-o">' + off + '</text>');
      });
      var bx = cellX(p, S.bill[i], now) - 2.5, ax = cellX(p, S.ana[i], now) - 2.5;
      o.push('<path d="M' + bx.toFixed(1) + ' ' + (y - 21) + 'l-6 -9h12z" class="kd-h-pb"/>');
      o.push('<path d="M' + ax.toFixed(1) + ' ' + (y + 17) + 'l-6 9h12z" class="kd-h-pa"/>');
    });
    o.push('</g>');

    o.push('<rect x="912" y="62" width="272" height="324" rx="16" class="kd-h-grp kd-h-gb"/>');
    o.push('<text x="930" y="93" class="kd-h-t kd-h-s">consumer group <tspan class="kd-h-m kd-h-strong">billing</tspan> <tspan class="kd-h-pb">▼</tspan></text>');
    G.rows.forEach(function (y, i) {
      o.push('<rect x="' + G.chipX + '" y="' + (y - 21) + '" width="232" height="42" rx="10" class="kd-h-card"/>');
      o.push('<text x="' + (G.chipX + 14) + '" y="' + (y + 5) + '" class="kd-h-c">billing-' + i + '</text>');
      o.push('<text x="' + (G.chipX + 218) + '" y="' + (y + 5) + '" text-anchor="end" class="kd-h-c kd-h-dim">p' + i + ' @' + S.bill[i] + '</text>');
    });
    o.push('<rect x="912" y="402" width="272" height="100" rx="16" class="kd-h-grp kd-h-ga"/>');
    o.push('<text x="930" y="429" class="kd-h-t kd-h-s">consumer group <tspan class="kd-h-m kd-h-strong">analytics</tspan> <tspan class="kd-h-pa">▲</tspan></text>');
    o.push('<rect x="' + G.chipX + '" y="' + (G.anaY - 21) + '" width="232" height="42" rx="10" class="kd-h-card"/>');
    o.push('<text x="' + (G.chipX + 14) + '" y="' + (G.anaY + 5) + '" class="kd-h-c">analytics-0</text>');
    o.push('<text x="' + (G.chipX + 218) + '" y="' + (G.anaY + 5) + '" text-anchor="end" class="kd-h-c kd-h-dim">p0–p2</text>');

    S.fly.forEach(function (f) {
      var t = ease((now - f.t) / 700), p = S.P[f.p], y1 = G.rows[f.p] - 2;
      var x1 = cellX(p, p.start + p.cells.length + f.slot, now);
      var x0 = 194, y0 = PROD[f.pr].y, cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 60;
      var x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
      var y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
      o.push('<rect x="' + x.toFixed(1) + '" y="' + (y - 15).toFixed(1) + '" width="22" height="30" rx="5" class="kd-h-cell kd-hk' + f.k + '"/>');
    });
    S.dots.forEach(function (d) {
      var t = ease((now - d.t) / 650);
      var x = d.x0 + (d.x1 - d.x0) * t, y = d.y0 + (d.y1 - d.y0) * t;
      o.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="5" class="' + (d.a ? 'kd-h-pa' : 'kd-h-pb') + '"/>');
    });
    G.rows.forEach(function (y, i) {
      o.push('<text x="278" y="' + (y + 6) + '" text-anchor="end" class="kd-h-t kd-h-b">p' + i + '</text>');
    });
    o.push('<text x="292" y="406" class="kd-h-t kd-h-s">One colour per key. A key always hashes to the same partition:</text>');
    o.push(LEGEND);
    o.push('<text x="24" y="514" class="kd-h-t kd-h-s">Each consumer group reads at its own offset (<tspan class="kd-h-pb">▼</tspan> <tspan class="kd-h-pa">▲</tspan>) · retention drops the oldest segment, read or not</text>');
    return o.join('');
  }

  function startHero(svg) {
    var S = initialState();
    var nextEmit = 0, nextBill = [0, 300, 600], nextAna = 0, anaP = 0, pr = 0, running = false, raf = 0;
    var seed = 5;
    var rnd = function () { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    function read(i, ptrs, a, now) {
      var P = S.P[i], end = P.start + P.cells.length;
      if (P.dropT === null && ptrs[i] < end && ptrs[i] >= P.start) {
        var off = ptrs[i], x = cellX(P, off, now) + G.cw / 2;
        S.dots.push({ x0: x, y0: G.rows[i], x1: G.chipX, y1: a ? G.anaY : G.rows[i], t: now, a: a });
        S.flash.push({ p: i, off: off, t: now });
        ptrs[i]++;
      } else if (ptrs[i] < P.start) {
        ptrs[i] = P.start; // retention overtook this group: it resumes at the new log start
      }
    }
    function step(now) {
      if (now > nextEmit) {
        var ki = Math.floor(rnd() * KEYS.length), p = PART[ki], P = S.P[p];
        var inflight = S.fly.filter(function (f) { return f.p === p; }).length;
        if (P.dropT === null && P.cells.length + inflight >= G.max) P.dropT = now;
        if (P.dropT === null) { S.fly.push({ k: ki, p: p, pr: pr, t: now, slot: inflight }); pr = 1 - pr; }
        nextEmit = now + 430;
      }
      S.fly = S.fly.filter(function (f) {
        if (now - f.t < 700) return true;
        S.P[f.p].cells.push({ k: f.k, t: now });
        S.fly.forEach(function (g) { if (g.p === f.p && g.slot > 0) g.slot--; });
        return false;
      });
      S.P.forEach(function (P) {
        if (P.dropT !== null && now - P.dropT >= 600) { P.cells.splice(0, G.drop); P.start += G.drop; P.dropT = null; }
      });
      [0, 1, 2].forEach(function (i) {
        if (now > nextBill[i]) { read(i, S.bill, false, now); nextBill[i] = now + 900 + 300 * i; }
      });
      if (now > nextAna) { read(anaP, S.ana, true, now); anaP = (anaP + 1) % 3; nextAna = now + 520; }
      S.dots = S.dots.filter(function (d) { return now - d.t < 650; });
      S.flash = S.flash.filter(function (f) { return now - f.t < 400; });
      svg.innerHTML = render(S, now);
      if (running) raf = requestAnimationFrame(step);
    }
    var go = function () { if (!running) { running = true; raf = requestAnimationFrame(step); } };
    var stop = function () { running = false; cancelAnimationFrame(raf); };
    var visible = true;
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { visible = e.isIntersecting; });
      if (visible && !document.hidden) go(); else stop();
    }).observe(svg);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || !visible) stop(); else go();
    });
    go();
  }

  function mountHero() {
    var img = document.querySelector('.post > figure.hero > img');
    if (!img || !window.IntersectionObserver || !window.TextEncoder) return;
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'kd-hero');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', img.alt || 'A Kafka topic with three partitions, two producers and two consumer groups');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    var mq = matchMedia('(max-width: 40rem)');
    var fit = function () { svg.setAttribute('viewBox', mq.matches ? VIEW.narrow : VIEW.wide); };
    fit();
    mq.addEventListener('change', fit);
    svg.innerHTML = render(initialState(), 0);
    img.replaceWith(svg);
    if (!reducedMotion) startHero(svg);
  }

  /* ---- "Try it" explainers ---- */

  function seg(name, opts, val, label) {
    return '<div class="kd-fld"><span id="kd-' + name + '-l">' + label + '</span><div class="kd-segs" role="radiogroup" aria-labelledby="kd-' + name + '-l">' +
      opts.map(function (o) {
        return '<button type="button" role="radio" data-n="' + name + '" data-v="' + o[0] + '" aria-checked="' + (String(o[0]) === String(val)) + '">' + o[1] + '</button>';
      }).join('') + '</div></div>';
  }
  function bindSegs(el, state, upd) {
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-n]');
      if (!b) return;
      var v = b.dataset.v, name = b.dataset.n;
      state[name] = isNaN(+v) ? v : +v;
      upd();
      // the controls are redrawn, so put the focus back on the choice just made
      var again = el.querySelector('button[data-n="' + name + '"][aria-checked="true"]');
      if (again) again.focus();
    });
  }

  var W = {};

  /* key -> partition */
  W.hash = function (el) {
    el.innerHTML = '<div class="kd-wg"><div class="kd-ctl">' +
      '<label class="kd-fld kd-grow"><span>Record key (UTF-8)</span><input class="kd-key" type="text" value="user-42" maxlength="80" autocomplete="off" spellcheck="false"></label>' +
      '<label class="kd-fld"><span>Partitions: <b class="kd-nv">6</b></span><input class="kd-n" type="range" min="1" max="24" value="6"></label></div>' +
      '<div class="kd-pipe" aria-live="polite"></div>' +
      '<p class="kd-hint">murmur2 can give a negative number, and a negative number would name a partition that does not exist. So Kafka first clears the top bit (<code>&amp; 0x7fffffff</code>) to make the number positive. The result is not the number without its minus sign.</p>' +
      '<div class="kd-parts"></div><p class="kd-note"></p></div>';
    var key = $('.kd-key', el), n = $('.kd-n', el);
    var upd = function () {
      var k = key.value, N = +n.value, b = utf8(k), h = murmur2(b), pos = toPositive(h), p = pos % N;
      $('.kd-nv', el).textContent = N;
      var hex = b.slice(0, 16).map(function (x) { return x.toString(16).padStart(2, '0'); }).join(' ') + (b.length > 16 ? ' …' : '');
      $('.kd-pipe', el).innerHTML = [['key: ' + b.length + ' bytes', hex || '(empty)'], ['murmur2 hash', fmt(h)], [h < 0 ? 'drop the sign bit' : 'sign bit already clear', fmt(pos)], ['% ' + N, 'partition ' + p]]
        .map(function (c, i) { return '<div class="kd-hp' + (i === 3 ? ' kd-on' : '') + '"><span>' + esc(c[0]) + '</span><b>' + esc(c[1]) + '</b></div>'; })
        .join('<i aria-hidden="true">→</i>');
      $('.kd-parts', el).innerHTML = Array.from({ length: N }, function (_, i) { return '<span' + (i === p ? ' class="kd-on"' : '') + '>p' + i + '</span>'; }).join('');
      var moved = 0;
      for (var i = 1; i <= 12; i++) { var q = toPositive(murmur2(utf8('user-' + i))); if (q % N !== q % (N + 1)) moved++; }
      $('.kd-note', el).textContent = 'Growing to ' + (N + 1) + ' partitions moves about ' + Math.round(100 * N / (N + 1)) + '% of all keys (' + moved + ' of the sample keys user-1 … user-12). ' +
        (k === '' ? 'An empty string is still a key; a null key would use the sticky partitioner instead.' : 'Every record with this key lands in partition ' + p + ', in order.');
    };
    key.addEventListener('input', upd);
    n.addEventListener('input', upd);
    upd();
  };

  /* high watermark stepper */
  W.replication = function (el) {
    var S = [
      { r: [[5, 5], [5, 5], [5, 5]], f: null, pr: 'sending', t: 'Start: three in-sync replicas hold offsets 0–4, so HW = 5 everywhere. A producer sends a batch of two records with acks=all.' },
      { r: [[7, 5], [5, 5], [5, 5]], f: ['P', 0, 'Produce 5–6'], pr: 'waiting in purgatory', t: 'The leader appends offsets 5–6: LEO 7, but HW stays 5 because no follower has them. The request parks in purgatory, holding no thread.' },
      { r: [[7, 5], [7, 5], [5, 5]], f: [1, 0, 'Fetch(5)'], pr: 'waiting in purgatory', t: 'Broker 2 sends Fetch(offset 5), receives 5–6 and appends them. Its LEO is 7, but the leader only knows it asked for 5.' },
      { r: [[7, 5], [7, 5], [7, 5]], f: [2, 0, 'Fetch(5)'], pr: 'waiting in purgatory', t: 'Broker 3 does the same. All three replicas now hold 0–6, yet the HW is still 5: the leader has no proof yet.' },
      { r: [[7, 5], [7, 5], [7, 5]], f: [1, 0, 'Fetch(7)'], pr: 'waiting in purgatory', t: 'Broker 2 asks for offset 7, which proves it has 0–6. HW = min(7, 7, 5) = 5: the leader still waits for broker 3.' },
      { r: [[7, 7], [7, 5], [7, 7]], f: [2, 0, 'Fetch(7)'], pr: 'acknowledged', t: 'Broker 3 asks for offset 7. HW = min(7, 7, 7) = 7: offsets 5–6 are committed, the producer is acknowledged, and broker 3\'s response carries HW 7.' },
      { r: [[7, 7], [7, 7], [7, 7]], f: [0, 1, 'HW 7'], pr: 'acknowledged', t: 'Broker 2\'s parked fetch completes with HW 7. Every replica agrees 0–6 are committed, and consumers can read them.' }
    ];
    var i = 0;
    el.innerHTML = '<div class="kd-wg" tabindex="0" aria-label="High watermark stepper; use the left and right arrow keys">' +
      '<div class="kd-scroll"><svg class="kd-dg" viewBox="0 0 880 286" role="img" aria-label="Three replicas with their log end offsets and high watermarks"></svg></div>' +
      '<p class="kd-cap" aria-live="polite"></p><div class="kd-ctl"><button type="button" class="kd-btn" data-a="-1">← Back</button><button type="button" class="kd-btn kd-pri" data-a="1">Next →</button>' +
      '<button type="button" class="kd-btn" data-a="0">Reset</button><span class="kd-step"></span></div></div>';
    var svg = $('svg', el), cap = $('.kd-cap', el), st = $('.kd-step', el), box = $('.kd-wg', el);
    var ROW = [78, 148, 218], NAMES = ['Broker 1 · leader', 'Broker 2', 'Broker 3'];
    var draw = function () {
      var s = S[i], o = [];
      o.push('<defs><marker id="kd-rep-ah" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0.6L10 5L0 9.4z" class="ah-acc"/></marker></defs>');
      o.push('<text x="24" y="30" class="ts t2">producer:</text><text x="92" y="30" class="ts th ' + (s.pr === 'acknowledged' ? 'tacc' : 'tamb') + '">' + s.pr + '</text>');
      s.r.forEach(function (rv, k) {
        var leo = rv[0], hw = rv[1], y = ROW[k];
        o.push('<text x="24" y="' + (y + 20) + '" class="ts' + (k === 0 ? ' th' : '') + '">' + NAMES[k] + '</text>');
        for (var c = 0; c < 8; c++) {
          var x = 168 + c * 46;
          if (c < leo) o.push('<rect x="' + x + '" y="' + y + '" width="40" height="30" rx="5" class="' + (c < hw ? 'c-ok' : 'c-new') + '"/><text x="' + (x + 20) + '" y="' + (y + 20) + '" class="tx tm" text-anchor="middle">' + c + '</text>');
          else o.push('<rect x="' + x + '" y="' + y + '" width="40" height="30" rx="5" class="ghost"/>');
        }
        var hx = 168 + hw * 46 - 3;
        o.push('<path d="M' + hx + ' ' + (y - 6) + 'V' + (y + 36) + '" class="lacc"/><text x="' + hx + '" y="' + (y - 10) + '" class="tx tacc th" text-anchor="middle">HW</text>');
        o.push('<text x="548" y="' + (y + 20) + '" class="ts t2">LEO ' + leo + ' · HW ' + hw + '</text>');
      });
      o.push('<text x="168" y="270" class="tx t2">consumers can read offsets 0–' + (s.r[0][1] - 1) + ' (below the leader\'s HW)</text>');
      if (s.f) {
        var a = s.f[0], b = s.f[1], lab = s.f[2], ya = a === 'P' ? 22 : ROW[a] + 15, yb = ROW[b] + 15, x0 = 700;
        o.push('<path d="M' + x0 + ' ' + ya + 'C' + (x0 + 46) + ' ' + ya + ' ' + (x0 + 46) + ' ' + yb + ' ' + (x0 + 4) + ' ' + yb + '" class="lacc" marker-end="url(#kd-rep-ah)"/>');
        o.push('<text x="' + (x0 + 54) + '" y="' + ((ya + yb) / 2 + 4) + '" class="ts th tacc">' + lab + '</text>');
        if (a === 'P') o.push('<text x="' + (x0 + 2) + '" y="' + (ya - 6) + '" class="tx t2">producer</text>');
      }
      svg.innerHTML = o.join('');
      cap.textContent = s.t;
      st.textContent = 'Step ' + (i + 1) + ' of ' + S.length;
      $('[data-a="-1"]', el).disabled = i === 0;
      $('[data-a="1"]', el).disabled = i === S.length - 1;
    };
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-a]');
      if (!b) return;
      var a = +b.dataset.a;
      i = a === 0 ? 0 : Math.max(0, Math.min(S.length - 1, i + a));
      draw();
    });
    box.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowRight') { i = Math.min(S.length - 1, i + 1); draw(); }
      if (ev.key === 'ArrowLeft') { i = Math.max(0, i - 1); draw(); }
    });
    draw();
  };

  /* transaction protocol stepper: replaces the static Figure 36 once mounted */
  W.txn = function (el) {
    var st = { txo: 'commit' }, i = 0, last = 0, N = 9;
    var X = { P: 92, T: 330, O: 570, G: 770 };
    var LIFE_END = 370;

    // what every part of the system looks like after step s
    var state = function (s, o) {
      var ab = o === 'abort', W2 = ab ? 'Abort' : 'Commit';
      var txn = s < 2 ? ['no entry', s === 0 ? 'nothing written for payments-7 yet' : 'payments-7 hashes to one of 50 partitions', 'z0']
        : s < 4 ? ['Empty', 'PID 812 · epoch 5; the epoch-4 instance is fenced', 'z0']
        : s < 5 ? ['Ongoing', 'orders-out-0, orders-out-1', 'zamb']
        : s < 7 ? ['Ongoing', 'orders-out-0, orders-out-1, __consumer_offsets-n', 'zamb']
        : s < 9 ? ['Prepare' + W2, 'decided: survives a coordinator failover', ab ? 'zred' : 'zacc']
        : ['Complete' + W2, 'every marker written; next transaction may begin', ab ? 'zred' : 'zacc'];
      var grp = s < 3 ? ['committed 40', 'input orders-in-0 starts at offset 40', 'z0']
        : s < 6 ? ['committed 40', 'the app has read 40–42 and is working on them', 'z0']
        : s < 8 ? ['committed 40 · pending 43', 'pending: invisible until the marker arrives', 'zamb']
        : ab ? ['committed 40', 'pending 43 discarded: 40–42 will be read again', 'zred']
        : ['committed 43', 'input 40–42 now counts as processed', 'zacc'];
      var part = function (base) {
        var cells = [], k;
        for (k = 0; k < base; k++) cells.push('ok');
        if (s >= 4) for (k = 0; k < (base === 4 ? 3 : 2); k++) cells.push(s < 8 ? 'new' : ab ? 'ab' : 'ok');
        if (s >= 8) cells.push('mk');
        var lso = s < 8 ? base : cells.length;
        var rc = s < 4 ? 'read_committed sees 0–' + (base - 1)
          : s < 8 ? 'read_committed waits at ' + base + ' (the LSO)'
          : ab ? 'read_committed skips ' + base + '–' + (cells.length - 1)
          : 'read_committed sees 0–' + (cells.length - 2);
        return { cells: cells, hw: cells.length, lso: lso, rc: rc };
      };
      return { txn: txn, grp: grp, p: [part(4), part(2)] };
    };

    var CAP = function (s, o) {
      var ab = o === 'abort';
      return [
        'An app reads orders-in-0, transforms each record and writes the results to orders-out-0 and orders-out-1, using transactional.id = payments-7. Press Next to follow one transaction, or pick Abort to see the other outcome.',
        'FindCoordinator. payments-7 is hashed onto one partition of the internal __transaction_state topic (50 partitions). That partition\'s leader is this producer\'s transaction coordinator.',
        'InitProducerId, sent once by initTransactions(). The coordinator returns producer id 812 and bumps the epoch from 4 to 5. An older instance still running with epoch 4 is now fenced, and any transaction it left open is finished or aborted.',
        'The app polls records 40–42 and calls beginTransaction(), which is local: nothing is sent. Its first send() goes to the leaders of orders-out-0 and orders-out-1 as transactional batches.',
        'Under transaction version 2, each leader registers its partition with the coordinator, then appends: orders-out-0 gets 4–6, orders-out-1 gets 2–3. The high watermark moves once followers copy them, but the last stable offset (LSO) does not, so read_committed consumers wait.',
        'AddOffsetsToTxn. sendOffsetsToTransaction() tells the coordinator that the group\'s __consumer_offsets partition joins the transaction, so it will get a marker too.',
        'TxnOffsetCommit. The producer writes offset 43 for orders-in-0 to the group coordinator as a pending commit. Until the marker arrives, the group\'s committed offset stays 40.',
        ab ? 'EndTxn(ABORT). Something went wrong, so the app calls abortTransaction(). The coordinator writes PrepareAbort to its log: from here the transaction will be rolled back, even if the coordinator fails.'
          : 'EndTxn(COMMIT). commitTransaction() starts the two-phase commit. The coordinator writes PrepareCommit to its log. This is the decision point: if the coordinator fails now, its successor reads the log and finishes the commit.',
        ab ? 'WriteTxnMarkers(ABORT). Each participating leader appends an abort marker, a control batch. The records stay in the log, but read_committed consumers skip them. The pending offset is discarded, so the app will process 40–42 again.'
          : 'WriteTxnMarkers(COMMIT). Each participating leader appends a commit marker, a control batch. The LSO moves past it, so read_committed consumers now see the new records, and the group\'s committed offset becomes 43. Either all of these take effect or none do.',
        ab ? 'CompleteAbort is written once every marker is in. The app can retry the work in a new transaction.'
          : 'CompleteCommit is written once every marker is in. The coordinator can now take the producer\'s next transaction.'
      ][s];
    };

    el.innerHTML = '<div class="kd-wg" tabindex="0" aria-label="Transaction protocol stepper; use the left and right arrow keys">' +
      '<div class="kd-scroll"><svg class="kd-dg kd-dg-txn" viewBox="0 0 880 696" role="img" aria-label="The messages of one Kafka transaction so far, and the state of the coordinator, the output partitions and the group offsets"></svg></div>' +
      '<p class="kd-cap" aria-live="polite"></p><div class="kd-ctl">' + seg('txo', [['commit', 'Commit'], ['abort', 'Abort']], st.txo, 'Outcome') +
      '<button type="button" class="kd-btn" data-a="-1">← Back</button><button type="button" class="kd-btn kd-pri" data-a="1">Next →</button>' +
      '<button type="button" class="kd-btn" data-a="0">Start over</button><button type="button" class="kd-btn" data-a="9">Show all</button><span class="kd-step"></span></div></div>';
    var svg = $('svg', el), cap = $('.kd-cap', el), stp = $('.kd-step', el), box = $('.kd-wg', el);

    var arrow = function (k, y, x1, x2, cls, ah, lab, lx, anchor) {
      return { k: k, y: y, x1: x1, x2: x2, cls: cls, ah: ah, lab: lab, lx: lx === undefined ? (x1 + x2) / 2 : lx, anchor: anchor || 'middle' };
    };
    var draw = function () {
      var s = i, ab = st.txo === 'abort', W2 = ab ? 'ABORT' : 'COMMIT', fwd = i === last + 1, o = [];
      var mc = ab ? 'lred' : 'lacc', ma = ab ? 'red' : 'acc';
      var A = [
        arrow(1, 90, X.P, X.T, 'link', 'ink', 'FindCoordinator(payments-7)'),
        arrow(2, 120, X.P, X.T, 'link', 'ink', 'InitProducerId → PID 812, epoch 5'),
        arrow(3, 156, X.P, X.O, 'lblue', 'blue', 'Produce (transactional batches)'),
        arrow(4, 186, X.O, X.T, 'ln dash', 'ln', 'add partition to txn (server side, TV2)'),
        arrow(5, 218, X.P, X.T, 'link', 'ink', 'AddOffsetsToTxn(group)'),
        arrow(6, 248, X.P, X.G, 'lblue', 'blue', 'TxnOffsetCommit (offsets stay pending)'),
        arrow(7, 280, X.P, X.T, 'link', 'ink', 'EndTxn(' + W2 + ')'),
        arrow(8, 336, X.T, X.O, mc, ma, 'WriteTxnMarkers(' + W2 + ')'),
        arrow(8, 360, X.T, X.G, mc, ma, 'marker for the offsets too', X.G - 8, 'end')
      ];
      // the last step is the whole diagram, so nothing is dimmed there
      var tag = function (k) { return k > s ? ' kd-fut' : k === s ? (fwd ? ' kd-now' : '') : s === N ? '' : ' kd-past'; };

      o.push('<defs>' + ['ink', 'ln', 'acc', 'blue', 'red'].map(function (c) {
        return '<marker id="kd-txn-ah-' + c + '" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0.6L10 5L0 9.4z" class="ah-' + c + '"/></marker>';
      }).join('') + '</defs>');

      // actors and lifelines
      [[X.P, 120, 'Producer', 'payments-7', 'bblue'], [X.T, 150, 'Txn coordinator', '__transaction_state-k', 'bacc'],
        [X.O, 150, 'Output partitions', 'leaders of orders-out-*', 'box'], [X.G, 150, 'Group coordinator', '__consumer_offsets-n', 'box']].forEach(function (a) {
        o.push('<path d="M' + a[0] + ' 58V' + LIFE_END + '" class="lhair dash"/>');
        o.push('<rect x="' + (a[0] - a[1] / 2) + '" y="12" width="' + a[1] + '" height="46" rx="8" class="' + a[4] + '"/>');
        o.push('<text x="' + a[0] + '" y="32" class="th" text-anchor="middle" style="font-size:13.5px">' + a[2] + '</text>');
        o.push('<text x="' + a[0] + '" y="48" class="tx t2" text-anchor="middle">' + a[3] + '</text>');
      });

      // messages so far
      A.forEach(function (a) {
        if (a.k > s) return;
        var dir = a.x2 < a.x1 ? ' kd-rtl' : '';
        o.push('<g class="' + tag(a.k).trim() + dir + '"><path d="M' + a.x1 + ' ' + a.y + 'L' + a.x2 + ' ' + a.y + '" class="' + a.cls + '" marker-end="url(#kd-txn-ah-' + a.ah + ')"/>' +
          '<text x="' + a.lx + '" y="' + (a.y - 6) + '" class="halo t2" text-anchor="' + a.anchor + '" style="font-size:11.5px">' + esc(a.lab) + '</text></g>');
      });
      if (s >= 7) {
        o.push('<g class="' + tag(7).trim() + '"><rect x="336" y="290" width="' + (ab ? 196 : 206) + '" height="22" rx="4" class="' + (ab ? 'zred' : 'zacc') + '"/>' +
          '<text x="344" y="305" class="tx th ' + (ab ? 'tred' : 'tacc') + '">Prepare' + (ab ? 'Abort' : 'Commit') + ' written: decided</text></g>');
      }
      if (s >= 9) {
        o.push('<g class="' + tag(9).trim() + '"><text x="338" y="386" class="halo tx th">Complete' + (ab ? 'Abort' : 'Commit') + ' written</text></g>');
      }

      // step numbers: filled when done, outlined when still to come
      var NB = [[1, 32, 86], [2, 32, 116], [3, 32, 152], [4, 32, 182], [5, 32, 214], [6, 32, 244], [7, 32, 276], [8, 32, 332], [9, 316, 382]];
      NB.forEach(function (n) {
        var c = n[0] < s ? 'nb' : n[0] === s ? 'nb-now' : 'nb-fut';
        o.push('<circle cx="' + n[1] + '" cy="' + n[2] + '" r="9" class="' + c + '"/><text x="' + n[1] + '" y="' + (n[2] + 4.2) + '" class="nbt ' + c + 't" text-anchor="middle">' + n[0] + '</text>');
      });

      // state of the system after this step
      var S = state(s, st.txo), P = fwd ? state(s - 1, st.txo) : S;
      o.push('<path d="M24 402H856" class="lhair"/>');
      o.push('<text x="24" y="422" class="tx t2 th kd-caps">state after ' + (s ? 'step ' + s : 'setup') + '</text>');
      [[24, 'Transaction log · payments-7', S.txn, P.txn], [448, 'Group coordinator · offsets of orders-in-0', S.grp, P.grp]].forEach(function (b) {
        var x = b[0], v = b[2], ch = fwd && (v[0] !== b[3][0] || v[1] !== b[3][1]);
        o.push('<rect x="' + x + '" y="432" width="408" height="86" rx="10" class="panel"/>');
        o.push('<text x="' + (x + 14) + '" y="452" class="tx t2">' + b[1] + '</text>');
        o.push('<g' + (ch ? ' class="kd-now"' : '') + '><rect x="' + (x + 12) + '" y="461" width="' + Math.round(v[0].length * 7.9 + 18) + '" height="25" rx="6" class="' + v[2] + '"/>' +
          '<text x="' + (x + 21) + '" y="478" class="tm th">' + esc(v[0]) + '</text>' +
          '<text x="' + (x + 14) + '" y="505" class="tx t2">' + esc(v[1]) + '</text></g>');
      });
      o.push('<rect x="24" y="530" width="832" height="154" rx="10" class="panel"/>');
      o.push('<text x="40" y="550" class="tx t2">Output partitions · ' + (ab ? 'A = abort' : 'C = commit') + ' marker, a control batch · amber = written, not yet decided</text>');
      ['orders-out-0', 'orders-out-1'].forEach(function (name, r) {
        var p = S.p[r], q = P.p[r], y = 568 + r * 62, x0 = 150;
        o.push('<text x="40" y="' + (y + 19) + '" class="tm">' + name + '</text>');
        p.cells.forEach(function (c, k) {
          var x = x0 + k * 36, pop = fwd && q.cells[k] !== c ? ' kd-pop' : '';
          o.push('<g class="' + pop.trim() + '"><rect x="' + x + '" y="' + y + '" width="31" height="26" rx="5" class="c-' + c + '"/>' +
            '<text x="' + (x + 15.5) + '" y="' + (y + 17.5) + '" class="tx tm' + (c === 'ab' ? ' tstrike' : '') + '" text-anchor="middle">' + (c === 'mk' ? (ab ? 'A' : 'C') : k) + '</text></g>');
        });
        o.push('<rect x="' + (x0 + p.cells.length * 36) + '" y="' + y + '" width="31" height="26" rx="5" class="ghost"/>');
        var hx = x0 + p.hw * 36 - 2.5, lx = x0 + p.lso * 36 - 2.5;
        o.push('<path d="M' + hx + ' ' + (y - 5) + 'V' + (y + 13) + '" class="lacc"/><text x="' + hx + '" y="' + (y - 7) + '" class="tlab tacc" text-anchor="middle">HW</text>');
        o.push('<g' + (fwd && q.lso !== p.lso ? ' class="kd-now"' : '') + '><path d="M' + lx + ' ' + (y + 13) + 'V' + (y + 31) + '" class="lblue"/><text x="' + lx + '" y="' + (y + 41) + '" class="tlab tblue" text-anchor="middle">LSO</text></g>');
        o.push('<text x="540" y="' + (y + 10) + '" class="ts">HW ' + p.hw + ' · LSO ' + p.lso + '</text>');
        o.push('<text x="540" y="' + (y + 26) + '" class="tx t2">' + esc(p.rc) + '</text>');
      });

      svg.innerHTML = o.join('');
      cap.textContent = CAP(s, st.txo);
      stp.textContent = s ? 'Step ' + s + ' of ' + N : 'Setup';
      $('[data-a="-1"]', el).disabled = s === 0;
      $('[data-a="1"]', el).disabled = s === N;
      $('[data-a="9"]', el).disabled = s === N;
      el.querySelectorAll('button[data-n="txo"]').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.v === st.txo)); });
      last = i;
    };
    var go = function (n) { i = Math.max(0, Math.min(N, n)); draw(); };
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-a]');
      if (!b) return;
      var a = +b.dataset.a;
      go(a === 0 ? 0 : a === 9 ? N : i + a);
    });
    bindSegs(el, st, function () { last = i; draw(); });
    box.addEventListener('keydown', function (ev) {
      if (ev.target !== box) return;
      if (ev.key === 'ArrowRight') { ev.preventDefault(); go(i + 1); }
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(i - 1); }
    });
    draw();
  };

  /* durability and availability explorer */
  W.durability = function (el) {
    var st = { rf: 3, min: 2, acks: 'all', down: 0 };
    el.innerHTML = '<div class="kd-wg"><div class="kd-ctl kd-d-ctl"></div><div class="kd-brokers"></div><div class="kd-out" aria-live="polite"></div><p class="kd-note"></p></div>';
    var range = function (n, from) { return Array.from({ length: n }, function (_, k) { return [k + from, k + from]; }); };
    var upd = function () {
      st.min = Math.min(st.min, st.rf);
      st.down = Math.min(st.down, st.rf);
      $('.kd-d-ctl', el).innerHTML = seg('rf', range(5, 1), st.rf, 'Replication factor') +
        seg('min', range(st.rf, 1), st.min, 'min.insync.replicas') +
        seg('acks', [['0', '0'], ['1', '1'], ['all', 'all']], st.acks, 'acks') +
        seg('down', range(st.rf + 1, 0), st.down, 'Brokers down');
      var isr = st.rf - st.down;
      $('.kd-brokers', el).innerHTML = Array.from({ length: st.rf }, function (_, k) {
        var up = k < isr, lead = k === 0 && up;
        return '<div class="kd-bk ' + (up ? 'kd-up' : 'kd-dn') + '"><b>' + (up ? (lead ? 'leader' : 'in sync') : 'down') + '</b><span>broker ' + (k + 1) + '</span></div>';
      }).join('');
      var w, wc, c, s, note = '';
      if (isr === 0) {
        w = 'partition offline'; wc = 'kd-bad'; c = '—'; s = '—';
        note = 'No in-sync replica is left. With unclean.leader.election.enable=false (the default) the partition waits for one to return; enabling it trades availability for silent data loss. ELR may elect an eligible replica that left while the HW was frozen.';
      } else if (String(st.acks) === '0') {
        w = 'sent, no reply'; wc = 'kd-warn'; c = 'unknown'; s = 'nothing guaranteed';
        note = 'The producer never hears back, so it cannot retry: any failure loses the record silently.';
      } else if (String(st.acks) === '1') {
        w = 'OK'; wc = 'kd-warn'; c = '1 (the leader)'; s = '0 more failures';
        note = 'Acknowledged after the leader\'s own append. A leader crash before followers copy the batch loses an acknowledged write.';
      } else if (isr >= st.min) {
        w = 'OK'; wc = 'kd-ok'; c = String(isr); s = (isr - 1) + ' more failure' + (isr - 1 === 1 ? '' : 's');
        note = 'Acknowledged once all ' + isr + ' in-sync replica' + (isr === 1 ? '' : 's') + ' have the batch.' +
          (isr === 1 ? ' With a single copy, one more failure can lose acknowledged data: raise min.insync.replicas to refuse such writes.' : '');
      } else {
        w = 'refused: too few copies in sync'; wc = 'kd-bad'; c = '—'; s = '—';
        note = 'The in-sync replica set (' + isr + ') is below min.insync.replicas (' + st.min + '), so the leader refuses acks=all writes with the error NOT_ENOUGH_REPLICAS (or NOT_ENOUGH_REPLICAS_AFTER_APPEND if the set shrank after the append). The producer tries again until delivery.timeout.ms runs out. Writes pause, and no acknowledged write is lost: availability is traded for safety.';
      }
      if (isr > 0 && isr < st.min && String(st.acks) !== 'all') {
        note += ' Since Kafka 3.7, the HW does not advance while the in-sync replica set is below min.insync.replicas, so consumers will not see this write until the in-sync replica set recovers.';
      }
      $('.kd-out', el).innerHTML = [['Writes', w, wc], ['Copies at acknowledgement', c, ''], ['Acknowledged data survives', s, '']]
        .map(function (x) { return '<div class="kd-dv ' + x[2] + '"><span>' + x[0] + '</span><b>' + esc(x[1]) + '</b></div>'; }).join('');
      $('.kd-note', el).textContent = note + ' (Assumes failed brokers left the in-sync replica set and leadership moved to a survivor.)';
    };
    bindSegs(el, st, upd);
    upd();
  };

  /* assignment playground */
  W.assign = function (el) {
    var st = { c: 3, p: 5, t: 2, s: 'range' };
    el.innerHTML = '<div class="kd-wg"><div class="kd-ctl"><div class="kd-ctl kd-a-segs"></div>' +
      '<label class="kd-fld"><span>Partitions per topic: <b class="kd-pv">5</b></span><input type="range" min="1" max="12" value="5" data-r="p"></label>' +
      '<label class="kd-fld"><span>Consumers: <b class="kd-cv">3</b></span><input type="range" min="1" max="8" value="3" data-r="c"></label></div>' +
      '<div class="kd-grid"></div><p class="kd-note" aria-live="polite"></p></div>';
    var upd = function () {
      $('.kd-a-segs', el).innerHTML = seg('s', [['range', 'Range'], ['rr', 'Round-robin']], st.s, 'Strategy') + seg('t', [[1, 'one topic'], [2, 'two topics']], st.t, 'Topics');
      $('.kd-pv', el).textContent = st.p;
      $('.kd-cv', el).textContent = st.c;
      var topics = st.t === 2 ? ['A', 'B'] : ['A'];
      var own = Array.from({ length: st.c }, function () { return []; });
      if (st.s === 'range') {
        topics.forEach(function (T) {
          var per = Math.floor(st.p / st.c), ext = st.p % st.c, q = 0;
          for (var k = 0; k < st.c; k++) { var n = per + (k < ext ? 1 : 0); for (var j = 0; j < n; j++) own[k].push(T + (q++)); }
        });
      } else {
        var k = 0;
        topics.forEach(function (T) { for (var j = 0; j < st.p; j++) { own[k % st.c].push(T + j); k++; } });
      }
      $('.kd-grid', el).innerHTML = own.map(function (ps, k) {
        return '<div class="kd-ar"><b>C' + (k + 1) + '</b><div>' + (ps.length ? ps.map(function (p) { return '<span class="' + (p[0] === 'A' ? 'kd-tka' : 'kd-tkb') + '">' + p + '</span>'; }).join('') : '<em>idle</em>') + '</div><i>' + ps.length + '</i></div>';
      }).join('');
      var ns = own.map(function (x) { return x.length; });
      var idle = ns.filter(function (x) { return !x; }).length, mx = Math.max.apply(null, ns), mn = Math.min.apply(null, ns);
      $('.kd-note', el).textContent = 'Largest share ' + mx + ', smallest ' + mn + (idle ? '; ' + idle + ' consumer' + (idle > 1 ? 's' : '') + ' idle: a partition has one owner per group.' : '.') +
        (st.s === 'range' && st.t === 2 && st.p % st.c ? ' Range gives the leftovers of every topic to the same first consumers.' : '');
    };
    el.querySelectorAll('input[data-r]').forEach(function (r) {
      r.addEventListener('input', function () { st[r.dataset.r] = +r.value; upd(); });
    });
    bindSegs(el, st, upd);
    upd();
  };

  /* tiered storage cost calculator */
  W.tiered = function (el) {
    var F = [['gb', 'GB per day', 100, 1], ['days', 'Retention, days', 730, 1], ['hot', 'Days on local disk', 30, 1], ['rf', 'Replication factor', 3, 1], ['ssd', 'Disk $ per GB-month', 0.10, 0.01], ['obj', 'Object $ per GB-month', 0.023, 0.001]];
    el.innerHTML = '<div class="kd-wg"><div class="kd-ctl">' +
      F.map(function (f) { return '<label class="kd-fld"><span>' + f[1] + '</span><input type="number" min="0" step="' + f[3] + '" value="' + f[2] + '" data-k="' + f[0] + '"></label>'; }).join('') +
      '</div><div class="kd-bars" aria-live="polite">' +
      '<div class="kd-row"><span>Everything on local disk</span><div><i class="kd-g"></i></div><b></b></div>' +
      '<div class="kd-row"><span>Tiered</span><div><i class="kd-bl"></i><i class="kd-gr"></i></div><b></b></div>' +
      '<p class="kd-sum"></p></div>' +
      '<p class="kd-note">Steady state, storage only. Excludes object-storage request and retrieval fees, cross-AZ traffic and compute.</p></div>';
    var v = {};
    var money = function (x) { return '$' + Math.round(x).toLocaleString('en-US'); };
    var bars = el.querySelectorAll('.kd-row i'), totals = el.querySelectorAll('.kd-row b'), sum = $('.kd-sum', el);
    var upd = function () {
      el.querySelectorAll('input[data-k]').forEach(function (i) { var n = parseFloat(i.value); v[i.dataset.k] = isFinite(n) && n >= 0 ? n : 0; });
      var hot = Math.min(v.hot, v.days);
      var all = v.gb * v.days * v.rf * v.ssd, loc = v.gb * hot * v.rf * v.ssd, rem = v.gb * Math.max(0, v.days - hot) * v.obj, tier = loc + rem;
      var mx = Math.max(all, tier, 1), save = all > 0 ? Math.round(100 * (1 - tier / all)) : 0;
      bars[0].style.width = (100 * all / mx).toFixed(2) + '%';
      bars[1].style.width = (100 * loc / mx).toFixed(2) + '%';
      bars[2].style.width = (100 * rem / mx).toFixed(2) + '%';
      totals[0].textContent = money(all) + '/month';
      totals[1].textContent = money(tier) + '/month';
      sum.innerHTML = '<b>' + save + '% less</b> for storage. Local disk ' + money(loc) + ' (' + fmt(v.gb * hot * v.rf) + ' GB with replicas) + object storage ' + money(rem) + ' (' + fmt(Math.round(v.gb * Math.max(0, v.days - hot))) + ' GB, one copy).';
    };
    el.addEventListener('input', upd);
    upd();
  };

  function mountWidgets() {
    document.querySelectorAll('.kd-widget[data-widget]').forEach(function (wrap) {
      var body = wrap.querySelector('.kd-widget-body'), make = W[wrap.dataset.widget];
      if (!body || !make) return;
      try {
        make(body);
        wrap.hidden = false;
        // a stepper that stands in for a static figure: hide the images, keep the caption,
        // and move the figure's id up so links to it land on the stepper
        var fig = wrap.dataset.figure && document.getElementById(wrap.dataset.figure);
        if (fig) {
          fig.classList.add('kd-stepped');
          fig.removeAttribute('id');
          wrap.id = wrap.dataset.figure;
        }
      } catch (e) {
        console.error(e);
        body.textContent = '';
      }
    });
  }

  // For the tool that draws the still image, and for the console.
  window.kafkaDrawn = { murmur2: murmur2, utf8: utf8, hero: { render: render, initialState: initialState, view: VIEW, part: PART } };

  var init = function () {
    try { mountHero(); } catch (e) { console.error(e); }
    mountWidgets();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
