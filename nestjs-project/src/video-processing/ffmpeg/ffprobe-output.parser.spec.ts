import { InvalidVideoFileException } from '../video-processing.exceptions';
import { parseFfprobeOutput } from './ffprobe-output.parser';

const mp4Output = {
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      avg_frame_rate: '30000/1001',
    },
    { codec_type: 'audio', codec_name: 'aac' },
  ],
  format: {
    duration: '12.345678',
    bit_rate: '4500000',
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  },
};

describe('parseFfprobeOutput', () => {
  it('should extract duration and metadata from a typical MP4', () => {
    const result = parseFfprobeOutput(JSON.stringify(mp4Output));

    expect(result).toEqual({
      durationSeconds: 12.346,
      metadata: {
        width: 1920,
        height: 1080,
        videoCodec: 'h264',
        audioCodec: 'aac',
        bitRate: 4500000,
        formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
        frameRate: 29.97,
      },
    });
  });

  it('should leave audioCodec null for a video without audio', () => {
    const result = parseFfprobeOutput(
      JSON.stringify({ ...mp4Output, streams: [mp4Output.streams[0]] }),
    );

    expect(result.metadata.audioCodec).toBeNull();
  });

  it('should reject an audio-only file', () => {
    expect(() =>
      parseFfprobeOutput(
        JSON.stringify({ ...mp4Output, streams: [mp4Output.streams[1]] }),
      ),
    ).toThrow(InvalidVideoFileException);
  });

  it('should reject a missing duration', () => {
    expect(() =>
      parseFfprobeOutput(JSON.stringify({ ...mp4Output, format: {} })),
    ).toThrow(InvalidVideoFileException);
  });

  it('should reject output that is not JSON', () => {
    expect(() => parseFfprobeOutput('')).toThrow(InvalidVideoFileException);
  });
});
