import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Icon } from "../../components/Icon";
import { formatCode } from "./protocol";
import {
  createSyncCode,
  getSyncStatus,
  joinSyncCode,
  leaveSync,
  subscribeSyncStatus,
  syncAvailable,
  syncNow,
  type SyncStatus,
} from "./syncEngine";

const useSyncStatus = () => useSyncExternalStore(subscribeSyncStatus, getSyncStatus);

const statusText = (s: SyncStatus): string => {
  if (s.state === "syncing") return "Đang đồng bộ…";
  if (s.state === "error") return s.error ?? "Đồng bộ lỗi.";
  if (s.lastSyncedAt) {
    const time = new Date(s.lastSyncedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
    return `Đã đồng bộ lúc ${time}.`;
  }
  return "Đã bật đồng bộ.";
};

/** Sidebar button that opens the sync dialog; its dot shows whether sync is on and healthy. */
export const SyncButton = () => {
  const status = useSyncStatus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const title = status.code ? `Đồng bộ: ${statusText(status)}` : "Đồng bộ với thiết bị khác";

  return (
    <>
      <button className="icon-btn sync-btn" onClick={() => dialogRef.current?.showModal()} title={title}>
        <Icon name="sync" />
        {status.code && <span className={`sync-dot sync-dot-${status.state}`} aria-hidden />}
      </button>
      <dialog ref={dialogRef} className="sync-dialog" aria-labelledby="sync-title">
        <SyncPanel status={status} onClose={() => dialogRef.current?.close()} />
      </dialog>
    </>
  );
};

const SyncPanel = ({ status, onClose }: { status: SyncStatus; onClose: () => void }) => (
  <div className="sync-panel">
    <header className="sync-head">
      <h2 id="sync-title">Đồng bộ giữa các thiết bị</h2>
      <button className="icon-btn" onClick={onClose} title="Đóng">
        <Icon name="close" size={18} />
      </button>
    </header>
    {!syncAvailable() ? (
      <p className="note">Chỉ đồng bộ được khi mở bản web đã deploy, không dùng được khi mở file từ máy.</p>
    ) : status.code ? (
      <LinkedView status={status} />
    ) : (
      <UnlinkedView />
    )}
  </div>
);

const LinkedView = ({ status }: { status: SyncStatus }) => {
  const [copied, setCopied] = useState(false);
  const code = status.code ?? "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatCode(code));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <p className="muted small">Mã đồng bộ của bạn. Nhập mã này trên máy tính bảng hoặc máy khác để học tiếp ở đó.</p>
      <div className="sync-code-row">
        <code className="sync-code">{formatCode(code)}</code>
        <button className="btn" onClick={copy}>
          {copied ? "Đã chép" : "Sao chép"}
        </button>
      </div>
      <p className={`sync-status sync-status-${status.state}`} role="status">
        {statusText(status)}
      </p>
      <p className="muted small">
        Đồng bộ tiến độ ôn tập, đề thi và sổ tay. Âm thanh, giao diện và pet vẫn chỉnh riêng từng máy. Ai có mã cũng
        xem và sửa được tiến độ này, nên đừng đăng mã lên chỗ công khai.
      </p>
      <div className="sync-actions">
        <button className="btn btn-primary" onClick={() => void syncNow()} disabled={status.state === "syncing"}>
          Đồng bộ ngay
        </button>
        <button className="btn" onClick={leaveSync}>
          Ngắt đồng bộ trên máy này
        </button>
      </div>
    </>
  );
};

const UnlinkedView = () => {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    void run(() => joinSyncCode(input));
  };

  return (
    <>
      <p className="muted small">
        Tiến độ ôn tập, đề thi và sổ tay được lưu theo một mã. Nhập cùng mã trên máy khác là hai máy dùng chung tiến
        độ, tự cập nhật khi bạn học.
      </p>
      <section className="sync-block">
        <h3>Máy đầu tiên</h3>
        <button className="btn btn-primary" onClick={() => void run(createSyncCode)} disabled={busy}>
          Tạo mã đồng bộ
        </button>
      </section>
      <form className="sync-block" onSubmit={join}>
        <h3>Đã có mã từ máy khác</h3>
        <div className="sync-code-row">
          <input
            className="sync-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="ABCDE-23456"
            aria-label="Mã đồng bộ"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <button className="btn" type="submit" disabled={busy || input.trim() === ""}>
            Kết nối
          </button>
        </div>
        <p className="muted small">Kết nối sẽ dùng tiến độ đã lưu theo mã, thay cho tiến độ đang có trên máy này.</p>
      </form>
      {error && (
        <p className="sync-status sync-status-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
};
