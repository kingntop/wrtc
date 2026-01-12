import cv2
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
import subprocess

# Monkey Patch for aiohttp < 3.8 compatibility issues in some libs
if not hasattr(aiohttp, 'ClientWSTimeout'):
    class ClientWSTimeout:
        def __init__(self, ws_receive=None, ws_close=None):
            self.ws_receive = ws_receive
            self.ws_close = ws_close
    aiohttp.ClientWSTimeout = ClientWSTimeout

from aiortc import RTCPeerConnection, RTCSessionDescription, VideoStreamTrack
from av import VideoFrame

import os
import datetime
import traceback

# Configure logging
if not os.path.exists('logs'):
    os.makedirs('logs')

log_filename = datetime.datetime.now().strftime("logs/%Y%m%d%H%M%S_py.log")

# Handler for all logs (consolidated)
root_file_handler = logging.FileHandler(log_filename)
root_file_handler.setFormatter(logging.Formatter(
    '%(asctime)s %(name)s %(levelname)s: %(message)s'))
root_file_handler.setLevel(logging.DEBUG)  # Catch DEBUG logs in file
logging.getLogger().addHandler(root_file_handler)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("WebRTC-Client")

logging.getLogger("aiortc").setLevel(logging.DEBUG)  # Enable aiortc DEBUG
# Enable aioice DEBUG (low level ICE)
logging.getLogger("aioice").setLevel(logging.DEBUG)

monitor_logger = logging.getLogger("Monitor")
monitor_logger.setLevel(logging.INFO)
# monitor_logger propagates to root by default, so it will use root_file_handler

# SocketIO Client
# force polling to avoid some websocket issues if any, or auto
sio = socketio.AsyncClient(logger=True, engineio_logger=True)

# MediaSoup / WebRTC State
device_rtp_capabilities = None
send_transport_params = None
producer_id = None
pc = None

# ... (Previous WebcamVideoTrack code remains unchanged, but replace_file_content needs context) ...
# Actually, I am replacing the whole block from "Configure logging" down to "monitor_stats"??
# No, "monitor_stats" is at the end. I should do this in two chunks or be careful.
# The user wants "monitor_stats" updated and logging setup.

# Let's target the imports and logging setup first, then monitor_stats.
# But the tool "replace_file_content" is for SINGLE CONTIGUOUS block.
# "multi_replace_file_content" is better here.

# I will use multi_replace_file_content.


# ---- Custom Video Source (Green Screen) ----


class CameraThread(threading.Thread):
    def __init__(self, src=0):
        super().__init__(daemon=True)
        # Use DirectShow (CAP_DSHOW) to avoid MSMF errors on Windows
        self.cap = cv2.VideoCapture(src, cv2.CAP_DSHOW)
        self.q = queue.Queue(maxsize=1)
        self.running = True
        self.start()

    def run(self):
        while self.running and self.cap.isOpened():
            ret, frame = self.cap.read()
            if not ret:
                # If reading fails, just wait a bit and retry
                time.sleep(0.1)
                continue

            # Keep only the latest frame
            if self.q.full():
                try:
                    self.q.get_nowait()
                except queue.Empty:
                    pass
            self.q.put(frame)

    def read(self):
        try:
            return self.q.get_nowait()
        except queue.Empty:
            return None

    def release(self):
        self.running = False
        if self.cap.isOpened():
            self.cap.release()


class WebcamVideoTrack(VideoStreamTrack):
    def __init__(self):
        super().__init__()
        self.camera = CameraThread(0)
        self.frame_count = 0
        logger.info("Webcam Thread started")

    async def recv(self):
        pts, time_base = await self.next_timestamp()

        frame = self.camera.read()
        if frame is None:
            # Return a black frame if no frame is available yet or read failed
            width, height = 640, 480
            frame = VideoFrame(width=width, height=height, format="bgr24")
            for p in frame.planes:
                p.update(bytes(p.buffer_size))
        else:
            try:
                # OpenCV returns BGR
                new_frame = VideoFrame.from_ndarray(frame, format="bgr24")
                new_frame.pts = pts
                new_frame.time_base = time_base

                self.frame_count += 1
                if self.frame_count % 60 == 0:
                    print(
                        f"Captured and sending frame #{self.frame_count}", flush=True)

                return new_frame
            except Exception as e:
                logger.error(f"Frame conversion error: {e}")

        return None

    def __del__(self):
        if hasattr(self, 'camera'):
            self.camera.release()


