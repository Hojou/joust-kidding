import { Direction, Position } from '../types.js';

export const DIRECTION_VECTORS: Record<Direction, Position> = {
  N: { x: 0, y: -1 },
  S: { x: 0, y: 1 },
  E: { x: 1, y: 0 },
  W: { x: -1, y: 0 },
};

export function getNeighbor(pos: Position, dir: Direction): Position {
  const vec = DIRECTION_VECTORS[dir];
  return {
    x: pos.x + vec.x,
    y: pos.y + vec.y,
  };
}

export function isWithinBounds(pos: Position, width: number, height: number): boolean {
  return pos.x >= 0 && pos.x < width && pos.y >= 0 && pos.y < height;
}

export function isEqual(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

export function manhattanDistance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** The direction from a tile to an orthogonally adjacent one, or `undefined` if they aren't adjacent. */
export function getDirectionBetween(from: Position, to: Position): Direction | undefined {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === -1) return 'N';
  if (dx === 0 && dy === 1) return 'S';
  if (dx === 1 && dy === 0) return 'E';
  if (dx === -1 && dy === 0) return 'W';
  return undefined;
}

/** The cardinal direction that best points from one tile towards another, or `undefined` for the same tile. */
export function getDirectionTowards(from: Position, to: Position): Direction | undefined {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return undefined;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx > 0 ? 'E' : 'W';
  } else {
    return dy > 0 ? 'S' : 'N';
  }
}
