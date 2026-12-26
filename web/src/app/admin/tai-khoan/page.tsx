"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import LoadBar from "@/components/account/LoadBar";
import MyAccount from "@/components/account/MyAccount";
import PermissionCard from "@/components/account/PermissionCard";
import { AddUserModal, RoutingModal } from "@/components/AccountModals";
import { Alert, Badge, Button, DataTable, Icon, PersonCell, rowActionClass, StatTile, TableSearch, TableTabs, useConfirm, type Column } from "@/components/ui";
import { getTeamStats, getUsers, setUserActive, updateUserRouting, type TeamOwner, type UserAccount, type UserRoutingInfo } from "@/lib/api";
import { useSession, type Role } from "@/lib/auth";
import { normalizeText } from "@/lib/property";
import { formatDate } from "@/lib/time";
import { ResetPasswordModal } from "./PasswordModals";

// Người chưa giữ khách nào không có trong số liệu đội sale
const NONE: TeamOwner["open"] = { CONSULTING: 0, NEW: 0, CONFIRMED: 0, VIEWED: 0, DEPOSIT: 0, total: 0 };

type RoleFilter = "ALL" | Role;

export default function AccountsPage() {
  const session = useSession();
  if (!session) return null;
  return session.user.role === "MANAGER" ? <ManageAccounts selfId={session.user.id} /> : <MyAccount />;
}

