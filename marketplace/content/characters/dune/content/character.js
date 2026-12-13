// Dune, a meerkat: the tall, thin sentinel. Soft vector, fur, light from the top left.
(() => {
  const SLOT = "a1";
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

  // ---- Dune
  const C = {
    fur: "#dba66a", furLight: "#f6d6a2", furShade: "#a46e3c", ink: "#5e3a1d",
    belly: "#fbebcd", patch: "#4a2c18", patchSoft: "#6b4426", nose: "#2a180c",
    iris: "#e7a43c", irisDeep: "#7d4410", gem: "#8ff0e6", gemDeep: "#1f9fb0", dirt: "#8a5a31", dirtDark: "#5c3a1d", rim: "#fff1d6",
  };
  const S = Math.sin, PI = Math.PI;
  const wave = (t, f, p = 0) => S(t * 2 * PI * f + p);

  const arm = (id, side, name) => `
    <g data-p="${name}">
      <rect x="-5.6" y="-5" width="11.2" height="29" rx="5.6" fill="url(#${id}fur)" stroke="${C.ink}" stroke-opacity=".45" stroke-width="1.6"/>
      <g data-p="${name}f" transform="translate(0 20)">
        <rect x="-5" y="-4" width="10" height="23" rx="5" fill="url(#${id}fur)" stroke="${C.ink}" stroke-opacity=".45" stroke-width="1.6"/>
        <ellipse cx="0" cy="19" rx="6.2" ry="5" fill="${C.patchSoft}"/>
        <path d="M-3.6 22.5 v2.2 M0 23.4 v2.4 M3.6 22.5 v2.2" stroke="${C.patch}" stroke-width="1.4" stroke-linecap="round"/>
      </g>
    </g>`;

  const eye = (id, cx, cy, n) => `
    <g>
      <circle cx="${cx}" cy="${cy}" r="12.2" fill="${C.belly}" opacity=".9"/>
      <clipPath id="${id}e${n}"><circle cx="${cx}" cy="${cy}" r="10.8"/></clipPath>
      <g clip-path="url(#${id}e${n})">
        <circle cx="${cx}" cy="${cy}" r="10.8" fill="url(#${id}iris)"/>
        <g data-p="pupil${n}">
          <circle cx="${cx}" cy="${cy}" r="6.6" fill="#1b0f07"/>
          <circle cx="${cx + 3.2}" cy="${cy - 3.6}" r="3.3" fill="#fff"/>
          <circle cx="${cx - 3.3}" cy="${cy + 3.4}" r="1.4" fill="#fff" opacity=".8"/>
        </g>
        <rect data-p="lid${n}" x="${cx - 13}" y="${cy - 13}" width="26" height="0" fill="${C.patch}"/>
        <path data-p="lash${n}" d="M${cx - 12} 0 H${cx + 12}" stroke="#1b0f07" stroke-width="2.4" stroke-linecap="round" opacity="0"/>
      </g>
    </g>`;

  const markup = (id) => `
  <defs>
    <radialGradient id="${id}fur" cx=".34" cy=".26" r=".95"><stop offset="0" stop-color="${C.furLight}"/><stop offset=".5" stop-color="${C.fur}"/><stop offset="1" stop-color="${C.furShade}"/></radialGradient>
    <radialGradient id="${id}head" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="${C.furLight}"/><stop offset=".55" stop-color="${C.fur}"/><stop offset="1" stop-color="${C.furShade}"/></radialGradient>
    <radialGradient id="${id}belly" cx=".45" cy=".35" r=".7"><stop offset="0" stop-color="#fff8ea"/><stop offset="1" stop-color="${C.belly}" stop-opacity=".0"/></radialGradient>
    <radialGradient id="${id}iris" cx=".45" cy=".35" r=".7"><stop offset="0" stop-color="${C.iris}"/><stop offset="1" stop-color="${C.irisDeep}"/></radialGradient>
    <radialGradient id="${id}shadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".3"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}rim" x1="0" y1="0" x2="1" y2=".6"><stop offset=".55" stop-color="${C.rim}" stop-opacity="0"/><stop offset="1" stop-color="${C.rim}" stop-opacity=".85"/></linearGradient>
    <linearGradient id="${id}gem" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".4" stop-color="${C.gem}"/><stop offset="1" stop-color="${C.gemDeep}"/></linearGradient>
    <clipPath id="${id}torsoClip"><path d="${TORSO}"/></clipPath>
    <clipPath id="${id}headClip"><path d="${HEAD}"/></clipPath>
  </defs>
  <ellipse data-p="shadow" cx="100" cy="197" rx="50" ry="5" fill="url(#${id}shadow)"/>
  <g data-p="root">
    <g data-p="upright">
      <g data-p="tail">
        <path d="M94 186 C70 198 44 199 30 186 C23 179 21 171 23 161" fill="none" stroke="${C.ink}" stroke-opacity=".45" stroke-width="10.6" stroke-linecap="round"/>
        <path d="M94 186 C70 198 44 199 30 186 C23 179 21 171 23 161" fill="none" stroke="${C.fur}" stroke-width="8" stroke-linecap="round"/>
        <path d="M23.6 173 C21.7 169 21.4 165 23 161" fill="none" stroke="${C.patch}" stroke-width="8" stroke-linecap="round"/>
      </g>
      <g data-p="footL"><ellipse cx="86" cy="193" rx="13" ry="5.4" fill="${C.furShade}" stroke="${C.ink}" stroke-opacity=".5" stroke-width="1.5"/><path d="M76 195 v2.5 M80.5 196 v2.6 M85 196.3 v2.6" stroke="${C.patch}" stroke-width="1.5" stroke-linecap="round"/></g>
      <g data-p="footR"><ellipse cx="114" cy="193" rx="13" ry="5.4" fill="${C.furShade}" stroke="${C.ink}" stroke-opacity=".5" stroke-width="1.5"/><path d="M124 195 v2.5 M119.5 196 v2.6 M115 196.3 v2.6" stroke="${C.patch}" stroke-width="1.5" stroke-linecap="round"/></g>
      <g data-p="torso">
        <path d="${TORSO}" fill="url(#${id}fur)" stroke="${C.ink}" stroke-opacity=".55" stroke-width="2.2"/>
        <g clip-path="url(#${id}torsoClip)">
          <ellipse cx="100" cy="156" rx="21" ry="36" fill="${C.belly}"/>
          <ellipse cx="100" cy="148" rx="16" ry="26" fill="url(#${id}belly)"/>
          <path d="${TORSO}" fill="none" stroke="url(#${id}rim)" stroke-width="5"/>
          <path d="M84 104 q4 5 2 10 M116 104 q-4 5 -2 10 M92 172 q-2 6 0 11 M108 172 q2 6 0 11" fill="none" stroke="${C.furShade}" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>
        </g>
        <g data-p="gem" transform="translate(100 134) scale(0)">
          <path d="M-11 -3 L-6 -10 H6 L11 -3 L0 11 Z" fill="url(#${id}gem)" stroke="${C.gemDeep}" stroke-width="1.4" stroke-linejoin="round"/>
          <path d="M-11 -3 H11 M-6 -10 L-3 -3 L0 11 L3 -3 L6 -10" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1"/>
          <g data-p="sparkle"><path d="M14 -16 q1 5 6 6 q-5 1 -6 6 q-1 -5 -6 -6 q5 -1 6 -6Z" fill="#fff"/><path d="M-15 -12 q.6 3 3.6 3.6 q-3 .6 -3.6 3.6 q-.6 -3 -3.6 -3.6 q3 -.6 3.6 -3.6Z" fill="#fff" opacity=".85"/></g>
        </g>
        <g data-p="head">
          <path d="M58 52 C48 50 46 62 54 66 C58 66 60 60 60 56 Z" fill="${C.patch}"/>
          <path d="M142 52 C152 50 154 62 146 66 C142 66 140 60 140 56 Z" fill="${C.patch}"/>
          <path d="${HEAD}" fill="url(#${id}head)" stroke="${C.ink}" stroke-opacity=".55" stroke-width="2.2" stroke-linejoin="round"/>
          <g clip-path="url(#${id}headClip)">
            <path d="M84 30 q2 6 0 11 M100 27 v11 M116 30 q-2 6 0 11" fill="none" stroke="${C.furShade}" stroke-width="2" stroke-linecap="round" opacity=".55"/>
            <path d="${HEAD}" fill="none" stroke="url(#${id}rim)" stroke-width="5"/>
          </g>
          <g data-p="faceEyes">
            <ellipse cx="82" cy="61" rx="15" ry="19" transform="rotate(24 82 61)" fill="${C.patch}"/>
            <ellipse cx="118" cy="61" rx="15" ry="19" transform="rotate(-24 118 61)" fill="${C.patch}"/>
            <g data-p="eyesOpen">${eye(id, 83, 57, "L")}${eye(id, 117, 57, "R")}</g>
            <g data-p="eyesHappy" opacity="0" fill="none" stroke="${C.belly}" stroke-width="3.6" stroke-linecap="round">
              <path d="M74 60 Q83 49 92 60"/><path d="M108 60 Q117 49 126 60"/>
            </g>
          </g>
          <g data-p="snout">
            <ellipse cx="100" cy="88" rx="16" ry="16" fill="${C.belly}"/>
            <path d="M91.5 92 Q100 88.5 108.5 92 Q107 99.5 100 101.5 Q93 99.5 91.5 92 Z" fill="${C.nose}"/>
            <ellipse cx="97" cy="92.4" rx="2.6" ry="1.4" fill="#fff" opacity=".55"/>
            <path data-p="mouthClosed" d="M95 104.5 Q97.5 107.2 100 104.5 Q102.5 107.2 105 104.5" fill="none" stroke="${C.nose}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            <g data-p="mouthOpen" opacity="0"><ellipse cx="100" cy="106.5" rx="4.6" ry="4.6" fill="#5b2318"/><ellipse cx="100" cy="109" rx="2.8" ry="1.6" fill="#e0776a"/></g>
            <g data-p="mouthSmile" opacity="0"><path d="M93 103.5 Q100 113 107 103.5 Z" fill="#5b2318" stroke="${C.nose}" stroke-width="1.6" stroke-linejoin="round"/></g>
          </g>
        </g>
        <g data-p="armL" transform="translate(83 116)">${arm(id, -1, "armLx")}</g>
        <g data-p="armR" transform="translate(117 116) scale(-1 1)">${arm(id, 1, "armRx")}</g>
      </g>
      <g data-p="dirt" opacity="0">
        <ellipse cx="146" cy="196" rx="26" ry="4.5" fill="${C.dirtDark}"/>
        <path d="M124 197 Q146 180 170 197 Z" fill="${C.dirt}" stroke="${C.dirtDark}" stroke-width="1.5"/>
        ${[0, 1, 2, 3, 4, 5].map((i) => `<circle data-p="clod${i}" r="${2.4 + (i % 3)}" fill="${i % 2 ? C.dirt : C.dirtDark}"/>`).join("")}
      </g>
    </g>
    <g data-p="curled" opacity="0">
      <g data-p="curlBody">
        <path d="M38 197 C34 162 64 138 104 138 C146 138 170 162 164 197 Z" fill="url(#${id}fur)" stroke="${C.ink}" stroke-opacity=".55" stroke-width="2.2"/>
        <path d="M86 141 q6 10 2 22 M106 139 q6 12 2 25 M126 142 q6 11 2 23 M144 150 q5 9 3 18" fill="none" stroke="${C.patchSoft}" stroke-width="4" stroke-linecap="round" opacity=".55"/>
        <path d="M160 194 C150 199 104 200 72 197" fill="none" stroke="${C.ink}" stroke-opacity=".45" stroke-width="10.6" stroke-linecap="round"/>
        <path d="M160 194 C150 199 104 200 72 197" fill="none" stroke="${C.fur}" stroke-width="8" stroke-linecap="round"/>
        <path d="M84 198.6 C80 198.4 76 198 72 197" fill="none" stroke="${C.patch}" stroke-width="8" stroke-linecap="round"/>
        <g transform="rotate(-16 70 170)">
          <path d="M50 156 C42 154 40 164 47 167 Z" fill="${C.patch}"/>
          <ellipse cx="70" cy="170" rx="26" ry="23" fill="url(#${id}head)" stroke="${C.ink}" stroke-opacity=".55" stroke-width="2.2"/>
          <ellipse cx="66" cy="170" rx="10" ry="12" transform="rotate(20 66 170)" fill="${C.patch}"/>
          <path d="M60 170 Q66 175 72 170" fill="none" stroke="${C.belly}" stroke-width="2.8" stroke-linecap="round"/>
          <ellipse cx="86" cy="182" rx="11" ry="9" fill="${C.belly}"/>
          <ellipse cx="91" cy="183" rx="4.5" ry="3.4" fill="${C.nose}"/>
        </g>
      </g>
      <g data-p="zz" fill="none" stroke="${C.fur}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
        ${[0, 1, 2].map((i) => `<path data-p="z${i}" d="M-5 -5 H5 L-5 5 H5"/>`).join("")}
      </g>
    </g>
  </g>`;

  const TORSO = "M100 86 C118 86 125 101 127 120 C130 146 137 168 129 184 C123 194 112 196 100 196 C88 196 77 194 71 184 C63 168 70 146 73 120 C75 101 82 86 100 86 Z";
  const HEAD = "M100 26 C124 26 141 40 143 57 L149 63 L142.5 65.5 L147 72 L139.5 73 C134 84 121 92 113 100 C109 104 104.5 106 100 106 C95.5 106 91 104 87 100 C79 92 66 84 60.5 73 L53 72 L57.5 65.5 L51 63 L57 57 C59 40 76 26 100 26 Z";

  const rest = {
    sx: 1, sy: 1, lift: 0, swing: 0, bodyY: 0, lean: 0, hx: 0, hy: 0, hr: 0, lx: 0, ly: 0, lid: 0, eyeS: 1,
    happy: 0, mo: 0, smile: 0, aLa: -28, aLb: -118, aRa: -28, aRb: -118, fL: 0, fR: 0, fLx: 0, fRx: 0,
    tail: 0, up: 1, curl: 0, gem: 0, dirt: 0,
  };

  function pose(s, c) {
    const t = c.t, br = wave(t, 0.28, c.seed);
    const [lx, ly] = c.look;
    const p = { sy: 1 + br * 0.012, sx: 1 - br * 0.006, lx, ly, hy: br * 0.8 };
    if (s === "idle") {
      // gestures: 0 looks left and right, 1 stretches up tall, 2 scratches the cheek
      if (c.gk === 0) { p.lx = c.g * S(c.gp * PI * 3) * 1; p.hr = c.g * S(c.gp * PI * 3) * 7; p.hx = p.lx * 4; }
      if (c.gk === 1) { p.sy = 1 + c.g * 0.07; p.sx = 1 - c.g * 0.03; p.lid = c.g * 0.4; p.ly = -c.g * 0.6; }
      if (c.gk === 2) { p.aRa = -28 + c.g * 170; p.aRb = -118 + c.g * 40 + c.g * wave(t, 6) * 18; p.hr = -c.g * 8; p.lid = c.g * 0.45; }
      p.tail = wave(t, 0.2, 1) * 3;
    } else if (s === "working") {
      const dig = wave(t, 3.2);
      Object.assign(p, {
        sy: 0.86 + Math.abs(dig) * 0.015, sx: 1.03, bodyY: 4, lean: 15, hx: 2, hy: 12 + dig * 1.2, hr: 6 + wave(t, 0.4) * 3, lx: 0.5, ly: 1, lid: 0.3,
        aLa: -40 + dig * 22, aLb: -10 - Math.max(0, dig) * 25, aRa: 10 - dig * 22, aRb: -10 - Math.max(0, -dig) * 25, dirt: 1, tail: -14,
      });
    } else if (s === "request") {
      const burst = (t % 3.2) < 1.3 ? 1 : 0;
      Object.assign(p, {
        sy: 1.04 + br * 0.008, sx: 0.97, hy: 0, lx: lx * 0.4, ly: -0.15 + ly * 0.3, eyeS: 1.08, mo: 0.55,
        aRa: 104 + burst * wave(t, 2.4) * 8, aRb: 62 + burst * wave(t, 2.4, 1) * 26, lean: -3 + burst * wave(t, 1.2) * 2, aLa: -32, aLb: -110, tail: -8, hr: burst * wave(t, 1.2) * 4,
      });
    } else if (s === "done") {
      Object.assign(p, {
        happy: 1, smile: 1, gem: 1, aLa: -40, aLb: -62, aRa: -40, aRb: -62, hy: 1 + br, hr: wave(t, 0.35) * 4, sy: 1.02 + br * 0.012,
      });
    } else if (s === "listening") {
      Object.assign(p, {
        hr: -13, hx: -3, hy: 2, eyeS: 1.1, lx: lx * 0.5 - 0.2, ly: ly * 0.5, sx: 1.03, sy: 1.03 + br * 0.01, lean: -3,
        aLa: 152, aLb: -118, tail: 4,
      });
    } else if (s === "speaking") {
      const syl = Math.max(0, S(t * 13) * 0.6 + S(t * 7.3 + 1) * 0.5);
      Object.assign(p, {
        mo: syl, hy: -syl * 1.5, hr: wave(t, 0.6) * 4, aRa: 30 + wave(t, 0.9) * 22, aRb: -95 + wave(t, 1.3) * 18,
      });
    } else if (s === "asleep") {
      Object.assign(p, { up: 0, curl: 1, sy: 1, sx: 1 });
    } else if (s === "walking") {
      const ph = t * 2 * PI * 2.3, st = S(ph);
      Object.assign(p, {
        lean: 9, hx: 5, lx: 0.85, ly: 0.05, bodyY: -Math.abs(st) * 4, sy: 1 - Math.abs(S(ph)) * 0.02 + 0.02,
        fL: Math.max(0, st) * 7, fR: Math.max(0, -st) * 7, fLx: st * 5, fRx: -st * 5,
        aLa: -20 + st * 16, aLb: -78, aRa: -20 - st * 16, aRb: -78, tail: -10 + S(ph * 2) * 3, hr: S(ph) * 2,
      });
    } else if (s === "held") {
      const sw = wave(t, 0.7);
      Object.assign(p, {
        lift: -5, swing: sw * 6, sy: 1.02, sx: 0.97, eyeS: 1.15, mo: 0.75, aLa: 98, aLb: 42, aRa: 98, aRb: 42,
        fL: -6 + S(t * 5) * 3, fR: -6 + S(t * 5 + 2) * 3, tail: 45 + sw * 10, hr: -sw * 4,
      });
    }
    return p;
  }

  const kick = (v, next) => {
    v.sy -= 1.6; v.sx += 0.8; v.bodyY += 30;
    if (next === "done") { v.lift -= 120; }
  };

  function apply(el, x, c) {
    const fx = Math.max(-1, Math.min(1, x.fx));
    el.root.setAttribute("transform", `translate(0 ${x.lift}) rotate(${x.swing} 100 40) translate(100 197) scale(${fx * x.sx} ${x.sy}) translate(-100 -197)`);
    el.shadow.setAttribute("rx", 50 * (1 + x.lift / 120) * (x.curl > 0.5 ? 1.25 : 1));
    el.shadow.setAttribute("opacity", 1 + x.lift / 60);
    el.upright.setAttribute("opacity", Math.max(0, Math.min(1, x.up)));
    el.upright.style.display = x.up < 0.02 ? "none" : "";
    el.curled.setAttribute("opacity", Math.max(0, Math.min(1, x.curl)));
    el.curled.style.display = x.curl < 0.02 ? "none" : "";
    el.torso.setAttribute("transform", `translate(0 ${x.bodyY}) rotate(${x.lean} 100 192)`);
    el.head.setAttribute("transform", `translate(${x.hx} ${x.hy}) rotate(${x.hr} 100 96) translate(100 106) scale(1.22) translate(-100 -106)`);
    el.faceEyes.setAttribute("transform", `translate(${x.lx * 2.2} ${x.ly * 1.6})`);
    el.snout.setAttribute("transform", `translate(${x.lx * 4.2} ${x.ly * 2.4})`);
    const lid = Math.max(0, Math.min(1, x.lid + c.blink * (1 - x.lid)));
    for (const [n, cx] of [["L", 83], ["R", 117]]) {
      el["pupil" + n].setAttribute("transform", `translate(${x.lx * 3.4} ${x.ly * 3.2})`);
      el["lid" + n].setAttribute("height", 26 * lid);
      el["lash" + n].setAttribute("d", `M${cx - 12} ${44 + 26 * lid} H${cx + 12}`);
      el["lash" + n].setAttribute("opacity", lid > 0.06 ? 1 : 0);
    }
    el.eyesOpen.setAttribute("transform", `translate(100 57) scale(${x.eyeS}) translate(-100 -57)`);
    el.eyesOpen.setAttribute("opacity", 1 - Math.max(0, Math.min(1, x.happy)));
    el.eyesHappy.setAttribute("opacity", Math.max(0, Math.min(1, x.happy)));
    const mo = Math.max(0, Math.min(1, x.mo)), sm = Math.max(0, Math.min(1, x.smile));
    el.mouthOpen.setAttribute("opacity", mo > 0.08 && sm < 0.5 ? 1 : 0);
    el.mouthOpen.setAttribute("transform", `translate(100 104) scale(${0.7 + mo * 0.5} ${0.3 + mo * 0.9}) translate(-100 -104)`);
    el.mouthSmile.setAttribute("opacity", sm);
    el.mouthClosed.setAttribute("opacity", mo > 0.08 || sm > 0.5 ? 0 : 1);
    el.armLx.setAttribute("transform", `rotate(${x.aLa})`);
    el.armLxf.setAttribute("transform", `translate(0 20) rotate(${x.aLb})`);
    el.armRx.setAttribute("transform", `rotate(${x.aRa})`);
    el.armRxf.setAttribute("transform", `translate(0 20) rotate(${x.aRb})`);
    el.footL.setAttribute("transform", `translate(${x.fLx} ${-x.fL})`);
    el.footR.setAttribute("transform", `translate(${x.fRx} ${-x.fR})`);
    el.tail.setAttribute("transform", `rotate(${-x.tail} 94 186)`);
    const gem = Math.max(0, x.gem);
    el.gem.setAttribute("transform", `translate(100 ${132 - gem * 6}) scale(${gem * 1.45})`);
    el.sparkle.setAttribute("opacity", 0.5 + 0.5 * S(c.t * 3.1));
    el.sparkle.setAttribute("transform", `rotate(${c.t * 20 % 360} 0 0) scale(${0.85 + 0.15 * S(c.t * 4)})`);
    const dirt = Math.max(0, Math.min(1, x.dirt));
    el.dirt.setAttribute("opacity", dirt);
    el.dirt.style.display = dirt < 0.02 ? "none" : "";
    if (dirt > 0.02) {
      for (let i = 0; i < 6; i++) {
        const k = ((c.t * 1.6 + i / 6) % 1), reach = 60 + (i % 3) * 22;
        el["clod" + i].setAttribute("cx", 140 - k * reach);
        el["clod" + i].setAttribute("cy", 190 - S(k * PI) * (26 + (i % 3) * 14) + k * 4);
        el["clod" + i].setAttribute("opacity", 1 - k * 0.7);
      }
    }
    el.curlBody.setAttribute("transform", `translate(100 197) scale(${1 - 0.012 * S(c.t * 1.4)} ${1 + 0.03 * S(c.t * 1.4)}) translate(-100 -197)`);
    for (let i = 0; i < 3; i++) {
      const k = (c.t * 0.32 + i / 3) % 1;
      el["z" + i].setAttribute("transform", `translate(${130 + k * 26 + S(k * 6) * 4} ${132 - k * 70}) scale(${0.5 + k * 0.7})`);
      el["z" + i].setAttribute("opacity", S(k * PI));
    }
  }

  registerCharacter({
    mount(host) {
      return rig(host, {
        markup, rest, pose, apply, kick, gestures: 3,
        states: ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"],
        stiff: { up: 120, curl: 120, gem: 150, dirt: 80, fx: 140, lx: 140, ly: 140 },
      });
    },
  });
})();
