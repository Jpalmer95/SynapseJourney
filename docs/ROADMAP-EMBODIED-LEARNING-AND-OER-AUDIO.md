# SynapseJourney Long-Term Vision Roadmap: Embodied 3D Learning Environments, OER Audio & Multimodal Credits

> **Architectural Principle:** All future capabilities strictly uphold **"Learn Free, Create With Your Own."** Learners with their own hardware (BYOC / Dual-GPU local workstations) pay $0 platform fees; optional unified **Synapse Prepaid Credits** meter any cloud modality (`text`, `audio_tts`, `audio_stt`, `audio_realtime`, `image`, `3d`) through the same atomic micro-dollar profit-margin regulator (`>= 1.35x` floor, default `2.2x`).

---

## 1. Dual-GPU Local Learning Environments & Embodied 3D Tutor Construct

### Vision
Transform learning from passive reading into **embodied, interactive world-exploration** where a customizable 3D tutor stands beside you inside real physics-based sandboxes and immersive language environments — powered by the learner's own local multi-GPU rig.

### Hardware & Process Split (Zero Platform Compute Cost)
- **GPU #1 — Interactive World & Physics Sandbox Renderer**
  - Runs WebGPU / Three.js / Godot / Unreal interactive learning worlds:
    - *Physics & Engineering Sandboxes:* Orbital mechanics (J2 perturbation, Hohmann transfers), circuits & SPICE probes, fluid dynamics, optics benches, thermodynamics chambers, molecular folding.
    - *Language & Humanities Worlds:* Everyday cafes, historical cities, debates, and technical interviews with spatial audio and interactive objects.
- **GPU #2 — Dedicated Embodied Tutor Construct**
  - Runs the learner's fully customizable local AI companion:
    - **Brain:** Local LLM (e.g., vLLM / Ollama / llama.cpp on dedicated VRAM) grounded in Synapse's **Unified Knowledge Ledger (`user_knowledge_ledger`)** via MCP (`/api/mcp`).
    - **Voice:** Full-duplex low-latency STT + expressive/cloned TTS (Kokoro, Qwen3-TTS, Chatterbox) with instant barge-in.
    - **Body & Presence:** Real-time facial visemes / blendshapes, lip-sync, eye gaze, gesture state machine, and learner-configured appearance & personality (Socratic, Feynman, Direct, Trajectory Mentor).

### Bridge Contract (Already Scaffolded in Phase 4B!)
- Synapse's `VoiceTutorPanel` + `/api/voice/realtime/session` (`byoc_webrtc` mode) already supports connecting directly to a user's **Self-Hosted WebRTC Peer URL** over LAN or Tailscale using:
  - **Audio Track:** Full-duplex Opus audio stream (`RTCPeerConnection`).
  - **DataChannel (`synapse-tutor-v1`):** Bidirectional JSON protocol carrying:
    - `unit_context` & `tutor_mode` (Synapse → Local Tutor)
    - `transcript` (Local Tutor → Synapse chat & 3D Map distillation)
    - `visemes` & `emotion_state` (Local Tutor → 3D avatar renderer)
    - `ledger_log_event` (Sandbox experiment completion / insight → `user_knowledge_ledger` & 3D Knowledge Web)
    - `sandbox_state` (World physics parameters, telemetry & learner actions → Tutor context so the tutor reacts to what you actually built!)

---

## 2. Open-Web OER, Textbook & Research Paper Audio Reader ("Listen to Anything")

### Vision
Extend Synapse's roadtrip audio engine beyond AI-generated lessons so learners can listen to **OpenStax textbooks, arXiv & Semantic Scholar research papers, MIT OCW lecture notes, and curated OER resource links** directly inside Synapse — with CarPlay / lock-screen controls and offline preloading.

### Planned Pipeline
1. **Clean Academic Ingestion & Speech Normalization:**
   - Parse OpenStax HTML, arXiv HTML / LaTeX source (`ar5iv` / `/html/`), Wikipedia, and clean PDFs into structured chapter/section blocks.
   - Smart academic audio filters:
     - Skip or condense inline citation clusters (`[12, 14–19]` → silent; optional *"12 references cited"* cue).
     - Speakable LaTeX conversion for key equations + toggleable *"Explain equation intuitively"* mode (uses LLM once, caches spoken explanation).
     - Concise spoken figure/table captions instead of raw tabular dumps.
2. **Unified Preloader & Offline Pack:**
   - Reuse `server/audio-store.ts` + `client/src/lib/audio-cache.ts` (IndexedDB) so an entire arXiv paper or textbook chapter preloads for a commute at ~$0.01–$0.05 in Credits (or $0 via Local Kokoro / BYOC).
3. **Hands-Free "Log Insight to 3D Map" Voice Command:**
   - While listening to a paper on a drive, tap Voice Tutor (or say *"Note this"*), explain your takeaway aloud, and distill it straight into your `user_knowledge_ledger` linked to your 3D Knowledge Web.

---

## 3. Unified Multimodal Credits Expansion (Optional Visuals & 3D Trophies)

Because `server/credits-router.ts` now exposes the modality-agnostic `executeMeteredCreditAction()` regulator (`text`, `audio_tts`, `audio_stt`, `audio_realtime`, `image`, `3d`), learners will be able to spend from the **exact same non-expiring $5+ credit wallet** on optional delight & study aids (always with BYOC/local $0 alternatives):
- **Course Quick-Reference Visual Cheat Sheets (`image_cheatsheet`):** High-density printable/downloadable 1-page diagrams, equation maps, and visual summaries generated on course completion or per unit.
- **Digitally Tangible 3D Course Completion Trophies (`asset_3d_trophy`):** Custom procedural or AI-generated 3D artifacts (GLB/Three.js displayed on your Profile & 3D Knowledge Web!) commemorating mastery of a full course or frontier pathway.
