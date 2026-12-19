FROM python:3.11-slim

WORKDIR /app

# Ngăn python tạo file .pyc và bật unbuffered output
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# Thư viện hệ thống tối thiểu cho OpenCV headless & MediaPipe trên Linux
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libegl1 \
    libgles2 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./

# Cài đặt thư viện Python (tất cả đều có pre-built binary wheels trên PyPI)
RUN pip install --no-cache-dir --default-timeout=100 -r requirements.txt

# Tải sẵn mô hình MediaPipe Holistic Landmarker (13.6MB) vào image để trích xuất .npy nhanh chóng
RUN mkdir -p /app/models/mediapipe && python -c "\
import urllib.request; \
url = 'https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/latest/holistic_landmarker.task'; \
urllib.request.urlretrieve(url, '/app/models/mediapipe/holistic_landmarker.task'); \
print('Downloaded holistic_landmarker.task successfully')"

COPY . .

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
