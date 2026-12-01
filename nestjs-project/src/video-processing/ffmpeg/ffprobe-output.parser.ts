import type { VideoMetadata } from '../../videos/entities/video.entity';
import { InvalidVideoFileException } from '../video-processing.exceptions';

export interface VideoProbeResult {
  durationSeconds: number;
  metadata: VideoMetadata;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; bit_rate?: string; format_name?: string };
}

const toNumber = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// ffprobe reports frame rates as fractions ("30000/1001").
const parseFrameRate = (value: string | undefined): number | null => {
  if (!value) return null;
  const [num, den] = value.split('/').map(Number);
  if (!Number.isFinite(num) || !den) return null;
  return Math.round((num / den) * 1000) / 1000;
};

export function parseFfprobeOutput(raw: string): VideoProbeResult {
  let output: FfprobeOutput;
  try {
    output = JSON.parse(raw) as FfprobeOutput;
  } catch {
    throw new InvalidVideoFileException('ffprobe produced no readable output');
  }

  const streams = output.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video) {
    throw new InvalidVideoFileException('no video stream found');
  }
  const audio = streams.find((s) => s.codec_type === 'audio');

  const durationSeconds =
    toNumber(output.format?.duration) ?? toNumber(video.duration);
  if (durationSeconds === null || durationSeconds <= 0) {
    throw new InvalidVideoFileException('duration is missing or not positive');
  }

  return {
    durationSeconds: Math.round(durationSeconds * 1000) / 1000,
    metadata: {
      width: video.width ?? null,
      height: video.height ?? null,
      videoCodec: video.codec_name ?? null,
      audioCodec: audio?.codec_name ?? null,
      bitRate: toNumber(output.format?.bit_rate),
      formatName: output.format?.format_name ?? null,
      frameRate:
        parseFrameRate(video.avg_frame_rate) ??
        parseFrameRate(video.r_frame_rate),
    },
  };
}
