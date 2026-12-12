/** Lifetime of the internal URL ffprobe/ffmpeg read the original through. */
export const SOURCE_URL_EXPIRATION_SECONDS = 3600;

/** The thumbnail frame is taken at 10% of the duration (phase-03-videos/TD-12). */
export const THUMBNAIL_POSITION_RATIO = 0.1;

export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg';

export const thumbnailKey = (videoId: string): string =>
  `videos/${videoId}/thumbnail.jpg`;
