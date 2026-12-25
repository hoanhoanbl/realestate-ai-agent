import { clearSession, getToken, loginPath, type SessionUser } from "@/lib/auth";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8081/api";

export interface FeedbackWorkHistory {
  id: number; actorName: string; outcome: string; note: string; nextDueAt: string | null; nextViewingId: number | null; createdAt: string;
}
export interface FeedbackWork {
  id: number; feedbackId: number; leadId: number; viewingId: number | null; version: number;
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED"; dueAt: string; completedAt: string | null;
  leadName: string; leadStatus: string; assignedUserId: number | null; assignedUserName: string | null;
  propertyName: string | null; viewingTime: string | null; rating: number; interest: string; comment: string | null;
  aiSummary: string | null; submittedAt: string; overdue: boolean; history: FeedbackWorkHistory[];
}
export const FEEDBACK_WORK_OUTCOMES: Record<string, string> = {
  CONTACTED: "Đã liên hệ", NEXT_VIEWING: "Hẹn xem tiếp", NEEDS_TIME: "Cần thêm thời gian", UNREACHABLE: "Chưa liên hệ được", NOT_BUYING: "Không mua", CLOSED: "Kết thúc theo hồ sơ khách",
};
export interface FeedbackWorkInput {
  version: number; outcome: string; note: string; complete?: boolean; nextDueAt?: string; propertyId?: number; viewingTime?: string;
  // Chỉ gửi khi outcome là NOT_BUYING
  lostReason?: LostReason;
}
export interface FeedbackAlertReview { id: number; workId: number; kind: string; state: string; error: string | null }
export function getFeedbackWork(filter = "OPEN", leadId?: number): Promise<FeedbackWork[]> {
  return request(leadId ? `/feedback-work/lead/${leadId}` : `/feedback-work?filter=${encodeURIComponent(filter)}`);
}
export function recordFeedbackWork(id: number, input: FeedbackWorkInput): Promise<unknown> {
  return request(`/feedback-work/${id}/result`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}
export function getFeedbackAlertReview(): Promise<FeedbackAlertReview[]> { return request('/feedback-work/alerts/review'); }
export function resolveFeedbackAlert(id: number, delivered: boolean, note: string): Promise<unknown> {
  return request(`/feedback-work/alerts/${id}/resolve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delivered, note }) });
}

export type Level = "HOT" | "WARM" | "COLD";
export type AutomationStatus = "PENDING" | "COMPLETED" | "FAILED";
// Trạng thái bán hàng của khách (khác với AutomationStatus là trạng thái chạy của n8n)
export type LeadStatus =
  | "CONSULTING"
  | "NEW"
  | "CONFIRMED"
  | "VIEWED"
  | "DEPOSIT"
  | "SIGNED"
  | "LOST";

// Kết quả buổi xem (viewings.status)
export type ViewingStatus = "NEW" | "ATTENDED" | "NO_SHOW" | "CANCELLED";
export const VIEWING_STATUS_LABELS: Record<ViewingStatus, string> = {
  NEW: "Chờ xem",
  ATTENDED: "Khách đã đến",
  NO_SHOW: "Khách không đến",
  CANCELLED: "Đã huỷ",
};

// Lý do mất khách (leads.lost_reason)
export type LostReason =
  | "NO_SHOW"
  | "NOT_INTERESTED"
  | "CUSTOMER_CANCELLED"
  | "EXPIRED"
  | "OTHER"
  | "STALE"
  | "PRICE_TOO_HIGH"
  | "CHOSE_OTHER_PROPERTY"
  | "BOUGHT_ELSEWHERE"
  | "UNREACHABLE"
  | "NO_LONGER_NEEDED";
export const LOST_REASON_LABELS: Record<LostReason, string> = {
  NO_SHOW: "Khách không đến xem",
  NOT_INTERESTED: "Không còn nhu cầu",
  CUSTOMER_CANCELLED: "Khách tự huỷ lịch",
  EXPIRED: "Quá hạn không xử lý",
  OTHER: "Lý do khác",
  STALE: "Khách im lặng quá 14 ngày",
  PRICE_TOO_HIGH: "Giá quá cao",
  CHOSE_OTHER_PROPERTY: "Chọn căn khác",
  BOUGHT_ELSEWHERE: "Đã mua nơi khác",
  UNREACHABLE: "Không liên lạc được",
  NO_LONGER_NEEDED: "Không còn cần mua",
};
// Lý do nhân viên được chọn tay (khớp MANUAL_LOST_REASONS ở backend): đúng sáu nhóm. Bốn lý do của hệ thống
// và mã cũ NOT_INTERESTED không có ở đây; NOT_INTERESTED vẫn hiện nhãn khi đọc dữ liệu cũ.
export const MANUAL_LOST_REASONS: LostReason[] = [
  "OTHER",
  "PRICE_TOO_HIGH",
  "CHOSE_OTHER_PROPERTY",
  "BOUGHT_ELSEWHERE",
  "UNREACHABLE",
  "NO_LONGER_NEEDED",
];

// Trạng thái căn nhà: RESERVED do hệ thống đặt khi có hợp đồng cọc
export type PropertyStatus = "AVAILABLE" | "RESERVED" | "SOLD" | "HIDDEN";
export const PROPERTY_STATUS_LABELS: Record<PropertyStatus, string> = {
  AVAILABLE: "Đang bán",
  RESERVED: "Đang giữ cọc",
  SOLD: "Đã bán",
  HIDDEN: "Đã ẩn",
};

export interface Property {
  id: number;
  name: string;
  address: string;
  // Backend trả price/area dạng chuỗi (kiểu numeric của PostgreSQL)
  price: string | number;
  area: string | number;
  type: string;
  status: string;
  imageUrl: string | null;
  description: string | null;
  // Chỉ GET /properties/{id} và danh sách admin trả hai mảng link này; danh sách công khai trả imageCount, panoramaCount
  panoramas?: PanoramaRoom[] | null;
  images?: string[] | null;
  imageCount?: number;
  panoramaCount?: number;
  // Thông tin chi tiết (FE-31). null = chưa nhập. Số thập phân về dạng chuỗi như price/area
  bedrooms?: number | null;
  bathrooms?: number | null;
  floors?: number | null;
  landArea?: string | number | null;
  floorArea?: string | number | null;
  roadWidth?: string | number | null;
  direction?: string | null;
  legalStatus?: string | null;
  furnishing?: string | null;
  occupancy?: string | null;
  features?: string[] | null;
  furniture?: string[] | null;
  nearby?: NearbyPlace[] | null;
  // Chỉ danh sách quản trị trả: số lịch xem đang chờ, và lý do chưa đánh dấu "Đã bán" được (null = được)
  openViewings?: number;
  sellBlockedReason?: string | null;
}

export interface PanoramaRoom {
  title: string;
  url: string;
}

export interface NearbyPlace {
  category: string;
  name: string;
  distance: string;
}

export interface Lead {
  id: number;
  name: string;
  email: string | null;
  phone: string;
  // GET trả chuỗi (bigint), POST có thể trả số: luôn dùng Number(...)
  budget: string | number | null;
  phoneNormalized: string | null;
  assignedUserId: number | null;
  assignedAt: string | null;
  responseDueAt: string | null;
  firstResponseAt: string | null;
  // Lần đầu liên hệ được với khách (FE-44 ghi); null nghĩa là chưa liên hệ được
  contactedAt?: string | null;
  interestedPropertyIds: number[] | null;
  needs: string | null;
  score: number | null;
  level: Level | null;
  reason: string | null;
  aiReply: string | null;
  emailSent: boolean | null;
  staffNotified: boolean | null;
  automationStatus: AutomationStatus;
  automationError?: string | null;
  status: LeadStatus;
  source: string | null;
  consentMarketing?: boolean;
  lostReason?: LostReason | null;
  createdAt: string;
}

export interface Viewing {
  id: number;
  propertyId: number;
  leadId: number;
  viewingTime: string;
  status: ViewingStatus;
}

export interface LeadEvent {
  id: number;
  leadId: number;
  type: string;
  note: string | null;
  createdAt: string;
  actorUserId?: number | null;
}

// GET /leads/:id trả thêm viewing và property (null nếu khách chưa có lịch)
export type LeadDetail = Lead & {
  // Lần liên hệ được trong phiên của người đang phụ trách; null khi phiên này chưa liên hệ được (FE-44)
  sessionContactedAt: string | null;
  assignedUser: { id: number; name: string; email: string; role: "SALE" | "MANAGER"; telegramChatId: string | null; acceptingLeads: boolean } | null;
  viewing: Viewing | null;
  property: Property | null;
  // Bản ghi cũ trùng điện thoại; không tự gộp lịch sử trong FE-33.
  otherBookings: OtherBooking[];
  // Mọi buổi xem của khách, mới nhất trước (FE-34)
  viewings: ViewingHistoryItem[];
  // Nút Duyệt còn phải chờ AI chấm điểm (hết hiệu lực sau 10 phút)
  approvalBlocked: boolean;
  // Thư chốt lịch / báo giờ mới cho giờ hẹn hiện tại; null là chưa có kết quả
  confirmationMail: "SENT" | "FAILED" | null;
  // Khách đang xin đổi giờ mà chưa ai xử lý
  rescheduleRequest: { note: string | null; dueAt: string; requestedAt: string } | null;
};

export interface ViewingHistoryItem {
  id: number;
  propertyId: number;
  propertyName: string | null;
  propertyPrice: string | number | null;
  propertyStatus: PropertyStatus | null;
  viewingTime: string | null;
  status: ViewingStatus;
}

export interface OtherBooking {
  id: number;
  status: LeadStatus;
  createdAt: string;
  propertyName: string | null;
  viewingTime: string | null;
}

// Tên tiếng Việt cho lead_events.type
export const EVENT_LABELS: Record<string, string> = {
  LEAD_CREATED: "Tiếp nhận khách",
  LEAD_ASSIGNED: "Gán người phụ trách",
  LEAD_REASSIGNED: "Chuyển người phụ trách",
  LEAD_REOPENED: "Mở lại khách",
  LEAD_UPDATED: "Sửa thông tin khách",
  NOTE_ADDED: "Ghi chú",
  RESPONSE_OVERDUE: "Quá hạn phản hồi",
  AI_SCORED: "AI chấm điểm",
  APPROVED: "Nhân viên duyệt lịch",
  RESCHEDULE_REQUESTED: "Nhân viên yêu cầu đổi giờ",
  APPROVAL_TIMEOUT: "Quá 24 giờ chưa duyệt",
  REMINDER_SENT: "Đã nhắc lịch",
  FEEDBACK_ASKED: "Đã hỏi cảm nhận",
  WARM_NUDGE_SENT: "Đã nhắc khách WARM",
  WARM_NURTURE_STARTED: "Bắt đầu nuôi khách WARM",
  STAFF_NUDGE_SENT: "Đã nhắc nhân viên duyệt lịch",
  HOT_NUDGE_SENT: "Đã nhắc sale gọi khách HOT",
  COLD_NURTURE_STARTED: "Đã đưa khách COLD vào bản tin",
  LEAD_EXPIRED: "Lịch chưa duyệt đã quá hạn",
  LEAD_EXPIRED_NOTIFIED: "Đã báo quản lý lịch quá hạn",
  VIEWING_RESCHEDULED: "Đổi giờ xem nhà",
  FEEDBACK_RECEIVED: "Khách gửi cảm nhận",
  FEEDBACK_ANALYZED: "AI phân tích cảm nhận",
  FEEDBACK_WORK_CREATED: "Tạo việc chăm sóc sau phản hồi",
  FEEDBACK_WORK_UPDATED: "Ghi kết quả liên hệ sau phản hồi",
  FEEDBACK_ALERT_RESOLVED: "Đối soát thông báo chăm sóc",
  CONTRACT_CREATED: "Tạo hợp đồng",
  CONTRACT_REDRAFT_REQUESTED: "Soạn lại hợp đồng",
  CONTRACT_DRAFTED: "Hợp đồng soạn xong",
  CONTRACT_SENT: "Hợp đồng gửi khách ký",
  CONTRACT_SIGNED: "Khách ký hợp đồng",
  CONTRACT_REJECTED: "Hợp đồng bị từ chối",
  CONTRACT_EXPIRED: "Hợp đồng hết hạn",
  CONTRACT_CANCELLED: "Huỷ hợp đồng đã ký",
  FOLLOWUP_FAILED: "Follow-up bị lỗi",
  STATUS_CHANGED: "Đổi trạng thái",
  VIEWING_NO_SHOW: "Khách không đến xem",
  VIEWING_CANCELLED: "Lịch xem bị huỷ",
  CUSTOMER_RESCHEDULE_REQUESTED: "Khách xin đổi lịch",
  ATTENDANCE_CHECK_SENT: "Đã nhắc xác nhận buổi xem",
  ATTENDANCE_ESCALATED: "Báo quản lý: buổi xem chưa xác nhận",
  DEPOSIT_RECEIVED: "Đã nhận tiền cọc",
  PROPERTY_RESERVED: "Căn chuyển sang giữ cọc",
  PROPERTY_SOLD: "Căn đã bán",
  PROPERTY_REOPENED: "Căn mở bán lại",
  CONTACTED: "Đã liên hệ được khách",
  CONTACT_ATTEMPTED: "Đã gọi, chưa liên hệ được",
  LADDER_STEP_SENT: "Đã nhắc theo bậc follow-up",
  LADDER_APPROVED: "Nhân viên duyệt thư gửi khách",
  LADDER_SKIPPED: "Nhân viên bỏ qua lời nhắc",
  LEAD_STALE_CLOSED: "Đóng khách im lặng quá 14 ngày",
  REBOOK_INVITE_SENT: "Đã mời khách hẹn xem lại",
  REBOOK_INVITE_SKIPPED: "Không gửi thư mời hẹn lại",
  CONTRACT_PRICE_AGREED: "Ghi giá thoả thuận",
  CONTRACT_ARCHIVED: "Lưu bản hợp đồng đã ký",
  VIEWING_CONFIRMATION_SENT: "Đã gửi thư xác nhận lịch",
  VIEWING_CONFIRMATION_FAILED: "Chưa gửi được thư xác nhận lịch",
  CARE_EMAIL_CONSENT_GRANTED: "Khách cấp quyền nhận email chăm sóc",
  CARE_EMAIL_CONSENT_REVOKED: "Khách rút quyền nhận email chăm sóc",
  LADDER_BLOCKED: "Chặn gửi thư chăm sóc L9",
  RESCHEDULE_TASK_RESOLVED: "Đã xử lý yêu cầu đổi giờ",
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

export interface CreateViewingInput {
  name: string;
  email: string;
  phone: string;
  budget: number;
  needs?: string;
  propertyId: number;
  viewingTime: string;
  source?: string;
  careEmailConsent?: boolean;
  // Ô bẫy bot, người thật để trống
  website?: string;
}

// Đường công khai: chỉ trả mã, không trả thông tin khách
export interface CreateViewingResult {
  viewing: Pick<Viewing, "id" | "viewingTime">;
  lead: Pick<Lead, "id">;
}

export interface Stats {
  total: number;
  hot: number;
  warm: number;
  cold: number;
  bySource?: { source: string; count: number }[];
  byAssignee?: { assignedUserId: number | null; count: number }[];
  overdueResponses?: number;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Gửi kèm token đăng nhập (nếu có). API công khai bỏ qua header này.
  const token = getToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { cache: "no-store", ...init, headers });
  } catch {
    throw new ApiError(
      `Không kết nối được backend (${API_URL}). Hãy kiểm tra backend đã chạy chưa.`,
      0,
    );
  }

  if (!res.ok) await throwApiError(res, token);

  return (await res.json()) as T;
}

// Dùng chung cho mọi lời gọi có kèm token, kể cả tải file
async function throwApiError(res: Response, token: string | null): Promise<never> {
  // Token hết hạn: xoá phiên và đưa về trang đăng nhập. Bỏ qua nếu token đã được thay (vừa đổi mật khẩu)
  if (res.status === 401 && token && getToken() === token) {
    const current = window.location.pathname + window.location.search;
    clearSession();
    if (!window.location.pathname.startsWith("/admin/login")) {
      // tải lại cả trang để xoá sạch dữ liệu của phiên cũ
      window.location.href = loginPath(current);
    }
  }
  let message = `Lỗi ${res.status}`;
  try {
    const body = await res.json();
    const detail = Array.isArray(body.message)
      ? body.message.join("; ")
      : body.message;
    if (detail) message = detail;
  } catch {
    // giữ thông báo mặc định
  }
  throw new ApiError(message, res.status);
}

export function getProperties(): Promise<Property[]> {
  return request<Property[]>("/properties");
}

export interface PropertyInput {
  name: string;
  address: string;
  price: number;
  area: number;
  type: string;
  status?: string;
  // Chuỗi rỗng = xoá
  imageUrl?: string;
  description?: string;
  // Mảng rỗng = xoá hết (áp dụng cho mọi mảng); null = xoá thông số
  panoramas?: PanoramaRoom[];
  bedrooms?: number | null;
  bathrooms?: number | null;
  floors?: number | null;
  landArea?: number | null;
  floorArea?: number | null;
  roadWidth?: number | null;
  direction?: string | null;
  legalStatus?: string | null;
  furnishing?: string | null;
  occupancy?: string | null;
  images?: string[];
  features?: string[];
  furniture?: string[];
  nearby?: NearbyPlace[];
}

// Gồm cả căn đã ẩn (chỉ admin)
export function getAdminProperties(): Promise<Property[]> {
  return request<Property[]>("/properties/admin/all");
}

export function createProperty(input: PropertyInput): Promise<Property> {
  return request<Property>("/properties", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// cancelledViewings: số lịch xem đã huỷ khi chuyển sang "Đã bán"
export function updateProperty(id: number, input: Partial<PropertyInput>): Promise<Property & { cancelledViewings?: number }> {
  return request(`/properties/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// ---- Cảm nhận sau buổi xem ----

export type FeedbackInterest = "DEPOSIT" | "OTHER" | "NONE";

// Trang công khai của khách: chỉ có tên, căn nhà, giờ xem
export interface FeedbackInfo {
  leadName: string;
  propertyName: string | null;
  viewingTime: string | null;
  submitted: boolean;
}

export function getFeedbackInfo(token: string): Promise<FeedbackInfo> {
  return request<FeedbackInfo>(`/feedback/${encodeURIComponent(token)}`);
}

export function submitFeedback(
  token: string,
  body: { rating: number; interest: FeedbackInterest; comment?: string },
): Promise<{ ok: true }> {
  return request(`/feedback/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Cho trang chi tiết khách ở admin
export interface Feedback {
  id: number;
  leadId: number;
  rating: number | null;
  interest: FeedbackInterest | null;
  comment: string | null;
  submittedAt: string | null;
  aiSentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null;
  aiSummary: string | null;
  aiNextAction: string | null;
}

export async function getLeadFeedback(leadId: number): Promise<Feedback | null> {
  // Backend trả rỗng (không có nội dung) khi khách chưa có cảm nhận nào
  const text = await request<Feedback | null>(`/feedback/lead/${leadId}`).catch((e: unknown) => {
    if (e instanceof SyntaxError) return null;
    throw e;
  });
  return text;
}

// ---- Hợp đồng đặt cọc ----

export type ContractStatus = "DRAFTING" | "PENDING_APPROVAL" | "SENT" | "SIGNED" | "REJECTED" | "EXPIRED" | "CANCELLED";

// Cách xử lý tiền cọc khi huỷ hợp đồng đã ký (Điều 4)
export type ContractSettlement = "NOT_RECEIVED" | "FORFEITED" | "REFUNDED" | "COMPENSATED";
export const SETTLEMENT_LABELS: Record<ContractSettlement, string> = {
  NOT_RECEIVED: "Chưa nhận cọc",
  FORFEITED: "Khách mất cọc",
  REFUNDED: "Hoàn cọc cho khách",
  COMPENSATED: "Hoàn cọc và bồi thường",
};

export interface ContractRow {
  id: number;
  status: ContractStatus;
  depositAmount: string | number;
  createdAt: string;
  signedAt: string | null;
  leadId: number;
  leadName: string;
  propertyName: string;
}

// Kết quả kiểm bản lưu: backend tính lại SHA-256 của file hiện có và so với mã đã lưu
export interface ContractArchive {
  sha256: string;
  storedAt: string | null;
  verified: boolean;
  // MISSING: file không còn. MODIFIED: file còn nhưng mã băm không khớp.
  problem: "MISSING" | "MODIFIED" | null;
}

export interface ContractDetail {
  id: number;
  leadId: number;
  title: string | null;
  content: string | null;
  depositAmount: string | number;
  propertyPrice: string | number;
  status: ContractStatus;
  aiReview: string | null;
  rejectReason: string | null;
  approvedBy: string | null;
  createdBy: string | null;
  signerName: string | null;
  signature: string | null;
  signedAt: string | null;
  signedIp: string | null;
  depositReceivedAt: string | null;
  depositReceivedBy: string | null;
  // FE-48, FE-49 ghi; null nghĩa là theo giá niêm yết / chưa lưu bản đã ký
  agreedPrice?: string | number | null;
  signedFileSha256?: string | null;
  signedFileStoredAt?: string | null;
  // Bản lưu trữ PDF đã ký (FE-48); null là chưa lưu. Backend không trả đường dẫn file.
  archive?: ContractArchive | null;
  expiresAt: string | null;
  // Hạn quản lý duyệt, và ngày hết giữ căn (30 ngày từ lúc tạo hợp đồng)
  approvalDueAt: string | null;
  holdUntil: string | null;
  // Chỉ có khi quản lý huỷ hợp đồng đã ký
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  settlement: ContractSettlement | null;
  refundAmount: string | number | null;
  createdAt: string;
  signUrl: string | null;
  lead: { id: number; name: string; email: string | null; phone: string } | null;
  property: Property | null;
}

export function getContracts(): Promise<ContractRow[]> {
  return request<ContractRow[]>("/contracts");
}

export function getContract(id: number): Promise<ContractDetail> {
  return request<ContractDetail>(`/contracts/${id}`);
}

// agreedPrice (tuỳ chọn): giá đã thoả thuận với khách; bỏ trống thì hợp đồng theo giá niêm yết của căn (FE-48)
export function createContract(
  leadId: number,
  depositAmount: number,
  propertyId?: number,
  agreedPrice?: number,
): Promise<{ id: number }> {
  return request<{ id: number }>("/contracts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      leadId,
      depositAmount,
      ...(propertyId !== undefined && { propertyId }),
      ...(agreedPrice !== undefined && { agreedPrice }),
    }),
  });
}

// Tải bản đã ký (PDF). Gọi bằng fetch kèm token rồi lưu blob, vì link thường không mang được header Authorization.
export async function downloadSignedFile(id: number): Promise<{ blob: Blob; fileName: string; verified: boolean }> {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/contracts/${id}/signed-file`, { cache: "no-store", headers });
  } catch {
    throw new ApiError(`Không kết nối được backend (${API_URL}). Hãy kiểm tra backend đã chạy chưa.`, 0);
  }
  if (!res.ok) await throwApiError(res, token);
  const fileName = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `HD-${id}.pdf`;
  return { blob: await res.blob(), fileName, verified: res.headers.get("X-Archive-Verified") === "true" };
}

// Hợp đồng kẹt ở bước soạn (n8n lỗi): gọi n8n soạn lại, hoặc huỷ để trả căn
export function redraftContract(id: number): Promise<{ ok: true }> {
  return request(`/contracts/${id}/redraft`, { method: "POST" });
}

export function cancelContract(id: number): Promise<{ ok: true }> {
  return request(`/contracts/${id}/cancel`, { method: "POST" });
}

export function markDepositReceived(id: number): Promise<ContractDetail> {
  return request<ContractDetail>(`/contracts/${id}/deposit-received`, { method: "POST" });
}

// Quản lý lưu lại bản đã ký (FE-49): lần đầu cho hợp đồng chưa lưu, hoặc phục hồi khi file mất hay bị sửa.
// written=false khi bản lưu cũ còn nguyên vẹn nên backend không ghi gì.
export interface ArchiveRetryResult {
  ok: true;
  written: boolean;
  restoredBecause: "MISSING" | "MODIFIED" | null;
  fileName: string;
  sha256: string;
  storedAt: string;
}

export function retryContractArchive(id: number): Promise<ArchiveRetryResult> {
  return request<ArchiveRetryResult>(`/contracts/${id}/archive-retry`, { method: "POST" });
}

// emailSent=false: chưa gửi được thư cho khách, quản lý phải tự gửi link ký
export function approveContract(id: number): Promise<{ ok: true; emailSent: boolean; signUrl: string | null }> {
  return request(`/contracts/${id}/approve`, { method: "POST" });
}

// Chờ duyệt thì là từ chối; đã gửi khách thì là rút lại (emailSent: đã báo khách bằng email chưa)
export function rejectContract(id: number, reason: string): Promise<{ ok: true; emailSent?: boolean }> {
  return request(`/contracts/${id}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

export function cancelSignedContract(
  id: number,
  body: { settlement: ContractSettlement; refundAmount?: number; reason: string },
): Promise<ContractDetail> {
  return request<ContractDetail>(`/contracts/${id}/cancel-signed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Trang ký công khai của khách
export interface SignInfo {
  id: number;
  title: string | null;
  content: string | null;
  customerName: string;
  propertyName: string | null;
  propertyAddress: string | null;
  propertyPrice: string | number;
  // Giá thoả thuận (FE-48); null là theo giá niêm yết
  agreedPrice: string | number | null;
  depositAmount: string | number;
  status: ContractStatus;
  expiresAt: string | null;
  createdAt: string;
  approvedBy: string | null;
  signedAt: string | null;
  signerName: string | null;
  // Chỉ có khi hợp đồng đã ký (kể cả đã huỷ sau khi ký)
  signature: string | null;
  cancelledAt: string | null;
}

export function getSignInfo(token: string): Promise<SignInfo> {
  return request<SignInfo>(`/sign/${encodeURIComponent(token)}`);
}

export function submitSignature(
  token: string,
  body: { signerName: string; signature: string; agree: boolean },
): Promise<{ ok: true }> {
  return request(`/sign/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ---- Báo cáo kinh doanh (chỉ quản lý) ----

export interface ReportRow {
  id: number;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  headline: string | null;
  alertCount: number;
}

export interface ReportDetail {
  id: number;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  metrics: Record<string, unknown>;
  analysis: Record<string, unknown>;
  alerts: string[];
}

export function getReports(): Promise<ReportRow[]> {
  return request<ReportRow[]>("/reports");
}

export function getReport(id: number): Promise<ReportDetail> {
  return request<ReportDetail>(`/reports/${id}`);
}

export function runReportNow(): Promise<{ ok: true }> {
  return request("/reports/run", { method: "POST" });
}

export function getProperty(id: number): Promise<Property> {
  return request<Property>(`/properties/${id}`);
}

export function getLeads(level?: Level): Promise<Lead[]> {
  const query = level ? `?level=${level}` : "";
  return request<Lead[]>(`/leads${query}`);
}

export function getLead(id: number): Promise<LeadDetail> {
  return request<LeadDetail>(`/leads/${id}`);
}

export function getLeadEvents(id: number): Promise<LeadEvent[]> {
  return request<LeadEvent[]>(`/leads/${id}/events`);
}

// Một lượt hỏi đáp của bot Telegram gắn với khách (FE-36); văn bản đã che email và số dài
export type ChatRoute = "COMMAND" | "BLOCKED" | "AGENT" | "STAFF" | "OUT_OF_SCOPE";
export interface LeadChatLog {
  id: number;
  createdAt: string;
  route: ChatRoute;
  question: string;
  reply: string;
  escalated: boolean;
}

export const CHAT_ROUTE_LABELS: Record<ChatRoute, string> = {
  COMMAND: "Lệnh",
  BLOCKED: "Bị chặn",
  AGENT: "Bot tư vấn",
  STAFF: "Chuyển nhân viên",
  OUT_OF_SCOPE: "Ngoài phạm vi",
};

export function getLeadChatLogs(id: number): Promise<LeadChatLog[]> {
  return request<LeadChatLog[]>(`/leads/${id}/chat-logs`);
}

export interface CreateLeadInput {
  name: string;
  phone: string;
  source: string;
  email?: string;
  budget?: number;
  needs?: string;
  assignedUserId?: number;
  interestedPropertyIds?: number[];
  note?: string;
}

export interface IntakeResult { lead: Lead; created: boolean; reopened: boolean }
// Khách của người khác: canOpen = false, máy chủ không trả tên và tiến độ
export interface LeadLookup {
  id: number;
  canOpen: boolean;
  name: string | null;
  status: LeadStatus | null;
  assignedUserId: number | null;
  assignedUserName: string | null;
}

export async function lookupLeadByPhone(phone: string): Promise<LeadLookup | null> {
  const result = await request<{ lead: LeadLookup | null }>(`/leads/lookup?phone=${encodeURIComponent(phone)}`);
  return result.lead;
}

// Admin nhập tay; trùng số điện thoại trả 409, không sửa lead cũ.
export function createLead(input: CreateLeadInput): Promise<IntakeResult> {
  return request("/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

export function reassignLead(id: number, assignedUserId: number, note?: string): Promise<Lead> {
  return request(`/leads/${id}/assignee`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assignedUserId, note }) });
}

// Chỉ gửi ô đã đổi. Số điện thoại: chỉ quản lý.
export interface UpdateLeadInput {
  name?: string;
  phone?: string;
  email?: string | null;
  budget?: number | null;
  needs?: string | null;
}

export function updateLeadInfo(id: number, input: UpdateLeadInput): Promise<Lead> {
  return request(`/leads/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

export function reopenLead(id: number, input: { note?: string; assignedUserId?: number }): Promise<Lead> {
  return request(`/leads/${id}/reopen`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

export function addLeadNote(id: number, note: string): Promise<LeadEvent> {
  return request(`/leads/${id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
}

export type AssigneeOption = Pick<UserAccount, "id" | "name" | "role" | "acceptingLeads" | "active">;
export type UserRoutingInfo = Pick<UserAccount, "id" | "name" | "email" | "role" | "acceptingLeads" | "telegramChatId">;
export function getMyRouting(): Promise<UserRoutingInfo> {
  return request("/users/me/routing");
}
export function getAssignees(): Promise<AssigneeOption[]> {
  return request("/users/assignees");
}

export function updateUserRouting(id: number, input: { acceptingLeads?: boolean; telegramChatId?: string | null }): Promise<UserAccount> {
  return request(`/users/${id}/routing`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

export function getStats(): Promise<Stats> {
  return request<Stats>("/stats");
}

// Trang Đội sale (chỉ quản lý): số khách và kết quả của từng người phụ trách
export type TeamPeriod = "now" | "week" | "month";
export type TeamOpenStatus = "CONSULTING" | "NEW" | "CONFIRMED" | "VIEWED" | "DEPOSIT";
export interface TeamOwner {
  id: number | null; // null = chưa phân công
  name: string;
  role: "SALE" | "MANAGER" | null;
  acceptingLeads: boolean | null;
  open: Record<TeamOpenStatus | "total", number>;
  overdue: number;
  idle: number;
  assigned: number;
  attended: number;
  signed: number;
  lost: number;
}
export interface TeamStats {
  period: TeamPeriod;
  from: string | null;
  to: string | null;
  acceptingSales: number;
  totalSales: number;
  owners: TeamOwner[];
  totals: Omit<TeamOwner, "id" | "name" | "role" | "acceptingLeads">;
}
export function getTeamStats(period: TeamPeriod): Promise<TeamStats> {
  return request<TeamStats>(`/stats/team?period=${period}`);
}

export function createViewing(
  input: CreateViewingInput,
): Promise<CreateViewingResult> {
  return request<CreateViewingResult>("/viewings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

// Khung giờ khách đặt được của một căn (FE-34). date/time là giờ Việt Nam, start là ISO UTC gửi lại làm viewingTime.
export interface ViewingSlot {
  time: string;
  start: string;
  available: boolean;
}
export interface ViewingSlotDay {
  date: string;
  slots: ViewingSlot[];
}
export interface ViewingSlots {
  earliest: string;
  latest: string;
  days: ViewingSlotDay[];
}

export function getViewingSlots(propertyId: number): Promise<ViewingSlots> {
  return request<ViewingSlots>(`/viewings/slots?propertyId=${propertyId}`);
}

// ---- Khu quản trị (cần đăng nhập) ----

export interface LoginResult {
  accessToken: string;
  user: SessionUser;
}

export function login(email: string, password: string): Promise<LoginResult> {
  return request<LoginResult>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export interface Funnel {
  total: number;
  byStatus: Record<LeadStatus, number>;
  conversionRate: number;
  // Khách từng ký, kể cả hợp đồng sau đó bị huỷ
  signedLeads: number;
  pendingApproval: number;
  failedAutomation: number;
  viewingsToday: number;
  noShow: number;
}

export function getFunnel(): Promise<Funnel> {
  return request<Funnel>("/stats/funnel");
}

interface ScheduleBase {
  id: number;
  viewingTime: string;
  viewingStatus: ViewingStatus;
  assignedUserId: number | null;
  assignedUserName: string | null;
  propertyId: number;
  propertyName: string;
  propertyAddress: string;
  propertyStatus: PropertyStatus;
}

// Buổi xem của khách mình phụ trách (quản lý: mọi khách)
export interface OwnScheduleRow extends ScheduleBase {
  canOpen: true;
  leadId: number;
  leadName: string;
  leadPhone: string;
  leadLevel: Level | null;
  leadStatus: LeadStatus;
}

// Buổi xem của khách người khác: máy chủ chỉ trả giờ, căn và tên sale
export interface OtherScheduleRow extends ScheduleBase {
  canOpen: false;
  leadId: null;
  leadName: null;
  leadPhone: null;
  leadLevel: null;
  leadStatus: "NEW" | "CONFIRMED" | null;
}

export type ScheduleRow = OwnScheduleRow | OtherScheduleRow;

export function getSchedule(): Promise<ScheduleRow[]> {
  return request<ScheduleRow[]>("/viewings/schedule");
}

// Thư báo khách sau khi lịch đã lưu. SENDING: đang gửi. NO_EMAIL, FAILED: khách không nhận được thư, nhân viên phải gọi báo.
export type VisitMail = "SENDING" | "NO_EMAIL" | "FAILED";

// Kết quả một thao tác để hiện cho nhân viên; call = còn phải gọi điện báo khách
export interface ActionResult {
  text: string;
  call?: boolean;
}
export function withMail(done: string, mail: VisitMail | null | undefined, sending: string): ActionResult {
  if (mail === "NO_EMAIL") return { text: `${done} Khách không có email, hãy gọi điện báo khách.`, call: true };
  if (mail === "FAILED") return { text: `${done} Chưa gửi được thư, hãy gọi điện báo khách.`, call: true };
  return { text: mail === "SENDING" ? `${done} ${sending}` : done };
}

// Duyệt là chốt lịch ngay, không phụ thuộc thư gửi được hay không
export function approveLead(id: number): Promise<{ ok: true; mail: VisitMail }> {
  return request(`/leads/${id}/approve`, { method: "POST" });
}

// Nhân viên đặt lịch hộ khách, lịch được chốt luôn
export function bookViewing(leadId: number, propertyId: number, viewingTime: string): Promise<{ viewing: Viewing; mail: VisitMail }> {
  return request(`/leads/${leadId}/viewings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ propertyId, viewingTime }),
  });
}

// Khách đồng ý giữ giờ cũ: đóng yêu cầu đổi giờ và báo khách lịch không đổi
export function keepViewingTime(viewingId: number): Promise<{ mail: VisitMail | null }> {
  return request(`/viewings/${viewingId}/reschedule-task/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note: "Khách đồng ý giữ giờ cũ" }),
  });
}

// Lần gửi chưa rõ kết quả, chờ quản lý đối soát (chỉ quản lý)
export interface DeliveryReview {
  id: number;
  workflow: "L1B" | "L2" | "L3" | "L5" | "L9";
  actionType: string;
  entityType: string;
  entityId: number;
  leadId: number | null;
  leadName: string | null;
  recipientMasked: string | null;
  reason: string | null;
  attemptedAt: string;
  metadata: { viewingTime?: string } | null;
}
export function getDeliveryReview(): Promise<DeliveryReview[]> {
  return request("/delivery-actions/review");
}
export function resolveDelivery(id: number, resolution: "delivered" | "not-delivered", note: string): Promise<unknown> {
  return request(`/delivery-actions/review/${id}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ resolution, note }),
  });
}

export const CONTACT_ATTEMPT_OPTIONS = [
  { value: "NO_ANSWER", label: "Không nghe máy" },
  { value: "BUSY", label: "Máy bận" },
  { value: "CALL_BACK", label: "Hẹn gọi lại" },
  { value: "WRONG_NUMBER", label: "Sai số điện thoại" },
] as const;
export type ContactAttemptResult = (typeof CONTACT_ATTEMPT_OPTIONS)[number]["value"];

export function markLeadContacted(id: number): Promise<Lead & { sessionContactedAt: string }> {
  return request(`/leads/${id}/contacted`, { method: "POST" });
}

export function recordLeadContactAttempt(id: number, result: ContactAttemptResult): Promise<Lead> {
  return request(`/leads/${id}/contact-attempts`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ result }),
  });
}

