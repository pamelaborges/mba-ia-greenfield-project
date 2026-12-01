import { rm } from 'fs/promises';
import { dirname } from 'path';
import { Test } from '@nestjs/testing';
import {
  generateFakeVideo,
  generateSampleVideo,
} from '../../test/video-fixtures';
import {
  FfmpegTimeoutException,
  InvalidVideoFileException,
} from '../video-processing.exceptions';
import { FfmpegService } from './ffmpeg.service';

describe('FfmpegService (integration, real binaries)', () => {
  let ffmpeg: FfmpegService;
  let samplePath: string;
  let fakePath: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [FfmpegService],
    }).compile();
    ffmpeg = module.get(FfmpegService);
    samplePath = await generateSampleVideo({
      durationSeconds: 3,
      width: 320,
      height: 240,
    });
    fakePath = await generateFakeVideo();
  }, 30000);

  afterAll(async () => {
    await rm(dirname(samplePath), { recursive: true, force: true });
    await rm(dirname(fakePath), { recursive: true, force: true });
  });

  it('probe returns duration and dimensions of a real video', async () => {
    const result = await ffmpeg.probe(samplePath);

    expect(result.durationSeconds).toBeGreaterThanOrEqual(2.9);
    expect(result.durationSeconds).toBeLessThanOrEqual(3.1);
    expect(result.metadata).toMatchObject({
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
  });

  it('extractThumbnail returns a JPEG frame', async () => {
    const jpeg = await ffmpeg.extractThumbnail(samplePath, 1);

    expect(jpeg.length).toBeGreaterThan(0);
    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('probe rejects a file that is not a video', async () => {
    await expect(ffmpeg.probe(fakePath)).rejects.toBeInstanceOf(
      InvalidVideoFileException,
    );
  });

  it('kills the process and rejects when the timeout is exceeded', async () => {
    await expect(
      ffmpeg.extractThumbnail(samplePath, 1, { timeoutMs: 1 }),
    ).rejects.toBeInstanceOf(FfmpegTimeoutException);
  });
});
