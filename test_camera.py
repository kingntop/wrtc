import cv2


def test_cameras():
    for i in range(5):
        cap = cv2.VideoCapture(i, cv2.CAP_DSHOW)
        if cap.isOpened():
            ret, frame = cap.read()
            print(f"Camera {i}: Opened successfully. Read: {ret}")
            if ret:
                print(f"  Resolution: {frame.shape[1]}x{frame.shape[0]}")
            cap.release()
        else:
            print(f"Camera {i}: Could not open.")


if __name__ == "__main__":
    test_cameras()
