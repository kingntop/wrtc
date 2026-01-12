import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Camera, Maximize, Signal, MoreHorizontal } from 'lucide-react';
import MainLayout from '../layouts/MainLayout';
import webrtcService from '../services/webrtc';

const Robotcard = ({ id, label, purpose, isLive, signalLost, videoRef, onConnect, isConnected }) => {
    return (
        <div className="bg-card-bg rounded-lg overflow-hidden border border-gray-800 flex flex-col h-full relative group">
            {/* Header */}
            <div className="h-8 flex items-center justify-between px-3 bg-gray-900/50">
                <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full ${signalLost ? 'bg-gray-500' : 'bg-status-red'}`}></div>
                    <span className="text-xs font-bold text-gray-200">{id}</span>
                    <span className="text-[10px] text-gray-500 uppercase tracking-wider">({purpose})</span>
                </div>
                <div className={`px-1.5 py-0.5 text-[9px] rounded font-bold ${signalLost ? 'bg-gray-700 text-gray-400' : 'bg-green-900/80 text-status-green'}`}>
                    {signalLost ? 'SIGNAL LOST' : (isLive ? '4K LIVE' : 'HD LIVE')}
                </div>
            </div>

            {/* Video Content */}
            <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden">
                {signalLost ? (
                    <div className="flex flex-col items-center gap-2 text-gray-600">
                        <Signal size={48} className="opacity-20" />
                        <span className="text-xs tracking-widest opacity-40">NO SIGNAL DETECTED</span>
                    </div>
                ) : (
                    <>
                        {/* Video Element */}
                        <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover"
                            style={{ transform: 'scaleX(-1)' }} // Mirror effect for webcam
                        />

                        {!isConnected && (
                            <button
                                onClick={onConnect}
                                className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 hover:bg-black/40 transition group-hover:opacity-100"
                            >
                                <div className="px-4 py-2 bg-accent-blue rounded-full text-sm font-bold shadow-lg hover:scale-105 transition transform">
                                    Connect Camera
                                </div>
                            </button>
                        )}

                        {/* Overlays */}
                        <div className="absolute bottom-4 right-4 flex items-center gap-2">
                            <button className="p-1.5 rounded bg-black/60 text-white/80 hover:bg-black/80 hover:text-white backdrop-blur-sm transition">
                                <MicOff size={14} />
                            </button>
                            <button className="p-1.5 rounded bg-accent-blue text-white shadow-lg hover:bg-blue-600 transition">
                                <div className="w-2 h-2 bg-white rounded-full"></div>
                            </button>
                            <button className="p-1.5 rounded bg-black/60 text-white/80 hover:bg-black/80 hover:text-white backdrop-blur-sm transition">
                                <Maximize size={14} />
                            </button>
                        </div>
                    </>
                )}
            </div>

            {/* Footer Info */}
            <div className="h-14 bg-gray-800/20 flex px-4 py-2 justify-between border-t border-gray-800">
                <div className="flex flex-col justify-center">
                    <span className="text-[10px] text-gray-500 uppercase">장착 위치 (LOCATION)</span>
                    <span className="text-sm font-bold text-gray-200">{label}</span>
                </div>
                <div className="flex flex-col justify-center text-right">
                    <span className="text-[10px] text-gray-500 uppercase">모니터링 목적 (PURPOSE)</span>
                    <span className="text-sm font-bold text-gray-200">{purpose}</span>
                </div>
            </div>
        </div>
    );
};

const Dashboard = () => {
    const videoRefs = useRef([]);
    const [connected, setConnected] = useState([false, false, false, false]);

    useEffect(() => {
        // Initialize WebRTC
        webrtcService.joinRoom().catch(err => console.error("WebRTC Init Failed:", err));
    }, []);

    const connectCamera = async (index) => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });

            // Local Display
            if (videoRefs.current[index]) {
                videoRefs.current[index].srcObject = stream;
                const newConnected = [...connected];
                newConnected[index] = true;
                setConnected(newConnected);
            }

            // WebRTC Publish
            const track = stream.getVideoTracks()[0];
            try {
                await webrtcService.publish(track);
                console.log('Stream published via Mediasoup');
            } catch (error) {
                console.error('Publish error', error);
            }

        } catch (err) {
            console.error("Camera connection/publishing failed:", err);
            alert("Failed to access camera. Please check permissions.");
        }
    };

    return (
        <MainLayout>
            <div className="grid grid-cols-2 gap-4 h-full">
                <Robotcard
                    id="ROBOT-01"
                    label="Front Arm (전면 암)"
                    purpose="Quality Inspection (품질 검사)"
                    isLive={true}
                    videoRef={el => videoRefs.current[0] = el}
                    onConnect={() => connectCamera(0)}
                    isConnected={connected[0]}
                />
                <Robotcard
                    id="ROBOT-02"
                    label="Base Unit (베이스 하단)"
                    purpose="Obstacle Detection (장애물 감지)"
                    isLive={true}
                    videoRef={el => videoRefs.current[1] = el}
                    onConnect={() => connectCamera(1)}
                    isConnected={connected[1]}
                />
                <Robotcard
                    id="ROBOT-03"
                    label="Left Joint (좌측 관절)"
                    purpose="Wear Analysis (마모 상태 분석)"
                    isLive={true}
                    videoRef={el => videoRefs.current[2] = el}
                    onConnect={() => connectCamera(2)}
                    isConnected={connected[2]}
                />
                <Robotcard
                    id="ROBOT-04"
                    label="Rear Chassis (후면 본체)"
                    purpose="Surround Awareness (후방 모니터링)"
                    signalLost={true}
                />
            </div>
        </MainLayout>
    );
};

export default Dashboard;
