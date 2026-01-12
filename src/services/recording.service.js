const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const ffmpeg = require('fluent-ffmpeg');

// Utility to find a free port (simplified for demo, better to use portfinder)
const getRandomPort = () => Math.floor(Math.random() * (29999 - 20000) + 20000);

class RecordingService extends EventEmitter {
    constructor() {
        super();
        this.processes = new Map(); // producerId -> { command, transport, ... }
        this.snapshotProcesses = new Map(); // producerId -> { command, transport, ... }
    }

    async start(router, producerId, rtpParameters) {
        if (this.processes.has(producerId)) {
            console.warn(`Recording already in progress for producer ${producerId}`);
            return;
        }

        console.log(`Starting recording for producer ${producerId}`);

        // 1. Create a PlainTransport for consuming
        const transport = await router.createPlainTransport({
            listenIp: '127.0.0.1',
            rtcpMux: false,
            comedia: false
        });

        // 2. Pick a local port for FFmpeg to receive on
        const remoteRtpPort = getRandomPort();
        const remoteRtcpPort = remoteRtpPort + 1;

        // 3. Connect the transport
        await transport.connect({
            ip: '127.0.0.1',
            port: remoteRtpPort,
            rtcpPort: remoteRtcpPort
        });

        // 4. Consume the producer
        const consumer = await transport.consume({
            producerId,
            rtpCapabilities: router.rtpCapabilities,
            paused: false
        });

        // 5. Generate SDP for FFmpeg
        const sdp = this.createSdpText({
            ip: '127.0.0.1',
            port: remoteRtpPort,
            rtpParameters: consumer.rtpParameters,
            kind: consumer.kind
        });

        // 6. Spawn FFmpeg using fluent-ffmpeg
        const timestamp = Date.now();
        const filename = `recording_${producerId}_${timestamp}.mp4`;
        const filepath = path.join(__dirname, '../../storage', filename);

        // Convert SDP string to stream for fluent-ffmpeg input if needed, 
        // but fluent-ffmpeg handles streams well. 
        // Alternatively, write SDP to file for reliability (like snapshot).
        // Let's use input stream from string.
        const { Readable } = require('stream');
        const sdpStream = Readable.from([sdp]);

        const command = ffmpeg(sdpStream)
            .inputOptions([
                '-protocol_whitelist', 'file,udp,rtp,crypto'
            ])
            .outputOptions([
                '-c:v', 'libx264',
                '-preset', 'ultrafast',
                '-y'
            ])
            .output(filepath)
            .on('start', (cmdLine) => {
                console.log('Spawned FFmpeg recording: ' + cmdLine);
            })
            .on('error', (err) => {
                console.error('FFmpeg recording error:', err);
                this.cleanup(producerId);
            })
            .on('end', () => {
                console.log('FFmpeg recording finished');
                this.cleanup(producerId);
            });

        command.run();

        this.processes.set(producerId, {
            command,
            transport,
            consumer
        });
    }

