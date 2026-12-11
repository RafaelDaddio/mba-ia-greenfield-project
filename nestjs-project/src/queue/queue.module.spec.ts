import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QUEUES } from './queue.constants';
import { QueueModule } from './queue.module';

describe('QueueModule', () => {
  it('should compile and connect a registered queue to the configured Valkey', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
        BullModule.registerQueue({ name: QUEUES.VIDEO_PROCESSING }),
      ],
    }).compile();

    const queue = module.get<Queue>(getQueueToken(QUEUES.VIDEO_PROCESSING));
    expect(queue.opts.connection).toMatchObject({
      host: process.env.QUEUE_HOST ?? 'valkey',
      port: parseInt(process.env.QUEUE_PORT ?? '6379', 10),
    });
    await expect(queue.getJobCounts()).resolves.toEqual(expect.any(Object));
    await module.close();
  });
});
