/**
 * EvalBee Web - Camera Manager
 * Handles getUserMedia (facingMode: 'environment'), permissions, black-frame detection, and diagnostic logging.
 */
(function (global) {
  'use strict';

  class CameraManager {
    constructor() {
      this.stream = null;
      this.videoEl = null;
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

    async start(videoEl, deviceId = '') {
      this.videoEl = videoEl;
      this.stop();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = 'Tarayıcı kamera API (getUserMedia) desteklemiyor veya HTTPS/localhost dışında çalışıyor.';
        this.log(`HATA: ${msg}`);
        throw new Error(msg);
      }

      const constraints = {
        audio: false,
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 1754 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1754 } }
      };

      this.log(`Kamera başlatılıyor (${deviceId ? 'Seçili cihaz' : 'facingMode: environment'})...`);

      try {
        this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        let friendly = err.message;
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          friendly = 'Kamera izni reddedildi. Lütfen tarayıcı ayarlarından kamera izni verin.';
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          friendly = 'Cihazda kullanılabilir kamera bulunamadı.';
        } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          friendly = 'Kamera başka bir uygulama tarafından kullanılıyor olabilir.';
        } else if (err.name === 'OverconstrainedError') {
          this.log('Arka kamera kısıtı başarısız, varsayılan kamera deneniyor...');
          this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          this.log(`Kamera Hatası (${err.name}): ${friendly}`);
          throw new Error(friendly);
        }
        if (!this.stream) {
          this.log(`Kamera Hatası (${err.name}): ${friendly}`);
          throw new Error(friendly);
        }
      }

      this.videoEl.srcObject = this.stream;
      await this.videoEl.play();
      this.isRunning = true;

      const track = this.stream.getVideoTracks()[0];
      const settings = track ? track.getSettings() : {};
      this.log(`Kamera aktif: ${track?.label || 'Bilinmeyen'} (${settings.width || '?'}x${settings.height || '?'})`);

      // Check for black screen / stalled video after 1.2s
      setTimeout(() => this.checkBlackFrame(), 1200);
      return settings;
    }

    checkBlackFrame() {
      if (!this.isRunning || !this.videoEl || this.videoEl.readyState < 2) return;
      const w = this.videoEl.videoWidth;
      const h = this.videoEl.videoHeight;
      if (!w || !h) {
        this.log('UYARI: Video akışı boyut bildirmiyor (siyah ekran olabilir).');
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
        this.log('UYARI: Kamera görüntüsü tamamen siyah! Lens kapağını veya kamera iznini kontrol edin.');
      } else {
        this.log(`Görüntü akışı doğrulandı (Ort. parlaklık: ${avgLuma.toFixed(1)}).`);
      }
    }

    stop() {
      this.isRunning = false;
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      if (this.videoEl) {
        this.videoEl.srcObject = null;
      }
      this.log('Kamera durduruldu.');
    }
  }

  global.EvalBeeCameraManager = new CameraManager();
})(window);