    async startSnapshot(router, producerId) {
        if (this.snapshotProcesses.has(producerId)) return;

        console.log(`[SNAPSHOT] Starting snapshots for producer ${producerId}`);

        try {
            // 1. Create PlainTransport
            const transport = await router.createPlainTransport({
                listenIp: '127.0.0.1',
                rtcpMux: false,
                comedia: false
            });
            console.log(`[SNAPSHOT] Transport created: ${transport.id}`);

            // 2. Ports
            const remoteRtpPort = getRandomPort();
            const remoteRtcpPort = remoteRtpPort + 1;

            // 3. Connect
            await transport.connect({
                ip: '127.0.0.1',
                port: remoteRtpPort,
                rtcpPort: remoteRtcpPort
            });
            console.log(`[SNAPSHOT] Transport connected to ${remoteRtpPort}`);

            // 4. Consume
            const consumer = await transport.consume({
                producerId,
                rtpCapabilities: router.rtpCapabilities,
                paused: false
            });
            console.log(`[SNAPSHOT] Consumer created: ${consumer.id}`);

            // 5. SDP
            const sdp = this.createSdpText({
                ip: '127.0.0.1',
                port: remoteRtpPort,
                rtpParameters: consumer.rtpParameters,
                kind: consumer.kind
            });

            // 6. Spawn FFmpeg for Snapshots
            const storageDir = path.join(__dirname, '../../storage');
            if (!fs.existsSync(storageDir)) {
                fs.mkdirSync(storageDir, { recursive: true });
            }

            const filePattern = path.join(storageDir, 'snapshot_%Y%m%d_%H%M%S.jpg').replace(/\\/g, '/');
            const sdpPath = path.join(storageDir, `sdp_${producerId}.sdp`).replace(/\\/g, '/');
            fs.writeFileSync(sdpPath, sdp);
            console.log(`[SNAPSHOT] SDP written to ${sdpPath}`);

            const command = ffmpeg(sdpPath)
                .inputOptions([
                    '-protocol_whitelist', 'file,udp,rtp,crypto'
                ])
                .outputOptions([
                    '-vf', 'fps=1/10', // 1 frame every 10 seconds
                    '-strftime', '1',
                    '-f', 'image2',
                    '-y'
                ])
                .output(filePattern)
                .on('start', (cmdLine) => {
                    console.log('[SNAPSHOT] Spawned FFmpeg: ' + cmdLine);
                })
                .on('error', (err) => {
                    console.error('[SNAPSHOT] FFmpeg error:', err);
                    this.cleanupSnapshot(producerId);
                })
                .on('end', () => {
                    console.log('[SNAPSHOT] FFmpeg finished');
                    this.cleanupSnapshot(producerId);
                });

            command.run();

            this.snapshotProcesses.set(producerId, {
                command,
                transport,
                consumer,
                sdpPath
            });
        } catch (err) {
            console.error('[SNAPSHOT] Failed to start snapshots:', err);
        }
    }

    stop(producerId) {
        const record = this.processes.get(producerId);
        if (record) {
            console.log(`Stopping recording for ${producerId}`);
            if (record.command) record.command.kill('SIGINT');
            this.cleanup(producerId);
        }
    }

    stopSnapshot(producerId) {
        const record = this.snapshotProcesses.get(producerId);
        if (record) {
            console.log(`Stopping snapshots for ${producerId}`);
            if (record.command) record.command.kill('SIGINT');
            this.cleanupSnapshot(producerId);
        }
    }

    cleanup(producerId) {
        const record = this.processes.get(producerId);
        if (record) {
            try { record.consumer.close(); } catch (e) { }
            try { record.transport.close(); } catch (e) { }
            this.processes.delete(producerId);
        }
    }

    cleanupSnapshot(producerId) {
        const record = this.snapshotProcesses.get(producerId);
        if (record) {
            try { record.consumer.close(); } catch (e) { }
            try { record.transport.close(); } catch (e) { }
            try { if (record.sdpPath && fs.existsSync(record.sdpPath)) fs.unlinkSync(record.sdpPath); } catch (e) { }
            this.snapshotProcesses.delete(producerId);
        }
    }

    // Helper to generate minimal SDP for FFmpeg
    createSdpText({ ip, port, rtpParameters, kind }) {
        const { codecs, encodings } = rtpParameters;
        const codec = codecs[0];

        return `v=0
o=- 0 0 IN IP4 ${ip}
s=Mediasoup Recording
c=IN IP4 ${ip}
t=0 0
m=${kind} ${port} RTP/AVP ${codec.payloadType}
a=rtpmap:${codec.payloadType} ${codec.mimeType.split('/')[1]}/${codec.clockRate}${codec.channels ? '/' + codec.channels : ''}
${codec.parameters && codec.parameters['sprop-parameter-sets'] ? `a=fmtp:${codec.payloadType} sprop-parameter-sets=${codec.parameters['sprop-parameter-sets']}` : ''}
`;
    }
}

module.exports = new RecordingService();
