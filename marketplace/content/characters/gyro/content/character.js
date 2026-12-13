(() => {
  // Gyro: a unicycle robot. A tall pill balancing on one wheel, never quite still,
  // always correcting. Flat shapes; everything it says is in its eyes and its balance.
  const NS = "http://www.w3.org/2000/svg";
  const C = {
    body: "#FF6B3D",
    shade: "#E4502A",
    sheen: "#FFA27A",
    rim: "#C8401D",
    ink: "#25253A",
    steel: "#4A4A66",
    tread: "#3A3A54",
    white: "#FFFFFF",
    pupil: "#1A1A2B",
    accent: "#1FC2AE",
    call: "#FFC233",
    cream: "#FFF0E2",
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
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const noise = (t, s) =>
    Math.sin(t * 1.31 + s) * 0.5 + Math.sin(t * 2.17 + s * 1.7) * 0.3 + Math.sin(t * 3.73 + s * 2.3) * 0.2;
  const spring = (x = 0) => ({ x, v: 0 });
  const pull = (s, target, k, d, dt) => {
    s.v += (k * (target - s.x) - d * s.v) * dt;
    s.x += s.v * dt;
  };

  // Two-bone arm reaching for a point; the elbow bends away from the body.
  const reach = (sx, sy, tx, ty, side) => {
    const L1 = 12.5, L2 = 11.5;
    let dx = tx - sx, dy = ty - sy;
    let d = Math.hypot(dx, dy);
    const max = L1 + L2 - 0.2;
    if (d > max) { dx *= max / d; dy *= max / d; d = max; }
    d = Math.max(d, 3);
    const base = Math.atan2(dy, dx);
    const a = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const ang = base + side * a;
    const ex = sx + Math.cos(ang) * L1, ey = sy + Math.sin(ang) * L1;
    return { ex, ey, hx: sx + dx, hy: sy + dy };
  };

  registerCharacter({
    mount(host) {
      const id = `b1g${++uid}`;
      const seed = Math.random() * 100;
      const svg = el("svg", { viewBox: "0 0 100 100", width: "100%", height: "100%", "aria-hidden": "true" });
      svg.style.cssText = "position:absolute;inset:0;overflow:visible;display:block";
      const defs = el("defs", {}, svg);
      const bodyPath = "M28 36 a22 22 0 0 1 44 0 v16 a22 22 0 0 1 -44 0 z";
      const clipBody = el("clipPath", { id: `${id}-body` }, defs);
      el("path", { d: bodyPath }, clipBody);
      for (const i of [0, 1]) {
        const clip = el("clipPath", { id: `${id}-eye${i}` }, defs);
        el("ellipse", { cx: i ? 59.6 : 40.4, cy: 38, rx: 7.6, ry: 9.6 }, clip);
        const wide = el("clipPath", { id: `${id}-lid${i}` }, defs);
        el("ellipse", { cx: i ? 59.6 : 40.4, cy: 38, rx: 8.4, ry: 10.4 }, wide);
      }

      const shadow = el("ellipse", { cx: 50, cy: 98.6, rx: 17, ry: 2.2, fill: "#000", opacity: 0.16 }, svg);
      const root = el("g", {}, svg);
      const tilt = el("g", {}, root);
      el("rect", { x: 46, y: 68, width: 8, height: 21, rx: 3, fill: C.ink }, tilt);
      const squash = el("g", {}, tilt);
      // Body: a pill in two flat tones, a sheen and a thin darker rim.
      el("path", { d: bodyPath, fill: C.body }, squash);
      const inside = el("g", { "clip-path": `url(#${id}-body)` }, squash);
      el("circle", { cx: 92, cy: 74, r: 38, fill: C.shade }, inside);
      el("rect", { x: 33, y: 22, width: 5.4, height: 15, rx: 2.7, fill: C.sheen, transform: "rotate(-14 35 30)" }, inside);
      el("circle", { cx: 37.2, cy: 41.5, r: 2, fill: C.sheen }, inside);
      el("path", { d: bodyPath, fill: "none", stroke: C.rim, "stroke-width": 1.1, opacity: 0.55 }, squash);
      // Antenna with a ball that lags behind every move.
      const antenna = el("g", {}, squash);
      el("path", { d: "M50 15 L50 5.5", stroke: C.ink, "stroke-width": 1.9, "stroke-linecap": "round" }, antenna);
      const halo = el("circle", { cx: 50, cy: 4, r: 4, fill: "none", stroke: C.call, "stroke-width": 1.2, opacity: 0 }, antenna);
      const bulb = el("circle", { cx: 50, cy: 4, r: 3.7, fill: C.accent }, antenna);
      const glint = el("circle", { cx: 48.8, cy: 2.8, r: 1.1, fill: C.white, opacity: 0.8 }, antenna);
      // Eyes: white, pupil with two glints, top lid and cheek lid clipped to the white.
      const eyes = [0, 1].map((i) => {
        const cx = i ? 59.6 : 40.4;
        const g = el("g", {}, squash);
        const white = el("ellipse", { cx, cy: 38, rx: 7.6, ry: 9.6, fill: C.white }, g);
        const inner = el("g", { "clip-path": `url(#${id}-eye${i})` }, g);
        const pupil = el("g", {}, inner);
        el("circle", { cx, cy: 38, r: 5, fill: C.pupil }, pupil);
        el("circle", { cx: cx - 1.8, cy: 35.7, r: 1.8, fill: C.white }, pupil);
        el("circle", { cx: cx + 1.7, cy: 40.2, r: 0.8, fill: C.white, opacity: 0.8 }, pupil);
        const cover = el("g", { "clip-path": `url(#${id}-lid${i})` }, g);
        const lid = el("rect", { x: cx - 10, y: 18, width: 20, height: 10, fill: C.body }, cover);
        const lidEdge = el("rect", { x: cx - 8, y: 27, width: 16, height: 1.3, fill: C.rim, opacity: 0.7 }, cover);
        const cheek = el("ellipse", { cx, cy: 61.5, rx: 11, ry: 10, fill: C.body }, cover);
        return { cx, white, pupil, lid, lidEdge, cheek, g };
      });
      // Sleeping eyes: two soft arcs.
      const shut = el("g", { opacity: 0 }, squash);
      for (const cx of [40.4, 59.6]) el("path", { d: `M${cx - 5.6} 38.5 Q${cx} 43.4 ${cx + 5.6} 38.5`, stroke: C.ink, "stroke-width": 1.9, fill: "none", "stroke-linecap": "round" }, shut);
      // Happy eyes: two upturned arcs.
      const glad = el("g", { opacity: 0 }, squash);
      for (const cx of [40.4, 59.6]) el("path", { d: `M${cx - 6} 41 Q${cx} 31.5 ${cx + 6} 41`, stroke: C.ink, "stroke-width": 2.6, fill: "none", "stroke-linecap": "round" }, glad);
      const mouth = el("path", { d: "", fill: C.ink }, squash);
      // Arms.
      const arms = [-1, 1].map((side) => {
        const g = el("g", {}, squash);
        const line = el("path", { d: "", stroke: C.ink, "stroke-width": 3.2, "stroke-linecap": "round", "stroke-linejoin": "round", fill: "none" }, g);
        const hand = el("circle", { r: 2.7, fill: C.ink }, g);
        return { side, line, hand, x: spring(50 + side * 22), y: spring(66) };
      });
      // What it holds: the juggled shapes and the finished star.
      const toys = el("g", {}, tilt);
      const toy = [
        el("circle", { r: 4.2, fill: C.accent, stroke: C.ink, "stroke-width": 0.9 }, toys),
        el("rect", { x: -3.7, y: -3.7, width: 7.4, height: 7.4, rx: 1.3, fill: C.call, stroke: C.ink, "stroke-width": 0.9 }, toys),
        el("path", { d: "M0 -5 L4.7 3.4 L-4.7 3.4 Z", fill: C.cream, stroke: C.ink, "stroke-width": 0.9, "stroke-linejoin": "round" }, toys),
      ];
      const star = el("path", { d: "M0 -6 L1.8 -1.9 L6.2 -1.6 L2.8 1.3 L3.8 5.6 L0 3.3 L-3.8 5.6 L-2.8 1.3 L-6.2 -1.6 L-1.8 -1.9 Z", fill: C.call, stroke: C.rim, "stroke-width": 0.8, "stroke-linejoin": "round" }, tilt);
      const sparks = el("g", {}, tilt);
      const spark = [0, 1, 2].map(() => el("path", { d: "M0 -1.8 V1.8 M-1.8 0 H1.8", stroke: C.call, "stroke-width": 1, "stroke-linecap": "round" }, sparks));
      // Wheel in front of the fork.
      const wheel = el("g", {}, root);
      el("circle", { cx: 0, cy: 0, r: 11.4, fill: C.ink }, wheel);
      const spin = el("g", {}, wheel);
      for (let k = 0; k < 8; k++) el("rect", { x: -1.1, y: -11.2, width: 2.2, height: 2.6, rx: 0.8, fill: C.tread, transform: `rotate(${k * 45})` }, spin);
      el("circle", { r: 6.6, fill: C.steel }, spin);
      for (let k = 0; k < 3; k++) el("rect", { x: -0.9, y: -6, width: 1.8, height: 4, rx: 0.9, fill: C.ink, transform: `rotate(${k * 120})` }, spin);
      el("circle", { r: 2.3, fill: C.ink }, spin);
      el("circle", { cx: -3.2, cy: -3.6, r: 1.1, fill: C.white, opacity: 0.35 }, wheel);
      // Kickstand: only for sleeping, it leans on it.
      const stand = el("path", { d: "M53 84 L66.5 98.6 H71", stroke: C.ink, "stroke-width": 2.8, "stroke-linecap": "round", "stroke-linejoin": "round", fill: "none" }, root);
      // Zs for sleep.
      const zs = [0, 1, 2].map(() => el("path", { d: "M-2.2 -2 H2.2 L-2.2 2.2 H2.2", stroke: C.accent, "stroke-width": 1.2, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0 }, svg));
      host.append(svg);

      // Motion state.
      let state = "idle";
      let since = 0;
      let dir = 1;
      let lookX = 0, lookY = 0;
      const tiltS = spring(0), stretch = spring(1), raise = spring(0), ant = spring(0);
      const eyeX = spring(0), eyeY = spring(0), lidS = spring(0.12), happyS = spring(0), mouthS = spring(0);
      const glow = spring(0), sleepS = spring(0), swing = spring(0), starS = spring(0), toysS = spring(0), wobbleAmp = spring(1);
      let wheelAngle = 0, roll = 0;
      let nextBlink = 1 + Math.random() * 3, blinkAt = -10, doubleBlink = false;
      let nextFidget = 4 + Math.random() * 5, fidget = null, fidgetAt = 0;
      let clock = 0, last = 0, frame = 0;
      const still = reduced();

      const pose = (t) => {
        // Targets for one moment of one state.
        const s = state, u = t - since;
        const p = {
          tilt: 0, stretch: 1, raise: 0, lid: 0.12, happy: 0, mouth: 0, smile: 0, glow: 0, sleep: 0,
          lx: lookX, ly: lookY, hands: [[26, 72], [74, 72]], speed: 0, needle: -50, star: 0, toys: 0, wobble: 1, swing: 0,
        };
        const n = noise(t * 0.9, seed);
        if (s === "idle") {
          p.hands = [[26 + n, 72], [74 + n, 72.5]];
          p.needle = -60 + n * 8;
          if (fidget) {
            const f = (t - fidgetAt) / fidget.len;
            if (f >= 1) fidget = null;
            else if (fidget.kind === "look") { p.lx = Math.sin(f * Math.PI * 2) * 0.9; p.ly = -0.2; }
            else if (fidget.kind === "scoot") { p.tilt = Math.sin(f * Math.PI * 2) * 7; p.speed = Math.sin(f * Math.PI * 2) * 9; }
            else if (fidget.kind === "stretch") { const e = Math.sin(f * Math.PI); p.stretch = 1 + e * 0.07; p.hands = [[20, 40 + (1 - e) * 26], [80, 40 + (1 - e) * 26]]; p.lid = 0.35 * e; }
          }
        } else if (s === "working") {
          p.lid = 0.34; p.toys = 1; p.wobble = 0.55; p.needle = 40 + Math.sin(t * 9) * 12; p.mouth = 0;
          p.hands = [[21, 58], [79, 58]];
        } else if (s === "request") {
          const calm = u > 8 ? 1 : 0; // after a while: still visible, no longer insistent
          const wave = calm ? (u % 4 < 1.6 ? Math.sin((u % 4) * Math.PI * 2.5) : 0) : Math.sin(u * 7.5);
          p.stretch = 1.05; p.lid = 0; p.glow = 1; p.ly = -0.35; p.lx = 0; p.tilt = -4 * dir;
          p.hands = [[25, 68], [50 + dir * (28 + wave * 4), 14 + Math.abs(wave) * 2]];
          if (dir < 0) p.hands = [[50 - 28 - wave * 4, 14 + Math.abs(wave) * 2], [75, 68]];
          p.mouth = 0.35; p.needle = 0; p.wobble = 0.5;
        } else if (s === "done") {
          const hop = u < 0.9 ? Math.sin(clamp(u / 0.9, 0, 1) * Math.PI) : 0;
          p.raise = -hop * 6; p.happy = 1; p.lid = 0; p.smile = 1; p.star = 1; p.tilt = 6 * dir; p.needle = 60;
          p.hands = dir > 0 ? [[30, 64], [80, 36]] : [[20, 36], [70, 64]];
          p.wobble = 0.6;
        } else if (s === "listening") {
          p.tilt = -7 * dir; p.lid = 0; p.lx = 0; p.ly = 0.05; p.stretch = 1.02; p.wobble = 0.35;
          p.hands = [[29, 74], [71, 74]]; p.needle = -10;
        } else if (s === "speaking") {
          p.lid = 0.08; p.lx = 0; p.ly = 0;
          const syll = Math.max(0, Math.sin(t * 13.5) * 0.6 + Math.sin(t * 7.1 + 1) * 0.5);
          p.mouth = syll; p.stretch = 1 + syll * 0.025; p.needle = -20 + syll * 40;
          p.hands = [[19 + Math.sin(t * 3.1) * 2.5, 60 - Math.max(0, Math.sin(t * 2.3)) * 9], [78, 70 + Math.sin(t * 2.7) * 2]];
        } else if (s === "asleep") {
          const breath = Math.sin(t * 1.6);
          p.sleep = 1; p.lid = 1; p.tilt = 13; p.stretch = 0.975 + breath * 0.012; p.wobble = 0;
          p.hands = [[29, 72], [71, 73]]; p.needle = -80;
        } else if (s === "walking") {
          p.tilt = 9 * dir; p.speed = 26 * dir; p.wobble = 0.45; p.lx = 0.45 * dir;
          p.raise = -Math.abs(Math.sin(t * 9)) * 0.8;
          p.hands = [[22 - dir * 3, 63 + Math.sin(t * 9) * 1.5], [78 - dir * 3, 63 - Math.sin(t * 9) * 1.5]];
          p.needle = 20 * dir;
        } else if (s === "held") {
          p.raise = -7; p.swing = Math.sin(u * 3.2) * 9 * Math.exp(-u * 0.25) + Math.sin(u * 1.4) * 2;
          p.lid = 0; p.speed = 40; p.mouth = 0.5; p.wobble = 0;
          p.hands = [[19 + Math.sin(t * 11) * 3, 34 + Math.cos(t * 13) * 3], [81 + Math.sin(t * 12) * 3, 34 + Math.cos(t * 10) * 3]];
          p.ly = -0.2; p.needle = 80;
        }
        return p;
      };

      const draw = (dt) => {
        const t = clock;
        const p = pose(t);
        const k = still ? 1 : 0;
        const go = (s, target, stiff, damp) => (k ? ((s.x = target), (s.v = 0)) : pull(s, target, stiff, damp, dt));
        // Balance: a little noise the wheel keeps correcting.
        go(wobbleAmp, p.wobble, 30, 10);
        const wob = still ? 0 : noise(t * 1.7, seed + 3) * 2.6 * wobbleAmp.x;
        go(tiltS, p.tilt + wob, 55, 7.5);
        go(stretch, p.stretch, 160, 11);
        go(raise, p.raise, 90, 10);
        go(swing, p.swing, 60, 6);
        go(lidS, p.lid, 120, 18);
        go(happyS, p.happy, 70, 12);
        go(mouthS, p.mouth, 260, 22);
        go(glow, p.glow, 40, 10);
        go(sleepS, p.sleep, 34, 11);
        go(starS, p.star, 60, 9);
        go(toysS, p.toys, 60, 12);
        go(eyeX, p.lx, 140, 18);
        go(eyeY, p.ly, 140, 18);
        // The antenna lags behind the body's swing and settles.
        go(ant, -tiltS.v * 0.09 - (raise.v * 0.12) + sleepS.x * 28, 70, 4.5);
        roll += (p.speed + tiltS.x * 0.9) * dt;
        wheelAngle = roll * 12;

        const tl = tiltS.x, sy = stretch.x, sx = 1 / Math.sqrt(sy);
        root.setAttribute("transform", `translate(0 ${raise.x.toFixed(2)}) rotate(${swing.x.toFixed(2)} 50 4)`);
        tilt.setAttribute("transform", `rotate(${tl.toFixed(2)} 50 88)`);
        squash.setAttribute("transform", `translate(50 74) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(-50 -74)`);
        wheel.setAttribute("transform", `translate(50 88)`);
        spin.setAttribute("transform", `rotate(${wheelAngle.toFixed(1)})`);
        const lift = -raise.x;
        shadow.setAttribute("rx", (17 - lift * 0.6).toFixed(2));
        shadow.setAttribute("opacity", (0.16 - lift * 0.008).toFixed(3));
        stand.setAttribute("opacity", ease(sleepS.x * 1.4 - 0.2).toFixed(2));
        antenna.setAttribute("transform", `rotate(${ant.x.toFixed(2)} 50 15)`);

        // Antenna bulb: teal at rest, a slow warm beacon when it needs the person.
        const g = glow.x, u = t - since;
        const calm = state === "request" && u > 8;
        const pulse = 0.5 + 0.5 * Math.sin(u * (calm ? 2.2 : 4.5));
        bulb.setAttribute("fill", g > 0.5 ? C.call : C.accent);
        bulb.setAttribute("r", (3.7 + g * pulse * 0.7).toFixed(2));
        halo.setAttribute("r", (4 + ((u * (calm ? 0.5 : 0.9)) % 1) * 6).toFixed(2));
        halo.setAttribute("opacity", (g * (1 - ((u * (calm ? 0.5 : 0.9)) % 1)) * (calm ? 0.5 : 0.9)).toFixed(2));
        bulb.setAttribute("opacity", (1 - sleepS.x * 0.55).toFixed(2));
        glint.setAttribute("opacity", (0.8 - sleepS.x * 0.6).toFixed(2));

        // Blinks at uneven intervals, sometimes twice.
        if (!still && t > nextBlink) {
          blinkAt = t;
          doubleBlink = Math.random() < 0.22;
          nextBlink = t + 1.6 + Math.random() * 4.2 + (doubleBlink ? 0.35 : 0);
        }
        let blink = 0;
        const bt = t - blinkAt;
        if (bt < 0.16) blink = Math.sin((bt / 0.16) * Math.PI);
        else if (doubleBlink && bt > 0.26 && bt < 0.42) blink = Math.sin(((bt - 0.26) / 0.16) * Math.PI);
        const lid = clamp(Math.max(lidS.x, blink), 0, 1);
        const happy = clamp(happyS.x, 0, 1);
        const sleepy = clamp(sleepS.x, 0, 1);
        eyes.forEach((e) => {
          const px = eyeX.x * 2.7, py = eyeY.x * 3.3;
          e.pupil.setAttribute("transform", `translate(${px.toFixed(2)} ${py.toFixed(2)})`);
          const top = 28.4 - 10 + lid * 19.6; // lid bottom edge from above the eye down to its bottom
          e.lid.setAttribute("y", (top - 10).toFixed(2));
          e.lidEdge.setAttribute("y", (top - 1).toFixed(2));
          e.lidEdge.setAttribute("opacity", (lid > 0.05 && lid < 0.97 ? 0.7 : 0).toFixed(2));
          e.cheek.setAttribute("cy", "61.5");
          e.g.setAttribute("opacity", (1 - Math.max(ease(sleepy * 1.6 - 0.3), ease(happy * 2 - 0.5))).toFixed(2));
        });
        shut.setAttribute("opacity", ease(sleepy * 1.6 - 0.3).toFixed(2));
        glad.setAttribute("opacity", ease(happy * 2 - 0.5).toFixed(2));

        // Mouth: hidden at rest; a smile when happy, an oval when speaking or surprised.
        const m = clamp(mouthS.x, 0, 1);
        if (happy > 0.4) mouth.setAttribute("d", "M45.2 51.4 Q50 56.6 54.8 51.4 Q50 53.6 45.2 51.4 Z");
        else if (m > 0.04) {
          const w = 2.4 + m * 1.4, h = 0.8 + m * 3;
          mouth.setAttribute("d", `M${50 - w} 52.6 a${w} ${h} 0 1 0 ${w * 2} 0 a${w} ${h} 0 1 0 ${-w * 2} 0 Z`);
        } else mouth.setAttribute("d", "");

        // Arms: hands chase their targets on springs, so gestures overshoot and settle.
        let targets = p.hands;
        if (toysS.x > 0.02 && state === "working") {
          // Cascade: three shapes, each crossing from hand to hand.
          const T = 1.5, h = 50;
          const hands = [[22, 58], [78, 58]];
          const tops = [];
          toy.forEach((node, i) => {
            const ph = ((t / T + i / 3) % 1 + 1) % 1;
            const half = ph < 0.5 ? 0 : 1;
            const q = (ph % 0.5) * 2;
            const from = hands[half], to = hands[1 - half];
            const x = lerp(from[0] + (half ? 3 : -3), to[0] + (half ? -3 : 3), q);
            const y = from[1] - 4 - h * 4 * q * (1 - q);
            tops.push([x, y, q]);
            node.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(q * 360 * (half ? -1 : 1)).toFixed(0)})`);
          });
          // Hands dip as they catch and pop as they throw.
          const dip = (side) => {
            let d = 0;
            tops.forEach(([, , q], i) => {
              const ph = ((t / T + i / 3) % 1 + 1) % 1;
              const arriving = (ph < 0.5 ? 1 : 0) === side ? 0 : 1;
              if (arriving && q > 0.85) d = Math.max(d, (q - 0.85) / 0.15);
            });
            return d;
          };
          targets = [[21, 59 + dip(1) * 5], [79, 59 + dip(0) * 5]];
          // Eyes follow the highest shape.
          const high = tops.reduce((a, b) => (b[1] < a[1] ? b : a));
          eyeX.x = lerp(eyeX.x, clamp((high[0] - 50) / 24, -1, 1), 0.25);
          eyeY.x = lerp(eyeY.x, clamp((high[1] - 36) / 20, -1, 0.6), 0.25);
          toys.setAttribute("opacity", ease(toysS.x).toFixed(2));
        } else toys.setAttribute("opacity", "0");

        arms.forEach((a, i) => {
          const [tx, ty] = targets[i];
          go(a.x, tx, 170, 14);
          go(a.y, ty, 170, 14);
          const sx0 = 50 + a.side * 19.2, sy0 = 51;
          const r = reach(sx0, sy0, a.x.x, a.y.x, a.side);
          a.line.setAttribute("d", `M${sx0} ${sy0} L${r.ex.toFixed(2)} ${r.ey.toFixed(2)} L${r.hx.toFixed(2)} ${r.hy.toFixed(2)}`);
          a.hand.setAttribute("cx", r.hx.toFixed(2));
          a.hand.setAttribute("cy", r.hy.toFixed(2));
          a.r = r;
        });

        // The star it hands over, held in the raised hand.
        const st = clamp(starS.x, 0, 1.2);
        const hold = arms[dir > 0 ? 1 : 0].r;
        const sxp = hold.hx + dir * 2, syp = hold.hy - 6;
        star.setAttribute("transform", `translate(${sxp.toFixed(2)} ${syp.toFixed(2)}) scale(${st.toFixed(3)}) rotate(${(Math.sin(t * 2) * 8).toFixed(1)})`);
        star.setAttribute("opacity", st > 0.02 ? "1" : "0");
        const su = state === "done" ? t - since : 99;
        spark.forEach((node, i) => {
          const a = i * 2.1 + 0.6, f = ((su * 0.7 + i * 0.33) % 1);
          const shown = state === "done" ? (su < 1.6 ? 1 : 0.55) : 0;
          node.setAttribute("transform", `translate(${(sxp + Math.cos(a) * (7 + f * 6)).toFixed(2)} ${(syp + Math.sin(a) * (7 + f * 6)).toFixed(2)}) scale(${(1 - f).toFixed(2)})`);
          node.setAttribute("opacity", (shown * (1 - f)).toFixed(2));
        });

        // Sleep: Zs drift up from the head.
        zs.forEach((z, i) => {
          if (sleepy < 0.5) return z.setAttribute("opacity", "0");
          const f = ((t * 0.28 + i / 3) % 1);
          z.setAttribute("transform", `translate(${(66 + f * 12 + Math.sin(f * 6 + i) * 2).toFixed(2)} ${(30 - f * 26).toFixed(2)}) scale(${(0.6 + f * 0.7).toFixed(2)})`);
          z.setAttribute("opacity", (Math.sin(f * Math.PI) * (still ? (i === 1 ? 1 : 0) : 1)).toFixed(2));
        });

        // Idle fidgets, now and then.
        if (!still && state === "idle" && !fidget && t > nextFidget) {
          const kinds = ["look", "scoot", "stretch", "look"];
          fidget = { kind: kinds[Math.floor(Math.random() * kinds.length)], len: 2.2 + Math.random() };
          fidgetAt = t;
          nextFidget = t + 6 + Math.random() * 7;
        }
      };

      const tick = (now) => {
        if (!last) last = now;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        // Sub-steps keep the springs steady at low frame rates.
        const n = Math.ceil(dt / 0.012) || 1;
        for (let i = 0; i < n; i++) { clock += 0; draw(dt / n); }
        frame = requestAnimationFrame(tick);
      };

      const settle = () => {
        // Reduced motion: one clear pose per state.
        clock = state === "working" ? since + 0.55 : since + 2.5;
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
          // Anticipation: a dip before the new pose springs up.
          if (!still) {
            if (s === "request" || s === "done") stretch.v -= 2.2;
            if (s === "held") stretch.v += 2;
            if (s === "walking") tiltS.v -= 40 * dir;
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
          lookX = clamp(+x || 0, -1, 1);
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
