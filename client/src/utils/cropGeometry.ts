/**
 * Pure crop geometry for the profile-photo crop dialog (003 research §3/§4).
 * DISPLAY-space model: the working-copy image is rendered centred on a square
 * stage of `stage` CSS px; `offsetX/offsetY` are the image centre's displacement
 * from the stage centre in CSS px, and `zoom` multiplies the base (cover) scale.
 * No DOM access — every function is unit-testable.
 */

export interface CropState {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface SourceRect {
  x: number;
  y: number;
  size: number;
}

/** Q5-B client rule (research §4): the source's shorter side must reach 256px. */
export const MIN_SOURCE_DIMENSION = 256;

/** Longest permitted working-copy side before the shorter-side bound takes over. */
export const MAX_WORKING_DIMENSION = 2048;

/** Hard ceiling on the per-image zoom cap. */
export const MAX_ZOOM = 4;

export function isSourceLargeEnough(width: number, height: number): boolean {
  return Math.min(width, height) >= MIN_SOURCE_DIMENSION;
}

/**
 * Working-copy size (research §3 as corrected by Analyze M-A1): downscale so
 * the longer side is ≤2048, but never so far that the shorter side drops below
 * 256 for a §4-passing source — scale = min(1, max(2048/max, 256/min)).
 */
export function workingCopySize(
  width: number,
  height: number
): { width: number; height: number } {
  const maxSide = Math.max(width, height);
  if (maxSide <= MAX_WORKING_DIMENSION) {
    return { width, height };
  }
  const minSide = Math.min(width, height);
  const scale = Math.min(
    1,
    Math.max(MAX_WORKING_DIMENSION / maxSide, MIN_SOURCE_DIMENSION / minSide)
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Per-image zoom cap from the WORKING COPY dims: zMax = min(shorter/256, 4). */
export function zoomCap(width: number, height: number): number {
  return Math.min(Math.min(width, height) / MIN_SOURCE_DIMENSION, MAX_ZOOM);
}

/** Cover scale at zoom 1: the shorter side exactly fills the stage. */
export function baseScale(width: number, height: number, stage: number): number {
  return stage / Math.min(width, height);
}

export function displayScale(
  state: CropState,
  width: number,
  height: number,
  stage: number
): number {
  return baseScale(width, height, stage) * state.zoom;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamps zoom into [1, zoomCap] and offsets so the image always covers the stage. */
export function clampCropState(
  state: CropState,
  width: number,
  height: number,
  stage: number
): CropState {
  const zoom = clamp(state.zoom, 1, Math.max(1, zoomCap(width, height)));
  const scale = baseScale(width, height, stage) * zoom;
  const maxOffsetX = Math.max(0, (width * scale - stage) / 2);
  const maxOffsetY = Math.max(0, (height * scale - stage) / 2);
  return {
    zoom,
    offsetX: clamp(state.offsetX, -maxOffsetX, maxOffsetX),
    offsetY: clamp(state.offsetY, -maxOffsetY, maxOffsetY),
  };
}

/**
 * Anchor-based zoom (M17): the source point under `anchor` (CSS px relative to
 * the stage centre) stays fixed across the zoom step.
 */
export function zoomAtPoint(
  state: CropState,
  anchor: { x: number; y: number },
  factor: number,
  width: number,
  height: number,
  stage: number
): CropState {
  const newZoom = clamp(state.zoom * factor, 1, Math.max(1, zoomCap(width, height)));
  const ratio = newZoom / state.zoom;
  return clampCropState(
    {
      zoom: newZoom,
      offsetX: anchor.x - (anchor.x - state.offsetX) * ratio,
      offsetY: anchor.y - (anchor.y - state.offsetY) * ratio,
    },
    width,
    height,
    stage
  );
}

/** The square source rectangle (working-copy px) currently framed by the stage. */
export function sourceRect(
  state: CropState,
  width: number,
  height: number,
  stage: number
): SourceRect {
  const scale = displayScale(state, width, height, stage);
  const size = stage / scale;
  const cx = width / 2 - state.offsetX / scale;
  const cy = height / 2 - state.offsetY / scale;
  return { x: cx - size / 2, y: cy - size / 2, size };
}
