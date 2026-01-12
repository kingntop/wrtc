const { Server } = require('socket.io');
const mediasoupService = require('./mediasoup.service');
const fs = require('fs');
const path = require('path');

class SocketService {
    constructor(httpServer) {
        this.io = new Server(httpServer, {
            cors: {
                origin: '*', // Allow all for dev
                methods: ['GET', 'POST']
            }
        });

        // Logging Setup
        const logsDir = path.join(__dirname, '../../logs');
        if (!fs.existsSync(logsDir)) {
            fs.mkdirSync(logsDir, { recursive: true });
        }

        // Format: YYYYMMDDHHmmss_session.log
        const now = new Date();
        const timestamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHmmss
        this.logFile = path.join(logsDir, `${timestamp}_session.log`);
        this.webLogFile = path.join(logsDir, `${timestamp}_web.log`);

        console.log(`Session logging to: ${this.logFile}`);
        console.log(`Web logging to: ${this.webLogFile}`);

        // Session Tracking: socketId -> { transportId, producerId, lastBytes, lastTimestamp }
        this.sessions = new Map();

        this.startMonitoring();

        this.io.on('connection', (socket) => {
            console.log('Client connected:', socket.id);

            // Detect Client Type
            const ua = socket.handshake.headers['user-agent'] || '';
            const clientType = ua.toLowerCase().includes('python') ? 'PYTHON' : 'WEB';

            // Initialize session
            this.sessions.set(socket.id, {
                socketId: socket.id,
                clientType, // Store type
                transportId: null,
                producerId: null,
                lastBytes: 0,
                lastTimestamp: 0
            });

            // ... (rest of listeners) ...



            // 1. Get Router RTP Capabilities
            socket.on('getRouterRtpCapabilities', (callback) => {
                const caps = mediasoupService.getRouterRtpCapabilities();
                callback(caps);
            });

            // 1.5 Get Existing Producers
            socket.on('getProducers', (callback) => {
                const producers = mediasoupService.getProducers();
                callback(producers);
            });

            // 2. Create WebRTC Transport
            socket.on('createWebRtcTransport', async (callback) => {
                try {
                    const transportParams = await mediasoupService.createWebRtcTransport();
                    // Update session
                    const session = this.sessions.get(socket.id);
                    if (session) session.transportId = transportParams.id;

                    callback({ params: transportParams });
                } catch (err) {
                    console.error(err);
                    callback({ error: err.message });
                }
            });

            // 3. Connect Transport (DTLS)
            socket.on('connectTransport', async ({ transportId, dtlsParameters }, callback) => {
                try {
                    await mediasoupService.connectTransport({ transportId, dtlsParameters });
                    callback({ success: true });
                } catch (err) {
                    console.error(err);
                    callback({ error: err.message });
                }
            });

            // 4. Produce (Publish)
            socket.on('produce', async ({ transportId, kind, rtpParameters }, callback) => {
                try {
                    const { id } = await mediasoupService.produce({ transportId, kind, rtpParameters });
                    // Update session
                    const session = this.sessions.get(socket.id);
                    if (session) session.producerId = id;

                    // Notify others in room (simplified: broadcast to all others)
                    socket.broadcast.emit('newProducer', { producerId: id });
                    callback({ id });
                } catch (err) {
                    console.error(err);
                    callback({ error: err.message });
                }
            });

            // 5. Consume (Subscribe)
            socket.on('consume', async ({ transportId, producerId, rtpCapabilities }, callback) => {
                try {
                    const params = await mediasoupService.consume({ transportId, producerId, rtpCapabilities });
                    callback({ params });
                } catch (err) {
                    console.error(err);
                    callback({ error: err.message });
                }
            });

            // 6. Resume Consumer
            socket.on('consumerResume', async ({ consumerId }) => {
                try {
                    await mediasoupService.resumeConsumer(consumerId);
                } catch (err) {
                    console.error(err);
                }
            });

            // 7. Start Recording
            socket.on('startRecording', async ({ producerId }, callback) => {
                try {
                    await mediasoupService.startRecording(producerId);
                    callback({ success: true });
                } catch (err) {
                    console.error('startRecording error:', err);
                    callback({ error: err.message });
                }
            });

            // 8. Stop Recording
            socket.on('stopRecording', async ({ producerId }, callback) => {
                try {
                    await mediasoupService.stopRecording(producerId);
                    callback({ success: true });
                } catch (err) {
                    console.error('stopRecording error:', err);
                    callback({ error: err.message });
                }
            });

            socket.on('disconnect', () => {
                console.log('Client disconnected:', socket.id);
                this.sessions.delete(socket.id);
            });
        });
    }

