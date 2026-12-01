import { execFile } from 'child_process';
import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface SampleVideoOptions {
  durationSeconds?: number;
  width?: number;
  height?: number;
}

// Generates a short real MP4 (test pattern + sine tone) with the ffmpeg binary
// available in the dev/test image, for worker and e2e suites.
export async function generateSampleVideo({
  durationSeconds = 3,
  width = 320,
  height = 240,
}: SampleVideoOptions = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'streamtube-video-'));
  const path = join(dir, 'sample.mp4');
  await execFileAsync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${durationSeconds}:size=${width}x${height}:rate=25`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${durationSeconds}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    '-movflags',
    '+faststart',
    path,
  ]);
  return path;
}

// A file with a video extension that is not a video at all.
export async function generateFakeVideo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'streamtube-fake-'));
  const path = join(dir, 'fake.mp4');
  await writeFile(path, 'this is plain text, not a video\n'.repeat(64));
  return path;
}
