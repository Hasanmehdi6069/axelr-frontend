# AXELR AI: Emergency Fallback System Architecture

**Version**: 1.0

---

## 1. Overview

The Emergency Fallback System is a client-side resilience mechanism that activates automatically when the primary cloud backend is unreachable. It ensures continuous application functionality by running a complete, local version of the backend services directly within the user's browser. This system is designed to be transparent to the user and requires no manual intervention.

---

## 2. System Architecture

The fallback system operates within a Web Worker to prevent blocking the main UI thread. When activated, it overrides the global `fetch` function to intercept all API requests and route them to the local backend instance. This design ensures full compatibility with the existing frontend codebase, as no application-level changes are required to handle the fallback state.

---

## 3. Activation and Deactivation

### 3.1. Automatic Activation

The system activates automatically under the following conditions:

- The `apiFetch` utility fails three consecutive times.
- The failures are either network errors or 5xx-level server responses.

Upon activation, a toast notification is displayed to the user, and the system state is persisted to `localStorage`.

### 3.2. Manual Control

For development and testing purposes, the fallback system can be controlled via the browser console:

- **Activate**: `window.Axelr.activateEmergencyFallback()`
- **Deactivate**: `window.Axelr.deactivateLocalBackend()`
- **Check Status**: `window.Axelr.isLocalBackendActive()`

---

## 4. Health Monitoring and Auto-Recovery

While the fallback system is active, it continuously monitors the health of the cloud backend by polling the `/health` endpoint every 30 seconds. When the backend becomes available again, the user is notified and can refresh the page to return to normal operation. The fallback state is cleared from `localStorage` upon successful recovery.

---

## 5. Data Persistence

In fallback mode, all data is persisted to the browser's `localStorage`:

- **Chat History**: Stored in `axelr_local_history`. A limit of 50 chats is enforced to prevent storage bloat.
- **System State**: The active state of the fallback system is stored in `axelr_local_backend_active`.

---

## 6. Supported Features

The local backend provides the following features in fallback mode:

- **Chat**: Full chat functionality with local model inference.
- **History**: Chat history management, including saving and loading from `localStorage`.
- **Search**: Local search capabilities for the chat history.
- **Authentication**: User session and authentication are maintained locally.

---

## 7. Limitations

- The local backend does not sync with the cloud. Any data created in fallback mode will not be persisted to the cloud upon recovery.
- The local search functionality is limited to the 50 most recent chats stored in `localStorage`.

---

## 8. File Dependencies

- **`Axelr-Frontend/js/20-auth.js`**: Contains the core logic for the emergency fallback system, including outage detection, `fetch` overriding, and health monitoring.
- **`Axelr-backend/app.py`**: Implements the `/health` endpoint required for the auto-recovery mechanism.
