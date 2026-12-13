(() => {
  // Snap: a desk stapler that came alive. Long, low, all jaw. It chomps when it works,
  // rears up with its mouth open when it needs you, and hops like a frog.
  const NS = "http://www.w3.org/2000/svg";
  const C = {
    body: "#FFC52E",
    shade: "#EDA313",
    sheen: "#FFE48F",
    rim: "#B97A06",
    base: "#2C2E45",
    baseLight: "#43466A",
    steel: "#D5DAE4",
    steelDark: "#9AA1B4",
    mouth: "#3A2232",
    tongue: "#FF7C8C",
    white: "#FFFFFF",
    pupil: "#1C1B2B",
    paper: "#FFFFFF",
    line: "#B9C4D6",
    accent: "#5B8CFF",
  };
  let uid = 0;
  const reduced = () =>
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const el = (tag, attrs, parent) => {
    const node = document.createElementNS(NS, tag);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    if (parent) parent.append(node);
    return node;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const noise = (t, s) =>
    Math.sin(t * 1.31 + s) * 0.5 + Math.sin(t * 2.17 + s * 1.7) * 0.3 + Math.sin(t * 3.73 + s * 2.3) * 0.2;
  const spring = (x = 0) => ({ x, v: 0 });
  const pull = (s, target, k, d, dt) => {
    s.v += (k * (target - s.x) - d * s.v) * dt;
    s.x += s.v * dt;
  };
  const HX = 18, HY = 80; // the hinge
  const rot = (x, y, deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [HX + (x - HX) * c - (y - HY) * s, HY + (x - HX) * s + (y - HY) * c];
  };

  registerCharacter({
    mount(host) {
      const id = `b2s${++uid}`;
      const seed = Math.random() * 100;
      const svg = el("svg", { viewBox: "0 0 100 100", width: "100%", height: "100%", "aria-hidden": "true" });
      svg.style.cssText = "position:absolute;inset:0;overflow:visible;display:block";
      const defs = el("defs", {}, svg);
      const jawPath = "M13 79 C12 66 17 57 30 52 C46 46 58 32 75 31 C89 30 96 41 96 57 C96 71 94 79 89 81 L22 81 C17 81 13 81 13 79 Z";
      el("path", { d: jawPath }, el("clipPath", { id: `${id}-jaw` }, defs));
      const eyeAt = [[66.5, 49.5, 7.8, 9.6], [83.5, 48.5, 7.1, 8.9]];
      eyeAt.forEach(([cx, cy, rx, ry], i) => {
        el("ellipse", { cx, cy, rx, ry }, el("clipPath", { id: `${id}-eye${i}` }, defs));
        el("ellipse", { cx, cy, rx: rx + 0.8, ry: ry + 0.8 }, el("clipPath", { id: `${id}-lid${i}` }, defs));
      });

      const shadow = el("ellipse", { cx: 50, cy: 98.8, rx: 40, ry: 2.2, fill: "#000", opacity: 0.16 }, svg);
      const flip = el("g", {}, svg);
      const hop = el("g", {}, flip);
      const squash = el("g", {}, hop);
      const rear = el("g", {}, squash);
      // Feet, base, anvil.
      const feet = [24, 78].map((x) => el("ellipse", { cx: x, cy: 97.4, rx: 5.4, ry: 2.6, fill: C.base }, rear));
      el("path", { d: "M11 87 C11 84.5 13 83 16 83 L86 83 C90 83 93 85 93 88 L93 92 C93 95 91 96.5 88 96.5 L16 96.5 C13 96.5 11 95 11 92 Z", fill: C.base }, rear);
      el("rect", { x: 14, y: 90.5, width: 75, height: 2, rx: 1, fill: C.baseLight }, rear);
      const anvil = el("rect", { x: 63, y: 82, width: 24, height: 2.6, rx: 1.2, fill: C.steel }, rear);
      // Inside of the mouth, seen only when the jaw opens.
      const inside = el("path", { d: "", fill: C.mouth }, rear);
      const tongue = el("ellipse", { cx: 66, cy: 83.2, rx: 13, ry: 2.6, fill: C.tongue }, rear);
      // What it holds in its mouth: the sheets it staples and the packet it delivers.
      const sheets = el("g", {}, rear);
      const stack = [0, 1, 2].map((i) =>
        el("rect", { x: 66 + i * 1.2, y: 80.2 - i * 1.25, width: 30, height: 1.3, rx: 0.6, fill: C.paper, stroke: C.line, "stroke-width": 0.5 }, sheets),
      );
      // Upper jaw: the head.
      const jaw = el("g", {}, rear);
      el("path", { d: jawPath, fill: C.body }, jaw);
      const clipped = el("g", { "clip-path": `url(#${id}-jaw)` }, jaw);
      el("path", { d: "M0 67 C30 76 70 76 100 63 L100 100 L0 100 Z", fill: C.shade }, clipped);
      el("path", { d: "M21 60 C30 53 44 48 54 39", stroke: C.sheen, "stroke-width": 3.8, "stroke-linecap": "round", fill: "none" }, clipped);
      el("circle", { cx: 60, cy: 35.2, r: 1.9, fill: C.sheen }, clipped);
      el("path", { d: jawPath, fill: "none", stroke: C.rim, "stroke-width": 1, opacity: 0.5 }, jaw);
      el("rect", { x: 26, y: 79.2, width: 62, height: 2.4, rx: 1.2, fill: C.steel }, jaw);
      el("rect", { x: 26, y: 80.8, width: 62, height: 0.8, rx: 0.4, fill: C.steelDark }, jaw);
      // Packet it hands over, clipped in its teeth.
      const packet = el("g", { opacity: 0 }, jaw);
      el("path", { d: "M0 0 L17 -3 L20 15 L3 18 Z", fill: C.paper, stroke: C.line, "stroke-width": 0.8, "stroke-linejoin": "round", transform: "translate(1.5 1.5)" }, packet);
      el("path", { d: "M0 0 L17 -3 L20 15 L3 18 Z", fill: C.paper, stroke: C.line, "stroke-width": 0.8, "stroke-linejoin": "round" }, packet);
      for (let k = 0; k < 3; k++) el("path", { d: `M${4 + k * 0.5} ${4.5 + k * 3.6} L${15 + k * 0.5} ${2.6 + k * 3.6}`, stroke: C.line, "stroke-width": 0.9, "stroke-linecap": "round" }, packet);
      el("path", { d: "M2.2 1.6 L6 0.9", stroke: C.steelDark, "stroke-width": 1.2, "stroke-linecap": "round" }, packet);
      // Eyes.
      const eyes = eyeAt.map(([cx, cy, rx, ry], i) => {
        const g = el("g", {}, jaw);
        el("ellipse", { cx, cy, rx, ry, fill: C.white }, g);
        const inner = el("g", { "clip-path": `url(#${id}-eye${i})` }, g);
        const pupil = el("g", {}, inner);
        el("circle", { cx, cy, r: rx * 0.68, fill: C.pupil }, pupil);
        el("circle", { cx: cx - rx * 0.25, cy: cy - ry * 0.3, r: rx * 0.25, fill: C.white }, pupil);
        el("circle", { cx: cx + rx * 0.24, cy: cy + ry * 0.24, r: rx * 0.11, fill: C.white, opacity: 0.8 }, pupil);
        const cover = el("g", { "clip-path": `url(#${id}-lid${i})` }, g);
        const lid = el("rect", { x: cx - rx - 2, y: cy - ry - 12, width: rx * 2 + 4, height: 12, fill: C.body }, cover);
        const edge = el("rect", { x: cx - rx - 1, y: cy - ry - 1, width: rx * 2 + 2, height: 1.2, fill: C.rim, opacity: 0 }, cover);
        return { cx, cy, rx, ry, g, pupil, lid, edge };
      });
      const shut = el("g", { opacity: 0 }, jaw);
      const glad = el("g", { opacity: 0 }, jaw);
      eyeAt.forEach(([cx, cy, rx]) => {
        el("path", { d: `M${cx - rx * 0.8} ${cy + 0.5} Q${cx} ${cy + 5} ${cx + rx * 0.8} ${cy + 0.5}`, stroke: C.pupil, "stroke-width": 2, fill: "none", "stroke-linecap": "round" }, shut);
        el("path", { d: `M${cx - rx * 0.85} ${cy + 3} Q${cx} ${cy - 6} ${cx + rx * 0.85} ${cy + 3}`, stroke: C.pupil, "stroke-width": 2.6, fill: "none", "stroke-linecap": "round" }, glad);
      });
      // Hinge on top of everything.
      el("circle", { cx: HX, cy: HY + 2, r: 6.8, fill: C.base }, rear);
      el("circle", { cx: HX, cy: HY + 2, r: 2.4, fill: C.steel }, rear);
      // Staple flash and sleep.
      const flash = el("g", { opacity: 0 }, rear);
      for (let k = 0; k < 4; k++) el("path", { d: "M0 -3 V-6.5", stroke: C.accent, "stroke-width": 1.4, "stroke-linecap": "round", transform: `rotate(${-70 + k * 46})` }, flash);
      const zs = [0, 1, 2].map(() => el("path", { d: "M-2.2 -2 H2.2 L-2.2 2.2 H2.2", stroke: C.accent, "stroke-width": 1.2, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0 }, svg));
      host.append(svg);

      let state = "idle", since = 0, dir = 1, lookX = 0, lookY = 0;
      const jawS = spring(2), tiltS = spring(0), sq = spring(1), lift = spring(0), lidS = spring(0.1);
      const happyS = spring(0), sleepS = spring(0), eyeX = spring(0), eyeY = spring(0), packS = spring(0), stackS = spring(0);
      let nextBlink = 1 + Math.random() * 3, blinkAt = -10, twice = false;
      let nextFidget = 3 + Math.random() * 5, fidget = null, fidgetAt = 0;
      let clock = 0, last = 0, frame = 0;
      const still = reduced();

      // A bite: anticipation up, slam down, hold, release. u in [0,1).
      const bite = (u) => {
        if (u < 0.35) return 6 + 22 * ease(u / 0.35);
        if (u < 0.45) return 28 - 29 * ((u - 0.35) / 0.1);
        if (u < 0.62) return -1;
        return 6 * ease((u - 0.62) / 0.38);
      };

      const pose = (t) => {
        const u = t - since, s = state;
        const p = { jaw: 3 + noise(t * 0.7, seed) * 1.2, tilt: 0, sq: 1, lift: 0, lid: 0.1, happy: 0, sleep: 0, lx: lookX + 0.35, ly: lookY, pack: 0, stack: 0, flash: 0 };
        if (s === "idle") {
          if (fidget) {
            const f = (t - fidgetAt) / fidget.len;
            if (f >= 1) fidget = null;
            else if (fidget.kind === "clack") { const q = (f * 2) % 1; p.jaw = q < 0.5 ? 14 * Math.sin(q * 2 * Math.PI) : 0; }
            else if (fidget.kind === "yawn") { const e = Math.sin(f * Math.PI); p.jaw = 3 + e * 30; p.lid = 0.1 + e * 0.7; p.tilt = -e * 5; }
            else if (fidget.kind === "look") { p.lx = Math.sin(f * Math.PI * 2) * 1; p.ly = -0.3 * Math.sin(f * Math.PI); }
          }
        } else if (s === "working") {
          const T = 1.05, q = (u / T) % 1;
          p.jaw = bite(q); p.lid = 0.42; p.stack = 1; p.lx = 0.9; p.ly = 0.6;
          p.sq = q > 0.38 && q < 0.6 ? 0.93 : 1;
          p.tilt = q < 0.35 ? -3 * ease(q / 0.35) : 0;
          p.flash = q > 0.4 && q < 0.62 ? 1 - (q - 0.4) / 0.22 : 0;
        } else if (s === "request") {
          const calm = u > 8;
          const beat = calm ? (u % 5 < 0.8 ? Math.abs(Math.sin((u % 5) * Math.PI * 2.5)) : 0) : Math.abs(Math.sin(u * 5.2));
          p.jaw = 26 + beat * 6; p.tilt = -13; p.lift = -beat * 3; p.lid = 0; p.lx = 0.1; p.ly = -0.75;
        } else if (s === "done") {
          const hopUp = u < 0.8 ? Math.sin((u / 0.8) * Math.PI) : 0;
          p.jaw = 7; p.tilt = -9; p.lift = -hopUp * 7; p.happy = 1; p.pack = 1; p.lid = 0;
        } else if (s === "listening") {
          p.jaw = 1.5; p.tilt = -9 + Math.sin(t * 0.9) * 0.8; p.lid = 0; p.lx = -0.15; p.ly = -0.1; p.sq = 1.07; p.lift = -2;
        } else if (s === "speaking") {
          const syl = Math.max(0, Math.sin(t * 12.5) * 0.65 + Math.sin(t * 6.7 + 1) * 0.45);
          p.jaw = 2 + syl * 15; p.lid = 0.05; p.lx = 0.2; p.ly = -0.2; p.tilt = -2 - syl * 1.5;
        } else if (s === "asleep") {
          p.jaw = 0.4 + (Math.sin(t * 1.5) + 1) * 0.6; p.sq = 0.95; p.sleep = 1; p.lid = 1; p.tilt = 1.5;
        } else if (s === "walking") {
          const T = 0.72, q = (u / T) % 1;
          // crouch, leap, land
          if (q < 0.18) { p.sq = 1 - 0.12 * Math.sin((q / 0.18) * Math.PI * 0.5); }
          else if (q < 0.78) { const a = (q - 0.18) / 0.6; p.lift = -16 * Math.sin(a * Math.PI); p.sq = 1.06 - 0.06 * a; p.jaw = 9 * Math.sin(a * Math.PI); p.tilt = -8 * Math.cos(a * Math.PI); }
          else { p.sq = 1 - 0.1 * Math.sin(((q - 0.78) / 0.22) * Math.PI); }
          p.lx = 0.8; p.ly = 0;
        } else if (s === "held") {
          p.jaw = 32 + Math.sin(u * 3) * 4; p.lift = -10; p.tilt = Math.sin(u * 2.6) * 10 * Math.exp(-u * 0.3) + 4; p.lid = 0; p.lx = 0; p.ly = 0; p.sq = 1.04;
        }
        return p;
      };

      const draw = (dt) => {
        const t = clock, p = pose(t), k = still;
        const go = (s, target, stiff, damp) => (k ? ((s.x = target), (s.v = 0)) : pull(s, target, stiff, damp, dt));
        const snappy = state === "working" || state === "speaking";
        go(jawS, p.jaw, snappy ? 900 : 180, snappy ? 38 : 13);
        go(tiltS, p.tilt, 90, 9);
        go(sq, p.sq, state === "walking" ? 600 : 200, state === "walking" ? 30 : 12);
        go(lift, p.lift, state === "walking" ? 900 : 120, state === "walking" ? 45 : 12);
        go(lidS, p.lid, 120, 18);
        go(happyS, p.happy, 70, 12);
        go(sleepS, p.sleep, 34, 11);
        go(eyeX, p.lx, 140, 18);
        go(eyeY, p.ly, 140, 18);
        go(packS, p.pack, 60, 10);
        go(stackS, p.stack, 60, 12);

        const j = Math.max(-1, jawS.x);
        flip.setAttribute("transform", dir < 0 ? "translate(100 0) scale(-1 1)" : "");
        hop.setAttribute("transform", `translate(0 ${lift.x.toFixed(2)})`);
        const sy = sq.x, sx = 1 / Math.sqrt(sy);
        squash.setAttribute("transform", `translate(50 99) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(-50 -99)`);
        // Rearing up pivots on the back foot.
        rear.setAttribute("transform", `rotate(${tiltS.x.toFixed(2)} 20 99)`);
        jaw.setAttribute("transform", `rotate(${(-j).toFixed(2)} ${HX} ${HY})`);
        const up = -lift.x;
        shadow.setAttribute("rx", (40 - up * 0.9).toFixed(2));
        shadow.setAttribute("opacity", (0.16 - up * 0.005).toFixed(3));
        feet.forEach((f) => f.setAttribute("ry", (2.6 + (up > 3 ? 0.4 : 0)).toFixed(2)));

        // The open mouth: dark wedge between base and jaw, tongue inside.
        const [fx, fy] = rot(88, 81, -j);
        const [mx, my] = rot(60, 81, -j);
        inside.setAttribute("d", j > 0.5 ? `M${HX} ${HY + 2} L${mx.toFixed(2)} ${my.toFixed(2)} L${fx.toFixed(2)} ${fy.toFixed(2)} L89 83.5 L${HX + 4} 83.5 Z` : "");
        tongue.setAttribute("opacity", j > 5 ? "1" : "0");
        tongue.setAttribute("ry", clamp(1.6 + j * 0.08, 1.6, 3.4).toFixed(2));
        anvil.setAttribute("opacity", j > 0.5 ? "1" : "0");

        // Sheets slide in to be stapled; the packet shows in done.
        const st = clamp(stackS.x, 0, 1);
        sheets.setAttribute("opacity", ease(st * 1.5).toFixed(2));
        sheets.setAttribute("transform", `translate(${((1 - st) * 14).toFixed(2)} 0)`);
        stack.forEach((r, i) => r.setAttribute("y", (80.6 - i * 1.25 + (j < 1 ? 0.5 : 0)).toFixed(2)));
        const pk = clamp(packS.x, 0, 1.2);
        packet.setAttribute("opacity", pk > 0.02 ? "1" : "0");
        packet.setAttribute("transform", `translate(89 ${(73 + (1 - pk) * 4).toFixed(2)}) rotate(${(-8 + Math.sin(t * 2.4) * 4).toFixed(1)}) scale(${pk.toFixed(3)})`);
        flash.setAttribute("opacity", p.flash.toFixed(2));
        flash.setAttribute("transform", `translate(93 78) scale(${(0.8 + (1 - p.flash) * 0.5).toFixed(2)})`);

        // Eyes.
        if (!still && t > nextBlink) {
          blinkAt = t;
          twice = Math.random() < 0.22;
          nextBlink = t + 1.7 + Math.random() * 4.3 + (twice ? 0.35 : 0);
        }
        const bt = t - blinkAt;
        let blink = bt < 0.15 ? Math.sin((bt / 0.15) * Math.PI) : twice && bt > 0.25 && bt < 0.4 ? Math.sin(((bt - 0.25) / 0.15) * Math.PI) : 0;
        const lid = clamp(Math.max(lidS.x, blink), 0, 1);
        const happy = clamp(happyS.x, 0, 1), sleepy = clamp(sleepS.x, 0, 1);
        const hide = Math.max(ease(sleepy * 1.6 - 0.3), ease(happy * 2 - 0.5));
        eyes.forEach((e) => {
          e.pupil.setAttribute("transform", `translate(${(eyeX.x * e.rx * 0.4).toFixed(2)} ${(eyeY.x * e.ry * 0.38).toFixed(2)})`);
          const bottom = e.cy - e.ry - 0.8 + lid * (e.ry * 2 + 1.6);
          e.lid.setAttribute("y", (bottom - 12).toFixed(2));
          e.edge.setAttribute("y", (bottom - 1).toFixed(2));
          e.edge.setAttribute("opacity", lid > 0.06 && lid < 0.95 ? "0.7" : "0");
          e.g.setAttribute("opacity", (1 - hide).toFixed(2));
        });
        shut.setAttribute("opacity", ease(sleepy * 1.6 - 0.3).toFixed(2));
        glad.setAttribute("opacity", ease(happy * 2 - 0.5).toFixed(2));

        zs.forEach((z, i) => {
          if (sleepy < 0.5) return z.setAttribute("opacity", "0");
          const f = (t * 0.28 + i / 3) % 1;
          const x = 86 + f * 8 + Math.sin(f * 6 + i) * 2;
          z.setAttribute("transform", `translate(${(dir < 0 ? 100 - x : x).toFixed(2)} ${(30 - f * 24).toFixed(2)}) scale(${(0.7 + f * 0.7).toFixed(2)})`);
          z.setAttribute("opacity", (Math.sin(f * Math.PI) * (still ? (i === 1 ? 1 : 0) : 1)).toFixed(2));
        });

        if (!still && state === "idle" && !fidget && t > nextFidget) {
          const kinds = ["clack", "look", "yawn", "look", "clack"];
          fidget = { kind: kinds[Math.floor(Math.random() * kinds.length)], len: 1.6 + Math.random() * 1.2 };
          fidgetAt = t;
          nextFidget = t + 5 + Math.random() * 7;
        }
      };

      const tick = (now) => {
        if (!last) last = now;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const n = Math.ceil(dt / 0.008) || 1;
        for (let i = 0; i < n; i++) { clock += dt / n; draw(dt / n); }
        frame = requestAnimationFrame(tick);
      };
      const settle = () => {
        clock = state === "working" ? since + 0.4 : state === "walking" ? since + 0.45 : since + 2.5;
        draw(1 / 60);
      };
      if (still) settle();
      else {
        clock = Math.random() * 10;
        frame = requestAnimationFrame(tick);
      }

      return {
        set(next) {
          const known = ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"];
          const s = known.includes(next) ? next : "idle";
          if (s === state && since) return;
          if (!still) {
            if (s === "request" || s === "done") { sq.v -= 2.5; jawS.v -= 60; }
            if (s === "held") sq.v += 2;
          }
          state = s;
          since = clock;
          if (s !== "idle") fidget = null;
          if (still) settle();
        },
        face(direction) {
          dir = direction < 0 ? -1 : 1;
          if (still) settle();
        },
        look(x, y) {
          lookX = clamp(+x || 0, -1, 1) * dir;
          lookY = clamp(+y || 0, -1, 1);
          if (still) settle();
        },
        destroy() {
          cancelAnimationFrame(frame);
          svg.remove();
        },
      };
    },
  });
})();
