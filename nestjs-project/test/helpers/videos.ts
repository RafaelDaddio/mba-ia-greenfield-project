import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ThrottlerStorage,
  type ThrottlerStorageService,
} from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { MailService } from '../../src/mail/mail.service';

const DEFAULT_PASSWORD = 'password123';

/**
 * Boots the full application the way main.ts does. Presigned URLs are signed
 * for S3_PUBLIC_ENDPOINT, which is not reachable from inside Docker, so the
 * public endpoint is pointed at the internal one before the config loads.
 * The returned restore() puts the original value back.
 */
export async function createVideosTestApp(): Promise<{
  app: INestApplication<App>;
  restoreEnv: () => void;
}> {
  const originalPublicEndpoint = process.env.S3_PUBLIC_ENDPOINT;
  process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;

  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  return {
    app,
    restoreEnv: () => {
      process.env.S3_PUBLIC_ENDPOINT = originalPublicEndpoint;
    },
  };
}

/**
 * Registers, confirms and logs in a user through the real auth endpoints
 * (pattern from test/auth.e2e-spec.ts) and returns the access token. The auth
 * routes are rate limited, so the throttler storage is cleared first.
 */
export async function registerConfirmAndLogin(
  app: INestApplication<App>,
  email: string,
): Promise<string> {
  app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();

  let confirmationToken = '';
  jest
    .spyOn(app.get(MailService), 'sendConfirmationEmail')
    .mockImplementationOnce((_email: string, _name: string, token: string) => {
      confirmationToken = token;
      return Promise.resolve();
    });

  const server = app.getHttpServer();
  await request(server)
    .post('/auth/register')
    .send({ email, password: DEFAULT_PASSWORD })
    .expect(201);
  await request(server)
    .get('/auth/confirm-email')
    .query({ token: confirmationToken })
    .expect(204);
  const login = await request(server)
    .post('/auth/login')
    .send({ email, password: DEFAULT_PASSWORD })
    .expect(200);

  return login.body.access_token as string;
}
