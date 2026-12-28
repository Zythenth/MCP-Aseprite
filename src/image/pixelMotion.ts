export type PixelGrid = string[][];

interface PixelCluster {
  color: string;
  pixels: Array<{ x: number; y: number }>;
  center: { x: number; y: number };
}

const TRANSPARENT = "#00000000";

function normalizeColor(color: string): string {
  const normalized = color.toUpperCase();
  return normalized.length === 7 ? `${normalized}FF` : normalized;
}

function isOpaque(color: string): boolean {
  return normalizeColor(color).slice(-2) !== "00";
}

function emptyGrid(width: number, height: number): PixelGrid {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => TRANSPARENT));
}

function collectClusters(grid: PixelGrid): PixelCluster[] {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const visited = new Set<string>();
  const clusters: PixelCluster[] = [];
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = normalizeColor(grid[y][x]);
      const key = `${x},${y}`;
      if (!isOpaque(color) || visited.has(key)) continue;
      const pixels: Array<{ x: number; y: number }> = [];
      const queue = [{ x, y }];
      visited.add(key);
      for (let index = 0; index < queue.length; index += 1) {
        const point = queue[index];
        pixels.push(point);
        for (const [dx, dy] of directions) {
          const nx = point.x + dx;
          const ny = point.y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const neighborKey = `${nx},${ny}`;
          if (visited.has(neighborKey) || normalizeColor(grid[ny][nx]) !== color) continue;
          visited.add(neighborKey);
          queue.push({ x: nx, y: ny });
        }
      }
      const totalX = pixels.reduce((sum, point) => sum + point.x, 0);
      const totalY = pixels.reduce((sum, point) => sum + point.y, 0);
      clusters.push({ color, pixels, center: { x: totalX / pixels.length, y: totalY / pixels.length } });
    }
  }
  return clusters;
}

function putCluster(
  output: PixelGrid,
  cluster: PixelCluster,
  offsetX: number,
  offsetY: number
): void {
  for (const point of cluster.pixels) {
    const x = point.x + offsetX;
    const y = point.y + offsetY;
    if (y >= 0 && y < output.length && x >= 0 && x < output[0].length) output[y][x] = cluster.color;
  }
}

function matchClusters(source: PixelCluster[], target: PixelCluster[]): Array<[PixelCluster, PixelCluster]> {
  const unmatchedTarget = new Set(target);
  const pairs: Array<[PixelCluster, PixelCluster]> = [];
  for (const from of source) {
    let best: PixelCluster | undefined;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const to of unmatchedTarget) {
      if (from.color !== to.color) continue;
      const dx = from.center.x - to.center.x;
      const dy = from.center.y - to.center.y;
      const score = dx * dx + dy * dy + Math.abs(from.pixels.length - to.pixels.length) * 4;
      if (score < bestScore) {
        best = to;
        bestScore = score;
      }
    }
    if (best) {
      unmatchedTarget.delete(best);
      pairs.push([from, best]);
    }
  }
  return pairs;
}

function easedProgress(progress: number, easing: "linear" | "ease_in_out"): number {
  return easing === "ease_in_out" ? (1 - Math.cos(Math.PI * progress)) / 2 : progress;
}

export interface Region { x: number; y: number; width: number; height: number }

const isInside = ({ x, y, width, height }: Region, column: number, row: number): boolean => column >= x && column < x + width && row >= y && row < y + height;

/** Only what is in the region, which is all when there is none. */
function piece(grid: PixelGrid, region?: Region): PixelGrid {
  return region ? grid.map((row, y) => row.map((color, x) => (isInside(region, x, y) ? color : TRANSPARENT))) : grid;
}

/** Transparent pixels that the drawing closes all around. */
export function countHoles(grid: PixelGrid): number {
  const height = grid.length, width = grid[0]?.length ?? 0;
  const outside = new Uint8Array(width * height), pending: number[] = [];
  const visit = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height || outside[y * width + x] || isOpaque(grid[y][x])) return;
    outside[y * width + x] = 1;
    pending.push(y * width + x);
  };
  for (let x = 0; x < width; x++) { visit(x, 0); visit(x, height - 1); }
  for (let y = 0; y < height; y++) { visit(0, y); visit(width - 1, y); }
  while (pending.length > 0) {
    const at = pending.pop()!, x = at % width, y = Math.floor(at / width);
    visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
  }
  let holes = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (!outside[y * width + x] && !isOpaque(grid[y][x])) holes++;
  return holes;
}

export interface Tween {
  grid: PixelGrid;
  movedClusters: number;
  unmatchedClusters: number;
  /** More than in either of the poses: the parts that moved left them behind. */
  newHoles: number;
}

/** With a region, only the piece in it moves, and the rest stays as in the first pose. */
export function buildClusterTween(
  source: PixelGrid,
  target: PixelGrid,
  progress: number,
  easing: "linear" | "ease_in_out" = "ease_in_out",
  region?: Region
): Tween {
  if (source.length === 0 || source.length !== target.length || source[0].length !== target[0].length) {
    throw new Error("Tween key poses must have matching non-empty dimensions.");
  }
  const amount = easedProgress(progress, easing);
  const sourceClusters = collectClusters(piece(source, region));
  const targetClusters = collectClusters(piece(target, region));
  if (region && (sourceClusters.length === 0 || targetClusters.length === 0)) throw new Error("The region has nothing in one of the key poses. It must have the whole piece in both.");
  const pairs = matchClusters(sourceClusters, targetClusters);
  const pairedSource = new Set(pairs.map(([from]) => from));
  const pairedTarget = new Set(pairs.map(([, to]) => to));
  const output = region
    ? source.map((row, y) => row.map((color, x) => (isInside(region, x, y) ? TRANSPARENT : normalizeColor(color))))
    : emptyGrid(source[0].length, source.length);

  for (const [from, to] of pairs) {
    const dx = Math.round((to.center.x - from.center.x) * amount);
    const dy = Math.round((to.center.y - from.center.y) * amount);
    if (amount < 0.5) {
      putCluster(output, from, dx, dy);
    } else {
      putCluster(output, to, dx - Math.round(to.center.x - from.center.x), dy - Math.round(to.center.y - from.center.y));
    }
  }
  for (const cluster of sourceClusters) {
    if (!pairedSource.has(cluster) && amount < 0.5) putCluster(output, cluster, 0, 0);
  }
  for (const cluster of targetClusters) {
    if (!pairedTarget.has(cluster) && amount >= 0.5) putCluster(output, cluster, 0, 0);
  }
  return {
    grid: output, movedClusters: pairs.length, unmatchedClusters: sourceClusters.length + targetClusters.length - pairs.length * 2,
    newHoles: Math.max(0, countHoles(output) - Math.max(countHoles(source), countHoles(target))),
  };
}

