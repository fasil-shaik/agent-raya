// Sharing the screen from the panel: one picker, then frames on demand.
//
// A side panel is the only place in the extension where the screen picker can open, because it takes the user's click.
// The picker gives a live stream; a frame is drawn from it into a canvas, which is where a crop happens too. The stream
// stops when the user stops sharing (Chrome's own bar) or when the panel closes.
import { clampRegion, fullRegion } from '@src/raya/desktop/crop';
import type { Region } from '@src/raya/desktop/crop';
import type { Frame } from '@src/raya/desktop/screen';

/** A frame drawn from the stream, as pixels and as a JPEG the model can be sent. */
export interface Grabbed {
  frame: Frame;
  dataUrl: string;
}

export interface ScreenShare {
  /** The size the stream reports. */
  size(): { width: number; height: number };
  /** One frame now, or of one region of it. */
  grab(region?: Region, quality?: number): Grabbed;
  /** True while the user still shares. */
  active(): boolean;
  stop(): void;
}

/** Draws the current video frame into the canvas and reads it back. Separated so a test can hand in a fake video. */
export function drawFrame(
  video: { videoWidth: number; videoHeight: number },
  canvas: HTMLCanvasElement,
  region?: Region,
  quality = 0.6,
): Grabbed {
  const source = region ?? { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight };
  // Clamped to the video, so a region from a slightly stale frame cannot draw past the edge.
  const box = clampRegion({ width: video.videoWidth, height: video.videoHeight }, source);
  canvas.width = box.width;
  canvas.height = box.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('the canvas could not be drawn on');
  // The region is drawn straight from the video: no full-frame readback, and the JPEG is only the region.
  context.drawImage(
    video as unknown as CanvasImageSource,
    box.x,
    box.y,
    box.width,
    box.height,
    0,
    0,
    box.width,
    box.height,
  );
  const pixels = context.getImageData(0, 0, box.width, box.height).data;
  return {
    frame: { width: box.width, height: box.height, pixels },
    dataUrl: canvas.toDataURL('image/jpeg', quality),
  };
}

/**
 * Asks the user to share a screen or a window. Returns the share, or a plain reason it did not start: a panel that
 * cannot show the picker, or a user who declined.
 */
export async function shareScreen(): Promise<ScreenShare | { error: string }> {
  if (!navigator.mediaDevices?.getDisplayMedia) return { error: 'this browser cannot share a screen' };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
  } catch (error) {
    const name = (error as Error).name;
    if (name === 'NotAllowedError') return { error: 'the screen share was declined' };
    return { error: `the screen share did not start: ${name}` };
  }
  const video = document.createElement('video');
  video.srcObject = stream;
  video.muted = true;
  await video.play().catch(() => undefined);
  const canvas = document.createElement('canvas');
  const track = stream.getVideoTracks()[0];
  let live = true;
  const ended = () => {
    live = false;
    stream.getTracks().forEach(t => t.stop());
  };
  track.addEventListener('ended', ended);
  return {
    size: () => ({ width: video.videoWidth, height: video.videoHeight }),
    grab: (region, quality) => drawFrame(video, canvas, region ?? fullRegion({ width: video.videoWidth, height: video.videoHeight, pixels: new Uint8ClampedArray(0) }), quality),
    active: () => live && track.readyState === 'live',
    stop: ended,
  };
}
