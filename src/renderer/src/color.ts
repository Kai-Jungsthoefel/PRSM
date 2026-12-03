/** Mischt eine Projektfarbe mit dem dunklen Hintergrund – für Titelleiste und Flächen. */
export function mix(hex: string, base: string, amount: number): string {
  const a = parse(hex);
  const b = parse(base);
  const c = a.map((v, i) => Math.round(v * amount + b[i]! * (1 - amount)));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

function parse(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const BG = '#15171c';
