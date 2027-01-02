// A talk with a session on the design's kernel: what one says and what it answers are written
// beforehand, its voice is the real one of today, and every state can be asked for by hand.
import type { Talk, Talks } from "@zerolux/chat";
import { announce } from "./livekit";
import { kernel } from "./routes";
import spoken from "./talk/spoken.json";

type Line = keyof typeof spoken;
type Say = {
  /** What one says, as it is written. */
  you?: string;
  /** What it reads aloud. */
  aloud?: Line;
  /** What it writes, where that is more than what it reads. */
  written?: string;
  /** What it does before it speaks. */
  work?: { name: string; input: object; output: string; takes: number }[];
  then?: "listen" | "work" | "ask" | "question";
};
const edit = (file: string, old_string: string, new_string: string) => ({
  name: "Edit",
  input: {
    file_path: `/Users/ben/github/site/${file}`,
    old_string,
    new_string,
  },
  output: "ok",
  takes: 1300,
});
const all = (line: Line) => spoken[line].map((one) => one.text).join(" ");
const turns: Say[] = [
  {
    you: "Sì, prova la prima schermata più scura, e dimmi come viene il titolo.",
    aloud: "ok",
    then: "work",
  },
  {
    work: [
      edit("src/hero.css", "background: #f4f2ee;", "background: #12130f;"),
      edit("src/hero.tsx", "text-stone-800", "text-stone-50"),
    ],
    aloud: "dark",
    written: `${all("dark")}\n\n| | Prima | Ora |\n|---|---|---|\n| Sfondo | \`#f4f2ee\` | \`#12130f\` |\n| Contrasto del titolo | 4.9 | 15.8 |\n| Immagine | piena | al 70% |`,
  },
  { you: "Bene. E sul telefono?", aloud: "phone" },
  {
    you: "Sì, stringilo, e poi lancia tutti i test.",
    aloud: "long",
    then: "work",
  },
];

const host = globalThis as unknown as {
  designTalk?: (what: string) => void;
};
const reads = (seconds: number) => Math.round(seconds * 1000);
/** As long as one takes to say it. */
const says = (words: string) => 500 + words.split(" ").length * 290;

