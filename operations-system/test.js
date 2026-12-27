// Self-check of the business rules used by the system.
const assert = require('assert');
const X = require('./rules');
const { receivingDecision, roomTempStatus, roomOccupancyStatus, stockCheck } = X;
const DAY = 864e5, NOW = Date.UTC(2026, 11, 21);

// BR-13, BR-14, BR-16, BR-17
const base = { farm: 'F-1', catchDate: '2026-12-20', collectionKg: 1000, factoryKg: 995, tempC: 3, lab: 'Pass', sensory: 'Pass' };
assert.equal(receivingDecision(base).status, 'Accepted');
assert.equal(receivingDecision({ ...base, lab: 'Pending' }).status, 'Quarantine');
assert.equal(receivingDecision({ ...base, lab: 'Fail' }).status, 'Rejected');
assert.equal(receivingDecision({ ...base, lab: 'Fail' }).payableKg, 0);
assert.equal(receivingDecision({ ...base, sensory: 'Fail' }).status, 'Rejected');
assert.equal(receivingDecision({ ...base, tempC: 5 }).status, 'QC Manager Review');
assert.equal(receivingDecision({ ...base, tempC: 8 }).status, 'Rejected');
assert.ok(receivingDecision({ ...base, factoryKg: 970 }).flags[0].startsWith('Short weight 3.0%'));
assert.ok(receivingDecision({ ...base, farm: '' }).flags.some(f => f.startsWith('Trace incomplete')));

// BR-25, BR-27
const chill = { warning: 4, critical: 6 };
assert.equal(roomTempStatus(chill, 3), 'Normal');
assert.equal(roomTempStatus(chill, 5), 'Warning');
assert.equal(roomTempStatus(chill, 7), 'Critical');
assert.equal(roomTempStatus({ warning: -18, critical: -15 }, -16.8), 'Warning');
assert.equal(roomOccupancyStatus({ usedKg: 86, capacityKg: 100 }), 'Nearly Full');

// BP-02, BR-07, BR-08
const r = stockCheck([{ grade: '16/20', form: 'HLSO', kg: 6000 }], [{ id: 'B1', grade: '16/20', form: 'HLSO', kg: 2000 }]);
assert.deepEqual([r[0].allocatedKg, r[0].shortfallKg, r[0].rawNeededKg], [2000, 4000, 6154]);
assert.deepEqual(r[0].takes, [{ id: 'B1', kg: 2000 }]);
const branded = stockCheck([{ grade: '16/20', form: 'HLSO', kg: 100, buyerId: 'BY-01' }], [{ id: 'B2', grade: '16/20', form: 'HLSO', kg: 50, brand: 'BY-02' }]);
assert.equal(branded[0].allocatedKg, 0);
const old = stockCheck([{ grade: '16/20', form: 'HLSO', kg: 100 }], [{ id: 'B3', grade: '16/20', form: 'HLSO', kg: 50, producedOn: '2026-01-01' }], 65, NOW);
assert.equal(old[0].allocatedKg, 0);

// BR-30, BR-02, BR-03, BR-05, BR-10, BR-11
const lim = { reqHead: 50000, reqDirector: 500000, bookBandPct: 3, bookDirector: 2000000, bookMd: 5000000, priceDirectorPct: 5, orderMdUsd: 500000 };
assert.equal(X.approvalLevel(38000, lim), 'Department Head');
assert.equal(X.approvalLevel(420000, lim), 'Director');
assert.equal(X.approvalLevel(650000, lim), 'Managing Director');
assert.ok(X.canApprove(3, 'Director') && !X.canApprove(1, 'Director'));
const pl = { 'HLSO 21/25': 12.4, 'HLSO 16/20': 13.2 };
assert.equal(X.priceApproval([{ grade: '21/25', priceUsd: 12.1 }], pl, 'HLSO', 1e5, lim).level, 'Director');
assert.equal(X.priceApproval([{ grade: '21/25', priceUsd: 11.5 }], pl, 'HLSO', 1e5, lim).level, 'Managing Director');
assert.equal(X.priceApproval([{ grade: '16/20', priceUsd: 13.4 }], pl, 'HLSO', 1e5, lim).level, null);
assert.equal(X.priceApproval([{ grade: '16/20', priceUsd: 13.4 }], pl, 'HLSO', 6e5, lim).level, 'Managing Director');
assert.equal(X.creditCheck({ status: 'Active', creditLimit: 350000 }, 96000, 41, 50000).hold, true);
assert.equal(X.creditCheck({ status: 'Active', creditLimit: 600000 }, 0, 0, 218700).ok, true);
assert.equal(X.creditCheck({ status: 'Inactive', creditLimit: 1 }, 0, 0, 1).ok, false);
assert.equal(X.bookingApproval(1015, 980, 3000, lim).level, 'Director');
assert.equal(X.bookingApproval(985, 980, 1000, lim).level, null);
assert.equal(X.bookingApproval(1000, 980, 6000, lim).level, 'Managing Director');
assert.equal(X.overBooked(9231, 9000, 800), true);
assert.equal(X.overBooked(9231, 9000, 200), false);

