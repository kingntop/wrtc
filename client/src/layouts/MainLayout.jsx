import React from 'react';
import { Bell, User, LayoutGrid, FileText, Settings, Video } from 'lucide-react';

const MainLayout = ({ children }) => {
    return (
        <div className="min-h-screen bg-dashboard-bg text-white font-sans flex flex-col">
            {/* Header */}
            <header className="h-16 border-b border-gray-800 flex items-center justify-between px-6 bg-card-bg">
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 bg-accent-blue rounded-md flex items-center justify-center">
                        <LayoutGrid size={20} />
                    </div>
                    <div>
                        <h1 className="text-lg font-bold tracking-wide">DataHub</h1>
                        <p className="text-xs text-gray-400 tracking-wider">ROBOT MONITORING SYSTEM</p>
                    </div>
                </div>

                <nav className="flex items-center gap-8">
                    <a href="#" className="flex items-center gap-2 text-sm text-accent-blue border-b-2 border-accent-blue pb-0.5 font-medium">
                        <LayoutGrid size={16} /> 멀티 뷰 (Multi-View)
                    </a>
                    <a href="#" className="flex items-center gap-2 text-sm text-gray-400 hover:text-white transition-colors">
                        <FileText size={16} /> 싱글 뷰 (Single-View)
                    </a>
                </nav>

                <div className="flex items-center gap-6">
                    <div className="text-right">
                        <div className="text-xs text-accent-blue font-bold">LIVE CONNECTED</div>
                        <div className="text-[10px] text-gray-500">2023-10-27 14:30:05</div>
                    </div>
                    <button className="p-2 bg-gray-700 rounded-full hover:bg-gray-600">
                        <Bell size={18} />
                    </button>
                    <div className="w-8 h-8 bg-gray-300 rounded-full flex items-center justify-center text-gray-800">
                        <User size={20} />
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <main className="flex-1 p-4 overflow-hidden">
                {children}
            </main>

            {/* Footer / Status Bar */}
            <footer className="h-12 border-t border-gray-800 bg-card-bg flex items-center justify-between px-6 text-xs">
                <div className="flex items-center gap-8">
                    <div className="flex items-center gap-2">
                        <div className="w-3 h-3 bg-accent-blue rounded-full animate-pulse"></div>
                        <span className="font-medium text-white">시스템 정상</span>
                    </div>
                    <div className="flex flex-col">
                        <span className="text-gray-500">CPU LOAD</span>
                        <span className="text-white font-bold">24%</span>
                    </div>
                    <div className="flex flex-col">
                        <span className="text-gray-500">NETWORK</span>
                        <span className="text-white font-bold">128 Mbps</span>
                    </div>
                </div>

                <div className="flex items-center gap-4">
                    <button className="flex items-center gap-2 px-4 py-1.5 bg-gray-700 rounded hover:bg-gray-600 transition text-white">
                        <Settings size={14} /> 하드웨어 제어
                    </button>
                    <button className="flex items-center gap-2 px-4 py-1.5 bg-accent-blue rounded hover:bg-blue-600 transition text-white font-medium">
                        <Video size={14} /> 일괄 녹화 시작
                    </button>
                </div>
            </footer>
        </div>
    );
};

export default MainLayout;
