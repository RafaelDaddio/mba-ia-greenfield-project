import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  endpoint: process.env.S3_ENDPOINT ?? 'http://minio:9000',
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
  region: process.env.S3_REGION ?? 'us-east-1',
  accessKey: process.env.S3_ACCESS_KEY as string,
  secretKey: process.env.S3_SECRET_KEY as string,
  bucket: process.env.S3_BUCKET ?? 'streamtube',
  mediaUrlExpirationSeconds: parseInt(
    process.env.MEDIA_URL_EXPIRATION_SECONDS ?? '21600',
    10,
  ),
}));
