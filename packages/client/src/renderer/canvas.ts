// `roundRect` is missing in older browsers (the VDI targets in ADR-0002), so type it as optional.
type MaybeRoundRectContext = Omit<CanvasRenderingContext2D, 'roundRect'> &
  Partial<Pick<CanvasRenderingContext2D, 'roundRect'>>;

/** Adds a rounded-rectangle path, falling back to a square-cornered rect where unsupported. */
export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const c: MaybeRoundRectContext = ctx;
  if (c.roundRect) {
    c.roundRect(x, y, w, h, radius);
  } else {
    c.rect(x, y, w, h);
  }
}
