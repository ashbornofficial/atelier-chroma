export const SMALL_SCREEN_QUERY =
  '(max-width: 819px), (orientation: portrait) and (max-width: 1100px), (orientation: landscape) and (max-height: 500px)';

export const ROOM_R = 18;
export const ROOM_RIN = 12.2;
export const ROOM_H = 6.2;

export const PRINT_W = 1.36;
export const PRINT_H = (1.36 * 763) / 567;
export const PRINT_Y = 1.95;

export const OUTER_COUNT = 36;
export const INNER_COUNT = 24;
export const STEP_RAD = (Math.PI * 2) / OUTER_COUNT;

export const BASE_WALK_OFFSET = 0.14;
export const PORTRAIT_WALK_OFFSET = BASE_WALK_OFFSET + 0.9 * STEP_RAD;

export const WALK_SMOOTH_TAU = 0.36;
export const FOCUS_GLIDE_DURATION = 0.95;
export const INTRO_CAMERA_DURATION = 1.4;

export interface CameraPose {
  th: number;
  r: number;
  yaw: number;
  y: number;
  pitch: number;
}

export type WallSide = 'outer' | 'inner';

export interface PrintSlot {
  id: string;
  wall: WallSide;
  slotIndex: number;
  angle: number;
  printIndex: number;
}

export function getWalkOffset(isPortraitSmall: boolean): number {
  return isPortraitSmall ? PORTRAIT_WALK_OFFSET : BASE_WALK_OFFSET;
}

export function getWalkPose(th: number, isPortraitSmall: boolean): CameraPose {
  if (isPortraitSmall) {
    return { th, r: 15.4, yaw: -0.42, y: 1.9, pitch: -0.1 };
  }
  return { th, r: 15.6, yaw: -0.3, y: 1.92, pitch: -0.12 };
}

export function getFocusPose(
  th: number,
  wall: WallSide,
  isPortraitSmall: boolean,
): CameraPose {
  const dist = isPortraitSmall ? 5.2 : 4.26;
  const yOffset = isPortraitSmall ? 1.05 : 0.52;
  const r = wall === 'outer' ? ROOM_R - dist : ROOM_RIN + dist;
  const yaw = wall === 'outer' ? Math.PI / 2 : -Math.PI / 2;
  return {
    th,
    r,
    yaw,
    y: PRINT_Y - yOffset,
    pitch: 0,
  };
}

export function nearestAngle(currentTh: number, baseAngle: number): number {
  const twoPi = Math.PI * 2;
  return baseAngle + Math.round((currentTh - baseAngle) / twoPi) * twoPi;
}

export function snapNextTarget(
  currentTarget: number,
  direction: 1 | -1,
  walkOffset: number,
): number {
  const slot = Math.round((currentTarget - walkOffset) / STEP_RAD) - direction;
  return slot * STEP_RAD + walkOffset;
}

export function easeOutQuad(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - (1 - c) * (1 - c);
}

export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

export function easeOutQuart(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const inv = 1 - c;
  return 1 - inv * inv * inv * inv;
}

export function easeOutExpo(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c);
}

export function interpolateFocusPose(
  from: CameraPose,
  to: CameraPose,
  t: number,
): CameraPose {
  const eTh = easeOutQuart(t);
  const eYaw = easeOutQuad(t);
  const eOther = easeOutCubic(t);
  return {
    th: from.th + (to.th - from.th) * eTh,
    r: from.r + (to.r - from.r) * eOther,
    yaw: from.yaw + (to.yaw - from.yaw) * eYaw,
    y: from.y + (to.y - from.y) * eOther,
    pitch: from.pitch + (to.pitch - from.pitch) * eOther,
  };
}

export function smoothWalkStep(
  currentTh: number,
  targetTh: number,
  dtSeconds: number,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return targetTh;
  const alpha = 1 - Math.exp(-Math.max(0, dtSeconds) / WALK_SMOOTH_TAU);
  return currentTh + (targetTh - currentTh) * alpha;
}

export function computeCameraVectors(pose: CameraPose): {
  position: [number, number, number];
  lookAt: [number, number, number];
} {
  const cosTh = Math.cos(pose.th);
  const sinTh = Math.sin(pose.th);
  const px = pose.r * cosTh;
  const py = pose.y;
  const pz = pose.r * sinTh;

  // Forward tangent along passage (walking forward decreases th)
  const tx = sinTh;
  const tz = -cosTh;

  // Outward normal (toward outer/right wall)
  const nx = cosTh;
  const nz = sinTh;

  const cosYaw = Math.cos(pose.yaw);
  const sinYaw = Math.sin(pose.yaw);

  const dx = cosYaw * tx + sinYaw * nx;
  const dz = cosYaw * tz + sinYaw * nz;

  return {
    position: [px, py, pz],
    lookAt: [px + dx, py + pose.pitch, pz + dz],
  };
}

export function buildAllPrintSlots(): PrintSlot[] {
  const slots: PrintSlot[] = [];
  for (let s = 0; s < OUTER_COUNT; s++) {
    slots.push({
      id: `outer-${s}`,
      wall: 'outer',
      slotIndex: s,
      angle: (s * Math.PI * 2) / OUTER_COUNT,
      printIndex: s % 9,
    });
  }
  for (let k = 0; k < INNER_COUNT; k++) {
    slots.push({
      id: `inner-${k}`,
      wall: 'inner',
      slotIndex: k,
      angle: ((k + 0.5) * Math.PI * 2) / INNER_COUNT,
      printIndex: (k + 4) % 9,
    });
  }
  return slots;
}

export function findNearestOuterSlot(
  slots: ReadonlyArray<PrintSlot>,
  printIndex: number,
  currentTh: number,
): PrintSlot {
  let bestSlot: PrintSlot | null = null;
  let bestDist = Infinity;
  for (const slot of slots) {
    if (slot.wall !== 'outer' || slot.printIndex !== printIndex) continue;
    const wrapped = nearestAngle(currentTh, slot.angle);
    const dist = Math.abs(wrapped - currentTh);
    if (dist < bestDist) {
      bestDist = dist;
      bestSlot = slot;
    }
  }
  return bestSlot ?? slots[0];
}
