import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import {
  FFMPEG_INVALID_DATA_MARKER,
  MEDIA_BINARIES,
  REDACTED_INPUT,
  THUMBNAIL_WIDTH_PX,
} from './media.constants';

export interface MediaInfo {
  duration_seconds: number;
  width: number;
  height: number;
  video_codec: string;
  audio_codec: string | null;
  container_format: string;
}

/**
 * The input is not a usable video. Retrying cannot fix it, so callers treat it
 * as a permanent failure; any other error from this module is transient.
 */
export class InvalidMediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMediaError';
  }
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string };
}

interface ProcessResult {
  exitCode: number | null;
  stdout: Buffer;
  stderr: string;
}

const parseDuration = (value: string | undefined): number | null => {
  const seconds = Number(value);
  return value !== undefined && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : null;
};

/** Converts `ffprobe -print_format json -show_format -show_streams` output. */
export function parseMediaInfo(rawJson: string): MediaInfo {
  const output = JSON.parse(rawJson) as ProbeOutput;
  const streams = output.streams ?? [];

  // Cover art inside audio files shows up as a video stream flagged attached_pic.
  const video = streams.find(
    (stream) =>
      stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1,
  );
  if (!video?.codec_name || !video.width || !video.height) {
    throw new InvalidMediaError('No video stream found');
  }

  const duration =
    parseDuration(output.format?.duration) ?? parseDuration(video.duration);
  if (duration === null) {
    throw new InvalidMediaError('Media duration is unknown');
  }

  const containerFormat = output.format?.format_name;
  if (!containerFormat) {
    throw new InvalidMediaError('Container format is unknown');
  }

  const audio = streams.find((stream) => stream.codec_type === 'audio');

  return {
    duration_seconds: duration,
    width: video.width,
    height: video.height,
    video_codec: video.codec_name,
    audio_codec: audio?.codec_name ?? null,
    container_format: containerFormat,
  };
}

/** Maps a failed ffprobe/ffmpeg run to a permanent or a transient error. */
export function toMediaFailure(
  binary: string,
  exitCode: number | null,
  stderr: string,
): Error {
  const detail = stderr.trim();
  if (detail.includes(FFMPEG_INVALID_DATA_MARKER)) {
    return new InvalidMediaError(detail);
  }
  return new Error(`${binary} exited with code ${exitCode}: ${detail}`);
}

@Injectable()
export class MediaProbeService {
  async probe(url: string): Promise<MediaInfo> {
    const result = await this.run(
      MEDIA_BINARIES.FFPROBE,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        url,
      ],
      url,
    );
    if (result.exitCode !== 0) {
      throw toMediaFailure(
        MEDIA_BINARIES.FFPROBE,
        result.exitCode,
        result.stderr,
      );
    }
    return parseMediaInfo(result.stdout.toString('utf8'));
  }

  /** Returns one JPEG frame at `atSeconds`, scaled to 1280 px wide. */
  async extractThumbnail(url: string, atSeconds: number): Promise<Buffer> {
    const result = await this.run(
      MEDIA_BINARIES.FFMPEG,
      [
        '-v',
        'error',
        '-ss',
        atSeconds.toFixed(3),
        '-i',
        url,
        '-frames:v',
        '1',
        '-vf',
        `scale=${THUMBNAIL_WIDTH_PX}:-2`,
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      url,
    );
    if (result.exitCode !== 0) {
      throw toMediaFailure(
        MEDIA_BINARIES.FFMPEG,
        result.exitCode,
        result.stderr,
      );
    }
    if (result.stdout.length === 0) {
      throw new Error(`${MEDIA_BINARIES.FFMPEG} produced no thumbnail frame`);
    }
    return result.stdout;
  }

  /** Runs a binary without a shell; the signed URL is kept out of stderr. */
  private run(
    binary: string,
    args: string[],
    input: string,
  ): Promise<ProcessResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const stdout: Buffer[] = [];
      let stderr = '';

      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (exitCode) =>
        resolve({
          exitCode,
          stdout: Buffer.concat(stdout),
          stderr: stderr.split(input).join(REDACTED_INPUT),
        }),
      );
    });
  }
}
