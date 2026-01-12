import { io } from 'socket.io-client';
import * as mediasoupClient from 'mediasoup-client';

class WebRTCService {
    constructor() {
        this.socket = null;
        this.device = null;
        this.sendTransport = null;
        this.recvTransport = null;
        this.producers = new Map();
        this.consumers = new Map();
    }

    // Initialize Socket connection
    connect() {
        this.socket = io('http://localhost:3000'); // Ensure this matches backend URL

        this.socket.on('connect', () => {
            console.log('Socket connected:', this.socket.id);
        });

        return new Promise(resolve => {
            this.socket.on('connect', () => {
                resolve();
            });
        });
    }

    // Join Room & Initialize Mediasoup Device
    async joinRoom() {
        await this.connect();

        // 1. Get Router Capabilities
        const routerRtpCapabilities = await new Promise((resolve) => {
            this.socket.emit('getRouterRtpCapabilities', (data) => resolve(data));
        });

        // 2. Load Device
        this.device = new mediasoupClient.Device();
        await this.device.load({ routerRtpCapabilities });
        console.log('Mediasoup Device loaded');

        // 3. Create Transports
        await this.createSendTransport();
        await this.createRecvTransport();
    }

    async createSendTransport() {
        const { params } = await new Promise((resolve) => {
            this.socket.emit('createWebRtcTransport', (response) => resolve(response));
        });

        if (params.error) throw new Error(params.error);

        this.sendTransport = this.device.createSendTransport(params);

        this.sendTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
            try {
                await new Promise((resolve) => {
                    this.socket.emit('connectTransport', {
                        transportId: this.sendTransport.id,
                        dtlsParameters,
                    }, resolve);
                });
                callback();
            } catch (err) {
                errback(err);
            }
        });

        this.sendTransport.on('produce', async ({ kind, rtpParameters, appData }, callback, errback) => {
            try {
                const { id } = await new Promise((resolve) => {
                    this.socket.emit('produce', {
                        transportId: this.sendTransport.id,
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

    async createRecvTransport() {
        const { params } = await new Promise((resolve) => {
            this.socket.emit('createWebRtcTransport', (response) => resolve(response));
        });

        this.recvTransport = this.device.createRecvTransport(params);

        this.recvTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
            try {
                await new Promise((resolve) => {
                    this.socket.emit('connectTransport', {
                        transportId: this.recvTransport.id,
                        dtlsParameters,
                    }, resolve);
                });
                callback();
            } catch (err) {
                errback(err);
            }
        });
    }

    // Publish Local Stream
    async publish(track) {
        if (!this.sendTransport) throw new Error('Send Transport not created');

        const producer = await this.sendTransport.produce({ track });
        this.producers.set(producer.id, producer);
        return producer;
    }

    // Subscribe to Remote Producer
    async subscribe(remoteProducerId) {
        if (!this.device) throw new Error('Device not loaded');

        const { params } = await new Promise((resolve) => {
            this.socket.emit('consume', {
                transportId: this.recvTransport.id,
                producerId: remoteProducerId,
                rtpCapabilities: this.device.rtpCapabilities
            }, resolve);
        });

        const consumer = await this.recvTransport.consume({
            id: params.id,
            producerId: params.producerId,
            kind: params.kind,
            rtpParameters: params.rtpParameters,
        });

        // Resume consumer on server
        this.socket.emit('consumerResume', { consumerId: consumer.id });

        this.consumers.set(consumer.id, consumer);
        return consumer;
    }
}

export default new WebRTCService();
