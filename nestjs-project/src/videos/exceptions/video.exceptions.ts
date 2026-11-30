import { DomainException } from '../../common/exceptions/domain.exception';

// HTTP-facing video errors (### Error Catalog of phase-03-videos).

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class FileTooLargeException extends DomainException {
  constructor(maxFileSizeBytes: number) {
    super(
      'FILE_TOO_LARGE',
      413,
      `File exceeds the maximum size of ${maxFileSizeBytes} bytes`,
    );
  }
}

export class UnsupportedVideoTypeException extends DomainException {
  constructor(contentType: string) {
    super(
      'UNSUPPORTED_VIDEO_TYPE',
      415,
      `Content type "${contentType}" is not a supported video type`,
    );
  }
}

export class VideoNotInDraftException extends DomainException {
  constructor() {
    super('VIDEO_NOT_IN_DRAFT', 409, 'Video upload is no longer open');
  }
}

export class UploadIncompleteException extends DomainException {
  constructor(received: number, expected: number) {
    super(
      'UPLOAD_INCOMPLETE',
      409,
      `Upload is incomplete: ${received} of ${expected} parts received`,
    );
  }
}

export class UploadSizeMismatchException extends DomainException {
  constructor() {
    super(
      'UPLOAD_SIZE_MISMATCH',
      422,
      'Uploaded file size does not match the declared size',
    );
  }
}

export class VideoNotReadyException extends DomainException {
  constructor() {
    super('VIDEO_NOT_READY', 409, 'Video is not ready yet');
  }
}
