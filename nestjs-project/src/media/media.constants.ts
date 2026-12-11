export const MEDIA_BINARIES = {
  FFPROBE: 'ffprobe',
  FFMPEG: 'ffmpeg',
} as const;

export const THUMBNAIL_WIDTH_PX = 1280;

/** Message ffprobe/ffmpeg print when the input is not decodable media. */
export const FFMPEG_INVALID_DATA_MARKER =
  'Invalid data found when processing input';

/** Placeholder that replaces the (signed) input URL in error messages. */
export const REDACTED_INPUT = '<input>';
