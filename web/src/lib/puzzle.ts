/* Задача вместо капчи (server/limits.py): подобрать n, при котором sha256("задача:n") начинается с bits нулевых бит. */
const BATCH = 512;

export async function solvePuzzle(challenge: string, bits: number): Promise<string> {
  const encoder = new TextEncoder();
  for (let start = 0; ; start += BATCH) {
    const digests = await Promise.all(
      Array.from({ length: BATCH }, (_, i) => crypto.subtle.digest('SHA-256', encoder.encode(`${challenge}:${start + i}`))),
    );
    const found = digests.findIndex((d) => leadingZeros(new Uint8Array(d)) >= bits);
    if (found >= 0) return String(start + found);
  }
}

export function leadingZeros(bytes: Uint8Array): number {
  let zeros = 0;
  for (const byte of bytes) {
    if (byte) return zeros + Math.clz32(byte) - 24;
    zeros += 8;
  }
  return zeros;
}
