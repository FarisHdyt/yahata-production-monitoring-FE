// Self-check logika KPI: `npm run check`
import assert from "node:assert/strict";
import {
    calculateShiftMetrics, calculateReportData, getDowntimeShiftKey, formatDuration, normalizeShiftRecords
} from "./lib.js";
import { aggregateMachineKpis, machineKpi, productionWindow, shiftKeyOfMinute, handoverWindow } from "./kpi.js";
import { getCurrentShiftInfo } from "./lib.js";
import { generateAccountPassword } from "./lib.js";

const generatedAccountPassword = generateAccountPassword();
assert.equal(generatedAccountPassword.length, 16);
assert.match(generatedAccountPassword, /[A-Za-z]/);
assert.match(generatedAccountPassword, /[0-9]/);

const db = {
    records: [{ id: 1, date: "2026-01-05", shift: "shift1", picName: "Budi", actual: 9000, notes: "" }],
    events: [
        { id: 10, category: 5, start: "2026-01-05T14:05", end: "2026-01-05T14:53" }, // briefing → Shift 1
        { id: 11, category: 1, start: "2026-01-05T08:00", end: "2026-01-05T09:00" }  // Running Production, bukan downtime
    ]
};

assert.equal(getDowntimeShiftKey(db.events[0]), "shift1");
assert.equal(formatDuration(48), "48 menit");
assert.equal(formatDuration(125), "2 jam 5 menit");

// Aturan jam tumpang tindih: Shift 2 mulai 14:00, tetapi 14:00-14:59 MILIK SHIFT 1.
const minuteOf = (text) => { const [h, m] = text.split(":").map(Number); return h * 60 + m; };
assert.equal(shiftKeyOfMinute(minuteOf("05:59")), null);
assert.equal(shiftKeyOfMinute(minuteOf("06:00")), "shift1");
assert.equal(shiftKeyOfMinute(minuteOf("13:59")), "shift1");
assert.equal(shiftKeyOfMinute(minuteOf("14:00")), "shift1");
assert.equal(shiftKeyOfMinute(minuteOf("14:59")), "shift1");
assert.equal(shiftKeyOfMinute(minuteOf("15:00")), "shift2");
assert.equal(shiftKeyOfMinute(minuteOf("22:59")), "shift2");
assert.equal(shiftKeyOfMinute(minuteOf("23:00")), null);

// Downtime yang mulai di jam serah terima dihitung Shift 1 (lib.js ikut config.js).
assert.equal(getDowntimeShiftKey({ start: "2026-01-05T14:00" }), "shift1");
assert.equal(getDowntimeShiftKey({ start: "2026-01-05T14:59" }), "shift1");
assert.equal(getDowntimeShiftKey({ start: "2026-01-05T15:00" }), "shift2");

// Penanda serah terima.
const at = (text) => new Date(`2026-01-05T${text}:00`);
assert.equal(getCurrentShiftInfo(at("13:59")).isHandover, false);
assert.equal(getCurrentShiftInfo(at("14:00")).isHandover, true);
assert.equal(getCurrentShiftInfo(at("14:00")).label, "Shift 1");
assert.equal(getCurrentShiftInfo(at("14:59")).isHandover, true);
assert.equal(getCurrentShiftInfo(at("15:00")).label, "Shift 2");
assert.equal(getCurrentShiftInfo(at("15:00")).isHandover, false);
assert.equal(getCurrentShiftInfo(at("23:00")), null);
assert.equal(handoverWindow().start, "14:00");
assert.equal(handoverWindow().end, "15:00");

// Jendela jam catatan produksi: Shift 2 baru boleh mulai 15:00.
assert.equal(productionWindow("Shift 1").start, "06:00");
assert.equal(productionWindow("Shift 1").end, "15:00");
assert.equal(productionWindow("Shift 2").start, "15:00");
assert.equal(productionWindow("Shift 2").end, "23:00");
assert.equal(productionWindow(2).ownedStart, "14:00");
assert.equal(productionWindow("shift3"), null);

const s1 = calculateShiftMetrics(db, "2026-01-05", "shift1");
assert.equal(s1.productivity, null);        // target KPI is calculated by kpi.js
assert.equal(s1.downtimeMinutes, 48);
assert.equal(s1.efficiency, null);          // effective shift KPI is calculated by kpi.js

const s2 = calculateShiftMetrics(db, "2026-01-05", "shift2");
assert.equal(s2.efficiency, null);          // belum ada Actual → belum dihitung

const report = calculateReportData(db, "2026-01-01", "2026-01-31");
assert.equal(report.totalActual, 9000);
assert.equal(report.totalDowntimeCount, 1);
assert.equal(report.categorySummary.find(c => c.code === 5).minutes, 48);

const kpi = machineKpi({
    records: [{
        date: "2026-01-05",
        shift: "Shift 1",
        startTime: "07:00",
        endTime: "08:00",
        output: 9000,
        targetOutput: 10000,
    }],
    downtimes: [{ startAt: "2026-01-05T14:05:00+07:00", shift: "Shift 1" }],
    downtimeMinutes: 48,
});
assert.equal(kpi.target, 10000);
assert.equal(kpi.outputWithTarget, 9000);
assert.equal(kpi.productivity, 90);
assert.equal(kpi.effectiveMinutes, 480);
assert.equal(kpi.efficiency, 90);

const aggregate = aggregateMachineKpis([
    { target: 10000, outputWithTarget: 9000 },
    { target: null, outputWithTarget: 0, actualOutput: 5000 },
]);
assert.equal(aggregate.target, 10000);
assert.equal(aggregate.outputWithTarget, 9000);
assert.equal(aggregate.productivity, 90);

const fallbackKpi = machineKpi({
    records: [{
        date: "2026-01-05",
        shift: "Shift 1",
        startTime: "07:00",
        endTime: "08:00",
        rpm: 50,
        output: 6000,
    }],
    pcsPerRevolution: 2,
});
assert.equal(fallbackKpi.target, 6000);      // RPM x pcs/revolution x minutes

const missingPcsKpi = machineKpi({
    records: [{
        date: "2026-01-05",
        shift: "Shift 1",
        startTime: "07:00",
        endTime: "08:00",
        rpm: 50,
        output: 6000,
    }],
});
assert.equal(missingPcsKpi.target, null);    // no fabricated target without pcs/revolution

const merged = normalizeShiftRecords([
    { id: 1, date: "2026-01-05", shift: "shift1", picName: "Budi", actual: 500 },
    { id: 2, date: "2026-01-05", shift: "shift1", picName: "", actual: null }
]);
assert.equal(merged.length, 1);
assert.equal(merged[0].picName, "Budi");
assert.equal(merged[0].actual, 500);

console.log("lib.check OK");