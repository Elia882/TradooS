'use strict';
/* TradingView-style drawing tool library. Each tool registers into TDS.DRAW_TOOLS:
   n: points (-1 freehand, -2 variable: click to add, double-click/Enter to finish)
   draw(ctx, P, it, H), optional hit/segs/area/box/handles/init/prompt/style.
   P = screen points, it.pts = {t, p} (UTC seconds, price). */
(function () {
  const TOOLS = TDS.DRAW_TOOLS;
  const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  const FIBX = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
  const FC = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86', '#2962ff', '#9c27b0', '#e91e63'];
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const reg = (id, def) => { TOOLS[id] = def; };

  // ---------------- Lines ----------------
  reg('infoLine', { n: 2, draw(ctx, P, it, H) {
    H.line(P[0], P[1]);
    const a = it.pts[0], b = it.pts[1]; const dp = b.p - a.p; const bars = Math.round((b.t - a.t) / H.step);
    const ang = (-Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x) * 180) / Math.PI;
    const lines = [`${H.fp(dp)} (${((dp / a.p) * 100).toFixed(2)}%)`, `${bars} bars · ${ang.toFixed(1)}°`];
    const x = P[1].x + 8, y = P[1].y;
    ctx.save(); ctx.fillStyle = 'rgba(19,23,34,.85)'; H.roundRect(ctx, x, y - 30, Math.max(...lines.map((l) => H.measure(l, 11))) + 12, 36, 4); ctx.fill(); ctx.restore();
    H.text(lines[0], x + 6, y - 16, '#fff', 'left', 11); H.text(lines[1], x + 6, y - 2, '#b2b5be', 'left', 11);
  } });
  reg('trendAngle', { n: 2, draw(ctx, P, it, H) {
    H.line(P[0], P[1]);
    const ang = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x); const r = 34;
    H.dashed(() => H.line(P[0], { x: P[0].x + r + 14, y: P[0].y }), [3, 3]);
    ctx.beginPath(); ctx.arc(P[0].x, P[0].y, r, Math.min(0, ang), Math.max(0, ang)); ctx.stroke();
    H.text(`${((-ang * 180) / Math.PI).toFixed(1)}°`, P[0].x + r + 6, P[0].y + (ang < 0 ? -6 : 14), it.style.color, 'left', 12, true);
  } });
  reg('crossLine', { n: 1, draw(ctx, P, it, H) { H.hline(P[0].y); H.vline(P[0].x); H.axis(P[0].y, H.fp(it.pts[0].p)); },
    hit: (x, y, P) => Math.abs(y - P[0].y) < 5 || Math.abs(x - P[0].x) < 5 });

  // ---------------- Channels ----------------
  function regression(it, H) {
    const bars = H.bars(it.pts[0].t, it.pts[1].t); if (bars.length < 3) return null;
    const n = bars.length; let sx = 0, sy = 0, sxy = 0, sxx = 0;
    bars.forEach((b, i) => { sx += i; sy += b.close; sxy += i * b.close; sxx += i * i; });
    const k = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1); const c = (sy - k * sx) / n;
    let dev = 0; bars.forEach((b, i) => { dev = Math.max(dev, Math.abs(b.close - (c + k * i))); });
    let sd = 0; bars.forEach((b, i) => { sd += (b.close - (c + k * i)) ** 2; }); sd = Math.sqrt(sd / n);
    return { t1: bars[0].time, t2: bars[n - 1].time, p1: c, p2: c + k * (n - 1), dev: it.style.devMode === 'max' ? dev : sd * 2 };
  }
  reg('regression', { n: 2, style: { color: '#2962ff', fillColor: 'rgba(41,98,255,0.08)' },
    draw(ctx, P, it, H) {
      const r = regression(it, H); if (!r) { H.dashed(() => H.line(P[0], P[1])); return; }
      const a = { x: H.X(r.t1), y: H.Y(r.p1) }, b = { x: H.X(r.t2), y: H.Y(r.p2) };
      const up = (p) => ({ x: p.x, y: H.Y(H.P(p.y) + r.dev) }), dn = (p) => ({ x: p.x, y: H.Y(H.P(p.y) - r.dev) });
      if (H.fill) H.fillPoly([up(a), up(b), dn(b), dn(a)], H.fill);
      H.line(up(a), up(b)); H.line(dn(a), dn(b)); H.dashed(() => H.line(a, b), [6, 4], it.style.width);
      if (it.style.extendR) H.dashed(() => { H.line(b, H.ray(a, b)); }, [2, 3]);
    },
    handles(P, it, H) { const r = regression(it, H); return r ? [{ x: H.X(r.t1), y: H.Y(r.p1) }, { x: H.X(r.t2), y: H.Y(r.p2) }] : P; },
    segs(P, it, H) { const r = regression(it, H); if (!r) return [[P[0], P[1]]]; const a = { x: H.X(r.t1), y: H.Y(r.p1) }, b = { x: H.X(r.t2), y: H.Y(r.p2) }; return [[a, b]]; },
    area(P, it, H) { const r = regression(it, H); if (!r) return null; const xa = H.X(r.t1), xb = H.X(r.t2); return [{ x: xa, y: H.Y(r.p1 + r.dev) }, { x: xb, y: H.Y(r.p2 + r.dev) }, { x: xb, y: H.Y(r.p2 - r.dev) }, { x: xa, y: H.Y(r.p1 - r.dev) }]; } });
  reg('flatTop', { n: 3, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (!P[2]) return;
    const a = { x: P[0].x, y: P[2].y }, b = { x: P[1].x, y: P[2].y };
    if (H.fill) H.fillPoly([P[0], P[1], b, a], H.fill); H.line(a, b);
  }, segs: (P) => [[P[0], P[1]], P[2] ? [{ x: P[0].x, y: P[2].y }, { x: P[1].x, y: P[2].y }] : [P[0], P[1]]] });
  reg('disjoint', { n: 4, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (P.length < 4) { if (P[2]) H.line(P[1], P[2]); return; }
    H.line(P[2], P[3]); if (H.fill) H.fillPoly([P[0], P[1], P[3], P[2]], H.fill);
  }, segs: (P) => [[P[0], P[1]], [P[2] || P[1], P[3] || P[1]]] });

  // ---------------- Pitchforks ----------------
  function forkOrigin(kind, P) {
    if (kind === 'schiff') return { x: P[0].x, y: (P[0].y + P[1].y) / 2 };
    if (kind === 'modSchiff') return mid(P[0], P[1]);
    if (kind === 'inside') return mid(P[0], mid(P[1], P[2]));
    return P[0];
  }
  function pitchfork(kind) {
    return { n: 3, style: { fillColor: 'rgba(41,98,255,0.07)' },
      draw(ctx, P, it, H) {
        if (P.length < 3) { H.line(P[0], P[1]); return; }
        const M = mid(P[1], P[2]); const O = forkOrigin(kind, P);
        const dx = M.x - O.x, dy = M.y - O.y; const far = (p) => ({ x: p.x + dx * 50, y: p.y + dy * 50 });
        H.dashed(() => { H.line(P[0], P[1]); H.line(P[1], P[2]); }, [3, 3]);
        if (H.fill) H.fillPoly([P[1], far(P[1]), far(P[2]), P[2]], H.fill);
        H.line(O, far(M)); H.line(P[1], far(P[1])); H.line(P[2], far(P[2]));
        ctx.save(); ctx.globalAlpha = 0.5; for (const k of [0.5]) { const a = { x: M.x + (P[1].x - M.x) * k, y: M.y + (P[1].y - M.y) * k }, b = { x: M.x + (P[2].x - M.x) * k, y: M.y + (P[2].y - M.y) * k }; H.dashed(() => { H.line(a, far(a)); H.line(b, far(b)); }, [5, 4]); } ctx.restore();
      },
      segs(P) { if (P.length < 3) return [[P[0], P[1]]]; const M = mid(P[1], P[2]); const O = forkOrigin(kind, P); const k = 50; const far = (p) => ({ x: p.x + (M.x - O.x) * k, y: p.y + (M.y - O.y) * k }); return [[O, far(M)], [P[1], far(P[1])], [P[2], far(P[2])], [P[1], P[2]]]; } };
  }
  reg('pitchfork', pitchfork('andrews')); reg('schiff', pitchfork('schiff')); reg('modSchiff', pitchfork('modSchiff')); reg('insidePitchfork', pitchfork('inside'));
  reg('pitchfan', { n: 3, draw(ctx, P, it, H) {
    if (P.length < 3) { H.line(P[0], P[1]); return; }
    const M = mid(P[1], P[2]);
    for (const q of [P[1], M, P[2]]) H.line(P[0], H.ray(P[0], q));
    for (const k of [0.25, 0.75]) { const q = { x: P[1].x + (P[2].x - P[1].x) * k, y: P[1].y + (P[2].y - P[1].y) * k }; H.dashed(() => H.line(P[0], H.ray(P[0], q)), [4, 4]); }
    H.dashed(() => H.line(P[1], P[2]), [3, 3]);
  }, segs: (P, it, H) => (P.length < 3 ? [[P[0], P[1]]] : [P[1], mid(P[1], P[2]), P[2]].map((q) => [P[0], H.ray(P[0], q)])) });

  // ---------------- Fibonacci ----------------
  const lvls = (it, def) => (it.style.levels || def).map((x) => (x && typeof x === 'object' ? (x.on === false ? null : x.v) : x)).filter((x) => x != null);
  reg('fibChannel', { n: 3, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (!P[2]) return;
    const off = P[2].y - H.lineYAt(P[0], P[1], P[2].x); const L = lvls(it, [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]);
    L.forEach((l, i) => {
      const a = { x: P[0].x, y: P[0].y + off * l }, b = { x: P[1].x, y: P[1].y + off * l };
      ctx.strokeStyle = FC[i % FC.length]; ctx.lineWidth = 1; const e = it.style.extendR ? H.ray(a, b) : b; H.line(a, e);
      H.text(String(l), a.x - 4, a.y + 4, FC[i % FC.length], 'right', 10);
    });
  }, segs: (P) => { if (!P[2]) return [[P[0], P[1]]]; const off = P[2].y - TDS.drawGeom.lineYAt(P[0], P[1], P[2].x); return [[P[0], P[1]], [{ x: P[0].x, y: P[0].y + off }, { x: P[1].x, y: P[1].y + off }]]; } });
  reg('fibTimeZone', { n: 2, draw(ctx, P, it, H) {
    const dx = P[1].x - P[0].x; const seq = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
    seq.forEach((k, i) => { const x = P[0].x + dx * k; if (x > H.W + 2 || x < H.g.left - 2) return; ctx.strokeStyle = FC[i % FC.length]; ctx.lineWidth = 1; H.vline(x); H.text(String(k), x + 3, H.g.height - 6, FC[i % FC.length], 'left', 10); });
    H.dashed(() => H.line(P[0], P[1]));
  }, hit: (x, y, P) => { const dx = P[1].x - P[0].x; return [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89].some((k) => Math.abs(x - (P[0].x + dx * k)) < 5); } });
  reg('fibTime', { n: 3, draw(ctx, P, it, H) {
    H.dashed(() => { H.line(P[0], P[1]); if (P[2]) H.line(P[1], P[2]); }, [3, 3]); if (!P[2]) return;
    const dx = P[1].x - P[0].x; const L = lvls(it, [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618]);
    L.forEach((l, i) => { const x = P[2].x + dx * l; ctx.strokeStyle = FC[i % FC.length]; ctx.lineWidth = 1; H.vline(x); H.text(String(l), x + 3, 12, FC[i % FC.length], 'left', 10); });
  }, hit: (x, y, P) => P[2] && [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618].some((l) => Math.abs(x - (P[2].x + (P[1].x - P[0].x) * l)) < 5) });
  reg('fibFan', { n: 2, draw(ctx, P, it, H) {
    const L = lvls(it, [0.236, 0.382, 0.5, 0.618, 0.786, 1]); const dy = P[1].y - P[0].y, dx = P[1].x - P[0].x;
    L.forEach((l, i) => {
      ctx.strokeStyle = FC[(i + 1) % FC.length]; ctx.lineWidth = 1;
      const q = { x: P[1].x, y: P[1].y - dy * l }; H.line(P[0], H.ray(P[0], q)); H.text(String(l), q.x + 4, q.y - 3, FC[(i + 1) % FC.length], 'left', 10);
      const q2 = { x: P[1].x - dx * l, y: P[1].y }; H.dashed(() => H.line(P[0], H.ray(P[0], q2)), [2, 4]);
    });
    H.dashed(() => { ctx.strokeStyle = it.style.color; ctx.strokeRect(Math.min(P[0].x, P[1].x), Math.min(P[0].y, P[1].y), Math.abs(dx), Math.abs(dy)); }, [3, 3]);
  }, segs: (P, it, H) => [0.236, 0.382, 0.5, 0.618, 1].map((l) => [P[0], H.ray(P[0], { x: P[1].x, y: P[1].y - (P[1].y - P[0].y) * l })]) });
  reg('fibCircles', { n: 2, draw(ctx, P, it, H) {
    const r = dist(P[0], P[1]); const L = lvls(it, [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]);
    L.forEach((l, i) => { ctx.strokeStyle = FC[(i + 1) % FC.length]; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(P[0].x, P[0].y, r * l, 0, Math.PI * 2); ctx.stroke(); H.text(String(l), P[0].x + r * l + 3, P[0].y - 3, FC[(i + 1) % FC.length], 'left', 10); });
    H.dashed(() => H.line(P[0], P[1]));
  }, hit: (x, y, P) => { const r = dist(P[0], P[1]); const d = Math.hypot(x - P[0].x, y - P[0].y); return [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618].some((l) => Math.abs(d - r * l) < 5); } });
  reg('fibSpiral', { n: 2, draw(ctx, P, it, H) {
    const r0 = dist(P[0], P[1]); const a0 = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x); const b = Math.log(1.618034) / (Math.PI / 2);
    ctx.beginPath(); for (let th = -6 * Math.PI; th <= 2 * Math.PI; th += 0.05) { const r = r0 * Math.exp(b * th); const x = P[0].x + r * Math.cos(a0 + th), y = P[0].y + r * Math.sin(a0 + th); th === -6 * Math.PI ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke();
    H.dashed(() => H.line(P[0], P[1]));
  } });
  reg('fibArcs', { n: 2, draw(ctx, P, it, H) {
    const r = dist(P[0], P[1]); const up = P[0].y > P[1].y; const L = lvls(it, [0.236, 0.382, 0.5, 0.618, 0.786, 1]);
    L.forEach((l, i) => { ctx.strokeStyle = FC[(i + 1) % FC.length]; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(P[1].x, P[1].y, r * l, up ? 0 : Math.PI, up ? Math.PI : 2 * Math.PI); ctx.stroke(); H.text(String(l), P[1].x, P[1].y + (up ? r * l + 11 : -r * l - 3), FC[(i + 1) % FC.length], 'center', 10); });
    H.dashed(() => H.line(P[0], P[1]));
  }, hit: (x, y, P) => { const r = dist(P[0], P[1]); const d = Math.hypot(x - P[1].x, y - P[1].y); return [0.236, 0.382, 0.5, 0.618, 0.786, 1].some((l) => Math.abs(d - r * l) < 5); } });
  reg('fibWedge', { n: 3, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (!P[2]) return; H.line(P[0], P[2]);
    const r = dist(P[0], P[1]); const a1 = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x), a2 = Math.atan2(P[2].y - P[0].y, P[2].x - P[0].x);
    let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    lvls(it, [0.236, 0.382, 0.5, 0.618, 0.786, 1]).forEach((l, i) => { ctx.strokeStyle = FC[(i + 1) % FC.length]; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(P[0].x, P[0].y, r * l, a1, a1 + d, d < 0); ctx.stroke(); });
  } });

  // ---------------- Gann ----------------
  function grid(ctx, P, H, levels, it, labels) {
    const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x), y1 = Math.min(P[0].y, P[1].y), y2 = Math.max(P[0].y, P[1].y);
    if (H.fill) { ctx.save(); ctx.fillStyle = H.fill; ctx.fillRect(x1, y1, x2 - x1, y2 - y1); ctx.restore(); }
    levels.forEach((l, i) => {
      ctx.strokeStyle = FC[i % FC.length]; ctx.lineWidth = 1;
      const x = x1 + (x2 - x1) * l, y = y1 + (y2 - y1) * l; H.line({ x, y: y1 }, { x, y: y2 }); H.line({ x: x1, y }, { x: x2, y });
      if (labels) { H.text(String(l), x, y2 + 11, FC[i % FC.length], 'center', 9); H.text(String(l), x1 - 3, y + 3, FC[i % FC.length], 'right', 9); }
    });
  }
  const boxArea = (P) => { const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x), y1 = Math.min(P[0].y, P[1].y), y2 = Math.max(P[0].y, P[1].y); return [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]; };
  reg('gannBox', { n: 2, style: { fillColor: 'rgba(255,152,0,0.05)' }, draw(ctx, P, it, H) { grid(ctx, P, H, lvls(it, [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]), it, true); H.dashed(() => { ctx.strokeStyle = it.style.color; H.line(P[0], P[1]); H.line({ x: P[0].x, y: P[1].y }, { x: P[1].x, y: P[0].y }); }, [3, 3]); }, area: boxArea });
  const gannSq = (fixed) => ({ n: 2, style: { fillColor: 'rgba(76,175,80,0.05)' },
    init(it, L) { if (!fixed) return; const a = { x: L.tToX(it.pts[0].t), y: L.pToY(it.pts[0].p) }, b = { x: L.tToX(it.pts[1].t), y: L.pToY(it.pts[1].p) }; const s = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)); it.pts[1] = { t: L.xToT(a.x + Math.sign(b.x - a.x || 1) * s), p: L.yToP(a.y + Math.sign(b.y - a.y || 1) * s) }; },
    draw(ctx, P, it, H) {
      grid(ctx, P, H, [0, 1 / 8, 2 / 8, 1 / 3, 3 / 8, 4 / 8, 5 / 8, 2 / 3, 6 / 8, 7 / 8, 1], it, false);
      ctx.strokeStyle = it.style.color; ctx.lineWidth = 1; H.line(P[0], P[1]); H.line({ x: P[0].x, y: P[1].y }, { x: P[1].x, y: P[0].y });
      const c = mid(P[0], P[1]); ctx.beginPath(); ctx.ellipse(c.x, c.y, Math.abs(P[1].x - P[0].x) / 2, Math.abs(P[1].y - P[0].y) / 2, 0, 0, Math.PI * 2); ctx.stroke();
    }, area: boxArea });
  reg('gannSquare', gannSq(false)); reg('gannSquareFixed', gannSq(true));
  reg('gannFan', { n: 2, draw(ctx, P, it, H) {
    const dx = P[1].x - P[0].x, dy = P[1].y - P[0].y;
    const R = [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]];
    R.forEach(([a, b], i) => { const q = { x: P[0].x + dx * (b === 1 && a > 1 ? 1 / a : 1), y: P[0].y + dy * (a === 1 && b > 1 ? 1 / b : 1) }; const q2 = a === 1 ? { x: P[0].x + dx, y: P[0].y + dy / b } : { x: P[0].x + dx / a, y: P[0].y + dy };
      void q; ctx.strokeStyle = FC[(i + 1) % FC.length]; ctx.lineWidth = a === 1 && b === 1 ? 2 : 1; H.line(P[0], H.ray(P[0], q2)); H.text(`${a}x${b}`, q2.x + 3, q2.y - 3, FC[(i + 1) % FC.length], 'left', 9); });
  }, segs: (P, it, H) => [[P[0], H.ray(P[0], P[1])]] });

  // ---------------- Patterns & Elliott (labelled polylines) ----------------
  function labelled(labels, opts = {}) {
    return { n: labels.length, style: { color: opts.color || '#2962ff', fillColor: opts.fill || 'rgba(41,98,255,0.1)', width: 2 },
      draw(ctx, P, it, H) {
        if (opts.fillTris && P.length >= 3) for (let i = 0; i + 2 < P.length; i += 2) H.fillPoly([P[i], P[i + 1], P[i + 2]], H.fill || 'rgba(41,98,255,0.1)');
        H.poly(P, false);
        if (opts.ratios) for (let i = 2; i < P.length; i++) {
          const a = it.pts[i - 2], b = it.pts[i - 1], c = it.pts[i]; const r = Math.abs(c.p - b.p) / (Math.abs(b.p - a.p) || 1);
          H.dashed(() => H.line(P[i - 2], P[i]), [3, 3]); const m = mid(P[i - 2], P[i]); H.tag(r.toFixed(3), m.x, m.y, 'rgba(41,98,255,.85)', '#fff', 'center', 10);
        }
        if (opts.neck && P.length >= 5) { ctx.save(); ctx.strokeStyle = '#ff9800'; H.line(P[2], H.ray(P[2], P[4])); ctx.restore(); }
        if (opts.wedge && P.length >= 4) H.dashed(() => { H.line(P[0], H.ray(P[0], P[2])); H.line(P[1], H.ray(P[1], P[3])); }, [5, 4]);
        P.forEach((q, i) => {
          const lb = labels[i]; if (!lb) return;
          const prev = P[i - 1] || P[i + 1], next = P[i + 1] || P[i - 1]; const top = q.y <= Math.min(prev ? prev.y : q.y, next ? next.y : q.y);
          const y = top ? q.y - 10 : q.y + 18;
          if (opts.circle) { ctx.save(); ctx.setLineDash([]); ctx.beginPath(); ctx.arc(q.x, y - 4, 9, 0, Math.PI * 2); ctx.fillStyle = 'rgba(19,23,34,.85)'; ctx.fill(); ctx.strokeStyle = it.style.color; ctx.lineWidth = 1; ctx.stroke(); ctx.restore(); H.text(lb, q.x, y, it.style.color, 'center', 10, true); }
          else H.text(lb, q.x, y, it.style.color, 'center', 12, true);
        });
      } };
  }
  reg('xabcd', labelled(['X', 'A', 'B', 'C', 'D'], { fillTris: true, ratios: true }));
  reg('cypher', labelled(['X', 'A', 'B', 'C', 'D'], { fillTris: true, ratios: true, color: '#9c27b0', fill: 'rgba(156,39,176,0.1)' }));
  reg('abcd', labelled(['A', 'B', 'C', 'D'], { ratios: true, color: '#089981' }));
  reg('hs', labelled(['', 'LS', '', 'H', '', 'RS', ''], { fillTris: true, neck: true, color: '#00bcd4', fill: 'rgba(0,188,212,0.1)' }));
  reg('trianglePattern', labelled(['A', 'B', 'C', 'D'], { wedge: true, color: '#ff9800' }));
  reg('threeDrives', labelled(['', '', '1', '', '2', '', '3'], { ratios: true, color: '#e91e63' }));
  reg('ewImpulse', labelled(['0', '1', '2', '3', '4', '5'], { circle: true, color: '#2962ff' }));
  reg('ewCorrection', labelled(['', 'A', 'B', 'C'], { circle: true, color: '#f23645' }));
  reg('ewTriangle', labelled(['', 'A', 'B', 'C', 'D', 'E'], { circle: true, color: '#ff9800' }));
  reg('ewDouble', labelled(['', 'W', 'X', 'Y'], { circle: true, color: '#9c27b0' }));
  reg('ewTriple', labelled(['', 'W', 'X', 'Y', 'X', 'Z'], { circle: true, color: '#00897b' }));

  // ---------------- Cycles ----------------
  reg('cyclicLines', { n: 2, draw(ctx, P, it, H) { const dx = Math.abs(P[1].x - P[0].x); if (dx < 3) return; for (let x = P[0].x, i = 0; x <= H.W && i < 400; x += dx, i++) H.vline(x); },
    hit: (x, y, P) => { const dx = Math.abs(P[1].x - P[0].x); return dx >= 3 && x >= P[0].x - 5 && Math.abs(((x - P[0].x + dx / 2) % dx) - dx / 2) < 5; } });
  reg('timeCycles', { n: 2, draw(ctx, P, it, H) { const dx = Math.abs(P[1].x - P[0].x); if (dx < 3) return; for (let x = Math.min(P[0].x, P[1].x), i = 0; x <= H.W && i < 300; x += dx, i++) { ctx.beginPath(); ctx.arc(x + dx / 2, P[0].y, dx / 2, Math.PI, 0); ctx.stroke(); } H.dashed(() => H.hline(P[0].y, Math.min(P[0].x, P[1].x), H.W), [2, 4]); },
    hit: (x, y, P) => { const dx = Math.abs(P[1].x - P[0].x); if (dx < 3) return false; const x0 = Math.min(P[0].x, P[1].x); if (x < x0) return false; const k = Math.floor((x - x0) / dx); const c = x0 + k * dx + dx / 2; return Math.abs(Math.hypot(x - c, y - P[0].y) - dx / 2) < 5 && y <= P[0].y + 2; } });
  reg('sineLine', { n: 2, draw(ctx, P, it, H) { const half = P[1].x - P[0].x; if (Math.abs(half) < 3) return; const amp = (P[0].y - P[1].y) / 2, cy = (P[0].y + P[1].y) / 2; ctx.beginPath(); for (let x = P[0].x; x <= H.W; x += 2) { const y = cy + amp * Math.cos(((x - P[0].x) / half) * Math.PI); x === P[0].x ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); },
    hit: (x, y, P) => { const half = P[1].x - P[0].x; if (Math.abs(half) < 3 || x < P[0].x) return false; const amp = (P[0].y - P[1].y) / 2, cy = (P[0].y + P[1].y) / 2; return Math.abs(cy + amp * Math.cos(((x - P[0].x) / half) * Math.PI) - y) < 6; } });

  // ---------------- Forecasting ----------------
  reg('forecast', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) {
    const up = it.pts[1].p >= it.pts[0].p; ctx.strokeStyle = up ? '#089981' : '#f23645'; H.dashed(() => H.line(P[0], P[1]), [6, 4], 2); H.arrowHead(P[0], P[1]);
    ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 4, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
    const dp = it.pts[1].p - it.pts[0].p; H.tag(`${up ? '▲' : '▼'} ${H.fp(it.pts[1].p)}  ${((dp / it.pts[0].p) * 100).toFixed(2)}%  ${Math.round((it.pts[1].t - it.pts[0].t) / H.step)} bars`, P[1].x, P[1].y + (up ? -16 : 16), up ? '#089981' : '#f23645');
  } });
  reg('barsPattern', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) {
    const src = H.bars(it.pts[0].t, it.pts[1].t); H.dashed(() => { ctx.strokeRect(Math.min(P[0].x, P[1].x), 0, Math.abs(P[1].x - P[0].x), H.g.height); }, [2, 4]);
    if (src.length < 2) return; const last = H.view.bars[H.view.bars.length - 1]; const shift = last.close - src[0].open; const t0 = last.time + H.step;
    const bw = Math.max(1, Math.abs(H.X(t0 + H.step) - H.X(t0)) * 0.6); ctx.save(); ctx.globalAlpha = 0.5;
    src.forEach((b, i) => { const x = H.X(t0 + i * H.step); const o = H.Y(b.open + shift), c = H.Y(b.close + shift); ctx.strokeStyle = ctx.fillStyle = b.close >= b.open ? H.view.settings.upColor : H.view.settings.downColor; H.line({ x, y: H.Y(b.high + shift) }, { x, y: H.Y(b.low + shift) }); ctx.fillRect(x - bw / 2, Math.min(o, c), bw, Math.max(1, Math.abs(c - o))); });
    ctx.restore();
  }, hit: (x, y, P) => x >= Math.min(P[0].x, P[1].x) && x <= Math.max(P[0].x, P[1].x) && (Math.abs(x - P[0].x) < 5 || Math.abs(x - P[1].x) < 5) });
  reg('ghostFeed', { n: -2, min: 2, style: { color: '#787b86' }, draw(ctx, P, it, H) {
    H.dashed(() => H.poly(P, false), [2, 3]);
    const pts = it.pts; ctx.save(); ctx.globalAlpha = 0.55; let seed = Math.abs(Math.floor(pts[0].t)) % 9973 || 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]; const n = Math.max(1, Math.round(Math.abs(b.t - a.t) / H.step)); let prev = a.p;
      for (let k = 1; k <= n; k++) { const t = a.t + ((b.t - a.t) * k) / n; const c = a.p + ((b.p - a.p) * k) / n + (k < n ? (rnd() - 0.5) * Math.abs(b.p - a.p) * 0.15 : 0); const x = H.X(t); const yo = H.Y(prev), yc = H.Y(c); const bw = Math.max(1, Math.abs(H.X(t + H.step) - x) * 0.6); const up = c >= prev; ctx.fillStyle = ctx.strokeStyle = up ? H.view.settings.upColor : H.view.settings.downColor; const wick = Math.abs(c - prev) * 0.3 + Math.abs(b.p - a.p) * 0.02; H.line({ x, y: H.Y(Math.max(c, prev) + wick * rnd()) }, { x, y: H.Y(Math.min(c, prev) - wick * rnd()) }); ctx.fillRect(x - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo))); prev = c; }
    }
    ctx.restore();
  } });
  reg('projection', { n: 3, style: { fillColor: 'rgba(41,98,255,0.12)' }, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (!P[2]) return; H.line(P[1], P[2]);
    const d = it.pts[1].p - it.pts[0].p; const tp = it.pts[2].p + d; const y = H.Y(tp); const x2 = P[2].x + (P[1].x - P[0].x);
    ctx.save(); ctx.fillStyle = d >= 0 ? 'rgba(8,153,129,.15)' : 'rgba(242,54,69,.15)'; ctx.fillRect(Math.min(P[2].x, x2), Math.min(P[2].y, y), Math.abs(x2 - P[2].x), Math.abs(y - P[2].y)); ctx.restore();
    H.dashed(() => H.line(P[2], { x: x2, y }), [4, 3]); H.tag(`100% → ${H.fp(tp)}`, x2, y + (d >= 0 ? -12 : 12), d >= 0 ? '#089981' : '#f23645');
  } });

  // ---------------- Measurers ----------------
  reg('priceRange', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) {
    const x = P[0].x; const dp = it.pts[1].p - it.pts[0].p; ctx.save(); ctx.fillStyle = H.hexA(it.style.color, 0.12); ctx.fillRect(Math.min(P[0].x, P[1].x), Math.min(P[0].y, P[1].y), Math.abs(P[1].x - P[0].x), Math.abs(P[1].y - P[0].y)); ctx.restore();
    H.hline(P[0].y, Math.min(P[0].x, P[1].x), Math.max(P[0].x, P[1].x)); H.hline(P[1].y, Math.min(P[0].x, P[1].x), Math.max(P[0].x, P[1].x));
    const cx = (P[0].x + P[1].x) / 2; H.line({ x: cx, y: P[0].y }, { x: cx, y: P[1].y }); H.arrowHead({ x: cx, y: P[0].y }, { x: cx, y: P[1].y }, 7); void x;
    H.tag(`${H.fp(dp)} (${((dp / it.pts[0].p) * 100).toFixed(2)}%)`, cx, P[1].y + (dp >= 0 ? -14 : 14), it.style.color);
  }, area: boxArea });
  reg('dateRange', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) {
    ctx.save(); ctx.fillStyle = H.hexA(it.style.color, 0.12); ctx.fillRect(Math.min(P[0].x, P[1].x), Math.min(P[0].y, P[1].y), Math.abs(P[1].x - P[0].x), Math.abs(P[1].y - P[0].y)); ctx.restore();
    H.line({ x: P[0].x, y: Math.min(P[0].y, P[1].y) }, { x: P[0].x, y: Math.max(P[0].y, P[1].y) }); H.line({ x: P[1].x, y: Math.min(P[0].y, P[1].y) }, { x: P[1].x, y: Math.max(P[0].y, P[1].y) });
    const cy = (P[0].y + P[1].y) / 2; H.line({ x: P[0].x, y: cy }, { x: P[1].x, y: cy }); H.arrowHead({ x: P[0].x, y: cy }, { x: P[1].x, y: cy }, 7);
    const sec = Math.abs(it.pts[1].t - it.pts[0].t); const bars = Math.round(sec / H.step); const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), mm = Math.floor((sec % 3600) / 60);
    H.tag(`${bars} bars, ${d ? d + 'd ' : ''}${hh}h ${mm}m`, (P[0].x + P[1].x) / 2, Math.max(P[0].y, P[1].y) + 14, it.style.color);
  }, area: boxArea });
  reg('datePriceRange', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) {
    ctx.save(); const dp = it.pts[1].p - it.pts[0].p; ctx.fillStyle = H.hexA(dp >= 0 ? '#2962ff' : '#f23645', 0.14); ctx.fillRect(Math.min(P[0].x, P[1].x), Math.min(P[0].y, P[1].y), Math.abs(P[1].x - P[0].x), Math.abs(P[1].y - P[0].y)); ctx.restore();
    const cx = (P[0].x + P[1].x) / 2, cy = (P[0].y + P[1].y) / 2; H.line({ x: cx, y: P[0].y }, { x: cx, y: P[1].y }); H.arrowHead({ x: cx, y: P[0].y }, { x: cx, y: P[1].y }, 7); H.line({ x: P[0].x, y: cy }, { x: P[1].x, y: cy }); H.arrowHead({ x: P[0].x, y: cy }, { x: P[1].x, y: cy }, 7);
    const sec = Math.abs(it.pts[1].t - it.pts[0].t); const bars = Math.round(sec / H.step); const vol = H.bars(it.pts[0].t, it.pts[1].t).reduce((a, b) => a + (b.volume || 0), 0);
    H.tag(`${H.fp(dp)} (${((dp / it.pts[0].p) * 100).toFixed(2)}%) · ${bars} bars · Vol ${TDS.fmtVol ? TDS.fmtVol(vol) : Math.round(vol)}`, cx, Math.max(P[0].y, P[1].y) + 14, dp >= 0 ? '#2962ff' : '#f23645');
  }, area: boxArea });

  // ---------------- Volume-based ----------------
  function vwapPts(H, t0) { const out = []; let pv = 0, vv = 0; for (const b of H.view.bars) { if (b.time < t0) continue; const tp = (b.high + b.low + b.close) / 3; pv += tp * (b.volume || 1); vv += b.volume || 1; out.push({ x: H.X(b.time), y: H.Y(pv / vv) }); } return out; }
  reg('anchoredVwap', { n: 1, style: { color: '#ff9800', width: 2 }, draw(ctx, P, it, H) { const pts = vwapPts(H, it.pts[0].t); H.poly(pts, false); if (pts.length) H.axis(pts[pts.length - 1].y, 'VWAP', it.style.color); ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 4, 0, Math.PI * 2); ctx.fillStyle = it.style.color; ctx.fill(); },
    segs: (P, it, H) => { const pts = vwapPts(H, it.pts[0].t); return pts.slice(1).map((q, i) => [pts[i], q]); } });
  function profile(ctx, P, it, H, t1, t2) {
    const bars = H.bars(t1, t2); if (bars.length < 2) return;
    let lo = Infinity, hi = -Infinity; for (const b of bars) { lo = Math.min(lo, b.low); hi = Math.max(hi, b.high); }
    const rows = it.style.rows || 24; const st = (hi - lo) / rows || 1; const up = new Array(rows).fill(0), dn = new Array(rows).fill(0);
    for (const b of bars) { const v = b.volume || 1; const a = Math.max(0, Math.floor((b.low - lo) / st)), z = Math.min(rows - 1, Math.floor((b.high - lo) / st)); const per = v / (z - a + 1); for (let r = a; r <= z; r++) (b.close >= b.open ? up : dn)[r] += per; }
    const tot = up.map((u, i) => u + dn[i]); const mx = Math.max(...tot); const poc = tot.indexOf(mx);
    const x1 = H.X(bars[0].time), x2 = H.X(bars[bars.length - 1].time); const w = Math.max(30, (x2 - x1) * 0.6);
    for (let r = 0; r < rows; r++) { const yA = H.Y(lo + r * st), yB = H.Y(lo + (r + 1) * st); const hgt = Math.max(1, Math.abs(yA - yB) - 1); const wu = (up[r] / mx) * w, wd = (dn[r] / mx) * w; ctx.fillStyle = 'rgba(8,153,129,.45)'; ctx.fillRect(x1, Math.min(yA, yB), wu, hgt); ctx.fillStyle = 'rgba(242,54,69,.45)'; ctx.fillRect(x1 + wu, Math.min(yA, yB), wd, hgt); }
    ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 1.5; const yp = H.Y(lo + (poc + 0.5) * st); H.line({ x: x1, y: yp }, { x: Math.max(x2, x1 + w), y: yp }); H.text('POC ' + H.fp(lo + (poc + 0.5) * st), x1 + 2, yp - 3, '#ff9800', 'left', 10);
    H.dashed(() => { ctx.strokeStyle = '#787b86'; ctx.strokeRect(x1, H.Y(hi), Math.max(x2 - x1, w), H.Y(lo) - H.Y(hi)); }, [2, 3]);
  }
  reg('fixedVP', { n: 2, draw(ctx, P, it, H) { profile(ctx, P, it, H, it.pts[0].t, it.pts[1].t); }, hit: (x, y, P) => x >= Math.min(P[0].x, P[1].x) && x <= Math.max(P[0].x, P[1].x) && (Math.abs(x - P[0].x) < 6 || Math.abs(x - P[1].x) < 6 || Math.abs(y - P[0].y) < 6) });
  reg('anchoredVP', { n: 1, draw(ctx, P, it, H) { profile(ctx, P, it, H, it.pts[0].t, Infinity); ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 4, 0, Math.PI * 2); ctx.fillStyle = '#ff9800'; ctx.fill(); }, box: (P) => ({ x: P[0].x - 6, y: P[0].y - 6, w: 12, h: 12 }) });

  // ---------------- Brushes & arrows ----------------
  reg('highlighter', { n: -1, style: { color: '#ffeb3b', width: 14 }, draw(ctx, P, it, H) { ctx.save(); ctx.globalAlpha = 0.35; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]); H.poly(P, false); ctx.restore(); } });
  reg('arrowMarker', { n: 2, style: { color: '#2962ff', fillColor: 'rgba(41,98,255,0.85)' }, draw(ctx, P, it, H) {
    const ang = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x); const len = dist(P[0], P[1]); const w = Math.max(6, Math.min(16, len / 6)); const hl = Math.min(len * 0.45, w * 2.4);
    const c = Math.cos(ang), s = Math.sin(ang); const pt = (along, side) => ({ x: P[0].x + c * along - s * side, y: P[0].y + s * along + c * side });
    H.fillPoly([pt(0, -w / 2), pt(len - hl, -w / 2), pt(len - hl, -w * 1.3), pt(len, 0), pt(len - hl, w * 1.3), pt(len - hl, w / 2), pt(0, w / 2)], it.style.fillColor || it.style.color);
    if (it.style.text) H.text(it.style.text, P[0].x, P[0].y + 18, it.style.color, 'center');
  } });
  const markArrow = (up) => ({ n: 1, style: { color: up ? '#089981' : '#f23645' }, draw(ctx, P, it, H) {
    const s = 9; const d = up ? 1 : -1; const x = P[0].x, y = P[0].y;
    H.fillPoly([{ x, y }, { x: x + s, y: y + d * s }, { x: x + s / 2.6, y: y + d * s }, { x: x + s / 2.6, y: y + d * s * 2.3 }, { x: x - s / 2.6, y: y + d * s * 2.3 }, { x: x - s / 2.6, y: y + d * s }, { x: x - s, y: y + d * s }], it.style.color);
    if (it.style.text) H.text(it.style.text, x, y + d * (s * 2.3 + (up ? 14 : 6)), it.style.color, 'center');
  }, box: (P) => ({ x: P[0].x - 10, y: P[0].y - 22, w: 20, h: 44 }) });
  reg('arrowUp', markArrow(true)); reg('arrowDown', markArrow(false));

  // ---------------- Shapes ----------------
  reg('rotatedRect', { n: 3, draw(ctx, P, it, H) {
    H.line(P[0], P[1]); if (!P[2]) return;
    const dx = P[1].x - P[0].x, dy = P[1].y - P[0].y, L = Math.hypot(dx, dy) || 1; const nx = -dy / L, ny = dx / L; const d = (P[2].x - P[0].x) * nx + (P[2].y - P[0].y) * ny;
    const q = [P[0], P[1], { x: P[1].x + nx * d, y: P[1].y + ny * d }, { x: P[0].x + nx * d, y: P[0].y + ny * d }]; H.poly(q, true, !!H.fill && (ctx.fillStyle = H.fill));
  }, area(P) { if (!P[2]) return null; const dx = P[1].x - P[0].x, dy = P[1].y - P[0].y, L = Math.hypot(dx, dy) || 1; const nx = -dy / L, ny = dx / L; const d = (P[2].x - P[0].x) * nx + (P[2].y - P[0].y) * ny; return [P[0], P[1], { x: P[1].x + nx * d, y: P[1].y + ny * d }, { x: P[0].x + nx * d, y: P[0].y + ny * d }]; } });
  reg('circle', { n: 2, draw(ctx, P, it, H) { const r = dist(P[0], P[1]); ctx.beginPath(); ctx.arc(P[0].x, P[0].y, r, 0, Math.PI * 2); if (H.fill) { ctx.fillStyle = H.fill; ctx.fill(); } ctx.stroke(); },
    handles: (P) => [P[0], P[1]], hit: (x, y, P, it, H) => { const d = Math.hypot(x - P[0].x, y - P[0].y), r = dist(P[0], P[1]); return H.fill ? d <= r + 4 : Math.abs(d - r) < 5; } });
  reg('triangle', { n: 3, closed: true, draw(ctx, P, it, H) { if (H.fill) ctx.fillStyle = H.fill; H.poly(P, P.length > 2, !!H.fill && P.length > 2); }, area: (P) => (P.length > 2 ? P : null) });
  reg('arc', { n: 3, draw(ctx, P, it, H) { if (!P[2]) { H.line(P[0], P[1]); return; } ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.quadraticCurveTo(2 * P[2].x - (P[0].x + P[1].x) / 2, 2 * P[2].y - (P[0].y + P[1].y) / 2, P[1].x, P[1].y); if (H.fill) { ctx.fillStyle = H.fill; ctx.fill(); } ctx.stroke(); },
    segs: (P) => { if (!P[2]) return [[P[0], P[1]]]; const c = { x: 2 * P[2].x - (P[0].x + P[1].x) / 2, y: 2 * P[2].y - (P[0].y + P[1].y) / 2 }; const out = []; let prev = P[0]; for (let k = 1; k <= 16; k++) { const t = k / 16; const q = { x: (1 - t) ** 2 * P[0].x + 2 * (1 - t) * t * c.x + t * t * P[1].x, y: (1 - t) ** 2 * P[0].y + 2 * (1 - t) * t * c.y + t * t * P[1].y }; out.push([prev, q]); prev = q; } return out; } });
  reg('curve', { n: 3, draw(ctx, P, it, H) { if (!P[2]) { H.line(P[0], P[1]); return; } ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.quadraticCurveTo(P[2].x, P[2].y, P[1].x, P[1].y); ctx.stroke(); H.dashed(() => { H.line(P[0], P[2]); H.line(P[2], P[1]); }, [2, 4]); },
    segs: (P) => { if (!P[2]) return [[P[0], P[1]]]; const out = []; let prev = P[0]; for (let k = 1; k <= 16; k++) { const t = k / 16; const q = { x: (1 - t) ** 2 * P[0].x + 2 * (1 - t) * t * P[2].x + t * t * P[1].x, y: (1 - t) ** 2 * P[0].y + 2 * (1 - t) * t * P[2].y + t * t * P[1].y }; out.push([prev, q]); prev = q; } return out; } });
  reg('doubleCurve', { n: 4, draw(ctx, P, it, H) { if (P.length < 4) { H.poly(P, false); return; } ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.bezierCurveTo(P[2].x, P[2].y, P[3].x, P[3].y, P[1].x, P[1].y); ctx.stroke(); H.dashed(() => { H.line(P[0], P[2]); H.line(P[3], P[1]); }, [2, 4]); },
    segs: (P) => { if (P.length < 4) return P.slice(1).map((q, i) => [P[i], q]); const out = []; let prev = P[0]; for (let k = 1; k <= 24; k++) { const t = k / 24, u = 1 - t; const q = { x: u ** 3 * P[0].x + 3 * u * u * t * P[2].x + 3 * u * t * t * P[3].x + t ** 3 * P[1].x, y: u ** 3 * P[0].y + 3 * u * u * t * P[2].y + 3 * u * t * t * P[3].y + t ** 3 * P[1].y }; out.push([prev, q]); prev = q; } return out; } });
  reg('path', { n: -2, min: 2, draw(ctx, P, it, H) { H.poly(P, false); if (P.length > 1) H.arrowHead(P[P.length - 2], P[P.length - 1]); } });
  reg('polyline', { n: -2, min: 2, closed: true, style: { fillColor: 'rgba(41,98,255,0.12)' }, draw(ctx, P, it, H) { if (H.fill) ctx.fillStyle = H.fill; H.poly(P, P.length > 2, !!H.fill && P.length > 2); }, area: (P) => (P.length > 2 ? P : null) });

  // ---------------- Text & notes ----------------
  const bubble = (ctx, H, x, y, txt, color, bg) => { ctx.save(); ctx.font = '12px -apple-system, Segoe UI, Tahoma, sans-serif'; const lines = String(txt).split('\n'); const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16; const hh = lines.length * 16 + 8; ctx.fillStyle = bg; H.roundRect(ctx, x, y, w, hh, 5); ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.stroke(); ctx.fillStyle = '#fff'; lines.forEach((l, i) => ctx.fillText(l, x + 8, y + 18 + i * 16)); ctx.restore(); return { x, y, w, h: hh }; };
  const textBox = (P, it, dy = 0) => { const lines = String(it.style.text || '').split('\n'); const c = document.createElement('canvas').getContext('2d'); c.font = '12px sans-serif'; const w = Math.max(...lines.map((l) => c.measureText(l).width)) + 16; return { x: P[0].x, y: P[0].y + dy, w, h: lines.length * 16 + 8 }; };
  reg('note', { n: 1, prompt: true, style: { color: '#ff9800' }, draw(ctx, P, it, H) { ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 6, 0, Math.PI * 2); ctx.fillStyle = it.style.color; ctx.fill(); bubble(ctx, H, P[0].x + 10, P[0].y - 12, it.style.text, it.style.color, 'rgba(19,23,34,.92)'); },
    box: (P, it) => { const b = textBox(P, it, -12); return { x: P[0].x - 8, y: b.y, w: b.w + 20, h: b.h }; } });
  reg('callout', { n: 2, prompt: true, style: { color: '#2962ff' }, draw(ctx, P, it, H) { H.line(P[0], P[1]); ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 3, 0, Math.PI * 2); ctx.fillStyle = it.style.color; ctx.fill(); bubble(ctx, H, P[1].x, P[1].y - 14, it.style.text, it.style.color, H.hexA(it.style.color, 0.9)); },
    hit: (x, y, P, it) => { const b = textBox([P[1]], it, -14); return (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || TDS.drawGeom.distSeg(x, y, P[0].x, P[0].y, P[1].x, P[1].y) < 5; } });
  reg('comment', { n: 1, prompt: true, style: { color: '#2962ff' }, draw(ctx, P, it, H) { const b = bubble(ctx, H, P[0].x - 10, P[0].y - 40, it.style.text, it.style.color, H.hexA(it.style.color, 0.9)); ctx.fillStyle = H.hexA(it.style.color, 0.9); ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[0].x + 2, b.y + b.h); ctx.lineTo(P[0].x + 12, b.y + b.h); ctx.closePath(); ctx.fill(); },
    box: (P, it) => { const b = textBox(P, it, -40); return { x: P[0].x - 10, y: b.y, w: b.w, h: b.h + 40 - b.h }; } });
  reg('priceNote', { n: 2, style: { color: '#2962ff' }, draw(ctx, P, it, H) { H.line(P[0], P[1]); ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 3, 0, Math.PI * 2); ctx.fillStyle = it.style.color; ctx.fill(); H.tag(H.fp(it.pts[0].p) + (it.style.text ? '  ' + it.style.text : ''), P[1].x, P[1].y, it.style.color, '#fff', P[1].x >= P[0].x ? 'left' : 'right', 11); } });
  reg('priceLabel', { n: 1, style: { color: '#2962ff' }, draw(ctx, P, it, H) { const b = H.tag(H.fp(it.pts[0].p) + (it.style.text ? '  ' + it.style.text : ''), P[0].x + 8, P[0].y, it.style.color, '#fff', 'left', 11); ctx.fillStyle = it.style.color; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x, b.y + b.h); ctx.closePath(); ctx.fill(); },
    box: (P) => ({ x: P[0].x, y: P[0].y - 9, w: 90, h: 18 }) });
  reg('signpost', { n: 1, prompt: true, style: { color: '#ff9800' }, draw(ctx, P, it, H) { ctx.lineWidth = 1; H.line(P[0], { x: P[0].x, y: P[0].y - 46 }); const b = bubble(ctx, H, P[0].x - 4, P[0].y - 70, it.style.text, it.style.color, H.hexA(it.style.color, 0.9)); void b; ctx.beginPath(); ctx.arc(P[0].x, P[0].y, 3, 0, Math.PI * 2); ctx.fillStyle = it.style.color; ctx.fill(); },
    box: (P, it) => { const b = textBox(P, it, -70); return { x: P[0].x - 6, y: b.y, w: b.w + 4, h: 72 }; } });
  reg('flag', { n: 1, style: { color: '#f23645' }, draw(ctx, P, it, H) { ctx.lineWidth = 2; ctx.setLineDash([]); H.line(P[0], { x: P[0].x, y: P[0].y - 26 }); H.fillPoly([{ x: P[0].x, y: P[0].y - 26 }, { x: P[0].x + 16, y: P[0].y - 21 }, { x: P[0].x, y: P[0].y - 15 }], it.style.color); if (it.style.text) H.text(it.style.text, P[0].x + 18, P[0].y - 16, it.style.color, 'left', 11); },
    box: (P) => ({ x: P[0].x - 4, y: P[0].y - 28, w: 22, h: 30 }) });
  reg('pin', { n: 1, prompt: true, style: { color: '#e91e63' }, draw(ctx, P, it, H) { ctx.setLineDash([]); ctx.fillStyle = it.style.color; ctx.beginPath(); ctx.arc(P[0].x, P[0].y - 14, 7, Math.PI * 0.85, Math.PI * 2.15); ctx.lineTo(P[0].x, P[0].y); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(P[0].x, P[0].y - 14, 2.5, 0, Math.PI * 2); ctx.fill(); if (H.L.hover === it.id || H.L.sel === it.id) bubble(ctx, H, P[0].x + 10, P[0].y - 30, it.style.text, it.style.color, 'rgba(19,23,34,.92)'); },
    box: (P) => ({ x: P[0].x - 8, y: P[0].y - 22, w: 16, h: 22 }) });

  // ---------------- toolbar catalogue ----------------
  const S = (d, extra = '') => `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.9" fill="currentColor" stroke="none"/>`;
  const ICON = {
    cursor: S('<path d="M8 5l13 8-6 1.5L12 21z"/>'), crosshair: S('<path d="M14 4v20M4 14h20"/>'), dot: S('<circle cx="14" cy="14" r="3" fill="currentColor"/>'),
    trend: S('<path d="M6 22L22 6"/>' + dot(6, 22) + dot(22, 6)), ray: S('<path d="M6 22L25 3"/>' + dot(6, 22) + dot(15, 13)), infoLine: S('<path d="M5 22L19 8"/><rect x="17" y="15" width="8" height="7" rx="1"/>' + dot(5, 22) + dot(19, 8)),
    extended: S('<path d="M3 25L25 3"/>' + dot(10, 18) + dot(18, 10)), trendAngle: S('<path d="M5 22L22 7M5 22h17"/><path d="M13 22a8 8 0 0 0-1.6-5"/>'), hline: S('<path d="M3 14h22"/>' + dot(14, 14)), hray: S('<path d="M8 14h17"/>' + dot(8, 14)),
    vline: S('<path d="M14 3v22"/>' + dot(14, 14)), crossLine: S('<path d="M14 3v22M3 14h22"/>' + dot(14, 14)), arrow: S('<path d="M6 22L21 7"/><path d="M14 7h7v7"/>'),
    channel: S('<path d="M4 18L18 6M10 23L24 11"/>' + dot(4, 18) + dot(18, 6) + dot(24, 11)), regression: S('<path d="M4 16L24 8M4 22L24 14M4 10L24 2" stroke-dasharray="0"/>'), flatTop: S('<path d="M4 8h20M4 22L24 13"/>'), disjoint: S('<path d="M4 8L24 13M4 22L24 16"/>'),
    pitchfork: S('<path d="M4 14L24 14M9 7L24 7M9 21L24 21M9 7v14"/>'), schiff: S('<path d="M4 18L24 12M9 9L24 5M9 23L24 19"/>'), modSchiff: S('<path d="M6 16L24 12M10 8L24 5M10 22L24 19"/>'), insidePitchfork: S('<path d="M10 14h14M12 8h12M12 20h12M12 8v12M4 14h6" stroke-dasharray="0"/>'), pitchfan: S('<path d="M4 20L24 4M4 20L24 12M4 20L24 22"/>'),
    fib: S('<path d="M4 5h20M4 10h20M4 14h20M4 18h20M4 23h20"/>'), fibext: S('<path d="M4 23L10 9L16 17M4 5h20M14 10h10M14 14h10" />'), fibChannel: S('<path d="M3 13L17 5M5 19L19 11M7 25L21 17"/>'), fibTimeZone: S('<path d="M5 4v20M8 4v20M11 4v20M16 4v20M24 4v20"/>'),
    fibFan: S('<path d="M4 24L24 4M4 24L24 10M4 24L24 16M4 24L24 21"/>'), fibTime: S('<path d="M4 4v20M10 4v20M14 4v20M20 4v20"/><path d="M4 18l6-8 4 6"/>'), fibCircles: S('<circle cx="14" cy="14" r="4"/><circle cx="14" cy="14" r="7"/><circle cx="14" cy="14" r="10.5"/>'),
    fibSpiral: S('<path d="M14 14a2 2 0 0 1 2 2 4 4 0 0 1-4 4 6 6 0 0 1-6-6 9 9 0 0 1 9-9 13 13 0 0 1 11 7"/>'), fibArcs: S('<path d="M6 20a8 8 0 0 1 16 0M2 20a12 12 0 0 1 24 0M10 20a4 4 0 0 1 8 0"/>'), fibWedge: S('<path d="M4 22L24 6M4 22L24 20"/><path d="M14 14.5a10 10 0 0 1 1 6.5M20 9.5a16 16 0 0 1 2 11"/>'),
    gannBox: S('<rect x="4" y="5" width="20" height="18"/><path d="M9 5v18M14 5v18M19 5v18M4 10h20M4 14h20M4 18h20"/>'), gannSquareFixed: S('<rect x="4" y="4" width="20" height="20"/><path d="M4 4l20 20M24 4L4 24"/>'), gannSquare: S('<rect x="4" y="6" width="20" height="16"/><path d="M4 6l20 16M24 6L4 22"/><ellipse cx="14" cy="14" rx="10" ry="8"/>'), gannFan: S('<path d="M4 24L24 4M4 24L24 12M4 24L12 4M4 24L24 19M4 24L18 4"/>'),
    xabcd: S('<path d="M3 20L9 7L13 16L19 5L25 20"/><path d="M3 20L13 16" stroke-dasharray="2 2"/>'), cypher: S('<path d="M3 18L8 6L12 13L19 4L24 21"/>'), hs: S('<path d="M2 20L6 12L9 17L14 5L19 17L22 12L26 20M5 17h18"/>'), abcd: S('<path d="M4 21L11 7L17 15L24 4"/>'),
    trianglePattern: S('<path d="M3 6L8 20L13 9L18 17L24 12M3 6L24 11M8 20L24 13"/>'), threeDrives: S('<path d="M2 22L5 16L8 19L13 11L16 14L21 5L24 8"/>'),
    ewImpulse: S('<path d="M3 22L7 13L10 17L17 5L20 10L25 3"/><text x="16" y="25" font-size="8" fill="currentColor" stroke="none">12345</text>'), ewCorrection: S('<path d="M4 5L11 20L16 12L24 24"/><text x="17" y="9" font-size="8" fill="currentColor" stroke="none">ABC</text>'), ewTriangle: S('<path d="M3 4L7 22L11 8L15 19L19 11L24 16"/>'), ewDouble: S('<path d="M4 6L10 18L15 11L24 23"/><text x="16" y="9" font-size="8" fill="currentColor" stroke="none">WXY</text>'), ewTriple: S('<path d="M3 5L8 15L11 10L16 20L19 15L25 24"/>'),
    cyclicLines: S('<path d="M5 4v20M11 4v20M17 4v20M23 4v20"/>'), timeCycles: S('<path d="M3 20a5 5 0 0 1 10 0M13 20a5 5 0 0 1 10 0M3 20h22"/>'), sineLine: S('<path d="M2 14c3-10 6-10 8 0s5 10 8 0 5-10 8 0"/>'),
    long: S('<rect x="5" y="5" width="18" height="9" fill="rgba(8,153,129,.35)" stroke="#089981"/><rect x="5" y="14" width="18" height="7" fill="rgba(242,54,69,.3)" stroke="#f23645"/>'), short: S('<rect x="5" y="7" width="18" height="7" fill="rgba(242,54,69,.3)" stroke="#f23645"/><rect x="5" y="14" width="18" height="9" fill="rgba(8,153,129,.35)" stroke="#089981"/>'),
    forecast: S('<path d="M5 21L22 8" stroke-dasharray="3 2"/><path d="M15 8h7v7"/>' + dot(5, 21)), barsPattern: S('<path d="M6 8v12M10 6v10M14 10v12M18 8v8M22 12v10"/>'), ghostFeed: S('<path d="M6 9v10M11 12v10M16 7v10M21 10v10" stroke-dasharray="2 2"/>'), projection: S('<path d="M4 22L11 8L16 15"/><rect x="16" y="5" width="8" height="10" fill="currentColor" fill-opacity=".2"/>'),
    anchoredVwap: S('<path d="M3 20c4-2 6-8 10-7s7 3 12-5"/>' + dot(3, 20)), fixedVP: S('<path d="M5 5v18M5 7h10M5 11h16M5 15h12M5 19h7"/>'), anchoredVP: S('<path d="M5 6h8M5 10h14M5 14h11M5 18h6"/>' + dot(5, 23)),
    priceRange: S('<path d="M5 5h18M5 23h18M14 6v16M11 9l3-3 3 3"/>'), dateRange: S('<path d="M5 5v18M23 5v18M6 14h16M19 11l3 3-3 3"/>'), datePriceRange: S('<rect x="5" y="5" width="18" height="18"/><path d="M14 7v14M7 14h14"/>'), measure: S('<path d="M4 20L20 4l4 4L8 24z"/><path d="M8 16l2 2M11 13l2 2M14 10l2 2"/>'),
    brush: S('<path d="M5 22c3 0 4-2 4-4 0-1.5 1-3 3-3l9-10"/>'), highlighter: S('<path d="M6 22l4-1 12-12-3-3L7 18z"/><path d="M5 25h10"/>'),
    arrowMarker: S('<path d="M4 20l11-11-3-3h10v10l-3-3L8 24z" fill="currentColor" fill-opacity=".25"/>'), arrowUp: S('<path d="M14 5l7 8h-4v9h-6v-9H7z" fill="currentColor" fill-opacity=".25"/>'), arrowDown: S('<path d="M14 23l7-8h-4V6h-6v9H7z" fill="currentColor" fill-opacity=".25"/>'),
    rect: S('<rect x="4" y="7" width="20" height="14" rx="1"/>'), rotatedRect: S('<path d="M5 12L15 4L23 14L13 22z"/>'), path: S('<path d="M4 20L10 10L16 16L23 6"/><path d="M18 6h5v5"/>'), circle: S('<circle cx="14" cy="14" r="9"/>'), ellipse: S('<ellipse cx="14" cy="14" rx="11" ry="7"/>'),
    polyline: S('<path d="M5 18L9 6L17 9L23 20L12 23z"/>'), triangle: S('<path d="M14 4L25 23H3z"/>'), arc: S('<path d="M4 20Q14 2 24 20"/>'), curve: S('<path d="M4 22C8 4 20 4 24 22"/>'), doubleCurve: S('<path d="M3 16c4-12 8-12 11 0s7 12 11 0"/>'),
    text: S('<path d="M7 7h14M14 7v15"/>'), note: S('<rect x="5" y="5" width="18" height="14" rx="2"/><path d="M9 10h10M9 14h7M9 19l-2 4 6-4"/>'), priceNote: S('<path d="M5 21L14 12"/><rect x="13" y="6" width="11" height="7" rx="1"/>' + dot(5, 21)), callout: S('<rect x="10" y="4" width="15" height="10" rx="2"/><path d="M12 14L5 23"/>'),
    priceLabel: S('<path d="M4 14l5-6h15v12H9z"/>'), signpost: S('<path d="M8 25V5"/><rect x="8" y="5" width="15" height="8" rx="1"/>'), flag: S('<path d="M7 25V4"/><path d="M7 5l14 4-14 5z" fill="currentColor" fill-opacity=".3"/>'), comment: S('<path d="M5 5h18v13H12l-6 5v-5H5z"/>'), pin: S('<path d="M14 25l-5-9a6 6 0 1 1 10 0z"/><circle cx="14" cy="11" r="2"/>'),
  };
  const N = (en, ar) => ({ en, ar });
  const NAMES = {
    cursor: N('Cursor', 'المؤشر'), crosshair: N('Cross', 'التقاطع'), trend: N('Trend line', 'خط اتجاه'), ray: N('Ray', 'شعاع'), infoLine: N('Info line', 'خط معلومات'), extended: N('Extended line', 'خط ممتد'), trendAngle: N('Trend angle', 'زاوية الاتجاه'),
    hline: N('Horizontal line', 'خط أفقي'), hray: N('Horizontal ray', 'شعاع أفقي'), vline: N('Vertical line', 'خط عمودي'), crossLine: N('Cross line', 'خط متقاطع'), arrow: N('Arrow', 'سهم'),
    channel: N('Parallel channel', 'قناة متوازية'), regression: N('Regression trend', 'اتجاه الانحدار'), flatTop: N('Flat top/bottom', 'قمة/قاع مسطح'), disjoint: N('Disjoint channel', 'قناة منفصلة'),
    pitchfork: N('Pitchfork', 'شوكة أندروز'), schiff: N('Schiff pitchfork', 'شوكة شيف'), modSchiff: N('Modified Schiff pitchfork', 'شوكة شيف المعدلة'), insidePitchfork: N('Inside pitchfork', 'الشوكة الداخلية'), pitchfan: N('Pitchfan', 'مروحة الشوكة'),
    fib: N('Fib retracement', 'تصحيح فيبوناتشي'), fibext: N('Trend-based fib extension', 'امتداد فيبوناتشي'), fibChannel: N('Fib channel', 'قناة فيبوناتشي'), fibTimeZone: N('Fib time zone', 'المناطق الزمنية فيبوناتشي'), fibFan: N('Fib speed resistance fan', 'مروحة فيبوناتشي'),
    fibTime: N('Trend-based fib time', 'زمن فيبوناتشي'), fibCircles: N('Fib circles', 'دوائر فيبوناتشي'), fibSpiral: N('Fib spiral', 'لولب فيبوناتشي'), fibArcs: N('Fib speed resistance arcs', 'أقواس فيبوناتشي'), fibWedge: N('Fib wedge', 'وتد فيبوناتشي'),
    gannBox: N('Gann box', 'صندوق جان'), gannSquareFixed: N('Gann square fixed', 'مربع جان الثابت'), gannSquare: N('Gann square', 'مربع جان'), gannFan: N('Gann fan', 'مروحة جان'),
    xabcd: N('XABCD pattern', 'نموذج XABCD'), cypher: N('Cypher pattern', 'نموذج سايفر'), hs: N('Head and shoulders', 'الرأس والكتفين'), abcd: N('ABCD pattern', 'نموذج ABCD'), trianglePattern: N('Triangle pattern', 'نموذج المثلث'), threeDrives: N('Three drives pattern', 'نموذج الدفعات الثلاث'),
    ewImpulse: N('Elliott impulse wave (12345)', 'موجة إليوت الدافعة (12345)'), ewCorrection: N('Elliott correction wave (ABC)', 'موجة إليوت التصحيحية (ABC)'), ewTriangle: N('Elliott triangle wave (ABCDE)', 'مثلث إليوت (ABCDE)'), ewDouble: N('Elliott double combo (WXY)', 'إليوت المركبة الثنائية (WXY)'), ewTriple: N('Elliott triple combo (WXYXZ)', 'إليوت المركبة الثلاثية (WXYXZ)'),
    cyclicLines: N('Cyclic lines', 'خطوط دورية'), timeCycles: N('Time cycles', 'دورات زمنية'), sineLine: N('Sine line', 'خط جيبي'),
    long: N('Long position', 'مركز شراء'), short: N('Short position', 'مركز بيع'), forecast: N('Forecast', 'توقّع'), barsPattern: N('Bars pattern', 'نسخ نموذج الشموع'), ghostFeed: N('Ghost feed', 'شموع افتراضية'), projection: N('Projection', 'إسقاط'),
    anchoredVwap: N('Anchored VWAP', 'VWAP مثبّت'), fixedVP: N('Fixed range volume profile', 'بروفايل حجم لمدى محدد'), anchoredVP: N('Anchored volume profile', 'بروفايل حجم مثبّت'),
    priceRange: N('Price range', 'مدى السعر'), dateRange: N('Date range', 'مدى التاريخ'), datePriceRange: N('Date and price range', 'مدى السعر والتاريخ'), measure: N('Ruler (temporary)', 'المسطرة (مؤقت)'),
    brush: N('Brush', 'فرشاة'), highlighter: N('Highlighter', 'قلم تظليل'), arrowMarker: N('Arrow marker', 'علامة سهم'), arrowUp: N('Arrow mark up', 'سهم لأعلى'), arrowDown: N('Arrow mark down', 'سهم لأسفل'),
    rect: N('Rectangle', 'مستطيل'), rotatedRect: N('Rotated rectangle', 'مستطيل مائل'), path: N('Path', 'مسار'), circle: N('Circle', 'دائرة'), ellipse: N('Ellipse', 'قطع ناقص'), polyline: N('Polyline', 'خط متعدد'), triangle: N('Triangle', 'مثلث'), arc: N('Arc', 'قوس'), curve: N('Curve', 'منحنى'), doubleCurve: N('Double curve', 'منحنى مزدوج'),
    text: N('Text', 'نص'), note: N('Note', 'ملاحظة'), priceNote: N('Price note', 'ملاحظة سعر'), callout: N('Callout', 'تعليق مشار'), priceLabel: N('Price label', 'ملصق سعر'), signpost: N('Signpost', 'لافتة'), flag: N('Flag mark', 'علامة علم'), comment: N('Comment', 'تعليق'), pin: N('Pin', 'دبوس'),
  };
  const SEC = (en, ar) => ({ section: true, en, ar });
  const GROUPS = [
    { id: 'cursor', items: ['cursor', 'crosshair'] },
    { id: 'lines', items: [SEC('LINES', 'الخطوط'), 'trend', 'ray', 'infoLine', 'extended', 'trendAngle', 'hline', 'hray', 'vline', 'crossLine', SEC('CHANNELS', 'القنوات'), 'channel', 'regression', 'flatTop', 'disjoint', SEC('PITCHFORKS', 'الشوكات'), 'pitchfork', 'schiff', 'modSchiff', 'insidePitchfork', 'pitchfan'] },
    { id: 'fibgann', items: [SEC('FIBONACCI', 'فيبوناتشي'), 'fib', 'fibext', 'fibChannel', 'fibTimeZone', 'fibFan', 'fibTime', 'fibCircles', 'fibSpiral', 'fibArcs', 'fibWedge', 'pitchfan', SEC('GANN', 'جان'), 'gannBox', 'gannSquareFixed', 'gannSquare', 'gannFan'] },
    { id: 'patterns', items: [SEC('CHART PATTERNS', 'النماذج'), 'xabcd', 'cypher', 'hs', 'abcd', 'trianglePattern', 'threeDrives', SEC('ELLIOTT WAVES', 'موجات إليوت'), 'ewImpulse', 'ewCorrection', 'ewTriangle', 'ewDouble', 'ewTriple', SEC('CYCLES', 'الدورات'), 'cyclicLines', 'timeCycles', 'sineLine'] },
    { id: 'forecast', items: [SEC('FORECASTING', 'التوقعات'), 'long', 'short', 'forecast', 'barsPattern', 'ghostFeed', 'projection', SEC('VOLUME-BASED', 'تعتمد على الحجم'), 'anchoredVwap', 'fixedVP', 'anchoredVP', SEC('MEASURERS', 'أدوات القياس'), 'priceRange', 'dateRange', 'datePriceRange'] },
    { id: 'shapes', items: [SEC('BRUSHES', 'الفرش'), 'brush', 'highlighter', SEC('ARROWS', 'الأسهم'), 'arrowMarker', 'arrow', 'arrowUp', 'arrowDown', SEC('SHAPES', 'الأشكال'), 'rect', 'rotatedRect', 'path', 'circle', 'ellipse', 'polyline', 'triangle', 'arc', 'curve', 'doubleCurve'] },
    { id: 'text', items: [SEC('TEXT & NOTES', 'النصوص والملاحظات'), 'text', 'note', 'priceNote', 'callout', 'comment', 'priceLabel', 'signpost', 'flag', 'pin'] },
    { id: 'measure', items: ['measure'] },
  ];
  const iconEl = (id) => { const s = document.createElement('span'); s.className = 'tool-ic'; s.innerHTML = ICON[id] || ICON.dot; return s; };
  const nameOf = (id) => { const n = NAMES[id]; return n ? (TDS.i18n.lang === 'ar' ? n.ar : n.en) : id; };
  const count = Object.keys(NAMES).length;
  TDS.toolCatalog = { GROUPS, ICON, NAMES, iconEl, nameOf, count };
})();
