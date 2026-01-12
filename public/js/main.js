// public/js/main.js
// using global mediasoupClient from bundle
const mediasoupClient = window.mediasoupClient;
console.log('Mediasoup Client Global:', mediasoupClient);

const socket = io(); // Connects to the same host/port

let device;
let sendTransport;
let recvTransport;
let producers = new Map();
let consumers = new Map();
let recordingProducers = new Set(); // Track which producers are recording

// --- Log Helper ---
function log(msg) {
    console.log(`[Main] ${msg}`);
}

socket.on('connect', () => {
    log('Socket Connected: ' + socket.id);
    if (device) {
        log('Reconnection detected. Reloading page to reset WebRTC state...');
        window.location.reload();
    } else {
        // It connects automatically, but we might want to ensure init is called if not already.
        // Actually, previous logic didn't call initWebRTC automatically on connect?
        // Let's check initWebRTC usage. It was called by subscribe -> initWebRTC.
        // But if we want auto-start, we should call it here?
        // The previous code verified in step 572 showed `subscribe` calls `initWebRTC`.
        // And `newProducer` calls `subscribe`.
        // So `initWebRTC` is called lazily.
        // However, if we want to ensure we're ready, we can call it.
        // But the plan says "Call initWebRTC() on initial connect".
        // Let's do that.
        initWebRTC();
    }
});

// Listening for new producers
socket.on('newProducer', ({ producerId }) => {
    log('New Producer announced: ' + producerId);
    subscribe(producerId);
});

async function initWebRTC() {
    log('Initializing WebRTC...');

    // 1. Get Router Capabilities
    const routerRtpCapabilities = await new Promise(resolve => {
        socket.emit('getRouterRtpCapabilities', resolve);
    });

    // 2. Load Mediasoup Device
    device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities });
    log('Mediasoup Device loaded');

    // 3. Create Transports
    await createSendTransport();
    await createRecvTransport();

    // 4. Auto-Subscribe to existing producers
    log('Checking for existing producers...');
    const existingProducers = await new Promise(resolve => {
        socket.emit('getProducers', resolve);
    });

    log(`Found ${existingProducers.length} existing producers`);
    for (const pid of existingProducers) {
        await subscribe(pid);
    }

    return true;
}

async function createSendTransport() {
    const { params } = await new Promise(resolve => {
        socket.emit('createWebRtcTransport', (response) => resolve(response));
    });

    if (params.error) {
        console.error(params.error);
        return;
    }

    sendTransport = device.createSendTransport(params);

    sendTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
        try {
            await new Promise(resolve => {
                socket.emit('connectTransport', {
                    transportId: sendTransport.id,
                    dtlsParameters,
                }, resolve);
            });
            callback();
        } catch (err) {
            errback(err);
        }
    });

    sendTransport.on('produce', async ({ kind, rtpParameters, appData }, callback, errback) => {
        try {
            const { id } = await new Promise(resolve => {
                socket.emit('produce', {
                    transportId: sendTransport.id,
                    kind,
                    rtpParameters,
                }, resolve);
            });
            callback({ id });
        } catch (err) {
            errback(err);
        }
    });
}

async function createRecvTransport() {
    const { params } = await new Promise(resolve => {
        socket.emit('createWebRtcTransport', (response) => resolve(response));
    });

    recvTransport = device.createRecvTransport(params);

    recvTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
        try {
            await new Promise(resolve => {
                socket.emit('connectTransport', {
                    transportId: recvTransport.id,
                    dtlsParameters,
                }, resolve);
            });
            callback();
        } catch (err) {
            errback(err);
        }
    });
}

async function subscribe(remoteProducerId) {
    if (!device) {
        await initWebRTC();
    }

    // Check if we already consuming
    if (consumers.has(remoteProducerId)) return;

    try {
        const data = await new Promise((resolve) => {
            socket.emit('consume', {
                transportId: recvTransport.id,
                producerId: remoteProducerId,
                rtpCapabilities: device.rtpCapabilities
            }, resolve);
        });

        if (data.error) {
            console.error('Consume error:', data.error);
            return;
        }

        const { params } = data;

        const consumer = await recvTransport.consume({
            id: params.id,
            producerId: params.producerId,
            kind: params.kind,
            rtpParameters: params.rtpParameters,
        });

        consumers.set(consumer.id, consumer);
        log(`Consumer created: ${consumer.id}`);

        // Create Video Element
        // const videoContainer = document.getElementById('remote-videos');
        // let videoEl = document.createElement('video');
        // videoEl.id = `consumer-${consumer.id}`;
        /* Moved to addVideoElement helper
        videoEl.setAttribute('playsinline', true);
        videoEl.setAttribute('autoplay', true); */
        /* Moved to addVideoElement helper
        videoEl.style.width = "320px";
        videoEl.style.height = "240px";
        videoEl.style.border = "1px solid red";
        videoEl.style.margin = "5px"; */

        // Append to container or body if container not found
        /* Moved to addVideoElement helper
        if (videoContainer) {
            videoContainer.appendChild(videoEl);
        } else {
            document.body.appendChild(videoEl);
        } */

        const { track } = consumer;
        // videoEl.srcObject = new MediaStream([track]); // Moved to helper function
        addVideoElement(consumer);

        // Resume
        socket.emit('consumerResume', { consumerId: consumer.id });

        // Show Record Button if video
        if (params.kind === 'video') {
            const btn = document.getElementById('btn-record-01');
            if (btn) {
                btn.style.display = 'inline-block';
                // Attach click listener ONLY once (or replace) - simplified for single button scenario
                // Ideally we map buttons to producers dynamically
                btn.onclick = () => toggleRecording(remoteProducerId);
            }
        }

    } catch (err) {
        console.error("Subscribe Error:", err);
    }
}

