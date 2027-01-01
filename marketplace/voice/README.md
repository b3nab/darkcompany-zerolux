# Voice

Speech to text in chats and the Console, and a voice of its own for each agent.

## Speech to text

Recordings become text on this computer with the engine you choose in Settings: Cohere Transcribe 2 Nano (14 languages, the first choice on every computer; Whisper writes the others), whisper.cpp (Metal, CUDA, Vulkan or the processor), faster-whisper or Parakeet v3. Download, switch and delete models there, and choose how long the model stays loaded. Whisper is given the names of the workspace, its people and its agents.

## Standard voice

Voice can read a message in English or Italian as Alba: `speak_default({text,language})`
returns the same base64 WAV and duration as `speak`. Asked by a person before the language's
voice is on the kernel computer, it prepares it, once however many ask, and answers
`{preparing: {done, total}}` instead: ask again once it is ready. `download_default({language})`
prepares it without reading. The `voices` action reports each language in `defaults`: `true`
once ready, `{done, total}` while it is prepared, with `error` once its preparation stopped
(asked again, it goes on from there), and `false` before. Reads use the files already on the
kernel computer.

Alba MacKenna performed _Casual_. Kyutai derived one Pocket TTS voice print for each language
from that recording. The performance, the published prints and the public Pocket TTS weights
are licensed under CC BY 4.0. Voice uses the original files from revision
`e041936c75475d350b405bc870bcf7c22da4e9e6`, with SHA-256 verification during installation.
[Alba MacKenna's performance](https://huggingface.co/kyutai/tts-voices#alba-mackenna) ·
[Kyutai's preset sources](https://github.com/kyutai-labs/pocket-tts/blob/v2.1.0/pocket_tts/utils/utils.py) ·
[Print generation](https://github.com/kyutai-labs/pocket-tts/blob/main/scripts/generate_default_voices.py) ·
[Pocket TTS model and prints](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/tree/e041936c75475d350b405bc870bcf7c22da4e9e6/languages) ·
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Agents' voices

1. **Design**: describe an agent's voice, and choose among three.
2. **Speak**: the agent speaks with it, in English or Italian.

## Good to know

Everything runs on the computer ZeroLux runs on: no audio leaves it. Transcription models download from Settings; the first one by itself. Voices are spoken with Kyutai's Pocket TTS, whose weights are CC BY 4.0.
