import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  // Used by API and worker inside the Compose network (service name host).
  endpoint: process.env.S3_ENDPOINT!,
  // Host embedded in presigned URLs handed to clients outside the network.
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT!,
  region: process.env.S3_REGION || 'us-east-1',
  accessKeyId: process.env.S3_ACCESS_KEY!,
  secretAccessKey: process.env.S3_SECRET_KEY!,
  bucket: process.env.S3_BUCKET || 'streamtube',
}));
