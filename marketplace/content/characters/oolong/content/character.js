// Oolong: a chubby, fussy little teacup made of plasticine. Stop-motion at 12 frames a second:
// soft clay with fingerprints and imperfect edges, nudged by hand between frames.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "c3", NS = "http://www.w3.org/2000/svg";
  const FPS = 12;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const back = (k) => { const c = 1.5; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
  const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
  const TAU = Math.PI * 2;
  // clay colours: light, base, dark
  const CLAY = {
    yel: ["#ffe596", "#f2bf4a", "#b97f1c"], plum: ["#c48ab6", "#8c4d7f", "#552650"],
    cream: ["#fffbf2", "#f1e4cf", "#c4ad8a"], tea: ["#de9255", "#a65a2a", "#5f2d12"],
    ink: ["#5a5260", "#221d26", "#0b090d"], steam: ["#ffffff", "#f1f3f4", "#bcc6cd"],
    pink: ["#ffc2c2", "#f39191", "#c96565"], bis: ["#f6cf86", "#d99c4b", "#9b6127"],
    spoon: ["#fafafa", "#c9cdd3", "#878d96"],
  };
  const grads = (u) => Object.entries(CLAY).map(([k, [a, b, c]]) =>
    `<radialGradient id="${u}${k}" cx="0.36" cy="0.3" r="0.8"><stop offset="0" stop-color="${a}"/><stop offset="0.55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></radialGradient>`).join("");
  const zPath = "M-2.4 -2.4 h4.8 l-4.8 4.8 h4.8";

  const markup = (u) => `
  <defs>
    ${grads(u)}
    <filter id="${u}c" x="-15%" y="-15%" width="130%" height="130%">
      <feTurbulence type="fractalNoise" baseFrequency="0.13" numOctaves="3" seed="3" result="grain"/>
      <feDiffuseLighting in="grain" surfaceScale="0.55" diffuseConstant="1.12" lighting-color="#fff" result="lit"><feDistantLight azimuth="225" elevation="62"/></feDiffuseLighting>
      <feComposite in="lit" in2="SourceAlpha" operator="in" result="litc"/>
      <feBlend in="SourceGraphic" in2="litc" mode="multiply" result="tex"/>
      <feTurbulence data-p="warp" type="fractalNoise" baseFrequency="0.07" numOctaves="1" seed="1" result="warp"/>
      <feDisplacementMap in="tex" in2="warp" scale="1.3" xChannelSelector="R" yChannelSelector="G" result="shape"/>
      <feDropShadow dx="0.5" dy="0.9" stdDeviation="0.6" flood-color="#2a1a10" flood-opacity="0.35"/>
    </filter>
    <filter id="${u}s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.4"/></filter>
    <filter id="${u}g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.8"/></filter>
  </defs>
  <ellipse data-p="shadow" cx="50" cy="96.6" rx="33" ry="3.2" fill="#2a1a10" opacity="0.28" filter="url(#${u}s)"/>
  <g filter="url(#${u}c)">
   <g data-p="root">
    <g data-p="saucer">
      <ellipse cx="50" cy="93.2" rx="34" ry="6" fill="url(#${u}cream)"/>
      <ellipse cx="50" cy="91.4" rx="32.6" ry="5.2" fill="url(#${u}cream)"/>
      <ellipse cx="50" cy="91.4" rx="31" ry="4.4" fill="none" stroke="${CLAY.plum[1]}" stroke-width="1.2"/>
      <ellipse cx="50" cy="90.6" rx="17" ry="2.8" fill="${CLAY.cream[2]}" opacity="0.6"/>
    </g>
    <g data-p="cup">
      <g data-p="handle"><ellipse cx="81" cy="65" rx="8.6" ry="9.2" fill="none" stroke="url(#${u}yel)" stroke-width="5.6"/></g>
      <ellipse cx="50" cy="88" rx="13" ry="3" fill="${CLAY.yel[2]}"/>
      <path d="M18.4 49 C16.6 73 30.6 89 50 89 C69.4 89 83.4 73 81.6 49 Z" fill="url(#${u}yel)"/>
      <path d="M19.4 55 C30 60.6 70 60.6 80.6 55 L80 59.6 C69 65.6 31 65.6 20 59.6 Z" fill="url(#${u}plum)"/>
      <circle cx="24.6" cy="70" r="2.2" fill="url(#${u}cream)"/><circle cx="75.4" cy="70" r="2.2" fill="url(#${u}cream)"/>
      <circle cx="33" cy="82.4" r="1.8" fill="url(#${u}cream)"/><circle cx="67" cy="82.4" r="1.8" fill="url(#${u}cream)"/>
      <ellipse cx="29" cy="66" rx="3.2" ry="7" fill="#fff" opacity="0.42" filter="url(#${u}g)" transform="rotate(14 29 66)"/>
      <ellipse cx="50" cy="50" rx="31" ry="7.4" fill="url(#${u}yel)"/>
      <ellipse cx="50" cy="50.4" rx="28.4" ry="6.2" fill="url(#${u}cream)"/>
      <g data-p="tea">
        <ellipse data-p="teaTop" cx="50" cy="51.6" rx="26" ry="4.8" fill="url(#${u}tea)"/>
        <g data-p="swirl"><path d="M0 -14 C9 -14 14 -6 12 2 C10 9 2 11 -3 8 C-7 5 -6 -1 -1 -1" fill="none" stroke="${CLAY.tea[0]}" stroke-width="2.6" stroke-linecap="round"/></g>
        <ellipse cx="41" cy="50.2" rx="6" ry="1.2" fill="#fff" opacity="0.35"/>
      </g>
      <g data-p="face">
        <g data-p="eyes">
          <g data-p="eyeL"><ellipse cx="39.6" cy="68" rx="4.5" ry="5.4" fill="url(#${u}ink)"/><circle cx="41.2" cy="65.8" r="1.6" fill="#fff"/><circle cx="38" cy="70.4" r=".7" fill="#fff" opacity=".7"/></g>
          <g data-p="eyeR"><ellipse cx="60.4" cy="68" rx="4.5" ry="5.4" fill="url(#${u}ink)"/><circle cx="62" cy="65.8" r="1.6" fill="#fff"/><circle cx="58.8" cy="70.4" r=".7" fill="#fff" opacity=".7"/></g>
        </g>
        <g data-p="happy" opacity="0"><path d="M35.4 69.4 Q39.6 63.8 43.8 69.4 M56.2 69.4 Q60.4 63.8 64.6 69.4" fill="none" stroke="${CLAY.ink[1]}" stroke-width="2.1" stroke-linecap="round"/></g>
        <g data-p="shut" opacity="0"><path d="M35.4 68.4 Q39.6 71.8 43.8 68.4 M56.2 68.4 Q60.4 71.8 64.6 68.4" fill="none" stroke="${CLAY.ink[1]}" stroke-width="2.1" stroke-linecap="round"/></g>
        <ellipse cx="31.4" cy="75" rx="3.6" ry="2.3" fill="url(#${u}pink)"/>
        <ellipse cx="68.6" cy="75" rx="3.6" ry="2.3" fill="url(#${u}pink)"/>
        <path data-p="mouth" d="" fill="${CLAY.ink[1]}"/>
        <g data-p="brows"><path data-p="browL" d="" fill="none" stroke="url(#${u}plum)" stroke-width="1.9" stroke-linecap="round"/><path data-p="browR" d="" fill="none" stroke="url(#${u}plum)" stroke-width="1.9" stroke-linecap="round"/></g>
      </g>
      <g data-p="spoon" style="display:none">
        <path data-p="spoonH" d="" stroke="url(#${u}spoon)" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      </g>
      <g data-p="bag" style="display:none">
        <path d="M44 51 C36 48 26 47 22 53 L21.6 60" fill="none" stroke="${CLAY.cream[2]}" stroke-width="0.8"/>
        <rect x="17.8" y="59.6" width="7.6" height="8.4" rx="1.4" fill="url(#${u}plum)" transform="rotate(-6 21.6 63.8)"/>
      </g>
    </g>
    <g data-p="steam"><path data-p="w0" d="" fill="none" stroke="#fbfaf6" stroke-width="3.6" stroke-linecap="round"/><path data-p="w1" d="" fill="none" stroke="#fbfaf6" stroke-width="3.6" stroke-linecap="round"/><path data-p="w2" d="" fill="none" stroke="#fbfaf6" stroke-width="3.6" stroke-linecap="round"/></g>
    <g data-p="arm">
      <path data-p="armP" d="" fill="none" stroke="url(#${u}yel)" stroke-width="7.4" stroke-linecap="round"/>
      <g data-p="hand"><circle r="4.6" fill="url(#${u}yel)"/></g>
      <g data-p="bis" style="display:none">
        <circle r="7.6" fill="url(#${u}bis)"/>
        <circle cx="-2.6" cy="-2.4" r="1.2" fill="${CLAY.tea[2]}"/><circle cx="2.8" cy="-.6" r="1.1" fill="${CLAY.tea[2]}"/><circle cx="-.4" cy="3" r="1.2" fill="${CLAY.tea[2]}"/><circle cx="3.6" cy="4" r=".8" fill="${CLAY.tea[2]}"/>
      </g>
    </g>
    <g data-p="zz" style="display:none">${[0, 1, 2].map((i) => `<g data-p="z${i}"><path d="${zPath}" fill="none" stroke="url(#${u}plum)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`).join("")}</g>
   </g>
  </g>`;

  const REST = {
    x: 0, y: 0, rot: 0, swing: 0, sx: 1, sy: 1, hx: 12, hy: 76, handle: 1, handleRot: 0,
    open: 1, happy: 0, shut: 0, mouth: 0, smile: 1, steam: 1, steamH: 1, steamWave: 1, steamUp: 0,
    spoon: 0, bis: 0, bag: 0, brow: 0, zz: 0, tea: 1, slosh: 0, lookX: 0, lookY: 0, shadow: 1, sweep: 0,
  };

  const pose = (state, t, s, seed) => {
    const p = { ...REST };
    const breath = Math.sin((t * TAU) / 3.1);
    p.sy = 1 + 0.018 * breath; p.sx = 1 - 0.012 * breath;
    p.hx = 13 + Math.sin(t * 0.9) * 0.8; p.hy = 77;
    if (state === "working") {
      p.spoon = 1; p.brow = -0.8; p.lookY = 0.55; p.lookX = Math.sin(t * 4.4) * 0.35; p.smile = 0.3; p.steamWave = 1.8; p.sweep = 1;
      p.rot = Math.sin(t * 4.4) * 1.2;
    } else if (state === "request") {
      const rattle = ((s + 0.6) % 3.6) < 0.45 ? 1 : 0;
      const wave = Math.sin(t * 7.5);
      p.y = -3; p.rot = -5 + rattle * Math.sin(t * 60) * 3; p.sy = 1.04;
      p.hx = 9 + wave * 3; p.hy = 26 + Math.abs(wave) * 2;
      p.steamH = 1.5; p.steamWave = 0.3; p.steamUp = 1; p.lookY = -0.4; p.mouth = 0.4; p.brow = 1;
    } else if (state === "done") {
      const hop = s < 1.2 ? bump(s / 0.55) : 0;
      p.y = -7 * hop; p.bis = 1; p.hx = 26; p.hy = 82 - 4 * hop;
      p.happy = s < 2.4 ? 1 : 0; p.open = s < 2.4 ? 0 : 1; p.mouth = s < 2.4 ? 0.55 : 0.15;
      p.steamH = 1.2; p.rot = -3 + Math.sin(t * 1.2) * 1.5;
    } else if (state === "listening") {
      p.rot = -8 + Math.sin(t * 0.9) * 1; p.handle = 1.25; p.handleRot = -10; p.x = 1;
      p.open = 1.15; p.lookX = -0.2; p.lookY = -0.2; p.mouth = 0.1; p.smile = 0.6; p.brow = 0.6; p.steamWave = 0.4; p.steamH = 0.9;
    } else if (state === "speaking") {
      const i = Math.floor(t * 6), f = (t * 6) % 1;
      const amp = hash(i + seed) < 0.22 ? 0 : 0.45 + 0.55 * hash(i * 3.7 + seed);
      const beat = bump(f) * amp;
      p.mouth = beat; p.brow = 0.3 + beat * 0.5; p.sy += beat * 0.03; p.steamH = 0.9 + beat * 0.35; p.rot = Math.sin(t * 1.4) * 2;
      p.hx = 12 + Math.sin(t * 2.4) * 2; p.hy = 66 - Math.sin(t * 2.4) * 6;
    } else if (state === "asleep") {
      const b = Math.sin((t * TAU) / 5);
      p.rot = 6; p.x = -1; p.sy = 0.97 + 0.02 * b; p.open = 0; p.shut = 1; p.mouth = 0.12 + 0.08 * b; p.smile = 0;
      p.steam = 0; p.zz = 1; p.bag = 1; p.tea = 0.75; p.hx = 18; p.hy = 82;
    } else if (state === "walking") {
      const f = (t * 2) % 1, air = f < 0.72 ? bump(f / 0.72) : 0, land = f >= 0.72 ? bump((f - 0.72) / 0.28) : 0;
      p.y = -11 * air; p.sy = 1 - 0.13 * land + 0.06 * air; p.sx = 1 + 0.1 * land - 0.03 * air;
      p.rot = 7 * air; p.slosh = air * 6; p.steamWave = 1.6; p.hx = 10; p.hy = 70 - air * 6; p.lookX = 0.4;
      p.shadow = 1 - air * 0.4;
    } else if (state === "held") {
      p.y = -10; p.swing = Math.sin(t * 2.2) * 8; p.slosh = Math.sin(t * 2.2 - 0.8) * 9;
      p.open = 1.25; p.mouth = 0.75; p.smile = -0.7; p.brow = 1.4; p.steamUp = 1; p.steamH = 1.3; p.steamWave = 2;
      p.hx = 8; p.hy = 52 + Math.sin(t * 6) * 3; p.shadow = 0.5; p.lookY = 0.5;
    } else {
      const g = (t + seed * 5) % 10, kind = Math.floor((t + seed * 5) / 10) % 3;
      if (kind === 0 && g < 2) { const k = bump(g / 2); p.steamH = 1 + 0.5 * k; p.steamWave = 1 + 2 * k; p.rot = -3 * k; }
      if (kind === 1 && g < 2.6) { p.lookX = Math.sin((g / 2.6) * TAU) * 0.8; }
      if (kind === 2 && g < 1.6) { const k = bump(g / 1.6); p.hx = 13 - 6 * k; p.hy = 77 - 20 * k; p.handleRot = 6 * k; }
    }
    return p;
  };

  registerCharacter({
    mount(host) {
      const u = `${SLOT}-${Math.random().toString(36).slice(2, 9)}`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("class", `${SLOT}-oolong`);
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;display:block";
      svg.innerHTML = markup(u);
      host.append(svg);
      const $ = (n) => svg.querySelector(`[data-p="${n}"]`);
      const el = Object.fromEntries(["root", "shadow", "saucer", "cup", "handle", "tea", "teaTop", "swirl", "face", "eyes", "eyeL", "eyeR", "happy", "shut", "mouth",
        "spoon", "spoonH", "bag", "browL", "browR", "steam", "w0", "w1", "w2", "arm", "armP", "hand", "bis", "zz", "z0", "z1", "z2", "warp"].map((n) => [n, $(n)]));
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const seed = Math.random() * 100;
      const t0 = performance.now() - seed * 1000, born = performance.now();
      let state = "idle", since = born, from = null, blendAt = 0, lastFrame = -1;
      let dir = 1, dirFrom = 1, dirAt = -1e9, look = [0, 0], cur = { ...REST };
      let blinkAt = born + 900 + Math.random() * 3000, raf = 0;
      const show = (node, v) => { node.style.display = v > 0.02 ? "" : "none"; };
      const jit = (n, a) => (hash(n * 13.7 + seed) - 0.5) * 2 * a;

      const draw = (p, tt, frameNo, blink) => {
        const k = clamp((tt * 1000 - dirAt) / 250), d = dirFrom + (dir - dirFrom) * inOut(k);
        const jx = jit(frameNo, 0.22), jy = jit(frameNo + 0.5, 0.18), jr = jit(frameNo + 0.25, 0.45);
        el.warp.setAttribute("seed", 1 + (frameNo % 5));
        el.shadow.setAttribute("transform", `translate(50 96.6) scale(${p.shadow * (1 + p.y / 40)} 1) translate(-50 -96.6)`);
        el.root.setAttribute("transform", `translate(${p.x + jx} ${p.y + jy}) rotate(${p.swing} 50 30) translate(50 96) scale(${d} 1) translate(-50 -96)`);
        el.cup.setAttribute("transform", `rotate(${p.rot + jr} 50 89) translate(50 89) scale(${p.sx} ${p.sy}) translate(-50 -89)`);
        el.saucer.setAttribute("transform", `translate(50 93) scale(${1 + (p.sx - 1) * 0.5} 1) rotate(${p.rot * 0.3}) translate(-50 -93)`);
        el.handle.setAttribute("transform", `rotate(${p.handleRot} 76 65) translate(76 65) scale(${p.handle}) translate(-76 -65)`);
        const lx = clamp(p.lookX + look[0], -1, 1), ly = clamp(p.lookY + look[1], -1, 1);
        el.face.setAttribute("transform", `translate(${lx * 2} ${ly * 1.4})`);
        el.eyes.setAttribute("transform", `translate(${lx * 1} ${ly * 0.8})`);
        const open = Math.max(0.1, p.open * blink);
        el.eyeL.setAttribute("transform", `translate(39.6 68) scale(1 ${open}) translate(-39.6 -68)`);
        el.eyeR.setAttribute("transform", `translate(60.4 68) scale(1 ${open}) translate(-60.4 -68)`);
        el.eyes.setAttribute("opacity", clamp(1 - p.happy - p.shut));
        el.happy.setAttribute("opacity", clamp(p.happy)); el.shut.setAttribute("opacity", clamp(p.shut));
        const m = clamp(p.mouth), w = 3.4 - m * 0.8, c = p.smile * 2;
        el.mouth.setAttribute("d", `M${50 - w} 76 Q50 ${76 + c} ${50 + w} 76 Q50 ${76 + c + 1.2 + m * 6} ${50 - w} 76 Z`);
        const bl = p.brow, by = 60.4 - Math.max(0, bl) * 1.6;
        el.browL.setAttribute("d", `M35.6 ${by + Math.min(0, bl) * -1.2} Q39.6 ${by - 1.6 - Math.max(0, bl) * 0.6} 43.4 ${by + Math.min(0, bl) * 1.4}`);
        el.browR.setAttribute("d", `M56.6 ${by + Math.min(0, bl) * 1.4} Q60.4 ${by - 1.6 - Math.max(0, bl) * 0.6} 64.4 ${by + Math.min(0, bl) * -1.2}`);
        el.tea.setAttribute("transform", `translate(50 51.6) rotate(${-p.slosh * 0.5}) scale(1 ${p.tea}) translate(-50 -51.6)`);
        el.teaTop.setAttribute("fill-opacity", p.tea);
        el.swirl.setAttribute("transform", `translate(50 51.6) scale(1 0.3) rotate(${tt * 260 * p.sweep + 40})`);
        el.swirl.style.display = p.sweep > 0.3 ? "" : "none";
        show(el.spoon, p.spoon);
                const sx = 50 + Math.cos(tt * 4.4) * 9, sy = 51.8 + Math.sin(tt * 4.4) * 2;
        const top = [sx - 14, sy - 17];
        el.spoonH.setAttribute("d", `M${sx} ${sy} L${top[0]} ${top[1]}`);
        let hx = p.hx, hy = p.hy;
        if (p.spoon > 0.5) { hx = top[0]; hy = top[1]; }
        el.armP.setAttribute("d", `M22 67 Q${(22 + hx) / 2 - 5} ${(67 + hy) / 2 + 5} ${hx} ${hy}`);
        el.hand.setAttribute("transform", `translate(${hx} ${hy})`);
        el.arm.setAttribute("transform", `rotate(${p.rot} 50 89)`);
        show(el.bis, p.bis); el.bis.setAttribute("transform", `translate(${hx + 1} ${hy - 4}) scale(${p.bis}) rotate(${jr * 6})`);
        show(el.bag, p.bag);
        // steam: rolled clay worms rising from the tea, swapped by hand every frame
        show(el.steam, p.steam);
        el.steam.setAttribute("transform", `rotate(${p.rot * 0.6} 50 89)`);
        [el.w0, el.w1, el.w2].forEach((wp, i) => {
          const bx = 40 + i * 10, by = 47, H = (i === 1 ? 20 : 15) * p.steamH;
          const ph = tt * 2.2 + i * 2.1, A = (2.2 + i % 2) * p.steamWave * (1 - p.steamUp * 0.7);
          const lean = p.slosh * -0.6 + (i - 1) * (3 - p.steamUp * 2.4);
          const x1 = bx + Math.sin(ph) * A, x2 = bx - Math.sin(ph + 1.2) * A + lean * 0.6, x3 = bx + Math.sin(ph + 2.1) * A * 0.6 + lean;
          wp.setAttribute("d", `M${bx} ${by} C${x1} ${by - H * 0.35} ${x2} ${by - H * 0.65} ${x3} ${by - H}`);
          wp.setAttribute("stroke-width", 3.6 - i % 2 * 0.6);
        });
        show(el.zz, p.zz);
        [el.z0, el.z1, el.z2].forEach((z, i) => {
          const q = (tt / 4 + i / 3) % 1;
          z.setAttribute("transform", `translate(${66 + q * 12} ${44 - q * 28}) scale(${0.9 + q * 0.8}) rotate(${jr * 4})`);
          z.setAttribute("opacity", clamp(bump(q) * 1.6) * p.zz);
        });
      };

      const frame = (now) => {
        raf = requestAnimationFrame(frame);
        const frameNo = Math.floor((now - t0) / (1000 / FPS));
        if (frameNo === lastFrame) return;
        lastFrame = frameNo;
        const tq = (frameNo * 1000) / FPS, t = tq / 1000, s = (now - since) / 1000;
        let p = pose(state, t, s, seed);
        if (from) {
          const k = clamp((now - blendAt) / 420), e = back(k), q = {};
          const soft = new Set(["open", "happy", "shut", "zz", "mouth", "spoon", "bis", "bag", "steam", "sweep"]);
          for (const key in p) q[key] = soft.has(key) ? (k < 0.5 ? from[key] : p[key]) : from[key] + (p[key] - from[key]) * e;
          const a = bump(clamp(k / 0.35)); q.sy -= 0.07 * a; q.sx += 0.05 * a;
          p = q; if (k >= 1) from = null;
        }
        cur = p;
        if (now > blinkAt + 170) blinkAt = now + 1700 + Math.random() * 4300;
        const blink = now >= blinkAt && now <= blinkAt + 170 ? 0 : 1;
        draw(p, (now - t0) / 1000, frameNo, blink);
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
