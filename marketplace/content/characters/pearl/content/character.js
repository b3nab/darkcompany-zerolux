// Pearl, an axolotl: it never walks, it swims through the air. Soft vector, smooth wet skin, light from the top left.
(() => {
  const SLOT = "a4";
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

  // ---- Pearl
  const C = {
    skin: "#f59bbc", skinLight: "#ffe3ec", skinShade: "#cf5f88", ink: "#7d1f49",
    gill: "#e2427f", gillTip: "#ff9cbd", gillHot: "#ff6a4d", belly: "#ffd9e6", freckle: "#e1789c",
    pearl: "#f3efff", pearlDeep: "#a99bd6", mouth: "#7a1f45", tongue: "#ff8fae", rim: "#fff3f8",
  };
  const S = Math.sin, PI = Math.PI;
  const wave = (t, f, p = 0) => S(t * 2 * PI * f + p);

  const HEAD = "M114 54 C150 54 166 76 166 98 C166 121 144 136 114 136 C84 136 62 121 62 98 C62 76 78 54 114 54 Z";
  const FROND = "M0 3 C-7 -1 -9 -8 -6.5 -12 C-11 -14 -11 -20 -7 -22.5 C-10.5 -26.5 -8.5 -33 -3.5 -33 C-3.5 -37 -1.5 -40 0 -41 C1.5 -40 3.5 -37 3.5 -33 C8.5 -33 10.5 -26.5 7 -22.5 C11 -20 11 -14 6.5 -12 C9 -8 7 -1 0 3 Z";
  // base point and resting angle of each gill frond (left three, right three)
  const GILLS = [[70, 76, -52], [64, 94, -86], [69, 112, -122], [158, 76, 52], [164, 94, 86], [159, 112, 122]];

  const markup = (id) => `
  <defs>
    <radialGradient id="${id}skin" cx=".34" cy=".26" r=".95"><stop offset="0" stop-color="${C.skinLight}"/><stop offset=".5" stop-color="${C.skin}"/><stop offset="1" stop-color="${C.skinShade}"/></radialGradient>
    <linearGradient id="${id}gill" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${C.gill}"/><stop offset="1" stop-color="${C.gillTip}"/></linearGradient>
    <linearGradient id="${id}gillHot" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${C.gillHot}"/><stop offset="1" stop-color="#ffd27a"/></linearGradient>
    <linearGradient id="${id}fin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.gillTip}" stop-opacity=".85"/><stop offset="1" stop-color="${C.skin}" stop-opacity=".5"/></linearGradient>
    <radialGradient id="${id}pearl" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="${C.pearl}"/><stop offset="1" stop-color="${C.pearlDeep}"/></radialGradient>
    <radialGradient id="${id}gloss" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}shadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".26"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}rim" x1="0" y1="0" x2="1" y2=".7"><stop offset=".55" stop-color="${C.rim}" stop-opacity="0"/><stop offset="1" stop-color="${C.rim}" stop-opacity=".9"/></linearGradient>
    <clipPath id="${id}headClip"><path d="${HEAD}"/></clipPath>
  </defs>
  <ellipse data-p="shadow" cx="104" cy="196" rx="44" ry="4.5" fill="url(#${id}shadow)"/>
  <g data-p="root">
    <g data-p="tail">
      <path d="M64 108 C48 92 24 86 3 96 C14 106 28 124 64 148 Z" fill="url(#${id}fin)" stroke="${C.ink}" stroke-opacity=".3" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M64 118 C48 114 28 106 10 100 C24 114 42 128 64 140 Z" fill="url(#${id}skin)" stroke="${C.ink}" stroke-opacity=".5" stroke-width="1.8" stroke-linejoin="round"/>
    </g>
    <g data-p="legB"><path d="M72 142 C70 147 67 150 63 151" fill="none" stroke="${C.skinShade}" stroke-width="7" stroke-linecap="round"/>
      <circle cx="60" cy="151" r="2.2" fill="${C.skinShade}"/><circle cx="63" cy="154" r="2.2" fill="${C.skinShade}"/></g>
    <g data-p="body">
      <ellipse cx="84" cy="128" rx="34" ry="21" transform="rotate(-6 84 128)" fill="url(#${id}skin)" stroke="${C.ink}" stroke-opacity=".7" stroke-width="2.2"/>
      <ellipse cx="88" cy="138" rx="22" ry="8" fill="${C.belly}" opacity=".7"/>
    </g>
    <g data-p="head">
      ${GILLS.map(([gx, gy, a], i) => `<g data-p="g${i}" transform="translate(${gx} ${gy}) rotate(${a})">
        <path d="${FROND}" fill="url(#${id}gill)" stroke="${C.ink}" stroke-opacity=".45" stroke-width="1.4" stroke-linejoin="round"/>
        <path data-p="gh${i}" d="${FROND}" fill="url(#${id}gillHot)" opacity="0"/>
        <path d="M0 0 V-34" stroke="${C.gill}" stroke-width="1.6" stroke-linecap="round" opacity=".8"/>
      </g>`).join("")}
      <path d="${HEAD}" fill="url(#${id}skin)" stroke="${C.ink}" stroke-opacity=".7" stroke-width="2.4"/>
      <g clip-path="url(#${id}headClip)">
        <ellipse cx="116" cy="128" rx="40" ry="12" fill="${C.belly}" opacity=".55"/>
        <path d="${HEAD}" fill="none" stroke="url(#${id}rim)" stroke-width="6"/>
        <ellipse cx="92" cy="68" rx="18" ry="8" transform="rotate(-20 92 68)" fill="url(#${id}gloss)"/>
        <circle cx="122" cy="62" r="1.8" fill="${C.freckle}"/><circle cx="130" cy="66" r="1.4" fill="${C.freckle}"/><circle cx="114" cy="60" r="1.3" fill="${C.freckle}"/><circle cx="140" cy="72" r="1.6" fill="${C.freckle}"/><circle cx="104" cy="64" r="1.1" fill="${C.freckle}"/>
      </g>
      <g data-p="face">
        <ellipse cx="88" cy="106" rx="8" ry="4.5" fill="#ff7fa6" opacity=".45"/><ellipse cx="146" cy="106" rx="7" ry="4.2" fill="#ff7fa6" opacity=".45"/>
        <g data-p="eyesOpen">
          ${[["L", 95, 90, 10], ["R", 139, 90, 9.2]].map(([n, cx, cy, r]) => `
          <clipPath id="${id}e${n}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>
          <circle cx="${cx}" cy="${cy}" r="${r + 1.6}" fill="${C.ink}" opacity=".35"/>
          <g clip-path="url(#${id}e${n})">
            <circle cx="${cx}" cy="${cy}" r="${r}" fill="#1a0a14"/>
            <g data-p="pupil${n}"><circle cx="${cx + r * 0.3}" cy="${cy - r * 0.32}" r="${r * 0.36}" fill="#fff"/><circle cx="${cx - r * 0.34}" cy="${cy + r * 0.36}" r="${r * 0.15}" fill="#fff" opacity=".85"/>
              <circle cx="${cx}" cy="${cy}" r="${r * 0.7}" fill="#55203d" opacity=".55"/></g>
            <rect data-p="lid${n}" x="${cx - r - 2}" y="${cy - r - 2}" width="${2 * r + 4}" height="0" fill="url(#${id}skin)"/>
            <path data-p="lash${n}" d="M0 0" stroke="${C.ink}" stroke-width="2.2" stroke-linecap="round"/>
          </g>`).join("")}
        </g>
        <g data-p="eyesHappy" opacity="0" fill="none" stroke="#1a0a14" stroke-width="3.4" stroke-linecap="round"><path d="M86 93 Q95 82 104 93"/><path d="M131 93 Q139 83 147 93"/></g>
        <g data-p="eyesShut" opacity="0" fill="none" stroke="#1a0a14" stroke-width="3" stroke-linecap="round"><path d="M86 90 Q95 97 104 90"/><path d="M131 90 Q139 96 147 90"/></g>
        <path data-p="mouthClosed" d="M102 108 Q119 120 136 107" fill="none" stroke="${C.mouth}" stroke-width="2.6" stroke-linecap="round"/>
        <g data-p="mouthOpen" opacity="0"><ellipse cx="119" cy="112" rx="8" ry="7" fill="${C.mouth}"/><ellipse cx="119" cy="116" rx="5" ry="2.6" fill="${C.tongue}"/></g>
        <g data-p="mouthSmile" opacity="0"><path d="M102 106 Q119 126 136 105 Q119 113 102 106 Z" fill="${C.mouth}" stroke="${C.mouth}" stroke-width="2" stroke-linejoin="round"/></g>
      </g>
    </g>
    <g data-p="pearl" opacity="0">
      <circle cx="0" cy="0" r="10" fill="url(#${id}pearl)" stroke="${C.pearlDeep}" stroke-width="1.2"/>
      <ellipse cx="-3" cy="-4" rx="3.6" ry="2.4" fill="#fff" transform="rotate(-30 -3 -4)"/>
      <g data-p="glint"><path d="M12 -14 q1 5 6 6 q-5 1 -6 6 q-1 -5 -6 -6 q5 -1 6 -6Z" fill="#fff"/></g>
    </g>
    <g data-p="armL"><g transform="translate(104 130)"><g data-p="armLx"><path d="M0 0 C-.5 5 -1.5 8 -2 11" fill="none" stroke="${C.ink}" stroke-opacity=".4" stroke-width="9.5" stroke-linecap="round"/><path d="M0 0 C-.5 5 -1.5 8 -2 11" fill="none" stroke="${C.skin}" stroke-width="7" stroke-linecap="round"/>
      <circle cx="-5.5" cy="13" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/><circle cx="-2" cy="15.5" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/><circle cx="1.8" cy="14.5" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/></g></g></g>
    <g data-p="armR"><g transform="translate(134 128)"><g data-p="armRx"><path d="M0 0 C.5 5 1.5 8 2 11" fill="none" stroke="${C.ink}" stroke-opacity=".4" stroke-width="9.5" stroke-linecap="round"/><path d="M0 0 C.5 5 1.5 8 2 11" fill="none" stroke="${C.skin}" stroke-width="7" stroke-linecap="round"/>
      <circle cx="-1.8" cy="14.5" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/><circle cx="2" cy="15.5" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/><circle cx="5.5" cy="13" r="2.4" fill="${C.skin}" stroke="${C.ink}" stroke-opacity=".4"/></g></g></g>
    <g data-p="bubbles" fill="none" stroke="#ffffff" stroke-width="1.6">
      ${[0, 1, 2, 3].map((i) => `<circle data-p="b${i}" r="${2.4 + (i % 2) * 1.6}" stroke="${C.skinShade}" stroke-opacity=".7" fill="#fff" fill-opacity=".35"/>`).join("")}
    </g>
    <g data-p="zz" fill="none" stroke="${C.gill}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
      ${[0, 1, 2].map((i) => `<path data-p="z${i}" d="M-5 -5 H5 L-5 5 H5"/>`).join("")}
    </g>
  </g>`;

  const rest = {
    sx: 1, sy: 1, y: 0, rot: 0, scale: 1, tail: 0, hr: 0, spread: 0, gs: 1, hot: 0, lx: 0, ly: 0, lid: 0, eyeS: 1,
    happy: 0, shut: 0, mo: 0, smile: 0, aL: 28, aR: -28, pearl: 0, px: 120, py: 140, bub: 0, zz: 0,
  };

  function pose(s, c) {
    const t = c.t, bob = wave(t, 0.35, c.seed);
    const [lx, ly] = c.look;
    const p = { y: bob * 4, rot: wave(t, 0.18, 1) * 2, tail: wave(t, 0.5) * 8, sy: 1 + bob * 0.01, lx, ly, spread: wave(t, 0.4, 2) * 4 };
    if (s === "idle") {
      // gestures: 0 a tail flick and a little roll, 1 a bubble, 2 a gill shiver
      if (c.gk === 0) { p.rot = c.g * S(c.gp * PI * 2) * 12; p.tail = c.g * S(c.t * 18) * 26; }
      if (c.gk === 1) { p.mo = c.g * 0.6; p.bub = c.g; }
      if (c.gk === 2) { p.spread = c.g * S(c.t * 34) * 9; p.gs = 1 + c.g * 0.06; }
    } else if (s === "working") {
      const rub = wave(t, 2.6);
      Object.assign(p, {
        hr: 7, lx: 0.1 + rub * 0.12, ly: 1, lid: 0.25, pearl: 1.35, px: 119 + rub * 2.5, py: 146, aL: -38 + rub * 10, aR: 38 + rub * 10,
        spread: wave(t, 1.6) * 6, bub: 0.6, y: bob * 2 - 4,
      });
    } else if (s === "request") {
      const pulse = (t % 2.6) < 1 ? S(((t % 2.6) / 1) * PI) : 0;
      Object.assign(p, {
        scale: 1.06 + pulse * 0.03, spread: 14 + pulse * 10, gs: 1.14 + pulse * 0.06, hot: 1, mo: 0.45, eyeS: 1.1, lx: lx * 0.4, ly: ly * 0.4 - 0.1,
        aR: -150 + S(t * 2 * PI * 1.6) * 26, y: -6 + bob * 3, hr: pulse * -4,
      });
    } else if (s === "done") {
      Object.assign(p, { happy: 1, smile: 1, pearl: 1.3, px: 132, py: 44, aR: -168, aL: 20, spread: 10 + wave(t, 0.8) * 4, gs: 1.06, y: 6 + bob * 3 });
    } else if (s === "listening") {
      Object.assign(p, { hr: -12, spread: -14, gs: 1.08, eyeS: 1.12, lx: lx * 0.4 - 0.15, ly: ly * 0.4, scale: 1.03, aL: -20 });
    } else if (s === "speaking") {
      const syl = Math.max(0, S(t * 12) * 0.6 + S(t * 6.9 + 1) * 0.5);
      Object.assign(p, { mo: syl, bub: 0.8, hr: wave(t, 0.5) * 4, spread: syl * 6 });
    } else if (s === "asleep") {
      Object.assign(p, { y: 34 + bob * 2, rot: 8, tail: 52, hr: 10, spread: 22, gs: 0.92, shut: 1, zz: 1, sy: 0.96, sx: 1.03, aL: 20, aR: 20 });
    } else if (s === "walking") {
      const sw = wave(t, 1.3);
      Object.assign(p, {
        rot: 10, y: bob * 3, tail: sw * 26, spread: -16 + sw * 4, gs: 0.96, lx: 0.8, aL: 40, aR: 40, sx: 1 + sw * 0.015,
      });
    } else if (s === "held") {
      Object.assign(p, { y: -8, rot: wave(t, 0.7) * 8, tail: 40 + wave(t, 1.1) * 10, spread: 24, gs: 0.9, eyeS: 1.16, mo: 0.7, sy: 1.04, sx: 0.96, aL: 125, aR: -125 });
    }
    return p;
  }

  const kick = (v, next) => { v.sy -= 1.2; v.sx += 0.8; v.spread += 120; if (next === "done") v.y -= 90; };

  function apply(el, x, c) {
    const fx = Math.max(-1, Math.min(1, x.fx));
    el.root.setAttribute("transform", `translate(0 ${x.y}) translate(104 112) rotate(${x.rot}) scale(${fx * x.sx * x.scale * 0.9} ${x.sy * x.scale * 0.9}) translate(-110 -110)`);
    el.shadow.setAttribute("rx", 44 + x.y * 0.4);
    el.shadow.setAttribute("opacity", 0.55 + x.y / 60);
    el.tail.setAttribute("transform", `rotate(${x.tail} 62 128)`);
    el.legB.setAttribute("transform", `rotate(${x.tail * 0.3} 70 142)`);
    el.head.setAttribute("transform", `rotate(${x.hr} 112 128)`);
    el.face.setAttribute("transform", `translate(${x.lx * 3} ${x.ly * 2.4})`);
    const hot = Math.max(0, Math.min(1, x.hot));
    for (let i = 0; i < 6; i++) {
      const [gx, gy, a] = GILLS[i], side = i < 3 ? -1 : 1, k = i % 3;
      const sway = S(c.t * 2.2 + i * 0.9) * 5;
      el["g" + i].setAttribute("transform", `translate(${gx} ${gy}) rotate(${a + side * (x.spread * (0.6 + k * 0.25) + sway)}) scale(${x.gs * (k === 1 ? 1.12 : 1)})`);
      el["gh" + i].setAttribute("opacity", hot * (0.55 + 0.35 * S(c.t * 3)));
    }
    const lid = Math.max(0, Math.min(1, x.lid + c.blink * (1 - x.lid)));
    for (const [n, cx, cy, r] of [["L", 95, 90, 10], ["R", 139, 90, 9.2]]) {
      el["pupil" + n].setAttribute("transform", `translate(${x.lx * 2.6} ${x.ly * 2.6})`);
      const h = (2 * r + 4) * lid, top = cy - r - 2;
      el["lid" + n].setAttribute("height", h);
      el["lash" + n].setAttribute("d", `M${cx - r - 1} ${top + h} H${cx + r + 1}`);
      el["lash" + n].setAttribute("opacity", lid > 0.05 ? 1 : 0);
    }
    const happy = Math.max(0, Math.min(1, x.happy)), shut = Math.max(0, Math.min(1, x.shut));
    el.eyesOpen.setAttribute("opacity", 1 - Math.max(happy, shut));
    el.eyesOpen.setAttribute("transform", `translate(117 90) scale(${x.eyeS}) translate(-117 -90)`);
    el.eyesHappy.setAttribute("opacity", happy);
    el.eyesShut.setAttribute("opacity", shut);
    const mo = Math.max(0, Math.min(1, x.mo)), sm = Math.max(0, Math.min(1, x.smile));
    el.mouthOpen.setAttribute("opacity", mo > 0.08 && sm < 0.5 ? 1 : 0);
    el.mouthOpen.setAttribute("transform", `translate(119 108) scale(${0.6 + mo * 0.5} ${0.25 + mo * 0.85}) translate(-119 -108)`);
    el.mouthSmile.setAttribute("opacity", sm);
    el.mouthClosed.setAttribute("opacity", mo > 0.08 || sm > 0.5 ? 0 : 1);
    el.armLx.setAttribute("transform", `rotate(${x.aL})`);
    el.armRx.setAttribute("transform", `rotate(${x.aR})`);
    const pearl = Math.max(0, Math.min(1.4, x.pearl));
    el.pearl.setAttribute("opacity", Math.min(1, pearl));
    el.pearl.setAttribute("transform", `translate(${x.px} ${x.py}) scale(${0.3 + pearl * 0.7})`);
    el.glint.setAttribute("opacity", 0.4 + 0.6 * Math.max(0, S(c.t * 2.4)));
    el.glint.setAttribute("transform", `scale(${0.7 + 0.3 * S(c.t * 2.4)})`);
    const bub = Math.max(0, Math.min(1, x.bub));
    for (let i = 0; i < 4; i++) {
      const k = (c.t * 0.45 + i / 4) % 1;
      el["b" + i].setAttribute("cx", 124 + i * 3 + S(k * 9 + i) * 5);
      el["b" + i].setAttribute("cy", 110 - k * 80);
      el["b" + i].setAttribute("opacity", bub * S(k * PI));
    }
    for (let i = 0; i < 3; i++) {
      const k = (c.t * 0.3 + i / 3) % 1;
      el["z" + i].setAttribute("transform", `translate(${150 + k * 24 + S(k * 6) * 4} ${70 - k * 56}) scale(${0.5 + k * 0.7})`);
      el["z" + i].setAttribute("opacity", S(k * PI) * Math.max(0, Math.min(1, x.zz)));
    }
  }

  registerCharacter({
    mount(host) {
      return rig(host, {
        markup, rest, pose, apply, kick, gestures: 3,
        states: ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"],
        stiff: { y: 90, spread: 120, tail: 120, fx: 140, pearl: 150, px: 120, py: 120, hot: 80, shut: 120, zz: 60, bub: 80 },
      });
    },
  });
})();
