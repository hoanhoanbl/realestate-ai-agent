import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Lead } from '../leads/entities/lead.entity';
import { LEAD_ACTIVITY_EVENT_TYPES, LEAD_STATUSES } from '../leads/lead.constants';
import { ACTIVE_CONTRACT_STATUSES } from '../contracts/entities/contract.entity';
import { ownerScope } from '../leads/lead-access';
import type { AuthUser } from '../auth/auth.types';

export const TEAM_PERIODS = ['now', 'week', 'month'] as const;
export type TeamPeriod = (typeof TEAM_PERIODS)[number];

const OPEN_STATUSES = ['CONSULTING', 'NEW', 'CONFIRMED', 'VIEWED', 'DEPOSIT'] as const;
const IDLE_DAYS = 7;

export interface TeamOwnerStats {
  id: number | null;
  name: string;
  role: 'SALE' | 'MANAGER' | null;
  acceptingLeads: boolean | null;
  open: Record<(typeof OPEN_STATUSES)[number] | 'total', number>;
  overdue: number;
  idle: number;
  assigned: number;
  attended: number;
  signed: number;
  lost: number;
}

@Injectable()
export class StatsService {
  constructor(
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
  ) {}

  // Số liệu trang Tổng quan: quản lý thấy toàn bộ, sale chỉ tính trên khách mình phụ trách
  async getStats(user: AuthUser) {
    const scope = ownerScope(user);
    const mine = scope === null ? {} : { assignedUserId: scope };
    const total = await this.leadRepository.count({ where: mine });

    const hot = await this.leadRepository.count({
      where: { level: 'HOT', ...mine },
    });

    const warm = await this.leadRepository.count({
      where: { level: 'WARM', ...mine },
    });

    const cold = await this.leadRepository.count({
      where: { level: 'COLD', ...mine },
    });

    const bySource: { source: string; count: string }[] = await this.leadRepository.query(
      `SELECT COALESCE(NULLIF(trim(source),''),'direct') AS source,count(*)::text AS count FROM leads WHERE ($1::int IS NULL OR assigned_user_id=$1) GROUP BY 1 ORDER BY 1`, [scope]);
    const byAssignee: { assignedUserId: number | null; count: string }[] = await this.leadRepository.query(
      `SELECT assigned_user_id AS "assignedUserId",count(*)::text AS count FROM leads WHERE ($1::int IS NULL OR assigned_user_id=$1) GROUP BY 1 ORDER BY 1 NULLS LAST`, [scope]);
    const overdue: { count: string }[] = await this.leadRepository.query(
      `SELECT count(*)::text AS count FROM leads WHERE status IN ('CONSULTING','NEW','CONFIRMED','VIEWED') AND first_response_at IS NULL AND response_due_at<=now()
        AND ($1::int IS NULL OR assigned_user_id=$1)`, [scope]);

    return {
      total,
      hot,
      warm,
      cold,
      bySource: bySource.map(row => ({ source: row.source, count: Number(row.count) })),
      byAssignee: byAssignee.map(row => ({ assignedUserId: row.assignedUserId, count: Number(row.count) })),
      overdueResponses: Number(overdue[0]?.count ?? 0),
    };
  }

