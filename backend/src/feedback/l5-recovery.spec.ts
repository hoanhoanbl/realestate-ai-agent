import { DeliveryAction } from '../delivery/delivery-action.entity';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import { Feedback } from './entities/feedback.entity';
import { FeedbackService } from './feedback.service';

describe('L5 recovery', () => {
  it.each([
    ['delivered', 'COMPLETED'],
    ['not-delivered', 'FAILED_BEFORE_SEND'],
  ] as const)('requeues the feedback when the manager confirms %s', async (resolution, status) => {
    const action = { workflow: 'L5', entityType: 'FEEDBACK', entityId: 42, status: 'REVIEW' };
    const actions = { findOne: async () => action, save: jest.fn(async value => value) };
    const update = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), execute: jest.fn() };
    const em = { getRepository: (entity: unknown) => entity === DeliveryAction
      ? actions : { createQueryBuilder: () => update } };
    const service = new DeliveryActionsService({ transaction: (run: Function) => run(em) } as never);
    await service.resolve(1, { resolution, note: 'Checked SMTP' },
      { id: 2, name: 'Manager', email: 'manager@example.invalid', role: 'MANAGER' });
    expect(actions.save).toHaveBeenCalledWith(expect.objectContaining({ status }));
    expect(update.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING', nextAttemptAt: expect.any(Date) }));
    expect(update.where.mock.calls[0][1]).toEqual({ id: 42, closed: 'COMPLETED' });
    expect(update.execute).toHaveBeenCalledTimes(1);
  });

  it('records one analysis event when the same result is retried', async () => {
    const feedback = { id: 42, leadId: 10, aiSentiment: null };
    const repo = { findOne: jest.fn(async () => feedback), save: async (value: unknown) => value };
    const events = { save: jest.fn() };
    const em = { getRepository: (entity: unknown) => entity === Feedback ? repo : events };
    const service = new FeedbackService({ manager: { transaction: (run: Function) => run(em) } } as never,
      {} as never, {} as never, {} as never, {} as never, {} as never);
    const result = { sentiment: 'NEGATIVE', summary: 'Có phản ánh', nextAction: 'Gọi lại' };
    await service.saveAiResult(42, result);
    await service.saveAiResult(42, result);
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 42 }, lock: { mode: 'pessimistic_write' } });
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(events.save).toHaveBeenCalledWith(expect.objectContaining({ leadId: 10, type: 'FEEDBACK_ANALYZED' }));
  });
});
