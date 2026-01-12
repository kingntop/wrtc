const { Server } = require('socket.io');
const mediasoupService = require('./mediasoup.service');

class SocketService {
    constructor(httpServer) {
        this.io = new Server(httpServer, {
            cors: {
                origin: '*', // Allow all for dev
                methods: ['GET', 'POST']
            }
        });

        this.io.on('connection', (socket) => {
            console.log('Client connected:', socket.id);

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
            });
        });
    }
}

module.exports = SocketService;
