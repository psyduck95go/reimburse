// 規則引擎：日期與工作天、撥款日、電子發票 QR 解讀、單據檢查、預算警示。
// 不碰畫面，方便之後搬到後端。
(function () {
  const R = {};
  const pad = n => String(n).padStart(2, '0');
  R.date = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  R.iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  R.md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  R.addDays = (s, n) => { const d = R.date(s); d.setDate(d.getDate() + n); return R.iso(d); };
  R.isBiz = (s, H) => { const w = R.date(s).getDay(); return w !== 0 && w !== 6 && !H.includes(s); };
  R.bizDays = (from, to, H) => { let n = 0, c = from; while (c < to) { c = R.addDays(c, 1); if (R.isBiz(c, H)) n++; } return n; };
  R.addBiz = (s, n, H) => { let c = s; while (n > 0) { c = R.addDays(c, 1); if (R.isBiz(c, H)) n--; } return c; };
  R.daysBetween = (a, b) => Math.round((R.date(b) - R.date(a)) / 864e5);

  // 下一個撥款日：每月固定日，遇假日提前到前一個工作日
  R.nextBatch = (after, days, H) => {
    let y = +after.slice(0, 4), m = +after.slice(5, 7);
    for (let k = 0; k < 3; k++) {
      for (const d of days) {
        let s = `${y}-${pad(m)}-${pad(d)}`;
        while (!R.isBiz(s, H)) s = R.addDays(s, -1);
        if (s > after) return s;
      }
      m++; if (m > 12) { m = 1; y++; }
    }
    return null;
  };

  // 財政部電子發票左側 QR Code：前 77 碼為固定欄位，之後以冒號分隔品項
  R.parseEInvoice = text => {
    const m = /^([A-Z]{2}\d{8})(\d{3})(\d{2})(\d{2})(\d{4})([0-9A-Fa-f]{8})([0-9A-Fa-f]{8})(\d{8})(\d{8})/.exec(text || '');
    if (!m) return null;
    const out = {
      no: m[1], date: `${+m[2] + 1911}-${m[3]}-${m[4]}`, random: m[5],
      untaxed: parseInt(m[6], 16), amount: parseInt(m[7], 16),
      buyerId: m[8] === '00000000' ? '' : m[8], sellerId: m[9], currency: 'TWD', items: []
    };
    const rest = text.slice(77).split(':');
    if (rest[4] === '1' || rest[4] === '0') for (let i = 5; i + 2 < rest.length && rest[i]; i += 3) out.items.push([rest[i], +rest[i + 1], +rest[i + 2]]);
    return out;
  };

  // 從圖片讀 QR：整張、左半、右半各試一次（電子發票有左右兩個 QR）
  R.readQR = img => {
    if (!window.jsQR) return [];
    const scale = Math.min(3, 1600 / Math.max(img.naturalWidth || img.width, 1));
    const w = Math.round((img.naturalWidth || img.width) * scale), h = Math.round((img.naturalHeight || img.height) * scale);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const found = [];
    for (const [x, cw] of [[0, w], [0, Math.ceil(w / 2)], [Math.floor(w / 2), Math.ceil(w / 2)]]) {
      try {
        const d = g.getImageData(x, 0, cw, h), r = jsQR(d.data, cw, h, { inversionAttempts: 'attemptBoth' });
        if (r && r.data && !found.includes(r.data)) found.push(r.data);
      } catch (e) { return found; }
    }
    return found;
  };

  const nt = n => 'NT$' + Math.round(n).toLocaleString('en-US');
  R.nt = nt;

  // 單據檢查：只提醒，不阻擋
  R.checkReceipt = (f, ctx) => {
    const { SEED, TYPES, claims } = ctx, out = [], t = TYPES[f.type] || TYPES.other;
    const ok = s => out.push({ lv: 'ok', t: s }), warn = s => out.push({ lv: 'warn', t: s });
    const no = (f.no || '').replace(/[\s-]/g, '');
    if (no) {
      const dup = claims.find(c => !c.back && c.receipt && c.receipt.no && c.receipt.no.replace(/[\s-]/g, '') === no);
      dup ? warn(`這張單據號碼已經報過（${dup.who}・${R.md(dup.date)}・${nt(dup.amt)}），請確認不是重複報銷`) : ok('單據號碼沒有重複');
    }
    if (f.region === 'TW' && t.vat) {
      if (!f.buyerId) warn(`沒有打公司統編，無法扣抵進項稅額。下次請告知店家統編 ${SEED.company.taxId}`);
      else if (f.buyerId !== SEED.company.taxId) warn(`買方統編 ${f.buyerId} 不是公司統編 ${SEED.company.taxId}`);
      else ok('買方統編正確');
    }
    if (f.date) {
      const age = R.daysBetween(f.date, SEED.today);
      if (age > SEED.rules.receiptMaxDays) warn(`單據日期是 ${age} 天前，超過 ${SEED.rules.receiptMaxDays} 天，請附上延遲說明`);
      else if (age < 0) warn('單據日期在今天之後，請確認日期');
      else ok('單據日期在期限內');
    }
    if (t.hand) warn('手開收據沒有賣方統編與店章，只能列為一般收據，請店家補蓋店章');
    if (f.type === 'agency') ok('代收轉付收據可報帳，但不能扣抵進項稅額');
    if (t.cats && f.cat && !t.cats.includes(f.cat)) warn(`「${t.name}」通常不會報「${f.cat}」，建議改為「${t.cats[0]}」`);
    if (f.region === 'FX') {
      f.proof ? ok('已附刷卡簽單或換匯水單') : warn('國外單據請附刷卡簽單或換匯水單，證明實際付款的台幣金額');
      if (f.currency === 'TWD') warn('國外單據的幣別仍是台幣，請確認');
    }
    if (f.recognized && f.amount && f.recognized !== f.amount) warn(`金額與單據辨識結果不同（單據 ${f.recognized.toLocaleString('en-US')}），請確認`);
    return out;
  };

  // 預算計算：本月已入帳 + 本月單據（不含退件）；專案費用改扣專案預算
  R.monthOf = s => s.slice(0, 7);
  R.subDate = c => (c.h && c.h[0] ? c.h[0][0] : c.date);  // 送出日：預算以送出的月份計算
  R.centerSpend = (ctx, center, cat, opts = {}) => {
    const { SEED, claims } = ctx, mon = R.monthOf(SEED.today);
    const L = SEED.ledger[center] || {};
    const led = cat ? (L[cat] || 0) : Object.values(L).reduce((a, b) => a + b, 0);
    let done = 0, pending = 0;
    claims.forEach(c => {
      if (c.back || c.project || c.center !== center || R.monthOf(R.subDate(c)) !== mon) return;
      if (cat && c.cat !== cat) return;
      c.step >= 4 ? done += c.amt : pending += c.amt;
    });
    return { booked: led + done, pending, total: led + done + pending };
  };
  R.centerBudget = (SEED, center, cat) => cat ? ((SEED.budgets[center] || {})[cat] || 0) : Object.values(SEED.budgets[center] || {}).reduce((a, b) => a + b, 0);
  R.projectSpend = (ctx, pid) => {
    const p = ctx.SEED.projects.find(x => x.id === pid);
    let done = 0, pending = 0;
    ctx.claims.forEach(c => { if (!c.back && c.project === pid) c.step >= 4 ? done += c.amt : pending += c.amt; });
    return { budget: p.budget, booked: p.booked + done, pending, total: p.booked + done + pending };
  };
  R.monthProgress = today => { const d = R.date(today), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return d.getDate() / last * 100; };

  // 填單時的預算警示：lv = ok｜warn｜over（over 需要填寫原因）
  R.budgetWarnings = (f, ctx) => {
    const { SEED, claims } = ctx, out = [], amt = f.amount || 0;
    if (!amt) return out;
    const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
    if (f.project) {
      const p = SEED.projects.find(x => x.id === f.project), s = R.projectSpend(ctx, f.project), after = s.total + amt;
      out.push(after > p.budget
        ? { lv: 'over', t: `超過專案預算：「${p.name}」送出後累計 ${nt(after)}，預算 ${nt(p.budget)}，超出 ${nt(after - p.budget)}` }
        : { lv: 'ok', t: `專案「${p.name}」送出後已用 ${pct(after, p.budget)}%，還剩 ${nt(p.budget - after)}` });
      return out;
    }
    const mon = R.monthOf(SEED.today);
    const used = claims.filter(c => c.who === SEED.me.name && !c.back && !c.project && R.monthOf(R.subDate(c)) === mon).reduce((a, c) => a + c.amt, 0);
    const q = SEED.rules.personalQuota;
    out.push(used + amt > q
      ? { lv: 'over', t: `超過個人每月額度：送出後本月共 ${nt(used + amt)}，額度 ${nt(q)}，超出 ${nt(used + amt - q)}` }
      : { lv: 'ok', t: `個人額度送出後還剩 ${nt(q - used - amt)}` });
    const center = f.center, budget = R.centerBudget(SEED, center, f.cat);
    if (budget) {
      const s = R.centerSpend(ctx, center, f.cat), after = s.total + amt, rate = pct(after, budget), prog = Math.round(R.monthProgress(SEED.today));
      if (after > budget) out.push({ lv: 'over', t: `超過「${center}・${f.cat}」本月預算：送出後 ${nt(after)}，預算 ${nt(budget)}` });
      else if (rate > prog + SEED.rules.paceTolerance) out.push({ lv: 'warn', t: `支出進度偏快：本月已過 ${prog}%，但「${f.cat}」預算已用 ${rate}%` });
      else out.push({ lv: 'ok', t: `「${center}・${f.cat}」預算已用 ${rate}%，本月已過 ${prog}%` });
      const ly = (SEED.lastYear[center] || {})[f.cat];
      if (ly) {
        const diff = Math.round((after / ly - 1) * 100);
        if (diff > SEED.rules.historyTolerance) out.push({ lv: 'warn', t: `比去年同期高：「${f.cat}」本月累計 ${nt(after)}，去年 12 月全月 ${nt(ly)}（+${diff}%）` });
      }
    } else if (f.cat) {
      out.push({ lv: 'warn', t: `「${center}」沒有編列「${f.cat}」預算，請確認成本中心或改歸屬專案` });
    }
    return out;
  };

  window.RULES = R;
})();
