import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ACCESS_KEY: 'access-key',
  S3_SECRET_KEY: 'secret-key',
};

const validate = (env: Record<string, string | undefined>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — storage and queue', () => {
  it.each(['S3_ACCESS_KEY', 'S3_SECRET_KEY'])(
    'should reject a missing %s',
    (key) => {
      const { error } = validate({ [key]: undefined });
      expect(error).toBeDefined();
      expect(error!.message).toContain(key);
    },
  );

  it('should apply the defaults when the optional keys are not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'streamtube',
      QUEUE_HOST: 'valkey',
      QUEUE_PORT: 6379,
      MEDIA_URL_EXPIRATION_SECONDS: 21600,
    });
  });

  it('should coerce MEDIA_URL_EXPIRATION_SECONDS to a number', () => {
    const { value, error } = validate({ MEDIA_URL_EXPIRATION_SECONDS: '600' });
    expect(error).toBeUndefined();
    expect(value.MEDIA_URL_EXPIRATION_SECONDS).toBe(600);
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'should reject MEDIA_URL_EXPIRATION_SECONDS=%s',
    (raw) => {
      const { error } = validate({ MEDIA_URL_EXPIRATION_SECONDS: raw });
      expect(error).toBeDefined();
      expect(error!.message).toContain('MEDIA_URL_EXPIRATION_SECONDS');
    },
  );

  it('should reject an S3_ENDPOINT that is not a URI', () => {
    const { error } = validate({ S3_ENDPOINT: 'not a uri' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_ENDPOINT');
  });
});