export function setLeadStatus(
  id: number,
  status: "VIEWED" | "LOST",
  note?: string,
  reason?: LostReason,
): Promise<Lead> {
  return request<Lead>(`/leads/${id}/admin-status`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, note, reason }),
  });
}

// Nhân viên ghi nhận kết quả buổi xem. Không đến: hẹn lại (kèm giờ mới) hoặc đóng (mất khách).
export function recordAttendance(
  viewingId: number,
  body:
    | { outcome: "ATTENDED"; note?: string }
    | { outcome: "NO_SHOW"; next: "CLOSE"; note?: string }
    | { outcome: "NO_SHOW"; next: "RESCHEDULE"; viewingTime: string; note?: string },
): Promise<Lead & { mail?: VisitMail | null }> {
  return request(`/viewings/${viewingId}/attendance`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// "Khách có đến" ghi được từ 30 phút trước giờ hẹn; "không đến" chỉ từ đúng giờ hẹn (giống backend)
export const ATTENDANCE_GRACE_MS = 30 * 60 * 1000;
export function viewingStarted(iso: string): boolean {
  return Date.now() >= new Date(iso).getTime() - ATTENDANCE_GRACE_MS;
}
export function viewingDue(iso: string): boolean {
  return Date.now() >= new Date(iso).getTime();
}

// ---- Việc cần làm trên trang Tổng quan ----
export interface TaskRow {
  leadId: number;
  leadName: string;
  leadPhone: string;
  leadLevel: Level | null;
  leadStatus: LeadStatus;
  viewingTime: string | null;
  propertyName: string | null;
  rating?: number | null;
  comment?: string | null;
  note?: string | null;
  requestedAt?: string;
  viewingId?: number;
  assigneeName?: string | null;
  dueAt?: string;
  requestCount?: number;
  propertyStatus?: PropertyStatus;
  cancelledAt?: string;
  contractId?: number;
  signedAt?: string | null;
  holdUntil?: string | null;
}

export interface Tasks {
  pendingAttendance: TaskRow[];
  wantsDeposit: TaskRow[];
  notInterested: TaskRow[];
  reservedBackups: TaskRow[];
  customerRequests: TaskRow[];
  customerCancelled: TaskRow[];
  depositUnconfirmed: TaskRow[];
  // Chỉ quản lý nhận được dữ liệu; sale luôn nhận mảng rỗng
  holdExpired: TaskRow[];
}

export function getTasks(): Promise<Tasks> {
  return request<Tasks>("/stats/tasks");
}

// ---- Khách tự quản lý lịch qua link /lich/<token> ----
export interface ManageBookingInfo {
  leadName: string;
  propertyName: string | null;
  propertyAddress: string | null;
  viewingTime: string | null;
  leadStatus: LeadStatus;
  viewingStatus: ViewingStatus;
  canChange: boolean;
  hasEmail?: boolean;
  emailMasked?: string | null;
  careEmailConsent?: boolean;
  careEmailConsentAt?: string | null;
  careEmailConsentVersion?: string;
}

export function getManageBooking(token: string): Promise<ManageBookingInfo> {
  return request<ManageBookingInfo>(`/viewings/manage/${encodeURIComponent(token)}`);
}

export function cancelBooking(token: string): Promise<{ ok: true }> {
  return request(`/viewings/manage/${encodeURIComponent(token)}/cancel`, { method: "POST" });
}

export function requestReschedule(token: string, note: string): Promise<{ ok: true }> {
  return request(`/viewings/manage/${encodeURIComponent(token)}/reschedule-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note: note.trim() || undefined }),
  });
}

export function updateCareEmailConsent(
  token: string,
  consent: boolean,
): Promise<{ ok: true; careEmailConsent: boolean; emailMasked: string | null; careEmailConsentAt: string | null }> {
  return request(`/viewings/manage/${encodeURIComponent(token)}/care-email-consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ consent }),
  });
}

