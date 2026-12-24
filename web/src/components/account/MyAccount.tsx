"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PermissionCard from "@/components/account/PermissionCard";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import LevelBadge from "@/components/LevelBadge";
import { Alert, DataTable, Icon, MODAL_INPUT, ModalField, PanelTitle, PersonCell, Skeleton, type Column } from "@/components/ui";
import { getLeads, getMyRouting, updateUserRouting, type Lead, type UserRoutingInfo } from "@/lib/api";
import { formatShort } from "@/lib/time";

const SHOWN = 6;
const CLOSED = ["LOST", "SIGNED"];

const LEAD_COLUMNS: Column<Lead>[] = [
  {
    key: "name",
    header: "Khách",
    cell: (l) => (
      <PersonCell name={l.name} size="sm" sub={l.phone}>
        <Link href={`/admin/leads/${l.id}`} className="-my-2.5 flex min-h-11 items-center font-semibold text-slate-900 hover:text-brand-700 sm:my-0 sm:min-h-0">
          {l.name}
        </Link>
      </PersonCell>
    ),
  },
  { key: "level", header: "AI chấm", cell: (l) => <LevelBadge level={l.level} /> },
  { key: "status", header: "Trạng thái", cell: (l) => <LeadStatusBadge status={l.status} short /> },
  { key: "assigned", header: "Nhận lúc", cell: (l) => <span className="whitespace-nowrap">{formatShort(l.assignedAt ?? l.createdAt)}</span> },
];

// Trang Tài khoản của sale: công tắc nhận khách, Telegram và khách đang giữ
export default function MyAccount() {
  const [account, setAccount] = useState<UserRoutingInfo | null>(null);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leadsError, setLeadsError] = useState(false);

  useEffect(() => {
    let active = true;
    getMyRouting()
      .then((a) => {
        if (active) setAccount(a);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : "Không tải được cấu hình nhận khách.");
      });
    getLeads()
      .then((l) => {
        if (active) setLeads(l);
      })
      .catch(() => {
        if (active) setLeadsError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const mine = account && leads ? leads.filter((l) => l.assignedUserId === account.id && !CLOSED.includes(l.status)).sort((a, b) => (b.assignedAt ?? b.createdAt).localeCompare(a.assignedAt ?? a.createdAt)) : null;

  return (
    <section className="pg-root">
      <div className="pg pg-min">
        <div className="ac-grid">
          <div className="ac-col">
            {error && <Alert>{error}</Alert>}
            {account ? (
              <>
                <header className="ac-me">
                  <span aria-hidden className="grid h-16 w-16 shrink-0 place-items-center rounded-[20px] bg-[#ffffff] text-[#12256b]">
                    <Icon name="user" className="h-8 w-8" />
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-[22px] font-bold leading-tight [overflow-wrap:anywhere]">{account.name}</h1>
                    <p className="text-sm text-[#dbe6ff] [overflow-wrap:anywhere]">Nhân viên sale, {account.email}</p>
                  </div>
                </header>
                <RoutingCard account={account} onSaved={setAccount} />
              </>
            ) : (
              !error && <Skeleton className="h-72 rounded-[1.125rem]" />
            )}
            <section aria-label="Khách bạn đang giữ" className="adm-panel ac-leads">
              <div className="px-4 pb-2 pt-3.5">
                <PanelTitle icon="briefcase" title="Khách bạn đang giữ">
                  {mine && mine.length > 0 && (
                    <Link href="/admin/leads" className="inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-brand-700 hover:underline sm:min-h-0">
                      {mine.length > SHOWN ? `Xem đủ ${mine.length} khách` : `${mine.length} khách đang mở`} <Icon name="chevronRight" className="h-4 w-4" />
                    </Link>
                  )}
                </PanelTitle>
              </div>
              {leadsError ? (
                <p role="alert" className="px-4 pb-4 text-sm text-red-700">
                  Không tải được danh sách khách. Tải lại trang để thử lại.
                </p>
              ) : (
                <DataTable
                  bare
                  caption="Khách bạn đang giữ"
                  columns={LEAD_COLUMNS}
                  rows={mine?.slice(0, SHOWN) ?? null}
                  failed={error !== null}
                  rowKey={(l) => l.id}
                  rowHref={(l) => `/admin/leads/${l.id}`}
                  empty={{ icon: "users", title: "Bạn chưa giữ khách nào", description: "Khách mới được chia sẽ hiện ở đây." }}
                />
              )}
            </section>
          </div>
          <PermissionCard />
        </div>
      </div>
    </section>
  );
}

function RoutingCard({ account, onSaved }: { account: UserRoutingInfo; onSaved: (a: UserRoutingInfo) => void }) {
  const [accepting, setAccepting] = useState(account.acceptingLeads);
  const [telegram, setTelegram] = useState(account.telegramChatId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = accepting !== account.acceptingLeads || telegram.trim() !== (account.telegramChatId ?? "");

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await updateUserRouting(account.id, { acceptingLeads: accepting, telegramChatId: telegram.trim() || null });
      onSaved(next);
      setTelegram(next.telegramChatId ?? "");
      setSaved(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không lưu được cấu hình.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      aria-label="Nhận khách"
      className="adm-panel pg-card"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <PanelTitle icon="bell" title="Nhận khách" />
      <div className="ac-routing">
        <label className="adm-tile !px-4 !py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{accepting ? "Đang nhận khách" : "Tạm ngừng nhận khách"}</span>
            <span className="mt-0.5 block text-xs font-normal text-slate-600">Tắt khi bạn nghỉ hoặc quá tải. Khách đang phụ trách vẫn giữ nguyên.</span>
          </span>
          <input type="checkbox" role="switch" checked={accepting} disabled={busy} onChange={(e) => setAccepting(e.target.checked)} className="peer sr-only" />
          <span aria-hidden className="ac-switch ac-switch-lg" />
        </label>
        <ModalField id="me-telegram" label="Telegram cá nhân" optional icon="send">
          <input id="me-telegram" value={telegram} onChange={(e) => setTelegram(e.target.value)} className={MODAL_INPUT} inputMode="numeric" pattern="[1-9][0-9]{0,19}" title="Chỉ gồm chữ số" maxLength={20} autoComplete="off" disabled={busy} placeholder="Mã số Telegram của bạn" />
        </ModalField>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className={`min-w-0 flex-1 basis-60 rounded-xl px-3.5 py-2.5 text-[13px] font-medium ${saved && !changed ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>
          {saved && !changed ? "Đã lưu cấu hình nhận khách." : account.telegramChatId ? "Khách mới sẽ báo qua Telegram của bạn." : "Gắn Telegram để nhận tin ngay khi có khách mới."}
        </p>
        <button type="submit" disabled={busy || !changed} className="adm-modal-btn w-full sm:w-auto" data-tone="blue">
          <Icon name="check" className="h-[18px] w-[18px]" />
          {busy ? "Đang lưu…" : "Lưu cấu hình"}
        </button>
      </div>
    </form>
  );
}
