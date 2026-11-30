// Worker-side errors. They never reach HTTP: the processor maps them to the
// failure_reason persisted on the video (TD-11).

/** The source is not a usable video — retrying cannot help. */
export class InvalidVideoFileException extends Error {
  constructor(detail: string) {
    super(`Invalid video file: ${detail}`);
    this.name = 'InvalidVideoFileException';
  }
}

/** FFmpeg/ffprobe failed for a reason that may be transient (I/O, network). */
export class FfmpegProcessException extends Error {
  constructor(binary: string, exitCode: number | null, stderr: string) {
    super(`${binary} exited with code ${exitCode}: ${stderr.trim()}`);
    this.name = 'FfmpegProcessException';
  }
}

export class FfmpegTimeoutException extends Error {
  constructor(binary: string, timeoutMs: number) {
    super(`${binary} timed out after ${timeoutMs} ms`);
    this.name = 'FfmpegTimeoutException';
  }
}
