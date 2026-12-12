import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaModule } from '../media/media.module';
import { QUEUES } from '../queue/queue.constants';
import { StorageModule } from '../storage/storage.module';
import { Video } from '../videos/entities/video.entity';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

/** Consumer side of `video-processing`; imported only by WorkerModule. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    MediaModule,
    BullModule.registerQueue({ name: QUEUES.VIDEO_PROCESSING }),
  ],
  providers: [VideoProcessingService, VideoProcessingProcessor],
})
export class VideoProcessingModule {}
