// Moss, a tortoise: the wide, low, slow one. Soft vector, a shell of plates, light from the top left.
(() => {
  const SLOT = "a2";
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

  // ---- Moss
  const C = {
    skin: "#a3c98d", skinLight: "#dcefc0", skinShade: "#5f8c58", skinInk: "#2f4c2c",
    plate: "#ebb04a", plateLight: "#fde39a", plateShade: "#b5762a", seam: "#6b4218", shellInk: "#4a2a0e",
    nail: "#f4ead2", iris: "#7a4a22", book: "#2f8a86", bookDark: "#1d5c59", page: "#fbf6e8", pageLine: "#c9bfa6",
    ribbon: "#d9534a", rim: "#fff6dc",
  };
  const S = Math.sin, PI = Math.PI;
  const wave = (t, f, p = 0) => S(t * 2 * PI * f + p);

  const SHELL = "M20 172 C16 124 50 90 90 90 C132 90 160 122 158 172 Z";
  const PLATES = [
    "M72 101 L106 101 L116 119 L104 134 L74 134 L62 119 Z",
    "M33 128 L58 120 L70 137 L62 156 L36 160 L27 146 Z",
    "M119 120 L142 126 L152 146 L146 161 L120 158 L108 138 Z",
    "M76 139 L102 139 L112 155 L102 168 L74 168 L66 155 Z",
    "M50 104 L66 100 L58 117 L36 124 Z",
    "M112 100 L128 104 L142 121 L120 116 Z",
  ];
  const RIM = "M16 166 Q22 177 32 172 Q40 180 50 173 Q58 181 68 174 Q77 182 87 175 Q96 182 106 175 Q115 182 125 174 Q134 180 143 172 Q152 178 160 166 L160 172 Q152 186 143 180 Q134 188 125 182 Q115 190 106 183 Q96 190 87 183 Q77 190 68 182 Q58 189 50 181 Q40 188 32 180 Q22 185 16 172 Z";

  const leg = (id, name, x, far) => `
    <g data-p="${name}"><g transform="translate(${x} 191)">
      <path d="M-12 1 C-13 -18 -11 -32 0 -32 C11 -32 13 -18 12 1 Q12 7 0 7 Q-12 7 -12 1 Z" fill="${far ? C.skinShade : `url(#${id}skin)`}" stroke="${C.skinInk}" stroke-opacity=".5" stroke-width="2"/>
      ${far ? "" : `<path d="M-6 -20 l3 -3 l3 3 M2 -12 l3 -3 l3 3" fill="none" stroke="${C.skinShade}" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>`}
      <ellipse cx="4" cy="4.6" rx="3" ry="2.2" fill="${C.nail}"/><ellipse cx="9" cy="3.4" rx="2.6" ry="2" fill="${C.nail}"/><ellipse cx="-1.5" cy="5" rx="2.6" ry="2" fill="${C.nail}"/>
    </g></g>`;

  const eye = (id, cx, cy, r, n) => `
    <g>
      <ellipse cx="${cx}" cy="${cy}" rx="${r + 1.8}" ry="${r + 2.2}" fill="#fffdf4" stroke="${C.skinInk}" stroke-opacity=".35" stroke-width="1.2"/>
      <clipPath id="${id}e${n}"><ellipse cx="${cx}" cy="${cy}" rx="${r + 1.8}" ry="${r + 2.2}"/></clipPath>
      <g clip-path="url(#${id}e${n})">
        <g data-p="pupil${n}">
          <circle cx="${cx}" cy="${cy + 0.5}" r="${r}" fill="url(#${id}iris)"/>
          <circle cx="${cx}" cy="${cy + 0.5}" r="${r * 0.62}" fill="#160c04"/>
          <circle cx="${cx + r * 0.32}" cy="${cy - r * 0.3}" r="${r * 0.32}" fill="#fff"/>
          <circle cx="${cx - r * 0.3}" cy="${cy + r * 0.38}" r="${r * 0.14}" fill="#fff" opacity=".8"/>
        </g>
        <rect data-p="lid${n}" x="${cx - r - 4}" y="${cy - r - 4}" width="${2 * r + 8}" height="0" fill="url(#${id}skin)"/>
        <path data-p="lash${n}" d="M0 0" stroke="${C.skinInk}" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      </g>
    </g>`;

  const markup = (id) => `
  <defs>
    <radialGradient id="${id}skin" cx=".35" cy=".28" r=".9"><stop offset="0" stop-color="${C.skinLight}"/><stop offset=".5" stop-color="${C.skin}"/><stop offset="1" stop-color="${C.skinShade}"/></radialGradient>
    <radialGradient id="${id}plate" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="${C.plateLight}"/><stop offset=".55" stop-color="${C.plate}"/><stop offset="1" stop-color="${C.plateShade}"/></radialGradient>
    <radialGradient id="${id}shell" cx=".35" cy=".2" r="1"><stop offset="0" stop-color="#8a5a26"/><stop offset="1" stop-color="${C.seam}"/></radialGradient>
    <linearGradient id="${id}rimband" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.plate}"/><stop offset="1" stop-color="${C.plateShade}"/></linearGradient>
    <radialGradient id="${id}iris" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#c58a4a"/><stop offset="1" stop-color="${C.iris}"/></radialGradient>
    <radialGradient id="${id}shadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".32"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}gloss" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}rim" x1="0" y1="0" x2="1" y2=".7"><stop offset=".55" stop-color="${C.rim}" stop-opacity="0"/><stop offset="1" stop-color="${C.rim}" stop-opacity=".8"/></linearGradient>
    <clipPath id="${id}shellClip"><path d="${SHELL}"/></clipPath>
    <clipPath id="${id}headClip"><ellipse cx="164" cy="116" rx="29" ry="26"/></clipPath>
  </defs>
  <ellipse data-p="shadow" cx="92" cy="196" rx="80" ry="6" fill="url(#${id}shadow)"/>
  <g data-p="root">
    <g data-p="body">
      ${leg(id, "legBF", 34, true)}${leg(id, "legFF", 118, true)}
      <g data-p="neckHead">
        <path data-p="neckLine" d="M0 0" fill="none" stroke="${C.skinInk}" stroke-opacity=".5" stroke-width="27" stroke-linecap="round"/>
        <path data-p="neckFill" d="M0 0" fill="none" stroke="url(#${id}skin)" stroke-width="23" stroke-linecap="round"/>
        <path data-p="neckFold" d="M0 0" fill="none" stroke="${C.skinShade}" stroke-width="1.6" stroke-linecap="round" opacity=".6"/>
        <g data-p="head">
          <ellipse cx="164" cy="116" rx="29" ry="26" fill="url(#${id}skin)" stroke="${C.skinInk}" stroke-opacity=".55" stroke-width="2.2"/>
          <g clip-path="url(#${id}headClip)">
            <path d="M146 96 l7 -4 l7 3 l-2 7 l-8 1 Z M162 92 l8 -2 l6 5 l-4 6 l-8 -2 Z M178 97 l6 2 l2 7 l-6 2 Z" fill="${C.skinShade}" opacity=".35"/>
            <ellipse cx="164" cy="116" rx="29" ry="26" fill="none" stroke="url(#${id}rim)" stroke-width="5"/>
            <ellipse cx="152" cy="99" rx="11" ry="6" transform="rotate(-25 152 99)" fill="url(#${id}gloss)" opacity=".7"/>
          </g>
          <g data-p="face">
            <ellipse cx="148" cy="128" rx="6" ry="3.4" fill="#f3a2a0" opacity=".55"/>
            <ellipse cx="186" cy="128" rx="5" ry="3.2" fill="#f3a2a0" opacity=".55"/>
            <g data-p="eyesOpen">${eye(id, 155, 113, 9.2, "L")}${eye(id, 178, 113, 8.2, "R")}</g>
            <g data-p="eyesHappy" opacity="0" fill="none" stroke="${C.skinInk}" stroke-width="3.2" stroke-linecap="round">
              <path d="M147 115 Q155 106 163 115"/><path d="M171 115 Q178 107 185 115"/>
            </g>
            <g data-p="glasses" opacity="0" fill="none" stroke="#3b2a1a" stroke-width="1.8">
              <circle cx="155" cy="113" r="11.5" fill="#fff" fill-opacity=".14"/><circle cx="178" cy="113" r="10.5" fill="#fff" fill-opacity=".14"/><path d="M166.5 112 Q167 109 167.5 112"/><path d="M143.5 111 L139 108"/>
            </g>
            <circle cx="186" cy="123.5" r="1.3" fill="${C.skinInk}"/><circle cx="190" cy="123" r="1.2" fill="${C.skinInk}"/>
            <path data-p="mouthClosed" d="M160 131 Q170 136 182 130" fill="none" stroke="${C.skinInk}" stroke-width="2" stroke-linecap="round"/>
            <g data-p="mouthOpen" opacity="0"><path d="M161 129 Q171 131 181 128 Q178 140 170 140 Q163 139 161 129 Z" fill="#6a2a22" stroke="${C.skinInk}" stroke-width="1.6" stroke-linejoin="round"/><ellipse cx="171" cy="137" rx="4.4" ry="2" fill="#e4867c"/></g>
            <g data-p="scroll" opacity="0">
              <rect x="150" y="129" width="44" height="9" rx="4.5" fill="${C.page}" stroke="${C.pageLine}" stroke-width="1.4"/>
              <ellipse cx="150" cy="133.5" rx="3" ry="4.5" fill="#eadfc4" stroke="${C.pageLine}" stroke-width="1.2"/>
              <path d="M170 129 v9" stroke="${C.ribbon}" stroke-width="3.4"/><path d="M170 138 l-3 7 M170 138 l3 6" stroke="${C.ribbon}" stroke-width="2.2" stroke-linecap="round"/>
            </g>
          </g>
        </g>
      </g>
      ${leg(id, "legBN", 50, false)}
      <g data-p="shell">
        <path d="${SHELL}" fill="url(#${id}shell)" stroke="${C.shellInk}" stroke-opacity=".6" stroke-width="2.4"/>
        <g clip-path="url(#${id}shellClip)">
          ${PLATES.map((d) => `<path d="${d}" fill="url(#${id}plate)" stroke="${C.plateShade}" stroke-width="1.2" stroke-linejoin="round"/>`).join("")}
          <path d="M80 110 l20 0 M76 118 l28 0 M38 136 l18 -6 M122 132 l16 4 M80 148 l20 0" stroke="${C.plateShade}" stroke-width="1.4" stroke-linecap="round" opacity=".45"/>
          <path d="${SHELL}" fill="none" stroke="url(#${id}rim)" stroke-width="6"/>
          <ellipse cx="66" cy="104" rx="26" ry="10" transform="rotate(-24 66 104)" fill="url(#${id}gloss)" opacity=".85"/>
        </g>
        <path d="${RIM}" fill="url(#${id}rimband)" stroke="${C.shellInk}" stroke-opacity=".6" stroke-width="1.8" stroke-linejoin="round"/>
        <g data-p="peek" opacity="0">
          <path d="M128 178 Q146 158 164 176 Z" fill="#2a1a0c"/>
          <ellipse cx="148" cy="172" rx="13" ry="8" fill="url(#${id}skin)"/>
          <path d="M139 170.5 q3.5 3 7 0 M151 170.5 q3.5 3 7 0" stroke="${C.skinInk}" stroke-width="2" fill="none" stroke-linecap="round"/>
        </g>
      </g>
      ${leg(id, "legFN", 136, false)}
      <g data-p="book" opacity="0">
        <path d="M142 198 L199 198 L197 184 L144 184 Z" fill="${C.book}" stroke="${C.bookDark}" stroke-width="1.6" stroke-linejoin="round"/>
        <path d="M145 185 L171 179 L171 193 L144 195 Z" fill="${C.page}" stroke="${C.pageLine}" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M171 179 L197 185 L198 195 L171 193 Z" fill="#fffdf6" stroke="${C.pageLine}" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M150 186.5 l16 -3.5 M150 190 l16 -3.5 M175 183 l17 3.5 M175 186.5 l17 3.5 M175 190 l12 2.4" stroke="${C.pageLine}" stroke-width="1.2" stroke-linecap="round"/>
        <path data-p="turn" d="M171 179 L192 184 L193 194 L171 193 Z" fill="${C.page}" stroke="${C.pageLine}" stroke-width="1.2" stroke-linejoin="round"/>
      </g>
    </g>
    <g data-p="zz" fill="none" stroke="${C.plate}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
      ${[0, 1, 2].map((i) => `<path data-p="z${i}" d="M-5 -5 H5 L-5 5 H5"/>`).join("")}
    </g>
  </g>`;

  const rest = {
    sx: 1, sy: 1, lift: 0, tilt: 0, shellY: 0, hx: -5, hy: -6, hr: 0, hs: 1.28, lx: 0, ly: 0, lid: 0.1, eyeS: 1,
    happy: 0, mo: 0, glasses: 0, book: 0, scroll: 0, peek: 0, legIn: 0, headIn: 0,
    fFN: 0, fFNx: 0, fBN: 0, fBNx: 0, fFF: 0, fBF: 0, wave: 0, zz: 0,
  };

  function pose(s, c) {
    const t = c.t, br = wave(t, 0.22, c.seed);
    const [lx, ly] = c.look;
    const p = { sy: 1 + br * 0.012, sx: 1 - br * 0.005, hy: br * 1.2, lx, ly };
    if (s === "idle") {
      // gestures: 0 stretches the neck and looks around, 1 a slow nod, 2 a long slow blink
      if (c.gk === 0) { p.hx = c.g * 6; p.hy = -c.g * 12; p.lx = c.g * S(c.gp * PI * 2) * 0.9; p.hr = c.g * S(c.gp * PI * 2) * 6; }
      if (c.gk === 1) { p.hr = c.g * S(c.gp * PI * 4) * 7; p.hy += c.g * 3; }
      if (c.gk === 2) { p.lid = 0.1 + c.g * 0.9; }
    } else if (s === "working") {
      const read = wave(t, 0.22);
      Object.assign(p, { hx: -2, hy: 30, hr: 14, lx: 0.55 + read * 0.35, ly: 1, lid: 0.3, glasses: 1, book: 1, hs: 1.18 });
    } else if (s === "request") {
      const bob = wave(t, 0.9);
      Object.assign(p, {
        hx: -12, hy: -50 + bob * 2, hs: 1.22, hr: -6 + bob * 2, lx: lx * 0.4 - 0.3, ly: ly * 0.4, lid: 0, eyeS: 1.08, mo: 0.6,
        fFN: 16, fFNx: 8, wave: 1, tilt: -3,
      });
    } else if (s === "done") {
      Object.assign(p, { happy: 1, scroll: 1, hx: -4, hy: -12, hr: -4 + wave(t, 0.4) * 3, lid: 0, fFN: 4, sy: 1.02 + br * 0.012 });
    } else if (s === "listening") {
      Object.assign(p, { hx: -6, hy: -18, hr: -14, hs: 1.34, lx: lx * 0.4 - 0.35, ly: ly * 0.4, lid: 0, eyeS: 1.1, tilt: -2 });
    } else if (s === "speaking") {
      const syl = Math.max(0, S(t * 12) * 0.6 + S(t * 6.7 + 1) * 0.5);
      Object.assign(p, { mo: syl, hy: -10 - syl * 3, hr: wave(t, 0.5) * 4, lid: 0.1 });
    } else if (s === "asleep") {
      Object.assign(p, { headIn: 1, legIn: 1, shellY: 13, peek: 1, zz: 1, sy: 1 + br * 0.02, lid: 1 });
    } else if (s === "walking") {
      const ph = t * 2 * PI * 1.3, a = S(ph), b = S(ph + PI);
      Object.assign(p, {
        hx: 0 + a * 1.5, hy: -6 + Math.abs(a) * 2, hr: a * 2, lx: 0.85, ly: 0.1,
        fFN: Math.max(0, a) * 7, fFNx: a * 5, fBF: Math.max(0, a) * 6,
        fBN: Math.max(0, b) * 7, fBNx: b * 5, fFF: Math.max(0, b) * 6,
        tilt: a * 1.6, shellY: -Math.abs(a) * 2,
      });
    } else if (s === "held") {
      const sw = wave(t, 0.8);
      Object.assign(p, {
        lift: -16, tilt: sw * 6 - 4, hy: -12, hx: -4, lid: 0, eyeS: 1.15, mo: 0.8, lx: -0.3,
        fFN: 6 + S(t * 9) * 6, fBN: 6 + S(t * 9 + 2) * 6, fFF: 6 + S(t * 9 + 1) * 6, fBF: 6 + S(t * 9 + 3) * 6, fFNx: S(t * 9) * 4, fBNx: S(t * 9 + 2) * 4,
      });
    }
    return p;
  }

  const kick = (v, next) => {
    v.sy -= 1.1; v.sx += 0.6; v.shellY += 20;
    if (next === "request") v.hy += 80;
    if (next === "done") v.lift -= 70;
  };

  function apply(el, x, c) {
    const fx = Math.max(-1, Math.min(1, x.fx));
    el.root.setAttribute("transform", `translate(0 ${x.lift}) rotate(${x.tilt} 92 192) translate(92 197) scale(${fx * x.sx} ${x.sy}) translate(-92 -197)`);
    el.shadow.setAttribute("opacity", Math.max(0, 1 + x.lift / 40));
    const headIn = Math.max(0, Math.min(1, x.headIn)), legIn = Math.max(0, Math.min(1, x.legIn));
    // the head slides back into the shell along the neck
    const hx = 164 + x.hx - headIn * 30, hy = 116 + x.hy + headIn * 34, hs = x.hs * (1 - headIn * 0.4);
    const bx = 136 - headIn * 8, by = 162 + x.shellY;
    el.head.setAttribute("transform", `translate(${hx - 164} ${hy - 116}) rotate(${x.hr} 164 128) translate(164 116) scale(${hs}) translate(-164 -116)`);
    const mx = (bx + hx) / 2 + 6, my = Math.max(by, hy) - 4;
    const d = `M${bx} ${by} Q${mx} ${my} ${hx - 8} ${hy + 10}`;
    el.neckLine.setAttribute("d", d); el.neckFill.setAttribute("d", d);
    el.neckFold.setAttribute("d", `M${(bx + hx) / 2 - 4} ${(by + hy) / 2 + 6} q6 -2 10 3`);
    el.neckHead.setAttribute("opacity", 1 - Math.max(0, headIn - 0.75) * 4);
    el.shell.setAttribute("transform", `translate(0 ${x.shellY})`);
    el.peek.setAttribute("opacity", Math.max(0, Math.min(1, x.peek)));
    el.face.setAttribute("transform", `translate(${x.lx * 3} ${x.ly * 2})`);
    const lid = Math.max(0, Math.min(1, x.lid + c.blink * (1 - x.lid)));
    for (const [n, cx, cy, r] of [["L", 155, 113, 9.2], ["R", 178, 113, 8.2]]) {
      el["pupil" + n].setAttribute("transform", `translate(${x.lx * 2.6} ${x.ly * 2.4})`);
      const h = (2 * r + 8) * lid, top = cy - r - 4;
      el["lid" + n].setAttribute("height", h);
      el["lash" + n].setAttribute("d", `M${cx - r - 3} ${top + h} Q${cx} ${top + h + 1.5} ${cx + r + 3} ${top + h}`);
      el["lash" + n].setAttribute("opacity", lid > 0.05 ? 1 : 0);
    }
    el.eyesOpen.setAttribute("transform", `translate(166 113) scale(${x.eyeS}) translate(-166 -113)`);
    const happy = Math.max(0, Math.min(1, x.happy));
    el.eyesOpen.setAttribute("opacity", 1 - happy);
    el.eyesHappy.setAttribute("opacity", happy);
    el.glasses.setAttribute("opacity", Math.max(0, Math.min(1, x.glasses)));
    const mo = Math.max(0, Math.min(1, x.mo)), scroll = Math.max(0, Math.min(1, x.scroll));
    el.mouthOpen.setAttribute("opacity", mo > 0.08 ? 1 : 0);
    el.mouthOpen.setAttribute("transform", `translate(171 129) scale(1 ${0.3 + mo * 0.8}) translate(-171 -129)`);
    el.mouthClosed.setAttribute("opacity", mo > 0.08 || scroll > 0.5 ? 0 : 1);
    el.scroll.setAttribute("opacity", scroll);
    el.scroll.setAttribute("transform", `translate(172 133) scale(${0.4 + scroll * 0.6}) translate(-172 -133)`);
    const book = Math.max(0, Math.min(1, x.book));
    el.book.setAttribute("opacity", book);
    el.book.style.display = book < 0.02 ? "none" : "";
    if (book > 0.02) {
      const k = (c.t % 4.5) / 0.7;
      const f = k < 1 ? k : 1, sx = Math.cos(f * PI);
      el.turn.setAttribute("transform", `translate(171 0) scale(${sx} 1) translate(-171 0)`);
      el.turn.setAttribute("opacity", k < 1 ? 1 : 0);
    }
    const legs = { FN: [x.fFN, x.fFNx], BN: [x.fBN, x.fBNx], FF: [x.fFF, 0], BF: [x.fBF, 0] };
    for (const k in legs) {
      const [up, dx] = legs[k];
      const w = k === "FN" ? Math.max(0, x.wave) : 0;
      const rot = w * (-48 + wave(c.t, 1.4) * 14);
      el["leg" + k].setAttribute("transform", `translate(${dx} ${-up - legIn * 14 + x.shellY * 0.5}) rotate(${rot} ${k === "FN" ? 136 : 0} 162)`);
      el["leg" + k].setAttribute("opacity", Math.max(0, 1 - legIn * 1.6));
    }
    for (let i = 0; i < 3; i++) {
      const k = (c.t * 0.3 + i / 3) % 1;
      el["z" + i].setAttribute("transform", `translate(${150 + k * 24 + S(k * 6) * 4} ${150 - k * 70}) scale(${0.5 + k * 0.7})`);
      el["z" + i].setAttribute("opacity", S(k * PI) * Math.max(0, Math.min(1, x.zz)));
    }
  }

  registerCharacter({
    mount(host) {
      return rig(host, {
        markup, rest, pose, apply, kick, gestures: 3,
        states: ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"],
        stiff: { headIn: 70, legIn: 80, shellY: 120, hx: 110, hy: 110, fx: 140, book: 100, glasses: 120, scroll: 140, peek: 60, zz: 60, wave: 90 },
      });
    },
  });
})();
