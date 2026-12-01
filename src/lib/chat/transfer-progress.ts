export type FileProgress = { bytes: number; total: number; uploading: boolean };

export function transferPercent(bytes: number, total: number): number {
  return Number.isFinite(bytes) && Number.isFinite(total) && total > 0
    ? Math.floor(Math.max(0, Math.min(1, bytes / total)) * 100) : 0;
}

// Resumed uploads can contain non-contiguous parts, including the short last
// part. Count acknowledged plaintext bytes, never multiply the part count.
export function transferredPartBytes(size: number, chunkBytes: number, parts: Iterable<number>): number {
  let bytes = 0;
  for (const index of new Set(parts)) {
    if (Number.isInteger(index) && index >= 0 && index * chunkBytes < size)
      bytes += Math.min(chunkBytes, size - index * chunkBytes);
  }
  return bytes;
}
