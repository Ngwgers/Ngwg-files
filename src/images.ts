import sharp from "sharp";
import type { ImagePresentation } from "./markdown.ts";

export interface ImagesConfig {
  progressive?: boolean;
  resize?: { width?: number; height?: number; fit?: "cover" | "contain" | "fill" | "inside" | "outside" };
  widths?: number[];
  sizes?: string;
  format?: "original" | "jpeg" | "png" | "webp" | "avif";
  quality?: number;
}

const FORMATS = ["original", "jpeg", "png", "webp", "avif"];
const FITS = ["cover", "contain", "fill", "inside", "outside"];

function invalid(field: string): never {
  throw new Error(`Invalid plugins.files.option.images.${field} in ngwg.yaml; use the image option types documented in Ngwg-files/docs/images.md, then rerun ngwg build.`);
}

function dimension(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 16384) invalid(field);
  return value as number;
}

export function resolveImagesConfig(raw: unknown, progressiveImage: unknown = false): ImagesConfig {
  if (progressiveImage !== undefined && typeof progressiveImage !== "boolean") {
    throw new Error("Invalid plugins.files.option.progressive_image in ngwg.yaml; use a boolean value.");
  }
  if (raw === undefined) return { progressive: progressiveImage === true };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid("configuration");
  const value = raw as Record<string, any>;
  const result: ImagesConfig = { progressive: progressiveImage === true };
  if (value.resize !== undefined) {
    if (!value.resize || typeof value.resize !== "object" || Array.isArray(value.resize)) invalid("resize");
    const width = dimension(value.resize.width, "resize.width");
    const height = dimension(value.resize.height, "resize.height");
    if (!width && !height) invalid("resize");
    if (value.resize.fit !== undefined && !FITS.includes(value.resize.fit)) invalid("resize.fit");
    result.resize = { width, height, fit: value.resize.fit ?? "inside" };
  }
  if (value.widths !== undefined) {
    if (!Array.isArray(value.widths) || value.widths.length > 12) invalid("widths");
    result.widths = [...new Set<number>(value.widths.map((width: unknown) => dimension(width, "widths") ?? invalid("widths")))].sort((a, b) => a - b);
  }
  if (value.sizes !== undefined) {
    if (typeof value.sizes !== "string" || !value.sizes.trim()) invalid("sizes");
    result.sizes = value.sizes;
  }
  if (value.format !== undefined) {
    if (!FORMATS.includes(value.format)) invalid("format");
    result.format = value.format;
  }
  if (value.quality !== undefined) {
    if (!Number.isInteger(value.quality) || value.quality < 1 || value.quality > 100) invalid("quality");
    result.quality = value.quality;
  }
  return result;
}

export interface ImageVariant {
  bytes: Uint8Array;
  width: number;
  height: number;
  format: string;
}

export interface ProcessedImage {
  dimensions?: ImagePresentation;
  primary?: ImageVariant;
  responsive: ImageVariant[];
}

/** Default processing reads metadata only; explicit options enable encoding. */
export async function processImage(bytes: Uint8Array, config: ImagesConfig): Promise<ProcessedImage> {
  let metadata;
  const transform = !!config.resize || !!config.widths?.length || (config.format !== undefined && config.format !== "original") || config.quality !== undefined;
  try {
    metadata = await sharp(bytes, { animated: true }).metadata();
  } catch (error) {
    if (transform) throw error;
    return { responsive: [] };
  }
  const size = metadata.autoOrient ?? { width: metadata.width, height: metadata.height };
  const width = size.width;
  const height = metadata.pageHeight ?? size.height;
  const dimensions = width && height ? { width, height } : undefined;
  if (!transform && metadata.format === "svg") return { dimensions, responsive: [] };
  const originalFormat = ["jpeg", "png", "webp", "avif", "gif", "tiff"].includes(metadata.format ?? "")
    ? metadata.format
    : undefined;
  const format = config.format && config.format !== "original"
    ? config.format
    : originalFormat ?? "jpeg";
  const quality = config.quality ?? (!originalFormat && (!config.format || config.format === "original") ? 90 : undefined);
  const progressive = config.progressive === true && ["jpeg", "png", "gif"].includes(format);
  if (!transform && !progressive) return { dimensions, responsive: [] };
  const encode = async (responsiveWidth?: number): Promise<ImageVariant> => {
    let pipeline = sharp(bytes, { animated: true }).autoOrient();
    if (responsiveWidth) pipeline = pipeline.resize({ width: responsiveWidth, withoutEnlargement: true });
    else if (config.resize) pipeline = pipeline.resize({ ...config.resize, withoutEnlargement: true });
    const outputOptions = progressive
      ? { quality, progressive: true }
      : { quality };
    const { data, info } = await pipeline.toFormat(format as sharp.AvailableFormatInfo["id"], outputOptions).toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.pageHeight ?? info.height, format: info.format };
  };
  const primary = config.resize || (config.format && config.format !== "original") || config.quality !== undefined || progressive
    ? await encode()
    : undefined;
  const responsive: ImageVariant[] = [];
  for (const requested of config.widths ?? []) {
    const variant = await encode(requested);
    if (!responsive.some((existing) => existing.width === variant.width)) responsive.push(variant);
  }
  return { dimensions: primary ? { width: primary.width, height: primary.height } : dimensions, primary, responsive };
}
