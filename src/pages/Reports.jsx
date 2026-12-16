import { useEffect, useMemo, useState } from "react";
import { MACHINES, DOWNTIME_CATEGORIES, SHIFTS } from "../config";
import { machineKpi, shiftKeyByTime } from "../kpi.js";
import FormingAnalyticsDashboard from "../components/FormingAnalyticsDashboard";
import Skeleton from "../components/Skeleton.jsx";
import useDelayedLoading from "../hooks/useDelayedLoading.js";
import { downloadXlsx } from "../xlsx.js";
import {
  fetchDowntimeEvents,
  fetchMasters,
  fetchProductionRecords,
  fetchShiftAssignments,
} from "../services/dataService";

const DOWNTIME_STORAGE_KEY = "yahataDowntimeEvents";
const PRODUCTION_STORAGE_KEY = "yahataProductionRecords";
const MASTER_STORAGE_KEY = "yahataMasterProduction";
const SHIFT_PIC_STORAGE_KEY = "yahataShiftPicRecords";

// Shift mengikuti SHIFTS di config.js (Shift 1 06:00-15:00, Shift 2 14:00-23:00),
// sama dengan aturan backend (berdasarkan jam mulai downtime). Jam tumpang tindih 14:00-15:00
// (serah terima) MILIK SHIFT 1 (lihat shiftKeyOfMinute di kpi.js).
function getShift(dateString) {
  const key = shiftKeyByTime(dateString);
  const found = SHIFTS.find((shift) => shift.key === key);
  return found ? found.name : "Di luar shift";
}

// Utamakan shift dari backend; jam browser hanya fallback.
function getEventShift(item) {
  return item?.shift || getShift(item?.startAt);
}

function normalizeProductionShift(shiftVal) {
  if (String(shiftVal) === "1" || shiftVal === "Shift 1" || shiftVal === "shift1") {
    return "Shift 1";
  }
  if (String(shiftVal) === "2" || shiftVal === "Shift 2" || shiftVal === "shift2") {
    return "Shift 2";
  }
  return "Di luar shift";
}

function getDuration(start, end) {
  if (!start) return 0;

  const startTime = new Date(start).getTime();
  const endTime = end ? new Date(end).getTime() : Date.now();

  return Math.max(0, Math.floor((endTime - startTime) / 60000));
}

function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;

  if (hours === 0) return `${remaining} menit`;
  if (remaining === 0) return `${hours} jam`;
  return `${hours} jam ${remaining} menit`;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("id-ID");
}

