# Voice chat feasibility and clean-room design

Research-only brief, 2026-12-20. No repo changes, no git commands. Repo read-only: `/Volumes/EnderChest/Development/Repos/AI/Praxis`. Artifact analyzed: `/Volumes/EnderChest/Applications/ChatGPT.app` (ChatGPT 26.1215.40051, bundled Codex CLI 0.179.0-alpha.5.1). No authentication or licensing was bypassed; analysis is static.

Method: ASAR header parsing and targeted extraction with a minimal reader. `rea 6.8.0 analyze-javascript-application` was also attempted on `app.asar` with `--integrity-policy record-and-continue` (the declared ASAR integrity of an unpacked native binary does not match, as expected after signing); both the 300 s and the 900 s per-source deadline expired on `.vite/build/app-server-host.js`, so no rea Evidence record was produced - UNVERIFIED by rea, and the facts below come from direct static extraction instead. No app code was executed. Strings quoted below are observed bytes in shipped bundles; their meaning is inference unless stated.

## Answer to the owner

The quality of ChatGPT/Codex voice chat comes from server-side processing, not from the desktop client: the app ships no speech models, the client only captures and plays audio (AudioWorklet, WebRTC, echo cancellation), and the Codex backend opens a realtime session to OpenAI's `gpt-realtime` family over `/v1/realtime`. That is why it feels so good, and it is also why we cannot copy it wholesale. But "good voice locally" is not impossible on an M4/16 GB: local streaming ASR (Parakeet 0.6B: 1.19 s per 30 s of audio) and local TTS (Kokoro 82M) are already fast enough, and our stack already has VAD, streaming ASR, streaming TTS and word timing. What is genuinely not local is frontier agent reasoning. So do not scrap the feature: build the duplex audio path locally, keep STT/TTS local by default, and send only the agent turn to the bot's existing LLM (option C, hybrid), with a provider realtime adapter (option B) for casual chat and a fully local profile (option A) for privacy/offline.

## 1. What the ChatGPT/Codex desktop app actually ships

| Observed                                                                                                                                                                                                         | Where                                                                              | Confidence                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Electron app: `app.asar` 29.4 MB, `webview.asar` 447.6 MB; Info.plist `NSMicrophoneUsageDescription` = "ChatGPT needs access to your microphone for voice input"                                                 | `ChatGPT.app/Contents/Resources`, `Contents/Info.plist`                            | Observed                                                      |
| No speech-model artifacts in the bundle (searched `.onnx .mlmodel .mlmodelc .gguf .bin .pt .safetensors .tflite`; only V8 snapshot and GPU shader cache matched)                                                 | whole `.app`                                                                       | Observed (bounded negative)                                   |
| Realtime audio worklet `codex-realtime-buffered-audio`: one AudioWorklet handles mic capture and playback, pre-VAD ring buffer (default 30 s), mute, 2x replay, startup-frame capture, first-playback milestones | `webview.asar!/webview/assets/workers/realtime-buffered-audio-worklet.5e28178d.js` | Observed                                                      |
| Session config includes `vad:{type:"server_vad",threshold:.5,prefix_padding_ms:300,silence_duration_ms:500}` - identical to OpenAI Realtime defaults                                                             | `webview.asar!/webview/assets/async/749749.e60e3ca6cf.js`                          | Observed; provider inference strong                           |
| Transport is WebRTC: `RTCPeerConnection`, SDP offer/answer (`setRemoteDescription({sdp,type:"answer"})`), data channel, access token from `voiceRequestAuth.getVoiceAccessToken()`                               | `webview.asar!/webview/assets/async/422391.62327763af.js`, `442147.e44906bf4e.js`  | Observed                                                      |
| App-server brokers the session: `thread/realtime/start`, `appendAudio`, `appendText`, `appendSpeech`, `thread/realtime/started                                                                                   | closed                                                                             | itemAdded                                                     | transcript/delta` | codex binary strings; `webview.asar!/webview/assets/async/574892.1784e1a4c5.js` | Observed |
| Backend talks OpenAI Realtime: strings `/v1/realtime`, `realtime websocket`, `sideband websocket`, `session.update`, `gpt-realtime-1.5`, `quicksilver`                                                           | codex binary (`codex-cli/CodexCLI.app/Contents/MacOS/codex`)                       | Observed strings; model-selection logic is inference (medium) |
| Client audio controls: `echoCancellation` tied to an "adaptive audio" setting, `noiseSuppression`/`autoGainControl` tied to "studio sound"; explicit mute/replay path                                            | webview bundles above                                                              | Observed                                                      |

