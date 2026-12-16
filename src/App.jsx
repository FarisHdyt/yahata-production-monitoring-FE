import { useEffect, useState } from "react";
import "./bw-theme.css";
import "./components/shell-toggle.css";

import LoginPage from "./components/LoginPage.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Production from "./pages/Production.jsx";
import MasterProduction from "./pages/MasterProduction.jsx";
import Downtime from "./pages/Downtime.jsx";
import ShiftPic from "./pages/ShiftPic.jsx";
import Reports from "./pages/Reports.jsx";
import Accounts from "./pages/Accounts.jsx";
import { apiRequest, clearStoredSession, getApiBaseUrl, getStoredSession, loginSso, storeSession } from "./api.js"; // <-- UBAH (tambah loginSso)

import yahataLogo from "./assets/yahata-logo.png";

const AUTH_STORAGE_KEY = "yahataAuthSession";

// ---------- Sidebar: dibuka/ditutup manual (tidak lagi otomatis saat kursor lewat) ----------
// Pilihan pengguna disimpan di browser. Di layar sempit (<= 768px) menu berupa bilah bawah, jadi tombol tidak dipakai.
const SIDEBAR_STORAGE_KEY = "yahataSidebarOpen";
const DESKTOP_QUERY = "(min-width: 769px)";

function readSidebarPreference() {
    try {
        return localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "0";
    } catch {
        return true;
    }
}

function isDesktopViewport() {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia(DESKTOP_QUERY).matches;
}

// ---------- SSO Superapps YFI ---------- // <-- BARU (seluruh blok sampai ssoResult)
// Tiket dibaca SEKALI saat halaman /sso dibuka, lalu dihapus dari alamat (tidak tersisa di riwayat browser).
// Dikirim di sini (di luar komponen), bukan di useEffect, karena StrictMode menjalankan useEffect 2x
// sedangkan tiket hanya bisa dipakai sekali.
function readSsoTicket() {
    if (typeof window === "undefined" || window.location.pathname !== "/sso") return null;

    let ticket = "";
    try {
        ticket = decodeURIComponent(window.location.hash.match(/tiket=([^&]+)/)?.[1] ?? "");
    } catch {
        ticket = "";
    }

    window.history.replaceState(null, "", "/");
    return ticket;
}

const ssoTicket = readSsoTicket();
const ssoResult = ssoTicket === null
    ? Promise.resolve({ ok: true })
    : ssoTicket
        ? loginSso(ssoTicket).then(
            () => ({ ok: true }),
            (err) => ({
                ok: false,
                message: err?.status
                    ? err.message
                    : "Server tidak dapat dihubungi. Coba lagi, atau login dengan username dan password.",
            })
        )
        : Promise.resolve({ ok: false, message: "Tiket masuk tidak ditemukan. Buka lagi dari Superapps." });

function loadSession() {
  try {
    const stored = getStoredSession();
    if (stored?.token && stored?.user) return stored;
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Require backend token for synchronized mode; legacy local mock sessions must re-login.
    if (parsed?.token && parsed?.user) return parsed;
    return null;
  } catch {
    return null;
  }
}

const MENU = [
    {
        key: "dashboard",
        label: "Dashboard",
        icon: "▦",
        Component: Dashboard,
    },
    {
        key: "production",
        label: "Production",
        icon: "▤",
        Component: Production,
    },
    {
        key: "master-production",
        label: "Master Production",
        icon: "⚙",
        Component: MasterProduction,
        adminOnly: true,
    },
    {
        key: "downtime",
        label: "Downtime",
        icon: "◷",
        Component: Downtime,
    },
    {
        key: "shift",
        label: "Shift & PIC",
        icon: "♙",
        Component: ShiftPic,
    },
    {
        key: "reports",
        label: "Reports",
        icon: "▥",
        Component: Reports,
    },
    {
        key: "akun",
        label: "Akun",
        icon: "♟",
        Component: Accounts,
        adminOnly: true,
    },
];

function getPageFromHash(role) {
    const hash = window.location.hash;
    if (hash.startsWith("#tiket=")) return null;

    const key = hash.startsWith("#/") ? hash.slice(2) : "";
    const menuItem = MENU.find((item) => item.key === key);

    return !menuItem || (menuItem.adminOnly && role !== "admin")
        ? "dashboard"
        : menuItem.key;
}