// FE-35: nhân viên bấm Duyệt / Đổi giờ từ thông báo (không đăng nhập, token có chữ ký)
export interface StaffLinkInfo {
  action: "approve" | "reschedule";
  leadName: string;
  propertyName: string | null;
  propertyAddress: string | null;
  viewingTime: string | null;
  leadStatus: LeadStatus;
  viewingStatus: ViewingStatus;
  canAct: boolean;
  refusal: string | null;
}

export function getStaffLink(token: string): Promise<StaffLinkInfo> {
  return request<StaffLinkInfo>(`/viewings/staff-links/${encodeURIComponent(token)}`);
}

export function confirmStaffLink(token: string): Promise<{ ok: true; action: "approve" | "reschedule"; already?: true; mail?: VisitMail }> {
  return request(`/viewings/staff-links/${encodeURIComponent(token)}/confirm`, { method: "POST" });
}

// FE-45, FE-56: sale duyệt thư AI soạn cho khách (không đăng nhập, token có chữ ký).
// Hình dạng chốt ở docs/api-contract.md mục 3.10; backend làm ở FE-45, trang `/duyet-thu/[token]` làm ở FE-56.
export type LadderLinkState = "OPEN" | "HANDLED" | "EXPIRED";
export type LadderLinkRefusal = "NO_CONSENT" | "NO_EMAIL";
export type LadderSuggestionAction = "CALL" | "SEND_EMAIL" | "OFFER_VIEWING" | "WAIT";

