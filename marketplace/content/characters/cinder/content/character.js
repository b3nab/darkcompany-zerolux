// Cinder: a small, proud dragon who counts his coins and flies everywhere, badly. Ink and flat
// colour, like a picture book: a living line, heavier on the shadow side, boiling a little.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "c2", NS = "http://www.w3.org/2000/svg";
  const C = {
    ink: "#1d2430", body: "#2f8c7d", shade: "#226a61", light: "#4fae9a", belly: "#f6e1b0",
    wing: "#ef7c56", wingShade: "#cf5f3e", horn: "#fbeed2", gold: "#eab53c", goldShade: "#c98d22",
    cheek: "#f59a86", mouth: "#7d2a33", smoke: "#eef0ee",
  };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const back = (k) => { const c = 1.6; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
  const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
  const TAU = Math.PI * 2;
  const inked = (d, fill, w = 1.25, shift = 0.75) =>
    `<path d="${d}" fill="${C.ink}" transform="translate(${shift} ${shift * 1.1})"/>` +
    `<path d="${d}" fill="${fill}" stroke="${C.ink}" stroke-width="${w}" stroke-linejoin="round"/>`;
  const flat = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
  const line = (d, w = 1) => `<path d="${d}" fill="none" stroke="${C.ink}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const limb = (n, w) => `<path data-p="${n}o" d="" fill="none" stroke="${C.ink}" stroke-width="${w + 2.4}" stroke-linecap="round"/>` +
    `<path data-p="${n}i" d="" fill="none" stroke="${C.body}" stroke-width="${w}" stroke-linecap="round"/>`;
  const claw = (n) => `<g data-p="${n}">${inked("M-2.4 0 a2.4 2.2 0 1 0 4.8 0 a2.4 2.2 0 1 0 -4.8 0", C.belly, 1, 0.4)}${line("M-1.2 1.6 l-.4 1.2 M.2 2 l0 1.2 M1.5 1.6 l.4 1.1", 0.7)}</g>`;
  const zPath = "M-2 -2 h4 l-4 4 h4";
  const coin = (i) => `<g data-p="coin${i}">${inked("M-4.6 0 L-4.6 1.8 A4.6 1.7 0 0 0 4.6 1.8 L4.6 0 Z", C.goldShade, 0.9, 0.3)}${inked("M-4.6 0 a4.6 1.7 0 1 0 9.2 0 a4.6 1.7 0 1 0 -9.2 0", C.gold, 0.9, 0.3)}</g>`;

  const HEAD = "M49 45 C48 32 58 23.5 69 24 C79 24.5 85 30 86.6 37.4 C91.6 38.2 95.6 42 95 48 C94.4 54.6 88 57.4 81 56.6 C76.6 60 68 62 61.6 60.4 C53.6 58.4 49.4 52.6 49 45 Z";
  const markup = (u) => `
  <defs>
    <filter id="${u}b" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="1" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="1.5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
  <ellipse data-p="shadow" cx="48" cy="98" rx="30" ry="2.4" fill="${C.ink}" opacity="0.16"/>
  <g filter="url(#${u}b)">
   <g data-p="coins" style="display:none">${[0, 1, 2, 3, 4, 5, 6].map(coin).join("")}</g>
   <g data-p="root">
    <g data-p="wingB">
      ${inked("M42 60 C36 50 30 40 21 36 C24 42 22 46 18 48 C23 50 24 55 21 59 C27 59 31 62 32 67 C35 63 39 62 42 60 Z", C.wingShade, 1.1, 0.5)}
    </g>
    <g data-p="tail">
      <path data-p="tailB" d="" fill="${C.ink}" transform="translate(.7 .8)"/>
      <path data-p="tailF" d="" fill="${C.body}" stroke="${C.ink}" stroke-width="1.25" stroke-linejoin="round"/>
    </g>
    <g data-p="legB">${inked("M28 86 C28 78 36 75 42 79 C46 82 45 90 40 93 L42 95.4 C42.6 97.6 33 98 30 96.6 C27.6 95.4 28 92 31 92 C29 90.4 28 88.6 28 86 Z", C.shade)}
      ${line("M33.6 96.6 l.2 -1.6 M36.6 96.8 l.1 -1.7", 0.8)}</g>
    <g data-p="body">
      ${inked("M30 91 C24 80 27 64 40 58.4 C52 53.6 63 61 64 73 C65 86 58 95.6 45 96 C38 96.2 33 94.6 30 91 Z", C.body)}
      ${flat("M60.6 64.4 C64 70 64.6 80 61.6 88 C59 93 54 95.4 49.6 95.8 C56 90 60 80 60.6 64.4 Z", C.shade)}
      ${flat("M32 70 C34 64 38.6 60.4 44 59.2 C39.6 62.4 36.4 66.4 35 71.4 Z", C.light)}
      ${inked("M50 64 C57 64 61.4 72 60.4 82 C59.6 89 55 94 49 94.4 C52.6 86 53 74 50 64 Z", C.belly, 1, 0.4)}
      ${line("M52.6 70 q4 -.4 7 .8 M53.6 76 q3.8 -.2 6.4 1 M53.6 82 q3.4 0 5.8 1 M52.4 88 q2.8 .2 4.8 1", 0.6)}
      ${inked("M38 58.8 l1.4 -4.4 l2.6 3.8 Z", C.horn, 0.8, 0.3)}${inked("M31 63 l.6 -4.2 l2.8 3 Z", C.horn, 0.8, 0.3)}${inked("M26.8 70 l-.2 -4 l3 2.4 Z", C.horn, 0.8, 0.3)}
    </g>
    <g data-p="wingF">
      ${inked("M44 61 C40 48 34 36 24 30 C27 37 25 41 20 43 C26 45 27 50 24 55 C30 55 33 58 34 63.6 C37 60.4 40.6 60 44 61 Z", C.wing, 1.2, 0.6)}
      ${line("M43 60.6 C38 51 32 43 24.6 31.4 M41 61 C35 55 30 50 21 43.4 M38 62 C34 59 30 57 24.6 55.2", 0.7)}
    </g>
    <g data-p="armB">${limb("armB", 4.2)}${claw("clawB")}</g>
    <g data-p="head">
      ${inked("M54.6 30 C51 25.4 48 21 49 15.6 C52.6 19.6 56.6 22.4 59.4 26.4 Z", C.horn, 1, 0.4)}
      ${inked("M64 25.4 C63 20 64 15.6 67.6 12 C68.6 16.4 69.6 20.6 69.4 25 Z", C.horn, 1, 0.4)}
      <g data-p="frill">${inked("M52.6 36 C46 33 40.6 34.4 37.6 38 C41.6 39 42.6 41.6 40.6 44.6 C45 44 48.4 45.4 50.4 48.4 Z", C.wing, 1.1, 0.5)}</g>
      ${inked(HEAD, C.body, 1.4, 0.9)}
      ${flat("M86.4 38.2 C91 39.6 94.6 43.6 94.2 48.6 C93.6 54 88.6 56.6 82.4 56.2 C88 52 89.6 44 86.4 38.2 Z", C.shade)}
      ${flat("M53 38 C54.6 30.6 60 26 67 25.2 C61 28.4 57 32.6 55.6 38.6 Z", C.light)}
      <ellipse cx="62.4" cy="50.6" rx="3" ry="1.8" fill="${C.cheek}"/>
      ${line("M89 43.6 q1 -.8 1.6 .3 M92 44.4 q.8 -.6 1.2 .4", 0.9)}
      <path data-p="mouth" d="" fill="${C.mouth}" stroke="${C.ink}" stroke-width="1.05" stroke-linejoin="round"/>
      <g data-p="eyes">
        <g data-p="eyeL"><ellipse cx="68" cy="41" rx="3.5" ry="4.6" fill="${C.ink}"/><circle cx="69.2" cy="39.1" r="1.35" fill="#fff"/></g>
        <g data-p="eyeR"><ellipse cx="79.2" cy="40.4" rx="3.1" ry="4.3" fill="${C.ink}"/><circle cx="80.3" cy="38.6" r="1.2" fill="#fff"/></g>
      </g>
      <g data-p="happy" opacity="0">${line("M64.6 42.4 Q68 37.8 71.4 42.4 M76 41.8 Q79.2 37.4 82.4 41.8", 1.4)}</g>
      <g data-p="shut" opacity="0">${line("M64.6 41.4 Q68 44 71.4 41.4 M76 40.8 Q79.2 43.4 82.4 40.8", 1.3)}</g>
      <path data-p="brow" d="" fill="none" stroke="${C.ink}" stroke-width="1.1" stroke-linecap="round"/>
    </g>
    <g data-p="armF">${limb("armF", 4.6)}${claw("clawF")}
      <g data-p="held" style="display:none">${coin(9)}</g>
      <g data-p="gem" style="display:none">
        ${inked("M-5 -1 L-2.6 -4.6 L2.6 -4.6 L5 -1 L0 5.4 Z", C.wing, 1.1, 0.5)}
        ${flat("M-2.6 -4.6 L0 -1 L2.6 -4.6 Z", "#f8b192")}${line("M-5 -1 L5 -1 M-2.6 -4.6 L0 -1 L2.6 -4.6 M0 -1 L0 5.4", 0.6)}
      </g>
    </g>
    <g data-p="smoke">${[0, 1, 2].map((i) => `<g data-p="puff${i}">${inked("M-2.6 0 a2.6 2.4 0 1 0 5.2 0 a2.6 2.4 0 1 0 -5.2 0", C.smoke, 0.9, 0.3)}</g>`).join("")}</g>
    <g data-p="ring" style="display:none"><ellipse cx="0" cy="0" rx="4.6" ry="2.6" fill="none" stroke="${C.ink}" stroke-width="2.6"/><ellipse cx="0" cy="0" rx="4.6" ry="2.6" fill="none" stroke="${C.smoke}" stroke-width="1.3"/></g>
    <g data-p="zz" style="display:none">
      ${[0, 1, 2].map((i) => `<g data-p="z${i}"><path d="${zPath}" fill="none" stroke="#fffaf0" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>${line(zPath, 1.3)}</g>`).join("")}
    </g>
   </g>
  </g>`;

  const REST = {
    x: 0, y: 0, rot: 0, swing: 0, sx: 1, sy: 1, hx: 0, hy: 0, hRot: 0, frill: 0, wing: 0, wingS: 1,
    tailA: 0, tailW: 0, tailC: 1, ax: 64, ay: 82, bx: 59, by: 84, leg: 0,
    open: 1, happy: 0, shut: 0, mouth: 0, smile: 1, brow: 0, coins: 0, held: 0, gem: 0, smoke: 0, ring: 0, zz: 0,
    lookX: 0, lookY: 0, shadow: 1,
  };

  const pose = (state, t, s, seed) => {
    const p = { ...REST };
    const breath = Math.sin((t * TAU) / 3);
    p.sy = 1 + 0.02 * breath; p.sx = 1 - 0.012 * breath;
    p.hy = -0.8 * Math.sin((t * TAU) / 3 - 0.6); p.hRot = Math.sin(t * 0.7) * 2;
    p.tailW = Math.sin(t * 1.6) * 0.5; p.wing = Math.sin(t * 0.9) * 2; p.frill = Math.sin(t * 1.3) * 4;
    if (state === "working") {
      const c = 1.5, n = Math.floor(s / c), f = (s % c) / c;
      p.coins = 2 + (n % 6) + (f > 0.62 ? 1 : 0);
      const top = 95 - (2 + (n % 6)) * 2.9;
      const reach = f < 0.3 ? inOut(f / 0.3) : f < 0.62 ? 1 - inOut((f - 0.3) / 0.32) : 0;
      // the claw goes to the pile at its feet, then lays the coin on the stack
      p.ax = 84 + (60 - 84) * reach * (f < 0.3 ? 1 : 0) + (f >= 0.3 && f < 0.62 ? (84 - 60) * 0 + (60 - 84) * reach : 0);
      p.ax = 79 + (64 - 79) * reach;
      p.ay = f < 0.62 ? top - 3 - 4 * Math.sin(Math.PI * clamp(f / 0.62)) + (95 - top) * reach * 0.9 : top - 3;
      p.held = f > 0.12 && f < 0.62 ? 1 : 0;
      p.hRot = 12 + 3 * bump(clamp((f - 0.55) / 0.2)); p.hx = 2; p.hy = 3;
      p.lookX = 0.5 - 0.6 * reach; p.lookY = 0.9; p.smile = 0.3; p.brow = 0.6;
      p.bx = 60; p.by = 88; p.tailW = Math.sin(t * 2.4) * 0.3;
    } else if (state === "request") {
      const puff = ((s + 0.3) % 3.2) / 3.2;
      p.rot = -9; p.y = -2; p.wing = -34 + Math.sin(t * 3.2) * 4; p.wingS = 1.18;
      p.ax = 80; p.ay = 52 + Math.sin(t * 4) * 1.5; p.bx = 60; p.by = 80;
      p.hRot = -8; p.hx = 2; p.hy = -2; p.frill = -16;
      p.lookX = -0.1; p.lookY = -0.3; p.mouth = 0.3 + 0.3 * bump(puff / 0.2); p.ring = puff; p.leg = 1;
      p.tailW = Math.sin(t * 2) * 0.8;
    } else if (state === "done") {
      const hop = s < 1.2 ? bump(s / 0.55) : 0;
      p.y = -6 * hop; p.gem = 1; p.ax = 76; p.ay = 70 - 4 * hop; p.bx = 70; p.by = 72;
      p.happy = s < 2.4 ? 1 : 0; p.open = s < 2.4 ? 0 : 1; p.mouth = s < 2.4 ? 0.6 : 0.2;
      p.tailW = Math.sin(t * (s < 2.4 ? 9 : 2)) * (s < 2.4 ? 1.4 : 0.5); p.wing = -12 - 8 * hop; p.hRot = -5;
    } else if (state === "listening") {
      const nod = bump(((s + 1.2) % 3.4) / 0.8);
      p.hRot = -14 + 4 * nod; p.hx = 3; p.hy = 1; p.rot = 4; p.frill = -22; p.x = 1;
      p.open = 1.14; p.lookX = -0.2; p.lookY = -0.1; p.mouth = 0; p.smile = 0.6;
      p.ax = 66; p.ay = 76;
    } else if (state === "speaking") {
      const i = Math.floor(t * 6.2), f = (t * 6.2) % 1;
      const amp = hash(i + seed) < 0.22 ? 0 : 0.45 + 0.55 * hash(i * 3.3 + seed);
      const beat = bump(f) * amp;
      p.mouth = beat; p.hRot = -4 - beat * 4 + Math.sin(t * 1.1) * 3; p.hy -= beat;
      const g = Math.sin(t * 2.2) * 0.5 + 0.5;
      p.ax = 72 + g * 5; p.ay = 70 - g * 6; p.smoke = 0.6;
      p.tailW = Math.sin(t * 2.4) * 0.6;
    } else if (state === "asleep") {
      const b = Math.sin((t * TAU) / 5);
      p.sy = 0.8 + 0.03 * b; p.sx = 1.1 - 0.02 * b; p.y = 2;
      p.hx = -6; p.hy = 30 + 1 * b; p.hRot = 16; p.wing = 10; p.wingS = 0.8;
      p.tailC = 1.5; p.tailW = 0.1 * b; p.ax = 60; p.ay = 92; p.bx = 56; p.by = 94;
      p.open = 0; p.shut = 1; p.mouth = 0; p.smile = 0.4; p.zz = 1; p.frill = 12;
    } else if (state === "walking") {
      const ph = t * TAU * 2.6, fl = Math.sin(ph);
      p.y = -15 + Math.sin(ph + 0.8) * 2; p.rot = 10; p.wing = -36 + fl * 32; p.wingS = 1.15;
      p.tailW = Math.sin(t * TAU * 1.1) * 1.2; p.tailA = 6; p.tailC = 0.8;
      p.ax = 66; p.ay = 80; p.bx = 60; p.by = 82; p.leg = 1;
      p.hRot = -8 + Math.sin(ph + 1.5) * 2; p.lookX = 0.5; p.mouth = 0.15; p.shadow = 0.5;
    } else if (state === "held") {
      p.y = -10; p.swing = Math.sin(t * 2.3) * 8; p.sy = 1.08; p.sx = 0.94;
      p.wing = -40 + Math.sin(t * 9) * 10; p.wingS = 1.2; p.leg = 1.6;
      p.ax = 70; p.ay = 82 + Math.sin(t * 5) * 2; p.bx = 60; p.by = 86;
      p.tailW = Math.sin(t * 2.3 + 1) * 0.4; p.tailA = -22; p.tailC = 0.55;
      p.open = 1.25; p.mouth = 0.7; p.smile = -0.7; p.lookY = 0.5; p.shadow = 0.5; p.hRot = -6;
    } else {
      const g = (t + seed * 5) % 10, kind = Math.floor((t + seed * 5) / 10) % 3;
      if (kind === 0 && g < 2.4) { p.smoke = bump(g / 2.4); p.hRot -= 4 * bump(g / 0.8); }
      if (kind === 1 && g < 1.4) { const k = bump(g / 1.4); p.wing = -24 * k; p.wingS = 1 + 0.12 * k; p.frill = -14 * k; }
      if (kind === 2 && g < 3) { p.lookX = Math.sin((g / 3) * TAU) * 0.9; p.hRot += 6 * bump(g / 3); }
    }
    return p;
  };

  registerCharacter({
    mount(host) {
      const u = `${SLOT}-${Math.random().toString(36).slice(2, 9)}`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("class", `${SLOT}-cinder`);
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;display:block";
      svg.innerHTML = markup(u);
      host.append(svg);
      const $ = (n) => svg.querySelector(`[data-p="${n}"]`);
      const names = ["root", "shadow", "wingB", "wingF", "tailB", "tailF", "legB", "body", "head", "frill", "eyes", "eyeL", "eyeR", "happy", "shut",
        "mouth", "brow", "armFo", "armFi", "armBo", "armBi", "clawF", "clawB", "held", "gem", "coins", "smoke", "ring", "zz", "z0", "z1", "z2", "puff0", "puff1", "puff2"];
      const el = Object.fromEntries(names.map((n) => [n, $(n)]));
      const coins = [0, 1, 2, 3, 4, 5, 6].map((i) => $(`coin${i}`));
      const turb = svg.querySelector("feTurbulence");
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const seed = Math.random() * 100;
      const t0 = performance.now() - seed * 1000, born = performance.now();
      let state = "idle", since = born, from = null, blendAt = 0;
      let dir = 1, dirFrom = 1, dirAt = -1e9, look = [0, 0], cur = { ...REST };
      let blinkAt = born + 900 + Math.random() * 3000, blinkTwice = false, boilAt = 0, raf = 0;
      const show = (node, v) => { node.style.display = v > 0.02 ? "" : "none"; };
      const curve = (sx, sy, hx, hy, bend) => {
        const mx = (sx + hx) / 2, my = (sy + hy) / 2, dx = hx - sx, dy = hy - sy, len = Math.hypot(dx, dy) || 1;
        return `M${sx} ${sy} Q${mx - (dy / len) * bend} ${my + (dx / len) * bend} ${hx} ${hy}`;
      };
      // The tail: a tapered ribbon along a curling spine, ending in a little spade.
      const tail = (p, tt) => {
        const N = 14, L = 36 - Math.max(0, 1 - p.tailC) * 8, left = [], right = [];
        let x = 31, y = 88, a = Math.PI * (0.98 + p.tailA / 180);
        for (let i = 0; i <= N; i++) {
          const u = i / N, w = 4.6 * (1 - u) + 0.7;
          const n = a + Math.PI / 2;
          left.push([x + Math.cos(n) * w, y + Math.sin(n) * w]); right.push([x - Math.cos(n) * w, y - Math.sin(n) * w]);
          a += (0.17 * p.tailC * (0.3 + u * 1.5)) + p.tailW * 0.12 * Math.sin(tt * 3 - u * 3.5) * u;
          x += Math.cos(a) * (L / N); y += Math.sin(a) * (L / N);
        }
        const tip = [x, y], bk = a + Math.PI;
        const sp = (r, da) => `${(tip[0] + Math.cos(a + da) * r).toFixed(2)} ${(tip[1] + Math.sin(a + da) * r).toFixed(2)}`;
        const pts = left.map(([px, py]) => `${px.toFixed(2)} ${py.toFixed(2)}`);
        const rpts = right.reverse().map(([px, py]) => `${px.toFixed(2)} ${py.toFixed(2)}`);
        void bk;
        return `M${pts.join(" L")} L${sp(3.4, 1.9)} L${sp(5.6, 0)} L${sp(3.4, -1.9)} L${rpts.join(" L")} Z`;
      };

      const draw = (p, now, blink) => {
        const tt = (now - t0) / 1000;
        const k = clamp((now - dirAt) / 240), d = dirFrom + (dir - dirFrom) * inOut(k);
        el.shadow.setAttribute("transform", `translate(48 98) scale(${(1 + p.y / 45) * p.shadow} 1) translate(-48 -98)`);
        el.shadow.setAttribute("opacity", 0.16 * clamp(1 + p.y / 30, 0.3, 1));
        el.root.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${p.swing} 60 20) translate(50 98) scale(${d} 1) translate(-50 -98) rotate(${p.rot} 45 96)`);
        el.coins.setAttribute("transform", `translate(50 0) scale(${d} 1) translate(-50 0)`);
        el.body.setAttribute("transform", `translate(45 96) scale(${p.sx} ${p.sy}) translate(-45 -96)`);
        const lift = (1 - p.sy) * 36;
        el.head.setAttribute("transform", `translate(${p.hx} ${p.hy + lift}) rotate(${p.hRot} 58 60)`);
        el.frill.setAttribute("transform", `rotate(${p.frill} 51 42)`);
        el.wingF.setAttribute("transform", `translate(0 ${lift}) rotate(${p.wing} 43 61) translate(43 61) scale(${p.wingS}) translate(-43 -61)`);
        el.wingB.setAttribute("transform", `translate(0 ${lift}) rotate(${p.wing * 0.8 - 4} 42 60) translate(42 60) scale(${p.wingS}) translate(-42 -60)`);
        const tp = tail(p, tt);
        el.tailB.setAttribute("d", tp); el.tailF.setAttribute("d", tp);
        el.legB.setAttribute("transform", `translate(${p.leg * 2} ${-p.leg * 3}) rotate(${p.leg * 14} 36 86)`);
        const lx = clamp(p.lookX + look[0], -1, 1), ly = clamp(p.lookY + look[1], -1, 1);
        el.eyes.setAttribute("transform", `translate(${lx * 1.4} ${ly * 1.2})`);
        const open = Math.max(0.08, p.open * blink);
        el.eyeL.setAttribute("transform", `translate(68 41) scale(1 ${open}) translate(-68 -41)`);
        el.eyeR.setAttribute("transform", `translate(79.2 40.4) scale(1 ${open}) translate(-79.2 -40.4)`);
        el.eyes.setAttribute("opacity", clamp(1 - p.happy - p.shut));
        el.happy.setAttribute("opacity", clamp(p.happy)); el.shut.setAttribute("opacity", clamp(p.shut));
        el.brow.setAttribute("d", p.brow === 0 ? "" : `M64.6 ${34.6 + p.brow * 1.2} Q68 ${33.4 - p.brow * 0.4} 71.2 ${34.6 - p.brow * 0.8} M76.2 ${34 - p.brow * 0.8} Q79.4 ${32.8 - p.brow * 0.4} 82.4 ${34 + p.brow * 1.2}`);
        el.brow.setAttribute("opacity", Math.min(1, Math.abs(p.brow)));
        const m = clamp(p.mouth), c = p.smile * 1.6;
        el.mouth.setAttribute("d", `M77.4 52.4 Q84 ${53.4 + c} 90.6 51 Q85 ${53.8 + c + 0.4 + m * 6.4} 77.4 52.4 Z`);
        const sh = 67 + lift * 0.6;
        const arm = (o, i, cl, sx, sy, hx, hy, bend) => {
          const dd = curve(sx, sy, hx, hy, bend);
          o.setAttribute("d", dd); i.setAttribute("d", dd); cl.setAttribute("transform", `translate(${hx} ${hy})`);
        };
        arm(el.armBo, el.armBi, el.clawB, 53.6, sh, p.bx, p.by, 2.4);
        arm(el.armFo, el.armFi, el.clawF, 57.4, sh + 1, p.ax, p.ay, 3);
        show(el.held, p.held); el.held.setAttribute("transform", `translate(${p.ax} ${p.ay - 2.8}) scale(1.3)`);
        show(el.gem, p.gem); el.gem.setAttribute("transform", `translate(${p.ax + 1} ${p.ay - 6}) scale(${p.gem * 1.65}) rotate(${Math.sin(tt * 2) * 6})`);
        show(el.coins, p.coins);
        coins.forEach((cn, i) => { cn.style.display = i < Math.round(p.coins) ? "" : "none"; cn.setAttribute("transform", `translate(${79 + (i % 2 ? 0.6 : -0.5)} ${94.4 - i * 2.9}) scale(1.3)`); });
        // smoke from the nostril, rising in the head's frame of reference
        const nose = [92 + p.hx, 42 + p.hy + lift];
        show(el.smoke, p.smoke);
        [el.puff0, el.puff1, el.puff2].forEach((pf, i) => {
          const q = (tt / 1.8 + i / 3) % 1;
          pf.setAttribute("transform", `translate(${nose[0] + q * 6} ${nose[1] - 3 - q * 14}) scale(${0.4 + q * 0.8})`);
          pf.setAttribute("opacity", bump(q) * p.smoke);
        });
        show(el.ring, p.ring > 0 && p.ring < 1 ? 1 : 0);
        el.ring.setAttribute("transform", `translate(${nose[0] + p.ring * 4} ${nose[1] - 4 - p.ring * 24}) scale(${0.5 + p.ring * 1.1})`);
        el.ring.setAttribute("opacity", bump(p.ring));
        show(el.zz, p.zz);
        [el.z0, el.z1, el.z2].forEach((z, i) => {
          const q = (tt / 3.8 + i / 3) % 1;
          z.setAttribute("transform", `translate(${76 + q * 8 + Math.sin(q * 7) * 1.5} ${66 - q * 30}) scale(${1 + q * 0.9})`);
          z.setAttribute("opacity", bump(q) * p.zz);
        });
      };

      const frame = (now) => {
        const t = (now - t0) / 1000, s = (now - since) / 1000;
        let p = pose(state, t, s, seed);
        if (from) {
          const k = clamp((now - blendAt) / 420), e = back(k), q = {};
          const soft = new Set(["open", "happy", "shut", "zz", "mouth", "coins", "held", "smoke", "ring", "brow"]);
          for (const key in p) q[key] = soft.has(key) ? (k < 1 ? (k < 0.5 ? from[key] : p[key]) : p[key]) : from[key] + (p[key] - from[key]) * e;
          const a = bump(clamp(k / 0.3)); q.sy -= 0.06 * a; q.sx += 0.04 * a;
          p = q; if (k >= 1) from = null;
        }
        cur = p;
        if (now > blinkAt + 150) {
          if (blinkTwice) { blinkTwice = false; blinkAt = now + 120; } else { blinkTwice = Math.random() < 0.2; blinkAt = now + 1500 + Math.random() * 4500; }
        }
        const blink = now >= blinkAt && now <= blinkAt + 150 ? 1 - bump((now - blinkAt) / 150) : 1;
        if (now > boilAt) { turb.setAttribute("seed", 1 + Math.floor(Math.random() * 6)); boilAt = now + 120; }
        draw(p, now, blink);
        raf = requestAnimationFrame(frame);
      };
      const still = () => { cur = pose(state, 1.3, 2.7, 0); draw(cur, performance.now(), 1); };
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
          dirFrom = dir; dir = next; dirAt = reduce ? -1e9 : performance.now();
          if (reduce) still();
        },
        look(x, y) { look = [clamp(+x || 0, -1, 1), clamp(+y || 0, -1, 1)]; if (reduce) still(); },
        destroy() { cancelAnimationFrame(raf); svg.remove(); },
      };
    },
  });
})();