export default function App() {
    const [session, setSession] = useState(loadSession);
    const [authChecking, setAuthChecking] = useState(true);
    const [backendStatus, setBackendStatus] = useState("checking");
    const [ssoError, setSsoError] = useState(""); // <-- BARU
    const [activePage, setActivePage] = useState(
        () => getPageFromHash(session?.role) ?? "dashboard"
    );
    const [sidebarOpen, setSidebarOpen] = useState(readSidebarPreference);
    const [isDesktop, setIsDesktop] = useState(isDesktopViewport);

    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const query = window.matchMedia(DESKTOP_QUERY);
        const sync = () => setIsDesktop(query.matches);
        sync();
        query.addEventListener("change", sync);
        return () => query.removeEventListener("change", sync);
    }, []);

    useEffect(() => {
        const syncPageFromHash = () => {
            const page = getPageFromHash(session?.role);
            if (page === null) return;

            setActivePage(page);
            if (window.location.hash !== `#/${page}`) {
                window.history.replaceState(
                    null,
                    "",
                    `${window.location.pathname}${window.location.search}#/${page}`
                );
            }
        };

        window.addEventListener("hashchange", syncPageFromHash);
        syncPageFromHash();

        return () => window.removeEventListener("hashchange", syncPageFromHash);
    }, [session?.role]);

    useEffect(() => {
        let cancelled = false;
        const handleAuthExpired = () => {
            setSession(null);
            setAuthChecking(false);
            localStorage.removeItem(AUTH_STORAGE_KEY);
        };

        window.addEventListener("yahata:auth-expired", handleAuthExpired);

        const checkSession = () => { // <-- UBAH (logika lama dibungkus fungsi ini)
        const storedSession = loadSession();
        if (!storedSession?.token) {
            setSession(null);
            setAuthChecking(false);
        } else {
            const expiresAt = Date.parse(storedSession.expiresAt);
            if (storedSession.expiresAt && Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
                clearStoredSession();
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setSession(null);
                setAuthChecking(false);
            } else {
                apiRequest("/auth/me")
                    .then((payload) => {
                        if (cancelled) return;
                        const user = payload?.data || payload || {};
                        const normalized = storeSession({
                            ...storedSession,
                            id: user.id || storedSession.id,
                            user: user.name || user.username || storedSession.user,
                            username: user.username || storedSession.username,
                            name: user.name || storedSession.name,
                            nik: user.nik || "",
                            role: user.role || storedSession.role,
                            area: user.role === "admin" ? "Production Admin" : (storedSession.area || "Production Area"),
                            permissions: user.permissions || storedSession.permissions,
                        });
                        setSession(normalized || storedSession);
                    })
                    .catch((err) => {
                        if (cancelled) return;
                        // Hanya logout jika server menolak token (401, sudah ditangani handler "auth-expired").
                        // Jika backend mati/lambat/error sementara, sesi tetap dipakai (jangan paksa login ulang).
                        if (err?.status === 401) {
                            clearStoredSession();
                            localStorage.removeItem(AUTH_STORAGE_KEY);
                            setSession(null);
                        } else {
                            setSession(storedSession);
                        }
                    })
                    .finally(() => {
                        if (!cancelled) setAuthChecking(false);
                    });
            }
        }
        };

        // Tunggu hasil SSO (jika halaman /sso) sebelum memeriksa sesi tersimpan. // <-- BARU
        ssoResult.then((result) => {
            if (cancelled) return;
            if (!result.ok) setSsoError(result.message);
            checkSession();
        });

        return () => {
            cancelled = true;
            window.removeEventListener("yahata:auth-expired", handleAuthExpired);
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        const checkBackend = async () => {
            if (!cancelled) setBackendStatus("checking");
            try {
                await fetch(`${getApiBaseUrl()}/health`, {
                    method: "GET",
                    cache: "no-store",
                    headers: { Accept: "application/json" },
                });
                if (!cancelled) setBackendStatus("live");
            } catch {
                if (!cancelled) setBackendStatus("offline");
            }
        };

        checkBackend();
        const intervalId = window.setInterval(checkBackend, 30000);
        window.addEventListener("focus", checkBackend);

        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
            window.removeEventListener("focus", checkBackend);
        };
    }, []);

    const handleLoginSuccess = (newSession) => {
        const normalized = storeSession(newSession) || newSession;
        setSession(normalized);
        try {
            localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
            // abaikan jika storage diblokir
        }
    };

    const handleLogout = async () => {
        try {
            await apiRequest("/auth/logout", { method: "POST" });
        } catch {
            // abaikan error logout; sesi lokal tetap dibersihkan
        }
        setSession(null);
        navigateToPage("dashboard");
        try {
            clearStoredSession();
            localStorage.removeItem(AUTH_STORAGE_KEY);
        } catch {
            // abaikan jika storage diblokir
        }
    };

    const navigateToPage = (page) => {
        const menuItem = MENU.find((item) => item.key === page);
        const nextPage = menuItem && (!menuItem.adminOnly || session?.role === "admin")
            ? menuItem.key
            : "dashboard";

        setActivePage(nextPage);
        if (window.location.hash !== `#/${nextPage}`) {
            window.location.hash = `/${nextPage}`;
        }
    };

    if (authChecking) {
        return (
            <div
                style={{
                    minHeight: "100vh",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "#f8f9fa",
                    color: "#525252",
                    fontSize: "13px",
                    fontWeight: 700,
                }}
            >
                Memeriksa sesi login...
            </div>
        );
    }

    if (!session) {
        return (
            <LoginPage
                initialError={ssoError} // <-- BARU
                onLoginSuccess={handleLoginSuccess}
                yahataLogo={yahataLogo}
            />
        );
    }

    const currentMenu = MENU.find((item) => item.key === activePage) || MENU[0];

    const ActiveComponent = currentMenu.Component;

    const toggleSidebar = () => {
        const next = !sidebarOpen;
        setSidebarOpen(next);
        try {
            localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
        } catch {
            // abaikan jika storage diblokir
        }
    };

    const sidebarVisible = isDesktop && sidebarOpen;
    const sidebarHidden = isDesktop && !sidebarOpen;

    const avatarInitial = (session.user || "S").trim().charAt(0).toUpperCase();

    return (
        <div
            className={`app-shell ${
                sidebarVisible ? "sidebar-expanded" : "sidebar-compact"
            }${sidebarHidden ? " sidebar-hidden" : ""}`}
        >
            <aside
                id="app-sidebar"
                className={`sidebar ${
                    sidebarVisible ? "expanded" : "compact"
                }`}
            >
                <div className="sidebar-brand">
                    <img
                        src={yahataLogo}
                        alt="Yahata Logo"
                        className="brand-logo"
                    />

                    <div className="sidebar-text">
                        <h2>YAHATA</h2>
                        <p>Production System</p>
                    </div>
                </div>

                <div className="sidebar-section">
                    <span className="sidebar-label sidebar-text">
                        MAIN MENU
                    </span>

                    <nav className="sidebar-nav">
                        {MENU.filter((item) => !item.adminOnly || session.role === "admin").map((item) => (
                            <button
                                key={item.key}
                                title={item.label}
                                className={`nav-item ${
                                    activePage === item.key
                                        ? "active"
                                        : ""
                                }`}
                                onClick={() => navigateToPage(item.key)}
                            >
                                <span className="nav-icon">
                                    {item.icon}
                                </span>

                                <span className="sidebar-text">
                                    {item.label}
                                </span>
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="sidebar-bottom">
                    <div className="sidebar-user-box">
                        <div className="sidebar-user-avatar" title={session.user || "User"}>
                            {avatarInitial}
                        </div>
                        <div className="sidebar-user-meta sidebar-text">
                            <strong>{session.user || "Production Team"}</strong>
                            <span>{session.role || "Forming Area"}</span>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={handleLogout}
                        title="Keluar"
                        className="sidebar-logout-link"
                    >
                        <span className="sidebar-logout-icon">→|</span>
                        <span className="sidebar-text">Keluar</span>
                    </button>
                </div>
            </aside>

            <div className="main-content">
                <header className="topbar">
                    <div className="topbar-heading">
                        {isDesktop && (
                            <button
                                type="button"
                                className="shell-menu-toggle"
                                onClick={toggleSidebar}
                                aria-controls="app-sidebar"
                                aria-expanded={sidebarOpen}
                                aria-label={sidebarOpen ? "Sembunyikan menu samping" : "Tampilkan menu samping"}
                                title={sidebarOpen ? "Sembunyikan menu" : "Tampilkan menu"}
                            >
                                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
                                    <path d="M4 6h16M4 12h16M4 18h16" />
                                </svg>
                            </button>
                        )}

                        <div>
                            <span className="topbar-label">
                                YAHATA PRODUCTION SYSTEM
                            </span>

                            <h3>{currentMenu.label}</h3>
                        </div>
                    </div>

                    <div className="topbar-right">
                        <span className="system-status">
                            <span
                                className="status-dot"
                                style={{
                                    background: backendStatus === "live"
                                        ? "#16a34a"
                                        : backendStatus === "offline"
                                            ? "#dc2626"
                                            : "#e6a23c",
                                }}
                            ></span>
                            {backendStatus === "live"
                                ? "Live Backend"
                                : backendStatus === "offline"
                                    ? "Backend Offline"
                                    : "Memeriksa Backend"}
                        </span>

                        <div className="user-profile">
                            <div className="user-avatar">
                                {(session.user || "PIC").slice(0, 3).toUpperCase()}
                            </div>

                            <div>
                                <strong>{session.user || "Production Team"}</strong>
                                <span>{session.role || "Forming Area"}</span>
                            </div>
                        </div>
                    </div>
                </header>

                <div className="page-content">
                    <ActiveComponent isAdmin={session.role === "admin"} />
                </div>
            </div>
        </div>
    );
}