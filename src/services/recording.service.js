const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

// Utility to find a free port (simplified for demo, better to use portfinder)
const getRandomPort = () => Math.floor(Math.random() * (29999 - 20000) + 20000);

class RecordingService extends EventEmitter {
    constructor() {
        super();
        this.processes = new Map(); // producerId -> { process, transport, localPort, remotePort }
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
            rtcpMux: false, // FFmpeg usually prefers separate ports or specific config for mux, keeping it simple: separate might be easier or false means rtp/rtcp on different ports?
            // Actually, for FFmpeg SDP input, typically muxing is fine if SDP says so.
            // Let's use false to be safe and explicit, or true if we trust the SDP generation.
            // Mediasoup PlainTransport defaults: rtcpMux: true if not specified? No, defaults to false mostly.
            comedia: false // We will connect it explicitly
        });

        // 2. Pick a local port for FFmpeg to receive on
        const remoteRtpPort = getRandomPort();
        const remoteRtcpPort = remoteRtpPort + 1; // Assuming RTCP is next port if not muxed

        // 3. Connect the transport
        await transport.connect({
            ip: '127.0.0.1',
            port: remoteRtpPort,
            rtcpPort: remoteRtcpPort
        });

        // 4. Consume the producer
        const consumer = await transport.consume({
            producerId,
            rtpCapabilities: router.rtpCapabilities, // Consume with router's full caps
            paused: false
        });

        // 5. Generate SDP for FFmpeg
        const sdp = this.createSdpText({
            ip: '127.0.0.1',
            port: remoteRtpPort,
            rtpParameters: consumer.rtpParameters,
            kind: consumer.kind
        });

        // 6. Spawn FFmpeg
        const timestamp = Date.now();
        const filename = `recording_${producerId}_${timestamp}.mp4`;
        const filepath = path.join(__dirname, '../../storage', filename);

        // FFmpeg args
        // -protocol_whitelist file,udp,rtp,crypto: allow these protocols
        // -i -: read SDP from stdin
        // -c:v libx264: encode to H.264
        // -preset ultrafast: fast encoding
        // -y: overwrite
        const args = [
            '-protocol_whitelist', 'file,udp,rtp,crypto',
            '-i', '-',
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-y',
            filepath
        ];

        console.log(`Spawning FFmpeg: ffmpeg ${args.join(' ')}`);

        const ffmpeg = spawn('ffmpeg', args);

        if (ffmpeg.stdin) {
            ffmpeg.stdin.write(sdp);
            ffmpeg.stdin.end();
        }

        ffmpeg.stderr.on('data', (data) => {
            // console.log(`FFmpeg stderr: ${data}`); // Verbose
        });

        ffmpeg.on('close', (code) => {
            console.log(`FFmpeg exited with code ${code}`);
            this.cleanup(producerId);
        });

        ffmpeg.on('error', (err) => {
            console.error('Failed to spawn FFmpeg:', err);
            this.cleanup(producerId);
        });

        this.processes.set(producerId, {
            process: ffmpeg,
            transport,
            consumer
        });
    }

    stop(producerId) {
        const record = this.processes.get(producerId);
        if (record) {
            console.log(`Stopping recording for ${producerId}`);
            record.process.kill('SIGINT'); // Try graceful stop
            this.cleanup(producerId);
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
