const mediasoup = require('mediasoup');
const config = require('../config/mediasoup.config');
const recordingService = require('./recording.service');

class MediasoupService {
    constructor() {
        this.worker = null;
        this.router = null;
        this.transports = new Map(); // transportId -> transport
        this.producers = new Map(); // producerId -> producer
        this.consumers = new Map(); // consumerId -> consumer
    }

    async init() {
        try {
            this.worker = await mediasoup.createWorker(config.worker);

            this.worker.on('died', () => {
                console.error('mediasoup worker died, exiting in 2 seconds... [pid:%d]', this.worker.pid);
                setTimeout(() => process.exit(1), 2000);
            });

            this.router = await this.worker.createRouter({ mediaCodecs: config.router.mediaCodecs });
            console.log('Mediasoup Worker and Router created');
        } catch (error) {
            console.error('Failed to create Mediasoup Worker:', error);
        }
    }

    getRouterRtpCapabilities() {
        return this.router.rtpCapabilities;
    }

    getProducers() {
        return Array.from(this.producers.keys());
    }

    async createWebRtcTransport() {
        const { maxIncomingBitrate, initialAvailableOutgoingBitrate, listenIps } = config.webRtcTransport;
        const transport = await this.router.createWebRtcTransport({
            listenIps,
            enableUdp: true,
            enableTcp: true,
            preferUdp: true,
            initialAvailableOutgoingBitrate,
        });

        if (maxIncomingBitrate) {
            try {
                await transport.setMaxIncomingBitrate(maxIncomingBitrate);
            } catch (error) { }
        }

        this.transports.set(transport.id, transport);

        transport.on('dtlsstatechange', (dtlsState) => {
            if (dtlsState === 'closed') {
                transport.close();
            }
        });

        transport.on('@close', () => {
            console.log('Transport closed', transport.id);
            this.transports.delete(transport.id);
        });

        return {
            id: transport.id,
            iceParameters: transport.iceParameters,
            iceCandidates: transport.iceCandidates,
            dtlsParameters: transport.dtlsParameters,
        };
    }

    async connectTransport({ transportId, dtlsParameters }) {
        const transport = this.transports.get(transportId);
        if (!transport) throw new Error(`Transport not found: ${transportId}`);

        await transport.connect({ dtlsParameters });
    }

    async produce({ transportId, kind, rtpParameters }) {
        const transport = this.transports.get(transportId);
        if (!transport) throw new Error(`Transport not found: ${transportId}`);

        const producer = await transport.produce({ kind, rtpParameters });

        this.producers.set(producer.id, producer);

        // Auto-recording removed. Use startRecording() manually.
        // Auto-start snapshot for video
        if (kind === 'video') {
            recordingService.startSnapshot(this.router, producer.id).catch(err => {
                console.error('Error starting snapshot:', err);
            });
        }

        producer.on('transportclose', () => {
            producer.close();
        });

        producer.on('close', () => {
            console.log('Producer closed', producer.id);
            // Auto-stop removed. It will be stopped by cleanup or manual call
            this.stopRecording(producer.id);
            this.stopSnapshot(producer.id);
            this.producers.delete(producer.id);
        });

        return { id: producer.id };
    }

    async consume({ transportId, producerId, rtpCapabilities }) {
        const transport = this.transports.get(transportId);
        if (!transport) throw new Error(`Transport not found: ${transportId}`);

        const router = this.router;
        if (!router.canConsume({ producerId, rtpCapabilities })) {
            throw new Error('Cannot consume');
        }

        const consumer = await transport.consume({
            producerId,
            rtpCapabilities,
            paused: true, // Consumer starts paused
        });

        this.consumers.set(consumer.id, consumer);

        consumer.on('transportclose', () => {
            consumer.close();
        });

        consumer.on('producerclose', () => {
            consumer.close();
        });

        consumer.on('close', () => {
            this.consumers.delete(consumer.id);
        });

        return {
            id: consumer.id,
            producerId,
            kind: consumer.kind,
            rtpParameters: consumer.rtpParameters,
            type: consumer.type,
            producerPaused: consumer.producerPaused,
        };
    }

    async resumeConsumer(consumerId) {
        const consumer = this.consumers.get(consumerId);
        if (!consumer) throw new Error('Consumer not found');
        await consumer.resume();
    }

    async startRecording(producerId) {
        const producer = this.producers.get(producerId);
        if (!producer) throw new Error(`Producer not found: ${producerId}`);

        if (producer.kind !== 'video') {
            throw new Error('Recording only supported for video');
        }

        await recordingService.start(this.router, producer.id, producer.rtpParameters);
    }

    async getTransportStats(transportId) {
        const transport = this.transports.get(transportId);
        if (!transport) return null;
        try {
            return await transport.getStats();
        } catch (error) {
            return null;
        }
    }

    async getProducerStats(producerId) {
        const producer = this.producers.get(producerId);
        if (!producer) return null;
        try {
            return await producer.getStats();
        } catch (error) {
            return null;
        }
    }

    async stopRecording(producerId) {
        recordingService.stop(producerId);
    }

    async stopSnapshot(producerId) {
        recordingService.stopSnapshot(producerId);
    }
}

module.exports = new MediasoupService();
