import { useState, useRef, useEffect, useCallback } from "react";
import {
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Volume2,
  Loader2,
  AudioWaveform,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTTS } from "@/hooks/use-tts";
import { useToast } from "@/hooks/use-toast";
import { DEFAULT_TUTOR_VOICE_PROFILES, type TutorVoiceModeKey } from "@/lib/tts-constants";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

interface VoiceTutorPanelProps {
  tutorMode: TutorVoiceModeKey;
  topicId?: number;
  topicTitle?: string;
  unitTitle?: string;
  roleFocus?: string;
  isTutorThinking: boolean;
  onUserTranscript: (transcript: string) => void;
  onRemoteTranscript?: (role: "user" | "assistant", text: string) => void;
  onClose: () => void;
}

type VoiceChannelMode = "conversational" | "webrtc";
type HandsFreeEngine = "whisper_vad" | "browser_stt";

function setIOSAudioSession(mode: "playback" | "play-and-record") {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession) {
      nav.audioSession.type = mode;
    }
  } catch {
    /* non-fatal */
  }
}

/** Parse clean human-readable message from apiRequest errors like `503: {"error":"...","message":"..."}`. */
function extractReadableError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  if (!raw.trim()) return fallback;
  const jsonIdx = raw.indexOf("{");
  if (jsonIdx >= 0) {
    try {
      const parsed = JSON.parse(raw.slice(jsonIdx));
      if (typeof parsed?.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
      if (typeof parsed?.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      /* fall through to stripped text */
    }
  }
  return raw.replace(/^\d{3}:\s*/, "").trim() || fallback;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function isLikelyBraveBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return Boolean((navigator as unknown as { brave?: unknown }).brave);
}

export function VoiceTutorPanel({
  tutorMode,
  topicId,
  topicTitle,
  unitTitle,
  roleFocus,
  isTutorThinking,
  onUserTranscript,
  onRemoteTranscript,
  onClose,
}: VoiceTutorPanelProps) {
  const { toast } = useToast();
  const {
    isSpeaking,
    stop: stopTts,
    tutorVoiceProfiles,
    realtimeVoiceConfigured,
  } = useTTS();

  const [channelMode, setChannelMode] = useState<VoiceChannelMode>("conversational");
  const [isListening, setIsListening] = useState(false);
  const [activeHandsFreeEngine, setActiveHandsFreeEngine] = useState<HandsFreeEngine | null>(null);
  const [vadSpeechDetected, setVadSpeechDetected] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Full-Duplex WebRTC state
  const [rtcStatus, setRtcStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [rtcError, setRtcError] = useState<string | null>(null);
  const [rtcTransportLabel, setRtcTransportLabel] = useState<string>("");
  const [rtcMuted, setRtcMuted] = useState(false);
  const [rtcElapsedSec, setRtcElapsedSec] = useState(0);

  // Refs for stable access inside async/event callbacks (eliminates stale closures)
  const isSpeakingRef = useRef(isSpeaking);
  const isTutorThinkingRef = useRef(isTutorThinking);
  const isTranscribingRef = useRef(isTranscribing);
  const onUserTranscriptRef = useRef(onUserTranscript);
  const stopTtsRef = useRef(stopTts);
  useEffect(() => { isSpeakingRef.current = isSpeaking; }, [isSpeaking]);
  useEffect(() => { isTutorThinkingRef.current = isTutorThinking; }, [isTutorThinking]);
  useEffect(() => { isTranscribingRef.current = isTranscribing; }, [isTranscribing]);
  useEffect(() => { onUserTranscriptRef.current = onUserTranscript; }, [onUserTranscript]);
  useEffect(() => { stopTtsRef.current = stopTts; }, [stopTts]);

  // Browser SpeechRecognition refs (with backoff & rapid-exit circuit breaker)
  const recognitionRef = useRef<any>(null);
  const autoRestartConvRef = useRef<boolean>(false);
  const srRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const srStartedAtRef = useRef<number>(0);
  const srRapidExitCountRef = useRef<number>(0);
  const browserSttFailedRef = useRef<boolean>(false);

  // Hands-Free Whisper VAD refs (single steady MediaStream + AudioContext analyser)
  const vadActiveRef = useRef<boolean>(false);
  const vadStreamRef = useRef<MediaStream | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const vadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const vadRecorderRef = useRef<MediaRecorder | null>(null);

  // Push-to-talk clip refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);

  // WebRTC refs
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const rtcTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const personaDefaults = DEFAULT_TUTOR_VOICE_PROFILES[tutorMode];
  const personaOverride = tutorVoiceProfiles?.[tutorMode] || {};
  const activeVoiceId = personaOverride.voiceId || personaDefaults.voiceId;
  const activeStyle = personaOverride.styleDescriptor || personaDefaults.styleDescriptor;
  const hasCustomWebRtcPeer = Boolean(tutorVoiceProfiles?.webrtcPeerUrl?.trim());

  const hasBrowserSTT =
    typeof window !== "undefined" &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const hasMicCapture =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  const stopWhisperVad = useCallback(() => {
    vadActiveRef.current = false;
    if (vadIntervalRef.current) {
      clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (vadRecorderRef.current && vadRecorderRef.current.state !== "inactive") {
      try {
        vadRecorderRef.current.onstop = null;
        vadRecorderRef.current.stop();
      } catch { /* ignore */ }
    }
    vadRecorderRef.current = null;
    if (vadAudioCtxRef.current) {
      try { void vadAudioCtxRef.current.close(); } catch { /* ignore */ }
      vadAudioCtxRef.current = null;
    }
    vadStreamRef.current?.getTracks().forEach((t) => t.stop());
    vadStreamRef.current = null;
    setVadSpeechDetected(false);
  }, []);

  const stopBrowserRecognitionOnly = useCallback(() => {
    autoRestartConvRef.current = false;
    if (srRestartTimerRef.current) {
      clearTimeout(srRestartTimerRef.current);
      srRestartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.abort?.();
        recognitionRef.current.stop?.();
      } catch { /* ignore */ }
      recognitionRef.current = null;
    }
  }, []);

  const stopConversational = useCallback(() => {
    stopBrowserRecognitionOnly();
    stopWhisperVad();
    setIsListening(false);
    setActiveHandsFreeEngine(null);
    setInterimText("");
    setIOSAudioSession("playback");
  }, [stopBrowserRecognitionOnly, stopWhisperVad]);

  // Clean teardown of all mic / WebRTC resources + restore iOS playback AudioSession
  const cleanupAll = useCallback(() => {
    stopBrowserRecognitionOnly();
    stopWhisperVad();

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try { mediaRecorderRef.current.stop(); } catch { /* ignore */ }
    }
    mediaRecorderRef.current = null;
    recStreamRef.current?.getTracks().forEach((t) => t.stop());
    recStreamRef.current = null;

    if (rtcTimerRef.current) {
      clearInterval(rtcTimerRef.current);
      rtcTimerRef.current = null;
    }
    if (dcRef.current) {
      try { dcRef.current.close(); } catch { /* ignore */ }
      dcRef.current = null;
    }
    if (pcRef.current) {
      try { pcRef.current.close(); } catch { /* ignore */ }
      pcRef.current = null;
    }
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
      remoteAudioRef.current = null;
    }
    setIsListening(false);
    setActiveHandsFreeEngine(null);
    setIsRecordingClip(false);
    setRtcStatus("idle");
    setRtcElapsedSec(0);
    // Restore iOS audio session back to "playback" so course listening never gets stuck on the quiet earpiece!
    setIOSAudioSession("playback");
  }, [stopBrowserRecognitionOnly, stopWhisperVad]);

  useEffect(() => {
    return () => {
      cleanupAll();
    };
  }, [cleanupAll]);

  // Shared Whisper transcription helper (used by both Push-to-Talk & Hands-Free VAD)
  const transcribeAudioBlob = useCallback(
    async (blob: Blob, durationSec: number): Promise<string | null> => {
      if (blob.size < 600) return null;
      setIsTranscribing(true);
      isTranscribingRef.current = true;
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve((reader.result as string).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        const res = await apiRequest("POST", "/api/voice/stt", {
          audioBase64: base64,
          mimeType: blob.type || "audio/webm",
          durationSec: Math.max(0.5, durationSec),
        });
        const data = await res.json();
        const text = typeof data?.text === "string" ? data.text.trim() : "";
        return text || null;
      } finally {
        setIsTranscribing(false);
        isTranscribingRef.current = false;
      }
    },
    [],
  );

  // ── Mode 1A: Steady Hands-Free Whisper VAD (works reliably on Brave, Linux, Firefox, Safari & mobile!) ──
  const startWhisperVadHandsFree = useCallback(async () => {
    stopBrowserRecognitionOnly();
    stopWhisperVad();

    if (!hasMicCapture) {
      toast({
        title: "Microphone unavailable",
        description: "This browser does not support microphone capture.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIOSAudioSession("play-and-record");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      vadStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      vadAudioCtxRef.current = audioCtx;
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);

      const timeData = new Uint8Array(analyser.fftSize);
      const mimeType = pickRecorderMimeType();

      vadActiveRef.current = true;
      setIsListening(true);
      setActiveHandsFreeEngine("whisper_vad");
      setInterimText("");

      const POLL_MS = 80;
      const SPEECH_START_RMS = 0.024;
      const BARGE_IN_RMS = 0.068;
      const SPEECH_CONTINUE_RMS = 0.015;
      const SILENCE_COMMIT_MS = 1150;
      const MAX_UTTERANCE_MS = 25_000;
      const MIN_UTTERANCE_MS = 450;

      let speechHoldTicks = 0;
      let isCapturingUtterance = false;
      let recordStartedAt = 0;
      let lastVoiceAt = 0;
      let peakRms = 0;
      let chunks: Blob[] = [];

      const beginUtteranceCapture = () => {
        if (!vadActiveRef.current || !vadStreamRef.current) return;
        try {
          chunks = [];
          const mr = mimeType
            ? new MediaRecorder(vadStreamRef.current, { mimeType })
            : new MediaRecorder(vadStreamRef.current);
          vadRecorderRef.current = mr;
          isCapturingUtterance = true;
          recordStartedAt = Date.now();
          lastVoiceAt = recordStartedAt;
          peakRms = SPEECH_START_RMS;
          setVadSpeechDetected(true);

          mr.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          mr.onstop = async () => {
            vadRecorderRef.current = null;
            isCapturingUtterance = false;
            setVadSpeechDetected(false);

            const durationMs = Date.now() - recordStartedAt;
            const blob = new Blob(chunks, { type: mr.mimeType || mimeType || "audio/webm" });
            chunks = [];

            if (!vadActiveRef.current) return;
            if (durationMs < MIN_UTTERANCE_MS || blob.size < 1200 || peakRms < SPEECH_START_RMS) {
              return;
            }
            try {
              const text = await transcribeAudioBlob(blob, durationMs / 1000);
              if (text && vadActiveRef.current) {
                onUserTranscriptRef.current(text);
              }
            } catch (err: unknown) {
              const msg = extractReadableError(err, "Could not transcribe voice clip.");
              // Stop cleanly on fatal billing/config error so we never loop
              stopConversational();
              toast({
                title: "Hands-Free transcription stopped",
                description: msg,
                variant: "destructive",
              });
            }
          };
          mr.start();
        } catch (err: unknown) {
          isCapturingUtterance = false;
          setVadSpeechDetected(false);
          stopConversational();
          toast({
            title: "Hands-Free mic error",
            description: extractReadableError(err, "Could not start voice recording."),
            variant: "destructive",
          });
        }
      };

      const finishUtteranceCapture = () => {
        if (vadRecorderRef.current && vadRecorderRef.current.state !== "inactive") {
          try { vadRecorderRef.current.stop(); } catch { /* ignore */ }
        }
      };

      vadIntervalRef.current = setInterval(() => {
        if (!vadActiveRef.current) return;
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const norm = (timeData[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const now = Date.now();

        if (isCapturingUtterance) {
          if (rms > peakRms) peakRms = rms;
          if (rms >= SPEECH_CONTINUE_RMS) {
            lastVoiceAt = now;
          }
          if (now - lastVoiceAt >= SILENCE_COMMIT_MS || now - recordStartedAt >= MAX_UTTERANCE_MS) {
            finishUtteranceCapture();
          }
          return;
        }

        // Wait while tutor is thinking or transcribing so turns never overlap
        if (isTutorThinkingRef.current || isTranscribingRef.current) {
          speechHoldTicks = 0;
          return;
        }

        // While tutor TTS is speaking, require a stronger sustained voice for intentional barge-in
        const speakingNow = isSpeakingRef.current;
        const threshold = speakingNow ? BARGE_IN_RMS : SPEECH_START_RMS;
        const requiredTicks = speakingNow ? 4 : 2;

        if (rms >= threshold) {
          speechHoldTicks += 1;
          if (speechHoldTicks >= requiredTicks) {
            speechHoldTicks = 0;
            if (speakingNow) {
              stopTtsRef.current();
            }
            beginUtteranceCapture();
          }
        } else {
          speechHoldTicks = 0;
        }
      }, POLL_MS);
    } catch (err: unknown) {
      stopConversational();
      toast({
        title: "Microphone access unavailable",
        description: extractReadableError(err, "Allow microphone permission to talk hands-free with your tutor."),
        variant: "destructive",
      });
    }
  }, [hasMicCapture, stopBrowserRecognitionOnly, stopConversational, stopWhisperVad, toast, transcribeAudioBlob]);

  // ── Mode 1B: Hardened Browser SpeechRecognition (auto-falls back to Whisper VAD on Brave / network error / rapid exit) ──
  const startHandsFree = useCallback(() => {
    // Brave blocks Google's cloud SpeechRecognition API (firing instant network errors on start).
    // Skip straight to our steady Whisper VAD engine on Brave or if browser STT previously failed.
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR || isLikelyBraveBrowser() || browserSttFailedRef.current) {
      void startWhisperVadHandsFree();
      return;
    }

    stopBrowserRecognitionOnly();
    stopWhisperVad();
    setIOSAudioSession("play-and-record");
    autoRestartConvRef.current = true;
    srRapidExitCountRef.current = 0;

    const launchRecognition = () => {
      if (!autoRestartConvRef.current) return;
      const rec = new SR();
      rec.lang = "en-US";
      rec.continuous = true;
      rec.interimResults = true;

      rec.onstart = () => {
        srStartedAtRef.current = Date.now();
        setIsListening(true);
        setActiveHandsFreeEngine("browser_stt");
      };

      rec.onresult = (event: any) => {
        srRapidExitCountRef.current = 0;
        let interim = "";
        let finalChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const txt = event.results[i][0]?.transcript || "";
          if (event.results[i].isFinal) finalChunk += txt;
          else interim += txt;
        }
        // Instant barge-in using live ref (never stale)
        if ((interim.trim().length > 2 || finalChunk.trim().length > 1) && isSpeakingRef.current) {
          stopTtsRef.current();
        }
        setInterimText(interim.trim());
        if (finalChunk.trim().length > 1) {
          setInterimText("");
          onUserTranscriptRef.current(finalChunk.trim());
        }
      };

      rec.onerror = (e: any) => {
        const code = String(e?.error || "");
        if (code === "not-allowed" || code === "audio-capture") {
          stopConversational();
          toast({
            title: "Microphone access denied",
            description: "Allow microphone permission to talk hands-free with your tutor.",
            variant: "destructive",
          });
          return;
        }
        // Brave / Linux Chromium / offline browsers reject cloud Web Speech with network/service-not-allowed.
        // Immediately stop browser STT and switch cleanly to Whisper VAD instead of looping!
        if (code === "network" || code === "service-not-allowed" || code === "language-not-supported") {
          browserSttFailedRef.current = true;
          stopBrowserRecognitionOnly();
          toast({
            title: "Switched Hands-Free to Whisper VAD",
            description: "Your browser blocks Google Web Speech — using local voice detection + Whisper instead.",
          });
          void startWhisperVadHandsFree();
        }
      };

      rec.onend = () => {
        if (!autoRestartConvRef.current) {
          setIsListening(false);
          setActiveHandsFreeEngine(null);
          return;
        }
        const elapsed = Date.now() - srStartedAtRef.current;
        if (elapsed < 1500) {
          srRapidExitCountRef.current += 1;
          if (srRapidExitCountRef.current >= 2) {
            // Circuit breaker: never hammer SpeechRecognition.start() in a tight loop!
            browserSttFailedRef.current = true;
            stopBrowserRecognitionOnly();
            toast({
              title: "Switched Hands-Free to Whisper VAD",
              description: "Browser speech recognition ended repeatedly — switched to steady Whisper voice detection.",
            });
            void startWhisperVadHandsFree();
            return;
          }
        } else {
          srRapidExitCountRef.current = 0;
        }
        // Gentle 400ms backoff before restarting continuous recognition
        srRestartTimerRef.current = setTimeout(() => {
          if (autoRestartConvRef.current) {
            launchRecognition();
          }
        }, 400);
      };

      recognitionRef.current = rec;
      srStartedAtRef.current = Date.now();
      try {
        rec.start();
      } catch {
        browserSttFailedRef.current = true;
        stopBrowserRecognitionOnly();
        void startWhisperVadHandsFree();
      }
    };

    launchRecognition();
  }, [stopBrowserRecognitionOnly, stopConversational, stopWhisperVad, startWhisperVadHandsFree, toast]);

  // Server STT Push-to-Talk (Whisper Credits or BYOC OpenAI)
  const toggleServerClipRecording = async () => {
    if (isRecordingClip && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }
    if (isListening) stopConversational();
    if (isSpeaking) stopTts();
    try {
      setIOSAudioSession("play-and-record");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      const mime = pickRecorderMimeType();
      const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recChunksRef.current = [];
      const startedAt = Date.now();
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecordingClip(false);
        setIOSAudioSession("playback");

        const blob = new Blob(recChunksRef.current, { type: mr.mimeType || "audio/webm" });
        if (blob.size < 400) return;
        try {
          const text = await transcribeAudioBlob(blob, Math.max(0.5, (Date.now() - startedAt) / 1000));
          if (text) {
            onUserTranscriptRef.current(text);
          }
        } catch (err: unknown) {
          toast({
            title: "Transcription unavailable",
            description: extractReadableError(err, "Could not transcribe voice clip."),
            variant: "destructive",
          });
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setIsRecordingClip(true);
    } catch {
      toast({
        title: "Microphone unavailable",
        description: "Check browser microphone permissions.",
        variant: "destructive",
      });
    }
  };

  // ── Mode 2: True Full-Duplex WebRTC Session (OpenAI Realtime or Self-Hosted Embodied Peer) ──
  const startWebRtcSession = async () => {
    cleanupAll();
    stopTts();
    setRtcStatus("connecting");
    setRtcError(null);

    try {
      setIOSAudioSession("play-and-record");
      const sessRes = await apiRequest("POST", "/api/voice/realtime/session", {
        provider: hasCustomWebRtcPeer ? "byoc_webrtc" : "auto",
        tutorMode,
        topicId,
        topicTitle,
        unitTitle,
        roleFocus,
        voice: activeVoiceId,
        voiceStyleHint: activeStyle,
        budgetMinutes: 3,
      });
      const sess = await sessRes.json();

      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      localStreamRef.current = localStream;

      const pc = new RTCPeerConnection();
      pcRef.current = pc;

      const remoteAudio = new Audio();
      remoteAudio.autoplay = true;
      (remoteAudio as unknown as { playsInline?: boolean }).playsInline = true;
      remoteAudioRef.current = remoteAudio;

      pc.ontrack = (event) => {
        if (remoteAudioRef.current && event.streams[0]) {
          remoteAudioRef.current.srcObject = event.streams[0];
          remoteAudioRef.current.play().catch(() => {});
        }
      };

      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      if (sess.transport === "openai_webrtc") {
        const dc = pc.createDataChannel("oai-events");
        dcRef.current = dc;
        dc.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg?.type === "response.audio_transcript.done" && msg.transcript) {
              onRemoteTranscript?.("assistant", String(msg.transcript));
            } else if (msg?.type === "conversation.item.input_audio_transcription.completed" && msg.transcript) {
              onRemoteTranscript?.("user", String(msg.transcript));
            }
          } catch { /* ignore non-JSON */ }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const sdpRes = await fetch(sess.sdpEndpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${sess.ephemeralKey}`,
            "Content-Type": "application/sdp",
          },
          body: offer.sdp,
        });
        if (!sdpRes.ok) {
          throw new Error(`WebRTC SDP negotiation failed (HTTP ${sdpRes.status})`);
        }
        const answerSdp = await sdpRes.text();
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
        setRtcTransportLabel(`OpenAI Realtime WebRTC (${sess.billingSource === "byoc" ? "BYOC" : "Credits"})`);
      } else if (sess.transport === "byoc_webrtc") {
        // Self-hosted Local Dual-GPU Embodied Tutor / LiveKit / Pipecat WebRTC SDP peer
        const dc = pc.createDataChannel("synapse-tutor-v1");
        dcRef.current = dc;
        dc.onopen = () => {
          dc.send(
            JSON.stringify({
              type: "unit_context",
              tutorMode,
              topicId,
              topicTitle,
              unitTitle,
              instructions: sess.instructions,
            }),
          );
        };
        dc.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg?.type === "transcript" && msg.text) {
              onRemoteTranscript?.(msg.role === "user" ? "user" : "assistant", String(msg.text));
            }
          } catch { /* ignore */ }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const sdpRes = await fetch(sess.peerUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sdp: offer.sdp,
            type: offer.type,
            tutorMode,
            topicId,
            topicTitle,
            unitTitle,
          }),
        });
        if (!sdpRes.ok) {
          throw new Error(`Self-hosted WebRTC peer returned HTTP ${sdpRes.status}`);
        }
        const answer = await sdpRes.json();
        await pc.setRemoteDescription({ type: answer.type || "answer", sdp: answer.sdp });
        setRtcTransportLabel("Self-Hosted WebRTC Peer (BYOC)");
      } else {
        throw new Error("Unsupported realtime WebRTC transport");
      }

      setRtcStatus("connected");
      const maxSec = Number(sess.maxDurationSec || 600);
      rtcTimerRef.current = setInterval(() => {
        setRtcElapsedSec((prev) => {
          if (prev + 1 >= maxSec) {
            cleanupAll();
            toast({
              title: "Voice session block ended",
              description: "Budget cap reached cleanly. Start a new session anytime.",
            });
            return 0;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err: unknown) {
      cleanupAll();
      setRtcStatus("error");
      setRtcError(extractReadableError(err, "Could not establish WebRTC voice link."));
    }
  };

  const toggleRtcMute = () => {
    const next = !rtcMuted;
    setRtcMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  return (
    <div
      className="mx-3 mt-2 rounded-xl border border-primary/35 bg-gradient-to-br from-primary/10 via-background to-emerald-500/5 p-3 space-y-2.5 shrink-0"
      data-testid="panel-voice-tutor"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <AudioWaveform className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold">Live Voice Tutor</span>
          <Badge variant="outline" className="text-[10px] h-4 px-1.5">
            {personaDefaults.label}
          </Badge>
        </div>

        <div className="flex items-center gap-1">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => {
                if (rtcStatus === "connected") cleanupAll();
                setChannelMode("conversational");
              }}
              className={cn(
                "px-2 py-0.5 rounded font-medium transition-colors",
                channelMode === "conversational" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              Hands-Free (All LLMs)
            </button>
            <button
              type="button"
              onClick={() => {
                stopConversational();
                setChannelMode("webrtc");
              }}
              className={cn(
                "px-2 py-0.5 rounded font-medium transition-colors flex items-center gap-1",
                channelMode === "webrtc" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              <Radio className="h-2.5 w-2.5" />
              WebRTC Duplex
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground hover:text-destructive"
            onClick={() => {
              cleanupAll();
              stopTts();
              onClose();
            }}
            title="Close Live Voice"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {channelMode === "conversational" ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              {(hasBrowserSTT || hasMicCapture) && (
                <Button
                  type="button"
                  size="sm"
                  variant={isListening ? "destructive" : "default"}
                  disabled={isRecordingClip}
                  onClick={isListening ? stopConversational : startHandsFree}
                  className="h-8 text-xs gap-1.5"
                  data-testid="btn-voice-tutor-listen"
                >
                  {isListening ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" />
                      Stop Mic
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      Start Hands-Free Mic
                    </>
                  )}
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                variant={isRecordingClip ? "destructive" : "outline"}
                disabled={isTranscribing}
                onClick={toggleServerClipRecording}
                className="h-8 text-xs gap-1.5"
                data-testid="btn-voice-tutor-whisper-clip"
              >
                {isTranscribing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Transcribing…
                  </>
                ) : isRecordingClip ? (
                  <>
                    <MicOff className="h-3.5 w-3.5" />
                    Send Clip
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5" />
                    Push-to-Talk (Whisper)
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              {isTranscribing ? (
                <span className="flex items-center gap-1 text-primary font-medium">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Transcribing…
                </span>
              ) : isSpeaking ? (
                <span className="flex items-center gap-1 text-emerald-500 font-medium">
                  <Volume2 className="h-3.5 w-3.5 animate-pulse" />
                  Tutor speaking (speak to interrupt)
                </span>
              ) : isTutorThinking ? (
                <span className="flex items-center gap-1 text-primary">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Thinking…
                </span>
              ) : vadSpeechDetected ? (
                <span className="flex items-center gap-1 text-amber-500 font-medium">
                  <AudioWaveform className="h-3.5 w-3.5 animate-pulse" />
                  Hearing you… (pause to send)
                </span>
              ) : isListening ? (
                <span className="text-emerald-500 font-medium">
                  Listening{activeHandsFreeEngine === "whisper_vad" ? " (Whisper VAD)" : ""}…
                </span>
              ) : (
                <span>Ready · barge-in enabled</span>
              )}
            </div>
          </div>

          {interimText && (
            <p className="text-xs italic text-muted-foreground bg-background/70 rounded px-2 py-1 border border-border/60">
              “{interimText}…”
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {rtcStatus === "connected" ? (
              <div className="flex items-center gap-2">
                <Badge className="bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-0 gap-1">
                  <Radio className="h-3 w-3 animate-pulse" />
                  Live · {Math.floor(rtcElapsedSec / 60)}:{String(rtcElapsedSec % 60).padStart(2, "0")}
                </Badge>
                <span className="text-[11px] text-muted-foreground">{rtcTransportLabel}</span>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground leading-snug">
                {hasCustomWebRtcPeer
                  ? "Ready to connect full-duplex WebRTC + DataChannel to your Self-Hosted Local GPU Peer."
                  : realtimeVoiceConfigured
                    ? "Low-latency full-duplex speech-to-speech via OpenAI Realtime WebRTC (BYOC key or Credits)."
                    : "WebRTC Duplex requires a BYOC OpenAI key, server OPENAI_API_KEY, or Self-Hosted WebRTC Peer URL in Settings → Voice. Hands-Free Mode works immediately with Synapse Credits + Whisper!"}
              </p>
            )}

            <div className="flex items-center gap-1.5">
              {rtcStatus === "connected" ? (
                <>
                  <Button type="button" size="sm" variant="outline" onClick={toggleRtcMute} className="h-7 text-xs gap-1">
                    {rtcMuted ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                    {rtcMuted ? "Unmute" : "Mute"}
                  </Button>
                  <Button type="button" size="sm" variant="destructive" onClick={cleanupAll} className="h-7 text-xs gap-1">
                    <PhoneOff className="h-3 w-3" />
                    End Call
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={rtcStatus === "connecting"}
                  onClick={() => void startWebRtcSession()}
                  className="h-8 text-xs gap-1.5"
                  data-testid="btn-start-webrtc-tutor"
                >
                  {rtcStatus === "connecting" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Radio className="h-3.5 w-3.5" />
                  )}
                  {hasCustomWebRtcPeer ? "Connect Local WebRTC Peer" : "Connect Full-Duplex WebRTC"}
                </Button>
              )}
            </div>
          </div>

          {rtcError && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>{rtcError}</p>
                <button
                  type="button"
                  className="underline font-medium"
                  onClick={() => {
                    setRtcError(null);
                    setChannelMode("conversational");
                  }}
                >
                  Switch to Hands-Free Mode (works with any LLM + voice engine)
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