**Documented vs inferred.** OpenAI documents the Realtime API as speech-to-speech over WebRTC (recommended for browsers), with `server_vad` defaults `threshold 0.5`, `prefix_padding_ms 300`, `silence_duration_ms 500`, and a sideband WebSocket pattern for server control (`developers.openai.com/api/docs/guides/realtime*`, `voice-webrtc.md`, `realtime-vad.md`). What is inferred from the bundle is the exact wiring: realtime voice in this app follows that pattern, with the Codex app-server holding the sideband and the webview holding the peer connection.

**ChatGPT Atlas.app** is a separate browser product and was not inspected for voice; `/Applications` has no ChatGPT/Codex app on this machine.

## 2. Pipeline: where each stage runs

```mermaid
flowchart LR
  mic[Capture<br/>mic to PCM] --> vad[VAD / turn end]
  vad --> stt[STT]
  stt --> llm[Agent LLM]
  llm --> tts[TTS]
  tts --> play[Playback / barge-in]
```

| Stage               | Today in T3/Praxis                                                                                                                                                              | A: fully local                             | B: provider realtime                                          | C: hybrid (recommended)                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------- |
| Capture             | Client: `getUserMedia` + AudioWorklet FIR to 16 kHz, 100 ms chunks (`apps/web/src/speech/browserPcmCapture.ts`, `pcmWorklet.ts`); mobile native recorders                       | Client (same)                              | Client (same)                                                 | Client (same)                                           |
| VAD / turn end      | Environment host: Silero VAD v6.2 for silence filtering and ASR chunking (`apps/server/src/speech/silero.ts`, `audio.ts:9-21`); no conversational endpointing                   | Local Silero + local endpointer            | Provider `server_vad`/`semantic_vad`                          | Local Silero + local endpointer (provider VAD optional) |
| STT                 | Environment host: transcribe.cpp child process (`native.ts`), parakeet 0.6B default; or Apple Speech on macOS 26+; or cloud OpenAI/xAI/OpenRouter/ElevenLabs (`CloudSpeech.ts`) | Local: parakeet 0.6B / moonshine streaming | Provider speech-to-speech                                     | Local by default; cloud selectable                      |
| Agent LLM           | Provider (Codex/Claude/OpenCode/...) or a user-configured local model                                                                                                           | Local 4-8B (quality-limited)               | Realtime model, optionally delegating tools to the bot thread | The bot's existing model                                |
| TTS                 | Environment host: audio.cpp worker (`LocalSpeechSynthesis.ts`), Kokoro 82M default; or cloud xAI/OpenRouter/ElevenLabs; system voices on client                                 | Local Kokoro / Qwen3-TTS                   | Provider speech-to-speech                                     | Local Kokoro by default; cloud selectable               |
| Playback / barge-in | Client: `HTMLAudioElement` for read-aloud (`apps/web/src/speech/readAloud.ts:82`), manual stop only                                                                             | Client WebAudio + local barge-in           | Client WebRTC + server VAD interrupt                          | Client WebAudio + local barge-in                        |

Existing plumbing already in the repo: streaming ASR over `/ws/voice` (`packages/contracts/src/speech.ts:409-445`), streaming TTS over HTTP with word timings (`synthesisStreams.ts`), and generated Codex realtime protocol types with `websocket` / `webrtc` (SDP) / `existingCall` transports and audio-chunk notifications (`packages/effect-codex-app-server/src/_generated/schema.gen.ts:51858-51960`). Missing for duplex: WebRTC or a duplex socket, echo cancellation, turn endpointing, barge-in, and the ASR -> agent -> TTS loop.

