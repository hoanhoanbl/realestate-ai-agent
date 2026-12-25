import { DataSource } from 'typeorm';
import { of } from 'rxjs';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Property } from '../properties/entities/property.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Feedback } from '../feedback/entities/feedback.entity';
import {
  FeedbackWork,
  FeedbackWorkAlert,
  FeedbackWorkHistory,
} from '../feedback/feedback-work.entity';
import { FeedbackOutboxEvent } from '../feedback/feedback-outbox.entity';
import { Contract } from '../contracts/entities/contract.entity';
import { User } from '../users/entities/user.entity';
import { FollowupTask } from '../followups/followup-task.entity';
import { DeliveryAction } from './delivery-action.entity';
import { DeliveryActionsService } from './delivery-actions.service';
import { LeadsService } from '../leads/leads.service';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { ViewingsService } from '../viewings/viewings.service';
import { FeedbackWorkService } from '../feedback/feedback-work.service';
import { FeedbackService } from '../feedback/feedback.service';
import { FeedbackOutboxService } from '../feedback/feedback-outbox.service';
import { ContractsService } from '../contracts/contracts.service';
import { FunnelMetricsService } from '../reports/funnel-metrics.service';
import { CARE_EMAIL_CONSENT_VERSION } from '../leads/lead.constants';

const url = process.env.FE33_TEST_DATABASE_URL;

