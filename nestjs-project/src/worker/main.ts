import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  // Application context only: the worker never opens an HTTP port.
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM/SIGINT, @nestjs/bullmq closes its workers, which waits for
  // the active job before the process exits.
  app.enableShutdownHooks();
  Logger.log('Video worker started', 'VideoWorker');
}
void bootstrap();
