// DI tokens for the two S3 clients exposed by StorageModule.
// S3_CLIENT talks to the storage over the internal (Compose) endpoint.
// S3_PUBLIC_SIGNER only signs URLs for clients outside the Compose network;
// it never performs network calls.
export const STORAGE_TOKENS = {
  S3_CLIENT: 'STORAGE_S3_CLIENT',
  S3_PUBLIC_SIGNER: 'STORAGE_S3_PUBLIC_SIGNER',
} as const;
