# WM Industries — Factory CCTV RTSP + YOLO Bridge

Connects factory RTSP cameras (Hikvision, CP Plus, Dahua, Uniview, ONVIF) to the `ppap-app` **CCTV & YOLO Vision** page.

## Quick Start (on a PC/Mac on the same LAN as your NVR/CCTV)

```bash
cd ppap-tools/cctv-yolo-bridge
pip install -r requirements.txt
python3 server.py
```

By default, it runs on `http://localhost:8765` using Ultralytics `yolov8n.pt`.
To use a custom trained model (e.g. helmet/PPE/spindle detection):

```bash
YOLO_MODEL=/path/to/custom_best.pt python3 server.py
```