  // Các nhóm "Việc cần làm" trên trang Tổng quan, mỗi nhóm tối đa 20 khách
  async getTasks(user: AuthUser) {
    const scope = ownerScope(user);
    const q = (sql: string) => this.leadRepository.manager.query(sql, [scope]);
    const mine = `($1::int IS NULL OR l.assigned_user_id = $1)`;
    // Buổi xem gần nhất của mỗi khách (mỗi khách chỉ một dòng viewing)
    const lastViewing = `LEFT JOIN LATERAL (SELECT * FROM viewings WHERE lead_id = l.id ORDER BY id DESC LIMIT 1) v ON true
                         LEFT JOIN properties p ON p.id = v.property_id`;
    const cols = `l.id AS "leadId", l.name AS "leadName", l.phone AS "leadPhone", l.level AS "leadLevel",
                  l.status AS "leadStatus", v.viewing_time AS "viewingTime", p.name AS "propertyName"`;
    // Cảm nhận gần nhất khách đã gửi
    const lastFeedback = `JOIN LATERAL (SELECT * FROM feedbacks WHERE lead_id = l.id AND submitted_at IS NOT NULL
                                         ORDER BY id DESC LIMIT 1) f ON true`;

    // Hợp đồng của khách kèm căn trong hợp đồng (có thể khác căn của buổi xem gần nhất)
    const contractCols = `l.id AS "leadId", l.name AS "leadName", l.phone AS "leadPhone", l.level AS "leadLevel",
                  l.status AS "leadStatus", NULL AS "viewingTime", p.name AS "propertyName", c.id AS "contractId",
                  c.signed_at AS "signedAt", c.hold_until AS "holdUntil"`;
    const contractFrom = `FROM contracts c JOIN leads l ON l.id = c.lead_id JOIN properties p ON p.id = c.property_id`;

    const [pendingAttendance, wantsDeposit, notInterested, reservedBackups, customerRequests, customerCancelled,
      depositUnconfirmed, holdExpired] = await Promise.all([
      q(`SELECT ${cols} FROM leads l ${lastViewing}
          WHERE ${mine} AND l.status = 'CONFIRMED' AND v.status = 'NEW' AND v.viewing_time < now()
          ORDER BY v.viewing_time ASC LIMIT 20`),
      q(`SELECT ${cols}, f.rating, f.comment FROM leads l ${lastFeedback} ${lastViewing}
          WHERE ${mine} AND f.interest = 'DEPOSIT' AND l.status = 'VIEWED'
          ORDER BY f.submitted_at DESC LIMIT 20`),
      q(`SELECT ${cols}, f.rating, f.comment FROM leads l ${lastFeedback} ${lastViewing}
          WHERE ${mine} AND f.interest = 'NONE' AND l.status NOT IN ('LOST', 'SIGNED')
          ORDER BY f.submitted_at DESC LIMIT 20`),
      // Căn đã giữ cọc, đã bán hoặc bị ẩn mà khách vẫn còn lịch xem: sale phải báo khách
      q(`SELECT ${cols}, p.status AS "propertyStatus" FROM leads l ${lastViewing}
          WHERE ${mine} AND l.status IN ('NEW', 'CONFIRMED') AND v.status = 'NEW' AND p.status IN ('RESERVED', 'SOLD', 'HIDDEN')
          ORDER BY v.viewing_time ASC LIMIT 20`),
      q(`SELECT ${cols}, rt.id AS "rescheduleTaskId", rt.viewing_id AS "viewingId",
                rt.assigned_user_id AS "assignedUserId", u.name AS "assigneeName",
                rt.due_at AS "dueAt", rt.request_count AS "requestCount",
                rt.note, rt.last_requested_at AS "requestedAt"
           FROM viewing_reschedule_tasks rt
           JOIN leads l ON l.id = rt.lead_id
           JOIN viewings v ON v.id = rt.viewing_id
           LEFT JOIN properties p ON p.id = v.property_id
           LEFT JOIN users u ON u.id = rt.assigned_user_id
          WHERE ${mine} AND rt.status = 'OPEN' AND l.status IN ('NEW', 'CONFIRMED') AND v.status = 'NEW'
          ORDER BY rt.due_at ASC, rt.id ASC LIMIT 20`),
      // Khách tự huỷ trong 2 ngày qua, chưa đặt lại và sale chưa liên hệ hay ghi chú gì từ lúc đó
      q(`SELECT ${cols}, e.created_at AS "cancelledAt" FROM leads l
           JOIN LATERAL (SELECT max(created_at) AS created_at FROM lead_events
                          WHERE lead_id = l.id AND type = 'VIEWING_CANCELLED' AND actor_user_id IS NULL) e ON true
           ${lastViewing}
          WHERE ${mine} AND e.created_at > now() - interval '2 days' AND l.status IN ('CONSULTING', 'VIEWED')
            AND NOT EXISTS (SELECT 1 FROM lead_events h WHERE h.lead_id = l.id AND h.created_at > e.created_at
                              AND h.type IN ('CONTACTED', 'CONTACT_ATTEMPTED', 'NOTE_ADDED'))
          ORDER BY e.created_at DESC LIMIT 20`),
      q(`SELECT ${contractCols} ${contractFrom}
          WHERE ${mine} AND c.status = 'SIGNED' AND c.deposit_received_at IS NULL AND c.signed_at < now() - interval '48 hours'
          ORDER BY c.signed_at ASC LIMIT 20`),
      // Hết hạn giữ chỗ là việc của quản lý: gia hạn, bán hoặc huỷ hợp đồng để mở lại căn
      scope !== null ? [] : this.leadRepository.manager.query(
        `SELECT ${contractCols} ${contractFrom}
          WHERE c.status = ANY($1) AND c.hold_until < now() AND p.status = 'RESERVED'
          ORDER BY c.hold_until ASC LIMIT 20`, [ACTIVE_CONTRACT_STATUSES]),
    ]);

    return { pendingAttendance, wantsDeposit, notInterested, reservedBackups, customerRequests, customerCancelled,
      depositUnconfirmed, holdExpired };
  }

