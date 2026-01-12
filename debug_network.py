import asyncio
import logging
from aiortc import RTCPeerConnection, RTCSessionDescription, VideoStreamTrack
from aiortc.contrib.media import MediaPlayer

# Configure Logging
logging.basicConfig(level=logging.DEBUG)
logger = logging.getLogger("debug_network")


async def run_answer(pc, signaling):
    while True:
        obj = await signaling.get()
        if isinstance(obj, RTCSessionDescription):
            await pc.setRemoteDescription(obj)
            if obj.type == "offer":
                await pc.setLocalDescription(await pc.createOffer())
                await signaling.put(pc.localDescription)
            elif obj.type == "answer":
                # client shouldn't really get answer this way in this simple loopback but ok
                pass


async def run_offer(pc, signaling):
    await pc.setLocalDescription(await pc.createOffer())
    await signaling.put(pc.localDescription)

    obj = await signaling.get()
    if isinstance(obj, RTCSessionDescription):
        await pc.setRemoteDescription(obj)


async def test_full_connection():
    print("Starting Full ICE Connection Test (Loopback)...")
    try:
        pc1 = RTCPeerConnection()
        pc2 = RTCPeerConnection()

        # Mock Signaling
        queue1 = asyncio.Queue()
        queue2 = asyncio.Queue()

        # Connect signaling
        # pc1 sends to queue1, pc2 reads from queue1
        # wait, simplified:

        # pc1 offer -> pc2
        pc1.createDataChannel("chat")

        offer = await pc1.createOffer()
        await pc1.setLocalDescription(offer)
        await pc2.setRemoteDescription(pc1.localDescription)

        answer = await pc2.createAnswer()
        await pc2.setLocalDescription(answer)
        await pc1.setRemoteDescription(pc2.localDescription)

        print("Signaling Complete. Waiting for ICE Connection...")

        # wait for state
        for _ in range(20):
            print(
                f"PC1: {pc1.iceConnectionState} | PC2: {pc2.iceConnectionState}")
            if pc1.iceConnectionState == "connected" or pc1.iceConnectionState == "completed":
                print("SUCCESS: PC1 Connected")
                break
            await asyncio.sleep(1)

        print("Test Finished")
        await pc1.close()
        await pc2.close()

    except Exception as e:
        print(f"CRASHED: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    loop = asyncio.get_event_loop()
    loop.run_until_complete(test_full_connection())
