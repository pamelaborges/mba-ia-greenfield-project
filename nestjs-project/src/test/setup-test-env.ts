// Loaded by Jest after `dotenv/config` (see package.json + test/jest-e2e.json).
//
// - QUEUE_PREFIX: test jobs live under their own Redis prefix, so the
//   `video-worker` container of the Compose stack never consumes them.
// - S3_PUBLIC_ENDPOINT: tests run inside the Compose network, where the public
//   host (localhost:9000 on the developer machine) is not reachable; presigned
//   URLs must be signed for the internal endpoint instead.
// - VIDEO_UPLOAD_PART_SIZE_BYTES: S3 minimum part size (5 MiB), so multipart
//   flows can be exercised with a few megabytes instead of 64 MiB parts.
process.env.QUEUE_PREFIX = 'streamtube-test';
if (process.env.S3_ENDPOINT) {
  process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
}
process.env.VIDEO_UPLOAD_PART_SIZE_BYTES = String(5 * 1024 * 1024);