  // Phễu bán hàng cho trang Tổng quan của admin
  async getFunnel(user: AuthUser) {
    const scope = ownerScope(user);
    const mine = scope === null ? {} : { assignedUserId: scope };
    const grouped = this.leadRepository
      .createQueryBuilder('l')
      .select('l.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('l.status');
    if (scope !== null) grouped.where('l.assigned_user_id = :scope', { scope });
    const rows: { status: string; count: string }[] = await grouped.getRawMany();

    const byStatus: Record<string, number> = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
    for (const r of rows) byStatus[r.status] = Number(r.count);
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);

    const pendingApproval = await this.leadRepository.count({
      where: { status: 'NEW', automationStatus: 'COMPLETED', ...mine },
    });
    const failedAutomation = await this.leadRepository.count({
      where: { automationStatus: 'FAILED', ...mine },
    });
    const today: { count: string }[] = await this.leadRepository.manager.query(
      `SELECT COUNT(*) AS count
         FROM viewings v JOIN leads l ON l.id = v.lead_id
        WHERE l.status IN ('NEW', 'CONFIRMED') AND v.status = 'NEW'
          AND ($1::int IS NULL OR l.assigned_user_id = $1)
          AND (v.viewing_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
              = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`,
      [scope],
    );

    // Đếm theo sự kiện để khách không đến rồi được hẹn lại vẫn được tính
    const noShow: { count: string }[] = await this.leadRepository.manager.query(
      `SELECT COUNT(DISTINCT e.lead_id) AS count FROM lead_events e JOIN leads l ON l.id = e.lead_id
        WHERE e.type = 'VIEWING_NO_SHOW' AND ($1::int IS NULL OR l.assigned_user_id = $1)`,
      [scope],
    );

    // Khách từng ký, kể cả hợp đồng sau đó bị huỷ: cùng cách đếm "đã ký" với báo cáo tuần
    const signed: { count: string }[] = await this.leadRepository.manager.query(
      `SELECT COUNT(*) AS count FROM leads l
        WHERE ($1::int IS NULL OR l.assigned_user_id = $1)
          AND (l.status = 'SIGNED' OR EXISTS (SELECT 1 FROM contracts c WHERE c.lead_id = l.id AND c.signed_at IS NOT NULL))`,
      [scope],
    );
    const signedLeads = Number(signed[0]?.count ?? 0);

    return {
      total,
      byStatus,
      signedLeads,
      noShow: Number(noShow[0]?.count ?? 0),
      // tỉ lệ chốt = số khách đã ký / tổng số khách (%), làm tròn 1 chữ số
      conversionRate: total > 0 ? Math.round((signedLeads / total) * 1000) / 10 : 0,
      pendingApproval,
      failedAutomation,
      viewingsToday: Number(today[0]?.count ?? 0),
    };
  }

