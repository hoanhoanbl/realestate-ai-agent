import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { DataSource } from 'typeorm';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportBreakdownsService } from './report-breakdowns.service';
import { FunnelMetricsService } from './funnel-metrics.service';

const url = process.env.FE33_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'L4: real PostgreSQL and protected HTTP contract',
  () => {
    let db: DataSource, app: INestApplication, base: string;
    const originalSecret = process.env.WEBHOOK_SECRET;
    beforeAll(async () => {
      const target = new URL(url!);
      if (
        !['localhost', '127.0.0.1'].includes(target.hostname) ||
        target.port !== '55433' ||
        target.pathname !== '/fe33_test'
      )
        throw new Error('Chỉ dùng DB disposable localhost:55433/fe33_test');
      db = new DataSource({
        type: 'postgres',
        url,
        extra: { options: '-c search_path=l4_report_test' },
      });
      await db.initialize();
      await db.query(`DROP SCHEMA IF EXISTS l4_report_test CASCADE;
      CREATE SCHEMA l4_report_test;
      SET search_path TO l4_report_test;
      CREATE TABLE users(id int,name text,role text);
      CREATE TABLE properties(id int,name text,status text);
      CREATE TABLE leads(id int,status text,created_at timestamptz,assigned_user_id int,assigned_at timestamptz,response_due_at timestamptz,first_response_at timestamptz);
      CREATE TABLE lead_events(id int,lead_id int,type text,note text,created_at timestamptz);
      CREATE TABLE viewings(id int,lead_id int,property_id int,viewing_time timestamptz,status text);
      CREATE TABLE followup_tasks(lead_id int, task_key text, type text, state text, updated_at timestamptz);
      CREATE TABLE feedbacks(id int,lead_id int,token text,submitted_at timestamptz,rating int,interest text,comment text);
      CREATE TABLE contracts(id int,lead_id int,property_id int,status text,deposit_amount bigint,created_at timestamptz,signed_at timestamptz,deposit_received_at timestamptz);
      INSERT INTO users VALUES(1,'Minh','SALE'),(2,'An','SALE');
      INSERT INTO followup_tasks VALUES(100,'LADDER_REACH:100:7:2026-10-01','LADDER_REACH','COMPLETED','2026-10-07 10:00+07');
      INSERT INTO properties VALUES(10,'Căn A','AVAILABLE'),(20,'Căn B','AVAILABLE');
      INSERT INTO leads VALUES
        (100,'VIEWED','2026-10-01 08:00+07',2,'2026-10-05 09:00+07','2026-10-05 11:00+07','2026-10-05 10:00+07'),
        (101,'CONFIRMED','2026-10-02 08:00+07',NULL,NULL,NULL,NULL),
        (99,'CONFIRMED','2026-09-25 08:00+07',NULL,NULL,NULL,NULL);
      INSERT INTO lead_events VALUES
        (1,100,'LEAD_ASSIGNED','1 (Minh)','2026-10-01 09:00+07'),
        (2,100,'LEAD_REASSIGNED','1 -> 2 (An)','2026-10-05 09:00+07'),
        (3,100,'APPROVED','approved','2026-10-01 10:00+07'),
        (4,101,'APPROVED','approved','2026-10-02 10:00+07'),
        (5,99,'APPROVED','approved in period for older lead','2026-10-03 10:00+07'),
        (6,100,'CONTACTED',null,'2026-10-01 09:30+07'),
        (7,101,'STATUS_CHANGED','CONFIRMED -> VIEWED: Khách tự huỷ lịch','2026-10-04 10:00+07'),
        (8,101,'LADDER_STEP_SENT','L9 LADDER_REACH:101:7:2026-09-28T01:00:00.000Z','2026-10-05 10:00+07'),
        (9,101,'LADDER_STEP_SENT','L9 LADDER_REACH:101:1:2026-10-07T01:07:00.000Z','2026-10-05 11:00+07'),
        (10,7,'LADDER_STEP_SENT','L9 LADDER_REACH:7:3:2026-10-01T01:00:00.000Z','2026-10-05 11:00+07'),
        (11,99,'LADDER_STEP_SENT','L9 LADDER_REACH:99:7:2026-09-25T01:00:00.000Z','2026-10-08 00:00+07'),
        (12,99,'STATUS_CHANGED','CONFIRMED -> LOST: PRICE_TOO_HIGH - Cao','2026-10-06 10:00+07'),
        (13,100,'CONTACTED','Đã liên hệ được khi điểm danh có đến buổi xem #2','2026-10-06 09:00+07');
      INSERT INTO viewings VALUES(1,100,10,'2026-10-02 09:00+07','ATTENDED'),(2,100,20,'2026-10-06 09:00+07','ATTENDED'),(3,101,10,'2026-10-04 15:00+07','CANCELLED');
      INSERT INTO feedbacks VALUES(1,100,'v1_abcdef','2026-10-07 09:00+07',2,'OTHER','Giá cao'),(2,100,'legacy_hex','2026-10-07 10:00+07',4,'OTHER',null),(3,100,'v99_missing','2026-10-07 11:00+07',1,'NONE',null),(4,100,'v2_abcd','2026-10-07 12:00+07',5,'DEPOSIT',null);
      INSERT INTO contracts VALUES(1,100,20,'CANCELLED',100000000,'2026-10-06 10:00+07','2026-10-07 10:00+07',NULL);`);
      process.env.WEBHOOK_SECRET = 'l4-disposable-test-secret';
      @Module({
        imports: [JwtModule.register({ secret: 'l4-disposable-jwt' })],
        controllers: [ReportsController],
        providers: [
          { provide: UsersService, useValue: { findForAuth: async () => null } },
          { provide: ReportsService, useValue: {} },
          {
            provide: ReportBreakdownsService,
            useValue: new ReportBreakdownsService(db),
          },
          {
            provide: FunnelMetricsService,
            useValue: new FunnelMetricsService(db),
          },
        ],
      })
      class TestModule {}
      app = await NestFactory.create(TestModule, { logger: false });
      app.setGlobalPrefix('api');
      app.useGlobalPipes(
        new ValidationPipe({ transform: true, whitelist: true }),
      );
      await app.listen(0, '127.0.0.1');
      base = await app.getUrl();
    });
    afterAll(async () => {
      await app?.close();
      if (db?.isInitialized) {
        await db.query('DROP SCHEMA l4_report_test CASCADE');
        await db.destroy();
      }
      if (originalSecret === undefined) delete process.env.WEBHOOK_SECRET;
      else process.env.WEBHOOK_SECRET = originalSecret;
    });
    const request = (body: unknown, secret?: string) =>
      fetch(base + '/api/reports/breakdowns', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(secret ? { 'X-Webhook-Secret': secret } : {}),
        },
        body: JSON.stringify(body),
      });
    const period = {
      periodStart: '2026-10-01T00:00:00+07:00',
      periodEnd: '2026-10-08T00:00:00+07:00',
    };
    it('rejects missing/wrong webhook secrets before releasing data', async () => {
      expect((await request(period)).status).toBe(401);
      expect((await request(period, 'wrong')).status).toBe(401);
    });
    it('maps prefixed and legacy feedback to the right property, without exposing tokens', async () => {
      const response = await request(period, process.env.WEBHOOK_SECRET);
      expect(response.status).toBe(201);
      const result = await response.json();
      expect(
        result.properties.find((p: any) => p.propertyId === 10),
      ).toMatchObject({
        feedbackCount: 2,
        averageRating: 3,
        interestedCustomers: 0,
      });
      expect(
        result.properties.find((p: any) => p.propertyId === 20),
      ).toMatchObject({
        feedbackCount: 1,
        averageRating: 5,
        interestedCustomers: 1,
        signedContracts: 1,
      });
      expect(result.sales.find((s: any) => s.userId === 1).viewedLeads).toBe(1);
      expect(result.sales.find((s: any) => s.userId === 2)).toMatchObject({
        viewedLeads: 1,
        signedLeads: 1,
        respondedOnTime: 1,
      });
      expect(result.dataQuality.unmappedFeedbacks).toBe(1);
      // Hai phiên giao trong kỳ (sự kiện và assigned_at của lần chuyển là một). Phiên sau liên hệ được khi điểm danh.
      expect(result.careMetrics).toEqual({
        version: 1,
        assignmentSessions: 2,
        contactedSessions: 2,
        unreachedSessions: 0,
        unknownSessions: 0,
        meanContactMinutes: 735,
        unreachedAfterDay7: 1,
        staleClosedLeads: 0,
        lostByReason: { PRICE_TOO_HIGH: 1 },
      });
      expect(JSON.stringify(result)).not.toMatch(
        /abcdef|legacy_hex|Giá cao|password/i,
      );
    });
    it('validates dates, interval direction, max span and future periods', async () => {
      for (const body of [
        {},
        { ...period, periodStart: 'bad' },
        { periodStart: period.periodEnd, periodEnd: period.periodStart },
        { periodStart: '2025-01-01', periodEnd: '2026-10-01' },
        { periodStart: '2099-01-01', periodEnd: '2099-01-08' },
      ]) {
        expect((await request(body, process.env.WEBHOOK_SECRET)).status).toBe(
          400,
        );
      }
    });
    it('computes cohort funnel without >100% inflation and separates signed vs confirmed deposit', async () => {
      const unauth = await fetch(base + '/api/reports/funnel-metrics', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(period),
      });
      expect(unauth.status).toBe(401);

      const res = await fetch(base + '/api/reports/funnel-metrics', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Webhook-Secret': process.env.WEBHOOK_SECRET!,
        },
        body: JSON.stringify(period),
      });
      expect(res.status).toBe(201);
      const funnel = await res.json();
      expect(funnel.version).toBe(2);
      // 2 new leads in period, 3 approved in period (1 from previous period)
      expect(funnel.activity.newLeads).toBe(2);
      expect(funnel.activity.approvedLeads).toBe(3);
      // Cohort only measures leads created in period -> 2/2 = 100%, never 150%
      expect(funnel.cohort.status).toBe('READY');
      expect(funnel.cohort.cohortSize).toBe(2);
      expect(funnel.cohort.approved.rate).toBeLessThanOrEqual(100);
      expect(funnel.cohort.approved.rate).toBe(100);
      // Buổi xem bị huỷ của khách 101 đưa lead về VIEWED nhưng không phải lượt xem nhà
      expect(funnel.activity.viewedLeads).toBe(1);
      // Contract signed then cancelled still counts in its signing week. Signed without deposit_received_at -> signed=1, confirmedDeposit=0
      expect(funnel.activity.contractsCreated).toBe(1);
      expect(funnel.activity.contractsSigned).toBe(1);
      expect(funnel.activity.depositsConfirmed).toBe(0);
      expect(funnel.activity.confirmedDepositAmount).toBe(0);
    });
  },
);