## 3. Latency and quality budget on M4/16 GB

Numbers marked **M** are measured facts in this repo/catalog; **E** are estimates or inference, not measured here.

| Stage                   | Local on M4/16 GB                                | Server / cloud                                                                     | Notes                                                                                                                                                   |
| ----------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture                 | 20-100 ms (100 ms worklet chunks) **M**          | same (client-side)                                                                 | No server round trip needed.                                                                                                                            |
| VAD frame               | 32 ms per 512-sample frame, Silero 1.24 MB **M** | -                                                                                  | Cheap on CPU.                                                                                                                                           |
| Turn end (endpointing)  | 300-700 ms silence + heuristic **E**             | 500 ms default `server_vad`; semantic VAD varies **Doc**                           | Dominant "feels slow" term; semantic VAD is the server's advantage.                                                                                     |
| STT partial             | ~0.2-0.6 s **E**                                 | ~0.2-0.5 s **E**                                                                   | Parakeet 0.6B throughput 1.19 s/30 s accelerated **M**.                                                                                                 |
| STT final               | 0.2-1.0 s after endpoint **E**                   | 0.3-1 s **E**                                                                      | The 560 ms low-latency buffer only activates on a dedicated GPU (`native.ts:167-169`); an M4 iGPU likely keeps the model's own window, so measure this. |
| Agent LLM               | 4-8B Q4: TTFT 0.2-0.5 s, 25-60 tok/s **E**       | Frontier: TTFT 0.3-1 s, faster decode **E**                                        | Local quality is the real gap, not speed.                                                                                                               |
| TTS first chunk         | Kokoro 82M: 0.1-0.3 s, RTF < 0.2 **E**           | 0.3-0.8 s **E**                                                                    | Qwen3-TTS 1.7B needs a GPU and ~7 GB (`docs/user/composer.md:140-143`) **M**.                                                                           |
| Playback                | 50-150 ms jitter buffer **E**                    | same                                                                               | WebRTC vs WS matters under packet loss.                                                                                                                 |
| **First audible reply** | **~1.2-2.5 s p50, up to 3 s** **E**              | Realtime speech-to-speech **~0.5-1.0 s** **E**; chained STT+LLM+TTS ~1.5-3 s **E** | Cloud realtime wins by ~1 s; hybrid is close enough to feel conversational.                                                                             |

Memory: hybrid (app + ASR ~1.5 GB + Kokoro ~1 GB + remote LLM) fits comfortably in 16 GB. Fully local with an 8B LLM (~5-6 GB) plus Qwen3-TTS (~7 GB) does not fit well; Kokoro plus a 4B LLM is the realistic fully local profile.

## 4. What realistically needs a server

- **Frontier agent reasoning and tool use** - yes, server (or a much larger machine). This is the actual quality gap.
- **Multilingual or rare-language STT** - server for breadth; local is strong in English.
- **Semantic turn detection** - a small local classifier is possible, but the best one is model-backed.
- **Audio capture, VAD, barge-in, playback** - never server; all local.
- **English STT and decent TTS** - local is already good enough (Parakeet English 3.99% WER, Kokoro).

## 5. Option comparison

