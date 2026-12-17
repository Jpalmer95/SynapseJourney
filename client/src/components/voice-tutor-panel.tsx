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
  const [interimText, setInterimText] = useState("");
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Full-Duplex WebRTC state
  const [rtcStatus, setRtcStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [rtcError, setRtcError] = useState<string | null>(null);
  const [rtcTransportLabel, setRtcTransportLabel] = useState<string>("");
  const [rtcMuted, setRtcMuted] = useState(false);
  const [rtcElapsedSec, setRtcElapsedSec] = useState(0);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const rtcTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoRestartConvRef = useRef<boolean>(false);

  const personaDefaults = DEFAULT_TUTOR_VOICE_PROFILES[tutorMode];
  const personaOverride = tutorVoiceProfiles?.[tutorMode] || {};
  const activeVoiceId = personaOverride.voiceId || personaDefaults.voiceId;
  const activeStyle = personaOverride.styleDescriptor || personaDefaults.styleDescriptor;
  const hasCustomWebRtcPeer = Boolean(tutorVoiceProfiles?.webrtcPeerUrl?.trim());

  const hasBrowserSTT =
    typeof window !== "undefined" &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  // Clean teardown of all mic / WebRTC resources + restore iOS playback AudioSession
  const cleanupAll = useCallback(() => {
    autoRestartConvRef.current = false;
    if (recognitionRef.current) {
      try { recognitionRef.current.onend = null; recognitionRef.current.stop(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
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
    setIsRecordingClip(false);
    setRtcStatus("idle");
    setRtcElapsedSec(0);
    // Restore iOS audio session back to "playback" so course listening never gets stuck on the quiet earpiece!
    setIOSAudioSession("playback");
  }, []);

  useEffect(() => {
    return () => {
      cleanupAll();
    };
  }, [cleanupAll]);

  // ── Mode 1: Conversational Hands-Free with Instant Barge-In ──
  const startBrowserRecognition = useCallback(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    setIOSAudioSession("play-and-record");
    autoRestartConvRef.current = true;
    const rec = new SR();
    rec.lang = "en-US";
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      setIsListening(true);
    };

    rec.onresult = (event: any) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const txt = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalChunk += txt;
        else interim += txt;
      }
      // Instant barge-in: as soon as learner speaks, stop tutor playback immediately!
      if ((interim.trim().length > 2 || finalChunk.trim().length > 1) && isSpeaking) {
        stopTts();
      }
      setInterimText(interim.trim());
      if (finalChunk.trim().length > 1) {
        setInterimText("");
        onUserTranscript(finalChunk.trim());
      }
    };

    rec.onerror = (e: any) => {
      if (e?.error === "not-allowed") {
        autoRestartConvRef.current = false;
        setIsListening(false);
        toast({
          title: "Microphone access denied",
          description: "Allow microphone permission to talk hands-free with your tutor.",
          variant: "destructive",
        });
      }
    };

    rec.onend = () => {
      if (autoRestartConvRef.current) {
        try { rec.start(); } catch { setIsListening(false); }
      } else {
        setIsListening(false);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setIsListening(false);
    }
  }, [isSpeaking, stopTts, onUserTranscript, toast]);

  const stopConversational = useCallback(() => {
    autoRestartConvRef.current = false;
    if (recognitionRef.current) {
      try { recognitionRef.current.onend = null; recognitionRef.current.stop(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimText("");
    setIOSAudioSession("playback");
  }, []);

  // Server STT fallback (for browsers without SpeechRecognition or noisy driving)
  const toggleServerClipRecording = async () => {
    if (isRecordingClip && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }
    if (isSpeaking) stopTts();
    try {
      setIOSAudioSession("play-and-record");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "";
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
        setIsTranscribing(true);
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
            durationSec: Math.max(0.5, (Date.now() - startedAt) / 1000),
          });
          const data = await res.json();
          if (data?.text?.trim()) {
            onUserTranscript(data.text.trim());
          }
        } catch (err: any) {
          toast({
            title: "Transcription unavailable",
            description: err?.message || "Could not transcribe voice clip.",
            variant: "destructive",
          });
        } finally {
          setIsTranscribing(false);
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
    } catch (err: any) {
      cleanupAll();
      setRtcStatus("error");
      const msg = err?.message || "Could not establish WebRTC voice link.";
      setRtcError(msg);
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
              {hasBrowserSTT && (
                <Button
                  type="button"
                  size="sm"
                  variant={isListening ? "destructive" : "default"}
                  onClick={isListening ? stopConversational : startBrowserRecognition}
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
                    {hasBrowserSTT ? "Push-to-Talk (Whisper)" : "Tap to Speak"}
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              {isSpeaking ? (
                <span className="flex items-center gap-1 text-emerald-500 font-medium">
                  <Volume2 className="h-3.5 w-3.5 animate-pulse" />
                  Tutor speaking (speak to interrupt)
                </span>
              ) : isTutorThinking ? (
                <span className="flex items-center gap-1 text-primary">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Thinking…
                </span>
              ) : isListening ? (
                <span className="text-emerald-500 font-medium">Listening…</span>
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
                    : "Add a BYOC OpenAI key or Self-Hosted WebRTC Peer URL in Settings → Voice, or use Hands-Free Mode (works with all LLMs)."}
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
