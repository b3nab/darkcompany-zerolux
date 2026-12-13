// Mochi: a soft, heavy little creature with short arms and feet and a cowlick of its own.
// Classic script, no dependencies; see CONTRACT.md.
(() => {
  const SLOT = "mochi", P = "mochi-", NS = "http://www.w3.org/2000/svg";
  const GROUND = 184; // the feet in the drawing's units; the viewBox puts it on the host's bottom edge
  let count = 0;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  const C = { ink: "#0a0b0d", pop: "#1b1e23", input: "#2b2f36", paper: "#ffffff", paperLine: "#d8d5ce", paperText: "#a6a9af", blush: "#ff8a97", amber: "#ffc95c", amberBase: "#ffb42e" };
  const A = { hi: "#98daf2", base: "#62c4ea", ink: "#125e84" };
  const foot = mix(A.base, A.ink, 0.45);
  const CSS = `
    .${P}tap{transform-box:fill-box;transform-origin:50% 10%;animation:${P}tap .32s ease-in-out infinite alternate}
    .${P}tap2{transform-box:fill-box;transform-origin:50% 10%;animation:${P}tap .32s ease-in-out .16s infinite alternate}
    .${P}wave{transform-box:fill-box;transform-origin:50% 95%;animation:${P}wave 1.2s ease-in-out infinite}
    .${P}wave.${P}calm{animation-duration:2.6s}
    .${P}pulse{transform-box:fill-box;transform-origin:center;animation:${P}pulse 1.3s ease-in-out infinite}
    .${P}pulse.${P}calm{animation-duration:3.4s}
    .${P}talk{transform-box:fill-box;transform-origin:center;animation:${P}talk .42s ease-in-out infinite alternate}
    .${P}ripple path{opacity:0;animation:${P}ripple 1.8s ease-out infinite}
    .${P}ripple path:nth-child(2){animation-delay:.3s}.${P}ripple path:nth-child(3){animation-delay:.6s}
    .${P}zz circle{opacity:0;transform-box:fill-box;animation:${P}zz 3.6s ease-out infinite}
    .${P}zz circle:nth-child(2){animation-delay:1.2s}.${P}zz circle:nth-child(3){animation-delay:2.4s}
    .${P}spark{transform-box:fill-box;transform-origin:center;animation:${P}spark 1.6s ease-in-out infinite}
    @keyframes ${P}tap{from{transform:translateY(0)}to{transform:translateY(3px)}}
    @keyframes ${P}wave{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(10deg)}}
    @keyframes ${P}pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.25);opacity:.75}}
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
      return `<ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="${h / 2}" fill="${C.ink}"/><circle cx="${x + w * 0.16}" cy="${y - h * 0.22}" r="${w * 0.22}" fill="#fff" opacity=".95"/><circle cx="${x - w * 0.14}" cy="${y + h * 0.2}" r="${w * 0.1}" fill="#fff" opacity=".7"/>`;
    };
    return `<g class="${o.kind === "open" ? P + "eyes" : ""}">${one(o.l)}${one(o.r)}</g>`;
  };
  const sheet = (x, y, rot) => `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M-13 -17 H7 L13 -11 V17 H-13 Z" fill="${C.paper}" stroke="${C.paperLine}" stroke-width="1.5" stroke-linejoin="round"/><path d="M7 -17 V-11 H13" fill="#eeede8" stroke="${C.paperLine}" stroke-width="1.5" stroke-linejoin="round"/><rect x="-8" y="-9" width="9" height="6" rx="1.5" fill="${A.base}"/><rect x="-8" y="0" width="16" height="2.6" rx="1.3" fill="${C.paperText}"/><rect x="-8" y="6" width="12" height="2.6" rx="1.3" fill="${C.paperText}"/></g>`;
  const zz = (x, y, c) => `<g class="${P}zz">${[0, 1, 2].map(() => `<circle cx="${x}" cy="${y}" r="4.2" fill="none" stroke="${c}" stroke-width="2.4"/>`).join("")}</g>`;
  const ripples = (x, y, side, c, inward) => {
    const s = side === "left" ? -1 : 1;
    const arc = (k) => { const dx = x + s * k * 9; return `<path d="M${dx} ${y - 10 - k * 6} Q${dx + s * (7 + k * 3)} ${y} ${dx} ${y + 10 + k * 6}" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>`; };
    return `<g class="${P}ripple">${(inward ? [2, 1, 0] : [0, 1, 2]).map(arc).join("")}</g>`;
  };
  const blur = (id, sd) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${sd}"/></filter>`;

  const BODY = "M100 66 C136 66 162 90 163 128 C164 160 138 175 100 175 C62 175 36 160 37 128 C38 90 64 66 100 66 Z";
  // Its own cowlick: a soft swirl of the same clay, leaning to one side.
  const TUFT = "M90 72 C86 58 92 44 106 38 C113 35 119 38 118 44 C112 42 106 46 106 54 C106 61 111 66 116 70 C108 68 98 68 90 72 Z";

  /** The drawing for one state. Hooks for the motion: rig, look, eyes, arm-l, arm-r, foot-l, foot-r, tuft. */
  function draw(id, s, o) {
    const asleep = s === "asleep", asks = s === "request", held = s === "held";
    const raised = asks || s === "wave";
    const kind = s === "done" || s === "wave" ? "happy" : asleep ? "closed" : "open";
    const eh = s === "listening" || held ? 27 : s === "working" ? 18 : 24;
    const eyeDown = s === "working" ? 6 : 0;
    const arm = (side, pose) => {
      const p = { down: [side < 0 ? 42 : 158, 140, side * 22], up: [side < 0 ? 40 : 160, 100, side * -24], work: [side < 0 ? 70 : 130, 158, side * -16] }[pose];
      const cls = pose === "work" ? (side < 0 ? P + "tap" : P + "tap2") : pose === "up" && raised ? P + "wave" + (o.calm ? " " + P + "calm" : "") : "";
      return `<g class="${P}${side < 0 ? "arm-l" : "arm-r"}"><g transform="translate(${p[0]} ${p[1]}) rotate(${p[2]})"><g class="${cls}"><rect x="-10.5" y="-16" width="21" height="32" rx="10.5" fill="url(#${id}a)"/><ellipse cx="-3" cy="-8" rx="4" ry="6" fill="#fff" opacity=".25"/></g></g></g>`;
    };
    const poseL = s === "working" ? "work" : s === "done" || held ? "up" : "down";
    const poseR = s === "working" ? "work" : raised || s === "done" || held ? "up" : "down";
    const mouth = {
      speaking: `<ellipse class="${P}talk" cx="100" cy="141" rx="7" ry="6" fill="${C.ink}"/>`,
      done: `<path d="M90 137 Q100 150 110 137 Z" fill="${C.ink}" stroke="${C.ink}" stroke-width="2.4" stroke-linejoin="round"/>`,
      wave: `<path d="M92 138 Q100 147 108 138" fill="none" stroke="${C.ink}" stroke-width="2.8" stroke-linecap="round"/>`,
      request: `<ellipse cx="100" cy="141" rx="3.8" ry="4.4" fill="${C.ink}"/>`,
      held: `<ellipse cx="100" cy="142" rx="5" ry="6" fill="${C.ink}"/>`,
      asleep: `<path d="M96 142 Q100 145 104 142" fill="none" stroke="${C.ink}" stroke-width="2.4" stroke-linecap="round"/>`,
      working: "",
    }[s] ?? `<path d="M94 139 Q97 143 100 139 Q103 143 106 139" fill="none" stroke="${C.ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    const phones = `<g><path d="M52 108 Q54 52 100 52 Q146 52 148 108" fill="none" stroke="${C.input}" stroke-width="6" stroke-linecap="round"/><rect x="40" y="100" width="18" height="30" rx="9" fill="${C.input}"/><rect x="142" y="100" width="18" height="30" rx="9" fill="${C.input}"/><rect x="44" y="106" width="6" height="18" rx="3" fill="${A.hi}" opacity=".9"/><rect x="150" y="106" width="6" height="18" rx="3" fill="${A.hi}" opacity=".9"/></g>`;
    const laptop = `<g><rect x="70" y="141" width="60" height="28" rx="5" fill="${C.pop}"/><rect x="70" y="141" width="60" height="2" rx="1" fill="#fff" opacity=".15"/><circle cx="100" cy="155" r="3.4" fill="${A.hi}"/><path d="M62 167 H138 L142 175 H58 Z" fill="${C.input}"/></g>`;
    // A request: a warm bead of light above the head, plus the raised waving hand.
    const bead = asks ? `<g class="${P}pulse${o.calm ? " " + P + "calm" : ""}"><circle cx="70" cy="44" r="18" fill="${C.amberBase}" opacity=".5" filter="url(#${id}s)"/><circle cx="70" cy="44" r="9" fill="${C.amber}" stroke="#9a5b00" stroke-width="1.6"/><circle cx="67" cy="41" r="2.6" fill="#fff" opacity=".8"/></g>` : "";
    return `<defs><radialGradient id="${id}b" cx=".36" cy=".28" r=".9"><stop offset="0" stop-color="${mix(A.hi, "#ffffff", 0.45)}"/><stop offset=".42" stop-color="${A.hi}"/><stop offset=".82" stop-color="${A.base}"/><stop offset="1" stop-color="${mix(A.base, A.ink, 0.55)}"/></radialGradient>
      <radialGradient id="${id}a" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="${A.hi}"/><stop offset="1" stop-color="${A.base}"/></radialGradient>
      <radialGradient id="${id}o" cx=".5" cy="1" r=".7"><stop offset="0" stop-color="${A.ink}" stop-opacity=".35"/><stop offset="1" stop-color="${A.ink}" stop-opacity="0"/></radialGradient>${blur(id + "s", 4)}</defs>
    <ellipse cx="100" cy="182" rx="${asleep ? 56 : 48}" ry="6" fill="#000" opacity=".22"/>
    <g class="${P}rig"><g transform="${asleep ? "translate(100 178) scale(1.07 .9) translate(-100 -178)" : s === "listening" ? "rotate(-5 100 178)" : ""}">
    <g class="${P}foot-l"><ellipse cx="80" cy="174" rx="16" ry="9" fill="${foot}"/></g><g class="${P}foot-r"><ellipse cx="120" cy="174" rx="16" ry="9" fill="${foot}"/></g>
    ${poseL === "down" ? arm(-1, poseL) : ""}${poseR === "down" ? arm(1, poseR) : ""}
    <g class="${P}tuft"><path d="${TUFT}" fill="url(#${id}a)" stroke="${A.ink}" stroke-opacity=".25" stroke-width="1.2"/></g>
    <path d="${BODY}" fill="url(#${id}b)" stroke="${A.ink}" stroke-opacity=".28" stroke-width="1.5"/>
    <path d="${BODY}" fill="url(#${id}o)"/>
    <ellipse cx="74" cy="80" rx="17" ry="9" transform="rotate(-32 74 80)" fill="#fff" opacity=".42"/>
    ${phones}
    <ellipse cx="66" cy="140" rx="9" ry="5" fill="${C.blush}" opacity="${asleep ? 0.25 : 0.5}"/><ellipse cx="134" cy="140" rx="9" ry="5" fill="${C.blush}" opacity="${asleep ? 0.25 : 0.5}"/>
    <g class="${P}look">${eyes({ l: 81, r: 119, y: (asleep ? 130 : 125) + eyeDown, w: 15, h: eh, kind })}${mouth}</g>
    ${s === "working" ? `<ellipse cx="100" cy="128" rx="42" ry="18" fill="${A.hi}" opacity=".3"/>` + laptop : ""}
    ${poseL === "down" ? "" : arm(-1, poseL)}${poseR === "down" ? "" : arm(1, poseR)}
    ${s === "done" ? sheet(166, 72, 12) : ""}${bead}
    ${s === "listening" ? ripples(30, 112, "left", A.base, true) : ""}${s === "speaking" ? ripples(170, 112, "right", A.base) : ""}
    ${asleep ? zz(146, 70, A.base) : ""}
    </g></g>`;
  }

  registerCharacter({
    mount(host, options = {}) {
      const uid = `${P}${++count}-`;
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", `0 ${GROUND - 200} 200 200`);
      svg.setAttribute("class", `${P}root`);
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Mochi");
      Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible", display: "block" });
      host.append(svg);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const m = { state: "idle", shown: "", dir: 1, lx: 0, ly: 0, looked: -99, ex: 0, ey: 0, sq: 0, sqv: 0, t: Math.random() * 10, phase: 0,
        blinkAt: 1 + Math.random() * 3, blink: -1, gestureAt: 6 + Math.random() * 6, gesture: null, gestureT: 0, since: 0, calm: false, n: null };
      const render = () => {
        const s = m.gesture === "wave" && m.state === "idle" ? "wave" : m.state;
        const key = s + (m.calm ? ":calm" : "");
        if (key === m.shown) return;
        m.shown = key;
        svg.innerHTML = `<style>${CSS}</style>` + draw(uid, s, { calm: m.calm });
        const q = (c) => [...svg.querySelectorAll("." + P + c)];
        m.n = { rig: q("rig")[0], look: q("look"), eyes: q("eyes"), armL: q("arm-l"), armR: q("arm-r"), footL: q("foot-l"), footR: q("foot-r"), tuft: q("tuft") };
        if (still) svg.pauseAnimations?.();
      };
      const apply = (dt) => {
        const t = (m.t += dt), s = m.state;
        // a spring for squash and stretch: positive squashes, negative stretches, volume kept
        m.sqv += (-170 * m.sq - 12 * m.sqv) * dt; m.sq += m.sqv * dt;
        let lift = 0, rot = 0, sx = 1, sy = 1, fl = 0, fr = 0, al = 0, ar = 0, tuft = Math.sin(t * 1.3) * 3;
        const br = Math.sin(t * 1.65);
        sx *= 1 + br * 0.008; sy *= 1 + br * (s === "asleep" ? 0.03 : 0.018);
        if (s === "walking") {
          m.phase += dt * 7.5;
          const s1 = Math.sin(m.phase), c2 = Math.cos(2 * m.phase);
          lift = Math.abs(s1) * 6; rot = s1 * 4.5 + m.dir * 2; sx *= 1 + 0.035 * c2; sy *= 1 - 0.045 * c2;
          fl = -Math.max(0, s1) * 9; fr = -Math.max(0, -s1) * 9; al = s1 * 22; ar = s1 * 22; tuft = -m.dir * 10 + s1 * 4;
        } else if (s === "held") {
          rot = Math.sin(t * 3.2) * 7; sy *= 1.07; sx *= 0.95; fl = 7 + Math.sin(t * 9) * 3; fr = 7 + Math.cos(t * 9) * 3; tuft = Math.sin(t * 3.2 - 0.6) * 12;
        } else if (s === "done") {
          const k = t - m.since;
          if (k < 2) lift = Math.abs(Math.sin(k * 7)) * 16 * (1 - k / 2);
        } else if (s === "idle" && m.gesture === "hop") {
          const k = t - m.gestureT;
          lift = k < 0.5 ? Math.sin(k / 0.5 * Math.PI) * 12 : 0;
        } else if (s === "idle" && m.gesture === "look") {
          rot = Math.sin((t - m.gestureT) * 2) * 4;
        }
        const q = Math.max(-0.25, Math.min(0.28, m.sq));
        sx *= 1 + q * 0.55; sy *= 1 - q;
        // eyes: where the stage says, or where it walks
        const fresh = t - m.looked < 2.5;
        const tx = s === "walking" ? m.dir * 5 : fresh ? m.lx * 6 : m.dir * 1.5, ty = s === "walking" ? 0 : fresh ? m.ly * 4.5 : 0;
        m.ex += (tx - m.ex) * Math.min(1, dt * 9); m.ey += (ty - m.ey) * Math.min(1, dt * 9);
        // blink at uneven intervals, sometimes twice
        if (t > m.blinkAt) { m.blink = t; m.blinkAt = t + (Math.random() < 0.2 ? 0.28 : 2.2 + Math.random() * 4.5); }
        const bk = t - m.blink, lid = bk >= 0 && bk < 0.16 ? 1 - Math.sin((bk / 0.16) * Math.PI) * 0.92 : 1;
        // a gesture of its own now and then: a little hop, a wave, a look around
        if (s === "idle" && t > m.gestureAt && !m.gesture) {
          m.gesture = ["hop", "wave", "look"][Math.floor(Math.random() * 3)]; m.gestureT = t;
          if (m.gesture === "hop") m.sqv += 3; render();
        }
        if (m.gesture && t - m.gestureT > (m.gesture === "wave" ? 1.6 : 1.2)) { m.gesture = null; m.gestureAt = t + 7 + Math.random() * 8; render(); }
        // a request is seen at once, then it calms down
        if (s === "request" && !m.calm && t - m.since > 20) { m.calm = true; render(); }
        const n = m.n;
        n.rig?.setAttribute("transform", `translate(100 178) translate(0 ${(-lift).toFixed(2)}) rotate(${rot.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(-100 -178)`);
        for (const e of n.look) e.setAttribute("transform", `translate(${m.ex.toFixed(2)} ${m.ey.toFixed(2)})`);
        for (const e of n.eyes) e.setAttribute("transform", `translate(0 125) scale(1 ${lid.toFixed(3)}) translate(0 -125)`);
        for (const e of n.armL) e.setAttribute("transform", `rotate(${al.toFixed(1)} 48 126)`);
        for (const e of n.armR) e.setAttribute("transform", `rotate(${ar.toFixed(1)} 152 126)`);
        for (const e of n.footL) e.setAttribute("transform", `translate(0 ${fl.toFixed(1)})`);
        for (const e of n.footR) e.setAttribute("transform", `translate(0 ${fr.toFixed(1)})`);
        for (const e of n.tuft) e.setAttribute("transform", `rotate(${tuft.toFixed(1)} 100 70)`);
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
          // every change of state settles with a small squash
          if (s !== "walking" && m.state !== "walking") m.sqv += s === "done" ? 4 : 2.2;
          m.state = s; m.since = m.t; m.calm = false; m.gesture = null; m.phase = 0;
          render(); if (still) apply(0.016);
        },
        face(direction) { m.dir = direction < 0 ? -1 : 1; },
        look(x, y) { m.lx = Math.max(-1, Math.min(1, x)); m.ly = Math.max(-1, Math.min(1, y)); m.looked = m.t; if (still) apply(0.016); },
        destroy() { if (raf) cancelAnimationFrame(raf); raf = 0; seen = false; io?.disconnect(); svg.remove(); },
      };
    },
  });
})();