function formatDate(date) {
  if (!date) return "-";

  return new Date(`${date}T00:00:00`).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

// "2026-12-07" -> "07/12/2026"
function formatDateID(value) {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
}

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function Reports() {
  const [downtimeRecords, setDowntimeRecords] = useState([]);
  const [productionRecords, setProductionRecords] = useState([]);
  const [masters, setMasters] = useState([]);
  const [shiftPicRecords, setShiftPicRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const { showSkeleton } = useDelayedLoading(loading);

  const today = new Date().toLocaleDateString("en-CA");

  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [shiftFilter, setShiftFilter] = useState("all");
  const [machineFilter, setMachineFilter] = useState("all");

  const refreshAllData = async () => {
    setLoading(true);
    setLoadError("");
    try {
      // Hanya muat rentang tanggal yang dipilih (bukan seluruh riwayat).
      const range = { startDate, endDate };
      const [dt, prod, mst, pics] = await Promise.all([
        fetchDowntimeEvents(range),
        fetchProductionRecords(range),
        fetchMasters(),
        fetchShiftAssignments(range),
      ]);
      setDowntimeRecords(Array.isArray(dt) ? dt : []);
      setProductionRecords(Array.isArray(prod) ? prod : []);
      setMasters(Array.isArray(mst) ? mst : []);
      setShiftPicRecords(Array.isArray(pics) ? pics : []);
      setHasLoadedData(true);
      setLoadError("");
      try {
        localStorage.setItem(DOWNTIME_STORAGE_KEY, JSON.stringify(Array.isArray(dt) ? dt : []));
        localStorage.setItem(PRODUCTION_STORAGE_KEY, JSON.stringify(Array.isArray(prod) ? prod : []));
        localStorage.setItem(MASTER_STORAGE_KEY, JSON.stringify(Array.isArray(mst) ? mst : []));
        localStorage.setItem(SHIFT_PIC_STORAGE_KEY, JSON.stringify(Array.isArray(pics) ? pics : []));
      } catch {}
    } catch (err) {
      setLoadError(err?.message || "Gagal memuat data laporan dari backend.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshAllData();
    const handler = () => refreshAllData();
    window.addEventListener("storage", handler);
    window.addEventListener("yahata-storage-updated", handler);
    return () => {
      window.removeEventListener("storage", handler);
      window.removeEventListener("yahata-storage-updated", handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate]);

  const filteredRecords = useMemo(() => {
    return downtimeRecords
      .filter((item) => {
        const eventDate = item.startAt?.slice(0, 10);
        const eventShift = getEventShift(item);

        return (
          (!startDate || eventDate >= startDate) &&
          (!endDate || eventDate <= endDate) &&
          (shiftFilter === "all" || eventShift === shiftFilter) &&
          (machineFilter === "all" || item.machine === machineFilter)
        );
      })
      .sort((a, b) => new Date(b.startAt) - new Date(a.startAt));
  }, [downtimeRecords, startDate, endDate, shiftFilter, machineFilter]);

  const filteredProduction = useMemo(() => {
    return productionRecords
      .filter((item) => {
        const prodDate = item.date;
        const prodShift = normalizeProductionShift(item.shift);

        return (
          (!startDate || prodDate >= startDate) &&
          (!endDate || prodDate <= endDate) &&
          (shiftFilter === "all" || prodShift === shiftFilter) &&
          (machineFilter === "all" || item.machine === machineFilter)
        );
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return String(b.startTime || "").localeCompare(String(a.startTime || ""));
      });
  }, [productionRecords, startDate, endDate, shiftFilter, machineFilter]);

  const totalMinutes = filteredRecords.reduce(
    (total, item) => total + getDuration(item.startAt, item.endAt),
    0
  );

  const activeEvents = filteredRecords.filter((item) => !item.endAt).length;

  const affectedMachines = new Set(
    filteredRecords.map((item) => item.machine)
  ).size;

  const totalProductionOutput = useMemo(
    () =>
      filteredProduction.reduce(
        (sum, item) => sum + Number(item.output || 0),
        0
      ),
    [filteredProduction]
  );

  const machineSummary = useMemo(() => {
    const targetMachines =
      machineFilter === "all" ? MACHINES : [machineFilter];

    return targetMachines
      .map((machine) => {
        const master = masters.find((m) => m.machine === machine);
        const prodList = filteredProduction.filter((p) => p.machine === machine);
        const dtList = filteredRecords.filter((d) => d.machine === machine);

        const actualOutput = prodList.reduce(
          (sum, item) => sum + Number(item.output || 0),
          0
        );
        const dtMinutes = dtList.reduce(
          (sum, item) => sum + getDuration(item.startAt, item.endAt),
          0
        );

        const rpm = Number(master?.rpm || 0);

        // Target dari record produksi (rpm x menit), jam efektif dari shift aktif MESIN INI
        // (bukan jumlah tanggal semua mesin). Tanpa data -> efisiensi null (tampil "—").
        const calc = machineKpi({
          records: prodList,
          downtimes: dtList,
          downtimeMinutes: dtMinutes,
          pcsPerRevolution: master?.pcsPerRev,
        });
        const targetOutput = calc.target || 0;
        const productivity = calc.productivity;
        const efficiency = calc.efficiency;

        const partNumbers = [
          ...new Set(
            [master?.partNumber, ...prodList.map((p) => p.partNumber)]
              .map((v) => String(v || "").trim())
              .filter(Boolean)
          ),
        ];

        const assignedPics = shiftPicRecords
          .filter(
            (sp) =>
              sp.machine === machine &&
              (!startDate || sp.date >= startDate) &&
              (!endDate || sp.date <= endDate) &&
              (shiftFilter === "all" || sp.shift === shiftFilter)
          )
          .map((sp) => sp.pic);

        const allPics = [
          ...new Set(
            [
              ...assignedPics,
              ...prodList.map((p) => p.pic),
              ...dtList.map((d) => d.pic),
            ]
              .map((v) => String(v || "").trim())
              .filter(Boolean)
          ),
        ];

        return {
          machine,
          partNumber: partNumbers.join(" / ") || "-",
          rpm,
          actualOutput,
          targetOutput,
          productivity,
          dtMinutes,
          dtCount: dtList.length,
          efficiency,
          pic: allPics.join(", ") || "-",
          hasActivity: prodList.length > 0 || dtList.length > 0,
        };
      })
      .filter((row) => machineFilter !== "all" || row.hasActivity);
  }, [
    masters,
    filteredProduction,
    filteredRecords,
    shiftPicRecords,
    machineFilter,
    shiftFilter,
    startDate,
    endDate,
  ]);

  const categorySummary = useMemo(() => {
    return DOWNTIME_CATEGORIES.filter((category) => category.code !== 1)
      .map((categoryItem) => {
        const category = categoryItem.name;
        const matching = filteredRecords.filter(
          (item) =>
            item.category === categoryItem.name ||
            String(item.category) === String(categoryItem.code)
        );

        const minutes = matching.reduce(
          (total, item) => total + getDuration(item.startAt, item.endAt),
          0
        );

        return {
          category,
          count: matching.length,
          minutes,
        };
      })
      .filter((item) => item.count > 0)
      .sort((a, b) => b.minutes - a.minutes);
  }, [filteredRecords]);

  const shiftSummary = useMemo(() => {
    return ["Shift 1", "Shift 2"].map((shift) => {
      const matching = filteredRecords.filter(
        (item) => getEventShift(item) === shift
      );

      return {
        shift,
        count: matching.length,
        minutes: matching.reduce(
          (total, item) => total + getDuration(item.startAt, item.endAt),
          0
        ),
      };
    });
  }, [filteredRecords]);

  const resetFilters = () => {
    setStartDate(today);
    setEndDate(today);
    setShiftFilter("all");
    setMachineFilter("all");
  };

  // ---------- Export Excel (.xlsx) ----------

  const fileDate =
    startDate && endDate
      ? startDate === endDate
        ? startDate
        : `${startDate}_to_${endDate}`
      : "All";

  const customerOf = (machine, partNumber) => {
    const master = masters.find((m) => m.machine === machine);
    if (!master || !partNumber) return "";
    const option = (master.partOptions || []).find((p) => p.partNo === partNumber);
    if (option?.customer) return option.customer;
    return master.partNumber === partNumber ? master.customer || "" : "";
  };

  const reportInfo = () => [
    "PT Yahata Fastener Indonesia - Area Forming",
    `Periode: ${formatDateID(startDate) || "Awal"} s/d ${formatDateID(endDate) || "Akhir"}   |   Shift: ${
      shiftFilter === "all" ? "Semua Shift" : shiftFilter
    }   |   Mesin: ${machineFilter === "all" ? "Semua Mesin" : machineFilter}`,
    `Dibuat: ${formatStamp()}`,
  ];

  const machineSheet = () => ({
    name: "Ringkasan Mesin",
    title: "Ringkasan Performa per Mesin",
    info: reportInfo(),
    columns: [
      { header: "Mesin", width: 15, type: "text" },
      { header: "Part Number", width: 26, type: "text" },
      { header: "RPM Standar", width: 12, type: "int" },
      { header: "Total Output (pcs)", width: 16, type: "int" },
      { header: "Target Estimasi (pcs)", width: 18, type: "int" },
      { header: "Productivity (%)", width: 14, type: "pct" },
      { header: "Total Downtime (menit)", width: 18, type: "int" },
      { header: "Kejadian Downtime", width: 15, type: "int" },
      { header: "Efficiency (%)", width: 13, type: "pct" },
      { header: "PIC", width: 30, type: "wrap" },
    ],
    rows: machineSummary.map((row) => [
      row.machine,
      row.partNumber,
      row.rpm || null,
      row.actualOutput,
      row.targetOutput || null,
      row.productivity,
      row.dtMinutes,
      row.dtCount,
      row.efficiency,
      row.pic,
    ]),
    totalRow: [
      "Total",
      "",
      "",
      machineSummary.reduce((sum, row) => sum + Number(row.actualOutput || 0), 0),
      machineSummary.reduce((sum, row) => sum + Number(row.targetOutput || 0), 0),
      "",
      machineSummary.reduce((sum, row) => sum + Number(row.dtMinutes || 0), 0),
      machineSummary.reduce((sum, row) => sum + Number(row.dtCount || 0), 0),
      "",
      "",
    ],
    emptyMessage: "Tidak ada aktivitas mesin pada periode ini.",
  });

  const productionSheet = () => ({
    name: "Produksi",
    title: "Laporan Hasil Produksi",
    info: reportInfo(),
    columns: [
      { header: "Tanggal", width: 13, type: "date" },
      { header: "Shift", width: 10, type: "textc" },
      { header: "Mesin", width: 15, type: "text" },
      { header: "Part Number", width: 24, type: "text" },
      { header: "Customer", width: 34, type: "text" },
      { header: "Jam Mulai", width: 11, type: "textc" },
      { header: "Jam Selesai", width: 11, type: "textc" },
      { header: "Counter Awal", width: 14, type: "int" },
      { header: "Counter Akhir", width: 14, type: "int" },
      { header: "Output Aktual (pcs)", width: 16, type: "int" },
      { header: "PIC", width: 20, type: "text" },
      { header: "Catatan", width: 36, type: "wrap" },
    ],
    rows: filteredProduction.map((item) => [
      item.date || "-",
      normalizeProductionShift(item.shift),
      item.machine,
      item.partNumber || "-",
      customerOf(item.machine, item.partNumber) || "-",
      item.startTime || "-",
      item.endTime || "-",
      item.counterStart ?? null,
      item.counterEnd ?? null,
      Number(item.output || 0),
      item.pic || "-",
      item.notes || "",
    ]),
    totalRow: ["Total Output (pcs)", "", "", "", "", "", "", "", "", totalProductionOutput, "", ""],
    emptyMessage: "Tidak ada catatan produksi pada periode ini.",
  });

  const downtimeSheet = () => ({
    name: "Downtime",
    title: "Laporan Kejadian Downtime",
    info: reportInfo(),
    columns: [
      { header: "Tanggal", width: 13, type: "date" },
      { header: "Shift", width: 10, type: "textc" },
      { header: "Mesin", width: 15, type: "text" },
      { header: "Kategori Downtime", width: 34, type: "text" },
      { header: "Mulai", width: 18, type: "datetime" },
      { header: "Selesai", width: 20, type: "datetime" },
      { header: "Durasi (menit)", width: 14, type: "int" },
      { header: "PIC", width: 20, type: "text" },
      { header: "Catatan", width: 36, type: "wrap" },
      { header: "Status", width: 11, type: "textc" },
    ],
    rows: filteredRecords.map((item) => [
      item.startAt || "-",
      getEventShift(item),
      item.machine,
      item.category,
      item.startAt || "-",
      item.endAt || "Masih berlangsung",
      getDuration(item.startAt, item.endAt),
      item.pic || "-",
      item.notes || "",
      item.endAt ? "Selesai" : "Aktif",
    ]),
    totalRow: ["Total", "", "", "", "", "", totalMinutes, "", "", ""],
    emptyMessage: "Tidak ada catatan downtime pada periode ini.",
  });

  const categorySheet = () => ({
    name: "Downtime per Kategori",
    title: "Ringkasan Downtime per Kategori",
    info: reportInfo(),
    columns: [
      { header: "Kategori Downtime", width: 40, type: "text" },
      { header: "Jumlah Kejadian", width: 16, type: "int" },
      { header: "Total Durasi (menit)", width: 20, type: "int" },
    ],
    rows: categorySummary.map((item) => [item.category, item.count, item.minutes]),
    totalRow: ["Total Downtime", filteredRecords.length, totalMinutes],
    emptyMessage: "Tidak ada downtime pada periode ini.",
  });

  const runExport = (filename, buildSheets) => {
    try {
      downloadXlsx(filename, buildSheets());
    } catch (err) {
      setLoadError(err?.message || "Gagal membuat file Excel.");
    }
  };

  const exportDowntime = () =>
    runExport(`Yahata_Downtime_Report_${fileDate}.xlsx`, () => [downtimeSheet()]);

  const exportProduction = () =>
    runExport(`Yahata_Production_Report_${fileDate}.xlsx`, () => [productionSheet()]);

  const exportCategorySummary = () =>
    runExport(`Yahata_Downtime_Summary_${fileDate}.xlsx`, () => [categorySheet()]);

  const exportCompleteReport = () =>
    runExport(`Yahata_Full_Report_${fileDate}.xlsx`, () => [
      machineSheet(),
      productionSheet(),
      downtimeSheet(),
      categorySheet(),
    ]);

  return (
    <div className="rp-page">
      <div className="rp-heading">
        <div>
          <div className="rp-eyebrow">PRODUCTION MANAGEMENT / ANALYTICS</div>
          <h1>Production Reports</h1>
          <p>Rekap aktivitas produksi, PIC, dan downtime area Forming.</p>
        </div>

        {loadError && <div className="rp-info-note" role="alert">{loadError}</div>}

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            className="rp-refresh-btn"
            onClick={refreshAllData}
          >
            ↻ Refresh Data
          </button>

          <button
            className="rp-refresh-btn"
            style={{ background: "#0f2c59", color: "#fff", borderColor: "#0f2c59" }}
            onClick={exportCompleteReport}
          >
            ↓ Export Full Report (Excel)
          </button>
        </div>
      </div>

      <section className="rp-filter-panel">
        <div className="rp-filter-title">
          <div>
            <h2>Filter Laporan</h2>
            <p>Tentukan periode dan mesin yang ingin dianalisis.</p>
          </div>
        </div>

        <div className="rp-filters">
          <label>
            Dari Tanggal
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>

          <label>
            Sampai Tanggal
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </label>

          <label>
            Shift
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
            >
              <option value="all">Semua Shift</option>
              <option value="Shift 1">Shift 1</option>
              <option value="Shift 2">Shift 2</option>
            </select>
          </label>

          <label>
            Mesin
            <select
              value={machineFilter}
              onChange={(e) => setMachineFilter(e.target.value)}
            >
              <option value="all">Semua Mesin</option>
              {MACHINES.map((machine) => (
                <option key={machine} value={machine}>{machine}</option>
              ))}
            </select>
          </label>

          <button className="rp-reset-btn" onClick={resetFilters}>
            Reset
          </button>
        </div>
      </section>

      <div className="rp-report-caption">
        <span>PERIODE LAPORAN</span>
        <strong>
          {startDate ? formatDate(startDate) : "Awal periode"} —{" "}
          {endDate ? formatDate(endDate) : "Akhir periode"}
        </strong>
      </div>

      <section className="rp-stats">
        {showSkeleton ? (
          <Skeleton variant="cards" count={4} />
        ) : hasLoadedData ? (
          <>
        <div className="rp-stat-card">
          <div className="rp-stat-icon navy">▤</div>
          <div>
            <span>Total Produksi</span>
            <strong>{formatNumber(totalProductionOutput)} pcs</strong>
            <small>{filteredProduction.length} catatan produksi</small>
          </div>
        </div>

        <div className="rp-stat-card">
          <div className="rp-stat-icon blue">◷</div>
          <div>
            <span>Total Downtime</span>
            <strong>{formatDuration(totalMinutes)}</strong>
            <small>{filteredRecords.length} kejadian tercatat</small>
          </div>
        </div>

        <div className="rp-stat-card">
          <div className="rp-stat-icon orange">!</div>
          <div>
            <span>Downtime Aktif</span>
            <strong>{activeEvents}</strong>
            <small>Belum memiliki waktu selesai</small>
          </div>
        </div>

        <div className="rp-stat-card">
          <div className="rp-stat-icon red">▦</div>
          <div>
            <span>Mesin Terdampak DT</span>
            <strong>{affectedMachines}</strong>
            <small>Dari {MACHINES.length} mesin</small>
          </div>
        </div>
          </>
        ) : null}
      </section>

      {showSkeleton ? (
        <section className="rp-panel"><Skeleton variant="chart" count={12} /></section>
      ) : hasLoadedData ? (
        <FormingAnalyticsDashboard
          machineFilter={machineFilter}
          productionRecords={filteredProduction}
          downtimeRecords={filteredRecords}
          masters={masters}
        />
      ) : null}

      <section className="rp-panel rp-production-panel">
        <div className="rp-panel-heading">
          <div>
            <h2>Machine Performance & Production Summary</h2>
            <p>Rekap gabungan output aktual, target, downtime, dan PIC per mesin.</p>
          </div>
          <button onClick={exportCompleteReport}>↓ Export Semua Data (Excel)</button>
        </div>

        <div className="rp-table-wrap">
          <table className="rp-table">
            <thead>
              <tr>
                <th>MESIN</th>
                <th>PART NUMBER</th>
                <th>OUTPUT AKTUAL</th>
                <th>TARGET</th>
                <th>PRODUCTIVITY</th>
                <th>DOWNTIME</th>
                <th>EFFICIENCY</th>
                <th>PIC</th>
              </tr>
            </thead>
            <tbody>
              {showSkeleton ? (
                <Skeleton variant="table" rows={8} columns={8} />
              ) : !hasLoadedData ? (
                loadError ? <tr><td colSpan="8" className="rp-empty">Data laporan gagal dimuat dari backend.</td></tr> : null
              ) : machineSummary.length === 0 ? (
                <tr>
                  <td colSpan="8" className="rp-empty">
                    Belum ada data produksi maupun downtime pada periode ini.
                  </td>
                </tr>
              ) : (
                machineSummary.map((row) => (
                  <tr key={row.machine}>
                    <td><strong>{row.machine}</strong></td>
                    <td>{row.partNumber}</td>
                    <td><strong>{formatNumber(row.actualOutput)} pcs</strong></td>
                    <td>{row.targetOutput > 0 ? `${formatNumber(row.targetOutput)} pcs` : "—"}</td>
                    <td>{row.productivity !== null ? `${row.productivity.toFixed(1)}%` : "—"}</td>
                    <td>{row.dtMinutes > 0 ? formatDuration(row.dtMinutes) : "0 menit"}</td>
                    <td><strong>{row.efficiency !== null ? `${row.efficiency.toFixed(1)}%` : "—"}</strong></td>
                    <td>{row.pic}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rp-panel">
        <div className="rp-panel-heading">
          <div>
            <h2>Production Record Details</h2>
            <p>Rincian pencatatan hasil produksi berdasarkan filter laporan.</p>
          </div>

          <button onClick={exportProduction}>↓ Export Production (Excel)</button>
        </div>

        <div className="rp-table-wrap">
          <table className="rp-table">
            <thead>
              <tr>
                <th>TANGGAL</th>
                <th>SHIFT</th>
                <th>MESIN</th>
                <th>PART NUMBER</th>
                <th>PERIODE</th>
                <th>COUNTER</th>
                <th>OUTPUT</th>
                <th>PIC</th>
                <th>CATATAN</th>
              </tr>
            </thead>
            <tbody>
              {showSkeleton ? (
                <Skeleton variant="table" rows={6} columns={9} />
              ) : !hasLoadedData ? (
                loadError ? <tr><td colSpan="9" className="rp-empty">Data laporan gagal dimuat dari backend.</td></tr> : null
              ) : filteredProduction.length === 0 ? (
                <tr>
                  <td colSpan="9" className="rp-empty">
                    Tidak ada data produksi untuk filter ini.
                  </td>
                </tr>
              ) : (
                filteredProduction.map((item) => (
                  <tr key={item.id}>
                    <td>{formatDate(item.date)}</td>
                    <td>{normalizeProductionShift(item.shift)}</td>
                    <td><strong>{item.machine}</strong></td>
                    <td>{item.partNumber || "-"}</td>
                    <td>{item.startTime} - {item.endTime}</td>
                    <td>
                      {item.counterEnd !== undefined && item.counterEnd !== null && item.counterEnd !== ""
                        ? `${formatNumber(item.counterStart)} → ${formatNumber(item.counterEnd)}`
                        : "Manual"}
                    </td>
                    <td><strong>{formatNumber(item.output)} pcs</strong></td>
                    <td>{item.pic || "—"}</td>
                    <td>{item.notes || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rp-content-grid">
        <div className="rp-panel">
          <div className="rp-panel-heading">
            <div>
              <h2>Downtime by Category</h2>
              <p>Distribusi durasi berdasarkan kategori.</p>
            </div>
            <button onClick={exportCategorySummary}>↓ Export Excel</button>
          </div>

          {showSkeleton ? (
            <Skeleton variant="list" rows={4} />
          ) : !hasLoadedData ? (
            loadError ? <div className="rp-empty">Data laporan gagal dimuat dari backend.</div> : null
          ) : categorySummary.length === 0 ? (
            <div className="rp-empty">
              Belum ada data downtime pada periode ini.
            </div>
          ) : (
            <div className="rpx-cat-list">
              {categorySummary.map((item) => {
                const percentage = totalMinutes > 0
                  ? (item.minutes / totalMinutes) * 100
                  : 0;

                return (
                  <div className="rpx-cat" key={item.category}>
                    <div className="rpx-cat-head">
                      <span className="rpx-cat-name">{item.category}</span>
                      <span className="rpx-cat-value">
                        <b>{formatDuration(item.minutes)}</b>
                        <em>{item.count} kejadian · {Math.round(percentage)}%</em>
                      </span>
                    </div>
                    <div
                      className="rpx-track"
                      role="img"
                      aria-label={`${item.category}: ${Math.round(percentage)}% dari total downtime`}
                    >
                      <div className="rpx-fill" style={{ width: `${Math.max(percentage, item.minutes > 0 ? 2 : 0)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rp-panel">
          <div className="rp-panel-heading">
            <div>
              <h2>Downtime by Shift</h2>
              <p>Perbandingan kejadian antarshift.</p>
            </div>
          </div>

          <div className="rpx-shift">
            {showSkeleton ? (
              <Skeleton variant="list" rows={2} />
            ) : hasLoadedData ? (() => {
              const shiftTotal = shiftSummary.reduce((sum, item) => sum + item.minutes, 0);

              return (
                <>
                  {shiftTotal > 0 ? (
                    <div className="rpx-stack" role="img" aria-label="Perbandingan durasi downtime antarshift">
                      {shiftSummary.map((item, index) =>
                        item.minutes > 0 ? (
                          <div
                            key={item.shift}
                            className={`rpx-stack-seg is-${index % 2 === 0 ? "a" : "b"}`}
                            style={{ width: `${(item.minutes / shiftTotal) * 100}%` }}
                          />
                        ) : null
                      )}
                    </div>
                  ) : (
                    <div className="rp-empty">Belum ada downtime pada periode ini.</div>
                  )}

                  {shiftSummary.map((item, index) => (
                    <div className="rpx-shift-row" key={item.shift}>
                      <span className={`rpx-dot is-${index % 2 === 0 ? "a" : "b"}`} />
                      <div className="rpx-shift-name">
                        <span>{item.shift}</span>
                        <em>
                          {item.count} kejadian
                          {shiftTotal > 0 ? ` · ${Math.round((item.minutes / shiftTotal) * 100)}%` : ""}
                        </em>
                      </div>
                      <b className="rpx-shift-duration">{formatDuration(item.minutes)}</b>
                    </div>
                  ))}
                </>
              );
            })() : null}
          </div>

          <div className="rp-info-note">
            Downtime lintas shift dihitung seluruhnya pada shift ketika
            kejadian dimulai (mulai sebelum 15:00 = Shift 1, termasuk serah terima 14:00-15:00;
            mulai 15:00 ke atas = Shift 2).
          </div>
        </div>
      </section>

      <section className="rp-panel">
        <div className="rp-panel-heading">
          <div>
            <h2>Downtime Event Details</h2>
            <p>Rincian kejadian downtime berdasarkan filter laporan.</p>
          </div>

          <button onClick={exportDowntime}>↓ Export Downtime (Excel)</button>
        </div>

        <div className="rp-table-wrap">
          <table className="rp-table">
            <thead>
              <tr>
                <th>TANGGAL</th>
                <th>SHIFT</th>
                <th>MESIN</th>
                <th>KATEGORI</th>
                <th>MULAI</th>
                <th>SELESAI</th>
                <th>DURASI</th>
                <th>PIC</th>
                <th>STATUS</th>
              </tr>
            </thead>
            <tbody>
              {showSkeleton ? (
                <Skeleton variant="table" rows={6} columns={9} />
              ) : !hasLoadedData ? (
                loadError ? <tr><td colSpan="9" className="rp-empty">Data laporan gagal dimuat dari backend.</td></tr> : null
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan="9" className="rp-empty">
                    Tidak ada data downtime untuk filter ini.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((item) => (
                  <tr key={item.id}>
                    <td>{item.startAt ? formatDate(item.startAt.slice(0, 10)) : "-"}</td>
                    <td>{getEventShift(item)}</td>
                    <td><strong>{item.machine}</strong></td>
                    <td>{item.category}</td>
                    <td>
                      {item.startAt
                        ? new Date(item.startAt).toLocaleTimeString("id-ID", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "-"}
                    </td>
                    <td>
                      {item.endAt
                        ? new Date(item.endAt).toLocaleTimeString("id-ID", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                    </td>
                    <td>{formatDuration(getDuration(item.startAt, item.endAt))}</td>
                    <td>{item.pic || "—"}</td>
                    <td>
                      <span className={`rp-event-status ${item.endAt ? "completed" : "active"}`}>
                        {item.endAt ? "Selesai" : "Aktif"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="rp-footer-note">
        <span>YAHATA PRODUCTION MONITORING</span>
        <span>Report generated from backend production, PIC, and downtime records.</span>
      </div>
    </div>
  );
}