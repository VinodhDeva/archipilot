// ArchiPilot viewer runtime: theme, motion, export, zoom/pan, and an inspector that traces
// upstream/downstream connections. Inlined into every page; reads only the embedded source JSON.
(function () {
  'use strict';
  var root = document.documentElement;
  var svgs = Array.prototype.slice.call(document.querySelectorAll('svg.dg'));
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
  };

  // ---- Theme -------------------------------------------------------------
  function applyTheme(t) {
    root.setAttribute('data-theme', t);
    svgs.forEach(function (s) { s.classList.toggle('dark', t === 'dark'); });
  }
  applyTheme(store.get('archipilot-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  document.getElementById('theme').onclick = function () {
    var t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(t);
    store.set('archipilot-theme', t);
  };

  // ---- Motion --------------------------------------------------------------
  // Entrance: nodes rise in by layout rank once on load. Live: one shared cycle where a comet
  // (wake, halo, tail, head, dimmer echo) cascades downstream edge by edge in rank order, lands
  // as a ripple on the target and makes it glow. The comets ride a separate overlay (.dg-fx), so
  // authored lines and arrowheads never change; export and print drop the overlay.
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var STEP = 0.55, TRAVEL = 0.95, REST = 0.9; // seconds
  if (!reduce) svgs.forEach(function (s) { s.classList.add('enter'); });

  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  var rankOf = function (n) { return n ? +(n.style.getPropertyValue('--i') || 0) : 0; };
  var centre = function (n) { var bb = n.getBBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };
  var dist = function (p, q) { return Math.hypot(p.x - q.x, p.y - q.y); };

  // Built lazily on first Live, after layout, so getBBox/getTotalLength see real geometry.
  function buildFx(svg) {
    var nodeById = function (id) { return id == null ? null : svg.querySelector('.node[data-id="' + CSS.escape(id) + '"]'); };
    var links = Array.prototype.slice.call(svg.querySelectorAll('.edge, .msg'));
    var layer = el('g', { 'class': 'dg-fx', 'aria-hidden': 'true', 'pointer-events': 'none' });
    var defs = el('defs', {}, layer);
    var blur = el('filter', { id: 'dg-blur-' + Math.random().toString(36).slice(2), x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: '3' }, blur);
    var comets = [], maxRank = 0;
    links.forEach(function (link) {
      var base = link.querySelector('path');
      if (!base) return;
      var len = base.getTotalLength();
      if (!(len > 1)) return;
      var d = base.getAttribute('d'), isMsg = link.classList.contains('msg');
      var src = nodeById(link.getAttribute('data-from')), dst = nodeById(link.getAttribute('data-to'));
      // dagre may lay a back edge out target -> source; run the comet in the authored direction.
      var rev = false;
      if (!isMsg && src) { var c = centre(src); rev = dist(base.getPointAtLength(len), c) < dist(base.getPointAtLength(0), c); }
      var rank = isMsg ? rankOf(link) : rankOf(src);
      maxRank = Math.max(maxRank, rank);
      var color = getComputedStyle(link.querySelector('path')).stroke;
      if (link.classList.contains('s-error')) color = 'var(--error)';
      else if (src) color = getComputedStyle(src).getPropertyValue('--kc') || color;
      var big = len < 90 ? 1.4 : 1; // compact edges get a larger, brighter comet
      var g = el('g', { 'class': 'comet' }, layer);
      var mk = function (w, op, extra) {
        var p = el('path', Object.assign({ d: d, fill: 'none', stroke: color, 'stroke-width': w * big, 'stroke-linecap': 'round', opacity: '0' }, extra || {}), g);
        p._op = op; return p;
      };
      var end = base.getPointAtLength(rev ? 0 : len);
      comets.push({
        link: link, len: len, rev: rev, rank: rank, dst: dst,
        wake: mk(2.4, 0.28), halo: mk(13, 0.55, { filter: 'url(#' + blur.id + ')' }),
        tail: mk(4.4, 0.5), head: mk(5.6, 1), core: mk(2, 0.95, { stroke: '#fff' }), echo: mk(3.2, 0.4),
        ripple: (function () { var c = el('circle', { cx: end.x, cy: end.y, r: 4, fill: 'none', stroke: color, 'stroke-width': 2.4, opacity: '0' }, g); return c; })(),
      });
    });
    svg.appendChild(layer);
    var glowers = Array.prototype.slice.call(svg.querySelectorAll('.node.anim')).map(function (n) { return { n: n, t: rankOf(n) * STEP }; });
    comets.forEach(function (c) { if (c.dst) glowers.push({ n: c.dst, t: c.rank * STEP + TRAVEL }); });
    return { layer: layer, comets: comets, glowers: glowers, cycle: (maxRank + 1) * STEP + TRAVEL + REST };
  }

  // Dash covering [a, b] along the path (in authored direction).
  function segment(p, c, a, b) {
    a = Math.max(0, a); b = Math.min(c.len, b);
    if (b <= a) { p.setAttribute('opacity', '0'); return; }
    var from = c.rev ? c.len - b : a;
    p.setAttribute('stroke-dasharray', (b - a) + ' ' + (c.len * 2));
    p.setAttribute('stroke-dashoffset', String(-from));
  }

  // k: 0..1 while the comet travels, >1 while its wake fades and the ripple lands.
  function drawComet(c, k) {
    var ease = k <= 0 ? 0 : k >= 1 ? 1 : 1 - Math.pow(1 - k, 2.2);
    var s = ease * c.len;
    var on = k > 0 && k < 1;
    var seg = Math.min(26, c.len * 0.35);
    [['head', s - 6, s], ['core', s - 3, s], ['tail', s - seg, s - 3], ['halo', s - seg * 0.6, s]].forEach(function (x) {
      var p = c[x[0]]; if (on) { segment(p, c, x[1], x[2]); p.setAttribute('opacity', p._op); } else p.setAttribute('opacity', '0');
    });
    var ke = k - 0.22, se = (ke <= 0 ? 0 : ke >= 1 ? 1 : 1 - Math.pow(1 - ke, 2.2)) * c.len;
    if (ke > 0 && ke < 1) { segment(c.echo, c, se - 4, se); c.echo.setAttribute('opacity', c.echo._op); } else c.echo.setAttribute('opacity', '0');
    // Wake: the travelled path glows faintly, then fades after arrival.
    var fade = k < 1 ? 1 : Math.max(0, 1 - (k - 1) * TRAVEL / 0.7);
    if (k > 0 && fade > 0) { segment(c.wake, c, 0, s); c.wake.setAttribute('opacity', c.wake._op * fade); } else c.wake.setAttribute('opacity', '0');
    // Ripple on landing.
    var rk = (k - 1) * TRAVEL / 0.65;
    if (rk > 0 && rk < 1) { c.ripple.setAttribute('r', 4 + rk * 20); c.ripple.setAttribute('opacity', 0.7 * (1 - rk)); } else c.ripple.setAttribute('opacity', '0');
  }
  function hideComet(c) { ['wake', 'halo', 'tail', 'head', 'core', 'echo', 'ripple'].forEach(function (x) { c[x].setAttribute('opacity', '0'); }); }

  var fx = new Map(), live = false, t0 = 0, raf = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    svgs.forEach(function (svg) {
      var f = fx.get(svg);
      if (!f || svg.classList.contains('touring')) return;
      // Semantic exploration owns the motion budget; flow resumes when focus clears.
      var paused = svg.classList.contains('has-focus');
      f.layer.style.display = paused ? 'none' : '';
      if (paused) return;
      var t = ((now - t0) / 1000) % f.cycle;
      f.comets.forEach(function (c) { drawComet(c, (t - c.rank * STEP) / TRAVEL); });
      f.glowers.forEach(function (g) { var d = t - g.t; g.n.classList.toggle('glow', d >= 0 && d < 0.5); });
    });
  }

  var motionBtn = document.getElementById('motion');
  function setLive(on) {
    live = on;
    motionBtn.setAttribute('aria-pressed', String(on));
    motionBtn.textContent = on ? '● Live' : '○ Still';
    svgs.forEach(function (s) {
      s.classList.toggle('live', on);
      if (on && !fx.has(s)) fx.set(s, buildFx(s));
      var f = fx.get(s);
      if (f) { f.layer.style.display = on || s.classList.contains('touring') ? '' : 'none'; if (!on) f.glowers.forEach(function (g) { g.n.classList.remove('glow'); }); }
    });
    cancelAnimationFrame(raf);
    if (on) { t0 = performance.now(); raf = requestAnimationFrame(frame); }
  }
  // New pages start Still; choosing Live is remembered, choosing Still clears it.
  setLive(store.get('archipilot-motion') === 'live');
  motionBtn.onclick = function () {
    var on = !live;
    setLive(on);
    if (on) store.set('archipilot-motion', 'live');
    else try { localStorage.removeItem('archipilot-motion'); } catch (e) { /* storage blocked */ }
  };

  // ---- Export (first diagram) ---------------------------------------------
  var svgBtn = document.getElementById('svg'), pngBtn = document.getElementById('png');
  if (svgs[0] && svgBtn) {
    var svg0 = svgs[0];
    var fileName = (document.title || 'diagram').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    var save = function (blob, ext) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName + '.' + ext;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    };
    // Canonical copy: no motion overlay, glow, entrance or focus state (an image would snapshot frame 0).
    var svgText = function () {
      var c = svg0.cloneNode(true);
      c.classList.remove('live', 'enter', 'has-focus');
      Array.prototype.forEach.call(c.querySelectorAll('.dg-fx'), function (x) { x.remove(); });
      Array.prototype.forEach.call(c.querySelectorAll('.glow'), function (x) { x.classList.remove('glow'); });
      c.removeAttribute('style');
      Array.prototype.forEach.call(c.querySelectorAll('[tabindex]'), function (el) {
        el.removeAttribute('tabindex'); el.removeAttribute('role'); el.removeAttribute('aria-label');
        el.classList.remove('is-focus', 'is-up', 'is-down');
      });
      return new XMLSerializer().serializeToString(c);
    };
    svgBtn.onclick = function () { save(new Blob([svgText()], { type: 'image/svg+xml' }), 'svg'); };
    pngBtn.onclick = function () {
      var img = new Image(), w = svg0.viewBox.baseVal.width, h = svg0.viewBox.baseVal.height;
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = w * 2; c.height = h * 2;
        var x = c.getContext('2d');
        x.scale(2, 2);
        x.drawImage(img, 0, 0, w, h);
        c.toBlob(function (b) { save(b, 'png'); });
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText());
    };
  }

  // ---- Zoom and pan --------------------------------------------------------
  svgs.forEach(function (svg) {
    var canvas = svg.closest('.canvas');
    if (!canvas) return;
    var vb = svg.viewBox.baseVal, natW = vb.width, natH = vb.height, scale = 1;
    var bar = document.createElement('div');
    bar.className = 'zoombar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Zoom');
    bar.innerHTML = '<button type="button" data-z="out" aria-label="Zoom out">−</button>'
      + '<span class="zoom-level" aria-live="polite"></span>'
      + '<button type="button" data-z="in" aria-label="Zoom in">+</button>'
      + '<button type="button" data-z="fit">Fit</button>'
      + '<button type="button" data-z="one">100%</button>'
      + '<span class="zoom-hint">Ctrl/⌘ + scroll to zoom · drag to pan</span>';
    canvas.parentNode.insertBefore(bar, canvas);
    var level = bar.querySelector('.zoom-level');
    var fit = function () { return Math.min(1, (canvas.clientWidth - 18) / natW); };
    var set = function (s, cx, cy) {
      var old = scale;
      scale = Math.max(0.15, Math.min(4, s));
      // Keep the point under the cursor (or the view centre) in place.
      var px = cx == null ? canvas.clientWidth / 2 : cx, py = cy == null ? canvas.clientHeight / 2 : cy;
      var fx = (canvas.scrollLeft + px) / old, fy = (canvas.scrollTop + py) / old;
      svg.style.width = natW * scale + 'px';
      svg.style.height = natH * scale + 'px';
      canvas.scrollLeft = fx * scale - px;
      canvas.scrollTop = fy * scale - py;
      level.textContent = Math.round(scale * 100) + '%';
      canvas.classList.toggle('pannable', canvas.scrollWidth > canvas.clientWidth || canvas.scrollHeight > canvas.clientHeight);
    };
    // Camera for the tour: centre user-space point (ux, uy) at scale s, and read the current view.
    var offset = function () {
      var cr = canvas.getBoundingClientRect(), sr = svg.getBoundingClientRect();
      return { x: sr.left - cr.left + canvas.scrollLeft, y: sr.top - cr.top + canvas.scrollTop };
    };
    svg._cam = {
      scale: function () { return scale; },
      fit: fit,
      centre: function () {
        var o = offset();
        return { x: vb.x + (canvas.scrollLeft + canvas.clientWidth / 2 - o.x) / scale, y: vb.y + (canvas.scrollTop + canvas.clientHeight / 2 - o.y) / scale };
      },
      look: function (s, ux, uy) {
        scale = Math.max(0.15, Math.min(4, s));
        svg.style.width = natW * scale + 'px';
        svg.style.height = natH * scale + 'px';
        level.textContent = Math.round(scale * 100) + '%';
        var o = offset();
        canvas.scrollLeft = o.x + (ux - vb.x) * scale - canvas.clientWidth / 2;
        canvas.scrollTop = o.y + (uy - vb.y) * scale - canvas.clientHeight / 2;
      },
    };
    // Default: whole diagram when that stays readable, otherwise 75% and scroll.
    set(Math.max(fit(), Math.min(1, 0.75)));
    canvas.scrollLeft = 0;
    canvas.scrollTop = 0;
    bar.onclick = function (ev) {
      var z = ev.target.getAttribute && ev.target.getAttribute('data-z');
      if (z === 'in') set(scale * 1.25);
      else if (z === 'out') set(scale / 1.25);
      else if (z === 'fit') set(fit());
      else if (z === 'one') set(1);
    };
    canvas.addEventListener('wheel', function (ev) {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      var r = canvas.getBoundingClientRect();
      set(scale * (ev.deltaY < 0 ? 1.12 : 1 / 1.12), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    var drag = null;
    canvas.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 || ev.target.closest('[tabindex]')) return;
      drag = { x: ev.clientX, y: ev.clientY, l: canvas.scrollLeft, t: canvas.scrollTop, moved: false };
    });
    window.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; canvas.classList.add('panning'); }
      canvas.scrollLeft = drag.l - dx;
      canvas.scrollTop = drag.t - dy;
    });
    window.addEventListener('pointerup', function () {
      if (drag && drag.moved) canvas.dataset.justPanned = '1';
      drag = null;
      canvas.classList.remove('panning');
    });
  });

  // ---- Models: items and links per diagram, from the embedded source -----------------
  var source = null;
  try { source = JSON.parse(document.getElementById('diagram-source').textContent); } catch (e) { return; }
  var pageType = (document.querySelector('meta[name="diagram-type"]') || {}).content;
  var diagrams = pageType === 'explainer'
    ? source.panels.filter(function (p) { return p.kind === 'diagram'; }).map(function (p) { return { type: p.diagram_type, ir: p.diagram }; })
    : [{ type: pageType, ir: source }];

  var GRAPH = {
    architecture: ['nodes', 'edges'], workflow: ['steps', 'transitions'], dataflow: ['nodes', 'flows'],
    lifecycle: ['states', 'transitions'], erd: ['entities', 'relationships'], class: ['classes', 'relations'],
  };
  var name = function (it) { return it.label || it.name || it.id || it.at; };
  var linkLabel = function (l) {
    return [l.label, l.guard && '[' + l.guard + ']', l.cardinality, l.kind && !l.label ? l.kind : null].filter(Boolean).join(' ');
  };

  function buildModel(type, ir, svg) {
    var items = [], links = [], linkEls = [], itemEl, extra = function () { return []; };
    var byId = function (sel) { return function (it) { return svg.querySelector(sel + '[data-id="' + CSS.escape(it.id) + '"]'); }; };
    if (GRAPH[type]) {
      items = ir[GRAPH[type][0]];
      links = ir[GRAPH[type][1]] || [];
      linkEls = Array.prototype.slice.call(svg.querySelectorAll('.edge'));
      itemEl = byId('.node');
    } else if (type === 'tree') {
      items = ir.nodes;
      links = ir.nodes.filter(function (n) { return n.parent !== undefined; }).map(function (n) { return { from: n.parent, to: n.id }; });
      linkEls = Array.prototype.slice.call(svg.querySelectorAll('.edge'));
      itemEl = byId('.node');
    } else if (type === 'sequence') {
      items = ir.participants.concat(ir.messages.map(function (msg, i) {
        return { id: '#msg' + i, msg: msg, i: i, label: (i + 1) + '. ' + msg.label, kind: msg.kind || 'sync' };
      }));
      links = ir.messages;
      linkEls = Array.prototype.slice.call(svg.querySelectorAll('.msg'));
      itemEl = function (it) { return it.msg ? linkEls[it.i] : svg.querySelector('.node[data-id="' + CSS.escape(it.id) + '"]'); };
    } else if (type === 'waterfall') {
      items = ir.spans;
      links = ir.spans.filter(function (s) { return s.parent !== undefined; }).map(function (s) { return { from: s.parent, to: s.id, label: 'contains' }; });
      itemEl = byId('.span');
      var total = Math.max.apply(null, ir.spans.map(function (s) { return s.start + s.duration; })) || 1;
      var unit = ir.meta.unit || 'ms';
      extra = function (s) {
        var kids = ir.spans.filter(function (c) { return c.parent === s.id; });
        var busy = kids.reduce(function (sum, c) { return sum + c.duration; }, 0);
        return [['Starts', s.start + ' ' + unit], ['Duration', s.duration + ' ' + unit], ['Share of total', Math.round(s.duration / total * 1000) / 10 + '%'],
          kids.length ? ['Self time', Math.max(0, s.duration - busy) + ' ' + unit + ' (approx.)'] : null, ['Status', s.status || 'ok']];
      };
    } else if (type === 'timeline') {
      items = ir.events.map(function (e, i) { return Object.assign({ id: '#ev' + i, i: i }, e); });
      itemEl = function (it) { return svg.querySelector('.event[data-i="' + it.i + '"]'); };
      var lanes = {};
      (ir.lanes || []).forEach(function (l) { lanes[l.id] = l.label; });
      extra = function (e) { return [['When', e.at], e.lane ? ['Lane', lanes[e.lane] || e.lane] : null]; };
    }
    if (type === 'erd') extra = function (e) {
      return e.attributes.map(function (a) { return [((a.key || []).join(' ').toUpperCase() + ' ' + a.name).trim(), a.type + (a.nullable ? ' (nullable)' : '') + (a.references ? ' → ' + a.references : '')]; });
    };
    if (type === 'class') extra = function (c) {
      return (c.attributes || []).map(function (a) { return ['Attribute', a]; }).concat((c.methods || []).map(function (x) { return ['Method', x]; }));
    };
    if (type === 'sequence') {
      var who = function (id) { var p = ir.participants.filter(function (x) { return x.id === id; })[0]; return p ? p.label : id; };
      extra = function (it) { return it.msg ? [['From', who(it.msg.from)], ['To', who(it.msg.to)], ['Step', String(it.i + 1)]] : []; };
    }

    var groups = {};
    (ir.groups || []).forEach(function (g) { groups[g.id] = g.label; });
    var model = { type: type, svg: svg, items: items, links: links, linkEls: linkEls, itemEl: itemEl, extra: extra, groups: groups, byId: {} };
    items.forEach(function (it) { model.byId[it.id] = it; });
    return model;
  }

  // Direct neighbours: links that end at the item (upstream) and links that start at it (downstream).
  function neighbours(model, it) {
    var up = [], down = [];
    if (it.msg) {
      up.push({ id: it.msg.from, via: 'sends' });
      down.push({ id: it.msg.to, via: 'receives' });
      return { up: up, down: down, upLinks: [], downLinks: [] };
    }
    var upLinks = [], downLinks = [];
    model.links.forEach(function (l, i) {
      // In a sequence the neighbour is the message itself, whose name already carries the label.
      var target = model.type === 'sequence' ? '#msg' + i : null;
      var via = target ? '' : linkLabel(l);
      if (l.to === it.id) { upLinks.push(i); up.push({ id: target || l.from, via: via }); }
      if (l.from === it.id) { downLinks.push(i); down.push({ id: target || l.to, via: via }); }
    });
    return { up: up, down: down, upLinks: upLinks, downLinks: downLinks };
  }

  // ---- Inspector panel -------------------------------------------------------
  var panel = document.createElement('aside');
  panel.className = 'inspector';
  panel.setAttribute('aria-live', 'polite');
  panel.setAttribute('aria-label', 'Details');
  panel.hidden = true;
  document.body.appendChild(panel);
  var active = null; // { model, item, pinned }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function clear(model) {
    model.svg.classList.remove('has-focus');
    Array.prototype.forEach.call(model.svg.querySelectorAll('.is-focus,.is-up,.is-down'), function (el) {
      el.classList.remove('is-focus', 'is-up', 'is-down');
    });
  }

  function show(model, it, pinned) {
    if (root.classList.contains('touring')) return;
    if (active) clear(active.model);
    active = { model: model, item: it, pinned: pinned };
    var nb = neighbours(model, it);
    var mark = function (el, cls) { if (el) el.classList.add(cls); };
    model.svg.classList.add('has-focus');
    mark(model.itemEl(it), 'is-focus');
    nb.upLinks.forEach(function (i) { mark(model.linkEls[i], 'is-up'); });
    nb.downLinks.forEach(function (i) { mark(model.linkEls[i], 'is-down'); });
    nb.up.forEach(function (n) { if (model.byId[n.id]) mark(model.itemEl(model.byId[n.id]), 'is-up'); });
    nb.down.forEach(function (n) { if (model.byId[n.id]) mark(model.itemEl(model.byId[n.id]), 'is-down'); });

    var rows = [['Kind', it.kind || (it.msg ? 'message' : '')], it.group ? ['Group', model.groups[it.group] || it.group] : null,
      it.parent && model.type === 'tree' ? ['Parent', name(model.byId[it.parent] || { id: it.parent })] : null]
      .concat(model.extra(it)).filter(function (r) { return r && r[1]; });
    var list = function (title, cls, xs) {
      if (!xs.length) return '<h3>' + title + ' <span class="count">0</span></h3><p class="none">None</p>';
      return '<h3>' + title + ' <span class="count">' + xs.length + '</span></h3><ul class="' + cls + '">'
        + xs.map(function (n) {
          var target = model.byId[n.id];
          return '<li><button type="button" data-goto="' + esc(n.id) + '">' + esc(target ? name(target) : n.id) + '</button>'
            + (n.via ? ' <span class="via">' + esc(n.via) + '</span>' : '') + '</li>';
        }).join('') + '</ul>';
    };
    var connected = model.type !== 'timeline';
    panel.innerHTML = '<div class="insp-head"><strong>' + esc(name(it)) + '</strong>'
      + '<button type="button" class="insp-close" aria-label="Close details">×</button></div>'
      + (it.description ? '<p class="desc">' + esc(it.description) + '</p>' : '')
      + (rows.length ? '<dl>' + rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' : '')
      + (connected ? list('Upstream · incoming', 'up', nb.up) + list('Downstream · outgoing', 'down', nb.down) : '')
      + '<p class="insp-hint">' + (pinned ? 'Pinned. Esc or × to close.' : 'Click or press Enter to pin.') + '</p>';
    panel.hidden = false;
    panel.classList.toggle('pinned', pinned);
    panel.querySelector('.insp-close').onclick = function () { hide(true); };
    Array.prototype.forEach.call(panel.querySelectorAll('[data-goto]'), function (b) {
      b.onclick = function () {
        var target = model.byId[b.getAttribute('data-goto')];
        var el = target && model.itemEl(target);
        if (!el) return;
        show(model, target, true);
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.focus({ preventScroll: true });
      };
    });
  }

  function hide(force) {
    if (!active || (active.pinned && !force)) return;
    var el = force && active.model.itemEl(active.item);
    clear(active.model);
    active = null;
    panel.hidden = true;
    if (el && document.activeElement && panel.contains(document.activeElement)) el.focus({ preventScroll: true });
  }

  // ---- Wire items: hover, focus, click, keyboard ------------------------------------------
  diagrams.forEach(function (d, k) {
    var svg = svgs[k];
    if (!svg || !d.ir) return;
    var model = buildModel(d.type, d.ir, svg);
    svg.setAttribute('role', 'group');
    model.items.forEach(function (it) {
      var el = model.itemEl(it);
      if (!el) return;
      // The renderer applies default kinds; read them back from the k-* class so labels name them.
      if (!it.kind) { var k = /\bk-([\w-]+)/.exec(el.getAttribute('class')); if (k) it.kind = k[1]; }
      var nb = neighbours(model, it);
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', [it.kind, name(it)].filter(Boolean).join(' ')
        + (model.type === 'timeline' ? '' : ', ' + nb.up.length + ' upstream, ' + nb.down.length + ' downstream'));
      el.addEventListener('pointerenter', function () { if (!active || !active.pinned) show(model, it, false); });
      el.addEventListener('pointerleave', function () { hide(false); });
      // Keyboard focus only; a mouse click focuses too and is handled by the click listener.
      el.addEventListener('focus', function () {
        if (el.matches(':focus-visible') && (!active || active.item !== it)) show(model, it, active ? active.pinned : false);
      });
      // From the keyboard, pinning moves focus into the panel; Esc (hide) returns it to the item.
      var toggle = function (fromKey) {
        if (active && active.item === it && active.pinned) return hide(true);
        show(model, it, true);
        if (fromKey) (panel.querySelector('[data-goto]') || panel.querySelector('.insp-close')).focus();
      };
      el.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var canvas = svg.closest('.canvas');
        if (canvas && canvas.dataset.justPanned) { delete canvas.dataset.justPanned; return; }
        toggle();
      });
      // SVG elements have no .click(), so keys call the toggle directly.
      el.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(true); }
      });
    });
    svg.addEventListener('click', function () {
      var canvas = svg.closest('.canvas');
      if (canvas && canvas.dataset.justPanned) { delete canvas.dataset.justPanned; return; }
      hide(true);
    });
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') hide(true); });
  // ---- Tour: guided navigation along the flow ---------------------------------------
  // Steps follow the same order as Live motion (source rank, message order in a sequence).
  // Each step glides the camera to frame the connection, lights its two ends and runs one comet
  // along it. Diagrams without connections step through their events or spans instead.
  var tourBtn = document.getElementById('tour');
  if (tourBtn && svgs[0] && svgs[0]._cam) (function () {
    var svg = svgs[0], cam = svg._cam;
    var q = function (sel) { return Array.prototype.slice.call(svg.querySelectorAll(sel)); };
    var nodeById = function (id) { return id == null ? null : svg.querySelector('.node[data-id="' + CSS.escape(id) + '"]'); };
    var text = function (el, sel) { return el ? Array.prototype.slice.call(el.querySelectorAll(sel)).map(function (t) { return t.textContent; }).join(' ').trim() : ''; };
    var nameOf = function (n) { return n ? (text(n, '.label, .tname') || n.getAttribute('data-id')) : ''; };

    var steps = q('.edge, .msg').map(function (l, i) {
      var isMsg = l.classList.contains('msg');
      var src = nodeById(l.getAttribute('data-from')), dst = nodeById(l.getAttribute('data-to'));
      return { link: l, src: src, dst: dst, rank: isMsg ? rankOf(l) : rankOf(src), i: i,
        via: isMsg ? text(l, 'text') : text(l, '.elabel text') };
    }).sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
    if (!steps.length) steps = q('.event, .span').map(function (el, i) {
      return { item: el, rank: rankOf(el), i: i, via: text(el, 'text') };
    }).sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
    if (!steps.length) { tourBtn.hidden = true; return; }

    var bar = document.createElement('div');
    bar.className = 'tourbar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Flow tour');
    bar.hidden = true;
    bar.innerHTML = '<div class="tour-prog"><i></i></div><div class="tour-row">'
      + '<button type="button" data-t="prev" aria-label="Previous step" title="Previous (←)">←</button>'
      + '<button type="button" data-t="play" class="primary" aria-label="Pause" title="Play / pause (Space)">❚❚</button>'
      + '<button type="button" data-t="next" aria-label="Next step" title="Next (→)">→</button>'
      + '<div class="tour-cap" aria-live="polite"></div>'
      + '<button type="button" data-t="close" aria-label="End tour" title="End tour (Esc)">×</button></div>';
    document.body.appendChild(bar);
    var cap = bar.querySelector('.tour-cap'), prog = bar.querySelector('.tour-prog i'), playBtn = bar.querySelector('[data-t="play"]');

    var at = -1, playing = false, timer = 0, raf2 = 0, glide = 0, start = 0, home = null, comet = null, f = null;
    var ease = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
    var box = function (els) {
      var b = null;
      els.forEach(function (e) {
        if (!e) return;
        var r = e.getBBox();
        b = b ? { x0: Math.min(b.x0, r.x), y0: Math.min(b.y0, r.y), x1: Math.max(b.x1, r.x + r.width), y1: Math.max(b.y1, r.y + r.height) }
          : { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height };
      });
      return b;
    };
    function fly(s1, x1, y1, ms) {
      cancelAnimationFrame(glide);
      var c0 = cam.centre(), s0 = cam.scale(), t0 = performance.now();
      if (reduce) return cam.look(s1, x1, y1);
      (function tick(now) {
        var k = Math.min(1, (now - t0) / ms), e = ease(k);
        // Zoom out a little mid-flight so long jumps read as travel, not a cut.
        var dip = Math.sin(Math.PI * e) * Math.min(0.25, Math.hypot(x1 - c0.x, y1 - c0.y) / 4000);
        cam.look((s0 + (s1 - s0) * e) * (1 - dip), c0.x + (x1 - c0.x) * e, c0.y + (y1 - c0.y) * e);
        if (k < 1) glide = requestAnimationFrame(tick);
      })(t0);
    }
    function mark() {
      q('.is-focus,.is-up,.is-down,.glow').forEach(function (e) { e.classList.remove('is-focus', 'is-up', 'is-down', 'glow'); });
    }
    function loop(now) {
      raf2 = requestAnimationFrame(loop);
      if (!comet) return;
      var k = ((now - start) / 1000 % 2.2) / TRAVEL;
      drawComet(comet, k);
      var st = steps[at];
      if (st && st.dst) st.dst.classList.toggle('glow', k >= 1 && k < 1.7);
    }
    function go(i) {
      at = Math.max(0, Math.min(steps.length - 1, i));
      var st = steps[at];
      mark();
      if (f) f.comets.forEach(hideComet);
      comet = null;
      if (st.link) {
        st.link.classList.add('is-down');
        if (st.src) st.src.classList.add('is-focus');
        if (st.dst) st.dst.classList.add('is-down');
        comet = f && f.comets.filter(function (c) { return c.link === st.link; })[0] || null;
      } else st.item.classList.add('is-focus');
      start = performance.now();
      var b = box(st.link ? [st.link, st.src, st.dst] : [st.item]);
      var canvas = svg.closest('.canvas'), cw = canvas.clientWidth;
      // Frame the step in the part of the canvas the floating player leaves visible.
      var hidden = Math.max(0, Math.min(canvas.clientHeight, canvas.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 12));
      var ch = canvas.clientHeight - hidden;
      var s1 = Math.max(0.55, Math.min(1.35, (cw - 120) / (b.x1 - b.x0 + 1), (ch - 100) / (b.y1 - b.y0 + 1)));
      fly(s1, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 + hidden / 2 / s1, 750);
      var n = '<span class="tour-n">' + (at + 1) + ' / ' + steps.length + '</span>';
      cap.innerHTML = st.link
        ? n + '<strong>' + esc(nameOf(st.src) || st.link.getAttribute('data-from')) + '</strong>'
          + '<span class="tour-arrow" aria-label="to">→</span><strong>' + esc(nameOf(st.dst) || st.link.getAttribute('data-to')) + '</strong>'
          + (st.via ? '<span class="tour-via">' + esc(st.via) + '</span>' : '')
        : n + '<strong>' + esc(st.via) + '</strong>';
      prog.style.width = ((at + 1) / steps.length * 100) + '%';
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      if (!playing) return;
      timer = setTimeout(function () {
        if (at < steps.length - 1) go(at + 1);
        else setPlaying(false);
      }, reduce ? 3200 : 2600);
    }
    function setPlaying(p) {
      playing = p;
      playBtn.textContent = p ? '❚❚' : (at >= steps.length - 1 ? '↻' : '▶');
      playBtn.setAttribute('aria-label', p ? 'Pause' : 'Play');
      schedule();
    }
    function open() {
      if (root.classList.contains('touring')) return;
      hide(true);
      if (!fx.has(svg)) fx.set(svg, buildFx(svg));
      f = fx.get(svg);
      home = { s: cam.scale(), c: cam.centre() };
      root.classList.add('touring');
      svg.classList.add('touring', 'has-focus');
      f.layer.style.display = '';
      bar.hidden = false;
      tourBtn.setAttribute('aria-pressed', 'true');
      raf2 = requestAnimationFrame(loop);
      setPlaying(true);
      go(0);
      playBtn.focus();
    }
    function close() {
      if (!root.classList.contains('touring')) return;
      setPlaying(false);
      cancelAnimationFrame(raf2);
      mark();
      if (f) { f.comets.forEach(hideComet); f.layer.style.display = live ? '' : 'none'; }
      root.classList.remove('touring');
      svg.classList.remove('touring', 'has-focus');
      bar.hidden = true;
      tourBtn.setAttribute('aria-pressed', 'false');
      if (home) fly(home.s, home.c.x, home.c.y, 600);
      tourBtn.focus();
    }
    tourBtn.onclick = function () { root.classList.contains('touring') ? close() : open(); };
    bar.onclick = function (ev) {
      var t = ev.target.closest('[data-t]');
      if (!t) return;
      var a = t.getAttribute('data-t');
      if (a === 'next') { setPlaying(false); go(at + 1); }
      else if (a === 'prev') { setPlaying(false); go(at - 1); }
      else if (a === 'play') { if (!playing && at >= steps.length - 1) go(0); setPlaying(!playing); }
      else if (a === 'close') close();
    };
    document.addEventListener('keydown', function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      var touring = root.classList.contains('touring');
      if (!touring) {
        if (ev.key === 't' || ev.key === 'T') open();
        return;
      }
      if (ev.key === 'ArrowRight') { ev.preventDefault(); setPlaying(false); go(at + 1); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); setPlaying(false); go(at - 1); }
      else if (ev.key === ' ' && !(ev.target.closest && ev.target.closest('button'))) { ev.preventDefault(); setPlaying(!playing); }
      else if (ev.key === 'Escape') close();
    });
  })();
  document.addEventListener('keydown', function (ev) {
    if ((ev.key === 'l' || ev.key === 'L') && !ev.metaKey && !ev.ctrlKey && !ev.altKey) motionBtn.click();
  });
})();
