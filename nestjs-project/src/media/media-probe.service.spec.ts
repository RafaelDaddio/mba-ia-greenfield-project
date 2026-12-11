import {
  InvalidMediaError,
  parseMediaInfo,
  toMediaFailure,
} from './media-probe.service';

// Trimmed from real `ffprobe -v error -print_format json -show_format
// -show_streams` output (ffmpeg 5.1.9) of lavfi-generated fixtures.
const H264_STREAM = {
  index: 0,
  codec_name: 'h264',
  codec_type: 'video',
  width: 640,
  height: 360,
  duration: '3.000000',
  disposition: { default: 1, attached_pic: 0 },
};
const AAC_STREAM = {
  index: 1,
  codec_name: 'aac',
  codec_type: 'audio',
  sample_rate: '44100',
  channels: 1,
  duration: '3.000000',
  disposition: { default: 1, attached_pic: 0 },
};
const MP4_FORMAT = {
  filename: 'fx_av.mp4',
  nb_streams: 2,
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  duration: '3.000000',
  size: '51230',
};

// JSON.stringify drops undefined fields, mimicking ffprobe omitting them.
const FORMAT_NO_DURATION = { ...MP4_FORMAT, duration: undefined };

const probeJson = (streams: object[], format: object = MP4_FORMAT): string =>
  JSON.stringify({ streams, format });

describe('MediaProbeService', () => {
  describe('parseMediaInfo', () => {
    it('should read duration, dimensions, codecs and container of a video with audio', () => {
      const info = parseMediaInfo(probeJson([H264_STREAM, AAC_STREAM]));

      expect(info).toEqual({
        duration_seconds: 3,
        width: 640,
        height: 360,
        video_codec: 'h264',
        audio_codec: 'aac',
        container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      });
    });

    it('should return audio_codec null for a video without audio', () => {
      const info = parseMediaInfo(probeJson([H264_STREAM]));

      expect(info.audio_codec).toBeNull();
      expect(info.video_codec).toBe('h264');
    });

    it('should throw InvalidMediaError for a file without a video stream', () => {
      expect(() => parseMediaInfo(probeJson([AAC_STREAM]))).toThrow(
        InvalidMediaError,
      );
    });

    it('should not count cover art (attached_pic) as a video stream', () => {
      const coverArt = {
        ...H264_STREAM,
        codec_name: 'mjpeg',
        disposition: { default: 0, attached_pic: 1 },
      };

      expect(() => parseMediaInfo(probeJson([AAC_STREAM, coverArt]))).toThrow(
        InvalidMediaError,
      );
    });

    it('should fall back to the video stream duration when the container has none', () => {
      const info = parseMediaInfo(
        probeJson([{ ...H264_STREAM, duration: '2.5' }], FORMAT_NO_DURATION),
      );

      expect(info.duration_seconds).toBe(2.5);
    });

    it('should throw InvalidMediaError when no duration is known', () => {
      const streamWithoutDuration = { ...H264_STREAM, duration: undefined };

      expect(() =>
        parseMediaInfo(probeJson([streamWithoutDuration], FORMAT_NO_DURATION)),
      ).toThrow(InvalidMediaError);
    });
  });

  describe('toMediaFailure', () => {
    it('should classify undecodable input as InvalidMediaError', () => {
      const error = toMediaFailure(
        'ffprobe',
        1,
        '<input>: Invalid data found when processing input\n',
      );

      expect(error).toBeInstanceOf(InvalidMediaError);
    });

    it('should classify an HTTP failure as a transient error', () => {
      const error = toMediaFailure(
        'ffprobe',
        1,
        '<input>: Server returned 403 Forbidden (access denied)\n',
      );

      expect(error).not.toBeInstanceOf(InvalidMediaError);
      expect(error.message).toContain('ffprobe exited with code 1');
      expect(error.message).toContain('403 Forbidden');
    });
  });
});
