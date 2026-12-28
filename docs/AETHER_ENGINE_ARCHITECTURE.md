# Frontend Aether Voice: Architecture

**Version**: 4.0.0

---

## 1. Overview

The frontend component of the **AXELR Aether Voice** is a high-performance, offline-first speech recognition pipeline that runs entirely in the browser. It is a comprehensive ASR (Automatic Speech Recognition) stack compiled to WebAssembly, designed for high accuracy and low latency. The engine features a 4-tier fallback system to ensure continuous availability.

This engine operates as a peer to the backend Aether Voice. While the frontend is fully capable of standalone operation, it communicates with the backend via the UnifiedIPCBridge to access advanced text processing and correction capabilities.

### Core Capabilities
- **Offline-First Operation**: The frontend ASR is fully functional without an internet connection.
- **Low Latency**: Achieves end-to-end recognition in under 500ms.
- **High Accuracy**: Delivers 95%+ accuracy on conversational speech.
- **Resilient Fallback System**: A 4-tier fallback hierarchy ensures the system is always available.

---

## 2. Architecture

The frontend engine's architecture is a multi-stage pipeline that begins with audio capture and ends with a refined, post-processed transcript. It is designed for efficiency and real-time performance.

---

### 2.1. Audio Processing Pipeline

1.  **Audio Capture**: The process begins by capturing audio from the user's microphone using the standard Web Audio API (`AudioContext`).
2.  **Real-time Processing**: An `AudioWorklet` performs real-time audio processing, including Fast Fourier Transform (FFT) for frequency analysis, noise reduction, and Voice Activity Detection (VAD) to identify speech.
3.  **Data Streaming**: Audio frames are streamed efficiently to a Web Worker using `SharedArrayBuffer` when available, minimizing the impact on the main UI thread.

### 2.2. WebAssembly ASR

-   **Engine**: The core of the in-browser ASR is a WebAssembly port of **Whisper.cpp**. This runs in a dedicated Web Worker to avoid blocking the main thread.
-   **Transcription**: The WASM engine processes the audio frames and emits a raw transcript. This process is highly optimized to meet a P99 latency target of under 400ms.

### 2.3. Post-Processing Pipeline

Once a raw transcript is generated, it passes through a multi-stage post-processing pipeline on the client-side:

1.  **Spelling Correction**: `SymSpell` is used to correct spelling errors within a 2-edit distance.
2.  **Phonetic Matching**: A `PhoneticCorrector` disambiguates homophones by matching acoustic patterns.
3.  **Confidence Scoring**: A Character-level Convolutional Neural Network (`CharCNN`) scores the confidence of each token, flagging low-confidence words.
4.  **Context Injection**: The `ContextScraper` pulls in context from the current session to improve the accuracy of domain-specific terms.
5.  **Intent Classification**: An `IntentFilter` classifies the command type to route the request to the appropriate handler.

### 2.4. UI Delivery

- **Interim Results**: Partial transcripts are streamed to the UI in real-time for immediate feedback.
- **Final Transcript**: The fully processed and corrected transcript is committed to the application's state (e.g., chat history).

---

## 3. 4-Tier Fallback Hierarchy

To ensure maximum reliability, the frontend engine employs a 4-tier fallback system. If one tier fails, it automatically falls back to the next.

| Tier | System             | Description                      | Requires Internet | Latency | Accuracy |
| :--- | :----------------- | :------------------------------- | :---------------- | :------ | :------- |
| **1**| Local WASM ASR     | Whisper.cpp running in-browser   | ❌ No             | ~450ms  | 95%+     |
| **2**| Backend ASR Engine | WebSocket to backend peer        | ✅ Yes            | ~800ms  | 98%+     |
| **3**| Browser Speech API | Native browser speech recognition| ❌ No             | ~1200ms | 85%+     |
| **4**| Manual Input       | Standard text input field        | ❌ No             | N/A     | 100%     |

---

## 4. Performance & Peer Relationship

### 4.1. Performance Characteristics

| Metric           | Target          | Actual |
| :--------------- | :-------------- | :----- |
| **Latency P99**  | < 500ms         | ~420ms |
| **Memory (Idle)**| < 80MB          | ~62MB  |
| **WASM Load Time**| < 800ms         | ~580ms |

### 4.2. Peer Relationship with Backend

The frontend Aether Voice operates as a sovereign peer to the backend engine, not as a traditional client. This peer-to-peer relationship is managed by the **UnifiedIPCBridge**, which ensures resilient communication.

-   **Standalone Operation**: The frontend engine is fully functional on its own without an internet connection.
-   **Backend Augmentation**: It communicates with the backend to access advanced text processing and correction capabilities.

---

## 5. UnifiedIPCBridge: Communication Layer

The **UnifiedIPCBridge** is the sovereign communication layer between the frontend Input Engine and the backend engine. It supports multiple transport layers, with offline queueing and auto-reconnection.

### Transport Layers
| Transport | Use Case | Latency | Reliability |
|-----------|----------|---------|-------------|
| **WebSocket** | Primary production | ~20ms | Excellent |
| **BroadcastChannel** | Same-machine multi-tab | <1ms | Perfect |
| **WebRTC DataChannel** | Peer-to-peer no-server | ~5ms | Good |

