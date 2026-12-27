import jsQR from 'jsqr';
import { isOurMarker } from './marker';

/** Only the decoded marker is compared locally. Frames never leave the device. */
export class PrivateQRScanner {
  private stream: MediaStream | null = null;
  private frame = 0;
  private canvas = document.createElement('canvas');
  private stopped = false;
  constructor(private video: HTMLVideoElement, private onMatch: () => void) {}

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires a secure app or HTTPS.');
    this.stopped = false;
    // Do not request audio or store/upload images. Rear camera preferred on phone.
    const stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ ideal:'environment' } } });
    if (this.stopped) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    if (this.stopped) return;
    this.scan();
  }

  private scan = (): void => {
    if (this.stopped) return;
    const w = this.video.videoWidth, h = this.video.videoHeight;
    if (w && h) {
      const scale = Math.min(1, 640 / w);
      this.canvas.width = Math.round(w * scale);
      this.canvas.height = Math.round(h * scale);
      const ctx = this.canvas.getContext('2d', { willReadFrequently:true });
      if (ctx) {
        ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
        const image = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
        const result = jsQR(image.data, image.width, image.height, { inversionAttempts:'dontInvert' });
        if (result && isOurMarker(result.data)) { this.stop(); this.onMatch(); return; }
      }
    }
    this.frame = requestAnimationFrame(this.scan);
  };

  stop(): void {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
    this.canvas.width = this.canvas.height = 0;
  }
}
