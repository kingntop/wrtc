# WRTC PLUS - Project Requirements

## 1. Project Overview
**WRTC PLUS** is a real-time communication platform designed to facilitate secure and scalable video conferencing. It leverages a hybrid architecture utilizing a Node.js Signal Server for session management and a WebRTC Media Server (SFU) for efficient media routing and recording.

## 2. Technical Stack
- **Frontend**: Web Client (HTML/JS/CSS or Framework)
- **Backend (Signaling)**: Node.js, Express
- **Media Server**: WebRTC SFU (Likely LiveKit or Mediasoup per context) via P2P and Relay
- **Database**: PostgreSQL (Managed via Supabase/AWS)
- **Object Storage**: Supabase Storage (Bucket: `apex`)
- **Authentication**:
  - Email/Password (Session/JWT)
  - OTP (Phone Authentication via Supabase)

## 3. System Architecture
The system consists of three main components:
1.  **Web Client**: The user interface for joining rooms, managing media (audio/video), and interacting with other participants.
2.  **Signal Server**: Handles business logic, authentication, room orchestration, and WebRTC signaling (SDP/candidate exchange).
3.  **Media Server**: A centralized server handling media streams (SFU Topology) to reduce client bandwidth and enable server-side features like recording.

## 4. Functional Requirements

### 4.1. Authentication & User Management
- **Sign Up/Login**: Users can create accounts using Email/Password.
- **OTP Verification**: Users can authenticate via SMS/WhatsApp OTP provided by Supabase.
- **Session Management**: Secure session handling for persistent logins.

### 4.2. Signaling & Room Management
- **Room Creation**: Authenticated users can generate unique Room IDs.
- **Join Room**: Users can join existing rooms via Room ID.
- **Socket Communication**: Real-time event handling for joining, leaving, and signaling messages.

### 4.3. WebRTC Media Features
- **Device Management**: detailed control over Camera and Microphone selection.
- **Media Controls**: Mute Audio, Disable Video (Camera toggles).
- **Topology**:
  - **Mesh (P2P)**: Direct peer-to-peer for small calls (1-to-1).
  - **SFU (Server)**: Relayed media for multi-party calls and recording.
- **Network Traversal**: STUN/TURN integration for connectivity behind NAT/Firewalls.

### 4.4. Recording & Storage
- **Server-Side Recording**: The Media Server captures mixed audio/video streams.
- **Storage**: Recorded files are automatically uploaded to Supabase Storage (`apex` bucket).
- **Retrieval**: Users can view lists of past recordings associated with their account/rooms.

## 5. API & Data Flow

### 5.1 Key API Endpoints
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/login` | User login |
| `POST` | `/api/rooms` | Create a new conference room |
| `GET` | `/api/rooms/:id` | Get room details |
| `POST` | `/api/ingress/create` | Create WHIP/WHEP ingress point (Media Server) |

### 5.2 Signaling Events (Socket.io/WS)
- `join-room`: Client requests entry.
- `offer` / `answer`: SDP exchange.
- `ice-candidate`: Network path exchange.
- `user-connected` / `user-disconnected`: Roster updates.

## 6. Non-Functional Requirements
- **Latency**: Low latency media delivery (< 500ms).
- **Scalability**: Capable of handling multiple concurrent rooms.
- **Security**:
  - Secure Signaling (WSS/HTTPS).
  - DTLS/SRTP for media encryption.

