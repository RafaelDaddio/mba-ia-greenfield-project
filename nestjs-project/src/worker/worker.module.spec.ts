import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { QUEUES } from '../queue/queue.constants';
import { VideoProcessingProcessor } from '../video-processing/video-processing.processor';
import { VideoProcessingService } from '../video-processing/video-processing.service';
import { ChannelVideosController } from '../videos/channel-videos.controller';
import { VideosController } from '../videos/videos.controller';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile the worker graph with the processing consumer and no HTTP controllers', async () => {
    // compile() does not run onModuleInit, so no BullMQ worker is started.
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessingProcessor)).toBeInstanceOf(
      VideoProcessingProcessor,
    );
    expect(module.get(VideoProcessingService)).toBeInstanceOf(
      VideoProcessingService,
    );
    expect(module.get(getQueueToken(QUEUES.VIDEO_PROCESSING))).toBeDefined();
    expect(() => module.get(VideosController, { strict: false })).toThrow();
    expect(() =>
      module.get(ChannelVideosController, { strict: false }),
    ).toThrow();
    await module.close();
  }, 30000);
});
