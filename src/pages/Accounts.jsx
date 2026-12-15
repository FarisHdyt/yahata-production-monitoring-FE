import { useEffect, useMemo, useRef, useState } from "react";
import {
  createAccount,
  fetchAccounts,
  resetAccountPassword,
  updateAccount,
} from "../services/dataService";
import { generateAccountPassword } from "../lib";
import "./Accounts.css";

function formatLogin(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

const generatePassword = () => generateAccountPassword();

function validationMessage(err) {
  const errors = err?.payload?.errors;
  if (errors && typeof errors === "object") {
    const first = Object.values(errors).flat().find(Boolean);
    if (first) return String(first);
  }
  return err?.message || "Terjadi kesalahan.";
}

const EMPTY_FORM = {
  nik: "",
  name: "",
  username: "",
  email: "",
  role: "operator",
  isActive: true,
  password: "",
};

export default function Accounts({ isAdmin = false }) {
  const [accounts, setAccounts] = useState([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeType, setNoticeType] = useState("success");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [passwordReset, setPasswordReset] = useState("");
  const requestSeq = useRef(0);

  const selfId = useMemo(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("yahataAuthSession") || "null");
      return raw?.id || null;
    } catch {
      return null;
    }
  }, []);

  const loadAccounts = async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError("");
    try {
      const rows = await fetchAccounts({
        search,
        role: roleFilter,
        isActive: statusFilter === "all" ? "" : statusFilter === "active" ? "1" : "0",
      });
      if (seq !== requestSeq.current) return;
      setAccounts(rows);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setLoadError(validationMessage(err));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    const timer = setTimeout(loadAccounts, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, search, roleFilter, statusFilter]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const showNotice = (message, type = "success") => {
    setNotice(message);
    setNoticeType(type);
  };

  const openCreate = () => {
    setForm({ ...EMPTY_FORM });
    setPasswordReset("");
    setModal({ type: "create" });
  };

  const openEdit = (account) => {
    setForm({
      nik: account.nik || "",
      name: account.name || "",
      username: account.username || "",
      email: account.email || "",
      role: account.role || "operator",
      isActive: account.isActive,
      password: "",
    });
    setPasswordReset("");
    setModal({ type: "edit", account });
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (form.role === "operator" && !form.nik.trim()) {
      showNotice("NIK wajib diisi untuk operator.", "error");
      return;
    }
    setSaving(true);
    try {
      if (modal.type === "create") {
        const payload = {
          nik: form.nik.trim().toUpperCase() || null,
          name: form.name.trim(),
          username: form.username.trim().toLowerCase(),
          email: form.email.trim() || null,
          role: form.role,
          isActive: form.isActive,
        };
        if (form.role === "admin") payload.password = form.password;
        const created = await createAccount(payload);
        setAccounts((rows) => [...rows, created].sort((a, b) => a.name.localeCompare(b.name)));
        setPasswordReset(form.role === "admin" ? form.password : "");
        setModal({ type: "created", account: created, password: form.role === "admin" ? form.password : "" });
        showNotice("Akun berhasil dibuat.");
      } else {
        const payload = {
          nik: form.nik.trim().toUpperCase() || null,
          name: form.name.trim(),
          username: form.username.trim().toLowerCase(),
          email: form.email.trim() || null,
          role: form.role,
          isActive: form.isActive,
        };
        const updated = await updateAccount(modal.account.id, payload);
        setAccounts((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
        setModal(null);
        showNotice("Akun berhasil diperbarui.");
      }
    } catch (err) {
      showNotice(validationMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (account) => {
    if (String(account.id) === String(selfId)) {
      showNotice("Anda tidak dapat menonaktifkan akun sendiri.", "error");
      return;
    }
    const action = account.isActive ? "menonaktifkan" : "mengaktifkan";
    if (!window.confirm(`Yakin ingin ${action} akun ${account.name}?`)) return;
    setSaving(true);
    try {
      const updated = await updateAccount(account.id, {
        nik: account.nik || null,
        name: account.name,
        username: account.username,
        email: account.email || null,
        role: account.role,
        isActive: !account.isActive,
      });
      setAccounts((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
      showNotice(`Akun berhasil ${account.isActive ? "dinonaktifkan" : "diaktifkan"}.`);
    } catch (err) {
      showNotice(validationMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const openReset = (account) => {
    setPasswordReset(generatePassword());
    setModal({ type: "reset", account });
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await resetAccountPassword(modal.account.id, passwordReset);
      setModal({ type: "reset-success", account: modal.account, password: passwordReset });
      showNotice("Password berhasil direset.");
    } catch (err) {
      showNotice(validationMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return <div className="accounts-page"><div className="accounts-error">Halaman Akun hanya untuk administrator.</div></div>;
  }

  return (
    <div className="accounts-page">
      {notice && <div className={`accounts-notice ${noticeType}`}>{notice}</div>}

      <div className="accounts-toolbar">
        <div className="accounts-filters">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama, username, atau NIK"
            aria-label="Cari akun"
          />
          <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} aria-label="Filter peran">
            <option value="all">Semua peran</option>
            <option value="admin">Admin</option>
            <option value="operator">Operator</option>
          </select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter status">
            <option value="all">Semua status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </select>
        </div>
        <button type="button" className="accounts-primary" onClick={openCreate}>+ Tambah Akun</button>
      </div>

      {loading ? (
        <div className="accounts-state">Memuat data akun...</div>
      ) : loadError ? (
        <div className="accounts-state accounts-error">
          <span>{loadError}</span>
          <button type="button" onClick={loadAccounts}>Coba lagi</button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="accounts-state">Belum ada akun yang cocok dengan filter.</div>
      ) : (
        <div className="accounts-table-wrap">
          <table className="accounts-table">
            <thead>
              <tr>
                <th>Nama</th>
                <th>NIK</th>
                <th>Username</th>
                <th>Peran</th>
                <th>Status</th>
                <th>Login terakhir</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => {
                const isSelf = String(account.id) === String(selfId);
                return (
                  <tr key={account.id}>
                    <td data-label="Nama"><strong>{account.name}</strong></td>
                    <td data-label="NIK">{account.nik || "-"}</td>
                    <td data-label="Username">{account.username}</td>
                    <td data-label="Peran"><span className={`accounts-role ${account.role}`}>{account.role}</span></td>
                    <td data-label="Status">
                      <span className={`accounts-status ${account.isActive ? "active" : "inactive"}`}>
                        {account.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    <td data-label="Login terakhir">{formatLogin(account.lastLoginAt)}</td>
                    <td data-label="Aksi">
                      <div className="accounts-actions">
                        <button type="button" onClick={() => openEdit(account)}>Edit</button>
                        {account.role === "admin" && (
                          <button type="button" onClick={() => openReset(account)}>Reset password</button>
                        )}
                        <button
                          type="button"
                          className={account.isActive ? "danger" : "success"}
                          disabled={isSelf}
                          title={isSelf ? "Tidak dapat menonaktifkan akun sendiri" : ""}
                          onClick={() => handleToggleActive(account)}
                        >
                          {account.isActive ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <div className="accounts-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeModal();
        }}>
          {(modal.type === "create" || modal.type === "edit") ? (
            <form className="accounts-modal" onSubmit={handleSubmit}>
              <div className="accounts-modal-head">
                <h3>{modal.type === "create" ? "Tambah Akun" : "Edit Akun"}</h3>
                <button type="button" onClick={closeModal} aria-label="Tutup">×</button>
              </div>
              <div className="accounts-form-grid">
                <label>Nama*<input required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                <label>{form.role === "operator" ? "NIK*" : "NIK"}
                  <input
                    maxLength={30}
                    required={form.role === "operator"}
                    value={form.nik}
                    disabled={modal.type === "edit" && Boolean(modal.account.nik)}
                    onChange={(e) => setForm({ ...form, nik: e.target.value.toUpperCase() })}
                    placeholder="Masukkan NIK HRD"
                  />
                </label>
                <label>Username*<input required minLength={3} maxLength={50} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} /></label>
                <label>Email<input type="email" maxLength={255} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label>Peran*
                  <select
                    value={form.role}
                    disabled={modal.type === "edit" && String(modal.account.id) === String(selfId)}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  >
                    <option value="operator">Operator</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                {modal.type === "edit" ? (
                  <label>Status
                    <select value={form.isActive ? "1" : "0"} disabled={String(modal.account.id) === String(selfId)} onChange={(e) => setForm({ ...form, isActive: e.target.value === "1" })}>
                      <option value="1">Aktif</option>
                      <option value="0">Nonaktif</option>
                    </select>
                  </label>
                ) : form.role === "admin" ? (
                  <label>Password awal*
                    <div className="accounts-password-row">
                      <input
                        required
                        minLength={8}
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                        autoComplete="new-password"
                      />
                      <button type="button" onClick={() => setForm({ ...form, password: generatePassword() })}>Buat acak</button>
                    </div>
                  </label>
                ) : (
                  <div className="accounts-sso-note">Operator dibuat untuk masuk lewat Superapps YFI dan tidak mendapat password aplikasi.</div>
                )}
              </div>
              <div className="accounts-modal-actions">
                <button type="button" onClick={closeModal}>Batal</button>
                <button type="submit" className="accounts-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
              </div>
            </form>
          ) : modal.type === "created" ? (
            <div className="accounts-modal accounts-secret-modal">
              <div className="accounts-modal-head"><h3>Akun berhasil dibuat</h3><button type="button" onClick={closeModal}>×</button></div>
              {modal.password ? (
                <>
                  <p>Password awal hanya ditampilkan sekali. Simpan dan berikan dengan aman.</p>
                  <div className="accounts-secret">
                    <code>{modal.password}</code>
                    <button type="button" onClick={async () => {
                      await navigator.clipboard?.writeText(modal.password);
                      showNotice("Password disalin.");
                    }}>Salin</button>
                  </div>
                </>
              ) : (
                <p>Akun operator siap digunakan melalui Superapps YFI.</p>
              )}
              <div className="accounts-modal-actions"><button type="button" className="accounts-primary" onClick={closeModal}>Selesai</button></div>
            </div>
          ) : modal.type === "reset" ? (
            <div className="accounts-modal">
              <div className="accounts-modal-head"><h3>Reset Password</h3><button type="button" onClick={closeModal}>×</button></div>
              <p>Reset password untuk <strong>{modal.account.name}</strong>. Semua token aktif akun ini akan dicabut.</p>
              <label>Password baru
                <div className="accounts-password-row">
                  <input value={passwordReset} onChange={(e) => setPasswordReset(e.target.value)} minLength={8} />
                  <button type="button" onClick={() => setPasswordReset(generatePassword())}>Buat acak</button>
                </div>
              </label>
              <div className="accounts-modal-actions">
                <button type="button" onClick={closeModal}>Batal</button>
                <button type="button" className="accounts-primary" disabled={saving || passwordReset.length < 8} onClick={handleReset}>{saving ? "Mereset..." : "Reset Password"}</button>
              </div>
            </div>
          ) : (
            <div className="accounts-modal accounts-secret-modal">
              <div className="accounts-modal-head"><h3>Password berhasil direset</h3><button type="button" onClick={closeModal}>×</button></div>
              <p>Password baru hanya ditampilkan sekali.</p>
              <div className="accounts-secret">
                <code>{modal.password}</code>
                <button type="button" onClick={async () => {
                  await navigator.clipboard?.writeText(modal.password);
                  showNotice("Password disalin.");
                }}>Salin</button>
              </div>
              <div className="accounts-modal-actions"><button type="button" className="accounts-primary" onClick={closeModal}>Selesai</button></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
