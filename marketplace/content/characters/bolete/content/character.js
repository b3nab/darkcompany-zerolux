// Bolete: a shy, bookish toadstool with a hat far too big for him. Ink and flat colour, like a
// picture book: a living line (heavier on the shadow side, boiling a little from frame to frame).
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "c1", NS = "http://www.w3.org/2000/svg";
  const C = {
    ink: "#2b2030", cap: "#d9573b", capShade: "#b23d2b", capLight: "#f07c58", spot: "#fbf0d9",
    stem: "#f5e4c3", stemShade: "#dcc297", gill: "#e6c995", cheek: "#ef8f80", mouth: "#8a2f35",
    leaf: "#5c9a5a", book: "#3e7a6a", page: "#fffaf0", gold: "#e3a93b",
  };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const back = (k) => { const c = 1.6; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
  const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
  const TAU = Math.PI * 2;

  // Every shape twice: an ink copy nudged down-right behind it (the line gets heavier on the
  // shadow side), then the shape itself with a thin ink stroke.
  const inked = (d, fill, w = 1.25, shift = 0.75) =>
    `<path d="${d}" fill="${C.ink}" transform="translate(${shift} ${shift * 1.1})"/>` +
    `<path d="${d}" fill="${fill}" stroke="${C.ink}" stroke-width="${w}" stroke-linejoin="round"/>`;
  const flat = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
  const line = (d, w = 1) => `<path d="${d}" fill="none" stroke="${C.ink}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const zPath = "M-2 -2 h4 l-4 4 h4";

  const CAP = "M9 56 C5 44 14 24 34 18 C48 13 66 14 78 22 C90 30 96 43 92 54 C93.5 57.5 90 59.5 87 57 C74 60 62 58 50 59 C36 60 22 63 9 56 Z";
  const markup = (u) => `
  <defs>
    <filter id="${u}b" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="1" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="1.5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
  <ellipse data-p="shadow" cx="50" cy="98" rx="22" ry="2.4" fill="${C.ink}" opacity="0.16"/>
  <g filter="url(#${u}b)">
   <g data-p="root">
    <g data-p="footL">${inked("M39.5 96.5 C39 93 43 92.4 46 93.5 C49 94.5 49 98 45 98.3 C42 98.5 40 98.2 39.5 96.5 Z", C.stemShade, 1.1, 0.5)}</g>
    <g data-p="footR">${inked("M60.5 96.5 C61 93 57 92.4 54 93.5 C51 94.5 51 98 55 98.3 C58 98.5 60 98.2 60.5 96.5 Z", C.stemShade, 1.1, 0.5)}</g>
    <g data-p="stem">
      ${inked("M36 96 C30.5 86 33 70 38.6 60.6 L61.4 60.6 C67 70 69.5 86 64 96 C57 98.8 43 98.8 36 96 Z", C.stem)}
      ${flat("M61 61.4 C66.2 70 68.6 85 63.4 95.2 C61 96.6 59 97.2 57 97.5 C61.6 87 61.6 74 57.8 61.4 Z", C.stemShade)}
      ${inked("M34.4 81 C43 84.4 57 84.4 65.6 81 L67.2 86 q-2.7 2.1 -5.4 .4 q-2.8 2.1 -5.6 .3 q-2.8 2.1 -5.6 .2 q-2.8 2.1 -5.6 .1 q-2.7 1.9 -5.6 -.6 Z", C.page, 1.1, 0.5)}
      ${line("M38.6 84.8 q1 1.3 2.4 1.2 M44.4 85.5 q1 1.3 2.4 1.1 M50.2 85.7 q1 1.3 2.4 1.1 M56 85.5 q1 1.2 2.4 1", 0.6)}
    </g>
    <g data-p="face">
      <ellipse cx="50" cy="63.2" rx="12" ry="2.4" fill="${C.stemShade}" opacity="0.9"/>
      <g data-p="eyes">
        <g data-p="eyeL"><ellipse cx="44" cy="69.6" rx="3.6" ry="4.7" fill="${C.ink}"/><circle data-p="glintL" cx="45.2" cy="67.7" r="1.35" fill="#fff"/></g>
        <g data-p="eyeR"><ellipse cx="56" cy="69.6" rx="3.6" ry="4.7" fill="${C.ink}"/><circle data-p="glintR" cx="57.2" cy="67.7" r="1.35" fill="#fff"/></g>
      </g>
      <g data-p="happy" opacity="0">${line("M40.6 71 Q44 66.4 47.4 71 M52.6 71 Q56 66.4 59.4 71", 1.4)}</g>
      <g data-p="shut" opacity="0">${line("M40.6 70 Q44 72.6 47.4 70 M52.6 70 Q56 72.6 59.4 70", 1.3)}</g>
      <ellipse cx="38.8" cy="75.4" rx="2.7" ry="1.6" fill="${C.cheek}"/>
      <ellipse cx="61.2" cy="75.4" rx="2.7" ry="1.6" fill="${C.cheek}"/>
      <path data-p="mouth" d="" fill="${C.mouth}" stroke="${C.ink}" stroke-width="1" stroke-linejoin="round"/>
    </g>
    <g data-p="armL"><path data-p="armLp" d="" fill="none" stroke="${C.ink}" stroke-width="1.5" stroke-linecap="round"/>
      <g data-p="handL">${inked("M-2.3 0 a2.3 2.3 0 1 0 4.6 0 a2.3 2.3 0 1 0 -4.6 0", C.stem, 1.1, 0.45)}</g></g>
    <g data-p="book" style="display:none">
      ${inked("M37 80.5 L50 83 L63 80.5 L63.6 92.6 L50 95.2 L36.4 92.6 Z", C.book)}
      ${inked("M38.6 81 L50 83.3 L50 93.4 L38.4 91.2 Z", C.page, 0.9, 0.3)}
      ${inked("M61.4 81 L50 83.3 L50 93.4 L61.6 91.2 Z", C.page, 0.9, 0.3)}
      ${line("M40.4 84 L48 85.4 M40.4 86.6 L48 88 M40.4 89.2 L46 90.2 M52 85.4 L59.6 84 M52 88 L59.6 86.6", 0.55)}
      <g data-p="flip">${inked("M50 83.3 L61.4 81 L61.6 91.2 L50 93.4 Z", C.page, 0.9, 0.2)}</g>
    </g>
    <g data-p="scroll" style="display:none">
      ${inked("M58 79 L74 77.4 L74.8 85 L58.8 86.6 Z", C.spot, 1.1, 0.5)}
      ${inked("M56.4 78.6 a2.2 4.2 -6 1 0 4.4 -.4 a2.2 4.2 -6 1 0 -4.4 .4", C.spot, 1, 0.4)}
      ${inked("M72.4 77 a2.2 4.2 -6 1 0 4.4 -.4 a2.2 4.2 -6 1 0 -4.4 .4", C.spot, 1, 0.4)}
      ${inked("M65 77.9 l2.4 -.3 l.8 8 l-2.4 .3 Z", C.cap, 0.8, 0.3)}
      ${line("M61.6 80.6 L70.6 79.7 M61.8 83 L68 82.4", 0.5)}
    </g>
    <g data-p="armR"><path data-p="armRp" d="" fill="none" stroke="${C.ink}" stroke-width="1.5" stroke-linecap="round"/>
      <g data-p="handR">${inked("M-2.3 0 a2.3 2.3 0 1 0 4.6 0 a2.3 2.3 0 1 0 -4.6 0", C.stem, 1.1, 0.45)}</g></g>
    <g data-p="cap">
      ${inked("M13 56.6 C25 62.4 40 61.6 50 61 C62 60.4 76 61.8 86.6 57 C80 64.6 64 66 50 66 C34 66 20 64 13 56.6 Z", C.gill, 1.1, 0.5)}
      ${line("M22 61 L30 63.6 M33 62 L38 64.8 M45 62.4 L47 65.4 M55 62.4 L53.6 65.4 M66 62 L61.4 64.8 M77 60.6 L70 63.6", 0.55)}
      ${inked(CAP, C.cap, 1.4, 0.9)}
      ${flat("M91.2 54.4 C95 43 89.4 30.6 78 22.6 C85 33 86 45 80.4 56.6 C84 57 87.6 56.2 91.2 54.4 Z", C.capShade)}
      ${flat("M17 40 C20 29 30 21 42 18.6 C33 23.4 25.6 30 21.6 40.4 C20 41.8 17.6 41.8 17 40 Z", C.capLight)}
      ${inked("M24 31 C25 27 31 26 33 29 C35 32 31 35.4 27.6 35 C25 34.6 23.4 33 24 31 Z", C.spot, 0.9, 0.35)}
      ${inked("M47 22 C48 19.6 54 19.4 55.2 21.6 C56.2 23.8 52.6 25.6 50 25.4 C47.6 25.2 46.4 23.6 47 22 Z", C.spot, 0.9, 0.35)}
      ${inked("M67 29 C68 26.8 72.6 27 73.2 29.2 C73.6 31.2 70.6 32.6 68.6 32.2 C67 31.8 66.6 30.4 67 29 Z", C.spot, 0.9, 0.35)}
      ${inked("M40 40 C41 37.4 47 37 48.2 39.6 C49.2 42 45.6 44 42.8 43.6 C40.6 43.2 39.4 41.6 40 40 Z", C.spot, 0.9, 0.35)}
      ${inked("M60 44 C60.8 42.2 64.6 42 65.2 43.8 C65.8 45.6 63.2 47 61.4 46.6 C60 46.2 59.6 45.2 60 44 Z", C.spot, 0.9, 0.35)}
      ${inked("M80 41 C80.6 39.6 83.4 39.6 83.8 41 C84.2 42.4 82.4 43.4 81 43.2 C80 43 79.6 42 80 41 Z", C.spot, 0.8, 0.3)}
      ${inked("M17 50 C17.6 48.6 20.6 48.4 21 50 C21.4 51.4 19.4 52.4 18.2 52.2 C17.2 52 16.6 51 17 50 Z", C.spot, 0.8, 0.3)}
      ${line("M84 30 q2.4 3.4 3.4 7.6 M87.6 42 q.6 2.6 .2 5", 0.7)}
      <g data-p="sprig">
        ${line("M58.6 16 C58 12.6 59.4 9.6 62.4 8", 1.1)}
        ${inked("M62 8.6 C63.6 4.6 68.4 3.6 71 5 C69.4 8.8 65.4 10.4 62 8.6 Z", C.leaf, 1, 0.4)}
        ${inked("M59.6 12 C56.6 9.4 53 10 51.6 11.8 C54.2 14.4 57.8 14.2 59.6 12 Z", C.leaf, 1, 0.4)}
      </g>
    </g>
    <g data-p="zz" style="display:none">
      ${[0, 1, 2].map((i) => `<g data-p="z${i}"><path d="${zPath}" fill="none" stroke="#fffaf0" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>${line(zPath, 1.3)}</g>`).join("")}
    </g>
   </g>
  </g>`;

  const REST = {
    x: 0, y: 0, rot: 0, swing: 0, sx: 1, sy: 1, capY: 0, capRot: 0, sprig: 0,
    lx: 32.6, ly: 88, rx: 67.4, ry: 88, fLx: 0, fLy: 0, fRx: 0, fRy: 0,
    open: 1, happy: 0, shut: 0, mouth: 0, smile: 1, book: 0, scroll: 0, zz: 0, lookX: 0, lookY: 0, shadow: 1,
  };

  // The pose of each state at time t (seconds, never repeats exactly) and s seconds into the state.
  const pose = (state, t, s, seed) => {
    const p = { ...REST };
    const breath = Math.sin((t * TAU) / 3.3);
    p.sy = 1 + 0.016 * breath; p.sx = 1 - 0.01 * breath;
    p.capY = -0.7 * Math.sin((t * TAU) / 3.3 - 0.7);
    p.capRot = Math.sin(t * 0.83) * 1.1;
    p.sprig = Math.sin(t * 1.7) * 6;
    p.lx += Math.sin(t * 1.1) * 0.5; p.rx -= Math.sin(t * 1.1 + 1) * 0.5;
    if (state === "working") {
      p.book = 1; p.lx = 36.8; p.ly = 87.4; p.rx = 63.2; p.ry = 87.4;
      p.capY += 2; p.capRot = 3 + Math.sin(t * 0.7) * 1.5; p.rot = 2;
      const read = (t * 0.55) % 1;
      p.lookX = -0.8 + 1.6 * clamp(read / 0.85); p.lookY = 0.7;
      p.mouth = 0; p.smile = 0.2;
    } else if (state === "request") {
      const doff = bump(((s + 0.4) % 2.9) / 0.9);
      p.capY = -13 - 3.4 * doff; p.capRot = -15 - 5 * doff;
      p.rx = 83 + doff; p.ry = 42 - 3 * doff; p.lx = 36.4; p.ly = 84;
      p.rot = -3; p.sy = 1.03 + 0.02 * doff; p.sprig = -10 - 14 * doff;
      p.lookX = 0.1; p.lookY = -0.35; p.mouth = 0.35; p.smile = 1;
    } else if (state === "done") {
      const hop = s < 1.3 ? bump(s / 0.6) : 0;
      p.y = -7 * hop; p.sy += s < 0.2 ? -0.08 * bump(s / 0.2) : 0;
      p.scroll = 1; p.lx = 55.4; p.ly = 85; p.rx = 77.6; p.ry = 81.4;
      p.happy = s < 2.2 ? 1 : 0; p.open = s < 2.2 ? 0 : 1;
      p.mouth = s < 2.2 ? 0.55 : 0.15; p.smile = 1; p.capRot += hop * -6 + 2;
      p.rot = -2 + Math.sin(t * 1.3) * 1.2; p.lookY = -0.2;
    } else if (state === "listening") {
      const nod = bump(((s + 1) % 3.1) / 0.7);
      p.rot = 9; p.capRot = 13 + 4 * nod; p.capY -= 1 + nod; p.x = 2;
      p.rx = 69; p.ry = 71; p.lx = 34; p.ly = 87;
      p.open = 1.12; p.lookX = 0.35; p.lookY = -0.15; p.mouth = 0.12; p.smile = 0.4;
    } else if (state === "speaking") {
      const i = Math.floor(t * 6.5), f = (t * 6.5) % 1;
      const amp = hash(i + seed) < 0.22 ? 0 : 0.45 + 0.55 * hash(i * 3.1 + seed);
      const beat = bump(f) * amp;
      p.mouth = beat; p.smile = 0.6; p.y = -beat * 0.8; p.rot = Math.sin(t * 1.3) * 2;
      const gest = Math.sin(t * 2.1) * 0.5 + 0.5;
      p.rx = 71 + gest * 4; p.ry = 78 - gest * 8 - beat * 2; p.lx = 33; p.ly = 86; p.capY -= beat * 1.1; p.capRot += beat * 1.5;
      p.lookX = Math.sin(t * 0.6) * 0.2;
    } else if (state === "asleep") {
      const b = Math.sin((t * TAU) / 4.8);
      p.sy = 0.82 + 0.025 * b; p.sx = 1.1 - 0.015 * b;
      p.fLx = -4.6; p.fRx = 4.6; p.fLy = -0.4; p.fRy = -0.4;
      p.capY = 7.4 - 0.8 * b; p.capRot = -5 + b * 0.8; p.sprig = -18;
      p.open = 0; p.shut = 1; p.mouth = 0.18 + 0.12 * b; p.smile = 0;
      p.lx = 41; p.ly = 92.6; p.rx = 59; p.ry = 92.6; p.zz = 1;
    } else if (state === "walking") {
      const ph = t * TAU * 1.8;
      const st = Math.sin(ph);
      p.fLy = -Math.max(0, st) * 4.4; p.fRy = -Math.max(0, -st) * 4.4;
      p.fLx = Math.cos(ph) * 2.4; p.fRx = -Math.cos(ph) * 2.4;
      p.y = -Math.abs(st) * 1.6; p.rot = 4 + st * 2.4;
      p.capRot = -4 + Math.sin(ph - 0.9) * 4; p.capY = -Math.abs(Math.sin(ph - 0.6)) * 1.4;
      p.sprig = -14 + Math.sin(ph * 2) * 8;
      p.lx = 36 - Math.cos(ph) * 3; p.rx = 64 + Math.cos(ph) * 3; p.ly = 87; p.ry = 87;
      p.lookX = 0.5; p.mouth = 0.1;
    } else if (state === "held") {
      p.y = -9; p.swing = Math.sin(t * 2.3) * 7;
      p.sy = 1.08; p.sx = 0.95;
      p.fLy = 2.4 + Math.sin(t * 5) * 1.2; p.fRy = 2.4 - Math.sin(t * 5) * 1.2; p.fLx = -1; p.fRx = 1;
      p.lx = 29; p.ly = 66 + Math.sin(t * 6) * 2; p.rx = 71; p.ry = 66 - Math.sin(t * 6) * 2;
      p.capRot = -p.swing * 0.6; p.capY = -1.5;
      p.open = 1.22; p.lookY = 0.6; p.mouth = 0.7; p.smile = -0.6; p.shadow = 0.5;
    } else {
      // idle: now and then a little gesture of his own
      const g = (t + seed * 7) % 11, kind = Math.floor((t + seed * 7) / 11) % 3;
      if (kind === 0 && g < 3) { p.lookX = Math.sin((g / 3) * TAU) * 0.8; p.lookY = -0.2 * bump(g / 3); }
      if (kind === 1 && g < 2.2) { const k = bump(g / 2.2); p.rx += (80 - p.rx) * k; p.ry += (52 - p.ry) * k; p.capRot += 6 * k; p.capY -= 2 * k; }
      if (kind === 2 && g < 1.6) { const k = bump(g / 1.6); p.rot -= 3 * k; p.lookY = -0.6 * k; p.mouth = 0.3 * k; }
    }
    return p;
  };

  registerCharacter({
    mount(host) {
      const u = `${SLOT}-${Math.random().toString(36).slice(2, 9)}`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("class", `${SLOT}-bolete`);
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;display:block";
      svg.innerHTML = markup(u);
      host.append(svg);
      const $ = (n) => svg.querySelector(`[data-p="${n}"]`);
      const el = Object.fromEntries(["root", "shadow", "footL", "footR", "stem", "face", "eyes", "eyeL", "eyeR", "happy", "shut", "mouth",
        "armLp", "armRp", "handL", "handR", "book", "flip", "scroll", "cap", "sprig", "zz", "z0", "z1", "z2"].map((n) => [n, $(n)]));
      const turb = svg.querySelector("feTurbulence");
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const seed = Math.random() * 100;
      const t0 = performance.now() - seed * 1000;
      const born = performance.now();
      let state = "idle", since = performance.now(), from = null, blendAt = 0;
      let dir = 1, dirFrom = 1, dirAt = -1e9, look = [0, 0], cur = { ...REST };
      let blinkAt = performance.now() + 900 + Math.random() * 3000, blinkTwice = false, boilAt = 0, raf = 0;

      const arm = (sx, sy, hx, hy, bend) => {
        const mx = (sx + hx) / 2, my = (sy + hy) / 2, dx = hx - sx, dy = hy - sy, len = Math.hypot(dx, dy) || 1;
        return `M${sx} ${sy} Q${mx - (dy / len) * bend} ${my + (dx / len) * bend} ${hx} ${hy}`;
      };
      const show = (node, v) => { node.style.display = v > 0.02 ? "" : "none"; };

      const draw = (p, now, blink) => {
        const k = clamp((now - dirAt) / 240), d = dirFrom + (dir - dirFrom) * inOut(k);
        el.shadow.setAttribute("transform", `translate(50 98) scale(${(1 + p.y / 40) * p.shadow} 1) translate(-50 -98)`);
        el.shadow.setAttribute("opacity", 0.16 * clamp(1 + p.y / 25, 0.3, 1));
        el.root.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${p.swing} 50 14) translate(50 98) scale(${d} 1) rotate(${p.rot}) translate(-50 -98)`);
        el.stem.setAttribute("transform", `translate(50 98) scale(${p.sx} ${p.sy}) translate(-50 -98)`);
        const top = 98 - 37 * p.sy, dy = top - 61;
        const lx = clamp(p.lookX + look[0], -1, 1), ly = clamp(p.lookY + look[1], -1, 1);
        el.face.setAttribute("transform", `translate(${lx * 0.9} ${dy + ly * 0.5})`);
        el.eyes.setAttribute("transform", `translate(${lx * 1.1} ${ly * 1.1})`);
        const open = Math.max(0, p.open * blink);
        el.eyeL.setAttribute("transform", `translate(44 69.6) scale(1 ${Math.max(0.08, open)}) translate(-44 -69.6)`);
        el.eyeR.setAttribute("transform", `translate(56 69.6) scale(1 ${Math.max(0.08, open)}) translate(-56 -69.6)`);
        el.eyes.setAttribute("opacity", clamp(1 - p.happy - p.shut));
        el.happy.setAttribute("opacity", clamp(p.happy));
        el.shut.setAttribute("opacity", clamp(p.shut));
        const m = clamp(p.mouth), w = 2.8 - m * 0.7, c = p.smile * 1.6;
        el.mouth.setAttribute("d", `M${50 - w} 76 Q50 ${76 + c} ${50 + w} 76 Q50 ${76 + c + 0.3 + m * 5.6} ${50 - w} 76 Z`);
        el.cap.setAttribute("transform", `translate(0 ${dy + p.capY}) rotate(${p.capRot + lx * 2} 50 60)`);
        el.sprig.setAttribute("transform", `rotate(${p.sprig} 58.6 16)`);
        const sh = 98 - 21 * p.sy;
        el.armLp.setAttribute("d", arm(37.6, sh, p.lx, p.ly, 3));
        el.armRp.setAttribute("d", arm(62.4, sh, p.rx, p.ry, -3));
        el.handL.setAttribute("transform", `translate(${p.lx} ${p.ly})`);
        el.handR.setAttribute("transform", `translate(${p.rx} ${p.ry})`);
        el.footL.setAttribute("transform", `translate(${p.fLx} ${p.fLy})`);
        el.footR.setAttribute("transform", `translate(${p.fRx} ${p.fRy})`);
        show(el.book, p.book);
        el.book.setAttribute("transform", `translate(50 88) scale(${p.book * 1.18}) translate(-50 -88)`);
        const fl = ((now - t0) / 1000 % 4.2) / 0.55;
        el.flip.setAttribute("transform", `translate(50 0) scale(${fl < 1 ? Math.cos(Math.PI * fl) : 1} 1) translate(-50 0)`);
        show(el.scroll, p.scroll);
        el.scroll.setAttribute("transform", `translate(66 82) scale(${p.scroll * 1.3}) rotate(${(1 - p.scroll) * -30}) translate(-66 -82)`);
        show(el.zz, p.zz);
        const tz = (now - t0) / 1000;
        [el.z0, el.z1, el.z2].forEach((z, i) => {
          const q = (tz / 3.6 + i / 3) % 1;
          z.setAttribute("transform", `translate(${76 + q * 12 + Math.sin(q * 7) * 1.5} ${24 - q * 20}) scale(${1 + q * 0.9})`);
          z.setAttribute("opacity", bump(q) * p.zz);
        });
      };

      const frame = (now) => {
        const t = (now - t0) / 1000, s = (now - since) / 1000;
        let p = pose(state, t, s, seed);
        if (from) {
          const k = clamp((now - blendAt) / 420);
          const e = back(k);
          const q = {};
          for (const key in p) q[key] = from[key] + (p[key] - from[key]) * (key === "open" || key === "happy" || key === "shut" || key === "zz" || key === "mouth" ? inOut(k) : e);
          const a = bump(clamp(k / 0.3));
          q.sy -= 0.06 * a; q.sx += 0.04 * a;
          p = q;
          if (k >= 1) from = null;
        }
        cur = p;
        if (now > blinkAt + 150) {
          if (blinkTwice) { blinkTwice = false; blinkAt = now + 120; } else { blinkTwice = Math.random() < 0.2; blinkAt = now + 1600 + Math.random() * 4200; }
        }
        const blink = now >= blinkAt && now <= blinkAt + 150 ? 1 - bump((now - blinkAt) / 150) : 1;
        if (now > boilAt) { turb.setAttribute("seed", 1 + Math.floor(Math.random() * 6)); boilAt = now + 120; }
        draw(p, now, blink);
        raf = requestAnimationFrame(frame);
      };
      const still = () => { const now = performance.now(); cur = pose(state, 1.3, 2.6, 0); draw(cur, now, 1); };
      if (reduce) still(); else raf = requestAnimationFrame(frame);

      return {
        set(next) {
          const known = ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"];
          next = known.includes(next) ? next : "idle";
          if (next === state) return;
          if (performance.now() - born > 120) { from = { ...cur }; blendAt = performance.now(); }
          state = next; since = performance.now();
          if (reduce) still();
        },
        face(direction) {
          const next = direction < 0 ? -1 : 1;
          if (next === dir) return;
          dirFrom = dir; dir = next; dirAt = reduce ? -1e9 : performance.now();
          if (reduce) still();
        },
        look(x, y) { look = [clamp(+x || 0, -1, 1), clamp(+y || 0, -1, 1)]; if (reduce) still(); },
        destroy() { cancelAnimationFrame(raf); svg.remove(); },
      };
    },
  });
})();
