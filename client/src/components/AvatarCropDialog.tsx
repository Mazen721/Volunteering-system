import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { AR } from '../constants/ar';
import type { LoadedCropImage } from '../utils/cropLoad';
import {
  clampCropState,
  displayScale,
  sourceRect,
  zoomAtPoint,
  zoomCap,
} from '../utils/cropGeometry';
import type { CropState } from '../utils/cropGeometry';
import { ConfirmDialog } from './ConfirmDialog';

interface AvatarCropDialogProps {
  image: LoadedCropImage | null;
  onClose: () => void;
  onSave: (dataUrl: string) => Promise<void>;
}

const INITIAL_STATE: CropState = { zoom: 1, offsetX: 0, offsetY: 0 };
const OUTPUT_SIZE = 512;

/** Serialises the framed square to the white-filled 512×512 JPEG the API expects. */
function renderCropToDataUrl(image: LoadedCropImage, state: CropState, stage: number): string {
  const rect = sourceRect(state, image.width, image.height, stage);
  const canvas = document.createElement('canvas');
  canvas.width = OUTPUT_SIZE;
  canvas.height = OUTPUT_SIZE;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error(AR.profilePhoto.errors.unreadable);
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  context.drawImage(
    image.canvas,
    rect.x,
    rect.y,
    rect.size,
    rect.size,
    0,
    0,
    OUTPUT_SIZE,
    OUTPUT_SIZE
  );
  return canvas.toDataURL('image/jpeg', 0.85);
}

function computeStagePx(): number {
  return Math.max(160, Math.min(320, window.innerWidth - 64));
}

/**
 * In-house circular crop dialog (003 research §3): drag pan, slider + wheel +
 * pinch zoom over the pure cropGeometry model, a sticky footer that stays
 * visible at 360×640 (M15), a discard confirmation once the crop is dirty
 * (M16), and a failed save that keeps the dialog open with the crop intact.
 */