async def create_transport_and_produce():
    global pc, send_transport_params

    logger.info("creating WebRTC Transport on server...")
    # 1. Create Transport on Server
    # Note: socket.service.js implementation: socket.on('createWebRtcTransport', ...)
    # It returns { params: ... } or { error: ... }
    response = await sio.call('createWebRtcTransport')

    if 'error' in response:
        logger.error(f"CreateTransport Error: {response['error']}")
        return

    send_transport_params = response['params']
    transport_id = send_transport_params['id']
    ice_parameters = send_transport_params['iceParameters']
    ice_candidates = send_transport_params['iceCandidates']
    dtls_parameters = send_transport_params['dtlsParameters']

    monitor_logger.info(f"Transport Created: {transport_id}")

    # 2. Setup Local WebRTC PeerConnection
    pc = RTCPeerConnection()

    # Add Video Track
    video_track = WebcamVideoTrack()
    pc.addTrack(video_track)

    # Create Offer
    # Mediasoup expects us to send an Offer (DTLS Role)
    offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    # 3. Extract DTLS params from our Offer to send to server
    local_sdp_obj = pc.localDescription

    # monitor_logger.info(f"Local SDP: {local_sdp_obj.sdp[:200]}...")

    fingerprint_match = re.search(
        r'a=fingerprint:(\S+) (\S+)', local_sdp_obj.sdp)
    if not fingerprint_match:
        monitor_logger.error("Could not find fingerprint in local SDP")
        return

    local_dtls_parameters = {
        "role": "client",  # We are client
        "fingerprints": [
            {
                "algorithm": fingerprint_match.group(1),
                "value": fingerprint_match.group(2)
            }
        ]
    }

    # 4. Connect Transport
    logger.info("Connecting Transport (DTLS)...")
    await sio.call('connectTransport', {
        'transportId': transport_id,
        'dtlsParameters': local_dtls_parameters
    })

    # 5. Produce
    logger.info("Producing...")

    # Construct rtpParameters from our SDP.
    sdp = local_sdp_obj.sdp

    # FindPayload Type for Video (Grab the first one)
    m_line_match = re.search(r'm=video \d+ \S+ ([\d ]+)', sdp)
    if not m_line_match:
        monitor_logger.error("No video m-line found")
        return

    pt_list = m_line_match.group(1).split()
    first_pt = int(pt_list[0])

    # Identify Codec for this PT
    rtpmap_match = re.search(f'a=rtpmap:{first_pt} (\S+)/(\d+)', sdp)
    codec_name = rtpmap_match.group(1) if rtpmap_match else 'VP8'
    clock_rate = int(rtpmap_match.group(2)) if rtpmap_match else 90000

    # Ensure clean codec name (e.g. H264, VP8)
    # aiortc might give 'H264' or 'VP8'

    # Find SSRC
    ssrc_match = re.search(r'a=ssrc:(\d+) cname', sdp)
    ssrc = int(ssrc_match.group(1)) if ssrc_match else 11111111

    rtp_parameters = {
        "mid": "0",
        "codecs": [
            {
                "mimeType": f"video/{codec_name}",
                "payloadType": first_pt,
                "clockRate": clock_rate,
                "parameters": {},
                "rtcpFeedback": [
                    {"type": "nack", "parameter": ""},
                    {"type": "nack", "parameter": "pli"},
                    {"type": "ccm", "parameter": "fir"},
                ]
            }
        ],
        "headerExtensions": [],
        "encodings": [
            {
                "ssrc": ssrc
            }
        ],
        "rtcp": {
            "cname": "python-client",
            "reducedSize": True
        }
    }

    # H264 specific params
    fmtp_match = re.search(f'a=fmtp:{first_pt} (.*)', sdp)
    if fmtp_match:
        params_str = fmtp_match.group(1)
        for pair in params_str.split(';'):
            if '=' in pair:
                k, v = pair.split('=', 1)
                rtp_parameters['codecs'][0]['parameters'][k.strip()
                                                          ] = v.strip()

    produce_data = {
        'transportId': transport_id,
        'kind': 'video',
        'rtpParameters': rtp_parameters
    }

    produce_resp = await sio.call('produce', produce_data)
    if isinstance(produce_resp, dict) and 'error' in produce_resp:
        monitor_logger.error(f"Produce Error: {produce_resp['error']}")
        return

    # Check if produce_resp is just the ID string or an object with id
    # socket.service.js: callback({ id })
    if isinstance(produce_resp, dict):
        producer_id = produce_resp.get('id')
    else:
        producer_id = str(produce_resp)  # Fallback if server sent just ID

    monitor_logger.info(f"Produce Success! ID: {producer_id}")

    # 6. Set Remote Description (Answer)
    # Construct Synthetic Answer

    remote_ice_ufrag = ice_parameters['usernameFragment']
    remote_ice_pwd = ice_parameters['password']
    remote_fingerprint_algo = dtls_parameters['fingerprints'][0]['algorithm']
    remote_fingerprint_value = dtls_parameters['fingerprints'][0]['value']

    candidates_sdp = ""
    for cand in ice_candidates:
        # Mediasoup cand: { foundation, priority, ip, protocol, port, type, ... }
        # Need to handle 'component' potentially missing or being string
        component = cand.get('component', 1)

        c_str = f"candidate:{cand['foundation']} {component} {cand['protocol']} {cand['priority']} {cand['ip']} {cand['port']} typ {cand['type']}"

        if cand['protocol'] == 'tcp' and 'tcpType' in cand:
            c_str += f" tcptype {cand['tcpType']}"

        candidates_sdp += f"a={c_str}\r\n"

    monitor_logger.info(f"Server Candidates SDP:\n{candidates_sdp}")

    # Start with our local SDP as template for the answer to preserve codec mappings
    answer_sdp = local_sdp_obj.sdp

    # Add a=ice-lite if server is ice-lite
    if ice_parameters.get('iceLite'):
        monitor_logger.info("Adding a=ice-lite to Answer")
        answer_sdp = answer_sdp.replace("s=-", "s=-\r\na=ice-lite")

    # Replace setup:actpass -> setup:passive (Server is passive? No, Server is ActPass usually, we are Active?)
    # If we are Client, and we sent Offer, we are ActPass.
    # Server Answer should be Passive or Active.
    # Mediasoup 'auto' role usually means it will adapt.
    # Let's set Answer to 'active' so aiortc (Client) becomes Passive (controlled)?
    # Or 'passive' so aiortc becomes Active (controlling).
    # Usually Client controls.
    # Let's try 'passive' in the Answer, which tells aiortc "The remote side is passive".
    answer_sdp = answer_sdp.replace("a=setup:actpass", "a=setup:passive")

    # Replace Headers
    # Replace ufrag
    local_ufrag = re.search(r'a=ice-ufrag:(\S+)', sdp).group(1)
    local_pwd = re.search(r'a=ice-pwd:(\S+)', sdp).group(1)

    answer_sdp = answer_sdp.replace(
        f"a=ice-ufrag:{local_ufrag}", f"a=ice-ufrag:{remote_ice_ufrag}")
    answer_sdp = answer_sdp.replace(
        f"a=ice-pwd:{local_pwd}", f"a=ice-pwd:{remote_ice_pwd}")

    # Replace Fingerprint
    answer_sdp = re.sub(
        r'a=fingerprint:.*', f"a=fingerprint:{remote_fingerprint_algo} {remote_fingerprint_value}", answer_sdp)

    # Replace Candidates
    # Remove existing candidates (from the template)
    answer_sdp = re.sub(r'a=candidate:.*\n', '', answer_sdp)
    # Remove end-of-candidates if present to ensure our appended candidates are accepted
    answer_sdp = re.sub(r'a=end-of-candidates.*\n', '', answer_sdp)

    # Append Server Candidates
    answer_sdp += candidates_sdp

    monitor_logger.info(f"Synthetic Answer SDP:\n{answer_sdp}")

    logger.info("Setting Remote Description (Answer)...")
    answer = RTCSessionDescription(sdp=answer_sdp, type='answer')
    await pc.setRemoteDescription(answer)
    logger.info("Remote Description Set. Streaming should start.")