function addVideoElement(consumer) {
    // 1. Try to use existing 'video-01' first for the main stream
    const mainVideo = document.getElementById('video-01');
    if (mainVideo && !mainVideo.srcObject) {
        mainVideo.srcObject = new MediaStream([consumer.track]);
        mainVideo.play().catch(e => console.error('Error playing video-01:', e));
        return;
    }

    // 2. Fallback: Create new video element in remote-videos
    const videoContainer = document.getElementById('remote-videos');
    const existingVid = document.getElementById(`consumer-${consumer.id}`);
    if (existingVid) return; // Already added

    const videoEl = document.createElement('video');
    videoEl.id = `consumer-${consumer.id}`;
    videoEl.setAttribute('playsinline', true);
    videoEl.setAttribute('autoplay', true);
    videoEl.style.width = "320px";
    videoEl.style.height = "240px";
    videoEl.style.border = "1px solid green";
    videoEl.style.margin = "5px";

    if (videoContainer) {
        videoContainer.appendChild(videoEl);
    } else {
        document.body.appendChild(videoEl);
    }

    const { track } = consumer;
    videoEl.srcObject = new MediaStream([track]);
}

async function connectCamera(videoId) {
    try {
        if (!device) await initWebRTC();

        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });

        // Local preview
        const videoEl = document.getElementById(videoId);
        videoEl.srcObject = stream;

        // Publish
        const track = stream.getVideoTracks()[0];
        const producer = await sendTransport.produce({ track });

        log(`Stream published: ${producer.id}`);
        producers.set(producer.id, producer);



    } catch (err) {
        console.error("Failed to connect camera:", err);
        alert("Camera Error: " + err.message);
    }
}

function toggleRecording(producerId) {
    const btn = document.getElementById('btn-record-01');
    if (!btn) return;

    if (recordingProducers.has(producerId)) {
        // Stop
        socket.emit('stopRecording', { producerId }, (response) => {
            if (response.success) {
                recordingProducers.delete(producerId);
                btn.textContent = 'SAVE REC';
                btn.style.backgroundColor = '#ef4444'; // Red
                console.log('Recording stopped');
            } else {
                console.error('Failed to stop recording:', response.error);
                alert('Failed to stop recording: ' + response.error);
            }
        });
    } else {
        // Start
        socket.emit('startRecording', { producerId }, (response) => {
            if (response.success) {
                recordingProducers.add(producerId);
                btn.textContent = 'STOP REC';
                btn.style.backgroundColor = '#22c55e'; // Green
                console.log('Recording started');
            } else {
                console.error('Failed to start recording:', response.error);
                alert('Failed to start recording: ' + response.error);
            }
        });
    }
}

function startVideoMonitor() {
    setInterval(() => {
        const video01 = document.getElementById('video-01');
        if (!video01) return;

        // Check if playing
        const isPlaying = video01.currentTime > 0 && !video01.paused && !video01.ended && video01.readyState > 2;

        if (!isPlaying) {
            console.log('Monitor: Video-01 not playing. Attempting to restore...');

            // Look for any video consumer
            for (const consumer of consumers.values()) {
                if (consumer.kind === 'video') {
                    console.log(`Monitor: Found consumer ${consumer.id}. Attaching...`);
                    video01.srcObject = new MediaStream([consumer.track]);
                    video01.play().catch(e => console.error('Monitor: Play error', e));

                    // Also ensure recording button is mapped if needed
                    toggleRecordingButton(consumer.id);
                    break; // Use the first one found
                }
            }
        }
    }, 1000);
}

function toggleRecordingButton(producerId) {
    const btn = document.getElementById('btn-record-01');
    if (btn) {
        btn.style.display = 'inline-block';
        btn.onclick = () => toggleRecording(producerId);
    }
}

// --- Bitrate Monitor ---
function startBitrateMonitor() {
    setInterval(async () => {
        // We can't easily get bitrate for remote streams from client side stats without complex logic per consumer
        // But the server logs it. Let's ask server for session info or just use a placeholder
        // Actually, let's just use the monitor from main.js if it exists.
        // Or better: The server could emit 'stats' events?
        // For now, let's just make it look active if currentTime is moving.
        const v = document.getElementById('video-01');
        const brDisplay = document.getElementById('bitrate-display');
        if (v && brDisplay && v.currentTime > 0 && !v.paused) {
            // Mock update or leave as 0.00 until we have real data from server
            // brDisplay.textContent = "Active"; 
        }
    }, 2000);
}

// Attach Event Listener
document.addEventListener('DOMContentLoaded', () => {
    startVideoMonitor();
    startBitrateMonitor();
});
