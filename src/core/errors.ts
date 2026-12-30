// Stable codes cross the Worker boundary; only the UI translates them.
export const errorCodes = [
  "pulseSettings",
  "videoExport",
  "videoSize",
  "mp4Unsupported",
  "storedProfiles",
  "prepare",
  "fileType",
  "fileSize",
  "decode",
  "inputPixels",
  "outputPixels",
  "canvasBrowser",
  "canvas",
  "imageExport",
  "sampleMissing",
  "sampleLoad",
  "workerStopped",
  "workerRestart",
  "dimensions",
  "reloadImage",
  "processing",
  "recipeSize",
  "recipeJson",
  "profileName",
  "profileLimit",
  "profileSave",
  "unknown",
  "language",
  "recipeObject",
  "recipeWidth",
  "recipeWidthInteger",
  "recipePalette",
  "recipePaletteEnds",
  "recipeCurve",
  "recipeCurvePoint",
  "recipeCurveAxis",
  "recipeCurveEnds",
  "recipeContrast",
  "recipeScreen",
  "recipeDitherMethod",
  "recipeBayerSize",
  "recipeCellSize",
  "recipePairs",
  "recipeProtection",
  "recipeBlur",
  "recipeShadows",
  "recipeSignature",
  "recipePreserveColors",
  "recipeVersion",
  "recipeProfile",
  "recipeProfileVersion",
  "recipeVersionInteger",
  "recipeOrder",
  "recipeColor",
] as const;
export type ErrorCode = (typeof errorCodes)[number];
export type RecipeErrorCode = Extract<ErrorCode, `recipe${string}`>;
export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.name = "AppError";
    this.code = code;
  }
}

export class InputImageSizeError extends AppError {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    super("inputPixels");
    this.width = width;
    this.height = height;
  }
}
