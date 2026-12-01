import { spawn } from 'child_process';
import { Injectable } from '@nestjs/common';
import {
  FfmpegProcessException,
  FfmpegTimeoutException,
  InvalidVideoFileException,
} from '../video-processing.exceptions';
import {
  parseFfprobeOutput,
  type VideoProbeResult,
} from './ffprobe-output.parser';

export const DEFAULT_FFMPEG_TIMEOUT_MS = 10 * 60 * 1000;
const STDERR_LIMIT = 4000;

// ffprobe/ffmpeg messages that mean the input itself is not a video.
const INVALID_INPUT_PATTERNS = [
  /Invalid data found when processing input/i,
  /moov atom not found/i,
  /could not find codec parameters/i,
  /Output file (#0 )?does not contain any stream/i,
];

export interface FfmpegRunOptions {
  timeoutMs?: number;
}

interface RunResult {
  stdout: Buffer;
  stderr: string;
}

/**
 * Thin wrapper over the ffprobe/ffmpeg binaries installed in the worker image
 * (TD-07: direct `child_process.spawn`, raw stderr preserved for diagnosis).
 * `input` may be a local path or an HTTP(S) URL — the worker passes a
 * presigned URL so FFmpeg reads only the byte ranges it needs (TD-08).
 */
@Injectable()
export class FfmpegService {
  async probe(
    input: string,
    options: FfmpegRunOptions = {},
  ): Promise<VideoProbeResult> {
    const { stdout } = await this.run(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        input,
      ],
      options,
    );
    return parseFfprobeOutput(stdout.toString('utf8'));
  }

  async extractThumbnail(
    input: string,
    atSeconds: number,
    options: FfmpegRunOptions = {},
  ): Promise<Buffer> {
    const { stdout } = await this.run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        atSeconds.toFixed(3),
        '-i',
        input,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      options,
    );
    if (stdout.length === 0) {
      throw new InvalidVideoFileException('no frame could be extracted');
    }
    return stdout;
  }

  private run(
    binary: string,
    args: string[],
    { timeoutMs = DEFAULT_FFMPEG_TIMEOUT_MS }: FfmpegRunOptions,
  ): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks: Buffer[] = [];
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < STDERR_LIMIT) stderr += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) {
          reject(new FfmpegTimeoutException(binary, timeoutMs));
        } else if (code !== 0) {
          reject(
            INVALID_INPUT_PATTERNS.some((p) => p.test(stderr))
              ? new InvalidVideoFileException(stderr.trim())
              : new FfmpegProcessException(binary, code, stderr),
          );
        } else {
          resolve({ stdout: Buffer.concat(chunks), stderr });
        }
      });
    });
  }
}
