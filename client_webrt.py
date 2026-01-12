import cv2
import numpy as np
import asyncio
import json
import logging
import socketio
import aiohttp
import re
import datetime
import traceback
import os
import threading
import queue
import time
import sys

# Windows asyncio policy
if sys.platform == 'win32':
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

# Monkey Patch for aiohttp < 3.8 compatibility
if not hasattr(aiohttp, 'ClientWSTimeout'):
    class ClientWSTimeout:
        def __init__(self, ws_receive=None, ws_close=None):
            self.ws_receive = ws_receive
            self.ws_close = ws_close
    aiohttp.ClientWSTimeout = ClientWSTimeout

from aiortc import RTCPeerConnection, RTCSessionDescription, VideoStreamTrack
from av import VideoFrame

# Configure logging
if not os.path.exists('logs'):
    os.makedirs('logs')

log_filename = datetime.datetime.now().strftime("logs/%Y%m%d%H%M%S_py.log")
root_file_handler = logging.FileHandler(log_filename)
root_file_handler.setFormatter(logging.Formatter(
    '%(asctime)s %(name)s %(levelname)s: %(message)s'))
root_file_handler.setLevel(logging.DEBUG)
logging.getLogger().addHandler(root_file_handler)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("WebRTC-Client")

monitor_logger = logging.getLogger("monitor")
monitor_logger.setLevel(logging.INFO)

# Globals
sio = None
session_id = None
pc = None
video_track = None
send_transport_params = None
producer_id = None
join_room_event = None


class CameraThread(threading.Thread):
    def __init__(self, src=0):
        super().__init__(daemon=True)
        self.cap = cv2.VideoCapture(src, cv2.CAP_DSHOW)
        self.q = queue.Queue(maxsize=1)
        self.running = True
        self.start()

    def run(self):
        print(f"[DEBUG] CameraThread run() started", flush=True)
        if not self.cap.isOpened():
            print(f"[ERROR] Webcam failed to open index 0", flush=True)
            self.running = False
            return
        print(f"[DEBUG] Webcam opened successfully", flush=True)

        while self.running:
            ret, frame = self.cap.read()
            if not ret:
                continue
            if not self.q.empty():
                try:
                    self.q.get_nowait()
                except queue.Empty:
                    pass
            self.q.put(frame)

    def read(self):
        try:
            return self.q.get(timeout=0.1)
        except queue.Empty:
            return None

    def stop(self):
        self.running = False
        self.cap.release()


