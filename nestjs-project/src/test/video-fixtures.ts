import { execFile } from 'child_process';
import { randomBytes, randomUUID } from 'crypto';
import { readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface VideoFixtureOptions {
  durationSeconds?: number;
  width?: number;
  height?: number;
  withAudio?: boolean;
}

/**
 * Builds a small H.264 MP4 with ffmpeg's lavfi test sources. The moov atom is
 * left at the end (no faststart), like most uploads, so readers must seek.
 */
export async function generateVideoFixture(
  options: VideoFixtureOptions = {},
): Promise<Buffer> {
  const {
    durationSeconds = 3,
    width = 426,
    height = 240,
    withAudio = true,
  } = options;
  const path = join(tmpdir(), `video-fixture-${randomUUID()}.mp4`);
  const args = [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${durationSeconds}:size=${width}x${height}:rate=25`,
  ];
  if (withAudio) {
    args.push(
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSeconds}`,
      '-c:a',
      'aac',
    );
  }
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', path);

  try {
    await execFileAsync('ffmpeg', args);
    return await readFile(path);
  } finally {
    await rm(path, { force: true });
  }
}

/** Random bytes that no demuxer recognizes. */
export function generateInvalidFixture(sizeBytes = 64 * 1024): Buffer {
  return randomBytes(sizeBytes);
}