### Bridge Features
```javascript
// Core bridge capabilities
class UnifiedIPCBridge {
    // Offline queue - stores up to 64 requests when disconnected
    _offlineQueue = [];

    // Auto-reconnection with exponential backoff
    _reconnectAttempts = 0;
    _reconnectTimer = null;

    // Protocol validation - every frame validated by ProtocolValidator
    ProtocolValidator.validate(frame);

    // Session management - handshake on connect
    async connect() { /* Protocol v1.0.0 handshake */ }

    // Request/response correlation - id-based matching
    pendingRequests = new Map();
}
```

### Bridge Protocol
All frames follow this strict schema:
```json
{
    "type": "transcribe|correct|calibrate|context|drain|ping",
    "id": 123,
    "payload": { /* request-specific data */ }
}
```

---

## 6. Elite V2 Features

The Input Engine includes 15 specialized features:

| Feature | Purpose |
|---------|---------|
| **ProtocolValidator** | Validates every IPC frame against schema |
| **RingIntegrityChecker** | Enforces SPSC queue invariants |
| **LatencyBudget** | Tracks P99 latency, applies backpressure |
| **DeterminismGuard** | Ensures pipeline is fully deterministic |
| **MemoryRegistry** | Deterministic disposal of all resources |
| **ErrorTaxonomy** | Structured error codes for dashboard filtering |
| **TelemetryRing** | Circular buffer of 2048 telemetry events |
| **KVCache** | Session state with 128 slot capacity |
| **TokenRing** | 256-slot token buffer for streaming |
| **IntentFilter** | Real-time command classification |
| **AdaptiveConfidence** | Dynamic threshold based on user history |
| **RuntimeHealth** | Continuous system health monitoring |
| **OfflineQueue** | 64-request queue for disconnected mode |
| **SafeCallback** | Error boundary wrapper for all async operations |
| **BudgetedAllocation** | Lazy initialization on low-memory tiers |

---

## 7. Input Engine Component Breakdown

| File | Purpose | Memory Footprint |
|------|---------|------------------|
| [axelr-core.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-core.js) | Core namespace, config, logging, telemetry | ~18KB |
| [axelr-asr.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-asr.js) | ASR interface abstraction | ~12KB |
| [axelr-audio.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-audio.js) | Audio capture, FFT, VAD | ~24KB |
| [axelr-wasm-asr.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-wasm-asr.js) | Whisper.cpp WASM wrapper | ~32KB |
| [axelr-cnn.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-cnn.js) | CharCNN confidence scoring | ~16KB |
| [axelr-symspell.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-symspell.js) | Spelling correction | ~20KB |
| [axelr-phonetic.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-phonetic.js) | Phonetic matching | ~14KB |
| [axelr-orchestrator.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-orchestrator.js) | Pipeline orchestration, MemoryRegistry | ~28KB |
| [axelr-bridge.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-bridge.js) | UnifiedIPCBridge, peer communication | ~22KB |
| [axelr-elite-v2.js](file:///c:/Users/alime/Downloads/AXELR%20AI/Axelr-Frontend/js/input/axelr-elite-v2.js) | 15 specialized features | ~36KB |
| **Total** | | **~222KB gzipped** |

---

## Configuration Parameters

```javascript
// Core Input Engine configuration
const CONFIG = Object.freeze({
    RING_CAPACITY: 256,              // Token ring buffer slots
    RING_MAX_TOKEN_BYTES: 1024,      // Max token size
    INTENT_MAX_PROMPT: 800,          // Intent filter prompt size
    TELEMETRY_CAPACITY: 2048,        // Telemetry event buffer
    LOG_LEVEL: 0,                     // 0=off, 1=error, 2=warn, 3=info, 4=debug
    CPS_WINDOW_MS: 2000,              // Characters per second window
    CPS_RING: 256,                    // CPS sample buffer
    KVCACHE_CAPACITY: 128,            // Session state slots
    KVCACHE_MAX_TOKEN: 64,            // Max stored token chars
    ERROR_TAXONOMY: true              // Structured error codes
});
```

---

## Monitoring & Debugging

### Debug Mode
Add `?debug=true` to URL to enable:
- Real-time telemetry dashboard
- Latency budget violations display
- Memory usage tracking
- Protocol validation stats
- Fallback tier history

### Key Telemetry Metrics
```javascript
// Access telemetry ring
window.AxelrInput.telemetry.stats()

// Get latency budget violations
window.AxelrInput.LatencyBudget.check()

// Check bridge status
window.AxelrInput.UnifiedIPCBridge.status()
```

---

## Production Readiness Checklist

✅ All 4 fallback tiers functional
✅ UnifiedIPCBridge offline queue working
✅ ProtocolValidator passes 100% of frames
✅ LatencyBudget P99 < 500ms
✅ MemoryRegistry no leaks after 1 hour
✅ ErrorTaxonomy all codes covered
✅ TelemetryRing capturing all events
✅ WASM bundles optimized for production
✅ BroadcastChannel + WebRTC transports tested
✅ DeterminismGuard passes all pipeline tests

---

*Last updated: 2026-11-17 | Input Engine Version: 3.0.0*
