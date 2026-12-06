import { jest, describe, it, expect } from '@jest/globals';
import { pruneExpiredData } from './retention.js';

describe('pruneExpiredData', () => {
  it('prunes both run_metrics and audit_events when retention days > 0', async () => {
    const selectWhereMock = jest.fn(() => ({ __subquery: true }));
    const selectFromMock = jest.fn(() => ({ where: selectWhereMock }));
    const selectMock = jest.fn(() => ({ from: selectFromMock }));

    let deleteCallCount = 0;
    const deleteMock = jest.fn(() => ({
      where: jest.fn(() => ({
        returning: jest.fn(async () => {
          deleteCallCount += 1;
          return deleteCallCount === 1 ? [{ id: 'm1' }, { id: 'm2' }] : [{ id: 'a1' }];
        }),
      })),
    }));

    const mockDb = {
      select: selectMock,
      delete: deleteMock,
    } as any;

    const logger = {
      info: jest.fn(),
      error: jest.fn(),
    };

    const now = new Date('2026-12-06T00:00:00.000Z');
    const result = await pruneExpiredData(mockDb, {
      metricsRetentionDays: 30,
      auditRetentionDays: 90,
      now,
      logger,
    });

    expect(result.metricsDeleted).toBe(2);
    expect(result.auditEventsDeleted).toBe(1);
    expect(result.metricsCutoff?.toISOString()).toBe('2026-11-06T00:00:00.000Z');
    expect(result.auditCutoff?.toISOString()).toBe('2026-09-07T00:00:00.000Z');
    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('skips pruning for tables whose retention days is 0', async () => {
    const deleteMock = jest.fn();
    const mockDb = {
      select: jest.fn(),
      delete: deleteMock,
    } as any;

    const result = await pruneExpiredData(mockDb, {
      metricsRetentionDays: 0,
      auditRetentionDays: 0,
    });

    expect(result).toEqual({
      metricsDeleted: 0,
      auditEventsDeleted: 0,
      metricsCutoff: null,
      auditCutoff: null,
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
