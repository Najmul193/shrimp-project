// Business rules. Shared by the browser and the Node tests. BR-xx and FR-xx refer to the BRD.
(function (root) {
  const R = {
    STD_YIELD_HLSO: 0.65,       // ADM-07 default; per-form yields live in settings
    RECEIVE_TEMP_OK: 4,         // BR-13
    RECEIVE_TEMP_REJECT: 7,     // BR-13
    WEIGHT_TOLERANCE_PCT: 2,    // BR-14
    ROOM_WARN_PCT: 85,          // BR-27
    SHIP_TOLERANCE_PCT: 5,      // BR-04
    YIELD_VARIANCE_PP: 2,       // BR-38
    GLAZE_TOLERANCE_PP: 1,      // BR-22
    CONTAINER_MAX_C: -18,       // BR-45
    RISK_DAYS: 14,              // RPT-01: lots due in the next 14 days
    MAX_STOCK_AGE_DAYS: 180,    // BR-08
  };
  const RANK = { 'Department Head': 1, 'Director': 2, 'Managing Director': 3 };
  const DAY = 864e5;

  // BR-13, BR-14, BR-16, BR-17: receiving decision for one raw-material lot.
  function receivingDecision(lot) {
    const flags = [];
    const variancePct = lot.collectionKg > 0 ? ((lot.collectionKg - lot.factoryKg) / lot.collectionKg) * 100 : 0;
    if (variancePct > R.WEIGHT_TOLERANCE_PCT) flags.push(`Short weight ${variancePct.toFixed(1)}%`);
    if (!lot.farm || !lot.catchDate) flags.push('Trace incomplete: farm or catch date missing');
    let status;
    if (lot.tempC > R.RECEIVE_TEMP_REJECT) status = 'Rejected';
    else if (lot.sensory === 'Fail') status = 'Rejected';
    else if (lot.lab === 'Fail') status = 'Rejected';
    else if (lot.tempC > R.RECEIVE_TEMP_OK) status = 'QC Manager Review';
    else if (lot.lab === 'Pending') status = 'Quarantine';
    else status = 'Accepted';
    if (lot.tempC > R.RECEIVE_TEMP_REJECT) flags.push(`Temperature ${lot.tempC}°C above ${R.RECEIVE_TEMP_REJECT}°C`);
    if (lot.sensory === 'Fail') flags.push('Freshness check failed' + (lot.sensoryNotes ? `: ${lot.sensoryNotes}` : ''));
    if (lot.lab === 'Fail') flags.push('Antibiotic residue detected');
    const payableKg = status === 'Rejected' ? 0 : lot.factoryKg; // BR-15: pay on factory weight; BR-18: none if rejected
    return { status, flags, variancePct: Math.round(variancePct * 10) / 10, payableKg };
  }

  // BR-25, BR-26: room temperature status.
  function roomTempStatus(room, tempC) {
    if (tempC > room.critical) return 'Critical';
    if (tempC > room.warning) return 'Warning';
    return 'Normal';
  }

  // BR-27
  function roomOccupancyStatus(room) {
    const pct = (room.usedKg / room.capacityKg) * 100;
    if (pct >= 100) return 'Full';
    if (pct >= R.ROOM_WARN_PCT) return 'Nearly Full';
    return 'Available';
  }

  // SAL-13, BR-07, BR-08: does a free stock item match an order line?
  function stockMatches(s, l, todayMs) {
    if (s.grade !== l.grade || s.form !== l.form) return false;
    if (l.freezing && s.freezing && s.freezing !== l.freezing) return false;
    if (s.brand && s.brand !== l.buyerId) return false;                  // BR-07: branded stock only for that buyer
    if (s.producedOn && todayMs && (todayMs - new Date(s.producedOn)) / DAY > R.MAX_STOCK_AGE_DAYS) return false; // BR-08
    return true;
  }

  // BP-02: allocate free finished stock to each order line, then convert the shortfall to raw material.
  function stockCheck(lines, freeStock, yieldPct = 65, todayMs = 0) {
    const left = freeStock.map(s => ({ ...s }));
    return lines.map(l => {
      let need = l.kg; const takes = [];
      for (const s of left) {
        if (need <= 0) break;
        if (!stockMatches(s, l, todayMs) || s.kg <= 0) continue;
        const k = Math.min(s.kg, need); s.kg -= k; need -= k; takes.push({ id: s.id, kg: k });
      }
      const allocatedKg = l.kg - need;
      return { ...l, allocatedKg, shortfallKg: need, rawNeededKg: Math.round(need / (yieldPct / 100)), takes };
    });
  }

  // BR-30: who approves a requisition of this value.
  function approvalLevel(value, lim) {
    if (value <= lim.reqHead) return 'Department Head';
    if (value <= lim.reqDirector) return 'Director';
    return 'Managing Director';
  }
  const canApprove = (rank, level) => rank >= (RANK[level] || 9);

  // BR-02, BR-03: price exceptions on a buyer order.
  function priceApproval(lines, priceList, form, valueUsd, lim) {
    let level = null; const reasons = [];
    const up = l => { if (!level || RANK[l] > RANK[level]) level = l; };
    for (const l of lines) {
      const floor = priceList[`${form} ${l.grade}`];
      if (!floor || l.priceUsd == null) continue;
      const below = (floor - l.priceUsd) / floor * 100;
      if (below > 0) {
        reasons.push(`${l.grade} at USD ${l.priceUsd} is ${below.toFixed(1)}% below the floor of USD ${floor}`);
        up(below > lim.priceDirectorPct ? 'Managing Director' : 'Director');
      }
    }
    if (valueUsd > lim.orderMdUsd) { reasons.push(`Order value above USD ${lim.orderMdUsd.toLocaleString('en-US')}`); up('Managing Director'); }
    return { level, reasons };
  }

  // BR-01, BR-05: buyer status and credit on confirmation.
  function creditCheck(buyer, balanceUsd, maxOverdueDays, newValueUsd) {
    if (buyer.status !== 'Active') return { ok: false, hold: false, reasons: ['Buyer is not Active'] };
    const reasons = [];
    if (maxOverdueDays > 30) reasons.push(`Balance overdue ${maxOverdueDays} days (limit 30)`);
    if (balanceUsd + newValueUsd > buyer.creditLimit) reasons.push(`Credit limit USD ${buyer.creditLimit.toLocaleString('en-US')} exceeded`);
    return { ok: !reasons.length, hold: reasons.length > 0, reasons };
  }

  // BR-10: vendor booking approval.
  function bookingApproval(priceBdt, bandBdt, kg, lim) {
    const value = priceBdt * kg, pct = bandBdt ? (priceBdt - bandBdt) / bandBdt * 100 : 0, reasons = [];
    let level = null;
    if (pct > lim.bookBandPct) { reasons.push(`${pct.toFixed(1)}% above today's price band`); level = 'Director'; }
    if (value > lim.bookDirector) { reasons.push(`Value BDT ${Math.round(value).toLocaleString('en-US')}`); level = 'Director'; }
    if (value > lim.bookMd) level = 'Managing Director';
    return { level, reasons, value, pct: Math.round(pct * 10) / 10 };
  }

  // BR-11
  const overBooked = (rawKg, bookedKg, kg) => bookedKg + kg > rawKg * 1.05;

  // BR-24: vendor status from rejections since the last review. Only ever makes the status stricter.
  const VSTRICT = ['Approved', 'On Watch', 'Suspended', 'Blacklisted'];
  function vendorStatusAfter(current, lots, nowMs, sinceMs = 0) {
    const recent = days => lots.filter(l => l.status === 'Rejected' || l.status === 'Returned').filter(l => l.receivedAt > sinceMs && nowMs - l.receivedAt <= days * DAY);
    let s = 'Approved';
    if (recent(30).length >= 2) s = 'On Watch';
    if (recent(90).length >= 3 || lots.some(l => l.lab === 'Fail' && l.receivedAt > sinceMs && nowMs - l.receivedAt <= 90 * DAY)) s = 'Suspended';
    return VSTRICT.indexOf(s) > VSTRICT.indexOf(current) ? s : current;
  }

  // BR-38: yield against standard.
  function yieldResult(inKg, outKg, stdPct) {
    const pct = inKg ? Math.round(outKg / inKg * 1000) / 10 : 0;
    const variancePp = Math.round((pct - stdPct) * 10) / 10;
    return { pct, variancePp, needsReason: variancePp < -R.YIELD_VARIANCE_PP };
  }

  // BR-22
  const glazeOk = (glazePct, specPct) => Math.abs(glazePct - specPct) <= R.GLAZE_TOLERANCE_PP;

  // BR-23: cartons below declared net weight.
  const cartonFailures = (declaredKg, actuals) => actuals.filter(a => a < declaredKg);

  // WH-02, WH-03, BR-19, BR-27: suggest a room of the right type with space; null when none.
  function pickRoom(rooms, type, kg) {
    const ok = rooms.filter(r => !r.inactive && !r.hold && r.type === type && r.usedKg + kg <= r.capacityKg);
    ok.sort((a, b) => (a.usedKg + kg) / a.capacityKg - (b.usedKg + kg) / b.capacityKg);
    return ok[0] || null;
  }

  // BR-17, BR-29: issue Accepted raw material, oldest first.
  function fefoIssue(lots, grade, kg) {
    const avail = lots.filter(l => l.status === 'Accepted' && !l.hold && l.grade === grade && l.remainingKg > 0)
      .sort((a, b) => a.receivedAt - b.receivedAt);
    const issues = []; let need = kg;
    for (const l of avail) { if (need <= 0) break; const k = Math.min(l.remainingKg, need); issues.push({ lotId: l.id, kg: k }); need -= k; }
    return { issues, shortKg: Math.max(0, Math.round(need)) };
  }

  // SAL-12: is an order on track?
  function orderRisk(order, todayIso) {
    if (['On Hold', 'Declined', 'Cancelled'].includes(order.status)) return { level: 'On Hold', reason: order.status };
    if (['Completed', 'Shipped'].includes(order.status)) return { level: 'On Track', reason: '' };
    const t = new Date(todayIso);
    for (const lot of order.lots || []) {
      if (lot.shippedKg >= lot.kg * (1 - R.SHIP_TOLERANCE_PCT / 100)) continue;
      const days = Math.round((new Date(lot.shipBy) - t) / DAY);
      if (days < 0) return { level: 'Late', reason: `Lot ${lot.no} was due ${-days} day${days === -1 ? '' : 's'} ago` };
      if (days <= R.RISK_DAYS && order.status !== 'Ready to Ship') return { level: 'At Risk', reason: `Lot ${lot.no} due in ${days} days, status ${order.status}` };
    }
    return { level: 'On Track', reason: '' };
  }

  // BR-45, BR-46, BR-47: can this shipment be dispatched?
  function shipCheck(sh, docNames) {
    const reasons = [];
    if (!sh.inspection || sh.inspection.temp > R.CONTAINER_MAX_C || !sh.inspection.clean) reasons.push(`Container not inspected at ${R.CONTAINER_MAX_C} °C or colder`);
    const missing = docNames.filter(d => !(sh.docs || {})[d]);
    if (missing.length) reasons.push('Documents missing: ' + missing.join(', '));
    if (!sh.stuffedKg) reasons.push('No cartons stuffed');
    else if (sh.stuffedKg < sh.plannedKg * (1 - R.SHIP_TOLERANCE_PCT / 100) && !sh.consent) reasons.push('Short shipment needs the buyer\'s written consent');
    return { ok: !reasons.length, reasons };
  }

  // FR-AI-03: hours until a rising temperature trend crosses the warning limit (null if not within 6 h).
  function tempTrend(readings, warning) {
    const r = (readings || []).slice(-6);
    if (r.length < 4) return null;
    const xs = r.map(p => p.t / 36e5), ys = r.map(p => p.v);
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    const last = ys[ys.length - 1];
    if (!(slope > 0) || last > warning) return null;
    const hours = (warning - last) / slope;
    return hours <= 6 ? Math.round(hours * 10) / 10 : null;
  }

  // FR-AI-01: AI drafts can misread quantities; scale lines and lots to the total tonnage the email states.
  function matchStatedTotal(data, email) {
    const t = parseFloat((String(email).match(/(\d+(?:\.\d+)?)\s*(?:tonnes|tons|mt|t)\b/i) || [])[1]);
    if (!t) return data;
    const want = t * 1000;
    for (const key of ['lines', 'lots']) {
      const arr = data[key] || [], sum = arr.reduce((a, l) => a + (Number(l.kg) || 0), 0);
      if (sum && Math.abs(sum - want) / want > 0.01) {
        arr.forEach(l => { l.kg = Math.round((Number(l.kg) || 0) * want / sum); });
        (data.missing = data.missing || []).push(`Check ${key === 'lines' ? 'grade' : 'lot'} quantities: AI total ${sum} kg corrected to ${want} kg stated in the email`);
      }
    }
    return data;
  }

  const api = { R, RANK, receivingDecision, roomTempStatus, roomOccupancyStatus, stockMatches, stockCheck, approvalLevel, canApprove,
    priceApproval, creditCheck, bookingApproval, overBooked, vendorStatusAfter, yieldResult, glazeOk, cartonFailures, pickRoom,
    fefoIssue, orderRisk, shipCheck, tempTrend, matchStatedTotal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof window !== 'undefined' ? window : globalThis);
