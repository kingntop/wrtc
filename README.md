# Python Client <-> Signal & Media Service Flow

This document outlines the interaction between the Python WebRTC Client and the Mediasoup-based Signaling/Media Service.

```mermaid
sequenceDiagram
    participant PC as Python Client
    participant SS as Socket Server (Signaling)
    participant MS as Mediasoup Router
    participant FS as File System (Storage)

    Note over PC, MS: Initialization Phase

    PC->>SS: Socket.IO Connect
    SS-->>PC: Connected

    PC->>SS: "createWebRtcTransport"
    SS->>MS: router.createWebRtcTransport()
    MS-->>SS: Transport Params (ID, ICE, DTLS)
    SS-->>PC: { params: ... }

    PC->>PC: Create RTCPeerConnection
    PC->>PC: Add Track (Webcam/cv2)
    PC->>PC: Create Offer (SDP)
    
    Note over PC, SS: DTLS Handshake Setup

    PC->>SS: "connectTransport" { transportId, dtlsParameters }
    SS->>MS: transport.connect({ dtlsParameters })
    MS-->>SS: Connection Ready
    SS-->>PC: { success: true }

    Note over PC, MS: Production Phase

    PC->>PC: Parse SDP for RTP Params (Codecs, SSRC)
    PC->>SS: "produce" { transportId, kind, rtpParameters }
    SS->>MS: transport.produce({ kind, rtpParameters })
    MS-->>SS: Producer Created (producerId)
    SS-->>PC: { id: producerId }

    Note over PC, MS: Media Flow (RTP)
    PC->>MS: Send RTP Stream (Video) via UDP/TCP

    Note right of SS: WebUI Clients get 'newProducer' event

    Note over SS, FS: Recording (On-Demand)
    
    opt WebUI triggers Recording
        SS->>MS: startRecording(producerId)
        MS->>MS: Create PlainTransport
        MS->>FS: Spawn FFmpeg Process
        MS-->>FS: Stream RTP to FFmpeg
        FS-->>FS: Write .mp4 to /storage
    end
```

## detailed Steps

1.  **Connection**: The Python client connects via Socket.IO.
2.  **Transport Creation**: Client requests a WebRTC transport. Server creates it on the Mediasoup router and returns connection parameters (ICE candidates, DTLS fingerprint).
3.  **Local Setup**: Client initializes `aiortc.RTCPeerConnection`, adds the video track, and generates an SDP offer.
4.  **Connect Transport**: Client sends its DTLS parameters (from SDP) to the server to establish the secure DTLS connection.
5.  **Produce**: Client extracts RTP parameters (codecs, payload types, SSRCs) from its SDP and sends them to the server to create a `Producer`.
6.  **Media Streaming**: Client begins sending RTP packets directly to the Mediasoup transport.
7.  **Recording**: When requested, the server creates a `PlainTransport` to pipe the RTP stream into an FFmpeg process, which saves the output to the `storage` directory.
