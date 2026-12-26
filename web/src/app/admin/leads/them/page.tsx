import { redirect } from "next/navigation";

// Thêm khách nay là popup ở trang danh sách; giữ địa chỉ cũ cho ai đã lưu dấu trang
export default function AddCustomerPage() {
  redirect("/admin/leads?them=1");
}
