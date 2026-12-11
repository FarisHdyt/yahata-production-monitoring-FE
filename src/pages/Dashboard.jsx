import { useEffect, useMemo, useState } from "react";
import { MACHINES, SHIFTS, DOWNTIME_CATEGORIES } from "../config.js";
import Skeleton from "../components/Skeleton.jsx";
import BarChart, { formatCompact } from "../components/BarChart.jsx";
import useDelayedLoading from "../hooks/useDelayedLoading.js";
import {
    fetchDowntimeEvents,
    fetchMasters,
    fetchProductionRecords,
    fetchShiftAssignments,
} from "../services/dataService";
import {
    aggregateMachineKpis,
    downtimeShiftKey,
    handoverWindow,
    hourInShift,
    isHandoverMinute,
    isWithinShiftSchedule,
    distributeOutputByHour,
    machineKpi,
    normalizeShiftKey,
    productionShiftKey,
} from "../kpi.js";

const PRODUCTION_STORAGE_KEY = "yahataProductionRecords";
const DOWNTIME_STORAGE_KEY = "yahataDowntimeEvents";
const MASTER_STORAGE_KEY = "yahataMasterProduction";
const SHIFT_PIC_STORAGE_KEY = "yahataShiftPicRecords";

const STATUS_LABELS = {
    running: "Running",
    downtime: "Downtime",
    off_schedule: "Di luar jadwal",
    unconfirmed: "Belum dikonfirmasi"
};

const STATUS_COLORS = {
    running: "#16a34a",
    downtime: "#dc2626",
    off_schedule: "#64748b",
    unconfirmed: "#d97706"
};

const getTodayKey = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

const formatNumber = (value) => {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) {
        return "Belum ada data";
    }
    return Number(value).toLocaleString("id-ID");
};

const formatPercent = (value) => {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
        return "Belum ada data";
    }
    return `${Number(value).toLocaleString("id-ID", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
    })}%`;
};

const formatDuration = (minutes) => {
    if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) {
        return "Belum ada data";
    }
    const safe = Math.max(0, Math.round(Number(minutes)));
    const hours = Math.floor(safe / 60);
    const remaining = safe % 60;
    if (!hours) return `${remaining} menit`;
    if (!remaining) return `${hours} jam`;
    return `${hours} jam ${remaining} menit`;
};

const getStartText = (event) => event?.startAt || event?.start || "";
const getEndText = (event) => event?.endAt || event?.end || null;

const isRunningCategory = (category) => {
    if (category === 1 || String(category) === "1") return true;
    const raw = String(category ?? "").trim().toLowerCase();
    return raw === "running production";
};

const getDowntimeMinutes = (event, now = new Date()) => {
    const startText = getStartText(event);
    if (!startText) return 0;
    const start = new Date(startText);
    const endText = getEndText(event);
    const end = endText ? new Date(endText) : now;
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 0;
    if (end <= start) return 0;
    return Math.round((end.getTime() - start.getTime()) / 60000);
};

