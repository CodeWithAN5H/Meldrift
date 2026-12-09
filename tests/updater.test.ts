import { describe, expect, it } from 'vitest';
import { classifyUpdateError, downloadPercent, formatBytes } from '@/lib/updater';

describe('update failure states', () => {
  it('reports an offline state before a generic error', () => {
    expect(classifyUpdateError(new Error('request failed: network unreachable'), false)).toMatchObject({
      kind: 'offline',
    });
    expect(classifyUpdateError('dns error: ENOTFOUND github.com')).toMatchObject({ kind: 'offline' });
  });

  it('never treats a signature failure as a generic retry', () => {
    const failure = classifyUpdateError(new Error('Signature verification failed: invalid minisign signature'));
    expect(failure.kind).toBe('signature');
    expect(failure.message).toContain('did not install');
  });

  it('explains when the build has no update source', () => {
    expect(classifyUpdateError('updater is not configured in this build')).toMatchObject({
      kind: 'unavailable',
    });
  });

  it('keeps an unknown error visible', () => {
    expect(classifyUpdateError(new Error('HTTP 500 from release feed'))).toEqual({
      kind: 'error',
      message: 'HTTP 500 from release feed',
    });
  });
});

describe('download formatting', () => {
  it('calculates a bounded percentage only when the size is known', () => {
    expect(downloadPercent(50, 200)).toBe(25);
    expect(downloadPercent(250, 200)).toBe(100);
    expect(downloadPercent(50, null)).toBeNull();
    expect(downloadPercent(50, 0)).toBeNull();
  });

  it('formats byte counts for progress text', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});