export const createTalks = (): Talks | undefined => {
  let talk: Talk | undefined;
  let at = 0;
  let run = 0;
  let loud = 0;
  const listeners = new Set<() => void>();
  const change = (next: Partial<Talk> | undefined) => {
    talk = next && talk ? { ...talk, ...next } : undefined;
    listeners.forEach((listen) => listen());
  };
  const audio = new Audio();
  let sounding: { levels: number[]; from: number } | undefined;
  const hush = () => {
    audio.pause();
    sounding = undefined;
  };
  /** Waits, unless something else took its place meanwhile. */
  const wait = (ms: number, mine: number) =>
    new Promise<boolean>((done) =>
      setTimeout(() => done(mine === run && !!talk), ms),
    );
  /** A short sound says what the eyes may not see: it listens, it stopped, it asks. */
  let out: AudioContext | undefined;
  const tone = (...notes: number[]) => {
    try {
      out ??= new AudioContext();
      notes.forEach((note, i) => {
        const at = out!.currentTime + i * 0.09;
        const voice = out!.createOscillator();
        const volume = out!.createGain();
        voice.type = "sine";
        voice.frequency.value = note;
        volume.gain.setValueAtTime(0, at);
        volume.gain.linearRampToValueAtTime(0.07, at + 0.015);
        volume.gain.exponentialRampToValueAtTime(0.0005, at + 0.22);
        voice.connect(volume).connect(out!.destination);
        voice.start(at);
        voice.stop(at + 0.24);
      });
    } catch {}
  };
  const files = new Map<string, Promise<string>>();
  const sound = (name: string) => {
    let file = files.get(name);
    if (!file)
      files.set(
        name,
        (file = fetch(`/talk/${name}.m4a`)
          .then((answer) => answer.blob())
          .then((blob) => URL.createObjectURL(blob))),
      );
    return file;
  };
  /** One sentence after another, each shown as it is read. */
  async function read(line: Line, mine: number) {
    for (const [i, one] of spoken[line].entries()) {
      if (mine !== run || !talk) return false;
      if (talk.silent) break;
      change({ turn: "speaking", words: one.text, resting: false });
      audio.src = await sound(`${line}-${i}`);
      if (mine !== run || !talk) return false;
      sounding = { levels: one.levels, from: performance.now() };
      await audio.play().catch(() => {});
      if (!(await wait(reads(one.seconds) + 120, mine))) return false;
    }
    sounding = undefined;
    return mine === run;
  }
  const record = (sid: string) => kernel.records.get(sid)!;
  const tail = (sid: string, more = {}) => kernel.tail(sid, more as never);
  /** What one says, heard as it is said and then written in the conversation. */
  async function hear(words: string, mine: number) {
    const sid = talk!.session;
    change({ turn: "hearing", words: undefined, asks: undefined });
    loud = 1;
    const go = await wait(says(words), mine);
    loud = 0;
    if (!go) return false;
    change({ turn: "sending", words });
    if (!(await wait(650, mine))) return false;
    record(sid).add({
      type: "input",
      text: words,
      chat: null,
      delivery: null,
    } as never);
    if (kernel.sessions.find((one) => one.id === sid)!.activity !== "working")
      record(sid).add({ type: "turn_started" } as never);
    // What it was writing is in the conversation as it is.
    const live = kernel.live.get(sid);
    if (live?.items?.length) {
      for (const one of live.items)
        if (one.kind === "text")
          record(sid).add({ type: "text", text: one.text } as never);
      live.items = [];
      announce({
        type: "session.live",
        session_id: sid,
        first: live.seq + 1,
        changes: [{ type: "clear" }],
      } as never);
      live.seq++;
    }
    tail(sid, { activity: "working", output_at: Date.now() });
    change({ turn: "listening", words: undefined });
    return wait(500, mine);
  }
  const write = (sid: string, text: string, ends: boolean) => {
    record(sid).add({ type: "text", text } as never);
    if (ends)
      record(sid).add({ type: "turn_ended", status: "completed" } as never);
    tail(sid, {
      activity: ends ? "idle" : "working",
      output_at: Date.now(),
      ...(ends && { last_turn: "completed", summary: text }),
    });
  };
  async function play(say: Say, mine: number): Promise<boolean> {
    const sid = talk!.session;
    if (say.you && !(await hear(say.you, mine))) return false;
    for (const step of say.work ?? []) {
      const id = crypto.randomUUID();
      record(sid).add({
        type: "tool_call",
        id,
        name: step.name,
        input: step.input,
      } as never);
      tail(sid, { output_at: Date.now() });
      if (!(await wait(step.takes, mine))) return false;
      record(sid).add({
        type: "tool_result",
        id,
        output: step.output,
        error: false,
      } as never);
      tail(sid, { output_at: Date.now() });
    }
    if (say.aloud) {
      write(sid, say.written ?? all(say.aloud), say.then !== "work");
      if (!(await read(say.aloud, mine))) return false;
    }
    if (talk) change({ turn: "listening", words: undefined });
    return mine === run;
  }
  async function long(mine: number) {
    const sid = talk!.session;
    const id = crypto.randomUUID();
    record(sid).add({
      type: "tool_call",
      id,
      name: "Bash",
      input: {
        command: "bun test --reporter=dots",
        description: "Run the tests",
      },
    } as never);
    tail(sid, { activity: "working", output_at: Date.now() });
    change({ turn: "listening", words: undefined });
    // Nobody speaks, and it works: its microphone rests.
    if (!(await wait(6000, mine))) return;
    change({ resting: true });
    tone(523, 392);
    if (!(await wait(9000, mine))) return;
    record(sid).add({
      type: "tool_result",
      id,
      output: "42 pass\n0 fail",
      error: false,
    } as never);
    await play({ aloud: "tests" }, mine);
  }
  async function on(mine: number) {
    while (mine === run && talk && at < turns.length) {
      const say = turns[at]!;
      // Nobody says anything at once after the other.
      if (say.you && !(await wait(at ? 2600 : 1600, mine))) return;
      if (!(await play(say, mine))) return;
      at++;
    }
    if (mine === run && talk) await long(mine);
  }
  async function start(session: string) {
    const mine = ++run;
    hush();
    const moved = !!talk;
    talk = {
      session,
      turn: "opening",
      muted: false,
      resting: false,
      silent: talk?.silent ?? false,
    };
    change({});
    if (!(await wait(moved ? 300 : 900, mine))) return;
    change({ turn: "listening" });
    tone(523, 784);
    if (session === "landing") return on(mine);
    if (session === "models") {
      if (!(await wait(1500, mine))) return;
      await play({ you: "A che punto sei?", aloud: "zero" }, mine);
      return;
    }
    if (!(await wait(1800, mine))) return;
    await play({ you: "A che punto sei?", aloud: "where" }, mine);
  }
  /** What the page around can have happen. */
  const scenes: Record<string, (mine: number) => unknown> = {
    interrupt: async (mine) => {
      hush();
      await play(
        {
          you: "Aspetta, aspetta. Il titolo lascialo com'era.",
          aloud: "leave",
        },
        mine,
      );
    },
    speak: (mine) => play({ you: "A che punto sei?", aloud: "where" }, mine),
    long: (mine) => long(mine),
    permission: async (mine) => {
      const sid = talk!.session;
      const ask = {
        id: crypto.randomUUID(),
        session_id: sid,
        conversation_id: null,
        delivery_id: null,
        kind: "permission",
        summary: "Run bunx playwright install webkit",
        details: {
          tool: "Bash",
          input: {
            command: "bunx playwright install webkit",
            description: "Install a browser for the tests",
          },
        },
        status: "pending",
        created_at: Date.now(),
      };
      kernel.approvals.push(ask as never);
      tail(sid, { activity: "working", waiting: 1, output_at: Date.now() });
      announce({ type: "approval.changed", approval_id: ask.id } as never);
      tone(659, 659);
      await wait(350, mine);
      if (!(await read("asks", mine))) return;
      change({ turn: "listening", words: undefined, asks: "permission" });
      if (!(await wait(2600, mine))) return;
      change({ turn: "hearing", asks: undefined });
      loud = 1;
      await wait(900, mine);
      loud = 0;
      change({ turn: "sending", words: "Consenti." });
      await wait(700, mine);
      Object.assign(ask, {
        status: "resolved",
        decision: "allow",
        scope: "once",
      });
      tail(sid, { waiting: 0, output_at: Date.now() });
      announce({ type: "approval.changed", approval_id: ask.id } as never);
      await play({ aloud: "allowed", then: "work" }, mine);
    },
    other: async (mine) => {
      change({ waits: "relink" });
      tone(659, 659);
      await wait(350, mine);
      await read("other", mine);
      change({ turn: "listening", words: undefined });
    },
    mute: () => change({ muted: !talk!.muted, resting: false }),
    silent: () => change({ silent: !talk!.silent }),
    rest: () => change({ resting: true, turn: "listening", words: undefined }),
    lost: async (mine) => {
      hush();
      change({ turn: "lost", words: undefined });
      if (await wait(3500, mine)) change({ turn: "listening" });
    },
    blocked: () =>
      change({
        turn: "listening",
        words: undefined,
        error: { message: "The microphone is not allowed", blocked: true },
      }),
    preparing: async (mine) => {
      for (let done = 4; done < 100; done += 8) {
        change({ turn: "opening", preparing: done });
        if (!(await wait(280, mine))) return;
      }
      change({ turn: "listening", preparing: undefined });
    },
  };
  host.designTalk = (what) => {
    if (what === "end") return talks.end();
    if (!talk) {
      const sid =
        /\/(?:console|session)\/([^/?]+)/.exec(location.pathname)?.[1] ??
        "landing";
      void start(sid);
      if (what === "start") return;
      setTimeout(() => host.designTalk!(what), 1000);
      return;
    }
    if (what === "start") return;
    const mine = ["mute", "silent"].includes(what) ? run : ++run;
    hush();
    loud = 0;
    change({
      error: undefined,
      preparing: undefined,
      ...(!["mute", "silent"].includes(what) && {
        asks: undefined,
        waits: undefined,
        resting: false,
      }),
    });
    void scenes[what]?.(mine);
  };
  const talks: Talks = {
    getSnapshot: () => talk,
    subscribe(listen) {
      listeners.add(listen);
      return () => void listeners.delete(listen);
    },
    start: (session) => void start(session),
    end() {
      run++;
      hush();
      if (talk) tone(392, 262);
      loud = 0;
      talk = undefined;
      listeners.forEach((listen) => listen());
    },
    mute: (muted) => change({ muted, resting: false }),
    silence(silent) {
      if (silent) hush();
      change({
        silent,
        ...(silent && talk?.turn === "speaking"
          ? { turn: "listening", words: undefined }
          : {}),
      });
    },
    skip() {
      hush();
      run++;
      change({ turn: "listening", words: undefined });
    },
    hold(held) {
      if (!talk) return;
      if (held) {
        loud = 1;
        change({ muted: false, turn: "hearing", words: undefined });
        return;
      }
      loud = 0;
      const mine = ++run;
      change({ muted: true });
      void play({ you: "A che punto sei?", aloud: "where" }, mine);
    },
    level() {
      if (sounding) {
        const i = Math.floor((performance.now() - sounding.from) / 50);
        return sounding.levels[i] ?? 0;
      }
      // A voice goes up and down with its syllables, and stops between words.
      if (!loud) return 0;
      const t = performance.now() / 1000;
      const word = Math.sin(t * 2.3) + Math.sin(t * 3.7 + 1) > -0.9 ? 1 : 0.15;
      return Math.min(
        1,
        word *
          (0.35 + 0.4 * Math.abs(Math.sin(t * 9.1)) + 0.25 * Math.random()),
      );
    },
  };
  return talks;
};