class WebcamVideoTrack(VideoStreamTrack):
    def __init__(self, src=0):
        super().__init__()
        self.camera = CameraThread(src)
        self.frame_count = 0

    async def recv(self):
        pts, time_base = await self.next_timestamp()
        frame = self.camera.read()

        if frame is None:
            width, height = 640, 480
            frame = np.zeros((height, width, 3), np.uint8)
            frame[:] = (0, 255, 0)
            cv2.putText(frame, f"Fallback {datetime.datetime.now().strftime('%H:%M:%S')}", (
                50, 50), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 0), 2)
            new_frame = VideoFrame.from_ndarray(frame, format="bgr24")
        else:
            try:
                cv2.putText(frame, f"Camera {datetime.datetime.now().strftime('%H:%M:%S')}", (
                    30, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
                new_frame = VideoFrame.from_ndarray(frame, format="bgr24")
                self.frame_count += 1
                if self.frame_count % 60 == 0:
                    print(
                        f"[DEBUG] Sent frame #{self.frame_count}", flush=True)
            except Exception as e:
                logger.error(f"Frame conversion error: {e}")
                new_frame = VideoFrame.from_ndarray(
                    np.zeros((640, 480, 3), np.uint8), format="bgr24")

        new_frame.pts = pts
        new_frame.time_base = time_base
        return new_frame


async def on_connect():
    print(
        f"[DEBUG] Socket status: Connected (Event) SID: {sio.sid}", flush=True)


async def on_room_joined(data):
    global session_id, join_room_event
    print(f"[DEBUG] roomJoined signal received: {data}", flush=True)
    if data and 'sessionId' in data:
        session_id = data['sessionId']
    if join_room_event:
        join_room_event.set()


async def join_room():
    global session_id, join_room_event
    room_id = 'default'
    print("[DEBUG] join_room() started", flush=True)
    if join_room_event:
        join_room_event.clear()

    await sio.emit('joinRoom', {'roomId': room_id})
    try:
        await asyncio.wait_for(join_room_event.wait(), timeout=10)
        return True
    except asyncio.TimeoutError:
        print("[ERROR] joinRoom handshake timed out", flush=True)
    return False


def create_answer_sdp(params, local_offer_sdp):
    """
    Synthesize an SDP Answer from Mediasoup transport parameters.
    """
    ice_parameters = params['iceParameters']
    ice_candidates = params['iceCandidates']
    dtls_parameters = params['dtlsParameters']

    # Extract mid and other info from offer
    m_match = re.search(r'm=video (\d+) RTP/A?VP?F? (\d+)', local_offer_sdp)
    port = m_match.group(1) if m_match else "9"
    payload = m_match.group(2) if m_match else "96"

    # Build SDP
    sdp = [
        "v=0",
        "o=- 0 0 IN IP4 127.0.0.1",
        "s=-",
        "t=0 0",
        "a=msid-semantic: WMS *",
        f"m=video {port} UDP/TLS/RTP/SAVPF {payload}",
        f"c=IN IP4 {ice_candidates[0]['ip']}",
        f"a=ice-ufrag:{ice_parameters['usernameFragment']}",
        f"a=ice-pwd:{ice_parameters['password']}",
        "a=rtcp-mux",  # REQUIRED FIX
    ]

    for candidate in ice_candidates:
        sdp.append(
            f"a=candidate:1 1 {candidate['protocol'].upper()} {candidate['priority']} {candidate['ip']} {candidate['port']} typ host")

    fingerprint = dtls_parameters['fingerprints'][0]
    sdp.append(
        f"a=fingerprint:{fingerprint['algorithm']} {fingerprint['value']}")
    sdp.append("a=setup:passive")
    sdp.append("a=mid:0")
    sdp.append("a=sendonly")
    sdp.append(f"a=rtpmap:{payload} VP8/90000")

    return "\r\n".join(sdp) + "\r\n"


async def create_transport_and_produce():
    global pc, send_transport_params, producer_id, video_track
    print("[DEBUG] create_transport_and_produce() started", flush=True)

    try:
        response = await sio.call('createWebRtcTransport', timeout=15)
        if not response or 'error' in response:
            print(
                f"CreateTransport Error: {response.get('error') if response else 'Direct Failure'}")
            return

        send_transport_params = response['params']
        transport_id = send_transport_params['id']
        print(f"[DEBUG] Transport ID: {transport_id}", flush=True)

        pc = RTCPeerConnection()

        @pc.on("iceconnectionstatechange")
        async def on_iceconnectionstatechange():
            print(
                f"[DEBUG] ICE Connection State: {pc.iceConnectionState}", flush=True)

        @pc.on("connectionstatechange")
        async def on_connectionstatechange():
            print(
                f"[DEBUG] Peer Connection State: {pc.connectionState}", flush=True)

        video_track = WebcamVideoTrack()
        pc.addTrack(video_track)

        offer = await pc.createOffer()
        await pc.setLocalDescription(offer)

        # 1. Connect Transport
        fingerprint_match = re.search(
            r'a=fingerprint:(\S+) (\S+)', pc.localDescription.sdp)
        local_dtls_parameters = {
            "role": "client",
            "fingerprints": [{"algorithm": fingerprint_match.group(1), "value": fingerprint_match.group(2)}]
        }

        await sio.call('connectTransport', {
            'transportId': transport_id,
            'dtlsParameters': local_dtls_parameters
        }, timeout=15)
        print("[DEBUG] Transport connected (Parameters exchanged)", flush=True)

        # 2. Set Remote Description (Answer) to trigger ICE/DTLS
        answer_sdp = create_answer_sdp(
            send_transport_params, pc.localDescription.sdp)
        await pc.setRemoteDescription(RTCSessionDescription(type='answer', sdp=answer_sdp))
        print("[DEBUG] Remote description set (Handshake finishing)", flush=True)

        # 3. Produce
        sdp = pc.localDescription.sdp
        rtp_parameters = {
            "codecs": [{
                "mimeType": "video/VP8",
                "payloadType": 96,
                "clockRate": 90000,
                "parameters": {}
            }],
            "encodings": [{"ssrc": 1000}],
            "rtcp": {"cname": "python-client"}
        }

        prod_resp = await sio.call('produce', {
            'transportId': transport_id,
            'kind': 'video',
            'rtpParameters': rtp_parameters
        }, timeout=15)
        if prod_resp and 'id' in prod_resp:
            producer_id = prod_resp['id']
            print(f"[DEBUG] Producer ID: {producer_id}", flush=True)
        else:
            print(
                f"Produce Error: {prod_resp.get('error') if prod_resp else 'Direct Failure'}")
    except Exception as e:
        print("[ERROR] create_transport_and_produce failed:", flush=True)
        traceback.print_exc()


async def monitor_stats():
    last_bytes_sent = 0
    last_timestamp = 0

    while True:
        await asyncio.sleep(10)
        try:
            status = "Connected" if (
                sio and sio.connected) else "Not Connected"
            ice_status = pc.iceConnectionState if pc else "None"

            bitrate_kbps = 0.0
            video_sender_stats = None

            if pc:
                for sender in pc.getSenders():
                    if sender.track and sender.track.kind == 'video':
                        stats = await sender.getStats()
                        for s in stats.values():
                            if s.type == "outbound-rtp":
                                video_sender_stats = s
                                break

            if video_sender_stats:
                current_bytes_sent = video_sender_stats.bytesSent
                current_timestamp = time.time()

                if last_timestamp > 0:
                    time_diff = current_timestamp - last_timestamp
                    bytes_diff = current_bytes_sent - last_bytes_sent
                    if time_diff > 0:
                        bitrate_kbps = (bytes_diff * 8) / time_diff / 1000

                last_bytes_sent = current_bytes_sent
                last_timestamp = current_timestamp

            print(
                f"[MONITOR] [{datetime.datetime.now().strftime('%H:%M:%S')}] Session: {status} | ICE: {ice_status} | Bitrate: {bitrate_kbps:.2f} kbps", flush=True)
        except Exception as e:
            logger.error(f"Monitor error: {e}")


async def main():
    global sio, join_room_event
    sio = socketio.AsyncClient()
    sio.on('connect', on_connect)
    sio.on('roomJoined', on_room_joined)
    join_room_event = asyncio.Event()

    asyncio.create_task(monitor_stats())
    while True:
        try:
            if not sio.connected:
                print("[DEBUG] Connecting to port 3001...", flush=True)
                await sio.connect('http://localhost:3001', transports=['websocket'])
                await asyncio.sleep(1)
                if await join_room():
                    await create_transport_and_produce()
            await sio.wait()
        except Exception as e:
            print(
                f"[DEBUG] Loop connection failed: {e}. Retry in 5s", flush=True)
            await asyncio.sleep(5)

if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
