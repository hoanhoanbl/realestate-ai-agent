import { CHAT_ROUTE_LABELS, formatDateTime, type LeadChatLog } from "@/lib/api";

// Lịch sử chat Telegram của khách với bot (FE-36), hiện trong tab của trang chi tiết khách
export default function ChatList({ logs }: { logs: LeadChatLog[] }) {
  return (
    <ol className="space-y-3 text-sm">
      {logs.map((log) => (
        <li key={log.id} className="space-y-1.5">
          <p className="text-xs text-slate-500">
            {formatDateTime(log.createdAt)} · {CHAT_ROUTE_LABELS[log.route] ?? log.route}
            {log.escalated && (
              <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">đã báo nhân viên</span>
            )}
          </p>
          <p className="max-w-[88%] whitespace-pre-line rounded-2xl rounded-tl-sm bg-slate-100 px-3 py-2 text-slate-800 [overflow-wrap:anywhere]">{log.question}</p>
          <p className="ml-auto max-w-[88%] whitespace-pre-line rounded-2xl rounded-tr-sm bg-blue-50 px-3 py-2 text-slate-800 ring-1 ring-blue-100 [overflow-wrap:anywhere]">{log.reply}</p>
        </li>
      ))}
    </ol>
  );
}
