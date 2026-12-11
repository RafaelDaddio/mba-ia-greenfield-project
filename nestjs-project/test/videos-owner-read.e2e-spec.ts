import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { Channel } from '../src/channels/entities/channel.entity';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { User } from '../src/users/entities/user.entity';
import {
  Video,
  VideoFailureReason,
  VideoStatus,
} from '../src/videos/entities/video.entity';
import { createVideosTestApp, registerConfirmAndLogin } from './helpers/videos';

const INTERNAL_FIELDS = [
  'id',
  'channel_id',
  'storage_key',
  'thumbnail_key',
  'upload_id',
];
const STATUSES = [
  VideoStatus.DRAFT,
  VideoStatus.PROCESSING,
  VideoStatus.READY,
  VideoStatus.FAILED,
];
const BASE_TIME = Date.parse('2026-01-01T00:00:00Z');

describe('videos-owner-read', () => {
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let dataSource: DataSource;
  let ownerToken: string;
  let otherToken: string;
  let ownerChannelId: string;
  let otherChannelId: string;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createVideosTestApp());
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  const channelIdOf = async (email: string): Promise<string> => {
    const user = await dataSource
      .getRepository(User)
      .findOneByOrFail({ email });
    const channel = await dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: user.id });
    return channel.id;
  };

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ownerToken = await registerConfirmAndLogin(app, 'owner@example.com');
    otherToken = await registerConfirmAndLogin(app, 'other@example.com');
    ownerChannelId = await channelIdOf('owner@example.com');
    otherChannelId = await channelIdOf('other@example.com');
  });

  // Seeded straight through the repository: no storage involved.
  const seedVideo = (
    channelId: string,
    fields: Partial<Video> = {},
  ): Promise<Video> =>
    dataSource.getRepository(Video).save({
      channel_id: channelId,
      public_id: randomUUID().replace(/-/g, '').slice(0, 11),
      title: 'aula',
      status: VideoStatus.DRAFT,
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 150000000,
      storage_key: `videos/${randomUUID()}/original`,
      ...fields,
    });

  const seedMany = async (channelId: string, count: number) => {
    const videos: Video[] = [];
    for (let i = 0; i < count; i++) {
      const status = STATUSES[i % STATUSES.length];
      videos.push(
        await seedVideo(channelId, {
          title: `video ${i}`,
          status,
          failure_reason:
            status === VideoStatus.FAILED
              ? VideoFailureReason.PROCESSING_FAILED
              : null,
          created_at: new Date(BASE_TIME + i * 60_000),
        }),
      );
    }
    return videos;
  };

  const get = (path: string, token: string | null) => {
    const req = request(app.getHttpServer()).get(path);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  };

  // 1. GET /videos/{public_id}

  it('video-proprio-fora-de-ready-sem-urls', async () => {
    const processing = await seedVideo(ownerChannelId, {
      status: VideoStatus.PROCESSING,
    });

    const res = await get(`/videos/${processing.public_id}`, ownerToken).expect(
      200,
    );

    expect(res.body).toMatchObject({
      public_id: processing.public_id,
      title: 'aula',
      status: 'processing',
      failure_reason: null,
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 150000000,
      stream_url: null,
      download_url: null,
      thumbnail_url: null,
      created_at: processing.created_at.toISOString(),
      updated_at: processing.updated_at.toISOString(),
    });
    for (const field of INTERNAL_FIELDS) {
      expect(res.body).not.toHaveProperty(field);
    }

    const expired = await seedVideo(ownerChannelId, {
      status: VideoStatus.FAILED,
      failure_reason: VideoFailureReason.UPLOAD_EXPIRED,
    });
    const failed = await get(`/videos/${expired.public_id}`, ownerToken).expect(
      200,
    );
    expect(failed.body).toMatchObject({
      status: 'failed',
      failure_reason: 'upload_expired',
      stream_url: null,
      download_url: null,
      thumbnail_url: null,
    });
  });

  it('video-proprio-ready-com-urls', async () => {
    const ready = await seedVideo(ownerChannelId, {
      status: VideoStatus.READY,
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      thumbnail_key: 'videos/x/thumbnail.jpg',
    });

    const res = await get(`/videos/${ready.public_id}`, ownerToken).expect(200);

    expect(res.body).toMatchObject({
      status: 'ready',
      stream_url: `/videos/${ready.public_id}/stream`,
      download_url: `/videos/${ready.public_id}/download`,
      thumbnail_url: `/videos/${ready.public_id}/thumbnail`,
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
    });
    expect(res.body).not.toHaveProperty('thumbnail_key');
  });

  it('video-de-outro-canal-ou-inexistente-404', async () => {
    const video = await seedVideo(ownerChannelId);

    const foreign = await get(`/videos/${video.public_id}`, otherToken).expect(
      404,
    );
    expect(foreign.body.error).toBe('VIDEO_NOT_FOUND');

    const unknown = await get('/videos/AAAAAAAAAAA', ownerToken).expect(404);
    expect(unknown.body.error).toBe('VIDEO_NOT_FOUND');

    await get(`/videos/${video.public_id}`, null).expect(401);
  });

  // 2. GET /channels/me/videos

  it('paginacao-ordem-e-total', async () => {
    await seedMany(ownerChannelId, 25);
    await seedMany(otherChannelId, 3);

    const first = await get('/channels/me/videos', ownerToken).expect(200);
    expect(first.body.total).toBe(25);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.items[0].title).toBe('video 24');
    const createdAt = (first.body.items as { created_at: string }[]).map(
      (item) => item.created_at,
    );
    expect(createdAt).toEqual([...createdAt].sort().reverse());

    const second = await get('/channels/me/videos?page=2', ownerToken).expect(
      200,
    );
    expect(second.body.total).toBe(25);
    expect(
      (second.body.items as { title: string }[]).map((item) => item.title),
    ).toEqual(['video 4', 'video 3', 'video 2', 'video 1', 'video 0']);

    const ten = await get(
      '/channels/me/videos?page=1&limit=10',
      ownerToken,
    ).expect(200);
    expect(ten.body.items).toHaveLength(10);

    const beyond = await get(
      '/channels/me/videos?page=4&limit=10',
      ownerToken,
    ).expect(200);
    expect(beyond.body).toEqual({ items: [], total: 25 });
  });

  it('valida-parametros-de-paginacao', async () => {
    for (const query of ['limit=101', 'page=0', 'limit=abc']) {
      const res = await get(`/channels/me/videos?${query}`, ownerToken).expect(
        400,
      );
      expect(res.body.error).toBe('VALIDATION_ERROR');
    }

    await get('/channels/me/videos', null).expect(401);
  });

  it('lista-somente-o-proprio-canal', async () => {
    const own = await seedMany(ownerChannelId, 4);
    const foreign = await seedMany(otherChannelId, 3);
    const foreignIds = foreign.map((video) => video.public_id);

    const mine = await get('/channels/me/videos?limit=100', ownerToken).expect(
      200,
    );
    const mineIds = (mine.body.items as { public_id: string }[]).map(
      (item) => item.public_id,
    );
    expect(mineIds).toHaveLength(own.length);
    expect(mineIds.filter((id) => foreignIds.includes(id))).toEqual([]);

    const theirs = await get('/channels/me/videos', otherToken).expect(200);
    expect(theirs.body.total).toBe(3);
    expect(
      (theirs.body.items as { public_id: string }[])
        .map((item) => item.public_id)
        .sort(),
    ).toEqual([...foreignIds].sort());
  });
});
