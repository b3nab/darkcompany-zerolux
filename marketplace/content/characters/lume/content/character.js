// Lume: a small sprite made of light, with a flame-like wisp and a moon that circles it on a ring.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "lume", P = "lume-", NS = "http://www.w3.org/2000/svg";
  const GROUND = 194; // its shadow on the ground; the body floats above it
  let count = 0;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  const C = { ink: "#0a0b0d", amber: "#ffc95c", amberBase: "#ffb42e", amberInk: "#9a5b00" };
  const A = { hi: "#98daf2", base: "#62c4ea", ink: "#125e84" };
  const CSS = `
    .${P}pulse{transform-box:fill-box;transform-origin:center;animation:${P}pulse 1.3s ease-in-out infinite}
    .${P}pulse.${P}calm{animation-duration:3.4s}
    .${P}talk{transform-box:fill-box;transform-origin:center;animation:${P}talk .42s ease-in-out infinite alternate}
    .${P}ripple path{opacity:0;animation:${P}ripple 1.8s ease-out infinite}
    .${P}ripple path:nth-child(2){animation-delay:.3s}.${P}ripple path:nth-child(3){animation-delay:.6s}
    .${P}zz circle{opacity:0;transform-box:fill-box;animation:${P}zz 3.6s ease-out infinite}
    .${P}zz circle:nth-child(2){animation-delay:1.2s}.${P}zz circle:nth-child(3){animation-delay:2.4s}
    .${P}spark{transform-box:fill-box;transform-origin:center;animation:${P}spark 1.6s ease-in-out infinite}
    @keyframes ${P}pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.2)}}
    @keyframes ${P}talk{from{transform:scaleY(.35)}to{transform:scaleY(1)}}
    @keyframes ${P}ripple{0%{opacity:0}20%{opacity:.9}100%{opacity:0}}
    @keyframes ${P}zz{0%{opacity:0;transform:translate(0,6px) scale(.6)}25%{opacity:.9}100%{opacity:0;transform:translate(10px,-26px) scale(1.15)}}
    @keyframes ${P}spark{0%,100%{transform:scale(.8) rotate(0);opacity:.8}50%{transform:scale(1.15) rotate(20deg);opacity:1}}
    @media (prefers-reduced-motion: reduce){svg.${P}root *{animation:none!important}}`;

  const eyes = (o) => {
    const one = (x) => {
      const y = o.y, w = o.w, h = o.h;
      if (o.kind === "happy") return `<path d="M${x - w * 0.85} ${y + h * 0.12} Q${x} ${y - h * 0.5} ${x + w * 0.85} ${y + h * 0.12}" fill="none" stroke="${C.ink}" stroke-width="${w * 0.5}" stroke-linecap="round"/>`;
      if (o.kind === "closed") return `<path d="M${x - w * 0.85} ${y} Q${x} ${y + h * 0.36} ${x + w * 0.85} ${y}" fill="none" stroke="${C.ink}" stroke-width="${w * 0.42}" stroke-linecap="round"/>`;
      return `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${w / 2}" fill="${C.ink}"/><circle cx="${x + w * 0.16}" cy="${y - h * 0.22}" r="${w * 0.22}" fill="#fff" opacity=".95"/><circle cx="${x - w * 0.14}" cy="${y + h * 0.2}" r="${w * 0.1}" fill="#fff" opacity=".7"/>`;
    };
    return `<g class="${o.kind === "open" ? P + "eyes" : ""}">${one(o.l)}${one(o.r)}</g>`;
  };
  const zz = (x, y, c) => `<g class="${P}zz">${[0, 1, 2].map(() => `<circle cx="${x}" cy="${y}" r="4.2" fill="none" stroke="${c}" stroke-width="2.4"/>`).join("")}</g>`;
  const ripples = (x, y, side, c, inward) => {
    const s = side === "left" ? -1 : 1;
    const arc = (k) => { const dx = x + s * k * 9; return `<path d="M${dx} ${y - 10 - k * 6} Q${dx + s * (7 + k * 3)} ${y} ${dx} ${y + 10 + k * 6}" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>`; };
    return `<g class="${P}ripple">${(inward ? [2, 1, 0] : [0, 1, 2]).map(arc).join("")}</g>`;
  };
  const spark = (x, y, r, c) => `<path class="${P}spark" d="M${x} ${y - r} Q${x + r * 0.18} ${y - r * 0.18} ${x + r} ${y} Q${x + r * 0.18} ${y + r * 0.18} ${x} ${y + r} Q${x - r * 0.18} ${y + r * 0.18} ${x - r} ${y} Q${x - r * 0.18} ${y - r * 0.18} ${x} ${y - r} Z" fill="${c}"/>`;
  const blur = (id, sd) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${sd}"/></filter>`;

  const BODY = "M100 174 C69 174 50 153 50 126 C50 98 71 78 100 78 C129 78 150 98 150 126 C150 153 131 174 100 174 Z";
  const WISP = "M80 88 C76 72 82 60 94 53 C102 48 105 41 101 33 C100.4 31.6 101.6 30.6 103 31.4 C115 38 121 50 117 63 C114.6 71 116 77 121 83 C108 78 93 79 80 88 Z";
  const ORBIT = "M172 140 A72 16 0 1 1 28 140 A72 16 0 1 1 172 140";

  /** The drawing for one state. Hooks for the motion: rig, look, eyes, wisp, shadow. */
  function draw(id, s, o) {
    const asleep = s === "asleep", asks = s === "request", held = s === "held";
    const kind = s === "done" || s === "wave" ? "happy" : asleep ? "closed" : "open";
    const eh = s === "listening" || held ? 24 : s === "working" ? 16 : 20;
    const eyeDown = s === "working" ? 4 : asks ? -4 : 0;
    const core = asleep ? A.hi : "#ffffff";
    const ring = asks ? C.amberBase : A.base;
    const ringT = `transform="rotate(-11 100 140)"`;
    // The ring is whole; a small moon goes round it, slowly at rest and fast at work.
    const dur = s === "working" ? 2.4 : held ? 1.2 : 9;
    const moon = asleep
      ? `<circle cx="172" cy="140" r="6" fill="${A.base}" opacity=".5"/>`
      : `<g><circle r="10" fill="${A.hi}" opacity=".5" filter="url(#${id}s)"/><circle r="6.2" fill="${core}" stroke="${A.ink}" stroke-opacity=".45" stroke-width="1.2"/>
         <animateMotion dur="${dur}s" repeatCount="indefinite" path="${ORBIT}"/><animate attributeName="opacity" dur="${dur}s" repeatCount="indefinite" values="1;1;.3;.3;1" keyTimes="0;.48;.52;.97;1"/></g>`;
    const lamp = asks ? `<g class="${P}pulse${o.calm ? " " + P + "calm" : ""}"><circle cx="70" cy="42" r="18" fill="${C.amberBase}" opacity=".5" filter="url(#${id}s)"/><circle cx="70" cy="42" r="9.5" fill="#fff"/><circle cx="70" cy="42" r="9.5" fill="${C.amber}" opacity=".75" stroke="${C.amberInk}" stroke-width="1.4"/></g>` : "";
    const mouth = s === "speaking" ? `<ellipse class="${P}talk" cx="100" cy="143" rx="6" ry="4.6" fill="${C.ink}"/>`
      : s === "done" ? `<path d="M93 139 Q100 146 107 139" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`
      : held ? `<ellipse cx="100" cy="144" rx="4.5" ry="5.5" fill="${C.ink}"/>` : "";
    return `<defs><radialGradient id="${id}b" cx="98" cy="134" r="66" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${core}"/><stop offset=".3" stop-color="${asleep ? A.base : mix("#ffffff", A.hi, 0.35)}"/><stop offset=".72" stop-color="${asleep ? mix(A.base, A.ink, 0.4) : A.hi}"/><stop offset="1" stop-color="${asleep ? A.ink : A.base}"/></radialGradient>
      <radialGradient id="${id}h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>${blur(id + "g", 13)}${blur(id + "s", 4)}</defs>
    <g class="${P}shadow"><ellipse cx="100" cy="190" rx="${asleep ? 44 : 36}" ry="5" fill="${A.ink}" opacity=".28" filter="url(#${id}s)"/></g>
    <g class="${P}rig"><g transform="${asleep ? "translate(0 10) scale(1 .96)" : ""}" transform-origin="100 178">
      ${asleep ? "" : `<ellipse cx="100" cy="122" rx="60" ry="58" fill="${asks ? C.amber : A.hi}" opacity=".3" filter="url(#${id}g)"/>`}
      <g ${ringT}><path d="M28 140 A72 16 0 0 1 172 140" fill="none" stroke="${ring}" stroke-width="3.2" stroke-linecap="round" opacity="${asleep ? 0.18 : 0.5}"/></g>
      <g opacity="${asleep ? 0.85 : 1}"><g class="${P}wisp"><path d="${WISP}" fill="url(#${id}b)" stroke="${A.ink}" stroke-opacity=".45" stroke-width="1.6"/></g><path d="${BODY}" fill="url(#${id}b)" stroke="${A.ink}" stroke-opacity=".45" stroke-width="1.6"/><g class="${P}wisp"><path d="${WISP}" fill="url(#${id}b)"/></g></g>
      <ellipse cx="80" cy="100" rx="14" ry="8" transform="rotate(-35 80 100)" fill="url(#${id}h)" opacity="${asleep ? 0.3 : 0.9}"/>
      <g class="${P}look">${eyes({ l: 85, r: 115, y: 124 + eyeDown, w: 11, h: eh, kind })}${mouth}</g>
      <g ${ringT}><path d="M172 140 A72 16 0 0 1 28 140" fill="none" stroke="${ring}" stroke-width="4" stroke-linecap="round" opacity="${asleep ? 0.3 : 1}"/>${moon}</g>${lamp}
      ${s === "done" ? spark(152, 58, 11, A.hi) + spark(168, 80, 6, "#fff") + spark(46, 70, 7, A.base) : ""}
      ${s === "listening" ? ripples(36, 118, "left", A.base, true) : ""}${s === "speaking" ? ripples(166, 118, "right", A.base) : ""}
      ${asleep ? zz(142, 80, A.base) : ""}
    </g></g>`;
  }

  registerCharacter({
    mount(host) {
      const uid = `${P}${++count}-`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", `0 ${GROUND - 200} 200 200`);
      svg.setAttribute("class", `${P}root`);
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Lume");
      Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible", display: "block" });
      host.append(svg);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const m = { state: "idle", shown: "", dir: 1, lx: 0, ly: 0, looked: -99, ex: 0, ey: 0, sq: 0, sqv: 0, t: Math.random() * 10, lean: 0, wisp: 0, hover: 12,
        blinkAt: 1 + Math.random() * 3, blink: -1, gestureAt: 5 + Math.random() * 6, gesture: null, gestureT: 0, since: 0, calm: false, n: null };
      const render = () => {
        const key = m.state + (m.calm ? ":calm" : "");
        if (key === m.shown) return;
        m.shown = key;
        svg.innerHTML = `<style>${CSS}</style>` + draw(uid, m.state, { calm: m.calm });
        const q = (c) => [...svg.querySelectorAll("." + P + c)];
        m.n = { rig: q("rig")[0], look: q("look"), eyes: q("eyes"), wisp: q("wisp"), shadow: q("shadow")[0] };
        if (still) svg.pauseAnimations?.();
      };
      const apply = (dt) => {
        const t = (m.t += dt), s = m.state;
        m.sqv += (-150 * m.sq - 11 * m.sqv) * dt; m.sq += m.sqv * dt;
        // it floats: higher when it travels, lower and steady when it rests on something
        const low = s === "asleep" || s === "working";
        m.hover += ((low ? 2 : s === "walking" ? 18 : 12) - m.hover) * Math.min(1, dt * 2.5);
        let lift = m.hover + (low ? 0 : Math.sin(t * 2.2) * 4), rot = 0, sx = 1, sy = 1, wispT = Math.sin(t * 3.1) * 4;
        const br = Math.sin(t * 1.5);
        sx *= 1 + br * 0.012; sy *= 1 + br * 0.02;
        if (s === "walking") { rot = m.dir * 9; sx *= 1.04; sy *= 0.97; wispT = -m.dir * 16 + Math.sin(t * 7) * 4; }
        else if (s === "held") { rot = Math.sin(t * 2.6) * 9; sy *= 1.05; sx *= 0.96; wispT = Math.sin(t * 8) * 14; lift = 4; }
        else if (s === "done") { const k = t - m.since; if (k < 2.2) lift += Math.abs(Math.sin(k * 5.5)) * 14 * (1 - k / 2.2); rot = Math.sin(k * 5.5) * 4 * Math.max(0, 1 - k / 2.2); }
        else if (s === "idle" && m.gesture === "twirl") { const k = t - m.gestureT; rot = Math.sin(k * Math.PI) * 10; wispT = -Math.sin(k * Math.PI * 2) * 22; }
        else if (s === "idle" && m.gesture === "rise") { const k = t - m.gestureT; lift += Math.sin(Math.min(1, k) * Math.PI) * 14; }
        m.lean += (rot - m.lean) * Math.min(1, dt * 5);
        // the wisp follows a little late, like a flame
        m.wisp += (wispT - m.wisp) * Math.min(1, dt * 6);
        const q = Math.max(-0.2, Math.min(0.22, m.sq));
        sx *= 1 + q * 0.5; sy *= 1 - q;
        const fresh = t - m.looked < 2.5;
        const tx = s === "walking" ? m.dir * 5 : fresh ? m.lx * 6 : m.dir * 1.5, ty = s === "walking" ? 0 : fresh ? m.ly * 4.5 : 0;
        m.ex += (tx - m.ex) * Math.min(1, dt * 9); m.ey += (ty - m.ey) * Math.min(1, dt * 9);
        if (t > m.blinkAt) { m.blink = t; m.blinkAt = t + (Math.random() < 0.2 ? 0.28 : 2.2 + Math.random() * 4.5); }
        const bk = t - m.blink, lid = bk >= 0 && bk < 0.16 ? 1 - Math.sin((bk / 0.16) * Math.PI) * 0.92 : 1;
        if (s === "idle" && t > m.gestureAt && !m.gesture) { m.gesture = Math.random() < 0.5 ? "twirl" : "rise"; m.gestureT = t; }
        if (m.gesture && t - m.gestureT > 1.1) { m.gesture = null; m.gestureAt = t + 6 + Math.random() * 8; }
        if (s === "request" && !m.calm && t - m.since > 20) { m.calm = true; render(); }
        const n = m.n;
        n.rig?.setAttribute("transform", `translate(100 178) translate(0 ${(-lift).toFixed(2)}) rotate(${m.lean.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(-100 -178)`);
        // the shadow stays on the ground and shrinks as it rises
        const sh = Math.max(0.45, 1 - lift / 70);
        n.shadow?.setAttribute("transform", `translate(100 190) scale(${sh.toFixed(3)}) translate(-100 -190)`);
        n.shadow?.setAttribute("opacity", (0.4 + sh * 0.6).toFixed(2));
        for (const e of n.look) e.setAttribute("transform", `translate(${m.ex.toFixed(2)} ${m.ey.toFixed(2)})`);
        for (const e of n.eyes) e.setAttribute("transform", `translate(0 124) scale(1 ${lid.toFixed(3)}) translate(0 -124)`);
        for (const e of n.wisp) e.setAttribute("transform", `rotate(${m.wisp.toFixed(1)} 100 86)`);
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
          if (s !== "walking" && m.state !== "walking") m.sqv += s === "done" ? 3 : 1.8;
          m.state = s; m.since = m.t; m.calm = false; m.gesture = null;
          render(); if (still) { m.hover = s === "asleep" || s === "working" ? 2 : 12; apply(0.016); }
        },
        face(direction) { m.dir = direction < 0 ? -1 : 1; },
        look(x, y) { m.lx = Math.max(-1, Math.min(1, x)); m.ly = Math.max(-1, Math.min(1, y)); m.looked = m.t; if (still) apply(0.016); },
        destroy() { if (raf) cancelAnimationFrame(raf); raf = 0; seen = false; io?.disconnect(); svg.remove(); },
      };
    },
  });
})();
