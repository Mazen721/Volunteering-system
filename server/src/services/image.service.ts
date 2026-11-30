import sharp from 'sharp';
import type { Metadata as SharpMetadata, Sharp } from 'sharp';
import {
  NEWS_IMAGE_MAX_DIMENSION,
  NEWS_IMAGE_MAX_FRAMES,
  NEWS_IMAGE_MAX_PIXELS,
} from '../constants/enums.js';
import { AppError } from '../utils/errors.js';

/**
 * Shared sharp decode-verify / re-encode core (003 research §1), extracted
 * from the 002 news pipeline so both features share ONE security-sensitive
 * decode path. Every failure is a coded AppError 400 carrying the caller's
 * per-feature Arabic messages.
 */
export interface ImagePipelineMessages {
  unsupportedFormat: string;
  emptyData: string;
  undecodable: string;
  formatMismatch: string;
  dimensionsTooLarge: string;
  pixelsTooLarge: string;
  framesTooLarge: string;
  storedTooLarge: string;
}

export interface DecodedImage {
  buffer: Buffer;
  metadata: SharpMetadata;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Data-URL format gate + base64 decode + sharp metadata decode-verify: the
 * bytes must actually decode, the decoded format must match the declared
 * one, and the shared input caps (8192px / 40MP / 100 frames) are enforced
 * from metadata BEFORE any pixel decode.
 */
export async function decodeAndVerifyImage(
  dataUrl: string,
  options: { declaredFormats: readonly string[]; messages: ImagePipelineMessages }
): Promise<DecodedImage> {
  const { declaredFormats, messages } = options;
  const pattern = new RegExp(
    `^data:image\\/(${declaredFormats.map(escapeRegExp).join('|')});base64,([A-Za-z0-9+/]+={0,2})$`
  );
  const match = pattern.exec(dataUrl);
  if (!match) {
    throw new AppError(400, messages.unsupportedFormat);
  }
  const declaredFormat = match[1] ?? '';
  const buffer = Buffer.from(match[2] ?? '', 'base64');
  if (buffer.length === 0) {
    throw new AppError(400, messages.emptyData);
  }

  let metadata: SharpMetadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw new AppError(400, messages.undecodable);
  }
  if (!metadata.format || metadata.format !== declaredFormat) {
    throw new AppError(400, messages.formatMismatch);
  }
  if (!metadata.width || !metadata.height) {
    throw new AppError(400, messages.undecodable);
  }
  if (metadata.width > NEWS_IMAGE_MAX_DIMENSION || metadata.height > NEWS_IMAGE_MAX_DIMENSION) {
    throw new AppError(400, messages.dimensionsTooLarge);
  }
  if (metadata.width * metadata.height > NEWS_IMAGE_MAX_PIXELS) {
    throw new AppError(400, messages.pixelsTooLarge);
  }
  if ((metadata.pages ?? 1) > NEWS_IMAGE_MAX_FRAMES) {
    throw new AppError(400, messages.framesTooLarge);
  }

  return { buffer, metadata };
}

/**
 * Applies the caller's transform to a sharp pipeline over the decoded bytes,
 * re-encodes as JPEG (which strips EXIF/metadata), and enforces the stored
 * data-URL length cap. `animated: false` pins the first frame of animated
 * inputs; `animated: true` preserves the news behaviour.
 */
export async function encodeJpegDataUrl(
  buffer: Buffer,
  options: {
    animated?: boolean;
    transform: (pipeline: Sharp) => Sharp;
    quality: number;
    maxLength: number;
    messages: ImagePipelineMessages;
  }
): Promise<string> {
  const { animated = true, transform, quality, maxLength, messages } = options;
  let encoded: Buffer;
  try {
    encoded = await transform(sharp(buffer, { animated })).jpeg({ quality }).toBuffer();
  } catch {
    throw new AppError(400, messages.undecodable);
  }

  const stored = `data:image/jpeg;base64,${encoded.toString('base64')}`;
  if (stored.length > maxLength) {
    throw new AppError(400, messages.storedTooLarge);
  }
  return stored;
}
