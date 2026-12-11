export abstract class DomainException extends Error {
  constructor(
    public readonly errorCode: string,
    public readonly httpStatus: number,
    message: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class EmailAlreadyExistsException extends DomainException {
  constructor() {
    super('EMAIL_ALREADY_EXISTS', 409, 'Email is already registered');
  }
}

export class InvalidCredentialsException extends DomainException {
  constructor() {
    super('INVALID_CREDENTIALS', 401, 'Invalid email or password');
  }
}

export class EmailNotConfirmedException extends DomainException {
  constructor() {
    super('EMAIL_NOT_CONFIRMED', 403, 'Email address has not been confirmed');
  }
}

export class InvalidTokenException extends DomainException {
  constructor() {
    super('INVALID_TOKEN', 401, 'Token is invalid');
  }
}

export class TokenExpiredException extends DomainException {
  constructor() {
    super('TOKEN_EXPIRED', 401, 'Token has expired');
  }
}

export class TokenReuseDetectedException extends DomainException {
  constructor() {
    super(
      'TOKEN_REUSE_DETECTED',
      401,
      'Token reuse detected — all sessions revoked',
    );
  }
}

export class UnsupportedContentTypeException extends DomainException {
  constructor() {
    super(
      'UNSUPPORTED_CONTENT_TYPE',
      400,
      'Only video files (content type video/*) can be uploaded',
    );
  }
}

export class VideoTooLargeException extends DomainException {
  constructor() {
    super('VIDEO_TOO_LARGE', 400, 'Videos larger than 10 GiB are not accepted');
  }
}

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class VideoNotInDraftException extends DomainException {
  constructor() {
    super('VIDEO_NOT_IN_DRAFT', 409, 'Video is no longer accepting uploads');
  }
}

export class PartNumberOutOfRangeException extends DomainException {
  constructor(partCount: number) {
    super(
      'PART_NUMBER_OUT_OF_RANGE',
      400,
      `Part numbers must be between 1 and ${partCount}`,
    );
  }
}

export class UploadIncompleteException extends DomainException {
  constructor(missingParts: number[]) {
    super(
      'UPLOAD_INCOMPLETE',
      409,
      `Upload is missing parts: ${missingParts.join(', ')}`,
    );
  }
}

export class UploadSizeMismatchException extends DomainException {
  constructor(expected: number, actual: number) {
    super(
      'UPLOAD_SIZE_MISMATCH',
      409,
      `Uploaded parts total ${actual} bytes, but ${expected} were declared`,
    );
  }
}