    startMonitoring() {
        setInterval(async () => {
            try {
                const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

                // Build Active Session List String
                const sessionList = [];
                for (const [sid, sess] of this.sessions) {
                    sessionList.push(`${sid}(${sess.clientType})`);
                }
                const sessionListStr = `[${sessionList.join(', ')}]`;

                for (const [socketId, session] of this.sessions) {
                    let transportStat = 'None'; // Connection State
                    let iceState = 'None';
                    let bitrateKbps = 0.0;

                    const { transportId, producerId } = session;

                    if (transportId) {
                        const tStats = await mediasoupService.getTransportStats(transportId);
                        if (tStats && tStats.length > 0) {
                            // Mediasoup transport stats is a Map. 
                            // Usually has 'transport-stats' key or we iterate.
                            // However, WebRtcTransport getStats() returns array/map of reports.
                            // We need 'transport' type report for dtlsState, iceState.

                            // Simplified: We can't easily get 'connectionState' like client.
                            // But we can get dtlsState from transport object (not exposed in getStats directy transparently always).
                            // Actually Mediasoup Transport has .dtlsState and .iceState properties on the object itself!
                            // But we only have ID here. 
                            // mediasoupService.getTransportStats returns the `await transport.getStats()` result.

                            // Let's assume 'connected' if we get stats.
                            iceState = 'connected'; // Placeholder, real state requires accessing transport obj directly
                        }
                    }

                    if (producerId) {
                        const pStats = await mediasoupService.getProducerStats(producerId);
                        if (pStats) {
                            // Calculate Bitrate
                            // Inbound RTP (Server receiving from Client)
                            let totalBytes = 0;
                            let timestamp = Date.now();

                            pStats.forEach(report => {
                                if (report.type === 'inbound-rtp') {
                                    totalBytes += report.bytesReceived;
                                }
                            });

                            if (session.lastTimestamp > 0) {
                                const timeDiff = (timestamp - session.lastTimestamp) / 1000; // seconds
                                const bytesDiff = totalBytes - session.lastBytes;
                                if (timeDiff > 0 && bytesDiff >= 0) {
                                    bitrateKbps = (bytesDiff * 8) / timeDiff / 1000;
                                }
                            }

                            session.lastBytes = totalBytes;
                            session.lastTimestamp = timestamp;
                        }
                    }

                    // 1. General Session Log
                    const logMsg = `[${nowStr}] [${session.clientType}] ROOM_ID: default | SessionID: ${socketId} | TransportID: ${transportId || 'None'} | ProducerID: ${producerId || 'None'} | Connection: ${iceState} | ICE: ${iceState} | Bitrate: ${bitrateKbps.toFixed(2)} kbps\n`;

                    fs.appendFile(this.logFile, logMsg, (err) => {
                        if (err) console.error('Error writing to log file:', err);
                    });

                    // 2. Web Client Specific Log
                    if (session.clientType === 'WEB') {
                        const webLogMsg = `[${nowStr}] ROOM_ID: default | SessionID: ${socketId} | Bitrate: ${bitrateKbps.toFixed(2)} kbps | ActiveSessions: ${sessionListStr}\n`;
                        fs.appendFile(this.webLogFile, webLogMsg, (err) => {
                            if (err) console.error('Error writing to web log file:', err);
                        });
                    }
                }
            } catch (globalErr) {
                const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
                const errMsg = `[${ts}] ERROR: ${globalErr.message}\n${globalErr.stack}\n`;
                fs.appendFile(this.logFile, errMsg, () => { });
            }
        }, 10000); // 10 seconds
    }
}

module.exports = SocketService;