function occupiedBounds(grid: PixelGrid): { centerX: number; centerY: number } | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < grid.length; y += 1) {
    for (let x = 0; x < grid[y].length; x += 1) {
      if (!isOpaque(grid[y][x])) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? { centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 } : null;
}

/** The points of a line, from the first to the last. */
function* linePoints(fromX: number, fromY: number, toX: number, toY: number): Generator<[number, number]> {
  let x = fromX, y = fromY;
  const dx = Math.abs(toX - fromX), sx = fromX < toX ? 1 : -1;
  const dy = -Math.abs(toY - fromY), sy = fromY < toY ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    yield [x, y];
    if (x === toX && y === toY) return;
    const twiceError = error * 2;
    if (twiceError >= dy) { error += dy; x += sx; }
    if (twiceError <= dx) { error += dx; y += sy; }
  }
}

const luminance = (color: string): number => [[1, 0.2126], [3, 0.7152], [5, 0.0722]].reduce((total, [at, weight]) => total + parseInt(color.slice(at, at + 2), 16) * weight, 0);

/** The color of the border, when it is a line around the drawing and not its only color. */
function outlineColor(grid: PixelGrid): string | null {
  const border = new Map<string, number>(), inside = new Map<string, number>();
  let edge = 0;
  grid.forEach((row, y) => row.forEach((value, x) => {
    if (!isOpaque(value)) return;
    const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !isOpaque(grid[y + dy]?.[x + dx] ?? TRANSPARENT));
    const color = normalizeColor(value), counts = open ? border : inside;
    counts.set(color, (counts.get(color) ?? 0) + 1);
    if (open) edge++;
  }));
  const [color, count] = [...border].sort((left, right) => right[1] - left[1])[0] ?? [null, 0];
  const others = [...new Set([...border.keys(), ...inside.keys()])].filter((other) => other !== color);
  return color !== null && count > edge / 2 && others.length > 0 && others.every((other) => luminance(other) > luminance(color)) ? color : null;
}

export interface Smear {
  grid: PixelGrid;
  motion: { x: number; y: number };
  /** Pixels of the trail, which are not in the piece itself. */
  trailPixels: number;
}

/**
 * The piece half way between the poses, as it is in the first one, with a trail of its own colors
 * behind it. The outline leaves no trail: it would cover the frame with its color.
 */
export function buildSmearFrame(source: PixelGrid, target: PixelGrid, stretch: number, region?: Region): Smear {
  if (source.length === 0 || source.length !== target.length || source[0].length !== target[0].length) {
    throw new Error("Smear key poses must have matching non-empty dimensions.");
  }
  const moving = piece(source, region);
  const sourceBounds = occupiedBounds(moving);
  const targetBounds = occupiedBounds(piece(target, region));
  if (!sourceBounds || !targetBounds) throw new Error("Smear frames require opaque pixels in both key poses.");
  const motion = { x: targetBounds.centerX - sourceBounds.centerX, y: targetBounds.centerY - sourceBounds.centerY };
  const magnitude = Math.hypot(motion.x, motion.y);
  if (magnitude < 0.5) throw new Error("Smear frames require visible movement between key poses.");
  const halfX = Math.round(motion.x / 2), halfY = Math.round(motion.y / 2);
  const backX = Math.round((motion.x / magnitude) * stretch), backY = Math.round((motion.y / magnitude) * stretch);
  const output = emptyGrid(source[0].length, source.length);
  const outline = outlineColor(moving);
  const put = (x: number, y: number, color: string): void => { if (output[y]?.[x] !== undefined) output[y][x] = color; };
  if (region) source.forEach((row, y) => row.forEach((color, x) => { if (!isInside(region, x, y) && isOpaque(color)) put(x, y, normalizeColor(color)); }));

  // From the farthest pixel of the trail to the closest one, so that what is ahead covers what is behind.
  const placed: Array<[number, number, string]> = [];
  moving.forEach((row, y) => row.forEach((color, x) => { if (isOpaque(color)) placed.push([x + halfX, y + halfY, normalizeColor(color)]); }));
  const trail = new Set<string>();
  placed.sort((left, right) => (left[0] * motion.x + left[1] * motion.y) - (right[0] * motion.x + right[1] * motion.y));
  for (const [x, y, color] of placed) {
    if (color === outline) continue;
    for (const [column, row] of linePoints(x - backX, y - backY, x, y)) {
      if (output[row]?.[column] === undefined) continue;
      put(column, row, color);
      trail.add(`${column},${row}`);
    }
  }
  for (const [x, y, color] of placed) { put(x, y, color); trail.delete(`${x},${y}`); }
  return { grid: output, motion: { x: Math.round(motion.x), y: Math.round(motion.y) }, trailPixels: trail.size };
}
