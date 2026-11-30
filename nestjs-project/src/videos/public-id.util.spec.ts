import { PUBLIC_ID_LENGTH, generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  it('should produce 11 characters from the base64url alphabet', () => {
    const id = generatePublicId();

    expect(id).toHaveLength(PUBLIC_ID_LENGTH);
    expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('should produce distinct values across calls', () => {
    const ids = new Set(Array.from({ length: 1000 }, generatePublicId));

    expect(ids.size).toBe(1000);
  });
});
