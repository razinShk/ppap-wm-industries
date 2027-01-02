"""
WM Industries — Factory CCTV RTSP + Ultralytics YOLO Bridge Server
------------------------------------------------------------------
Connects to any factory NVR/DVR/IP camera over RTSP (Hikvision, CP Plus, Dahua, Uniview, ONVIF),
streams MJPEG to the web browser at /stream, and broadcasts real-time YOLO detections over WebSocket
at /ws/detect.

Usage:
  pip install -r requirements.txt
  python3 server.py
"""

import asyncio
import os
import threading
import time
from typing import Dict, Optional

import cv2
import numpy as np
import uvicorn
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from ultralytics import YOLO

MODEL_PATH = os.environ.get("YOLO_MODEL", "yolov8n.pt")
PORT = int(os.environ.get("PORT", "8765"))

app = FastAPI(title="WM Factory CCTV YOLO Bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

print(f"[Bridge] Loading Ultralytics YOLO model: {MODEL_PATH} ...")
yolo_model = YOLO(MODEL_PATH)
print("[Bridge] YOLO model ready.")


class CameraStreamWorker:
    """Background OpenCV RTSP reader that keeps only the latest frame (low latency)."""

    def __init__(self, rtsp_url: str):
        self.rtsp_url = rtsp_url
        self.lock = threading.Lock()
        self.latest_frame: Optional[np.ndarray] = None
        self.last_access = time.time()
        self.running = True
        self.thread = threading.Thread(target=self._capture_loop, daemon=True)
        self.thread.start()

    def _capture_loop(self):
        os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp"
        cap = cv2.VideoCapture(self.rtsp_url, cv2.CAP_FFMPEG)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

        while self.running:
            if time.time() - self.last_access > 60:
                break
            ok, frame = cap.read()
            if not ok or frame is None:
                time.sleep(1.0)
                cap.release()
                cap = cv2.VideoCapture(self.rtsp_url, cv2.CAP_FFMPEG)
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                continue
            with self.lock:
                self.latest_frame = frame
        cap.release()
        self.running = False

    def get_frame(self) -> Optional[np.ndarray]:
        self.last_access = time.time()
        with self.lock:
            return None if self.latest_frame is None else self.latest_frame.copy()


workers: Dict[str, CameraStreamWorker] = {}
workers_lock = threading.Lock()


def get_worker(rtsp_url: str) -> CameraStreamWorker:
    with workers_lock:
        w = workers.get(rtsp_url)
        if w is None or not w.running:
            w = CameraStreamWorker(rtsp_url)
            workers[rtsp_url] = w
        return w


@app.get("/health")
def health():
    active = sum(1 for w in workers.values() if w.running)
    return {"ok": True, "model": MODEL_PATH, "active_cameras": active}


@app.get("/stream")
def mjpeg_stream(rtsp: str = Query(..., description="RTSP camera URL")):
    worker = get_worker(rtsp)

    def generate():
        while True:
            frame = worker.get_frame()
            if frame is None:
                time.sleep(0.05)
                continue
            h, w = frame.shape[:2]
            if w > 960:
                scale = 960 / w
                frame = cv2.resize(frame, (960, int(h * scale)))
            ok, jpg = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 78])
            if not ok:
                continue
            yield (
                b"--frame\r\n"
                b"Content-Type: image/jpeg\r\n\r\n" + jpg.tobytes() + b"\r\n"
            )
            time.sleep(0.06)

    return StreamingResponse(
        generate(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.websocket("/ws/detect")
async def ws_detect(
    websocket: WebSocket,
    rtsp: str = Query(...),
    conf: float = Query(0.35),
    cam_id: str = Query("cam"),
):
    await websocket.accept()
    worker = get_worker(rtsp)
    try:
        while True:
            frame = worker.get_frame()
            if frame is None:
                await asyncio.sleep(0.1)
                continue

            t0 = time.perf_counter()
            results = yolo_model.predict(frame, conf=conf, verbose=False)[0]
            inf_ms = int((time.perf_counter() - t0) * 1000)
            h, w = frame.shape[:2]

            detections = []
            if results.boxes is not None:
                for idx, box in enumerate(results.boxes):
                    x1, y1, x2, y2 = box.xyxy[0].tolist()
                    cls_id = int(box.cls[0].item())
                    score = float(box.conf[0].item())
                    label = yolo_model.names.get(cls_id, f"class_{cls_id}")
                    detections.append(
                        {
                            "id": f"{cam_id}_{idx}_{cls_id}",
                            "classId": cls_id,
                            "label": label,
                            "confidence": round(score, 3),
                            "x": round(max(0.0, x1 / w), 4),
                            "y": round(max(0.0, y1 / h), 4),
                            "w": round(max(0.005, (x2 - x1) / w), 4),
                            "h": round(max(0.005, (y2 - y1) / h), 4),
                        }
                    )

            await websocket.send_json(
                {
                    "camera_id": cam_id,
                    "inference_ms": inf_ms,
                    "fps": min(30, int(1000 / max(inf_ms, 50))),
                    "detections": detections,
                }
            )
            await asyncio.sleep(0.25)
    except WebSocketDisconnect:
        pass


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=PORT)
