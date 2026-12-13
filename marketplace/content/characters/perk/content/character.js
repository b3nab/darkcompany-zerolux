(() => {
  // Perk: a stovetop moka pot with stubby feet and one small arm. Faceted aluminium,
  // a bakelite handle, a lid it lifts like a hat. Pixel art on a 48x48 grid, 10 frames a second.
  const N = 48;
  const FPS = 10;
  const PAL = [
    null,
    [34, 30, 46, 255], // 1 O outline
    [248, 250, 253, 255], // 2 W highlight
    [218, 223, 232, 255], // 3 a light
    [178, 186, 201, 255], // 4 b mid
    [133, 141, 160, 255], // 5 c shade
    [92, 99, 120, 255], // 6 d deep
    [24, 22, 32, 255], // 7 k pupil
    [242, 124, 104, 255], // 8 K bakelite light
    [110, 62, 38, 255], // 9 e coffee
    [214, 152, 86, 255], // 10 f crema
    [90, 176, 255, 255], // 11 s flame
    [210, 236, 255, 255], // 12 t flame core
    [255, 143, 163, 255], // 13 p cheek
    [255, 170, 51, 255], // 14 g amber
    [212, 70, 62, 255], // 15 h bakelite
  ];
  const CH = { O: 1, W: 2, a: 3, b: 4, c: 5, d: 6, k: 7, K: 8, e: 9, f: 10, s: 11, t: 12, p: 13, g: 14, h: 15 };
  const sprite = (rows) => rows.map((row) => [...row].map((ch) => CH[ch] || 0));
  const EYE = {
    open: sprite([".kk.", "kWkk", "kkkk", "kkkk", ".kk."]),
    focus: sprite(["....", "....", "kkkk", "kWkk", ".kk."]),
    blink: sprite(["....", "....", "....", "kkkk", "...."]),
    glad: sprite(["....", ".kk.", "k..k", "....", "...."]),
    shut: sprite(["....", "....", "k..k", ".kk.", "...."]),
    wide: sprite([".kk.", "kWWk", "kWkk", "kkkk", ".kk."]),
    up: sprite([".kk.", "kWkk", "kkkk", ".kk.", "...."]),
  };
  const HANDLE = sprite([
    "KKhhhh",
    "Kh....",
    "Kh....",
    "hh....",
    "hh....",
    "hh....",
    "hh....",
    "hh....",
    ".hh...",
    ".hhhhh",
  ]);
  const KNOB = sprite([".KK.", "Khhh", "hhhh"]);
  const CUP = sprite(["ffef.", "aaaab", "aaaabb", "abbb.b", ".bbb."]);
  const PUFF = [sprite([".aa.", "aWaa", ".aa."]), sprite(["..aa..", ".aWaa.", "aaaaab", ".abbb."]), sprite([".aa", "aab"])];
  const Z = [sprite(["bbbb", "..b.", ".b..", "bbbb"]), sprite(["bbbbb", "...b.", "..b..", ".b...", "bbbbb"])];
  const reduced = () =>
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  registerCharacter({
    mount(host, options) {
      const size = options?.size || host.clientWidth || 128;
      // Pixels stay square and equal: draw at a whole multiple of the grid, and let the
      // browser shrink only the last bit (or the whole of it below 48 px).
      const scale = Math.max(1, Math.ceil((size * (window.devicePixelRatio || 1)) / N));
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = N * scale;
      canvas.className = "b4-perk";
      canvas.style.cssText = `position:absolute;inset:0;width:100%;height:100%;image-rendering:${N * scale === size ? "pixelated" : "auto"}`;
      host.append(canvas);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const grid = document.createElement("canvas");
      grid.width = grid.height = N;
      const gctx = grid.getContext("2d");
      const img = gctx.createImageData(N, N);
      const body = new Uint8Array(N * N);
      const over = new Uint8Array(N * N);
      const under = new Uint8Array(N * N);
      const put = (layer, x, y, c) => {
        x = Math.round(x); y = Math.round(y);
        if (c && x >= 0 && y >= 0 && x < N && y < N) layer[y * N + x] = c;
      };
      const stamp = (layer, spr, x, y, flipX = false) => {
        for (let j = 0; j < spr.length; j++)
          for (let i = 0; i < spr[j].length; i++) put(layer, x + (flipX ? spr[j].length - 1 - i : i), y + j, spr[j][i]);
      };
      // Faceted aluminium: vertical bands across the width, darker at the edges.
      const trapezoid = (cx, top, rows, wTop, wBot, bevel = true) => {
        for (let j = 0; j < rows; j++) {
          const w = Math.round(wTop + ((wBot - wTop) * j) / Math.max(1, rows - 1));
          const cut = bevel && (j === 0 || j === rows - 1) ? 1 : 0;
          const x0 = cx - Math.floor(w / 2), x1 = x0 + w - 1;
          for (let x = x0 + cut; x <= x1 - cut; x++) {
            // Edge bands follow the profile; the highlight is a straight vertical strip.
            const l = x - x0, r = x1 - x;
            const c = l === 0 ? CH.c : r === 0 ? CH.d : r <= 2 ? CH.c : x === cx - 4 || x === cx - 3 ? CH.W : x < cx - 4 ? CH.a : x > cx + 3 ? CH.b : CH.a;
            put(body, x, top + j, c);
          }
        }
      };
      const outline = () => {
        const copy = body.slice();
        for (let y = 0; y < N; y++)
          for (let x = 0; x < N; x++) {
            if (copy[y * N + x]) continue;
            const near = (dx, dy) => {
              const X = x + dx, Y = y + dy;
              return X >= 0 && Y >= 0 && X < N && Y < N && copy[Y * N + X];
            };
            if (near(1, 0) || near(-1, 0) || near(0, 1) || near(0, -1)) body[y * N + x] = CH.O;
          }
      };
      const line = (x0, y0, x1, y1, c) => {
        const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
        for (let i = 0; i <= n; i++) put(body, x0 + ((x1 - x0) * i) / (n || 1), y0 + ((y1 - y0) * i) / (n || 1), c);
      };

      let state = "idle", since = 0, dir = 1, lookX = 0, lookY = 0, tick = 0, timer = 0;
      let nextBlink = 15 + Math.floor(Math.random() * 30), blinkAt = -99, twice = false;
      let nextFidget = 40 + Math.floor(Math.random() * 50), fidgetAt = -99, fidget = "";
      const still = reduced();
      const phase = Math.floor(Math.random() * 40);

      const compose = () => {
        body.fill(0); over.fill(0); under.fill(0);
        const s = state, u = tick - since;
        if (!still && tick >= nextBlink) {
          blinkAt = tick; twice = Math.random() < 0.25;
          nextBlink = tick + 16 + Math.floor(Math.random() * 42);
        }
        if (!still && s === "idle" && tick >= nextFidget) {
          fidgetAt = tick; fidget = ["glance", "puff", "glance", "tap"][Math.floor(Math.random() * 4)];
          nextFidget = tick + 45 + Math.floor(Math.random() * 60);
        }
        const fu = tick - fidgetAt;
        const fid = s === "idle" && fu < 16 ? fidget : "";
        const blinking = tick - blinkAt < 2 || (twice && tick - blinkAt >= 3 && tick - blinkAt < 5);

        // Pose numbers.
        let dy = 0, sit = 0, lid = 0, jx = 0, footL = 0, footR = 0, eye = blinking ? "blink" : "open";
        let lx = Math.round(lookX + (fid === "glance" ? (fu < 8 ? -1 : 1) : 0)), ly = Math.round(lookY);
        let hand = [37, 33], mouth = 0, cup = false, steam = 0, flame = false, whistle = false, zs = false, arcs = false;
        const breath = still ? 0 : Math.floor((tick + phase) / 11) % 2;
        if (s === "idle") {
          lid = breath ? 0 : 0; dy = 0;
          if (breath) lid = -1; // the lid settles on each breath
          lid = breath;
          if (fid === "puff") steam = 1;
          if (fid === "tap") { footR = fu % 4 < 2 ? 1 : 0; }
        } else if (s === "working") {
          flame = true; steam = 2; eye = blinking ? "blink" : "focus"; ly = 1;
          lid = still ? 1 : [0, 1, 0, 0, 1, 0, 0, 0][(tick + phase) % 8];
          jx = still ? 0 : [0, 0, 0, 1, 0, 0, -1, 0, 0, 0][(tick + phase) % 10];
          hand = [36, 34];
        } else if (s === "request") {
          const calm = u > 80;
          const beat = still ? 1 : calm ? (u % 40 < 8 ? 1 : 0) : 1;
          const wave = still ? 0 : Math.floor(tick / 2) % 2;
          hand = beat ? [39 + wave, 17 + wave] : [37, 33];
          lid = beat ? (still ? 3 : [1, 3, 4, 4, 3, 1][u % 6]) : 0;
          whistle = calm ? beat : true;
          eye = blinking ? "blink" : "up"; ly = -1; lx = 0;
          dy = beat && !still ? [0, 0, -1, -1, 0, 0][u % 6] : 0;
        } else if (s === "done") {
          eye = "glad"; cup = true; hand = [38, 28];
          dy = still ? 0 : u < 6 ? [0, -1, -2, -2, -1, 0][u] : 0;
          steam = 0;
        } else if (s === "listening") {
          eye = blinking ? "blink" : "wide"; lx = 0; ly = 0; lid = 1; hand = [36, 24]; arcs = true;
        } else if (s === "speaking") {
          const syl = still ? 2 : [0, 2, 1, 2, 0, 1, 2, 1, 0, 0, 2, 1][(tick + phase) % 12];
          mouth = syl; lid = syl > 1 ? 1 : 0; lx = 0; ly = 0;
          hand = still ? [38, 30] : [[37, 32], [38, 30], [39, 29], [38, 31]][Math.floor((tick + phase) / 3) % 4];
        } else if (s === "asleep") {
          eye = "shut"; sit = 2; zs = true; hand = [36, 38];
          dy = breath;
        } else if (s === "walking") {
          const f = still ? 0 : Math.floor((tick + phase) / 2) % 4;
          footL = f === 0 ? 1 : 0; footR = f === 2 ? 1 : 0;
          dy = f % 2 ? -1 : 0; lx = 1;
          hand = [[38, 34], [37, 33], [36, 34], [37, 33]][f];
          lid = f % 2;
        } else if (s === "held") {
          eye = "wide"; lid = 2; dy = -3; jx = still ? 0 : [0, 1, 0, -1][tick % 4];
          footL = -2; footR = -2; hand = [40 + (tick % 2), 22 + (tick % 3)]; mouth = 2; lx = 0; ly = 0;
        }

        const cx = 24 + jx, base = 44 + dy + sit; // boiler bottom row
        // Feet (behind the boiler).
        if (s !== "asleep") {
          const fy = 45 + dy;
          const foot = (x, lift) => { const y = fy - lift; put(body, x, y, CH.h); put(body, x + 1, y, CH.h); put(body, x, y + 1, CH.h); put(body, x + 1, y + 1, CH.h); put(body, x + 2, y + 1, CH.h); };
          foot(cx - 6 + (footL > 0 ? 1 : 0), footL);
          foot(cx + 3 + (footR > 0 ? 1 : 0), footR);
        }
        // Boiler, waist, jug.
        trapezoid(cx, base - 10, 11, 15, 22);
        for (let x = cx - 8; x <= cx + 7; x++) put(body, x, base - 11, x < cx - 5 || x > cx + 5 ? CH.d : CH.c);
        // Safety valve: a little bump on the boiler.
        put(body, cx + 9, base - 6, CH.b); put(body, cx + 9, base - 5, CH.c);
        const jugTop = base - 26;
        trapezoid(cx, jugTop, 15, 22, 15);
        // Spout.
        for (const [x0, x1, y, c] of [[8, 14, 0, CH.a], [8, 12, 1, CH.b], [9, 10, 2, CH.c]]) for (let x = x0; x <= x1; x++) put(body, cx + x, jugTop - 2 + y, x === x1 ? CH.c : c);
        // Handle on the back.
        stamp(body, HANDLE, cx - 16, jugTop + 2);
        // Lid and knob, lifted by `lid` pixels; a dark gap shows under it.
        const ly0 = jugTop - 3 - lid;
        if (lid > 0) for (let x = cx - 9; x <= cx + 8; x++) put(body, x, jugTop - 1, CH.d);
        trapezoid(cx, ly0, 3, 16, 22, false);
        put(body, cx - 8, ly0, 0); put(body, cx + 7, ly0, 0);
        stamp(body, KNOB, cx - 2, ly0 - 3);
        // Face.
        const ex = cx - 6 + lx, ey = jugTop + 4 + ly;
        stamp(body, EYE[eye], ex, ey);
        stamp(body, EYE[eye], ex + 8, ey);
        put(body, ex - 1, ey + 6, CH.p); put(body, ex, ey + 6, CH.p); put(body, ex + 11, ey + 6, CH.p); put(body, ex + 12, ey + 6, CH.p);
        if (mouth === 1) { put(body, cx + 1, ey + 7, CH.k); put(body, cx + 2, ey + 7, CH.k); }
        if (mouth === 2) for (const [x, y] of [[1, 6], [2, 6], [0, 7], [3, 7], [1, 8], [2, 8]]) put(body, cx + x, ey + y, CH.k), put(body, cx + 1, ey + 7, CH.e), put(body, cx + 2, ey + 7, CH.e);
        if (eye === "glad") { put(body, cx, ey + 6, CH.k); put(body, cx + 1, ey + 7, CH.k); put(body, cx + 2, ey + 7, CH.k); put(body, cx + 3, ey + 6, CH.k); }
        // Arm: a thin bakelite line to a round hand.
        const sx = cx + 9, sy = jugTop + 9;
        const hx = hand[0] + jx, hy = hand[1] + dy + sit;
        line(sx, sy, hx, hy, CH.h);
        put(body, hx, hy, CH.h); put(body, hx + 1, hy, CH.K); put(body, hx, hy + 1, CH.h); put(body, hx + 1, hy + 1, CH.h);
        if (cup) stamp(body, CUP, hx - 1, hy - 4);
        // Steam from the spout: puffs that rise and drift.
        if (steam && !still) {
          const n = steam === 2 ? 3 : 1;
          for (let k = 0; k < n; k++) {
            const f = ((tick + phase) / (steam === 2 ? 9 : 14) + k / n) % 1;
            if (steam === 1 && (fu > 14)) break;
            const spr = PUFF[f < 0.33 ? 0 : f < 0.75 ? 1 : 2];
            stamp(body, spr, cx + 11 + Math.round(f * 5), jugTop - 6 - Math.round(f * 12));
          }
        } else if (steam === 2) stamp(body, PUFF[1], cx + 12, jugTop - 10);
        if (cup && !still) stamp(body, PUFF[2], hx + 1, hy - 8 - (tick % 6 < 3 ? 0 : 1));
        if (zs) for (let k = 0; k < 2; k++) {
          const f = ((tick + phase) / 14 + k / 2) % 1;
          if (still && k) continue;
          stamp(body, Z[k], cx + 10 + Math.round(f * 5), jugTop - 4 - Math.round(f * 12));
        }
        if (whistle) {
          // The whistle: an amber puff above the lifted lid.
          stamp(body, sprite(["..ggg..", ".ggggg.", "ggggggg", ".ggggg."]), cx + 10, jugTop - 8);
          stamp(body, sprite([".gg", "ggg", ".g."]), cx + 15, jugTop - 12);
        }
        outline();
        if (flame) {
          // Blue gas flame licking under the boiler, between the feet.
          const fl = still ? 0 : (tick + phase) % 3;
          for (let x = cx - 4; x <= cx + 3; x++) {
            const hgt = 1 + ((x + fl) % 3 === 0 ? 1 : 0);
            for (let j = 0; j < hgt; j++) put(over, x, 46 - j, j === 0 && x > cx - 3 && x < cx + 2 ? CH.t : CH.s);
          }
        }
        if (arcs && !still) {
          const f = Math.floor(tick / 3) % 3;
          for (let k = 0; k < 2; k++) {
            const r = 2 + ((f + k) % 3) * 2;
            for (let j = -1; j <= 1; j++) put(over, cx + 13 + r, jugTop + 6 + j * (1 + Math.floor(r / 3)), CH.c);
          }
        }
        // Shadow.
        const w = s === "held" ? 7 : 11;
        for (let x = -w; x <= w; x++) put(under, cx + x, 47, Math.abs(x) > w - 2 ? 16 : 17);
      };

      const render = () => {
        compose();
        const data = img.data;
        for (let i = 0; i < N * N; i++) {
          const c = over[i] || body[i];
          let rgba;
          if (c) rgba = PAL[c];
          else if (under[i] === 16) rgba = [0, 0, 0, 22];
          else if (under[i] === 17) rgba = [0, 0, 0, 42];
          else rgba = [0, 0, 0, 0];
          const o = (dir < 0 ? Math.floor(i / N) * N + (N - 1 - (i % N)) : i) * 4;
          data[o] = rgba[0]; data[o + 1] = rgba[1]; data[o + 2] = rgba[2]; data[o + 3] = rgba[3];
        }
        gctx.putImageData(img, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(grid, 0, 0, canvas.width, canvas.height);
      };
      const settle = () => {
        tick = since + (state === "request" ? 2 : state === "done" ? 12 : 5);
        render();
      };
      if (still) settle();
      else {
        tick = Math.floor(Math.random() * 100);
        render();
        timer = setInterval(() => { tick++; render(); }, 1000 / FPS);
      }
      return {
        set(next) {
          const known = ["idle", "working", "request", "done", "listening", "speaking", "asleep", "walking", "held"];
          const s = known.includes(next) ? next : "idle";
          if (s === state && since) return;
          state = s;
          since = tick;
          if (still) settle(); else render();
        },
        face(direction) {
          dir = direction < 0 ? -1 : 1;
          render();
        },
        look(x, y) {
          lookX = Math.max(-1, Math.min(1, +x || 0)) * dir;
          lookY = Math.max(-1, Math.min(1, +y || 0));
          render();
        },
        destroy() {
          clearInterval(timer);
          canvas.remove();
        },
      };
    },
  });
})();
