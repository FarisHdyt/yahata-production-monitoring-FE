// Self-check logika KPI: `npm run check`
import assert from "node:assert/strict";
import {
    calculateShiftMetrics, calculateReportData, getDowntimeShiftKey, formatDuration, normalizeShiftRecords
} from "./lib.js";
import { aggregateMachineKpis, machineKpi } from "./kpi.js";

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
