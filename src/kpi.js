// Fungsi KPI murni (tanpa React) yang dipakai Dashboard, Downtime, dan Reports,
// supaya batas shift & rumus target/efisiensi hanya ada di satu tempat.
import { SHIFTS } from "./config.js";

// Jam efektif per shift (menit). Ubah di sini bila PIC menetapkan angka lain.
export const EFFECTIVE_SHIFT_MINUTES = 480;

const toMinutes = (text) => {
    const [h, m] = String(text || "0:0").split(":").map((v) => Number(v) || 0);
    return h * 60 + m;
};

export const normalizeShiftKey = (value) => {
    const raw = String(value ?? "").trim().toLowerCase();
    if (raw === "1" || raw === "shift 1" || raw === "shift1") return "shift1";
    if (raw === "2" || raw === "shift 2" || raw === "shift2") return "shift2";
    return null;
};

// Shift dari menit-dalam-hari, memakai SHIFTS di config.js (start <= menit < end).
export const shiftKeyOfMinute = (minute) => {
    const found = SHIFTS.find(
        (s) => minute >= toMinutes(s.start) && minute < toMinutes(s.end)
    );
    return found ? found.key : null;
};

// Shift dari tanggal/waktu (string ISO atau Date, waktu lokal browser).
export const shiftKeyByTime = (value) => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) return null;
    return shiftKeyOfMinute(d.getHours() * 60 + d.getMinutes());
};

export const isWithinShiftSchedule = (date = new Date()) =>
    shiftKeyByTime(date) !== null;

// Shift downtime: utamakan nilai dari BE (ditentukan dari start_at), fallback ke jam mulai.
export const downtimeShiftKey = (event) =>
    normalizeShiftKey(event?.shift) ||
    shiftKeyByTime(event?.startAt || event?.start);

export const productionShiftKey = (rec) =>
    normalizeShiftKey(rec?.shift) ||
    (rec?.startTime ? shiftKeyByTime(`${rec.date}T${rec.startTime}`) : null);

// Kunci "tanggal|shift" = satu shift kerja mesin.
export const scopeKeys = (records = [], downtimes = []) => {
    const keys = new Set();
    records.forEach((r) => {
        const s = productionShiftKey(r);
        if (r?.date && s) keys.add(`${r.date}|${s}`);
    });
    downtimes.forEach((ev) => {
        const start = String(ev?.startAt || ev?.start || "");
        const s = downtimeShiftKey(ev);
        if (start && s) keys.add(`${start.slice(0, 10)}|${s}`);
    });
    return keys;
};

const recordMinutes = (rec) => {
    const m = toMinutes(rec?.endTime) - toMinutes(rec?.startTime);
    return m > 0 ? m : 0;
};

// Target 1 record: pakai targetOutput dari BE bila ada, kalau tidak rpm x menit.
export const recordTarget = (rec, fallbackPcsPerRevolution) => {
    const fromBe = Number(rec?.targetOutput);
    if (Number.isFinite(fromBe) && fromBe > 0) return fromBe;
    const rpm = Number(rec?.rpm);
    const pcsPerRevolution = Number(
        rec?.pcsPerRev ?? rec?.pcsPerRevolution ?? fallbackPcsPerRevolution
    );
    const minutes = recordMinutes(rec);
    return rpm > 0 && pcsPerRevolution > 0 && minutes > 0
        ? Math.round(rpm * pcsPerRevolution * minutes)
        : null;
};

// KPI satu mesin. Efisiensi/jam efektif dihitung PER MESIN dari jumlah shift yang aktif,
// bukan dibagi satu angka 480 untuk semua mesin.
export const machineKpi = ({
    records = [],
    downtimeMinutes = 0,
    downtimes = [],
    pcsPerRevolution,
}) => {
    const scope = scopeKeys(records, downtimes);
    const effectiveMinutes = scope.size * EFFECTIVE_SHIFT_MINUTES;

    let target = 0;
    let outputWithTarget = 0;
    records.forEach((r) => {
        const t = recordTarget(r, pcsPerRevolution);
        if (t) {
            target += t;
            outputWithTarget += Number(r.output || 0);
        }
    });

    return {
        effectiveMinutes,
        target: target > 0 ? target : null,
        outputWithTarget,
        productivity: target > 0 ? (outputWithTarget / target) * 100 : null,
        efficiency:
            effectiveMinutes > 0
                ? Math.max(0, ((effectiveMinutes - downtimeMinutes) / effectiveMinutes) * 100)
                : null,
    };
};

export const aggregateMachineKpis = (machines = []) => {
    let target = 0;
    let outputWithTarget = 0;

    machines.forEach((machine) => {
        if (Number(machine.target) > 0) {
            target += Number(machine.target);
            outputWithTarget += Number(machine.outputWithTarget || 0);
        }
    });

    return {
        target: target > 0 ? target : null,
        outputWithTarget,
        productivity: target > 0 ? (outputWithTarget / target) * 100 : null,
    };
};

// Bagi output record ke jam-jam yang dilewatinya secara proporsional (seperti BE hourlyTrend).
// Return: { [jam:number]: output }
export const distributeOutputByHour = (rec) => {
    const out = {};
    const start = toMinutes(rec?.startTime);
    const end = toMinutes(rec?.endTime);
    const total = Number(rec?.output || 0);
    if (!rec?.startTime) return out;
    if (!(end > start)) {
        out[Math.floor(start / 60)] = total;
        return out;
    }
    for (let h = Math.floor(start / 60); h * 60 < end; h += 1) {
        const overlap = Math.min(end, (h + 1) * 60) - Math.max(start, h * 60);
        if (overlap > 0) out[h] = (out[h] || 0) + (total * overlap) / (end - start);
    }
    return out;
};

export const hourInShift = (hour, shiftKey) => {
    if (!shiftKey || shiftKey === "all") return true;
    const s = SHIFTS.find((x) => x.key === shiftKey);
    return !!s && hour * 60 >= toMinutes(s.start) && hour * 60 < toMinutes(s.end);
};