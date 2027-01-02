import { Keyboard } from "react-native";
import { TalkStart } from "@/components/talk";
import { useTalks } from "@zerolux/chat";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  composerAction,
  dictated,
  draftOf,
  errorMessage,
  folderName,
  harnessLabels,
  inputImagesError,
  recentFolders,
  saveDraft,
  sessionComputer,
  startsAnywhere,
  useAgentThread,
  useVoice,
  useVoiceInput,
} from "@zerolux/chat";
import type { InputImage } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { ChoicePill } from "@/components/action-menu";
import { Composer } from "@/components/composer";
import { FolderSheet } from "@/components/folder-input";
import { heldRecordings } from "@/src/held";
import {
  chooseHomeAgent,
  homeComputer,
  homeFolderKey,
  homeHarnessesOn,
  homeWorker,
  ownAgents,
  useHomeChoices,
  writeToAgent,
} from "@/src/home";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";
import { DropHere } from "@/components/drop";
import { inputImage, useBoxPhotos } from "@/src/photos";
import { useRecorder } from "@/src/voice";

/**
 * The box work begins from: a session on its own, of a harness in a folder, or one of your
 * agents. Whom and where are chosen beside "+" and kept for the workspace; what is written or
 * attached waits here until it goes.
 */
export function WorkBox({
  words,
  took,
}: {
  /** Words put in the box from elsewhere, ready to go. */
  words?: string;
  took: () => void;
}) {
  const { chat, url, workspace, actors, hosts } = useSession();
  const { me, owner } = useMe();
  const router = useRouter();
  const place = workspace!.workspace.id;
  const agents = ownAgents(actors, me?.id);
  const starts = startsAnywhere(hosts.hosts, me?.id, owner);
  const choices = useHomeChoices();
  // Where the kernel's computer is not theirs to start on, their own joined one: its
  // harnesses, its folders, and the session begun there.
  const elsewhere = homeComputer(hosts.hosts, me?.id, owner);
  const { agent, harness } = homeWorker(
    choices,
    place,
    agents,
    starts,
    !!elsewhere,
  );
  const folders = recentFolders(
    chat.sessions.filter(
      (one) => sessionComputer(one, hosts.hosts)?.id === elsewhere?.id,
    ),
  );
  const kept = homeFolderKey(place, elsewhere?.id);
  const folder = choices[kept] ?? folders[0] ?? "";
  const { thread, error: unread } = useAgentThread(agent?.id ?? "", url);
  const drafts = `home:${place}`;
  const [draft, setDraft] = useState(() => draftOf(drafts));
  useEffect(() => saveDraft(drafts, draft), [drafts, draft]);
  // Once something is written its folder stays: another session at work does not move it.
  const settles = !agent && !!draft && !!folder && !choices[kept];
  useEffect(() => {
    if (settles) chooseHomeAgent(kept, folder);
  }, [settles, kept, folder]);
  useEffect(() => {
    if (!words) return;
    setDraft(words);
    took();
  }, [words, took]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [walking, setWalking] = useState(false);
  const attached = useBoxPhotos(drafts, setError);
  const { available: transcription } = useVoice(url);
  const recorder = useRecorder();
  const voice = useVoiceInput(
    recorder,
    {
      write: (said) => setDraft((now) => dictated(now, said)),
      transcription,
      hold: heldRecordings(drafts),
    },
    url,
  );
  const talks = useTalks();
  /** With `aloud`, one talks with the session as it starts: what is written goes first. */
  const send = async (aloud?: boolean) => {
    const text = draft.trim();
    const sent = attached.photos;
    const empty = !text && !sent.length;
    if (busy || (empty && !aloud)) return;
    // Nothing is asked of it yet: its agent's main session is the one to talk with.
    if (empty && agent?.main_session_id) {
      talks?.start(agent.main_session_id);
      return router.push(`/session/${agent.main_session_id}`);
    }
    const refused = inputImagesError(
      sent.map((photo) => ({ type: photo.type ?? "" })),
    );
    if (refused) return setError(refused);
    if (!agent && !folder) return setWalking(true);
    let images: InputImage[];
    try {
      images = sent.map(inputImage);
    } catch (e) {
      return setError(errorMessage(e));
    }
    setError("");
    Keyboard.dismiss();
    const gone = () => {
      // What was typed or picked meanwhile stays.
      setDraft((now) => (now === draft ? "" : now));
      attached.drop(sent.map((photo) => photo.uri));
    };
    if (agent) {
      gone();
      // The agent's page shows the words as they go, and keeps them there if they fail.
      const going = writeToAgent(chat, agent, thread, text, images);
      router.push({ pathname: "/agent/[id]", params: { id: agent.id } });
      return void going.catch(() => undefined);
    }
    setBusy(true);
    try {
      const { session } = await chat.createSession({
        harness,
        workspace: folder,
        ...(elsewhere ? { host: elsewhere.id } : {}),
      } as Parameters<typeof chat.createSession>[0]);
      gone();
      if (!empty)
        void chat.input(session.id, text, "queue", images, 0).catch(() => {});
      if (aloud) talks?.start(session.id);
      router.push(`/session/${session.id}`);
    } catch (e) {
      // The words stay in the box.
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const filled = Boolean(draft.trim() || attached.photos.length);
  const action = composerAction({
    filled,
    interruptible: false,
    dictating: voice.dictating,
    transcribing: voice.transcribing,
  });
  const choose = (what: string, which: string) => chooseHomeAgent(what, which);
  const who: MenuEntry[] = [
    ...(starts
      ? [
          { section: "On its own" },
          ...homeHarnessesOn(!!elsewhere).map((one) => ({
            title: harnessLabels[one],
            checked: !agent && one === harness,
            onPress: () => choose(place, one),
          })),
        ]
      : []),
    ...(agents.length ? [{ section: "Your agents" }] : []),
    ...agents.map((one) => ({
      title: one.name,
      checked: one.id === agent?.id,
      onPress: () => choose(place, one.id),
    })),
  ] as MenuEntry[];
  return (
    <>
      <DropHere accepts="images" {...attached.dropped} />
      <Composer
        error={error}
        chips={attached.chips}
        removeChip={(key) => attached.drop([key])}
        input={{
          value: draft,
          onChangeText: setDraft,
          placeholder: agent
            ? `Write to ${agent.name}`
            : "What should be done?",
        }}
        add={{ items: attached.sources, busy: attached.picking }}
        middle={
          <>
            <ChoicePill
              label="Who does it"
              value={agent?.name ?? harnessLabels[harness]}
              items={who as never}
            />
            {agent ? null : (
              <ChoicePill
                label="Where"
                value={folder ? folderName(folder) : "Folder"}
                items={
                  [
                    ...folders.slice(0, 6).map((one) => ({
                      title: folderName(one),
                      checked: one === folder,
                      onPress: () => choose(kept, one),
                    })),
                    { divider: true },
                    {
                      title: "Another folder…",
                      icon: "folder-open",
                      onPress: () => setWalking(true),
                    },
                  ] as never
                }
              />
            )}
          </>
        }
        talk={{
          on: false,
          start:
            talks && (folder || agent?.main_session_id) ? (
              <TalkStart start={() => void send(true)} />
            ) : null,
          row: null,
        }}
        voice={{
          issue: voice.issue,
          dictating: voice.dictating,
          transcribing: voice.transcribing,
          seconds: recorder.seconds,
          level: recorder.level,
          dictation: transcription,
          press: voice.press,
          release: voice.release,
          finish: () => void voice.finish(),
          discard: voice.discard,
        }}
        action={action}
        onAction={() => void send()}
        // Until its thread is read, where the words would show is not known.
        waiting={
          busy ||
          (action === "send" && (!filled || (!!agent && !thread && !unread)))
        }
      />
      {walking ? (
        <FolderSheet
          from={folder || null}
          onClose={() => setWalking(false)}
          onChoose={(next) => {
            choose(kept, next);
            setWalking(false);
          }}
        />
      ) : null}
    </>
  );
}
