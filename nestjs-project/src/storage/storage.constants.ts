export const S3_CLIENTS = {
  INTERNAL: Symbol('S3_INTERNAL_CLIENT'),
  PUBLIC: Symbol('S3_PUBLIC_CLIENT'),
} as const;

export const S3_ERROR_NAMES = {
  NO_SUCH_UPLOAD: 'NoSuchUpload',
} as const;