function ManageAccounts({ selfId }: { selfId: number }) {
  const [users, setUsers] = useState<UserAccount[] | null>(null);
  // Số khách đang giữ của từng người; lỗi tải thì cột này hiện dấu gạch, phần còn lại vẫn dùng được
  const [load, setLoad] = useState<Map<number, TeamOwner["open"]> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState<RoleFilter>("ALL");
  const [query, setQuery] = useState("");
  // Tài khoản đang mở popup cấu hình nhận khách
  const [routing, setRouting] = useState<UserAccount | null>(null);
  // Công tắc đang chờ máy chủ trả lời
  const [switching, setSwitching] = useState<number | null>(null);

  // Tài khoản đang đặt lại mật khẩu
  const [resetting, setResetting] = useState<UserAccount | null>(null);
  // Vừa khoá người còn khách đang mở: nhắc cho tới khi quản lý đóng
  const [handover, setHandover] = useState<{ id: number; name: string; open: number } | null>(null);
  const [locking, setLocking] = useState<number | null>(null);
  const { ask, dialog } = useConfirm();

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    getUsers()
      .then((data) => {
        if (!active) return;
        setUsers(data);
        setError(null);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : "Lỗi khi tải danh sách người dùng.");
      });
    getTeamStats("now")
      .then((team) => {
        if (active) setLoad(new Map(team.owners.filter((o) => o.id !== null).map((o) => [o.id as number, o.open])));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [version]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const found = useMemo(() => {
    const q = normalizeText(query);
    return (users ?? []).filter((u) => !q || normalizeText(`${u.name} ${u.email}`).includes(q));
  }, [users, query]);
  const visible = useMemo(() => found.filter((u) => role === "ALL" || u.role === role), [found, role]);

  const all = users ?? [];
  const sales = all.filter((u) => u.role === "SALE" && u.active);
  const managers = all.filter((u) => u.role === "MANAGER").length;
  const max = Math.max(1, ...[...(load?.values() ?? [])].map((o) => o.total));
  const openTotal = load ? [...load.values()].reduce((sum, o) => sum + o.total, 0) : null;

  function apply(value: UserRoutingInfo) {
    setUsers((list) => list?.map((u) => (u.id === value.id ? { ...u, ...value } : u)) ?? null);
  }

  async function toggle(u: UserAccount) {
    const next = !u.acceptingLeads;
    setSwitching(u.id);
    setError(null);
    try {
      apply(await updateUserRouting(u.id, { acceptingLeads: next }));
      setNotice(next ? `${u.name} bắt đầu nhận khách mới.` : `${u.name} tạm ngừng nhận khách mới. Khách đang giữ không đổi.`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không đổi được công tắc nhận khách.");
    } finally {
      setSwitching(null);
    }
  }

  async function toggleLock(u: UserAccount) {
    const lock = u.active;
    const ok = await ask(
      lock
        ? { title: `Khoá tài khoản ${u.name}?`, description: "Người này bị đăng xuất ngay, không đăng nhập lại được và không được chia khách.", confirmLabel: "Khoá tài khoản", tone: "red", icon: "lock" }
        : { title: `Mở khoá tài khoản ${u.name}?`, description: u.role === "SALE" ? "Người này đăng nhập lại được. Muốn được chia khách mới thì bật thêm công tắc Nhận khách." : "Người này đăng nhập lại được.", confirmLabel: "Mở khoá", icon: "lock" },
    );
    if (!ok) return;
    setLocking(u.id);
    setError(null);
    setHandover(null);
    try {
      const result = await setUserActive(u.id, !lock);
      setUsers((list) => list?.map((x) => (x.id === u.id ? { ...x, active: result.active, acceptingLeads: result.acceptingLeads } : x)) ?? null);
      setNotice(lock ? `Đã khoá tài khoản ${u.name}.` : `Đã mở khoá tài khoản ${u.name}.`);
      if (lock && result.openLeads > 0) setHandover({ id: u.id, name: u.name, open: result.openLeads });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không đổi được trạng thái tài khoản.");
    } finally {
      setLocking(null);
    }
  }

  const accept = (u: UserAccount) =>
    u.role !== "SALE" ? (
      <span className="text-[13px] text-slate-600">Khi hết sale nhận</span>
    ) : (
      <button type="button" role="switch" aria-checked={u.acceptingLeads} aria-label={`Nhận khách, ${u.name}`} disabled={switching !== null || !u.active} onClick={() => void toggle(u)} className="ac-toggle">
        <span aria-hidden className="ac-switch" />
        <span className="text-[13px] font-medium text-slate-700">{u.acceptingLeads ? "Đang nhận" : "Tạm ngừng"}</span>
      </button>
    );
  const telegram = (u: UserAccount) => (u.telegramChatId ? <Badge tone="green">Đã gắn</Badge> : <Badge tone="amber">Chưa gắn</Badge>);
  const status = (u: UserAccount) => <Badge tone={u.active ? "green" : "amber"}>{u.active ? "Đang hoạt động" : "Đã khoá"}</Badge>;
  const actions = (u: UserAccount) => (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={rowActionClass("main")} aria-label={`Cấu hình nhận khách của ${u.name}`} onClick={() => setRouting(u)}>
        Cấu hình
      </button>
      {/* Chính mình: đổi mật khẩu ở góc menu, và không tự khoá được */}
      {u.id !== selfId && (
        <>
          <button type="button" className={rowActionClass()} aria-label={`Đặt lại mật khẩu của ${u.name}`} onClick={() => setResetting(u)}>
            Đặt lại mật khẩu
          </button>
          <button type="button" className={rowActionClass()} aria-label={`${u.active ? "Khoá" : "Mở khoá"} tài khoản ${u.name}`} disabled={locking !== null} onClick={() => void toggleLock(u)}>
            {u.active ? "Khoá" : "Mở khoá"}
          </button>
        </>
      )}
    </div>
  );
  const holding = (u: UserAccount) => <LoadBar open={load ? (load.get(u.id) ?? NONE) : null} max={max} />;

  const columns: Column<UserAccount>[] = [
    { key: "name", header: "Họ và tên", sort: (u) => u.name, cell: (u) => <PersonCell name={u.name} sub={<span className="font-normal">{u.email}</span>} /> },
    { key: "role", header: "Vai trò", sort: (u) => u.role, cell: (u) => <RoleBadge role={u.role} /> },
    { key: "active", header: "Tài khoản", sort: (u) => Number(u.active), cell: status },
    { key: "accept", header: "Nhận khách", sort: (u) => (u.role === "SALE" ? Number(u.acceptingLeads) : null), cell: accept },
    { key: "load", header: "Khách đang giữ", sort: (u) => load?.get(u.id)?.total ?? null, cell: holding },
    { key: "telegram", header: "Telegram", cell: telegram },
    { key: "created", header: "Ngày tạo", className: "hidden min-[1720px]:table-cell", sort: (u) => u.createdAt, cell: (u) => <span className="whitespace-nowrap">{formatDate(u.createdAt)}</span> },
    { key: "action", header: "Thao tác", hideHeader: true, align: "right", cell: actions },
  ];

  return (
    <section className="pg-root">
      <div className="pg pg-min">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Tài khoản và phân quyền</h1>
          <Button onClick={() => setAdding(true)}>
            <Icon name="plus" className="h-4 w-4" />
            Thêm nhân sự
          </Button>
        </div>
        <div className="pg-tiles">
          <StatTile icon="users" tone="blue" value={users ? all.length : "–"} label={users ? `Tài khoản, ${managers} quản lý` : "Tài khoản"} />
          <StatTile icon="checkCircle" tone="green" value={users ? `${sales.filter((u) => u.acceptingLeads).length}/${sales.length}` : "–"} label="Sale đang nhận khách" />
          <StatTile icon="briefcase" tone="violet" value={openTotal ?? "–"} label="Khách đang được giữ" />
          <StatTile icon="send" tone="amber" value={users ? `${all.filter((u) => u.telegramChatId).length}/${all.length}` : "–"} label="Đã gắn Telegram" />
        </div>
        {notice && <Alert tone="success">{notice}</Alert>}
        {handover && (
          <Alert tone="warning">
            {handover.name} còn {handover.open} khách đang mở.{" "}
            <Link href={`/admin/leads?assignee=${handover.id}`} className="font-semibold underline">
              Xem danh sách để chuyển người phụ trách
            </Link>
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="ac-grid">
          <DataTable
            className="ac-table"
            caption="Danh sách tài khoản nhân viên"
            columns={columns}
            rows={users === null ? null : visible}
            failed={error !== null}
            rowKey={(u) => u.id}
            card={(u) => (
              <>
                <div className="flex items-start justify-between gap-2">
                  <PersonCell name={u.name} sub={<span className="[overflow-wrap:anywhere]">{u.email}</span>} />
                  <RoleBadge role={u.role} />
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  {status(u)}
                  {accept(u)}
                  {telegram(u)}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-slate-600">
                  <span className="flex items-center gap-2">Đang giữ {holding(u)}</span>
                  {actions(u)}
                </div>
              </>
            )}
            cardsBelow="xl"
            cardColumns={2}
            pageSize={8}
            unit="tài khoản"
            resetKey={`${role}|${query}`}
            empty={{ icon: "users", title: users?.length === 0 ? "Chưa có tài khoản nào" : "Không có tài khoản khớp bộ lọc" }}
            tabs={
              <div className="ac-bar">
                <TableTabs
                  label="Lọc theo vai trò"
                  tabs={[
                    { value: "ALL", label: "Tất cả", count: found.length },
                    { value: "MANAGER", label: "Quản lý", count: found.filter((u) => u.role === "MANAGER").length },
                    { value: "SALE", label: "Nhân viên", count: found.filter((u) => u.role === "SALE").length },
                  ]}
                  value={role}
                  onChange={setRole}
                />
                <div className="ac-search">
                  <TableSearch id="account-search" label="Tìm theo tên, email" value={query} onChange={setQuery} />
                </div>
              </div>
            }
          />
          <PermissionCard />
        </div>
      </div>

      {dialog}
      <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} onDone={(u) => setNotice(`Đã đặt lại mật khẩu cho ${u.name}.`)} />
      <AddUserModal
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(u) => {
          setNotice(`Đã tạo tài khoản cho ${u.name} (${u.email}).`);
          reload();
        }}
      />
      <RoutingModal
        user={routing}
        onClose={() => setRouting(null)}
        onUpdated={(value) => {
          apply(value);
          setNotice(`Đã lưu cấu hình nhận khách của ${value.name}.`);
        }}
      />
    </section>
  );
}

function RoleBadge({ role }: { role: Role }) {
  return (
    <Badge tone={role === "MANAGER" ? "purple" : "brand"} className="shrink-0 !font-semibold">
      {role === "MANAGER" ? "Quản lý" : "Nhân viên"}
    </Badge>
  );
}