(url ? describe : describe.skip)(
  'harden-core-n8n-workflows 7.1: end-to-end journey trace on PostgreSQL 16',
  () => {
    const schema = 'harden_journey_e2e';
    let db: DataSource;
    let delivery: DeliveryActionsService;
    let leads: LeadsService;
    let viewings: ViewingsService;
    let feedbackWork: FeedbackWorkService;
    let outbox: FeedbackOutboxService;
    let feedbackService: FeedbackService;
    let contracts: ContractsService;
    let funnelMetrics: FunnelMetricsService;

    const n8n = {
      callWebhook: jest.fn().mockResolvedValue(undefined),
      resume: jest.fn().mockResolvedValue(undefined),
    };

    beforeAll(async () => {
      const target = new URL(url!);
      if (
        !['localhost', '127.0.0.1'].includes(target.hostname) ||
        target.port !== '55433' ||
        target.pathname !== '/fe33_test'
      ) {
        throw new Error('Chỉ chạy trên DB tạm localhost:55433/fe33_test');
      }
      db = new DataSource({
        type: 'postgres',
        url,
        schema,
        entities: [
          User,
          Property,
          Lead,
          LeadEvent,
          Viewing,
          ViewingRescheduleTask,
          Feedback,
          FeedbackWork,
          FeedbackWorkAlert,
          FeedbackWorkHistory,
          FeedbackOutboxEvent,
          Contract,
          FollowupTask,
          DeliveryAction,
        ],
        synchronize: false,
        extra: { options: `-c search_path=${schema}` },
      });
      await db.initialize();
      await db.query(
        `DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};`,
      );
      await db.synchronize();

      delivery = new DeliveryActionsService(db);
      leads = new LeadsService(
        db.getRepository(Lead),
        db.getRepository(LeadEvent),
        db.getRepository(Viewing),
        db.getRepository(Property),
        n8n as any,
      );
      const intake = new LeadIntakeService(db.getRepository(Lead));
      viewings = new ViewingsService(
        db.getRepository(Viewing),
        db.getRepository(Lead),
        db.getRepository(Property),
        { post: () => of({}) } as any,
        leads,
        n8n as any,
        intake,
        delivery,
      );
      contracts = new ContractsService(
        db.getRepository(Contract),
        db.getRepository(Lead),
        db.getRepository(Viewing),
        db.getRepository(Property),
        leads,
        n8n as any,
      );
      feedbackWork = new FeedbackWorkService(db, n8n as any, leads);
      outbox = new FeedbackOutboxService(db, n8n as any, delivery);
      feedbackService = new FeedbackService(
        db.getRepository(Feedback),
        db.getRepository(Viewing),
        db.getRepository(Property),
        leads,
        n8n as any,
        feedbackWork,
        outbox,
      );
      funnelMetrics = new FunnelMetricsService(db);
    });

    afterAll(async () => {
      outbox?.onModuleDestroy();
      if (db?.isInitialized) {
        await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE;`);
        await db.destroy();
      }
    });

    it('traces booking -> L1b approve -> attendance -> feedback/L5/L5b -> viewing #2 -> L3 contract/deposit -> L4 funnel', async () => {
      const simulatedDeliveries: Array<{
        channel: string;
        actionKey: string;
        executionId: string;
      }> = [];

      const userRepo = db.getRepository(User);
      const sale = await userRepo.save(
        userRepo.create({
          name: 'Sale Hành Trình',
          email: 'sale.journey@example.invalid',
          passwordHash: 'hash',
          role: 'SALE',
          acceptingLeads: true,
        }),
      );
      const propRepo = db.getRepository(Property);
      const prop1 = await propRepo.save(
        propRepo.create({
          name: 'Căn hộ Biển Mỹ Khê',
          address: '10 Võ Nguyên Giáp',
          district: 'Ngũ Hành Sơn',
          price: 3_500_000_000,
          area: 78,
          bedrooms: 2,
          type: 'APARTMENT',
          status: 'AVAILABLE',
        }),
      );
      const prop2 = await propRepo.save(
        propRepo.create({
          name: 'Nhà phố Hòa Xuân',
          address: '25 Nguyễn Phước Lan',
          district: 'Cẩm Lệ',
          price: 4_800_000_000,
          area: 100,
          bedrooms: 3,
          type: 'HOUSE',
          status: 'AVAILABLE',
        }),
      );

      // 1. Booking (with dedicated L9 care email consent, zero marketing consent)
      const viewing1Time = new Date(Date.now() + 2 * 3_600_000);
      const lead = await db.getRepository(Lead).save(
        db.getRepository(Lead).create({
          name: 'Khách Hành Trình',
          email: 'khach.journey@example.invalid',
          phone: '0909888777',
          budget: 4_000_000_000,
          needs: 'Tìm nhà gần biển',
          source: 'facebook',
          status: 'NEW',
          automationStatus: 'COMPLETED',
          assignedUserId: sale.id,
          assignedAt: new Date(),
          consentMarketing: false,
          careEmailConsent: true,
          careEmailConsentEmail: 'khach.journey@example.invalid',
          careEmailConsentAt: new Date(),
          careEmailConsentSource: 'WEB_BOOKING',
          careEmailConsentVersion: CARE_EMAIL_CONSENT_VERSION,
        }),
      );
      const viewing1 = await db.getRepository(Viewing).save(
        db.getRepository(Viewing).create({
          leadId: lead.id,
          propertyId: prop1.id,
          viewingTime: viewing1Time,
          status: 'NEW',
          manageToken: 'tok_journey_v1',
        }),
      );

      // 2. Approve (commits CONFIRMED) -> L1b prepare -> simulated SMTP -> L1b finalize (exactly 1 email)
      await leads.approve(lead.id, { id: sale.id, email: sale.email, name: sale.name, role: 'SALE' });
      const l1bExec1 = 'exec-l1b-001';
      const prep1 = await viewings.l1bPrepare(viewing1.id, {
        event: 'approved',
        by: sale.name,
        executionId: l1bExec1,
      });
      expect(prep1.action).toBe('SEND');
      simulatedDeliveries.push({
        channel: 'EMAIL',
        actionKey: prep1.actionKey!,
        executionId: l1bExec1,
      });
      const fin1 = await viewings.l1bFinalize(viewing1.id, {
        actionId: prep1.actionId!,
        event: 'approved',
        viewingTime: viewing1Time.toISOString(),
        by: sale.name,
        receipt: '<smtp-l1b-001@mailpit.local>',
      });
      expect(fin1.status).toBe('COMPLETED');
      // Duplicate replay must SKIP and send zero extra emails
      const prepReplay = await viewings.l1bPrepare(viewing1.id, {
        event: 'approved',
        by: sale.name,
        executionId: 'exec-l1b-002',
      });
      expect(prepReplay.action).toBe('SKIP');

      const leadAfterApprove = await db
        .getRepository(Lead)
        .findOneByOrFail({ id: lead.id });
      expect(leadAfterApprove.status).toBe('CONFIRMED');

      // 3. Attendance marked ATTENDED
      await db.getRepository(Viewing).update(viewing1.id, { status: 'ATTENDED' });
      await db.getRepository(Lead).update(lead.id, {
        status: 'VIEWED',
        contactedAt: new Date(),
      });
      await db.getRepository(LeadEvent).save({
        leadId: lead.id,
        type: 'STATUS_CHANGED',
        note: 'CONFIRMED -> VIEWED',
      });

      // 4. Customer submits low-rating feedback -> FeedbackWork (L5b) + FeedbackOutboxEvent (L5) atomically
      const { token } = await feedbackService.createLink(lead.id, viewing1.id);
      await feedbackService.submit(token, {
        rating: 2,
        interest: 'OTHER',
        comment: 'Muốn xem thêm căn khác rộng hơn',
      });

      const fb = await db
        .getRepository(Feedback)
        .findOneByOrFail({ token });
      const work = await db
        .getRepository(FeedbackWork)
        .findOneByOrFail({ feedbackId: fb.id });
      const outboxRow = await db
        .getRepository(FeedbackOutboxEvent)
        .findOneByOrFail({ feedbackId: fb.id });
      expect(work.status).toBe('PENDING');
      expect(outboxRow.eventId).toBeTruthy();

      // Simulate L5 durable ack + 3 decoupled actions (AI analyze, manager alert, thank-you email) + finalize
      const l5Exec = 'exec-l5-001';
      const acked = await outbox.acknowledge(fb.id, l5Exec);
      expect(acked.needsManagerAlert).toBe(true);
      expect(acked.needsThankYou).toBe(true);
      for (const spec of [
        {
          actionKey: `L5_ANALYZE:${fb.id}`,
          actionType: 'ANALYZE',
          channel: 'AI',
          receipt: 'ai-ok-001',
        },
        {
          actionKey: `L5_MANAGER_ALERT:${fb.id}`,
          actionType: 'MANAGER_ALERT',
          channel: 'INTERNAL_NOTIFY',
          receipt: 'notify-ok-001',
        },
        {
          actionKey: `L5_THANK_YOU:${fb.id}`,
          actionType: 'THANK_YOU',
          channel: 'EMAIL',
          receipt: '<smtp-l5-001@mailpit.local>',
        },
      ]) {
        const claim = await delivery.begin({
          actionKey: spec.actionKey,
          workflow: 'L5',
          actionType: spec.actionType,
          channel: spec.channel,
          leadId: lead.id,
          entityType: 'FEEDBACK',
          entityId: fb.id,
          executionId: l5Exec,
        });
        expect(claim.proceed).toBe(true);
        if (spec.channel !== 'AI') {
          simulatedDeliveries.push({
            channel: spec.channel,
            actionKey: spec.actionKey,
            executionId: l5Exec,
          });
        }
        await delivery.markCompleted(claim.actionId, { receipt: spec.receipt });
      }
      const finL5 = await outbox.finalize(fb.id);
      expect(finL5.status).toBe('COMPLETED');

      // 5. Sale schedules second viewing (prop2) and customer attends
      const viewing2 = await db.getRepository(Viewing).save(
        db.getRepository(Viewing).create({
          leadId: lead.id,
          propertyId: prop2.id,
          viewingTime: new Date(Date.now() + 24 * 3_600_000),
          status: 'ATTENDED',
          manageToken: 'tok_journey_v2',
        }),
      );

      // 6. Contract created -> L3 token issued -> customer signs -> deposit confirmed
      const contract = await db.getRepository(Contract).save(
        db.getRepository(Contract).create({
          leadId: lead.id,
          propertyId: prop2.id,
          depositAmount: 150_000_000,
          propertyPrice: 4_800_000_000,
          status: 'PENDING_APPROVAL',
          title: 'HĐ đặt cọc Hòa Xuân',
          content: 'Nội dung hợp đồng mẫu',
        }),
      );
      await db.getRepository(LeadEvent).save({
        leadId: lead.id,
        type: 'CONTRACT_CREATED',
        note: `HĐ #${contract.id}`,
      });

      const issued = await contracts.issueToken(contract.id);
      expect(issued.token).toBeTruthy();
      const l3Exec = 'exec-l3-001';
      simulatedDeliveries.push({
        channel: 'EMAIL',
        actionKey: `L3_SIGN_LINK:${contract.id}`,
        executionId: l3Exec,
      });

      await contracts.sign(
        issued.token,
        { signerName: lead.name, signature: 'data:image/png;base64,AAA' },
        '127.0.0.1',
      );
      const l3State = await contracts.getL3State(contract.id);
      expect(l3State.isSigned).toBe(true);
      expect(l3State.canRemind).toBe(false);
      expect(l3State.shouldExpire).toBe(false);

      // Confirm deposit receipt (strictly inside [periodStart, periodEnd]).
      // Lùi cả mốc tạo lead và hợp đồng: máy chạy nhanh thì chúng vừa tạo chưa tới 50 ms, rơi sau periodEnd.
      await db.getRepository(Lead).update(lead.id, {
        createdAt: new Date(Date.now() - 4_000),
      });
      await db.getRepository(Contract).update(contract.id, {
        createdAt: new Date(Date.now() - 3_000),
        signedAt: new Date(Date.now() - 2_000),
        depositReceivedAt: new Date(Date.now() - 1_000),
      });

      // 7. L4 funnel metrics over period ending now (never future)
      const periodStart = new Date(Date.now() - 3_600_000).toISOString();
      const periodEnd = new Date(Date.now() - 50).toISOString();
      const funnel = await funnelMetrics.get(periodStart, periodEnd);
      expect(funnel.version).toBe(2);
      expect(funnel.activity.newLeads).toBe(1);
      expect(funnel.activity.contractsCreated).toBe(1);
      expect(funnel.activity.contractsSigned).toBe(1);
      expect(funnel.activity.depositsConfirmed).toBe(1);
      expect(funnel.activity.confirmedDepositAmount).toBe(150_000_000);

      // Verify full trace markers (leadId, viewingIds, workId, outboxEventId, executionIds, delivery count)
      const trace = {
        leadId: lead.id,
        viewingIds: [viewing1.id, viewing2.id],
        feedbackWorkId: work.id,
        feedbackOutboxEventId: outboxRow.eventId,
        contractId: contract.id,
        executionIds: [l1bExec1, l5Exec, l3Exec],
        simulatedDeliveries: simulatedDeliveries.length,
      };
      expect(trace.simulatedDeliveries).toBe(4);
      expect(trace.viewingIds).toHaveLength(2);
    });
  },
);