@sio.event
async def connect():
    logger.info("Socket Connected!")
    await create_transport_and_produce()


@sio.event
async def disconnect():
    logger.info("Socket Disconnected")


def get_camera_name():
    try:
        # PowerShell command to get Camera name
        # Using Get-PnpDevice could be cleaner but Get-CimInstance is standard
        cmd = "Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -eq 'Camera' -or $_.PNPClass -eq 'Image' } | Select-Object -ExpandProperty Caption"
        # We accept the first one found
        process = subprocess.Popen(
            ["powershell", "-Command", cmd], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        out, err = process.communicate()
        if process.returncode == 0:
            names = out.decode('utf-8').strip().splitlines()
            # Filter empty lines
            names = [n for n in names if n.strip()]
            if names:
                return names[0].strip()
        return "Unknown Camera"
    except Exception as e:
        logger.error(f"Error getting camera name: {e}")
        return "Error Getting Camera"


async def monitor_stats():
    global pc, producer_id, send_transport_params
    logger.info("Starting Stats Monitor (10s interval)...")

    # Get Camera Name once
    camera_model = get_camera_name()
    logger.info(f"Detected Camera: {camera_model}")

    last_bytes_sent = 0
    last_timestamp = 0

    while True:
        try:
            timestamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            room_id = 'default'  # No explicit room logic in server, implicitly default/global
            session_id = sio.sid if sio.sid else 'Not Connected'
            transport_id = send_transport_params['id'] if send_transport_params else 'None'
            prod_id = producer_id if producer_id else 'None'

            # Prepare log message components
            conn_state = "None"
            ice_state = "None"
            bitrate_kbps = 0.0
            datarate_kb_s = 0.0

            if pc is not None:
                conn_state = pc.connectionState
                ice_state = pc.iceConnectionState

                if ice_state in ['connected', 'completed']:
                    stats = await pc.getStats()

                    # Calculate Bitrate
                    current_bytes_sent = 0
                    current_timestamp = asyncio.get_event_loop().time()
                    video_sender_stats = None

                    for report in stats.values():
                        if report.type == 'outbound-rtp' and report.kind == 'video':
                            video_sender_stats = report
                            current_bytes_sent = report.bytesSent
                            break  # Assume 1 video track

                    if last_timestamp > 0 and video_sender_stats:
                        time_diff = current_timestamp - last_timestamp
                        bytes_diff = current_bytes_sent - last_bytes_sent
                        if time_diff > 0:
                            bitrate_bps = (bytes_diff * 8) / time_diff
                            bitrate_kbps = bitrate_bps / 1000
                            datarate_kb_s = (bytes_diff / 1024) / time_diff

                    last_bytes_sent = current_bytes_sent
                    last_timestamp = current_timestamp

            # Log the status
            log_msg = f"[{timestamp}] ROOM_ID: {room_id} | SessionID: {session_id} | TransportID: {transport_id} | ProducerID: {prod_id} | Connection: {conn_state} | ICE: {ice_state} | Bitrate: {bitrate_kbps:.2f} kbps | DataRate: {datarate_kb_s:.2f} KB/s | Camera: {camera_model}"
            monitor_logger.info(log_msg)
            print(f"[MONITOR] {log_msg}", flush=True)

        except Exception as e:
            ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            err_msg = f"[{ts}] ERROR: {str(e)}\n{traceback.format_exc()}"
            monitor_logger.error(err_msg)
            logger.error(f"Monitor Warning: {e}")

        # Sleep at the end to allow one immediate log
        await asyncio.sleep(10)


async def main():
    # Start stats monitor in background
    asyncio.create_task(monitor_stats())

    while True:
        try:
            logger.info("Connecting to server...")
            await sio.connect('http://localhost:3000')
            await sio.wait()
        except Exception as e:
            logger.error(f"Connection Failed: {e}. Retrying in 5s...")
            await asyncio.sleep(5)

if __name__ == '__main__':
    loop = asyncio.get_event_loop()
    try:
        loop.run_until_complete(main())
    except KeyboardInterrupt:
        pass
