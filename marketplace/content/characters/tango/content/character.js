// Tango, a toucan: a round bird behind an enormous beak. Soft vector, feathers, light from the top left.
(() => {
  const SLOT = "a3";
  const NS = "http://www.w3.org/2000/svg";
  let count = 0;

  // ---- The rig: every pose value springs toward its target, so moves anticipate, overshoot and settle.
  function rig(host, spec) {
    const id = `${SLOT}x${++count}x${Math.random().toString(36).slice(2, 7)}`;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 200 200");
    svg.setAttribute("class", `${SLOT}-character`);
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;overflow:hidden;pointer-events:none";
    svg.innerHTML = spec.markup(id);
    host.append(svg);
    const el = {};
    for (const node of svg.querySelectorAll("[data-p]")) el[node.getAttribute("data-p")] = node;
    const x = { fx: 1, ...spec.rest }, v = {};
    for (const k in x) v[k] = 0;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const c = { state: "idle", t: 0, since: 0, face: 1, look: [0, 0], blink: 0, g: 0, gk: 0, seed: Math.random() * 50 };
    let nextBlink = 0.6 + Math.random() * 2.5, blinkAt = -9, nextGesture = 4 + Math.random() * 6, gestureAt = -99, gestureLen = 1;
    let raf = 0, last = 0, fresh = true;
    const goal = () => ({ ...spec.rest, ...spec.pose(c.state, c), fx: c.face });
    const draw = () => spec.apply(el, x, c);
    const snap = () => { Object.assign(x, goal()); for (const k in v) v[k] = 0; draw(); };
    const tick = (dt) => {
      c.t += dt; c.since += dt;
      if (c.t >= nextBlink) { blinkAt = c.t; nextBlink = c.t + (Math.random() < 0.18 ? 0.28 : 1.8 + Math.random() * 4.5); }
      const b = c.t - blinkAt;
      c.blink = b < 0.07 ? b / 0.07 : b < 0.1 ? 1 : b < 0.24 ? 1 - (b - 0.1) / 0.14 : 0;
      if (c.state === "idle" && c.t >= nextGesture) { gestureAt = c.t; c.gk = Math.floor(Math.random() * spec.gestures); gestureLen = 1.6 + Math.random() * 0.8; nextGesture = c.t + 6 + Math.random() * 9; }
      const g = (c.t - gestureAt) / gestureLen;
      c.g = g > 0 && g < 1 && c.state === "idle" ? Math.sin(g * Math.PI) : 0;
      c.gp = g;
      const T = goal();
      for (const k in T) {
        if (!(k in x) || !(k in v)) { if (!(k in x)) x[k] = T[k]; v[k] = 0; }
        const K = (spec.stiff && spec.stiff[k]) || 190, D = (spec.damp && spec.damp[k]) || 2 * Math.sqrt(K) * 0.62;
        v[k] += (K * (T[k] - x[k]) - D * v[k]) * dt;
        x[k] += v[k] * dt;
      }
    };
    const loop = (now) => {
      if (still.matches) { raf = 0; fresh = false; snap(); return; }
      raf = requestAnimationFrame(loop);
      if (fresh) { fresh = false; last = now; snap(); return; }
      let dt = Math.min(0.1, (now - last) / 1000); last = now;
      while (dt > 0) { const s = Math.min(dt, 1 / 90); tick(s); dt -= s; }
      draw();
    };
    const wake = () => { if (!still.matches && raf === 0) { fresh = true; raf = requestAnimationFrame(loop); } else snap(); };
    still.addEventListener("change", wake);
    raf = requestAnimationFrame(loop);
    snap();
    return {
      set(state) {
        const next = spec.states.includes(state) ? state : "idle";
        if (next === c.state) return;
        const prev = c.state; c.state = next; c.since = 0;
        if (still.matches || fresh) snap(); else if (spec.kick) spec.kick(v, next, prev);
      },
      face(direction) { c.face = direction < 0 ? -1 : 1; if (still.matches) snap(); },
      look(lx, ly) { c.look = [Math.max(-1, Math.min(1, +lx || 0)), Math.max(-1, Math.min(1, +ly || 0))]; if (still.matches) snap(); },
      destroy() { cancelAnimationFrame(raf); raf = -1; still.removeEventListener("change", wake); svg.remove(); },
    };
  }

  // ---- Tango
  const C = {
    body: "#262a62", bodyLight: "#5864c2", bodyShade: "#12132f", ink: "#0d0e24", rim: "#a9bbff",
    bib: "#fff2bf", bibDeep: "#ffcf4a", band: "#ec4b35",
    beak: "#ffd23a", beakMid: "#ff9324", beakTip: "#e8452f", beakInk: "#8a3410",
    ring: "#45c6e6", ringDeep: "#1a86b2", foot: "#6f9fb8", berry: "#e2384f", leaf: "#58b04a",
  };
  const S = Math.sin, PI = Math.PI;
  const wave = (t, f, p = 0) => S(t * 2 * PI * f + p);

  const BODY = "M78 72 C112 72 128 100 128 132 C128 166 108 186 80 186 C50 186 30 166 30 134 C30 100 46 72 78 72 Z";
  const BIB = "M96 78 C112 84 122 98 124 116 C126 132 120 146 108 152 C100 140 92 126 90 110 C88 98 90 86 96 78 Z";
  const UPPER = "M100 80 C132 68 172 74 193 104 C194 107 191 109 188 108 C160 98 132 98 104 104 Z";
  const LOWER = "M104 104 C132 100 162 102 188 110 C186 115 180 117 172 117 C148 118 124 118 106 114 Z";

  const feather = (x, y, r) => `<path d="M${x - r} ${y} q${r} ${r * 1.1} ${2 * r} 0" fill="none" stroke="${C.bodyLight}" stroke-width="1.5" stroke-linecap="round" opacity=".35"/>`;

  const markup = (id) => `
  <defs>
    <radialGradient id="${id}body" cx=".34" cy=".26" r=".95"><stop offset="0" stop-color="${C.bodyLight}"/><stop offset=".5" stop-color="${C.body}"/><stop offset="1" stop-color="${C.bodyShade}"/></radialGradient>
    <radialGradient id="${id}wing" cx=".3" cy=".2" r="1"><stop offset="0" stop-color="#3a3f86"/><stop offset="1" stop-color="${C.bodyShade}"/></radialGradient>
    <linearGradient id="${id}bib" x1="0" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="${C.bib}"/><stop offset="1" stop-color="${C.bibDeep}"/></linearGradient>
    <linearGradient id="${id}beak" x1="0" y1="0" x2="1" y2=".25"><stop offset="0" stop-color="${C.beak}"/><stop offset=".62" stop-color="${C.beakMid}"/><stop offset="1" stop-color="${C.beakTip}"/></linearGradient>
    <linearGradient id="${id}beakLow" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.beakMid}"/><stop offset="1" stop-color="${C.beakTip}"/></linearGradient>
    <radialGradient id="${id}ring" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#9fe8f7"/><stop offset=".55" stop-color="${C.ring}"/><stop offset="1" stop-color="${C.ringDeep}"/></radialGradient>
    <radialGradient id="${id}berry" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#ff9aa6"/><stop offset=".45" stop-color="${C.berry}"/><stop offset="1" stop-color="#8e1830"/></radialGradient>
    <radialGradient id="${id}shadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".32"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}rim" x1="0" y1="0" x2="1" y2=".6"><stop offset=".5" stop-color="${C.rim}" stop-opacity="0"/><stop offset="1" stop-color="${C.rim}" stop-opacity=".9"/></linearGradient>
    <linearGradient id="${id}rimL" x1="1" y1="0" x2="0" y2=".5"><stop offset=".55" stop-color="${C.rim}" stop-opacity="0"/><stop offset="1" stop-color="${C.rim}" stop-opacity=".55"/></linearGradient>
    <clipPath id="${id}bodyClip"><path d="${BODY}"/></clipPath>
    <clipPath id="${id}eyeClip"><circle cx="87" cy="95" r="9.6"/></clipPath>
  </defs>
  <ellipse data-p="shadow" cx="80" cy="196" rx="46" ry="5" fill="url(#${id}shadow)"/>
  <g data-p="root">
    <g data-p="tail"><path d="M44 160 C30 172 22 186 20 196 L40 196 C44 186 50 176 58 168 Z" fill="${C.body}" stroke="${C.ink}" stroke-opacity=".7" stroke-width="2" stroke-linejoin="round"/>
      <path d="M22 192 L40 192" stroke="${C.rim}" stroke-opacity=".4" stroke-width="2"/></g>
    <g data-p="footL"><path d="M68 184 v8 M68 192 l-7 4 M68 192 l7 4 M68 192 l1 5" stroke="${C.foot}" stroke-width="4" stroke-linecap="round" fill="none"/></g>
    <g data-p="footR"><path d="M90 184 v8 M90 192 l-7 4 M90 192 l7 4 M90 192 l1 5" stroke="${C.foot}" stroke-width="4" stroke-linecap="round" fill="none"/></g>
    <g data-p="bird">
      <path d="${BODY}" fill="url(#${id}body)" stroke="${C.ink}" stroke-opacity=".75" stroke-width="2.4"/>
      <g clip-path="url(#${id}bodyClip)">
        <path d="${BIB}" fill="url(#${id}bib)"/>
        <path d="M108 152 C100 140 92 126 90 110" fill="none" stroke="${C.band}" stroke-width="5" stroke-linecap="round"/>
        <path d="M86 186 C92 176 102 170 112 170 L120 186 Z" fill="${C.band}"/>
        ${feather(60, 150, 6)}${feather(74, 160, 6)}${feather(52, 132, 5)}${feather(88, 168, 5)}${feather(66, 172, 5)}
        <path d="${BODY}" fill="none" stroke="url(#${id}rim)" stroke-width="6"/>
        <path d="${BODY}" fill="none" stroke="url(#${id}rimL)" stroke-width="4"/>
        <ellipse cx="60" cy="88" rx="16" ry="8" transform="rotate(-30 60 88)" fill="#fff" opacity=".2"/>
      </g>
      <g data-p="eye">
        <ellipse cx="87" cy="95" rx="15.5" ry="15" fill="url(#${id}ring)" stroke="${C.ringDeep}" stroke-width="1.4"/>
        <g data-p="eyeOpen">
          <circle cx="87" cy="95" r="9.6" fill="#0b0b18"/>
          <g clip-path="url(#${id}eyeClip)">
            <g data-p="pupil"><circle cx="87" cy="95" r="6.6" fill="#2b2f6a"/><circle cx="87" cy="95" r="4.6" fill="#05050c"/>
              <circle cx="90.4" cy="91.4" r="3.4" fill="#fff"/><circle cx="83.6" cy="98.6" r="1.5" fill="#fff" opacity=".8"/></g>
            <rect data-p="lid" x="75" y="83" width="24" height="0" fill="${C.ringDeep}"/>
            <path data-p="lash" d="M0 0" stroke="#05050c" stroke-width="2.4" stroke-linecap="round"/>
          </g>
        </g>
        <path data-p="eyeHappy" d="M79 98 Q87 87 95 98" fill="none" stroke="#0b0b18" stroke-width="3.4" stroke-linecap="round" opacity="0"/>
        <path data-p="eyeShut" d="M79 95 Q87 101 95 95" fill="none" stroke="#0b0b18" stroke-width="3.2" stroke-linecap="round" opacity="0"/>
      </g>
      <g data-p="wing">
        <path d="M60 106 C82 108 92 136 84 160 C78 176 62 184 48 178 C38 160 40 120 60 106 Z" fill="url(#${id}wing)" stroke="${C.ink}" stroke-opacity=".8" stroke-width="2" stroke-linejoin="round"/>
        <path d="M50 176 q4 -10 10 -6 q2 -10 10 -6 q2 -10 10 -8" fill="none" stroke="${C.bodyLight}" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>
        <path d="M54 130 q6 6 12 2 M52 146 q7 6 14 2" fill="none" stroke="${C.bodyLight}" stroke-width="1.4" stroke-linecap="round" opacity=".4"/>
        <path d="M60 106 C82 108 92 136 84 160" fill="none" stroke="${C.rim}" stroke-width="2" opacity=".45"/>
      </g>
      <g data-p="raised" opacity="0">
        <path d="M62 120 C46 104 30 80 24 54 C22 45 30 41 35 47 C35 38 45 36 47 45 C49 37 59 38 59 47 C63 70 72 94 76 114 Z" fill="url(#${id}wing)" stroke="${C.ink}" stroke-opacity=".8" stroke-width="2" stroke-linejoin="round"/>
        <path d="M35 47 C40 66 50 86 62 104 M47 45 C52 64 60 84 68 104" fill="none" stroke="${C.bodyLight}" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>
        <path d="M24 54 C30 80 46 104 62 120" fill="none" stroke="${C.rim}" stroke-width="2" opacity=".5"/>
      </g>
      <g data-p="beak">
        <g data-p="lower"><path d="${LOWER}" fill="url(#${id}beakLow)" stroke="${C.beakInk}" stroke-width="1.8" stroke-linejoin="round"/>
          <path d="M110 112 C140 114 164 113 180 113" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="2"/></g>
        <path d="${UPPER}" fill="url(#${id}beak)" stroke="${C.beakInk}" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M108 84 C134 74 166 78 184 96" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M101 80 C104 88 104 98 104 104" fill="none" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/>
        <g data-p="held" opacity="0">
          <circle cx="194" cy="112" r="8.5" fill="url(#${id}berry)" stroke="#7a1427" stroke-width="1.2"/>
          <path d="M193 104 q3 -6 8 -5 q-2 5 -8 5" fill="${C.leaf}"/>
        </g>
      </g>
    </g>
    <g data-p="toss" opacity="0">
      <circle r="8" fill="url(#${id}berry)" stroke="#7a1427" stroke-width="1.2"/>
      <path d="M-1 -8 q3 -6 8 -5 q-2 5 -8 5" fill="${C.leaf}"/>
    </g>
    <g data-p="spark" opacity="0" fill="#fff">
      <path d="M186 86 q1.4 6 7 7 q-5.6 1 -7 7 q-1.4 -6 -7 -7 q5.6 -1 7 -7Z"/>
    </g>
    <g data-p="zz" fill="none" stroke="${C.beak}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
      ${[0, 1, 2].map((i) => `<path data-p="z${i}" d="M-5 -5 H5 L-5 5 H5"/>`).join("")}
    </g>
  </g>`;

  const rest = {
    sx: 1, sy: 1, lift: 0, tilt: 0, beak: 0, bo: 0, wing: 0, wingOpen: 0, tail: 0, lx: 0, ly: 0, lid: 0, eyeS: 1,
    happy: 0, shut: 0, held: 0, toss: 0, fL: 0, fR: 0, spark: 0, zz: 0,
  };

  function pose(s, c) {
    const t = c.t, br = wave(t, 0.3, c.seed);
    const [lx, ly] = c.look;
    const p = { sy: 1 + br * 0.014, sx: 1 - br * 0.008, lx, ly, beak: br * 1.2 };
    if (s === "idle") {
      // gestures: 0 a curious head tilt, 1 a beak clack, 2 a feather shake
      if (c.gk === 0) { p.tilt = -c.g * 10; p.beak = -c.g * 8; p.lx = -c.g * 0.4; p.ly = -c.g * 0.5; }
      if (c.gk === 1) { p.bo = c.g * Math.max(0, S(c.gp * PI * 6)) * 16; }
      if (c.gk === 2) { p.sx = 1 + c.g * S(c.t * 40) * 0.04; p.wing = c.g * S(c.t * 30) * 6; p.tail = c.g * S(c.t * 34) * 8; }
    } else if (s === "working") {
      const k = (t % 1.15) / 1.15, up = S(k * PI);
      Object.assign(p, { beak: -6 - up * 22, tilt: -up * 6, lx: 0.5, ly: -up, lid: 0.2, toss: 1, bo: k < 0.1 || k > 0.92 ? 10 : 0, sy: 1 - (k < 0.08 ? 0.05 : 0) });
    } else if (s === "request") {
      const burst = (t % 2.6) < 0.9, flap = burst ? Math.max(0, S(t * 2 * PI * 3.2)) : 0;
      Object.assign(p, {
        wingOpen: 0.72 + flap * 0.28, bo: 14, beak: -10, tilt: -4, lift: burst ? -Math.max(0, S(t * 2 * PI * 1.1)) * 6 : 0, lx: lx * 0.4 - 0.55, ly: -0.2, eyeS: 1.1, sy: 1.03,
      });
    } else if (s === "done") {
      Object.assign(p, { happy: 1, held: 1, beak: 8 + wave(t, 0.4) * 2, tilt: 4, spark: 1, wing: -6 });
    } else if (s === "listening") {
      Object.assign(p, { tilt: -14, beak: -10, lx: -0.6 + lx * 0.3, ly: ly * 0.3, eyeS: 1.14, sy: 1.02, wing: 4 });
    } else if (s === "speaking") {
      const syl = Math.max(0, S(t * 12) * 0.6 + S(t * 7.1 + 1) * 0.5);
      Object.assign(p, { bo: syl * 16, beak: -4 - syl * 4 + wave(t, 0.5) * 3, tilt: -syl * 2 });
    } else if (s === "asleep") {
      Object.assign(p, { beak: -168, shut: 1, tail: -46, sx: 1.07, sy: 0.9 + br * 0.02, tilt: 6, zz: 1, wing: 4 });
    } else if (s === "walking") {
      const k = (t % 0.56) / 0.56;
      const air = k > 0.2 && k < 0.8 ? S(((k - 0.2) / 0.6) * PI) : 0;
      const squash = k < 0.2 ? S((k / 0.2) * PI) : k > 0.8 ? S(((k - 0.8) / 0.2) * PI) : 0;
      Object.assign(p, {
        lift: -air * 18, sy: 1 - squash * 0.1 + air * 0.06, sx: 1 + squash * 0.07 - air * 0.03, tilt: 6 - air * 4, wing: -air * 14,
        fL: air * 4, fR: air * 4, lx: 0.8, tail: air * 10,
      });
    } else if (s === "held") {
      Object.assign(p, {
        lift: -14, wingOpen: 0.55 + Math.max(0, S(t * 2 * PI * 4)) * 0.45, bo: 18, eyeS: 1.18, lx: -0.4, tilt: wave(t, 0.7) * 6, fL: -5 + S(t * 6) * 2, fR: -5 + S(t * 6 + 2) * 2,
      });
    }
    return p;
  }

  const kick = (v, next) => { v.sy -= 1.3; v.sx += 0.8; v.beak += next === "asleep" ? 0 : 40; };

  function apply(el, x, c) {
    const fx = Math.max(-1, Math.min(1, x.fx));
    el.root.setAttribute("transform", `translate(0 ${x.lift}) translate(80 196) rotate(${x.tilt}) scale(${fx * x.sx} ${x.sy}) translate(-80 -196)`);
    el.shadow.setAttribute("opacity", Math.max(0.2, 1 + x.lift / 40));
    el.shadow.setAttribute("transform", `translate(0 ${-x.lift})`);
    el.beak.setAttribute("transform", `rotate(${x.beak} 104 98)`);
    el.lower.setAttribute("transform", `rotate(${Math.max(0, x.bo)} 106 106)`);
    const open = Math.max(0, Math.min(1, x.wingOpen));
    el.wing.setAttribute("transform", `rotate(${x.wing} 62 110)`);
    el.wing.setAttribute("opacity", 1 - open);
    el.raised.setAttribute("opacity", open > 0.05 ? 1 : 0);
    el.raised.setAttribute("transform", `translate(68 116) rotate(${(1 - open) * -70 + (open - 0.75) * 40}) scale(${0.4 + open * 0.6}) translate(-68 -116)`);
    el.tail.setAttribute("transform", `rotate(${x.tail} 50 166)`);
    el.footL.setAttribute("transform", `translate(0 ${-x.fL})`);
    el.footR.setAttribute("transform", `translate(0 ${-x.fR})`);
    el.pupil.setAttribute("transform", `translate(${x.lx * 3} ${x.ly * 3})`);
    const lid = Math.max(0, Math.min(1, x.lid + c.blink * (1 - x.lid)));
    el.lid.setAttribute("height", 24 * lid);
    el.lash.setAttribute("d", `M76 ${83 + 24 * lid} H98`);
    el.lash.setAttribute("opacity", lid > 0.05 ? 1 : 0);
    const happy = Math.max(0, Math.min(1, x.happy)), shut = Math.max(0, Math.min(1, x.shut));
    el.eyeOpen.setAttribute("opacity", 1 - Math.max(happy, shut));
    el.eyeOpen.setAttribute("transform", `translate(87 95) scale(${x.eyeS}) translate(-87 -95)`);
    el.eyeHappy.setAttribute("opacity", happy);
    el.eyeShut.setAttribute("opacity", shut);
    el.held.setAttribute("opacity", Math.max(0, Math.min(1, x.held)));
    el.spark.setAttribute("opacity", Math.max(0, Math.min(1, x.spark)) * (0.5 + 0.5 * S(c.t * 4)));
    const toss = Math.max(0, Math.min(1, x.toss));
    el.toss.setAttribute("opacity", toss);
    el.toss.style.display = toss < 0.02 ? "none" : "";
    if (toss > 0.02) {
      const k = (c.t % 1.15) / 1.15, h = S(k * PI);
      el.toss.setAttribute("transform", `translate(${172 - h * 14} ${92 - h * 76}) rotate(${k * 360})`);
    }
    for (let i = 0; i < 3; i++) {
      const k = (c.t * 0.3 + i / 3) % 1;
      el["z" + i].setAttribute("transform", `translate(${116 + k * 26 + S(k * 6) * 4} ${100 - k * 70}) scale(${0.5 + k * 0.7})`);
      el["z" + i].setAttribute("opacity", S(k * PI) * Math.max(0, Math.min(1, x.zz)));
    }
  }

  registerCharacter({
    mount(host) {
      return rig(host, {
        markup, rest, pose, apply, kick, gestures: 3,
        states: ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"],
        stiff: { beak: 150, bo: 400, wingOpen: 260, lift: 300, sy: 260, sx: 260, tilt: 160, fx: 140, held: 160, toss: 160, zz: 60, shut: 120 },
      });
    },
  });
})();
