"use client";

import { useEffect, useState } from "react";
import { buttonClass, Icon, Modal, MODAL_INPUT, ModalField, ModalForm } from "@/components/ui";
import { getAssignees, reopenLead, type AssigneeOption, type LeadDetail } from "@/lib/api";
import { useSession } from "@/lib/auth";

// Khách đã đóng mà quay lại: người phụ trách hoặc quản lý mở lại hồ sơ
export default function LeadReopen({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const manager = session?.user.role === "MANAGER";
  if (!manager && session?.user.id !== lead.assignedUserId) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass("secondary", "md", "w-full")}>
        <Icon name="history" className="h-4 w-4" />
        Mở lại khách
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        width={500}
        icon="history"
        title="Mở lại khách"
        description={`${lead.name} trở về "Đang tư vấn", bỏ lý do không mua và tính lại hạn phản hồi.`}
      >
        <ReopenForm
          lead={lead}
          manager={manager}
          onSaved={() => {
            setOpen(false);
            onChanged();
          }}
        />
      </Modal>
    </>
  );
}

function ReopenForm({ lead, manager, onSaved }: { lead: LeadDetail; manager: boolean; onSaved: () => void }) {
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState("");
  const [people, setPeople] = useState<AssigneeOption[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!manager) return;
    let active = true;
    getAssignees()
      .then((data) => { if (active) setPeople(data); })
      .catch(() => { if (active) setLoadError("Không tải được danh sách nhân viên. Vẫn mở lại được với lựa chọn tự động."); });
    return () => { active = false; };
  }, [manager]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await reopenLead(lead.id, { note: note.trim() || undefined, assignedUserId: assignee ? Number(assignee) : undefined });
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không mở lại được khách.");
      setBusy(false);
    }
  }

  return (
    <ModalForm submitLabel="Mở lại khách" busyLabel="Đang mở lại…" busy={busy} dirty={note !== ""} error={error} onSubmit={() => void save()}>
      {manager && (
        <ModalField id="reopen-assignee" label="Người phụ trách" hint={loadError ?? "Tự động: giữ người cũ; người cũ đang ngừng nhận khách hoặc đã khoá thì chia theo lượt."}>
          <select id="reopen-assignee" aria-describedby="reopen-assignee-hint" className={MODAL_INPUT} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Tự động</option>
            {people
              .filter((u) => u.role === "MANAGER" || u.acceptingLeads)
              .map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.name}
                  {u.role === "MANAGER" ? " (quản lý)" : ""}
                </option>
              ))}
          </select>
        </ModalField>
      )}
      <ModalField id="reopen-note" label="Ghi chú" optional>
        <textarea id="reopen-note" rows={2} maxLength={1000} className={MODAL_INPUT} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Khách gọi lại, muốn xem căn khác" />
      </ModalField>
    </ModalForm>
  );
}