export interface LadderLinkInfo {
  state: LadderLinkState;
  refusal: LadderLinkRefusal | null;
  refusalReason?: string | null;
  invalidCode?: string | null;
  invalidReason?: string | null;
  handledDecision?: LadderDecision | null;
  leadName: string;
  leadStatus: LeadStatus;
  assigneeName: string | null;
  kind: "REACH" | "QUIET";
  // Bậc nhắc 1, 3 hoặc 7 khi kind là REACH; null khi kind là QUIET
  step: 1 | 3 | 7 | null;
  propertyName: string | null;
  suggestion: { action: LadderSuggestionAction; reason: string; emailDraft: string | null };
  // true khi state là OPEN, không có refusal và suggestion.action khác WAIT.
  canSend: boolean;
  // Đã duyệt nhưng lần gửi trước chưa tới được n8n: gửi lại đúng approvedText, không sửa được nữa
  retryPending: boolean;
  approvedText: string | null;
}

export type LadderDecision = "SEND" | "SKIP";
export const LADDER_EMAIL_MAX_LENGTH = 1500;

export function getLadderLink(token: string): Promise<LadderLinkInfo> {
  return request<LadderLinkInfo>(`/followups/ladder-links/${encodeURIComponent(token)}`);
}

// `text` bắt buộc khi decision là SEND (không rỗng sau khi bỏ khoảng trắng, tối đa LADDER_EMAIL_MAX_LENGTH ký tự).
// `already` có khi link đã được dùng trước đó (kể cả hai tab bấm cùng lúc): không gửi thêm thư.
export function confirmLadderLink(
  token: string,
  decision: LadderDecision,
  text?: string,
): Promise<{ ok: true; decision: LadderDecision; already?: true }> {
  return request(`/followups/ladder-links/${encodeURIComponent(token)}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(decision === "SEND" ? { decision, text } : { decision }),
  });
}

export function rescheduleViewing(viewingId: number, viewingTime: string): Promise<Viewing & { mail: VisitMail | null }> {
  return request(`/viewings/${viewingId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ viewingTime }),
  });
}