|                       | A: local-first duplex                                            | B: cloud realtime behind adapter                                                                                                                                         | C: hybrid                                                                                   |
| --------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Latency (first audio) | ~1.2-2.5 s **E**                                                 | ~0.5-1.0 s **E**                                                                                                                                                         | ~1.2-2.5 s **E**, or ~0.8-1.5 s with cloud STT/TTS                                          |
| Cost                  | $0/min API; electricity                                          | OpenAI Realtime 1.5 audio: $0.06-0.10/min (600 in tokens = $0.019, 600-1200 out = $0.038-0.077); GPT-Live $0.05/min; Gemini Live 1 ~$0.023/min, Duplex $0.09/min **Doc** | LLM only: ~$0.004-0.28 per 10 min depending on the bot's model; STT/TTS local = $0          |
| Privacy               | Best: audio/text stay on device (unless the bot's LLM is remote) | Worst: continuous audio to provider, even silence                                                                                                                        | Audio for STT/TTS stays local by default; only text leaves                                  |
| Offline               | Yes, with a local LLM                                            | No                                                                                                                                                                       | Voice yes, agent no (falls back to local LLM)                                               |
| Quality               | STT good, TTS good, LLM weak for coding                          | Best conversational feel; voice model is not the coding bot                                                                                                              | Best of both: local speech, bot-quality reasoning                                           |
| Maps onto Praxis bots | A bot profile restricted to local models; good for "offline bot" | A realtime session that delegates tool calls into the bot's thread (as Codex does); bot limits still enforced server-side                                                | Voice becomes another client of an existing thread; bot identity, limits, helpers unchanged |

Provider adapters are realistic: OpenAI Realtime (WebRTC + sideband) and Gemini Live (WebRTC/WebSocket) both expose speech-to-speech with tools. Codex already exposes the exact protocol for B, and Praxis has generated types for it.

## 6. Recommendation and spike plan

**Recommend C (hybrid), built on one duplex contract so A and B are adapters.** Default: local capture/VAD/barge-in, local STT (Parakeet), the bot's LLM, local TTS (Kokoro). Offer B as an opt-in "realtime" mode and A as an "offline/privacy" profile.

Spike plan (research prototype, no production scope):

| Step | Work                                                                                                                                                                      | Output                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| S0   | Benchmark on the M4/16 GB: Kokoro RTF, parakeet streaming finalization, Silero endpointing, memory                                                                        | Measured baseline table         |
| S1   | Add a `VoiceSession` contract (`packages/contracts`): start/stop, partial/final transcript, agent text delta, audio chunk, interrupted                                    | Contract + fake server tests    |
| S2   | Duplex loop in the web client: WebAudio playback queue, explicit `echoCancellation`, Silero turn end, existing `/ws/voice` ASR, existing agent turn, streaming Kokoro TTS | Talking prototype with barge-in |
| S3   | Barge-in and echo: stop playback on speech onset, verify no self-interruption with speakers and headset                                                                   | Interruption latency numbers    |
| S4   | Provider adapter behind the same contract (OpenAI Realtime or Gemini Live); map events to/from the bot thread                                                             | A/B/C switchable demo           |
| S5   | Scripted evaluation (20 utterances, noisy and quiet, 5 task prompts) and decision                                                                                         | Acceptance matrix               |

Acceptance criteria:

| Criterion           | Target                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| First audible reply | p50 <= 1.5 s, p95 <= 2.5 s (hybrid on M4/16 GB); p50 <= 1.0 s provider mode **UNVERIFIED until S0** |
| Barge-in stop       | <= 250 ms after speech onset; no self-interruption in >= 95% of turns                               |
| Turn taking         | <= 5% false cut-offs on a scripted pause set; no missed turn > 2 s after speech end                 |
| STT quality         | WER within +2 points of the dictation baseline; dictionary terms preserved                          |
| Stability           | 10-minute hands-free session, no crash/leak, total app+models <= 6 GB in hybrid                     |
| Privacy             | Local profile: no audio leaves the device (verified with a proxy)                                   |
| Cost                | Provider mode <= $0.10/min; hybrid <= $0.01/min at typical bot model rates                          |

## 7. Evidence table

| Source                                                                             | Fact                                                                                                                                                                         | Confidence                                      |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `ChatGPT.app/Contents/Info.plist`                                                  | Version 26.1215.40051; microphone usage string; audio-capture usage for meetings                                                                                             | High (observed)                                 |
| ChatGPT bundle filesystem                                                          | No speech-model artifacts bundled                                                                                                                                            | High (bounded search)                           |
| `webview.asar!/webview/assets/workers/realtime-buffered-audio-worklet.5e28178d.js` | Client-side capture/playback worklet with pre-VAD buffering, mute, replay                                                                                                    | High (observed)                                 |
| `webview.asar!/webview/assets/async/749749.e60e3ca6cf.js`                          | `server_vad` 0.5 / 300 ms / 500 ms config                                                                                                                                    | High (observed); provider inference medium-high |
| `webview.asar!/webview/assets/async/422391.62327763af.js`, `442147.e44906bf4e.js`  | RTCPeerConnection, SDP answer, data channel, voice access token, mic constraints                                                                                             | High (observed)                                 |
| Codex binary strings                                                               | `/v1/realtime`, realtime websocket/sideband, `session.update`, `gpt-realtime-1.5`, `quicksilver`, `thread/realtime/*`                                                        | High for strings; medium for model selection    |
| OpenAI docs (realtime, WebRTC, VAD, voice agents, pricing)                         | Speech-to-speech over WebRTC; `server_vad` defaults; $32/$64 per 1M audio tokens; GPT-Live $0.05/min                                                                         | High (documented)                               |
| Gemini Live docs + pricing                                                         | WebRTC/WebSocket speech-to-speech; Live 1 $0.005/min in, $0.018/min out; Duplex $0.09/min                                                                                    | High (documented)                               |
| Praxis repo (read-only)                                                            | Existing local STT/TTS/VAD, streaming ASR/TTS, no duplex/barge-in; `native.ts:167-169` 560 ms buffer needs a dedicated GPU; `composer.md:140-143` Qwen3-TTS 1.7B needs ~7 GB | High (observed)                                 |
| `packages/effect-codex-app-server/src/_generated/schema.gen.ts:51858-51960`        | Realtime start transports websocket/WebRTC SDP/existingCall, audio chunk and transcript notifications                                                                        | High (observed)                                 |
| Local M4 latency numbers in section 3                                              | Estimates unless marked **M**                                                                                                                                                | Low-medium; S0 measures them                    |

## 8. Risks

- **Echo/self-interruption** is the hardest local problem: playback through speakers while the mic is open. Current dictation capture does not request `echoCancellation` (`apps/web/src/speech/requestMicrophone.ts:4-8`), and read-aloud uses `HTMLAudioElement`, which cannot be stopped sample-accurately. Mitigate with explicit AEC constraints, a WebAudio playback graph, headset-first guidance, and a half-duplex fallback.
- **Local LLM quality** on 16 GB will disappoint for coding-agent work; hybrid avoids this, but the fully local profile must set expectations.
- **Memory pressure** if a big TTS model and a local LLM run together; Kokoro + 4B is the safe combination.
- **M4 STT finalization latency is unmeasured**; the 560 ms buffer path is GPU-gated and may not apply to the M4 iGPU.
- **Provider dependence**: keys, retention, rate limits, price changes, and experimental Codex realtime APIs (`EXPERIMENTAL` in the schema).
- **Licensing**: some local TTS models in the catalog are non-commercial; check before shipping.
- **Multilingual breadth**: local models are strongest in English; cloud is the fallback.
- **The ChatGPT app is a black box** for quality comparison: its model is server-side, so we can only benchmark UX outcomes, not internals.

## 9. Owner decisions

1. Default mode on first ship: hybrid (recommended), provider realtime, or fully local?
2. Privacy default: is audio allowed off-device for STT/TTS, or local-only unless the user opts in?
3. Scope: voice for every bot/thread, or a dedicated voice bot profile?
4. Budget: acceptable per-minute cost, and who pays (environment key vs subscription)?
5. Platforms: macOS/desktop first (Apple Speech, AEC), or web + mobile from day one?
6. Transport: WebSocket first (simpler, existing `/ws/voice`), or invest in WebRTC early for jitter/AEC?
7. Provider set: OpenAI Realtime, Gemini Live, or Codex's experimental realtime protocol only?
8. Is "fully local offline voice" a product promise, or just a privacy mode?
