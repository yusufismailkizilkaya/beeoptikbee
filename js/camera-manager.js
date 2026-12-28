/**
 * EvalBee Web - Camera Manager
 * Handles multi-camera fallback, timeouts, mobile Chrome/Safari video decoding,
 * black-frame detection, clean track release, and ImageCapture fallback.
 */
(function (global) {
  'use strict';

  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} zaman aşımına uğradı (${ms}ms)`)), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  class CameraManager {
    constructor() {
      this.stream = null;
      this.videoEl = null;
      this.imageCapture = null;
      this.isRunning = false;
      this.onLog = () => {};
    }

    log(msg) {
      const ts = new Date().toLocaleTimeString('tr-TR');
      this.onLog(`[${ts}] ${msg}`);
    }

    async listDevices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices.filter((d) => d.kind === 'videoinput');
      } catch (err) {
        this.log(`Cihaz listeleme hatası: ${err.message}`);
        return [];
      }
    }

    _cleanupStream() {
      this.isRunning = false;
      this.imageCapture = null;
      if (this.stream) {
        try {
          this.stream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        this.stream = null;
      }
      if (this.videoEl) {
        try {
          this.videoEl.pause();
          this.videoEl.srcObject = null;
          this.videoEl.removeAttribute('src');
          this.videoEl.load();
        } catch (_) {}
      }
    }

    async stopAsync(waitMs = 180) {
      const wasRunning = this.isRunning || Boolean(this.stream);
      this._cleanupStream();
      if (wasRunning) {
        this.log('Kamera akışı temizlendi.');
        await delay(waitMs);
      }
    }

    stop() {
      this._cleanupStream();
      this.log('Kamera durduruldu.');
    }

    async _acquireStreamWithFallback(deviceId) {
      const attempts = deviceId
        ? [
            { label: 'Seçili cihaz (1280x720)', constraints: { audio: false, video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } } },
            { label: 'Seçili cihaz (varsayılan)', constraints: { audio: false, video: { deviceId: { exact: deviceId } } } }
          ]
        : [
            { label: 'Arka kamera (exact environment 1280x720)', constraints: { audio: false, video: { facingMode: { exact: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } } },
            { label: 'Arka kamera (ideal environment 1280x720)', constraints: { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } } },
            { label: 'Arka kamera (basit environment)', constraints: { audio: false, video: { facingMode: 'environment' } } },
            { label: 'Varsayılan kamera (video: true)', constraints: { audio: false, video: true } }
          ];

      let lastErr = null;
      for (const attempt of attempts) {
        try {
          this.log(`Deneniyor: ${attempt.label}...`);
          const stream = await withTimeout(
            navigator.mediaDevices.getUserMedia(attempt.constraints),
            6000,
            attempt.label
          );
          return stream;
        } catch (err) {
          lastErr = err;
          this.log(`Başarısız (${attempt.label}): ${err.name || 'Error'} - ${err.message}`);
          // Permission denied won't succeed on fallback
          if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            throw new Error('Kamera izni reddedildi. Lütfen tarayıcı ayarlarından kamera izni verin.');
          }
        }
      }

      if (lastErr?.name === 'NotFoundError' || lastErr?.name === 'DevicesNotFoundError') {
        throw new Error('Cihazda kullanılabilir kamera bulunamadı.');
      }
      if (lastErr?.name === 'NotReadableError' || lastErr?.name === 'TrackStartError') {
        throw new Error('Kamera başka bir uygulama tarafından kullanılıyor veya kilitli.');
      }
      throw new Error(lastErr?.message || 'Kamera açılamadı.');
    }

    async _waitForFirstFrame(videoEl, timeoutMs = 4500) {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        return;
      }
      await withTimeout(
        new Promise((resolve, reject) => {
          const check = () => {
            if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0 && videoEl.readyState >= 2) {
              cleanup();
              resolve();
            }
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Video akışı çözümlenemedi.'));
          };
          const cleanup = () => {
            videoEl.removeEventListener('loadeddata', check);
            videoEl.removeEventListener('canplay', check);
            videoEl.removeEventListener('resize', check);
            videoEl.removeEventListener('error', onErr);
          };
          videoEl.addEventListener('loadeddata', check);
          videoEl.addEventListener('canplay', check);
          videoEl.addEventListener('resize', check);
          videoEl.addEventListener('error', onErr);
          check();
        }),
        timeoutMs,
        'İlk video karesi'
      );
    }

    async start(videoEl, deviceId = '') {
      await this.stopAsync(180);
      this.videoEl = videoEl;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = 'Tarayıcı kamera API (getUserMedia) desteklemiyor veya HTTPS/localhost dışında çalışıyor.';
        this.log(`HATA: ${msg}`);
        throw new Error(msg);
      }

      // Ensure video element is always visible & decodable on mobile Chrome/Safari
      videoEl.style.display = 'block';
      videoEl.style.visibility = 'visible';
      videoEl.style.opacity = '1';
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('autoplay', '');
      videoEl.muted = true;

      let stream = null;
      try {
        stream = await this._acquireStreamWithFallback(deviceId);
        this.stream = stream;
        videoEl.srcObject = stream;

        await withTimeout(videoEl.play(), 4000, 'video.play()');
        await this._waitForFirstFrame(videoEl, 4500);
      } catch (err) {
        this._cleanupStream();
        this.log(`Kamera başlatma hatası: ${err.message}`);
        throw err;
      }

      this.isRunning = true;
      const track = this.stream.getVideoTracks()[0];
      if (track && typeof global.ImageCapture === 'function') {
        try {
          this.imageCapture = new global.ImageCapture(track);
        } catch (_) {
          this.imageCapture = null;
        }
      }

      const settings = track ? track.getSettings() : {};
      this.log(
        `Kamera aktif: ${track?.label || 'Bilinmeyen'} | Video: ${videoEl.videoWidth}x${videoEl.videoHeight} | Track: ${settings.width || '?'}x${settings.height || '?'}`
      );

      setTimeout(() => this.checkBlackFrame(), 900);
      return settings;
    }

    async grabFallbackFrame() {
      if (!this.imageCapture) return null;
      try {
        return await withTimeout(this.imageCapture.grabFrame(), 2000, 'ImageCapture.grabFrame');
      } catch (err) {
        this.log(`ImageCapture yedeği başarısız: ${err.message}`);
        return null;
      }
    }

    checkBlackFrame() {
      if (!this.isRunning || !this.videoEl) return;
      const w = this.videoEl.videoWidth;
      const h = this.videoEl.videoHeight;
      if (!w || !h || this.videoEl.readyState < 2) {
        this.log('UYARI: Video boyutu 0x0 veya hazır değil (siyah ekran riski).');
        return;
      }
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      ctx.drawImage(this.videoEl, 0, 0, 64, 64);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      let totalLuma = 0;
      for (let i = 0; i < data.length; i += 4) {
        totalLuma += data[i] + data[i + 1] + data[i + 2];
      }
      const avgLuma = totalLuma / (64 * 64 * 3);
      if (avgLuma < 3) {
        this.log('UYARI: Kamera görüntüsü tamamen siyah! Lens kapağını veya kamera seçiciden başka bir lensi deneyin.');
      } else {
        this.log(`Görüntü akışı doğrulandı (Ort. parlaklık: ${avgLuma.toFixed(1)}).`);
      }
    }
  }

  global.EvalBeeCameraManager = new CameraManager();
})(window);
