import marker from '../../wake-marker/marker.txt?raw';

/** The original saved QR marker; matching is local, not a strong authentication secret. */
export const expectedMarker = marker.trim();
export function isOurMarker(value: string | undefined | null): boolean {
  return value === expectedMarker;
}
