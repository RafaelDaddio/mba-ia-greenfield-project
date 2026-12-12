import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import databaseConfig from '../config/database.config';
import { envValidationSchema } from '../config/env.validation';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { QueueModule } from '../queue/queue.module';
import { User } from '../users/entities/user.entity';
import { VideoProcessingModule } from '../video-processing/video-processing.module';
import { Video } from '../videos/entities/video.entity';

/**
 * Module graph of the `video-worker` process (phase-03-videos/TD-02): no
 * controllers and no HTTP listener — only the queue consumers.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, storageConfig, queueConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    TypeOrmModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: (dbConfig: ConfigType<typeof databaseConfig>) => ({
        type: 'postgres',
        host: dbConfig.host,
        port: dbConfig.port,
        username: dbConfig.username,
        password: dbConfig.password,
        database: dbConfig.name,
        // Video's relation chain (Video → Channel ↔ User) must be mapped even
        // though the worker only queries videos; the API gets them from the
        // modules that own them, which the worker does not import.
        entities: [Video, Channel, User],
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),
    QueueModule,
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
