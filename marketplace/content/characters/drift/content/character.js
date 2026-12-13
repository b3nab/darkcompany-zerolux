(() => {
  // Drift: a little blimp robot. Silver envelope, red fins, a gondola with lit windows.
  // Pixel art on a 48x48 grid, 15 colours, 10 frames a second.
  const N = 48;
  const FPS = 10;
  // Palette: index 0 is transparent.
  const PAL = [
    null,
    [42, 36, 64, 255], // 1 O outline
    [255, 255, 255, 255], // 2 W highlight
    [236, 240, 247, 255], // 3 a light
    [204, 211, 226, 255], // 4 b mid
    [154, 163, 190, 255], // 5 c shade
    [110, 117, 148, 255], // 6 d deep
    [255, 90, 95, 255], // 7 r red
    [196, 52, 74, 255], // 8 R red shade
    [58, 63, 102, 255], // 9 n navy
    [38, 42, 72, 255], // 10 N navy dark
    [255, 214, 92, 255], // 11 y window
    [21, 19, 31, 255], // 12 k pupil
    [255, 150, 172, 255], // 13 p cheek
    [255, 240, 176, 255], // 14 s beam (dithered)
    [255, 170, 51, 255], // 15 g amber
  ];
  const CH = { O: 1, W: 2, a: 3, b: 4, c: 5, d: 6, r: 7, R: 8, n: 9, N: 10, y: 11, k: 12, p: 13, s: 14, g: 15 };
  const sprite = (rows) => rows.map((row) => [...row].map((ch) => CH[ch] || 0));
  const EYE = {
    open: sprite([".kk.", "kWkk", "kkkk", "kkkk", ".kk."]),
    openB: sprite([".k.", "kWk", "kkk", "kkk", ".k."]),
    focus: sprite(["....", "....", "kkkk", "kWkk", ".kk."]),
    focusB: sprite(["...", "...", "kkk", "kWk", ".k."]),
    blink: sprite(["....", "....", "....", "kkkk", "...."]),
    blinkB: sprite(["...", "...", "...", "kkk", "..."]),
    glad: sprite(["....", ".kk.", "k..k", "....", "...."]),
    gladB: sprite(["...", ".k.", "k.k", "...", "..."]),
    shut: sprite(["....", "....", "k..k", ".kk.", "...."]),
    shutB: sprite(["...", "...", "k.k", ".k.", "..."]),
    wide: sprite([".kk.", "kWWk", "kWkk", "kkkk", ".kk."]),
    wideB: sprite([".k.", "kWk", "kkk", "kkk", ".k."]),
  };
  const FIN_TOP = sprite(["rr...", "rrr..", "rrrr.", "Rrrrr"]);
  const FIN_BOT = sprite(["RRRRR", "RRRR.", "RRR..", "RR..."]);
  const FIN_MID = sprite(["rrrr", "RRRR"]);
  const GONDOLA = sprite([".nnnnnnnnnn.", "nnyynyynyynn", "nnyynyynyynn", "NNNNNNNNNNNN", ".NNNNNNNNNN."]);
  const GONDOLA_F = sprite([".nnnnnn.", "nyynnyyn", "nyynnyyn", "NNNNNNNN", ".NNNNNN."]);
  const PARCEL = sprite([".r.r.", "yyryy", "yyryy", "rrrrr", "yyryy", "yyryy"]);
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
      canvas.className = "b3-drift";
      canvas.style.cssText = `position:absolute;inset:0;width:100%;height:100%;image-rendering:${N * scale === size ? "pixelated" : "auto"}`;
      host.append(canvas);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const grid = document.createElement("canvas");
      grid.width = grid.height = N;
      const gctx = grid.getContext("2d");
      const img = gctx.createImageData(N, N);
      const body = new Uint8Array(N * N); // outlined layer
      const over = new Uint8Array(N * N); // effects drawn on top, no outline
      const under = new Uint8Array(N * N); // beam and shadow, only where the body is empty

      const put = (layer, x, y, c) => {
        x = Math.round(x); y = Math.round(y);
        if (c && x >= 0 && y >= 0 && x < N && y < N) layer[y * N + x] = c;
      };
      const stamp = (layer, spr, x, y) => {
        for (let j = 0; j < spr.length; j++) for (let i = 0; i < spr[j].length; i++) put(layer, x + i, y + j, spr[j][i]);
      };
      // The envelope: an ellipse shaded by a light from the upper left, with a red band.
      const envelope = (cx, cy, rx, ry, band = true, flatBottom = 99) => {
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
          for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
            const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
            const d = nx * nx + ny * ny;
            if (d > 1 || y > flatBottom) continue;
            const nz = Math.sqrt(Math.max(0, 1 - d));
            const l = -0.45 * nx - 0.7 * ny + 0.55 * nz;
            let c = l > 0.86 ? CH.W : l > 0.5 ? CH.a : l > 0.12 ? CH.b : l > -0.28 ? CH.c : CH.d;
            if (band && Math.abs(x + 0.5 - (cx - rx * 0.42)) < 1.1) c = l > 0.12 ? CH.r : CH.R;
            put(body, x, y, c);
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
      const shadow = (cx, w, alpha) => {
        for (let x = -w; x <= w; x++) {
          const edge = Math.abs(x) > w - 2;
          put(under, cx + x, 46, edge ? 0 : 16);
          if (!edge && Math.abs(x) < w - 3) put(under, cx + x, 47, 17);
        }
        shadowAlpha = alpha;
      };
      let shadowAlpha = 0.18;

      let state = "idle", since = 0, dir = 1, lookX = 0, lookY = 0;
      let tick = 0, timer = 0;
      let nextBlink = 20 + Math.floor(Math.random() * 30), blinkAt = -99, twice = false;
      let nextGlance = 40 + Math.floor(Math.random() * 40), glanceAt = -99, glance = 0;
      const still = reduced();
      const phase = Math.floor(Math.random() * 40);

      const eyes = (kind, x, y, front) => {
        const a = EYE[kind], b = EYE[kind + "B"] || a;
        if (front) {
          stamp(body, a, x - 5, y);
          stamp(body, a, x + 1, y);
          put(body, x - 6, y + 5, CH.p); put(body, x - 5, y + 5, CH.p);
          put(body, x + 4, y + 5, CH.p); put(body, x + 5, y + 5, CH.p);
        } else {
          stamp(body, b, x, y);
          stamp(body, a, x + 5, y);
          put(body, x + 5, y + 5, CH.p); put(body, x + 6, y + 5, CH.p);
        }
      };
      const prop = (x, y, speed) => {
        // Seen edge-on, a spinning propeller is a blade that grows and shrinks.
        put(body, x + 1, y, CH.n);
        put(body, x + 1, y + 1, CH.n);
        if (speed > 2) {
          for (let j = -4; j <= 5; j++) put(over, x - 1, y + j, Math.abs(j - 0.5) < 4 ? CH.s : 0);
          return;
        }
        const f = Math.floor(tick / (speed > 1 ? 1 : 2) + phase) % 4;
        const len = [4, 2, 0, 2][f];
        for (let j = -len; j <= len + 1; j++) put(body, x, y + j, Math.abs(j - 0.5) > len - 1 ? CH.c : CH.b);
      };

      const compose = () => {
        body.fill(0); over.fill(0); under.fill(0);
        const u = tick - since;
        const s = state;
        // Blink and glance timers (in frames).
        if (!still && tick >= nextBlink) {
          blinkAt = tick; twice = Math.random() < 0.25;
          nextBlink = tick + 18 + Math.floor(Math.random() * 40);
        }
        if (!still && s === "idle" && tick >= nextGlance) {
          glanceAt = tick; glance = Math.random() < 0.5 ? -1 : 1;
          nextGlance = tick + 50 + Math.floor(Math.random() * 60);
        }
        const blinking = tick - blinkAt < 2 || (twice && tick - blinkAt >= 3 && tick - blinkAt < 5);
        const glancing = tick - glanceAt < 14 ? glance : 0;
        const lx = Math.round(lookX + glancing), ly = Math.round(lookY);
        // Bobbing: one pixel, slow and uneven.
        const bob = still ? 0 : [0, 0, 0, 1, 1, 1, 1, 0, 0, -1, -1, -1][Math.floor((tick + phase) / 2) % 12];

        if (s === "listening" || s === "speaking") {
          // Turned to face the person.
          const cx = 24, cy = 22 + bob;
          stamp(body, FIN_TOP.map((r) => r.slice(2)), cx - 1, cy - 14);
          stamp(body, sprite(["rrrr", "RRRR"]), cx - 17, cy);
          stamp(body, sprite(["rrrr", "RRRR"]), cx + 14, cy);
          envelope(cx, cy, 13, 11, false);
          // A red band seen face on: a ring around the middle.
          stamp(body, GONDOLA_F, cx - 4, cy + 12);
          put(body, cx - 2, cy + 11, CH.n); put(body, cx + 1, cy + 11, CH.n);
          const listen = s === "listening";
          eyes(blinking ? "blink" : listen ? "wide" : "open", cx, cy - 4 + (listen ? 0 : 0), true);
          if (!listen) {
            const m = still ? 1 : [0, 1, 2, 1, 0, 2, 1, 0, 1, 2][(tick + phase) % 10];
            if (m === 1) { put(body, cx - 1, cy + 4, CH.k); put(body, cx, cy + 4, CH.k); }
            if (m === 2) { for (const [x, y] of [[-1, 3], [0, 3], [-2, 4], [1, 4], [-1, 5], [0, 5]]) put(body, cx + x, cy + y, CH.k); put(body, cx - 1, cy + 4, CH.R); put(body, cx, cy + 4, CH.R); }
          }
          if (listen) {
            // Little sound arcs coming in from the side it listens to.
            const f = Math.floor(tick / 3) % 3;
            for (let k = 0; k < 2; k++) {
              const r = 3 + ((f + k) % 3) * 2;
              for (let j = -1; j <= 1; j++) put(over, cx + 17 + r, cy - 2 + j * (1 + Math.floor(r / 3)), CH.c);
            }
          }
          outline();
          shadow(24, 9, 0.16);
          return;
        }

        if (s === "asleep") {
          // Deflated on the floor; it breathes by filling a little.
          const breath = still ? 0 : Math.floor((tick + phase) / 12) % 2;
          stamp(body, GONDOLA, 19, 40);
          stamp(body, sprite(["rrr..", "RRrrr"]), 7, 37);
          envelope(25, 36 - breath, 17, 6 + breath, true, 40);
          // Wrinkles.
          put(body, 20, 32 - breath, CH.c); put(body, 21, 33 - breath, CH.c); put(body, 30, 32 - breath, CH.c); put(body, 31, 33 - breath, CH.c);
          eyes("shut", 32, 33 - breath, false);
          for (let k = 0; k < 2; k++) {
            const f = ((tick + phase) / 14 + k / 2) % 1;
            if (still && k) continue;
            stamp(body, Z[k], 38 + Math.round(f * 5), 25 - Math.round(f * 16));
          }
          outline();
          for (let x = 8; x <= 42; x++) put(under, x, 47, x > 9 && x < 41 ? 17 : 16);
          shadowAlpha = 0.18;
          return;
        }

        // Side view.
        let cx = 26, cy = 21 + bob, rx = 16, ry = 10, speed = 1, jig = 0;
        if (s === "working") speed = 2;
        if (s === "walking") { speed = 3; cy = 21 + (still ? 0 : [0, 0, 1, 1, 0, 0, -1, -1][(tick + phase) % 8]); }
        if (s === "request") {
          const calm = u > 80;
          const hop = still ? 0 : calm ? (u % 50 < 6 ? [0, -1, -2, -2, -1, 0][u % 50] : 0) : [0, -1, -2, -3, -2, -1, 0, 0][u % 8];
          cy = 20 + hop;
        }
        if (s === "done") cy = 18 + bob;
        if (s === "held") { rx = 14; ry = 11; speed = 3; jig = still ? 0 : [0, 1, 0, -1][tick % 4]; cy = 20; }
        cx += jig;

        const back = cx - rx;
        stamp(body, FIN_TOP, back - 1, cy - ry + 1);
        stamp(body, FIN_BOT, back - 1, cy + ry - 4);
        // Gondola and struts.
        const gx = cx - 5, gy = cy + ry + 1;
        stamp(body, GONDOLA, gx, gy);
        put(body, gx + 2, gy - 1, CH.n); put(body, gx + 9, gy - 1, CH.n);
        envelope(cx, cy, rx, ry);
        stamp(body, FIN_MID, back + 1, cy);
        prop(back - 3, cy - 1, speed);
        // Face on the nose.
        const ex = cx + 4 + lx, ey = cy - 4 + ly;
        let kind = blinking ? "blink" : "open";
        if (s === "working") kind = blinking ? "blink" : "focus";
        if (s === "done") kind = "glad";
        if (s === "held") kind = "wide";
        eyes(kind, ex, s === "working" ? ey + 1 : s === "request" ? ey - 1 : ey, false);
        if (s === "held") { put(body, cx + 9, cy + 3, CH.k); put(body, cx + 10, cy + 3, CH.k); put(body, cx + 9, cy + 4, CH.k); put(body, cx + 10, cy + 4, CH.k); }
        if (s === "done") { put(body, cx + 8, cy + 3, CH.k); put(body, cx + 9, cy + 4, CH.k); put(body, cx + 10, cy + 4, CH.k); put(body, cx + 11, cy + 3, CH.k); }

        if (s === "request") {
          // A mast with a pennant on top, and a slow amber beacon.
          for (let j = 1; j <= 7; j++) put(body, cx - 3, cy - ry - j, CH.N);
          const flap = still ? 0 : Math.floor(tick / 2) % 2;
          stamp(body, flap ? sprite(["gggg...", "ggggggg", "ggggg..", "gg....."]) : sprite(["ggggg..", "gggggg.", "gggggg.", "gg....."]), cx - 2, cy - ry - 7);
          const on = still || (u > 80 ? Math.floor(u / 5) % 3 === 0 : Math.floor(u / 3) % 2 === 0);
          put(body, cx + 3, cy - ry, on ? CH.g : CH.R);
          put(body, cx + 4, cy - ry, on ? CH.g : CH.R);
          if (on) for (const [x, y] of [[2, -1], [5, -1], [3, -2], [4, -2]]) put(over, cx + x, cy - ry + y, CH.g);
          // The red band and fins glow amber with the beacon: readable even at 32 px.
          if (on) for (let i = 0; i < N * N; i++) if (body[i] === CH.r) body[i] = CH.g; else if (body[i] === CH.R) body[i] = CH.y;
        }
        outline();

        if (s === "working") {
          // A searchlight sweeping the ground under it.
          const sweep = still ? 0 : Math.round(Math.sin((tick + phase) / 7) * 6);
          const top = gy + 5, bottom = 46, mid = cx + sweep;
          for (let y = top; y <= bottom; y++) {
            const f = (y - top) / (bottom - top);
            const c = Math.round(cx + (mid - cx) * f), w = 1 + Math.round(f * 5);
            for (let x = c - w; x <= c + w; x++) if ((x + y) % 2 === 0 || (f < 0.25 && Math.abs(x - c) < w)) put(under, x, y, CH.s);
          }
          for (let x = mid - 5; x <= mid + 5; x++) put(over, x, 46, Math.abs(x - mid) < 4 ? CH.y : 0);
        }
        if (s === "walking") {
          // Speed lines behind it.
          for (let k = 0; k < 3; k++) {
            const y = cy - 6 + k * 6, off = (tick * 2 + k * 5) % 12;
            for (let x = 0; x < 3; x++) put(over, back - 6 - off - x, y, CH.b);
          }
        }
        if (s === "done") {
          // A parcel lowered on a line from the gondola, swinging a little.
          const drop = Math.min(4, Math.floor(u / 2));
          const sway = still ? 0 : [0, 0, 1, 1, 0, 0, -1, -1][(tick + phase) % 8];
          const px = cx - 2, top = gy + 5;
          for (let j = 0; j < 2 + drop; j++) put(body, px + 2 + (j > 3 ? sway : 0), top + j, CH.N);
          stamp(body, PARCEL, px + sway, top + 2 + drop);
          // outline the parcel too
          const copy = body.slice();
          for (let y = top + 1 + drop; y < top + 9 + drop; y++)
            for (let x = px - 1 + sway; x < px + 6 + sway; x++) {
              if (copy[y * N + x]) continue;
              const near = (dx, dy) => copy[(y + dy) * N + x + dx] && copy[(y + dy) * N + x + dx] !== CH.N;
              if (near(1, 0) || near(-1, 0) || near(0, 1) || near(0, -1)) body[y * N + x] = CH.O;
            }
          if (u < 14 && !still) for (const [x, y] of [[-3, -2], [7, -1], [-2, 7]]) if ((tick + x) % 3) put(over, px + x, top + drop + y, CH.y);
        }
        const height = 46 - (gy + 5);
        shadow(cx, Math.max(5, 12 - Math.floor(height / 4)), 0.16);
      };

      const render = () => {
        compose();
        const data = img.data;
        for (let i = 0; i < N * N; i++) {
          let c = over[i] || body[i];
          let rgba;
          if (c) rgba = PAL[c];
          else if (under[i] === 16) rgba = [0, 0, 0, Math.round(255 * shadowAlpha * 0.6)];
          else if (under[i] === 17) rgba = [0, 0, 0, Math.round(255 * shadowAlpha)];
          else if (under[i]) rgba = PAL[under[i]];
          else rgba = [0, 0, 0, 0];
          const flipI = dir < 0 ? (Math.floor(i / N) * N + (N - 1 - (i % N))) : i;
          const o = flipI * 4;
          data[o] = rgba[0]; data[o + 1] = rgba[1]; data[o + 2] = rgba[2]; data[o + 3] = rgba[3];
        }
        gctx.putImageData(img, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(grid, 0, 0, canvas.width, canvas.height);
      };

      const settle = () => {
        tick = since + (state === "done" ? 20 : state === "request" ? 4 : 6);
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