// BR-24
const rej = d => ({ status: 'Rejected', receivedAt: NOW - d * DAY });
assert.equal(X.vendorStatusAfter('Approved', [rej(4), rej(1)], NOW), 'On Watch');
assert.equal(X.vendorStatusAfter('Approved', [rej(4), rej(40), rej(60)], NOW), 'Suspended');
assert.equal(X.vendorStatusAfter('Approved', [{ status: 'Rejected', lab: 'Fail', receivedAt: NOW - DAY }], NOW), 'Suspended');
assert.equal(X.vendorStatusAfter('Approved', [rej(4), rej(1)], NOW, NOW - 2 * DAY), 'Approved'); // reviewed after the first rejection
assert.equal(X.vendorStatusAfter('Blacklisted', [], NOW), 'Blacklisted');

// BR-38, BR-22, BR-23
assert.deepEqual(X.yieldResult(4960, 3165, 65), { pct: 63.8, variancePp: -1.2, needsReason: false });
assert.equal(X.yieldResult(1000, 600, 65).needsReason, true);
assert.ok(X.glazeOk(20.6, 20) && !X.glazeOk(22, 20));
assert.deepEqual(X.cartonFailures(12, [12.1, 11.9, 12]), [11.9]);

// WH-03, BR-17, BR-29
const rooms = [{ id: 'A', type: 'Raw material', usedKg: 90, capacityKg: 100 }, { id: 'B', type: 'Raw material', usedKg: 10, capacityKg: 100 }, { id: 'Q', type: 'Quarantine', usedKg: 0, capacityKg: 100, hold: true }];
assert.equal(X.pickRoom(rooms, 'Raw material', 20).id, 'B');
assert.equal(X.pickRoom(rooms, 'Raw material', 95), null);
assert.equal(X.pickRoom(rooms, 'Quarantine', 5), null);
const lots = [{ id: 'L2', status: 'Accepted', grade: 'g', remainingKg: 500, receivedAt: 2 }, { id: 'L1', status: 'Accepted', grade: 'g', remainingKg: 300, receivedAt: 1 }, { id: 'LQ', status: 'Quarantine', grade: 'g', remainingKg: 900, receivedAt: 0 }];
assert.deepEqual(X.fefoIssue(lots, 'g', 600), { issues: [{ lotId: 'L1', kg: 300 }, { lotId: 'L2', kg: 300 }], shortKg: 0 });
assert.equal(X.fefoIssue(lots, 'g', 1000).shortKg, 200);

// SAL-12
const ord = (shipBy, status = 'In Production', shippedKg = 0) => ({ status, lots: [{ no: 1, kg: 1000, shipBy, shippedKg }] });
assert.equal(X.orderRisk(ord('2026-12-19'), '2026-12-21').level, 'Late');
assert.equal(X.orderRisk(ord('2026-12-28'), '2026-12-21').level, 'At Risk');
assert.equal(X.orderRisk(ord('2026-12-28', 'Ready to Ship'), '2026-12-21').level, 'On Track');
assert.equal(X.orderRisk(ord('2027-02-28'), '2026-12-21').level, 'On Track');
assert.equal(X.orderRisk(ord('2026-12-19', 'In Production', 960), '2026-12-21').level, 'On Track'); // within 5% tolerance

// BR-45, BR-46, BR-47
const sh = { inspection: { temp: -19, clean: true }, docs: { 'Commercial invoice': true }, plannedKg: 6000, stuffedKg: 3156 };
assert.equal(X.shipCheck(sh, ['Commercial invoice']).reasons[0].startsWith('Short shipment'), true);
assert.equal(X.shipCheck({ ...sh, consent: true }, ['Commercial invoice']).ok, true);
assert.equal(X.shipCheck({ ...sh, consent: true, inspection: { temp: -16, clean: true } }, ['Commercial invoice']).ok, false);
assert.equal(X.shipCheck({ ...sh, consent: true }, ['Commercial invoice', 'Bill of lading']).ok, false);

// FR-AI-03
const rising = [2.6, 2.8, 3.0, 3.2, 3.4, 3.6].map((v, i) => ({ t: NOW + i * 30 * 6e4, v }));
assert.equal(X.tempTrend(rising, 4), 1);
assert.equal(X.tempTrend(rising.map(p => ({ ...p, v: 2 })), 4), null);

// FR-AI-01
const ai = X.matchStatedTotal({ lines: [{ kg: 36000 }, { kg: 36000 }, { kg: 36000 }], lots: [{ kg: 36000 }, { kg: 36000 }] }, 'PO for 18 tonnes of Black Tiger');
assert.deepEqual(ai.lines.map(l => l.kg), [6000, 6000, 6000]);
assert.deepEqual(ai.lots.map(l => l.kg), [9000, 9000]);
assert.equal(X.matchStatedTotal({ lines: [{ kg: 9000 }, { kg: 9000 }] }, '18 t').missing, undefined);
console.log('All rule checks passed');
