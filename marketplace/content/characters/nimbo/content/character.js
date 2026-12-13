// Nimbo: a little rain cloud cut out of paper, a hanging mobile of drops under it. Stop-motion at
// 12 frames a second: scissor-cut edges, layers casting small shadows, arms on brass split pins.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "c4", NS = "http://www.w3.org/2000/svg";
  const FPS = 12;
  const C = {
    cloud: "#fbf8f1", arm: "#e2e9f3", back: "#a9bed8", backDark: "#8aa3c4", drop: "#3d6dd0", dropLight: "#8db0f0",
    eye: "#22252e", cheek: "#f29886", sun: "#f6c445", sunDark: "#e5a52a", coral: "#ef7b5d",
    leaf: "#5aa55e", pot: "#8aa3c4", brass: "#d9a93a", thread: "#4a5163", tongue: "#f08a8a",
  };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const back = (k) => { const c = 1.5; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
  const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
  const TAU = Math.PI * 2;

  // Scissor-cut shapes: curves sampled into short straight cuts, each corner a little off.
  const cut = (pts, seed, wob = 0.35) => "M" + pts.map(([x, y], i) =>
    `${(x + (hash(seed + i * 1.7) - 0.5) * 2 * wob).toFixed(2)} ${(y + (hash(seed + i * 2.3 + 9) - 0.5) * 2 * wob).toFixed(2)}`).join(" L") + " Z";
  const oval = (cx, cy, rx, ry, n = 14, rot = 0) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, c = Math.cos(rot), s = Math.sin(rot), x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    return [cx + x * c - y * s, cy + x * s + y * c];
  });
  // A cumulus: the outline of a few overlapping puffs, seen from its middle, with a flat-ish belly.
  const cloudPts = (cx, cy, k, puffs, floor) => Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * TAU, dx = Math.cos(a), dy = Math.sin(a);
    let best = 0;
    for (const [px, py, r] of puffs) {
      const ox = cx - (cx + (px - 50) * k), oy = cy - (cy + (py - 52) * k), rr = r * k;
      const b = ox * dx + oy * dy, c = ox * ox + oy * oy - rr * rr, disc = b * b - c;
      if (disc >= 0) best = Math.max(best, -b + Math.sqrt(disc));
    }
    let x = cx + dx * best, y = cy + dy * best;
    if (y > floor) y = floor + (y - floor) * 0.25;
    return [x, y];
  });
  const PUFFS = [[50, 54, 17], [31, 60, 11.5], [69, 59, 12.5], [39, 46, 12], [59, 42, 14.5], [76, 52, 8]];
  const arc = (cx, cy, r0, r1, n = 16) => {
    const o = Array.from({ length: n + 1 }, (_, i) => { const a = Math.PI + (i / n) * Math.PI; return [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]; });
    const ii = Array.from({ length: n + 1 }, (_, i) => { const a = TAU - (i / n) * Math.PI; return [cx + Math.cos(a) * r0, cy + Math.sin(a) * r0]; });
    return [...o, ...ii];
  };
  const tear = (cx, cy, s) => [[0, -6], [1.6, -3.4], [3.2, -0.4], [3.4, 1.8], [2.4, 3.8], [0, 4.8], [-2.4, 3.8], [-3.4, 1.8], [-3.2, -0.4], [-1.6, -3.4]].map(([x, y]) => [cx + x * s, cy + y * s]);
  const piece = (_, d, fill, extra = "") => `<path d="${d}" fill="${fill}" ${extra}/>`;

  const markup = (u, sd) => {
    const P = `filter="url(#${u}p)"`;
    const rays = Array.from({ length: 9 }, (_, i) => { const a = (i / 9) * TAU; const c = [Math.cos(a), Math.sin(a)];
      return cut([[c[0] * 8.6 - c[1] * 2, c[1] * 8.6 + c[0] * 2], [c[0] * 13, c[1] * 13], [c[0] * 8.6 + c[1] * 2, c[1] * 8.6 - c[0] * 2]], sd + i * 5, 0.2); }).join(" ");
    return `
  <defs>
    <filter id="${u}p" x="-20%" y="-20%" width="140%" height="140%">
      <feTurbulence data-p="fib" type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="5" result="f"/>
      <feColorMatrix in="f" type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.25  0 0 0 0 0.3  0.16 0 0 0 -0.06" result="fa"/>
      <feComposite in="fa" in2="SourceAlpha" operator="in" result="fib"/>
      <feComposite in="fib" in2="SourceGraphic" operator="over" result="tex"/>
      <feDropShadow in="tex" dx="0.55" dy="0.95" stdDeviation="0.45" flood-color="#1c2333" flood-opacity="0.4"/>
    </filter>
    <filter id="${u}s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.3"/></filter>
  </defs>
  <ellipse data-p="shadow" cx="50" cy="97" rx="24" ry="2.4" fill="#1c2333" opacity="0.2" filter="url(#${u}s)"/>
  <g data-p="pot" style="display:none" ${P}>
    ${piece(u, cut([[42, 89], [58, 89], [56, 98], [44, 98]], sd + 40, 0.2), C.pot)}
    ${piece(u, cut([[41, 88], [59, 88], [59, 91], [41, 91]], sd + 41, 0.15), C.backDark)}
    <g data-p="sprout">
      ${piece(u, cut([[49.4, 89], [50.6, 89], [50.6, 80], [49.4, 80]], sd + 42, 0.1), C.leaf)}
      <g data-p="leafL">${piece(u, cut(oval(45.6, 79, 4.6, 2.2, 10, -0.4), sd + 43, 0.2), C.leaf)}</g>
      <g data-p="leafR">${piece(u, cut(oval(54.4, 77.6, 4.6, 2.2, 10, 0.4), sd + 44, 0.2), C.leaf)}</g>
    </g>
  </g>
  <g data-p="root">
    <g data-p="sun" style="display:none" ${P}>
      <path d="${rays}" fill="${C.sunDark}"/>
      ${piece(u, cut(oval(0, 0, 8.4, 8.4, 16), sd + 50, 0.25), C.sun)}
    </g>
    <g data-p="moon" style="display:none" ${P}>
      ${piece(u, cut([...oval(0, 0, 8, 8, 16).slice(4, 15), ...oval(3, -2.4, 6.4, 6.4, 16).slice(5, 14).reverse()], sd + 60, 0.2), C.sun)}
    </g>
    <g data-p="drops">${[0, 1, 2].map((i) => `<g data-p="drop${i}"><path data-p="thread${i}" d="" stroke="${C.thread}" stroke-width="0.5" fill="none"/><g data-p="dropB${i}" ${P}>${piece(u, cut(tear(0, 0, i === 1 ? 1.05 : 0.85), sd + 70 + i * 7, 0.12), C.drop)}${piece(u, cut(oval(-1, 0.4, 0.8, 1.6, 8), sd + 74 + i, 0.08), C.dropLight)}</g></g>`).join("")}</g>
    <g data-p="rain" style="display:none">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<g data-p="r${i}" ${P}>${piece(u, cut(tear(0, 0, 0.6), sd + 80 + i, 0.08), C.drop)}</g>`).join("")}</g>
    <g data-p="body">
      <g data-p="armL"><g ${P}>${piece(u, cut(oval(0, 4.4, 3, 4.6, 12), sd + 90, 0.2), C.arm)}${piece(u, cut(oval(0, 9.6, 4.2, 4, 12), sd + 92, 0.25), C.arm)}</g><circle cx="0" cy="0" r="1" fill="${C.brass}"/><circle cx="0" cy="0" r=".4" fill="#7a5a12"/></g>
      <g data-p="armR"><g ${P}>${piece(u, cut(oval(0, 4.4, 3, 4.6, 12), sd + 91, 0.2), C.arm)}${piece(u, cut(oval(0, 9.6, 4.2, 4, 12), sd + 93, 0.25), C.arm)}</g><circle cx="0" cy="0" r="1" fill="${C.brass}"/><circle cx="0" cy="0" r=".4" fill="#7a5a12"/></g>
      <g data-p="cloudB" ${P}>${piece(u, cut(cloudPts(46.5, 50.5, 1.06, PUFFS, 70), sd + 100, 0.3), C.back)}</g>
      <g data-p="cloudF" ${P}>${piece(u, cut(cloudPts(50.5, 54, 1, PUFFS, 70.5), sd + 200, 0.3), C.cloud)}</g>
      <g data-p="face">
        <g data-p="eyes" ${P}>
          <g data-p="eyeL">${piece(u, cut(oval(42, 55, 3.7, 4.6, 14), sd + 300, 0.15), C.eye)}${piece(u, cut(oval(43.2, 53.2, 1.35, 1.35, 8), sd + 301, 0.08), "#fff")}</g>
          <g data-p="eyeR">${piece(u, cut(oval(58, 55, 3.7, 4.6, 14), sd + 302, 0.15), C.eye)}${piece(u, cut(oval(59.2, 53.2, 1.35, 1.35, 8), sd + 303, 0.08), "#fff")}</g>
        </g>
        <g data-p="shut" style="display:none" ${P}>
          ${piece(u, cut([[38.2, 55.4], [42, 57.4], [45.8, 55.4], [45.8, 56.8], [42, 58.8], [38.2, 56.8]], sd + 310, 0.1), C.eye)}
          ${piece(u, cut([[54.2, 55.4], [58, 57.4], [61.8, 55.4], [61.8, 56.8], [58, 58.8], [54.2, 56.8]], sd + 311, 0.1), C.eye)}
        </g>
        <g data-p="happy" style="display:none" ${P}>
          ${piece(u, cut([[38, 57.2], [42, 52.6], [46, 57.2], [44.6, 57.6], [42, 54.6], [39.4, 57.6]], sd + 320, 0.1), C.eye)}
          ${piece(u, cut([[54, 57.2], [58, 52.6], [62, 57.2], [60.6, 57.6], [58, 54.6], [55.4, 57.6]], sd + 321, 0.1), C.eye)}
        </g>
        <g ${P}>
          ${piece(u, cut(oval(36.2, 61, 3.4, 2.1, 10), sd + 330, 0.15), C.cheek)}
          ${piece(u, cut(oval(63.8, 61, 3.4, 2.1, 10), sd + 331, 0.15), C.cheek)}
        </g>
        <g data-p="m0" ${P}>${piece(u, cut([[46.6, 61.2], [50, 63.2], [53.4, 61.2], [53.6, 62.2], [50, 64.4], [46.4, 62.2]], sd + 340, 0.08), C.eye)}</g>
        <g data-p="m1" style="display:none" ${P}>${piece(u, cut(oval(50, 62.6, 2, 2.2, 10), sd + 341, 0.1), C.eye)}</g>
        <g data-p="m2" style="display:none" ${P}>${piece(u, cut([[46, 61.2], [54, 61.2], [53, 64.6], [50, 66.2], [47, 64.6]], sd + 342, 0.12), C.eye)}${piece(u, cut(oval(50, 64.8, 2.2, 1.1, 8), sd + 343, 0.06), C.tongue)}</g>
        <g data-p="m3" style="display:none" ${P}>${piece(u, cut(oval(50, 62.8, 1.6, 0.9, 8), sd + 344, 0.06), C.eye)}</g>
      </g>
    </g>
    <g data-p="bow" style="display:none" ${P}>
      ${piece(u, cut(arc(50, 84, 15.6, 19.6), sd + 400, 0.15), C.coral)}
      ${piece(u, cut(arc(50, 84, 11.8, 15.6), sd + 401, 0.15), C.sun)}
      ${piece(u, cut(arc(50, 84, 8, 11.8), sd + 402, 0.15), C.drop)}
      ${piece(u, cut(oval(30.6, 84.6, 5.4, 3.4, 12), sd + 403, 0.25), C.cloud)}
      ${piece(u, cut(oval(69.4, 84.6, 5.4, 3.4, 12), sd + 404, 0.25), C.cloud)}
    </g>
    <g data-p="zz" style="display:none">${[0, 1, 2].map((i) => `<g data-p="z${i}" ${P}>${piece(u, cut([[-2.6, -2.6], [2.6, -2.6], [2.6, -1.4], [-0.6, 1.4], [2.6, 1.4], [2.6, 2.6], [-2.6, 2.6], [-2.6, 1.4], [0.6, -1.4], [-2.6, -1.4]], sd + 500 + i, 0.08), C.back)}</g>`).join("")}</g>
  </g>`;
  };

  const REST = {
    x: 0, y: 0, rot: 0, swing: 0, sx: 1, sy: 1, aL: 30, aR: -30, tilt: 0,
    open: 1, happy: 0, shut: 0, mouth: 0, sun: 0, moon: 0, bow: 0, rain: 0, pot: 0, zz: 0, drops: 1,
    dropSwing: 0, dropLen: 1, lookX: 0, lookY: 0, shadow: 1, puff: 0,
  };

  const pose = (state, t, s, seed) => {
    const p = { ...REST };
    const breath = Math.sin((t * TAU) / 3.4);
    p.y = -4 + Math.sin(t * 1.5) * 1.6; p.sy = 1 + 0.02 * breath; p.sx = 1 - 0.015 * breath;
    p.rot = Math.sin(t * 0.8) * 1.5; p.dropSwing = Math.sin(t * 1.5 - 0.8) * 7;
    p.aL = 28 + Math.sin(t * 1.2) * 6; p.aR = -28 - Math.sin(t * 1.2 + 0.5) * 6;
    if (state === "working") {
      p.y = -16 + Math.sin(t * 1.4) * 1; p.rain = 1; p.pot = 1; p.drops = 0; p.lookY = 0.9; p.lookX = 0;
      p.aL = 40 + Math.sin(t * 3) * 6; p.aR = -40 - Math.sin(t * 3 + 1) * 6; p.mouth = 0; p.sy = 1.03 + 0.03 * Math.sin(t * 3); p.shadow = 0.6;
    } else if (state === "request") {
      const wave = Math.sin(t * 7);
      p.y = -6 + Math.sin(t * 2) * 1.5; p.aR = -155 + wave * 22; p.aL = 30; p.sun = 1; p.rot = -4;
      p.mouth = 0.6; p.lookY = -0.3; p.sy = 1.05; p.dropSwing = Math.sin(t * 2.6) * 12;
    } else if (state === "done") {
      const hop = s < 1.2 ? bump(s / 0.55) : 0;
      p.y = -3 - 8 * hop; p.bow = 1; p.aL = 155; p.aR = -155; p.drops = 0;
      p.happy = s < 2.4 ? 1 : 0; p.open = s < 2.4 ? 0 : 1; p.mouth = s < 2.4 ? 0.8 : 0.1; p.rot = Math.sin(t * 1.2) * 2;
    } else if (state === "listening") {
      p.rot = -9 + Math.sin(t * 0.8); p.x = 1; p.aR = -120; p.aL = 24; p.open = 1.15; p.lookX = -0.25; p.lookY = -0.15; p.mouth = 0.3; p.puff = 1;
    } else if (state === "speaking") {
      const i = Math.floor(t * 6), f = (t * 6) % 1;
      const amp = hash(i + seed) < 0.22 ? 0 : 0.4 + 0.6 * hash(i * 3.9 + seed);
      p.mouth = bump(f) * amp; p.sy += p.mouth * 0.04; p.aR = -60 - Math.sin(t * 2.4) * 40; p.rot = Math.sin(t * 1.3) * 3;
    } else if (state === "asleep") {
      const b = Math.sin((t * TAU) / 5);
      p.y = 21 + b * 0.6; p.sy = 0.86 + 0.03 * b; p.sx = 1.08; p.rot = 0; p.moon = 1; p.zz = 1; p.drops = 0;
      p.open = 0; p.shut = 1; p.mouth = 0.35; p.aL = 8; p.aR = -8; p.shadow = 1.25;
    } else if (state === "walking") {
      p.y = -9 + Math.sin(t * TAU * 1.2) * 2.5; p.rot = 7 + Math.sin(t * TAU * 1.2) * 2; p.x = 0;
      p.dropSwing = -18 + Math.sin(t * TAU * 1.2 - 1) * 8; p.aL = 55; p.aR = -5; p.lookX = 0.5; p.mouth = 0.1; p.shadow = 0.8;
    } else if (state === "held") {
      p.y = -12; p.swing = Math.sin(t * 2.2) * 8; p.sx = 0.92; p.sy = 1.1;
      p.dropSwing = Math.sin(t * 7) * 30; p.aL = 120 + Math.sin(t * 9) * 25; p.aR = -120 - Math.sin(t * 9 + 1) * 25;
      p.open = 1.25; p.mouth = 0.75; p.lookY = 0.5; p.shadow = 0.5;
    } else {
      const g = (t + seed * 5) % 10, kind = Math.floor((t + seed * 5) / 10) % 3;
      if (kind === 0 && g < 1.8) { const k = bump(g / 1.8); p.sy += 0.07 * k; p.sx -= 0.04 * k; p.y -= 3 * k; }
      if (kind === 1 && g < 2.6) { p.lookX = Math.sin((g / 2.6) * TAU) * 0.8; }
      if (kind === 2 && g < 1.8) { const k = bump(g / 1.8); p.aR = -28 - 90 * k + Math.sin(g * 14) * 14 * k; }
    }
    return p;
  };

  registerCharacter({
    mount(host) {
      const u = `${SLOT}-${Math.random().toString(36).slice(2, 9)}`;
      const sd = Math.floor(Math.random() * 1000);
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("class", `${SLOT}-nimbo`);
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;display:block";
      svg.innerHTML = markup(u, sd);
      host.append(svg);
      const $ = (n) => svg.querySelector(`[data-p="${n}"]`);
      const el = Object.fromEntries(["root", "shadow", "pot", "sprout", "leafL", "leafR", "sun", "moon", "drops", "rain", "body", "armL", "armR", "cloudB", "cloudF",
        "face", "eyes", "eyeL", "eyeR", "shut", "happy", "m0", "m1", "m2", "m3", "bow", "zz", "z0", "z1", "z2", "fib"].map((n) => [n, $(n)]));
      const drops = [0, 1, 2].map((i) => ({ g: $(`drop${i}`), th: $(`thread${i}`), b: $(`dropB${i}`) }));
      const rain = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => $(`r${i}`));
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const seed = Math.random() * 100;
      const t0 = performance.now() - seed * 1000, born = performance.now();
      let state = "idle", since = born, from = null, blendAt = 0, lastFrame = -1;
      let dir = 1, dirFrom = 1, dirAt = -1e9, look = [0, 0], cur = { ...REST };
      let blinkAt = born + 900 + Math.random() * 3000, raf = 0;
      const show = (node, v) => { node.style.display = v > 0.02 ? "" : "none"; };
      const jit = (n, a) => (hash(n * 13.7 + seed) - 0.5) * 2 * a;

      const draw = (p, tt, fn, blink) => {
        const k = clamp((tt * 1000 - dirAt) / 250), d = dirFrom + (dir - dirFrom) * inOut(k);
        el.fib.setAttribute("seed", 5 + (fn % 3));
        const lift = -p.y;
        el.shadow.setAttribute("transform", `translate(50 97) scale(${p.shadow * clamp(1 - lift / 50, 0.4, 1.3)} 1) translate(-50 -97)`);
        el.shadow.setAttribute("opacity", 0.22 * clamp(1 - lift / 40, 0.35, 1));
        el.root.setAttribute("transform", `translate(${p.x + jit(fn, 0.25)} ${p.y + jit(fn + 0.5, 0.25)}) rotate(${p.swing} 50 30) translate(50 0) scale(${d} 1) translate(-50 0)`);
        el.body.setAttribute("transform", `rotate(${p.rot + jit(fn + 0.2, 0.5)} 50 60) translate(50 70) scale(${p.sx} ${p.sy}) translate(-50 -70)`);
        el.cloudB.setAttribute("transform", `translate(${jit(fn + 1, 0.3) - p.puff * 2} ${jit(fn + 2, 0.3) - p.puff})`);
        const lx = clamp(p.lookX + look[0], -1, 1), ly = clamp(p.lookY + look[1], -1, 1);
        el.face.setAttribute("transform", `translate(${lx * 2.4 + jit(fn + 3, 0.2)} ${ly * 1.6})`);
        const closed = blink < 0.5;
        const eyesOn = !closed && p.happy < 0.5 && p.shut < 0.5;
        el.eyes.style.display = eyesOn ? "" : "none";
        el.eyes.setAttribute("transform", `translate(${lx * 0.8} ${ly * 0.6}) translate(50 55) scale(1 ${p.open}) translate(-50 -55)`);
        el.shut.style.display = (closed && p.happy < 0.5) || (p.shut >= 0.5) ? "" : "none";
        el.happy.style.display = p.happy >= 0.5 ? "" : "none";
        const m = p.mouth, mi = p.shut >= 0.5 && m < 0.45 ? 3 : m < 0.2 ? 0 : m < 0.55 ? 1 : 2;
        [el.m0, el.m1, el.m2, el.m3].forEach((mm, i) => (mm.style.display = i === mi ? "" : "none"));
        el.armL.setAttribute("transform", `translate(${21 - 2 * (p.sx - 1) * 30} ${63 + (1 - p.sy) * 20}) rotate(${p.aL + jit(fn + 4, 2)})`);
        el.armR.setAttribute("transform", `translate(${79 + 2 * (p.sx - 1) * 30} ${63 + (1 - p.sy) * 20}) rotate(${p.aR + jit(fn + 5, 2)})`);
        show(el.drops, p.drops);
        drops.forEach(({ g, th, b }, i) => {
          const ax = 38 + i * 12, ay = 67 + (i === 1 ? 1.4 : 0), len = (i === 1 ? 14 : 9.5) * p.dropLen;
          const ang = (p.dropSwing * (1 + i * 0.15) + Math.sin(tt * 2 + i * 1.7) * 3) * Math.PI / 180;
          const ex = ax + Math.sin(ang) * len, ey = ay + Math.cos(ang) * len;
          th.setAttribute("d", `M${ax} ${ay} L${ex} ${ey}`);
          b.setAttribute("transform", `translate(${ex} ${ey + 4.6}) rotate(${-ang * 57})`);
          g.setAttribute("transform", `rotate(${p.rot} 50 60)`);
        });
        show(el.rain, p.rain);
        rain.forEach((r, i) => {
          const q = (tt * 1.7 + hash(i * 3.1)) % 1;
          r.setAttribute("transform", `translate(${37 + i * 3.7 + jit(i, 1)} ${69 + q * 19})`);
          r.setAttribute("opacity", q < 0.85 ? 1 : 0);
        });
        show(el.pot, p.pot);
        el.pot.setAttribute("transform", `translate(${p.x} 0)`);
        const grow = 0.85 + 0.15 * Math.sin(tt * 1.3);
        el.sprout.setAttribute("transform", `translate(50 89) scale(1 ${grow}) rotate(${Math.sin(tt * 2) * 4}) translate(-50 -89)`);
        el.leafL.setAttribute("transform", `rotate(${Math.sin(tt * 3) * 8} 49.6 80)`);
        el.leafR.setAttribute("transform", `rotate(${-Math.sin(tt * 3 + 1) * 8} 50.4 80)`);
        show(el.sun, p.sun);
        el.sun.setAttribute("transform", `translate(${75 + Math.sin(tt * 2) * 1} ${28 + Math.sin(tt * 3) * 1.5 + (1 - p.sun) * 10}) rotate(${tt * 30}) scale(${p.sun * 1.3})`);
        show(el.moon, p.moon);
        el.moon.setAttribute("transform", `translate(76 ${30 + Math.sin(tt * 1.2) * 1}) rotate(${-20 + Math.sin(tt * 1.2) * 8}) scale(${p.moon})`);
        show(el.bow, p.bow);
        el.bow.setAttribute("transform", `translate(50 84) scale(${p.bow}) rotate(${p.rot}) translate(-50 -84)`);
        show(el.zz, p.zz);
        [el.z0, el.z1, el.z2].forEach((z, i) => {
          const q = (tt / 4 + i / 3) % 1;
          z.setAttribute("transform", `translate(${60 + q * 10} ${24 - q * 18}) scale(${0.8 + q * 0.6})`);
          z.setAttribute("opacity", clamp(bump(q) * 1.6) * p.zz);
        });
      };

      const frame = (now) => {
        raf = requestAnimationFrame(frame);
        const fn = Math.floor((now - t0) / (1000 / FPS));
        if (fn === lastFrame) return;
        lastFrame = fn;
        const t = fn / FPS, s = (now - since) / 1000;
        let p = pose(state, t, s, seed);
        if (from) {
          const k = clamp((now - blendAt) / 420), e = back(k), q = {};
          const soft = new Set(["open", "happy", "shut", "zz", "mouth", "rain", "pot", "drops", "moon"]);
          for (const key in p) q[key] = soft.has(key) ? (k < 0.5 ? from[key] : p[key]) : from[key] + (p[key] - from[key]) * e;
          const a = bump(clamp(k / 0.35)); q.sy -= 0.07 * a; q.sx += 0.05 * a;
          p = q; if (k >= 1) from = null;
        }
        cur = p;
        if (now > blinkAt + 170) blinkAt = now + 1700 + Math.random() * 4300;
        const blink = now >= blinkAt && now <= blinkAt + 170 ? 0 : 1;
        draw(p, (now - t0) / 1000, fn, blink);
      };
      const still = () => { cur = pose(state, 1.25, 2.7, 0); draw(cur, 1.25, 0, 1); };
      if (reduce) still(); else raf = requestAnimationFrame(frame);

      return {
        set(next) {
          next = ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"].includes(next) ? next : "idle";
          if (next === state) return;
          if (performance.now() - born > 120) { from = { ...cur }; blendAt = performance.now(); }
          state = next; since = performance.now();
          if (reduce) still();
        },
        face(direction) {
          const next = direction < 0 ? -1 : 1;
          if (next === dir) return;
          dirFrom = dir; dir = next; dirAt = reduce ? -1e9 : performance.now() - t0;
          if (reduce) still();
        },
        look(x, y) { look = [clamp(+x || 0, -1, 1), clamp(+y || 0, -1, 1)]; if (reduce) still(); },
        destroy() { cancelAnimationFrame(raf); svg.remove(); },
      };
    },
  });
})();
