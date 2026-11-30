import { isSourceLargeEnough, workingCopySize } from './cropGeometry';

/**
 * Crop load path (003 research §3): pre-flights run BEFORE any decode — HEIC
 * rejection (M19) and the 15 MB file cap (M18) — then an EXIF-normalised decode
 * (M4), the Q5-B shorter-side ≥256 check (§4), and a single draw onto the
 * bounded working copy the crop dialog operates on.
 */

export type CropLoadErrorCode = 'heic' | 'too-large' | 'too-small' | 'unreadable';

export class CropLoadError extends Error {
  readonly code: CropLoadErrorCode;

  constructor(code: CropLoadErrorCode) {
    super(code);
    this.name = 'CropLoadError';
    this.code = code;
  }
}

export interface LoadedCropImage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export const MAX_CROP_FILE_BYTES = 15 * 1024 * 1024;

type DecodedSource = {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
};

async function decodeWithImg(file: File): Promise<DecodedSource> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('image-decode-failed'));
      image.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function decodeImage(file: File): Promise<DecodedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      } as ImageBitmapOptions);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Fall through to the <img> decode (which applies EXIF orientation by default).
    }
  }
  return decodeWithImg(file);
}

export async function loadCropImage(file: File): Promise<LoadedCropImage> {
  if (
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    /\.hei[cf]$/i.test(file.name)
  ) {
    throw new CropLoadError('heic');
  }
  if (file.size > MAX_CROP_FILE_BYTES) {
    throw new CropLoadError('too-large');
  }

  let decoded: DecodedSource;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new CropLoadError('unreadable');
  }

  try {
    if (!decoded.width || !decoded.height) {
      throw new CropLoadError('unreadable');
    }
    if (!isSourceLargeEnough(decoded.width, decoded.height)) {
      throw new CropLoadError('too-small');
    }
    const size = workingCopySize(decoded.width, decoded.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new CropLoadError('unreadable');
    }
    context.drawImage(decoded.source, 0, 0, size.width, size.height);
    return { canvas, width: size.width, height: size.height };
  } finally {
    decoded.close();
  }
}
