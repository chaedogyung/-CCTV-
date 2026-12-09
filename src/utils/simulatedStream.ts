import type { SimulationScene } from '../types/homeeye';
import { formatClock } from './device';

export interface SimulatedFeedController {
  stream: MediaStream;
  triggerMotionBurst: () => void;
  setScene: (scene: SimulationScene) => void;
  stop: () => void;
}

/**
 * Generates a real MediaStream from an offscreen canvas rendering a high-resolution
 * interior CCTV scene with live OSD timestamp and optional motion bursts.
 * Used when no physical camera is attached or in 1-device self-test mode.
 */
export function createSimulatedCctvStream(initialScene: SimulationScene): SimulatedFeedController {
  const width = 960;
  const height = 540;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  let currentScene = initialScene;
  let bgImage: HTMLImageElement | null = null;
  let imageReady = false;
  let active = true;
  let frameCount = 0;

  // Motion burst animation state (simulated walking light/silhouette pass across the room)
  let burstFramesRemaining = 0;
  let burstProgress = 0;

  const loadImage = (scene: SimulationScene) => {
    imageReady = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      bgImage = img;
      imageReady = true;
    };
    img.onerror = () => {
      bgImage = null;
      imageReady = false;
    };
    img.src = scene.imageUrl;
  };

  loadImage(initialScene);

  const renderFrame = () => {
    if (!active || !ctx) return;
    frameCount += 1;

    // 1. Background interior image or clean dark fallback
    if (imageReady && bgImage) {
      ctx.drawImage(bgImage, 0, 0, width, height);
    } else {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#1e293b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Subtle camera sensor atmospheric modulation
    const shimmer = 0.04 + Math.sin(frameCount * 0.05) * 0.015;
    ctx.fillStyle = `rgba(9, 13, 22, ${shimmer.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);

    // 3. Simulated motion event burst (either manual trigger or subtle periodic sweep)
    if (burstFramesRemaining > 0) {
      burstProgress += 1 / 75;
      burstFramesRemaining -= 1;

      const x = Math.min(width - 120, Math.max(80, burstProgress * width));
      const y = height * 0.62 + Math.sin(burstProgress * Math.PI * 4) * 14;

      // Ambient light shift + moving figure silhouette for genuine pixel-diff motion detection
      const glow = ctx.createRadialGradient(x, y - 30, 12, x, y - 30, 145);
      glow.addColorStop(0, 'rgba(248, 250, 252, 0.42)');
      glow.addColorStop(0.55, 'rgba(59, 130, 246, 0.22)');
      glow.addColorStop(1, 'rgba(59, 130, 246, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y - 30, 145, 0, Math.PI * 2);
      ctx.fill();

      // Stylized moving person/pet contour
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.85)';
      ctx.lineWidth = 2;
      // Head
      ctx.beginPath();
      ctx.arc(x, y - 78, 22, 0, Math.PI * 2);
      ctx.fill();
      // Torso
      ctx.beginPath();
      ctx.roundRect(x - 32, y - 50, 64, 112, 16);
      ctx.fill();
      // Motion tracking frame
      ctx.strokeRect(x - 56, y - 112, 112, 184);
      ctx.fillStyle = 'rgba(217, 119, 6, 0.92)';
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillText('MOVING OBJECT', x - 52, y - 120);
      ctx.restore();
    }

    // 4. Subtle top & bottom contrast scrims for crisp CCTV OSD legibility
    const topScrim = ctx.createLinearGradient(0, 0, 0, 74);
    topScrim.addColorStop(0, 'rgba(9, 13, 22, 0.78)');
    topScrim.addColorStop(1, 'rgba(9, 13, 22, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, width, 74);

    // 5. Real-time CCTV OSD header (camera code + live clock)
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(currentScene.locationCode, 22, 32);

    const clockText = formatClock(new Date());
    const textWidth = ctx.measureText(clockText).width;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(clockText, width - textWidth - 22, 32);

    // Subtle REC dot inside video OSD
    ctx.fillStyle = frameCount % 30 < 18 ? '#dc2626' : 'rgba(220, 38, 38, 0.35)';
    ctx.beginPath();
    ctx.arc(width - textWidth - 36, 27, 4.5, 0, Math.PI * 2);
    ctx.fill();
  };

  // Draw initial frame immediately and drive at ~20fps
  renderFrame();
  const intervalId = window.setInterval(renderFrame, 50);

  const canvasStream = canvas.captureStream(20);

  // Add silent audio track for clean WebRTC & MediaRecorder compatibility
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(dest);
    osc.start();
    const audioTrack = dest.stream.getAudioTracks()[0];
    if (audioTrack) {
      canvasStream.addTrack(audioTrack);
    }
  } catch {
    // AudioContext may be suspended until user gesture; video-only stream still works cleanly.
  }

  return {
    stream: canvasStream,
    triggerMotionBurst: () => {
      burstProgress = 0.08;
      burstFramesRemaining = 70;
    },
    setScene: (scene: SimulationScene) => {
      currentScene = scene;
      loadImage(scene);
    },
    stop: () => {
      active = false;
      window.clearInterval(intervalId);
      canvasStream.getTracks().forEach((t) => t.stop());
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
    },
  };
}