export default function Dashboard() {
    const [selectedDate, setSelectedDate] = useState(getTodayKey);
    const [selectedShift, setSelectedShift] = useState("all");
    const [selectedMachine, setSelectedMachine] = useState("all");
    const [selectedPart, setSelectedPart] = useState("all");
    const [activeMachine, setActiveMachine] = useState(null);
    const [activeHour, setActiveHour] = useState(null);
    const [productionRecords, setProductionRecords] = useState([]);
    const [downtimeEvents, setDowntimeEvents] = useState([]);
    const [masterRecords, setMasterRecords] = useState([]);
    const [shiftPicRecords, setShiftPicRecords] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [hasLoadedData, setHasLoadedData] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);
    const { showSkeleton } = useDelayedLoading(loading);

    useEffect(() => {
        let active = true;
        const load = async () => {
            setLoading(true);
            setLoadError("");
            const params = selectedDate ? { date: selectedDate } : {};
            const [prodResult, dtResult, masterResult, picResult] = await Promise.allSettled([
                fetchProductionRecords(params),
                fetchDowntimeEvents(params),
                fetchMasters(),
                fetchShiftAssignments(params),
            ]);
            if (!active) return;

            const failed = [];
            if ([prodResult, dtResult, masterResult, picResult].some((result) => result.status === "fulfilled")) {
                setHasLoadedData(true);
            }
            const applyResult = (result, label, setter, storageKey) => {
                if (result.status === "fulfilled") {
                    const value = Array.isArray(result.value) ? result.value : [];
                    setter(value);
                    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
                } else {
                    failed.push(label);
                }
            };

            applyResult(prodResult, "produksi", setProductionRecords, PRODUCTION_STORAGE_KEY);
            applyResult(dtResult, "downtime", setDowntimeEvents, DOWNTIME_STORAGE_KEY);
            applyResult(masterResult, "master", setMasterRecords, MASTER_STORAGE_KEY);
            applyResult(picResult, "shift/PIC", setShiftPicRecords, SHIFT_PIC_STORAGE_KEY);

            if (failed.length > 0) {
                const detail = failed.length === 4
                    ? "Gagal memuat data dashboard dari backend."
                    : `Sebagian data gagal dimuat (${failed.join(", ")}). Menampilkan data terakhir yang tersedia.`;
                setLoadError(detail);
            }

            if (active) setLoading(false);
        };

        load();
        const handleSync = () => load();
        window.addEventListener("storage", handleSync);
        window.addEventListener("yahata-storage-updated", handleSync);
        return () => {
            active = false;
            window.removeEventListener("storage", handleSync);
            window.removeEventListener("yahata-storage-updated", handleSync);
        };
    }, [selectedDate, refreshKey]);

    const partOptions = useMemo(() => {
        const fromMaster = masterRecords.map((m) => m.partNumber).filter(Boolean);
        const fromProd = productionRecords.map((r) => r.partNumber).filter(Boolean);
        return [...new Set([...fromMaster, ...fromProd])].sort();
    }, [masterRecords, productionRecords]);

    const filteredDowntime = useMemo(() => {
        return downtimeEvents.filter((event) => {
            if (isRunningCategory(event.category)) return false;

            const startText = getStartText(event);
            if (!startText) return false;
            const eventDate = startText.slice(0, 10);
            const dateMatch = !selectedDate || eventDate === selectedDate;

            const machineName = event.machine || event.machineId || "";
            const machineMatch = selectedMachine === "all" || machineName === selectedMachine;

            const eventShift = downtimeShiftKey(event);
            const shiftMatch = selectedShift === "all" || eventShift === selectedShift;

            return dateMatch && machineMatch && shiftMatch;
        });
    }, [downtimeEvents, selectedDate, selectedMachine, selectedShift]);

    const filteredProduction = useMemo(() => {
        return productionRecords.filter((rec) => {
            const dateMatch = !selectedDate || rec.date === selectedDate;
            const machineMatch = selectedMachine === "all" || rec.machine === selectedMachine;
            const recShift = productionShiftKey(rec);
            const shiftMatch = selectedShift === "all" || recShift === selectedShift;
            const partMatch = selectedPart === "all" || rec.partNumber === selectedPart;

            return dateMatch && machineMatch && shiftMatch && partMatch;
        });
    }, [productionRecords, selectedDate, selectedMachine, selectedShift, selectedPart]);

    const machines = useMemo(() => {
        const now = new Date();
        const isToday = selectedDate === getTodayKey();
        const inSchedule = isToday ? isWithinShiftSchedule(now) : false;

        return MACHINES.filter((name) => {
            if (selectedMachine !== "all" && name !== selectedMachine) return false;

            const master = masterRecords.find((m) => m.machine === name);
            const machineProd = filteredProduction.filter((r) => r.machine === name);
            const latestPart =
                machineProd[0]?.partNumber ||
                master?.partNumber ||
                "";

            if (selectedPart !== "all") {
                const hasMatchingPart =
                    latestPart === selectedPart ||
                    machineProd.some((r) => r.partNumber === selectedPart);
                if (!hasMatchingPart) return false;
            }

            return true;
        }).map((name) => {
            const master = masterRecords.find((m) => m.machine === name);
            const machineProd = filteredProduction.filter((r) => r.machine === name);
            const machineDt = filteredDowntime.filter(
                (ev) => (ev.machine || ev.machineId) === name
            );

            const hasProdData = machineProd.length > 0;
            const actualOutput = hasProdData
                ? machineProd.reduce((sum, r) => sum + Number(r.output || 0), 0)
                : null;

            const latestProd = hasProdData ? machineProd[0] : null;
            const partNumber = latestProd?.partNumber || master?.partNumber || "Belum ada data";

            const matchedPic = shiftPicRecords.find((sp) => {
                const dateOk = !selectedDate || sp.date === selectedDate;
                const machineOk = sp.machine === name;
                const shiftOk = selectedShift === "all" || normalizeShiftKey(sp.shift) === selectedShift;
                return dateOk && machineOk && shiftOk;
            });

            const pic = matchedPic?.pic || latestProd?.pic || "Belum ada data";
            const recordRpm = Number(latestProd?.rpm);
            const masterRpm = Number(master?.rpm);
            const rpm = recordRpm > 0 ? recordRpm : masterRpm > 0 ? masterRpm : null;

            const totalDtMinutes = machineDt.reduce(
                (sum, ev) => sum + getDowntimeMinutes(ev, now),
                0
            );

            const activeDt = machineDt.find((ev) => !getEndText(ev));

            // Target/produktivitas dari record (rpm record x menit produksi),
            // efisiensi dari jumlah shift aktif mesin ini (bukan 480 tetap).
            const calc = machineKpi({
                records: machineProd,
                downtimes: machineDt,
                downtimeMinutes: totalDtMinutes,
                pcsPerRevolution: master?.pcsPerRev,
            });
            const { target, productivity, efficiency } = calc;

            let statusKey = "unconfirmed";
            if (activeDt) {
                statusKey = "downtime";
            } else if (isToday && !inSchedule) {
                statusKey = "off_schedule";
            } else if (hasProdData) {
                statusKey = "running";
            }

            return {
                name,
                statusKey,
                hasProdData,
                actualOutput,
                outputWithTarget: calc.outputWithTarget,
                target,
                productivity,
                efficiency,
                effectiveMinutes: calc.effectiveMinutes,
                partNumber,
                pic,
                rpm,
                downtimeMinutes: machineDt.length > 0 ? totalDtMinutes : null,
                downtimeCount: machineDt.length,
                activeDowntimeCategory: activeDt?.category || null
            };
        });
    }, [
        selectedDate,
        selectedMachine,
        selectedShift,
        selectedPart,
        masterRecords,
        filteredProduction,
        filteredDowntime,
        shiftPicRecords
    ]);

    const kpi = useMemo(() => {
        const machinesWithOutput = machines.filter((m) => m.actualOutput !== null);
        const totalActual = machinesWithOutput.length > 0
            ? machinesWithOutput.reduce((sum, m) => sum + m.actualOutput, 0)
            : null;

        const productivityKpi = aggregateMachineKpis(machines);

        const totalDt =
            filteredDowntime.length > 0
                ? filteredDowntime.reduce((sum, ev) => sum + getDowntimeMinutes(ev), 0)
                : null;

        // Efisiensi total = total downtime / total jam efektif semua mesin yang aktif.
        const totalEffective = machines.reduce((sum, m) => sum + (m.effectiveMinutes || 0), 0);
        const totalMachineDt = machines.reduce((sum, m) => sum + (m.downtimeMinutes || 0), 0);
        const efficiency =
            totalEffective > 0
                ? Math.max(0, ((totalEffective - totalMachineDt) / totalEffective) * 100)
                : null;

        const runningCount = machines.filter((m) => m.statusKey === "running").length;
        const downtimeCount = machines.filter((m) => m.statusKey === "downtime").length;

        return {
            totalMachines: machines.length,
            runningCount,
            downtimeCount,
            totalActual,
            totalTarget: productivityKpi.target,
            productivity: productivityKpi.productivity,
            efficiency,
            totalDt
        };
    }, [machines, filteredDowntime]);

    const trendHours = useMemo(() => {
        const hours = Array.from({ length: 17 }, (_, idx) => idx + 6); // 06:00 - 22:00
        return hours
            .filter((hour) => hourInShift(hour, selectedShift))
            .map((hour) => {
                const label = `${String(hour).padStart(2, "0")}:00`;
                // Output record dibagi proporsional ke jam yang dilewatinya.
                const parts = filteredProduction
                    .map((rec) => ({
                        rec,
                        share: distributeOutputByHour(rec)[hour] || 0,
                    }))
                    .filter((item) => item.share > 0);
                const matching = parts.map((item) => item.rec);

                const hasData = parts.length > 0;
                const output = hasData
                    ? Math.round(parts.reduce((sum, item) => sum + item.share, 0))
                    : null;

                const byMachineMap = new Map();
                parts.forEach(({ rec, share }) => {
                    const mName = rec.machine || "-";
                    byMachineMap.set(mName, (byMachineMap.get(mName) || 0) + share);
                });

                const breakdown = [...byMachineMap.entries()].map(([mName, mOutput]) => ({
                    machine: mName,
                    output: Math.round(mOutput)
                }));

                return {
                    hour: label,
                    hasData,
                    output,
                    recordCount: matching.length,
                    breakdown
                };
            });
    }, [filteredProduction, selectedShift]);

    const downtimeByCategory = useMemo(() => {
        const base = DOWNTIME_CATEGORIES.filter((c) => c.code !== 1).map((c) => ({
            code: c.code,
            name: c.name,
            count: 0,
            minutes: 0
        }));

        filteredDowntime.forEach((ev) => {
            const catText = String(ev.category ?? "").trim().toLowerCase();
            const found = base.find(
                (item) =>
                    item.name.toLowerCase() === catText ||
                    String(item.code) === String(ev.category)
            );
            const mins = getDowntimeMinutes(ev);

            if (found) {
                found.count += 1;
                found.minutes += mins;
            } else if (ev.category) {
                base.push({
                    code: `custom-${ev.category}`,
                    name: String(ev.category),
                    count: 1,
                    minutes: mins
                });
            }
        });

        return base.filter((item) => item.count > 0).sort((a, b) => b.minutes - a.minutes);
    }, [filteredDowntime]);

    const selectedMachineData = machines.find((m) => m.name === activeMachine) || null;
    const selectedHourData = trendHours.find((item) => item.hour === activeHour) || null;

    return (
        <main className="dashboard">
            <header className="dashboard-header">
                <div className="header-title">
                    <div>
                        <span className="header-eyebrow">YAHATA FASTENER INDONESIA</span>
                        <h1>Production Monitoring</h1>
                        <p>Forming Area · Production Dashboard (14 Mesin)</p>
                    </div>
                </div>

                <div className="header-info">
                    <div>
                        <span
                            className="connection-dot"
                            style={{
                                background: loadError ? "#dc2626" : loading ? "#d97706" : "#16a34a",
                            }}
                        ></span>
                        <span>{loading ? "Memuat data..." : loadError ? "Gagal sinkron" : "Live Backend"}</span>
                    </div>
                    <small>
                        {loading
                            ? "Sedang mengambil data terbaru dari backend"
                            : loadError
                                ? "Periksa koneksi backend, lalu coba muat ulang"
                                : "Data otomatis dari halaman operasional"}
                    </small>
                </div>
            </header>

            <section className="dashboard-filter">
                <div className="filter-item">
                    <label htmlFor="filter-date">Tanggal</label>
                    <input
                        id="filter-date"
                        type="date"
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                    />
                </div>

                <div className="filter-item">
                    <label htmlFor="filter-shift">Shift</label>
                    <select
                        id="filter-shift"
                        value={selectedShift}
                        onChange={(e) => setSelectedShift(e.target.value)}
                    >
                        <option value="all">Semua Shift</option>
                        {SHIFTS.map((shift) => (
                            <option key={shift.key} value={shift.key}>
                                {shift.name} ({shift.schedule})
                            </option>
                        ))}
                    </select>
                </div>

                <div className="filter-item">
                    <label htmlFor="filter-machine">Mesin</label>
                    <select
                        id="filter-machine"
                        value={selectedMachine}
                        onChange={(e) => setSelectedMachine(e.target.value)}
                    >
                        <option value="all">Semua Mesin (14)</option>
                        {MACHINES.map((machine) => (
                            <option key={machine} value={machine}>
                                {machine}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="filter-item">
                    <label htmlFor="filter-part">Part Number</label>
                    <select
                        id="filter-part"
                        value={selectedPart}
                        onChange={(e) => setSelectedPart(e.target.value)}
                    >
                        <option value="all">Semua Part Number</option>
                        {partOptions.map((part) => (
                            <option key={part} value={part}>
                                {part}
                            </option>
                        ))}
                    </select>
                </div>

                <button
                    type="button"
                    className="filter-reset"
                    onClick={() => {
                        setSelectedDate(getTodayKey());
                        setSelectedShift("all");
                        setSelectedMachine("all");
                        setSelectedPart("all");
                        setActiveHour(null);
                    }}
                >
                    Reset Filter
                </button>
            </section>

            {loadError && (
                <div
                    className="dashboard-status-note"
                    role="status"
                    aria-live="polite"
                    style={{
                        margin: "0 0 12px",
                        padding: "10px 14px",
                        borderRadius: "10px",
                        border: `1px solid ${loadError ? "#fecaca" : "#fde68a"}`,
                        background: loadError ? "#fef2f2" : "#fffbeb",
                        color: loadError ? "#991b1b" : "#92400e",
                        fontSize: "12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                    }}
                >
                    <span>{loadError}</span>
                    {loadError && !loading && (
                        <button
                            type="button"
                            onClick={() => setRefreshKey((k) => k + 1)}
                            style={{
                                border: "1px solid #dc2626",
                                background: "#fff",
                                color: "#991b1b",
                                borderRadius: "8px",
                                padding: "6px 10px",
                                fontSize: "12px",
                                cursor: "pointer",
                                whiteSpace: "nowrap",
                            }}
                        >
                            Coba muat ulang
                        </button>
                    )}
                </div>
            )}

            {(() => {
                // Pada jam serah terima (14:00-15:00, hari ini) Shift 1 masih tercatat aktif.
                const handover = handoverWindow();
                const nowDate = new Date();
                const inHandover =
                    !!handover &&
                    selectedDate === getTodayKey() &&
                    isHandoverMinute(nowDate.getHours() * 60 + nowDate.getMinutes());
                if (!inHandover) return null;
                return (
                    <div
                        className="dashboard-status-note"
                        role="status"
                        style={{
                            margin: "0 0 12px",
                            padding: "10px 14px",
                            borderRadius: "10px",
                            border: "1px solid #bfdbfe",
                            background: "#eff6ff",
                            color: "#1e3a8a",
                            fontSize: "12px",
                        }}
                    >
                        Serah terima shift {handover.start}–{handover.end}: jam ini masih dicatat
                        sebagai Shift 1. Produksi Shift 2 dicatat mulai {handover.end}.
                    </div>
                );
            })()}

            <section className="kpi-container">
                {showSkeleton ? (
                    <Skeleton variant="cards" count={5} />
                ) : hasLoadedData ? (
                  <>
                <article className="kpi-card">
                    <span className="kpi-label">Total Mesin</span>
                    <strong>{kpi.totalMachines}</strong>
                    <small>
                        Running: {kpi.runningCount} · Downtime: {kpi.downtimeCount}
                    </small>
                </article>

                <article className="kpi-card">
                    <span className="kpi-label">Total Produksi</span>
                    <strong>{formatNumber(kpi.totalActual)}</strong>
                    <small>Pieces · berdasarkan input tercatat</small>
                </article>

                <article className="kpi-card">
                    <span className="kpi-label">Target Produksi</span>
                    <strong>{formatNumber(kpi.totalTarget)}</strong>
                    <small>Estimasi berbasis RPM & 480 menit efektif</small>
                </article>

                <article className="kpi-card">
                    <span className="kpi-label">Productivity</span>
                    <strong>{formatPercent(kpi.productivity)}</strong>
                    <small>Actual ÷ Target</small>
                </article>

                <article className="kpi-card">
                    <span className="kpi-label">Efficiency</span>
                    <strong>{formatPercent(kpi.efficiency)}</strong>
                    <small>
                        Efektif 480 mnt · DT: {formatDuration(kpi.totalDt)}
                    </small>
                </article>
                  </>
                ) : null}
            </section>

            <section className="content-grid">
                {showSkeleton ? (
                    <>
                        <article className="panel production-panel">
                            <div className="panel-header"><h2>Tren Produksi per Jam</h2></div>
                            <Skeleton variant="chart" count={12} />
                        </article>
                        <article className="panel downtime-panel">
                            <div className="panel-header"><h2>Downtime Overview</h2></div>
                            <Skeleton variant="list" rows={4} />
                        </article>
                    </>
                ) : hasLoadedData ? (
                  <>
                <article className="panel production-panel">
                    <div className="panel-header">
                        <div>
                            <h2>Tren Produksi per Jam</h2>
                            <p>Klik kolom jam untuk melihat rincian per mesin</p>
                        </div>
                        <span className="panel-unit">PCS / HOUR</span>
                    </div>

                    <BarChart
                        height="fill"
                        allowSkipLabels
                        unit="pcs"
                        valueFormatter={formatNumber}
                        labelFormatter={formatCompact}
                        ariaLabel="Tren produksi per jam"
                        emptyMessage="Belum ada data produksi pada tanggal dan filter ini."
                        selectedKey={activeHour}
                        onSelect={(hour) => setActiveHour(activeHour === hour ? null : hour)}
                        data={trendHours.map((item) => ({
                            key: item.hour,
                            label: item.hour,
                            value: item.hasData ? item.output : null,
                            tone: "neutral",
                            tooltip: item.hasData
                                ? [
                                      `${item.recordCount} input produksi`,
                                      ...item.breakdown
                                          .slice()
                                          .sort((a, b) => b.output - a.output)
                                          .slice(0, 6)
                                          .map((b) => `${b.machine}: ${formatNumber(b.output)} pcs`),
                                      ...(item.breakdown.length > 6
                                          ? [`+${item.breakdown.length - 6} mesin lainnya`]
                                          : []),
                                  ]
                                : [],
                        }))}
                    />

                    {selectedHourData && (
                        <div className="helper-text">
                            <strong>Detail Jam {selectedHourData.hour}:</strong>{" "}
                            {selectedHourData.hasData
                                ? `${formatNumber(selectedHourData.output)} pcs (${selectedHourData.recordCount} input) — ${selectedHourData.breakdown
                                      .map((b) => `${b.machine}: ${formatNumber(b.output)} pcs`)
                                      .join(" · ")}`
                                : "Belum ada data produksi pada jam ini."}
                        </div>
                    )}

                    <p className="helper-text">
                        Jam yang belum memiliki data pencatatan ditampilkan sebagai
                        belum ada data (bukan dianggap hasil produksi nol).
                    </p>
                </article>

                <article className="panel downtime-panel">
                    <div className="panel-header">
                        <div>
                            <h2>Downtime Overview</h2>
                            <p>Kategori 2–13 (dihitung pada shift saat kejadian dimulai; jam serah terima = Shift 1)</p>
                        </div>
                    </div>

                    <div className="downtime-total">
                        <span>Total Downtime</span>
                        <strong>{formatDuration(kpi.totalDt)}</strong>
                        <small>{filteredDowntime.length} kejadian tercatat</small>
                    </div>

                    {downtimeByCategory.length === 0 ? (
                        <div className="empty-state">Belum ada data downtime</div>
                    ) : (
                        <div className="downtime-list">
                            {downtimeByCategory.map((item) => (
                                <div className="downtime-item" key={item.name}>
                                    <div>
                                        <strong>{item.name}</strong>
                                        <small>{item.count} kejadian</small>
                                    </div>
                                    <span>{formatDuration(item.minutes)}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </article>
                  </>
                ) : null}
            </section>

            <section className="panel machine-monitoring">
                <div className="panel-header">
                    <div>
                        <h2>Performa & Status Mesin Forming</h2>
                        <p>Klik kartu mesin untuk melihat detail performa mesin</p>
                    </div>
                    <span className="machine-count">{hasLoadedData ? `${machines.length} Mesin` : ""}</span>
                </div>

                {showSkeleton ? (
                    <Skeleton variant="cards" count={14} />
                ) : hasLoadedData ? (
                  <>
                <div className="machine-legend">
                    {Object.entries(STATUS_LABELS).map(([key, label]) => (
                        <span key={key}>
                            <i style={{ background: STATUS_COLORS[key] }}></i>
                            {label}
                        </span>
                    ))}
                </div>

                <div className="machine-grid">
                    {machines.map((machine) => (
                        <button
                            type="button"
                            className={`machine-card ${activeMachine === machine.name ? "selected" : ""}`}
                            key={machine.name}
                            onClick={() =>
                                setActiveMachine(
                                    activeMachine === machine.name ? null : machine.name
                                )
                            }
                        >
                            <div className="machine-card-top">
                                <strong>{machine.name}</strong>
                                <span
                                    className="status-indicator"
                                    style={{ background: STATUS_COLORS[machine.statusKey] }}
                                ></span>
                            </div>

                            <span className="machine-status-text">
                                {STATUS_LABELS[machine.statusKey]}
                            </span>

                            <div className="machine-output">
                                <strong>
                                    {machine.actualOutput === null
                                        ? "Belum ada data"
                                        : formatNumber(machine.actualOutput)}
                                </strong>
                                {machine.actualOutput !== null && <small>PCS</small>}
                            </div>

                            <div className="machine-card-bottom">
                                <span>{machine.partNumber}</span>
                                <span>Detail →</span>
                            </div>
                        </button>
                    ))}
                </div>

                {machines.length === 0 && (
                    <div className="empty-state">
                        Tidak ada mesin yang sesuai dengan filter.
                    </div>
                )}
                  </>
                ) : null}
            </section>

            {hasLoadedData && selectedMachineData && (
                <section className="detail-panel">
                    <div className="panel-header">
                        <div>
                            <h2>Detail Performa · {selectedMachineData.name}</h2>
                            <p>Ringkasan data mesin pada filter terpilih</p>
                        </div>
                        <button
                            type="button"
                            className="detail-close"
                            onClick={() => setActiveMachine(null)}
                        >
                            Tutup ✕
                        </button>
                    </div>

                    <div className="detail-grid">
                        <div>
                            <span>Status Mesin</span>
                            <strong style={{ color: STATUS_COLORS[selectedMachineData.statusKey] }}>
                                {STATUS_LABELS[selectedMachineData.statusKey]}
                            </strong>
                        </div>
                        <div>
                            <span>Total Produksi</span>
                            <strong>
                                {selectedMachineData.actualOutput === null
                                    ? "Belum ada data"
                                    : `${formatNumber(selectedMachineData.actualOutput)} pcs`}
                            </strong>
                        </div>
                        <div>
                            <span>Target Produksi</span>
                            <strong>
                                {selectedMachineData.target === null
                                    ? "Belum ada data"
                                    : `${formatNumber(selectedMachineData.target)} pcs`}
                            </strong>
                        </div>
                        <div>
                            <span>Productivity</span>
                            <strong>{formatPercent(selectedMachineData.productivity)}</strong>
                        </div>
                        <div>
                            <span>Efficiency</span>
                            <strong>{formatPercent(selectedMachineData.efficiency)}</strong>
                        </div>
                        <div>
                            <span>Downtime</span>
                            <strong>{formatDuration(selectedMachineData.downtimeMinutes)}</strong>
                        </div>
                        <div>
                            <span>Part Number</span>
                            <strong>{selectedMachineData.partNumber}</strong>
                        </div>
                        <div>
                            <span>PIC</span>
                            <strong>{selectedMachineData.pic}</strong>
                        </div>
                        <div>
                            <span>RPM</span>
                            <strong>
                                {selectedMachineData.rpm !== null
                                    ? `${formatNumber(selectedMachineData.rpm)} RPM`
                                    : "Belum ada data"}
                            </strong>
                        </div>
                    </div>
                </section>
            )}
        </main>
    );
}