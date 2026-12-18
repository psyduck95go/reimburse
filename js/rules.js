// 規則引擎：日期與工作天、撥款日、統一發票文字辨識、單據檢查、預算警示。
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

  // 統一發票的文字辨識：只讀紙上的文字，不掃 QR Code。適用電子發票證明聯、二聯式與三聯式統一發票。
  // 從辨識出的文字判斷發票類型，找出發票號碼（兩碼英文＋8 碼數字）、開立日期、期別、統編（8 碼數字）與總計。
  // 手寫的二聯式、三聯式發票，手寫欄位（日期、品名、金額）不一定辨識得到，找不到的欄位留空讓使用者填。
  R.parseInvoiceText = (text, taxId) => {
    // 常見誤讀：手寫或細體的 1 被讀成 ]、l、I，年份 2026 被讀成 2926
    const s = (text || '').replace(/[|｜]/g, ' ').replace(/[\][lI!](?=\s*,\s*\d{3})/g, '1'), q = s.replace(/\s+/g, '');  // q：去掉空白，用來比對中文關鍵字
    const kind = /二[聯購聊縣]?式|二聯/.test(q) ? 'dup' : /三[聯購聊縣]?式|三聯/.test(q) ? 'tri' : /電子發票|證明聯/.test(q) ? 'einv' : '';
    const no = /\b([A-Z]{2})\s*[-–—]?\s*(\d{8})(?!\d)/.exec(s);
    const pad = n => String(n).padStart(2, '0');
    let date = '';
    const d1 = /(2\d{3})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s), d2 = /(?:^|\D)(1\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s), d3 = /(1\d{2})年(\d{1,2})月(\d{1,2})日/.exec(q);
    if (d1) date = `20${d1[1].slice(2)}-${pad(d1[2])}-${pad(d1[3])}`;
    else if (d2 || d3) { const d = d2 || d3; date = `${+d[1] + 1911}-${pad(d[2])}-${pad(d[3])}`; }
    const per = /(1\d{2})年(\d{1,2})[、,，\-~～至](\d{1,2})月/.exec(q);  // 期別，例如「115 年 11、12 月份」
    const period = per ? `${+per[1] + 1911}-${pad(per[2])}-${pad(per[3])}` : '';
    const rest = no ? s.replace(no[0], ' ') : s;
    const ids = (rest.match(/(?<!\d)\d{8}(?!\d)/g) || []).filter((v, i, a) => a.indexOf(v) === i);
    const star = /[*＊]\s*(\d{8})\s*[*＊]/.exec(rest);  // 統一發票專用章上的統編，通常印成「* 12345678 *」
    const sellerId = (star && star[1] !== taxId ? star[1] : '') || ids.find(v => v !== taxId) || '', buyerId = ids.includes(taxId) ? taxId : '';
    const tot = /(?:總計|合計|總額)\D{0,8}?(\d{1,3}(?:,\d{3})+|\d+)/.exec(q) || /NT\S?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)/i.exec(s);
    if (!kind && !no && !sellerId) return null;
    return { kind, no: no ? no[1] + no[2] : '', date, period, sellerId, buyerId, amount: tot ? +tot[1].replace(/,/g, '') : '', stub: /存根|根聯|第一聯/.test(q), currency: 'TWD' };
  };

  // 文字辨識（OCR）：用 Tesseract.js 在瀏覽器內辨識，圖片不會送到任何伺服器。程式庫第一次使用時才從 CDN 載入。
  const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  let tessLoad = null;
  const loadTess = () => tessLoad || (tessLoad = new Promise((ok, no) => {
    if (window.Tesseract) return ok();
    const sc = document.createElement('script'); sc.src = TESS; sc.onload = ok; sc.onerror = () => { tessLoad = null; no(new Error('load')); }; document.head.appendChild(sc);
  }));
  // 辨識兩次再合併：一次轉成黑白（印章上的統編較準），一次用原圖（較能讀到「存根聯」等淺色字）。
  R.ocr = async img => {
    await loadTess();
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height, k = Math.min(3, 2400 / Math.max(w0, 1));
    const draw = bw => {
      const cv = document.createElement('canvas'); cv.width = Math.round(w0 * k); cv.height = Math.round(h0 * k);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
      const d = g.getImageData(0, 0, cv.width, cv.height); // 本機檔案開啟時圖片無法讀取，這裡會丟出錯誤，交給呼叫端改用範例資料
      if (bw) { const a = d.data; for (let i = 0; i < a.length; i += 4) { const v = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2] < 170 ? 0 : 255; a[i] = a[i + 1] = a[i + 2] = v; } g.putImageData(d, 0, 0); }
      return cv;
    };
    const bw = draw(true), plain = draw(false);
    const w = await window.Tesseract.createWorker('chi_tra+eng');
    try { return (await w.recognize(bw)).data.text + '\n' + (await w.recognize(plain)).data.text; } finally { w.terminate(); }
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
      if (f.buyerOk) ok(`已確認單據上的買方統編是公司統編 ${SEED.company.taxId}`);
      else warn(`請確認單據上有打公司統編 ${SEED.company.taxId}，並勾選確認（沒打統編無法扣抵進項稅額）`);
    }
    if (f.date) {
      const age = R.daysBetween(f.date, SEED.today);
      if (age > SEED.rules.receiptMaxDays) warn(`單據日期是 ${age} 天前，超過 ${SEED.rules.receiptMaxDays} 天，請附上延遲說明`);
      else if (age < 0) warn('單據日期在今天之後，請確認日期');
      else ok('單據日期在期限內');
    }
    if (t.dup) {
      ok('二聯式發票可以報帳，但不能扣抵進項稅額（要扣抵時，請店家改開三聯式並打公司統編）');
      f.sellerId ? ok(`賣方統編 ${f.sellerId}（統一發票專用章）`) : warn('請確認有蓋店家的「統一發票專用章」，並填入章上的賣方統編');
      if (!no) warn('請填寫發票號碼（左上角兩碼英文加 8 碼數字），系統才能檢查是否重複報銷');
    }
    if (f.stub) warn('這張看起來是第一聯「存根聯」（店家留存）。報銷請附第二聯「收執聯」');
    if (f.period && f.date) {
      const [y, m1, m2] = f.period.split('-'), [dy, dm] = f.date.split('-');
      if (dy !== y || (dm !== m1 && dm !== m2)) warn(`開立日期不在發票印的期別（${+y - 1911} 年 ${+m1}、${+m2} 月）內，請確認日期`);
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