export function AvatarCropDialog({ image, onClose, onSave }: AvatarCropDialogProps) {
  const [state, setState] = useState<CropState>(INITIAL_STATE);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);
  const [stagePx, setStagePx] = useState<number>(() => computeStagePx());
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());

  useEffect(() => {
    function handleResize() {
      setStagePx(computeStagePx());
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const updateState = useCallback(
    (next: CropState) => {
      if (!image) return;
      const clamped = clampCropState(next, image.width, image.height, stagePx);
      if (
        clamped.zoom !== state.zoom ||
        clamped.offsetX !== state.offsetX ||
        clamped.offsetY !== state.offsetY
      ) {
        setDirty(true);
      }
      setState(clamped);
    },
    [image, stagePx, state]
  );

  // Draw the working copy onto the stage canvas once per loaded image; the
  // pan/zoom itself is a pure CSS transform on that canvas (see JSX below).
  // The parent remounts this dialog (via `key`) for every new image, so all
  // crop state starts fresh without a reset effect.
  useEffect(() => {
    const stageCanvas = stageCanvasRef.current;
    if (!stageCanvas || !image) return;
    const context = stageCanvas.getContext('2d');
    context?.drawImage(image.canvas, 0, 0);
  }, [image]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (dirty) {
      setDiscardOpen(true);
    } else {
      onClose();
    }
  }, [dirty, onClose, saving]);

  useEffect(() => {
    if (!image) return undefined;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        requestClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [image, requestClose]);

  // Lock the page behind the dialog while it is open: wheel/touch gestures
  // over the dialog must never scroll the underlying page (scroll chaining).
  useEffect(() => {
    if (!image) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [image]);

  // Wheel zoom MUST run through a non-passive native listener: React attaches
  // onWheel passively at the root, so preventDefault there cannot stop the
  // browser's default scroll — the page would scroll together with the zoom.
  // The native handler swallows the default and turns the wheel into zoom only.
  // (These hooks sit with the others, above the `if (!image)` early return.)
  const wheelHandlerRef = useRef<(event: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheelHandlerRef.current = (event: WheelEvent) => {
      if (!image) return;
      event.preventDefault();
      const anchor = stagePoint(event.clientX, event.clientY);
      const factor = Math.exp(-event.deltaY * 0.0015);
      updateState(zoomAtPoint(state, anchor, factor, image.width, image.height, stagePx));
    };
  });
  useEffect(() => {
    const stage = stageRef.current;
    if (!image || !stage) return undefined;
    const listener = (event: WheelEvent) => wheelHandlerRef.current(event);
    stage.addEventListener('wheel', listener, { passive: false });
    return () => stage.removeEventListener('wheel', listener);
  }, [image]);

  if (!image) {
    return null;
  }

  const cap = Math.max(1, zoomCap(image.width, image.height));
  const scale = displayScale(state, image.width, image.height, stagePx);

  function stagePoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = stageRef.current?.getBoundingClientRect();
    const centreX = rect ? rect.left + rect.width / 2 : stagePx / 2;
    const centreY = rect ? rect.top + rect.height / 2 : stagePx / 2;
    return { x: clientX - centreX, y: clientY - centreY };
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) return;
    const previous = new Map(pointers);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 1) {
      const before = previous.get(event.pointerId);
      if (!before || !image) return;
      updateState({
        ...state,
        offsetX: state.offsetX + (event.clientX - before.x),
        offsetY: state.offsetY + (event.clientY - before.y),
      });
    } else if (pointers.size === 2 && image) {
      const [first, second] = [...pointers.values()];
      const [prevFirst, prevSecond] = [...previous.values()];
      const prevDistance = Math.hypot(prevFirst.x - prevSecond.x, prevFirst.y - prevSecond.y);
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (prevDistance <= 0) return;
      const midpoint = stagePoint((first.x + second.x) / 2, (first.y + second.y) / 2);
      const prevMidpoint = stagePoint(
        (prevFirst.x + prevSecond.x) / 2,
        (prevFirst.y + prevSecond.y) / 2
      );
      const panned = {
        ...state,
        offsetX: state.offsetX + (midpoint.x - prevMidpoint.x),
        offsetY: state.offsetY + (midpoint.y - prevMidpoint.y),
      };
      updateState(
        zoomAtPoint(panned, midpoint, distance / prevDistance, image.width, image.height, stagePx)
      );
    }
  }

  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
  }

  function handleSlider(value: number) {
    if (!image || state.zoom === 0) return;
    updateState(
      zoomAtPoint(state, { x: 0, y: 0 }, value / state.zoom, image.width, image.height, stagePx)
    );
  }

  async function handleSave() {
    if (!image || saving) return;
    setSaving(true);
    setError('');
    try {
      const dataUrl = renderCropToDataUrl(image, state, stagePx);
      await onSave(dataUrl);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : AR.errors.unexpected);
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={AR.profilePhoto.cropTitle}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto overscroll-contain"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="glass-card w-full max-w-md rounded-3xl shadow-2xl relative my-auto flex flex-col max-h-[92dvh] overflow-hidden">
        <div className="flex items-center gap-3 px-6 pt-6 pb-3 shrink-0">
          <h3 className="text-base sm:text-lg font-extrabold text-slate-800">
            {AR.profilePhoto.cropTitle}
          </h3>
          <button
            type="button"
            aria-label={AR.common.close}
            onClick={requestClose}
            className="ms-auto text-slate-400 hover:text-slate-600 transition p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pb-3 flex justify-center shrink-0">
          <div
            ref={stageRef}
            data-testid="crop-stage"
            className="relative overflow-hidden bg-slate-900 rounded-2xl shrink-0 touch-none select-none cursor-grab active:cursor-grabbing"
            style={{ width: stagePx, height: stagePx, touchAction: 'none' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
          >
            <canvas
              ref={stageCanvasRef}
              width={image.width}
              height={image.height}
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 max-w-none"
              style={{
                width: image.width,
                height: image.height,
                transform: `translate(-50%, -50%) translate(${state.offsetX}px, ${state.offsetY}px) scale(${scale})`,
                transformOrigin: 'center center',
              }}
            />
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div
                className="rounded-full ring-2 ring-white/80"
                style={{
                  width: stagePx,
                  height: stagePx,
                  boxShadow: '0 0 0 9999px rgba(2, 12, 27, 0.55)',
                }}
              />
            </div>
          </div>
        </div>

        <div className="sticky bottom-0 shrink-0 bg-white/80 backdrop-blur px-6 py-4 space-y-3 border-t border-slate-100">
          <div className="flex items-center gap-3">
            <label htmlFor="crop-zoom" className="text-xs font-bold text-slate-700 shrink-0">
              {AR.profilePhoto.zoomLabel}
            </label>
            <input
              id="crop-zoom"
              type="range"
              min={1}
              max={cap}
              step={0.01}
              value={state.zoom}
              onChange={(event) => handleSlider(Number(event.target.value))}
              className="w-full accent-mnu-500"
            />
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">{AR.profilePhoto.cropHint}</p>
          {error && (
            <p role="alert" className="text-[11px] font-bold text-rose-600">
              {error}
            </p>
          )}
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={requestClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
            >
              {AR.profilePhoto.cancel}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-mnu-500 hover:bg-mnu-600 disabled:opacity-60 text-white text-xs font-bold transition shadow-md cursor-pointer"
            >
              {saving && <RefreshCw className="w-4 h-4 animate-spin" />}
              {AR.profilePhoto.savePhoto}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={discardOpen}
        title={AR.profilePhoto.discardTitle}
        message={AR.profilePhoto.discardBody}
        loading={false}
        confirmLabel={AR.profilePhoto.discardAction}
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </div>
  );
}