// ISO (UTC) -> "YYYY-MM-DDTHH:mm" theo giờ Việt Nam, dùng cho ô datetime-local
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).replace(" ", "T").slice(0, 16);
}

export function formatVnd(value: string | number | null): string {
  if (value === null) return "Chưa cung cấp";
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return `${n.toLocaleString("vi-VN")} đ`;
}

// Backend trả thời gian ISO giờ UTC (đuôi Z): luôn hiển thị theo giờ Việt Nam.
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

// ---- Quản lý tài khoản & phân quyền (chỉ quản lý) ----

export interface UserAccount {
  id: number;
  email: string;
  name: string;
  role: "MANAGER" | "SALE";
  telegramChatId: string | null;
  acceptingLeads: boolean;
  // false = quản lý đã khoá tài khoản
  active: boolean;
  lastAssignedAt: string | null;
  createdAt: string;
}

export function getUsers(): Promise<UserAccount[]> {
  return request<UserAccount[]>("/users");
}

export function createUser(data: {
  email: string;
  name: string;
  password: string;
  role: "MANAGER" | "SALE";
}): Promise<UserAccount> {
  return request<UserAccount>("/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function setUserActive(id: number, active: boolean): Promise<{ id: number; active: boolean; acceptingLeads: boolean; openLeads: number }> {
  return request(`/users/${id}/active`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) });
}

export function resetUserPassword(id: number, password: string): Promise<{ id: number }> {
  return request(`/users/${id}/password`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
}

export function changeMyPassword(currentPassword: string, newPassword: string): Promise<{ accessToken: string; user: SessionUser }> {
  return request("/users/me/password", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, newPassword }) });
}

// Nhãn nguồn khách cho hiển thị
export const SOURCE_LABELS: Record<string, string> = {
  telegram: "Telegram",
  hotline: "Gọi hotline",
  property_sign: "Biển treo tại căn",
  walk_in: "Đến văn phòng",
  personal_zalo: "Zalo cá nhân",
  other: "Khác",
  facebook: "Facebook",
  zalo: "Zalo",
  google: "Google",
  tiktok: "TikTok",
  referral: "Giới thiệu",
  direct: "Trực tiếp",
};

export function sourceLabel(source: string | null): string {
  if (!source) return "Trực tiếp";
  return SOURCE_LABELS[source] ?? source;
}
