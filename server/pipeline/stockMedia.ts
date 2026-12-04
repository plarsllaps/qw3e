/**
 * Zero-key procedural B-roll provider.
 * When external stock APIs are unavailable, returns null so FFmpeg renders
 * a crisp procedural dark studio grid + live audio waveform backdrop locally.
 */
export async function fetchStockBrollClip(_query: string): Promise<{ path: string; attribution: string } | null> {
  return null;
}