  // Trang Đội sale (quản lý): mỗi người phụ trách một dòng. "now" đếm khách đang mở và cờ cần chú ý;
  // "week"/"month" đếm kết quả trong kỳ theo người đang phụ trách. Mốc kỳ tính theo giờ Việt Nam.
  async getTeam(period: TeamPeriod) {
    const q = <T>(sql: string, params: unknown[] = []): Promise<T[]> => this.leadRepository.manager.query(sql, params);
    const TZ = `'Asia/Ho_Chi_Minh'`;
    const from =
      period === 'now'
        ? null
        : (
            await q<{ from: Date }>(
              `SELECT date_trunc('${period}', now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ} AS "from"`,
            )
          )[0].from;
    const to = period === 'now' ? null : new Date();
    const open = OPEN_STATUSES.map((s) => `'${s}'`).join(',');

    const zero = (): Omit<TeamOwnerStats, 'id' | 'name' | 'role' | 'acceptingLeads'> => ({
      open: { CONSULTING: 0, NEW: 0, CONFIRMED: 0, VIEWED: 0, DEPOSIT: 0, total: 0 },
      overdue: 0,
      idle: 0,
      assigned: 0,
      attended: 0,
      signed: 0,
      lost: 0,
    });
    const rows = new Map<number | null, TeamOwnerStats>();
    const users = await q<{ id: number; name: string; role: 'SALE' | 'MANAGER'; accepting: boolean }>(
      `SELECT id, name, role, accepting_leads AS accepting FROM users ORDER BY name, id`,
    );
    for (const u of users) {
      rows.set(u.id, { id: u.id, name: u.name, role: u.role, acceptingLeads: u.accepting, ...zero() });
    }
    rows.set(null, { id: null, name: 'Chưa phân công', role: null, acceptingLeads: null, ...zero() });
    const row = (id: number | null) => rows.get(id) ?? rows.get(null)!;

    if (period === 'now') {
      const [byStatus, flags] = await Promise.all([
        q<{ owner: number | null; status: (typeof OPEN_STATUSES)[number]; n: string }>(
          `SELECT assigned_user_id AS owner, status, count(*)::text AS n FROM leads
            WHERE status IN (${open}) GROUP BY 1, 2`,
        ),
        q<{ owner: number | null; overdue: string; idle: string }>(
          `SELECT l.assigned_user_id AS owner,
                  count(*) FILTER (WHERE l.first_response_at IS NULL AND l.response_due_at <= now())::text AS overdue,
                  count(*) FILTER (WHERE COALESCE(GREATEST(l.assigned_at, l.contacted_at, e.last_event), l.created_at)
                                          < now() - interval '${IDLE_DAYS} days')::text AS idle
             FROM leads l
             -- Chỉ hoạt động thật; thư nhắc và sự kiện của hệ thống không làm khách hết "im"
             LEFT JOIN LATERAL (SELECT max(created_at) AS last_event FROM lead_events
                                 WHERE lead_id = l.id AND type = ANY($1)) e ON true
            WHERE l.status IN (${open}) GROUP BY 1`,
          [LEAD_ACTIVITY_EVENT_TYPES],
        ),
      ]);
      for (const r of byStatus) {
        const o = row(r.owner);
        o.open[r.status] = Number(r.n);
        o.open.total += Number(r.n);
      }
      for (const r of flags) {
        const o = row(r.owner);
        o.overdue = Number(r.overdue);
        o.idle = Number(r.idle);
      }
    } else {
      const range = [from, to];
      const [assigned, attended, signed, lost] = await Promise.all([
        q<{ owner: number | null; n: string }>(
          `SELECT assigned_user_id AS owner, count(*)::text AS n FROM leads
            WHERE assigned_at >= $1 AND assigned_at < $2 GROUP BY 1`,
          range,
        ),
        q<{ owner: number | null; n: string }>(
          `SELECT l.assigned_user_id AS owner, count(DISTINCT l.id)::text AS n FROM viewings v
             JOIN leads l ON l.id = v.lead_id
            WHERE v.status = 'ATTENDED' AND v.viewing_time >= $1 AND v.viewing_time < $2 GROUP BY 1`,
          range,
        ),
        q<{ owner: number | null; n: string }>(
          `SELECT l.assigned_user_id AS owner, count(DISTINCT c.id)::text AS n FROM contracts c
             JOIN leads l ON l.id = c.lead_id
            WHERE c.signed_at >= $1 AND c.signed_at < $2 GROUP BY 1`,
          range,
        ),
        // Thời điểm mất khách lấy từ sự kiện đổi trạng thái "... -> LOST" gần nhất của khách đang ở trạng thái LOST
        q<{ owner: number | null; n: string }>(
          `SELECT l.assigned_user_id AS owner, count(*)::text AS n FROM leads l
             JOIN LATERAL (SELECT max(created_at) AS at FROM lead_events
                            WHERE lead_id = l.id AND type = 'STATUS_CHANGED' AND note LIKE '%-> LOST%') e ON true
            WHERE l.status = 'LOST' AND e.at >= $1 AND e.at < $2 GROUP BY 1`,
          range,
        ),
      ]);
      for (const r of assigned) row(r.owner).assigned = Number(r.n);
      for (const r of attended) row(r.owner).attended = Number(r.n);
      for (const r of signed) row(r.owner).signed = Number(r.n);
      for (const r of lost) row(r.owner).lost = Number(r.n);
    }

    // Mọi sale đều có dòng; quản lý và "Chưa phân công" chỉ hiện khi đang giữ khách hoặc có số trong kỳ
    const active = (o: TeamOwnerStats) =>
      o.open.total + o.assigned + o.attended + o.signed + o.lost > 0 || o.overdue + o.idle > 0;
    const owners = [...rows.values()].filter((o) => (o.role === 'SALE' ? true : active(o)));
    owners.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'vi'));

    const totals = zero();
    for (const o of owners) {
      for (const k of Object.keys(totals.open) as (keyof typeof totals.open)[]) totals.open[k] += o.open[k];
      totals.overdue += o.overdue;
      totals.idle += o.idle;
      totals.assigned += o.assigned;
      totals.attended += o.attended;
      totals.signed += o.signed;
      totals.lost += o.lost;
    }
    return {
      period,
      from,
      to,
      acceptingSales: owners.filter((o) => o.role === 'SALE' && o.acceptingLeads).length,
      totalSales: owners.filter((o) => o.role === 'SALE').length,
      owners,
      totals,
    };
  }
}

// Sale trước, rồi quản lý, cuối cùng là khách chưa có người phụ trách
function rank(o: TeamOwnerStats): number {
  return o.role === 'SALE' ? 0 : o.role === 'MANAGER' ? 1 : 2;
}
