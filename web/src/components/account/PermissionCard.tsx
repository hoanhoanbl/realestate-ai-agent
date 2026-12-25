import { Icon, PanelTitle } from "@/components/ui";

interface Permission {
  feature: string;
  description: string;
  sale: boolean;
}

// Khớp bảng "Vai trò và quyền" ở docs/nghiep-vu/vai-tro-va-trang-thai.md mục 3. Quyền thật do backend kiểm, bảng này để đối chiếu.
// Quản lý làm được mọi việc trong bảng
const GROUPS: { title: string; rows: Permission[] }[] = [
  {
    title: "Chăm khách",
    rows: [
      { feature: "Xem khách, lịch, hợp đồng", description: "Danh sách và chi tiết khách, mức AI chấm, lịch xem nhà, hợp đồng, việc cần làm trên trang Tổng quan", sale: true },
      { feature: "Ghi chú kết quả liên hệ", description: "Sale ghi chú cho khách mình phụ trách; quản lý ghi chú mọi khách", sale: true },
      { feature: "Cấu hình nhận khách", description: "Sale chỉnh công tắc và Telegram của mình; quản lý chỉnh mọi tài khoản", sale: true },
      { feature: "Đánh dấu không mua", description: "Đóng khách kèm lý do", sale: true },
      { feature: "Chuyển người phụ trách", description: "Chuyển sale và đặt lại hạn phản hồi, có nhật ký", sale: false },
    ],
  },
  {
    title: "Lịch xem và hợp đồng",
    rows: [
      { feature: "Duyệt lịch, đổi giờ xem", description: "Duyệt lịch khách đặt hoặc đổi sang giờ khác; khách nhận email chốt lịch hoặc báo giờ mới (nếu có email)", sale: true },
      { feature: "Điểm danh buổi xem", description: "Ghi nhận khách có đến hay không, từ 30 phút trước giờ hẹn trở đi", sale: true },
      { feature: "Lập hợp đồng đặt cọc", description: "Lập hợp đồng cho khách đã xem nhà; AI soạn và rà nội dung", sale: true },
      { feature: "Duyệt, từ chối hợp đồng", description: "Duyệt để gửi link ký cho khách, hoặc từ chối kèm lý do", sale: false },
      { feature: "Xác nhận tiền cọc, đã bán", description: "“Đã nhận tiền cọc” sau khi khách ký; căn “Đã bán” khi hợp đồng của căn đã ký", sale: false },
    ],
  },
  {
    title: "Quản trị",
    rows: [
      { feature: "Quản lý nhà", description: "Thêm, sửa, ẩn căn nhà; ảnh, 360°, thông tin chi tiết", sale: false },
      { feature: "Báo cáo tuần", description: "Xem báo cáo AI hằng tuần, bấm tạo báo cáo ngay", sale: false },
      { feature: "Tạo tài khoản nhân viên", description: "Thêm tài khoản và chọn vai trò", sale: false },
    ],
  },
];

export default function PermissionCard() {
  return (
    <section aria-label="Ai được làm gì" className="adm-panel ac-perm">
      <PanelTitle icon="shield" title="Ai được làm gì" />
      <table>
        <caption className="sr-only">Quyền của sale và quản lý theo từng việc</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Việc</span>
            </th>
            <th scope="col">Sale</th>
            <th scope="col">Quản lý</th>
          </tr>
        </thead>
        {GROUPS.map((g) => (
          <tbody key={g.title}>
            <tr className="ac-perm-group">
              <th scope="rowgroup" colSpan={3}>
                {g.title}
              </th>
            </tr>
            {g.rows.map((r) => (
              <tr key={r.feature} title={r.description}>
                <th scope="row">
                  {r.feature}
                  <span className="sr-only">. {r.description}</span>
                </th>
                <td>
                  <Mark ok={r.sale} />
                </td>
                <td>
                  <Mark ok />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}

function Mark({ ok }: { ok: boolean }) {
  return (
    <span className={`inline-grid h-6 w-6 place-items-center rounded-full ${ok ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
      {ok ? <Icon name="check" className="h-3.5 w-3.5" /> : <span aria-hidden className="h-0.5 w-2.5 rounded bg-current" />}
      <span className="sr-only">{ok ? "Có quyền" : "Không có quyền"}</span>
    </span>
  );
}
