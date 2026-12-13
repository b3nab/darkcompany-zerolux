// Lucciola: a small velvet night creature with glowing eyes that carries its own light at the tip of its tail.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "lucciola", P = "lucciola-", NS = "http://www.w3.org/2000/svg";
  const GROUND = 186;
  let count = 0;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  const C = { ink: "#0a0b0d", pop: "#1b1e23", input: "#2b2f36", paper: "#ffffff", paperLine: "#d8d5ce", paperText: "#a6a9af" };
  const A = { hi: "#98daf2", base: "#62c4ea", ink: "#125e84" };
  const AMBER = { hi: "#ffc95c", base: "#ffb42e", ink: "#9a5b00" };
  const CSS = `
    .${P}tap{transform-box:fill-box;transform-origin:50% 10%;animation:${P}tap .32s ease-in-out infinite alternate}
    .${P}tap2{transform-box:fill-box;transform-origin:50% 10%;animation:${P}tap .32s ease-in-out .16s infinite alternate}
    .${P}pulse{transform-box:fill-box;transform-origin:center;animation:${P}pulse 1.3s ease-in-out infinite}
    .${P}pulse.${P}calm{animation-duration:3.4s}
    .${P}glow{animation:${P}glow 1.3s ease-in-out infinite}
    .${P}talk{transform-box:fill-box;transform-origin:center;animation:${P}talk .42s ease-in-out infinite alternate}
    .${P}ripple path{opacity:0;animation:${P}ripple 1.8s ease-out infinite}
    .${P}ripple path:nth-child(2){animation-delay:.3s}.${P}ripple path:nth-child(3){animation-delay:.6s}
    .${P}zz circle{opacity:0;transform-box:fill-box;animation:${P}zz 3.6s ease-out infinite}
    .${P}zz circle:nth-child(2){animation-delay:1.2s}.${P}zz circle:nth-child(3){animation-delay:2.4s}
    .${P}spark{transform-box:fill-box;transform-origin:center;animation:${P}spark 1.6s ease-in-out infinite}
    @keyframes ${P}tap{from{transform:translateY(0)}to{transform:translateY(3px)}}
    @keyframes ${P}pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.2)}}
    @keyframes ${P}glow{0%,100%{opacity:.55}50%{opacity:1}}
    @keyframes ${P}talk{from{transform:scaleY(.35)}to{transform:scaleY(1)}}
    @keyframes ${P}ripple{0%{opacity:0}20%{opacity:.9}100%{opacity:0}}
    @keyframes ${P}zz{0%{opacity:0;transform:translate(0,6px) scale(.6)}25%{opacity:.9}100%{opacity:0;transform:translate(10px,-26px) scale(1.15)}}
    @keyframes ${P}spark{0%,100%{transform:scale(.8) rotate(0);opacity:.8}50%{transform:scale(1.15) rotate(20deg);opacity:1}}
    @media (prefers-reduced-motion: reduce){svg.${P}root *{animation:none!important}}`;

  const sheet = (x, y, rot) => `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M-13 -17 H7 L13 -11 V17 H-13 Z" fill="${C.paper}" stroke="${C.paperLine}" stroke-width="1.5" stroke-linejoin="round"/><path d="M7 -17 V-11 H13" fill="#eeede8" stroke="${C.paperLine}" stroke-width="1.5" stroke-linejoin="round"/><rect x="-8" y="-9" width="9" height="6" rx="1.5" fill="${A.base}"/><rect x="-8" y="0" width="16" height="2.6" rx="1.3" fill="${C.paperText}"/><rect x="-8" y="6" width="12" height="2.6" rx="1.3" fill="${C.paperText}"/></g>`;
  const zz = (x, y, c) => `<g class="${P}zz">${[0, 1, 2].map(() => `<circle cx="${x}" cy="${y}" r="4.2" fill="none" stroke="${c}" stroke-width="2.4"/>`).join("")}</g>`;
  const ripples = (x, y, side, c, inward) => {
    const s = side === "left" ? -1 : 1;
    const arc = (k) => { const dx = x + s * k * 9; return `<path d="M${dx} ${y - 10 - k * 6} Q${dx + s * (7 + k * 3)} ${y} ${dx} ${y + 10 + k * 6}" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>`; };
    return `<g class="${P}ripple">${(inward ? [2, 1, 0] : [0, 1, 2]).map(arc).join("")}</g>`;
  };
  const spark = (x, y, r, c) => `<path class="${P}spark" d="M${x} ${y - r} Q${x + r * 0.18} ${y - r * 0.18} ${x + r} ${y} Q${x + r * 0.18} ${y + r * 0.18} ${x} ${y + r} Q${x - r * 0.18} ${y + r * 0.18} ${x - r} ${y} Q${x - r * 0.18} ${y - r * 0.18} ${x} ${y - r} Z" fill="${c}"/>`;
  const blur = (id, sd) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${sd}"/></filter>`;

  const BODY = "M98 177 C62 177 42 158 42 131 C42 112 49 99 58 91 C57 84 58 76 63 72 C68 68 75 70 80 76 C86 74.5 92 74 98 74 C104 74 110 74.5 116 76 C121 70 128 68 133 72 C138 76 139 84 138 91 C147 99 154 112 154 131 C154 158 134 177 98 177 Z";
  const REST = ["M140 156 C176 160 190 120 182 90 C176 66 152 58 146 72", [146, 80]];
  const UP = ["M140 156 C180 158 194 104 184 64 C178 40 160 30 152 42", [152, 50]];
  const TAILS = { idle: REST, listening: REST, speaking: REST, walking: REST, working: ["M140 156 C184 156 192 96 164 68 C148 54 124 54 120 66", [120, 74]], request: UP, done: UP,
    held: ["M140 156 C170 164 182 178 176 196 C172 206 160 206 156 198", [156, 194]], asleep: ["M140 160 C162 172 140 186 100 185 C76 184 62 180 56 172", [56, 172]] };

  /** The drawing for one state. Hooks for the motion: rig, look, eyes, tail, foot-l, foot-r. */
  function draw(id, s, o) {
    const asleep = s === "asleep", asks = s === "request", held = s === "held";
    const B = asks ? AMBER : A;
    const tail = TAILS[s] || REST;
    const [bx, by] = tail[1];
    const bulb = asleep ? `<circle cx="${bx}" cy="${by}" r="4" fill="${A.base}" opacity=".55"/>`
      : `<g class="${asks ? P + "pulse" + (o.calm ? " " + P + "calm" : "") : s === "working" ? P + "glow" : ""}"><circle cx="${bx}" cy="${by}" r="${asks ? 20 : 16}" fill="${B.hi}" opacity=".55" filter="url(#${id}s)"/><circle cx="${bx}" cy="${by}" r="${asks ? 9 : 7.5}" fill="#fff"/><circle cx="${bx}" cy="${by}" r="${asks ? 9 : 7.5}" fill="${B.hi}" opacity=".75" stroke="${B.ink}" stroke-width="1.4"/></g>`;
    const glowC = asleep ? A.base : A.hi;
    const ey = 124 + (s === "working" ? 5 : asks ? -4 : 0);
    const eyeW = s === "listening" || held ? 21 : 18, eyeH = s === "listening" || held ? 25 : s === "working" ? 15 : 22;
    const glowEye = (x) => {
      if (s === "done") return `<path d="M${x - 9} ${ey + 3} Q${x} ${ey - 10} ${x + 9} ${ey + 3}" fill="none" stroke="${glowC}" stroke-width="5.5" stroke-linecap="round"/>`;
      if (asleep) return `<path d="M${x - 9} ${ey + 2} Q${x} ${ey + 8} ${x + 9} ${ey + 2}" fill="none" stroke="${glowC}" stroke-width="4" stroke-linecap="round" opacity=".6"/>`;
      return `<ellipse cx="${x}" cy="${ey}" rx="${eyeW / 2}" ry="${eyeH / 2}" fill="url(#${id}e)"/><circle cx="${x + eyeW * 0.16}" cy="${ey - eyeH * 0.2}" r="2.4" fill="#fff"/>`;
    };
    const eyesG = `${asleep ? "" : `<g filter="url(#${id}s)" opacity=".7"><ellipse cx="80" cy="${ey}" rx="12" ry="14" fill="${glowC}"/><ellipse cx="116" cy="${ey}" rx="12" ry="14" fill="${glowC}"/></g>`}<g class="${s === "done" || asleep ? "" : P + "eyes"}">${glowEye(80)}${glowEye(116)}</g>`;
    const mouth = s === "speaking" ? `<ellipse class="${P}talk" cx="98" cy="146" rx="5.5" ry="4" fill="${A.hi}"/>`
      : s === "done" ? `<path d="M91 143 Q98 151 105 143" fill="none" stroke="${A.hi}" stroke-width="3" stroke-linecap="round"/>`
      : asks || held ? `<ellipse cx="99" cy="147" rx="3.4" ry="4" fill="${A.hi}" opacity=".9"/>` : "";
    const paws = s === "working";
    return `<defs><radialGradient id="${id}b" cx="80" cy="96" r="96" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2b2f36"/><stop offset=".55" stop-color="${C.pop}"/><stop offset="1" stop-color="${C.ink}"/></radialGradient>
      <radialGradient id="${id}e" cx=".45" cy=".58" r=".6"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="${mix("#ffffff", glowC, 0.55)}"/><stop offset="1" stop-color="${glowC}"/></radialGradient>
      <radialGradient id="${id}l" cx="${bx}" cy="${by}" r="${asleep ? 30 : 88}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${B.hi}" stop-opacity="${asleep ? 0.2 : 0.58}"/><stop offset="1" stop-color="${B.hi}" stop-opacity="0"/></radialGradient>${blur(id + "s", 4.5)}</defs>
    <ellipse cx="98" cy="184" rx="${asleep ? 58 : 50}" ry="5.5" fill="#000" opacity=".25"/>
    <g class="${P}rig"><g transform="${s === "listening" ? "rotate(-4 98 178)" : asleep ? "translate(98 178) scale(1.05 .93) translate(-98 -178)" : ""}">
      <g class="${P}tail"><path d="${tail[0]}" fill="none" stroke="${C.ink}" stroke-width="12.5" stroke-linecap="round" opacity=".55"/><path d="${tail[0]}" fill="none" stroke="${C.pop}" stroke-width="10" stroke-linecap="round"/><path d="${tail[0]}" fill="none" stroke="url(#${id}l)" stroke-width="10" stroke-linecap="round"/></g>
      <path d="${BODY}" fill="url(#${id}b)" stroke="${C.ink}" stroke-width="1.4"/>
      <path d="${BODY}" fill="none" stroke="#5a626d" stroke-opacity="${asleep ? 0.75 : 0.45}" stroke-width="1.6" transform="translate(98 128) scale(.985) translate(-98 -128)"/>
      <path d="${BODY}" fill="url(#${id}l)"/>
      <path d="M60 104 C64 92 76 84 90 82" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="5" stroke-linecap="round"/>
      <g class="${P}look">${eyesG}${mouth}</g>
      <g class="${P}foot-l"><g class="${paws ? P + "tap" : ""}"><ellipse cx="82" cy="175" rx="11" ry="6.5" fill="#2b2f36" stroke="${C.ink}" stroke-width="1"/></g></g>
      <g class="${P}foot-r"><g class="${paws ? P + "tap2" : ""}"><ellipse cx="114" cy="175" rx="11" ry="6.5" fill="#2b2f36" stroke="${C.ink}" stroke-width="1"/></g></g>
      <g class="${P}tail">${s === "done" ? sheet(bx + 6, by - 6, 14) : ""}${bulb}</g>
      ${s === "done" ? spark(176, 92, 8, A.hi) + spark(40, 86, 6, A.base) : ""}
      ${s === "listening" ? ripples(30, 120, "left", A.base, true) : ""}${s === "speaking" ? ripples(30, 126, "left", A.base) : ""}
      ${asleep ? zz(138, 84, A.base) : ""}
    </g></g>`;
  }

  registerCharacter({
    mount(host) {
      const uid = `${P}${++count}-`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", `0 ${GROUND - 200} 200 200`);
      svg.setAttribute("class", `${P}root`);
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Lucciola");
      Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible", display: "block" });
      host.append(svg);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const m = { state: "idle", shown: "", dir: 1, lx: 0, ly: 0, looked: -99, ex: 0, ey: 0, sq: 0, sqv: 0, t: Math.random() * 10, phase: 0, tail: 0,
        blinkAt: 1 + Math.random() * 3, blink: -1, gestureAt: 5 + Math.random() * 6, gesture: null, gestureT: 0, since: 0, calm: false, n: null };
      const render = () => {
        const key = m.state + (m.calm ? ":calm" : "");
        if (key === m.shown) return;
        m.shown = key;
        svg.innerHTML = `<style>${CSS}</style>` + draw(uid, m.state, { calm: m.calm });
        const q = (c) => [...svg.querySelectorAll("." + P + c)];
        m.n = { rig: q("rig")[0], look: q("look"), eyes: q("eyes"), tail: q("tail"), footL: q("foot-l"), footR: q("foot-r") };
        if (still) svg.pauseAnimations?.();
      };
      const apply = (dt) => {
        const t = (m.t += dt), s = m.state;
        m.sqv += (-170 * m.sq - 12 * m.sqv) * dt; m.sq += m.sqv * dt;
        let lift = 0, rot = 0, sx = 1, sy = 1, fl = 0, fr = 0, tailT = Math.sin(t * 1.1) * 4;
        const br = Math.sin(t * 1.8);
        sx *= 1 + br * 0.01; sy *= 1 + br * (s === "asleep" ? 0.03 : 0.018);
        if (s === "walking") {
          // little hops, the tail swinging behind
          m.phase += dt * 8.5;
          const h = Math.abs(Math.sin(m.phase)), s1 = Math.sin(m.phase);
          lift = h * 11; rot = s1 * 3; sx *= 1 + 0.06 * (1 - h); sy *= 1 - 0.07 * (1 - h);
          fl = -Math.max(0, s1) * 8; fr = -Math.max(0, -s1) * 8; tailT = Math.sin(m.phase - 0.9) * 10 + 6;
        } else if (s === "held") {
          rot = Math.sin(t * 3) * 8; sy *= 1.07; sx *= 0.95; fl = 7 + Math.sin(t * 9) * 3; fr = 7 + Math.cos(t * 9) * 3; tailT = Math.sin(t * 3 - 0.8) * 8;
        } else if (s === "done") {
          const k = t - m.since; if (k < 2) lift = Math.abs(Math.sin(k * 7)) * 14 * (1 - k / 2);
        } else if (s === "idle" && m.gesture === "swish") {
          tailT = Math.sin((t - m.gestureT) * 9) * 16;
        } else if (s === "idle" && m.gesture === "stretch") {
          const k = (t - m.gestureT) / 1.4; sy *= 1 + Math.sin(Math.min(1, k) * Math.PI) * 0.08; sx *= 1 - Math.sin(Math.min(1, k) * Math.PI) * 0.04;
        }
        m.tail += (tailT - m.tail) * Math.min(1, dt * 7);
        const q = Math.max(-0.25, Math.min(0.28, m.sq));
        sx *= 1 + q * 0.55; sy *= 1 - q;
        const flip = -m.dir; // the tail trails behind
        const fresh = t - m.looked < 2.5;
        const tx = s === "walking" ? m.dir * 5 : fresh ? m.lx * 6 : m.dir * 1.5, ty = s === "walking" ? 0 : fresh ? m.ly * 4.5 : 0;
        m.ex += (tx - m.ex) * Math.min(1, dt * 9); m.ey += (ty - m.ey) * Math.min(1, dt * 9);
        if (t > m.blinkAt) { m.blink = t; m.blinkAt = t + (Math.random() < 0.2 ? 0.28 : 2.2 + Math.random() * 4.5); }
        const bk = t - m.blink, lid = bk >= 0 && bk < 0.16 ? 1 - Math.sin((bk / 0.16) * Math.PI) * 0.92 : 1;
        if (s === "idle" && t > m.gestureAt && !m.gesture) { m.gesture = Math.random() < 0.55 ? "swish" : "stretch"; m.gestureT = t; }
        if (m.gesture && t - m.gestureT > 1.4) { m.gesture = null; m.gestureAt = t + 6 + Math.random() * 8; }
        if (s === "request" && !m.calm && t - m.since > 20) { m.calm = true; render(); }
        const n = m.n;
        n.rig?.setAttribute("transform", `translate(98 178) translate(0 ${(-lift).toFixed(2)}) rotate(${(rot * flip).toFixed(2)}) scale(${(sx * flip).toFixed(3)} ${sy.toFixed(3)}) translate(-98 -178)`);
        for (const e of n.look) e.setAttribute("transform", `translate(${(m.ex * flip).toFixed(2)} ${m.ey.toFixed(2)})`);
        for (const e of n.eyes) e.setAttribute("transform", `translate(0 124) scale(1 ${lid.toFixed(3)}) translate(0 -124)`);
        for (const e of n.tail) e.setAttribute("transform", `rotate(${m.tail.toFixed(1)} 140 156)`);
        for (const e of n.footL) e.setAttribute("transform", `translate(0 ${fl.toFixed(1)})`);
        for (const e of n.footR) e.setAttribute("transform", `translate(0 ${fr.toFixed(1)})`);
      };
      let raf = 0, last = 0, seen = true;
      const tick = (now) => {
        raf = 0;
        const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
        apply(dt);
        if (seen) raf = requestAnimationFrame(tick);
      };
      const run = () => { if (!still && seen && !raf) { last = 0; raf = requestAnimationFrame(tick); } };
      const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => {
        seen = es[es.length - 1].isIntersecting;
        if (seen) { svg.unpauseAnimations?.(); run(); } else { svg.pauseAnimations?.(); if (raf) cancelAnimationFrame(raf); raf = 0; }
      }) : null;
      io?.observe(host);
      render(); apply(0.016); run();
      return {
        set(state) {
          const s = ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"].includes(state) ? state : "idle";
          if (s === m.state) return;
          if (s !== "walking" && m.state !== "walking") m.sqv += s === "done" ? 4 : 2.2;
          m.state = s; m.since = m.t; m.calm = false; m.gesture = null; m.phase = 0;
          render(); if (still) apply(0.016);
        },
        face(direction) { m.dir = direction < 0 ? -1 : 1; if (still) apply(0.016); },
        look(x, y) { m.lx = Math.max(-1, Math.min(1, x)); m.ly = Math.max(-1, Math.min(1, y)); m.looked = m.t; if (still) apply(0.016); },
        destroy() { if (raf) cancelAnimationFrame(raf); raf = 0; seen = false; io?.disconnect(); svg.remove(); },
      };
    },
  });
})();
