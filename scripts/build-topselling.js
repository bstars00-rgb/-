// ════════════════════════════════════════════════════════════════
// OhMyHotel — Public Weekly Top-Selling Hotel Rankings Platform
// 고객사 공개용: 민감정보(매출/마진/채널/TTV) 전부 제외
// 표시: 국가별 호텔 순위 + 전주 대비 변동 + 도시
// 데이터 기준: 부킹데이트(Booking Date) 기준 1주(토~금)
//
// 사용: node build.js [YYYY-MM-DD(토요일)]
// 출력: topselling-platform/index.html (자체 완결형, 데이터 임베드)
// ════════════════════════════════════════════════════════════════

// 월간 리뷰가 대용량 체크아웃 xlsx(32MB×2)를 읽으므로 힙을 넉넉히 확보.
// 플래그 없이 호출돼도 자동으로 --max-old-space-size를 붙여 재실행.
if (!process.env.__TS_MEM) {
  const cp = require('child_process');
  const r = cp.spawnSync(process.execPath, ['--max-old-space-size=4096', __filename, ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, __TS_MEM: '1' } });
  process.exit(r.status === null ? 1 : r.status);
}

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const XLSX = require('xlsx');

const ROOT = path.join(__dirname, '..');
const PROCESSED = path.join(ROOT, 'processed');
const RAW_BD = path.join(ROOT, '2. RawData_By Booking Date');
const RAW_CO = path.join(ROOT, '1. RawData_By Check Out', '2. 2026 Data');
const OUT_DIR = path.join(ROOT, 'topselling-platform');
// 프로모션 데이터 폴더 (매주 월요일 국가별 xlsx 수신) — 후보 경로 자동 탐색
const PROMO_CANDIDATES = [
  path.join(ROOT, 'Promotion Data'),
  path.join(ROOT, '..', 'AI CRM_Claude', 'Promotion Data'),
  path.join(ROOT, '..', 'Promotion Data'),
];

// 프로모션 이름(한국어 데이터값) → 영어 규칙 기반 변환 (EN/ZH 뷰에서 사용, 원문은 KO 뷰용으로 보존)
function trPromoName(s) {
  if (!s) return s;
  let t = String(s);
  const R = [
    [/여름\s*기획전/g, 'Summer Sale'], [/가정의\s*달\s*기획전/g, 'Family Month Sale'],
    [/썸머픽|썸머\s*픽/g, 'Summer Pick'], [/썸머\s*프로모션|썸머프로모션|썸머\s*프로모/g, 'Summer Promotion'], [/썸머/g, 'Summer'],
    [/오픈\s*기념/g, 'Opening'], [/(\d+)\s*년\s*하반기\s*할인\s*행사/g, "20$1 H2 Sale"], [/(\d+)\s*년\s*하반기/g, "20$1 H2"], [/기획전/g, 'Sale'],
    [/(\d+)\s*박\s*이상\s*연박\s*시/g, '$1+ Nights'], [/(\d+)\s*[~-]\s*(\d+)\s*연박/g, '$1-$2 Night Stay'],
    [/(\d+)\s*연박/g, '$1-Night Stay'], [/(\d+)\s*박\s*이상/g, '$1+ Nights'], [/(\d+)\s*박/g, '$1-Night'],
    [/연박\s*불가|연박불가/g, 'No Multi-night'], [/단박/g, '1-Night'], [/연박/g, 'Multi-night'],
    [/얼리버드|얼리\s*버드|미리\s*예약|미리예약/g, 'Early Bird'], [/얼리/g, 'Early Bird'],
    [/라스트\s*미닛|라스트미닛|라스트마닛|라스트\s*마닛|라스트/g, 'Last Minute'],
    [/(\d+)\s*일\s*전/g, '$1d advance'], [/(\d+)\s*일전/g, '$1d advance'], [/(\d+)\s*일/g, '$1d'],
    [/주중\s*벙커|주중벙커/g, 'Weekday'], [/위크데이/g, 'Weekday'], [/주중/g, 'Weekday'], [/주말/g, 'Weekend'],
    [/상시\s*할인|상시할인/g, 'Standard Discount'], [/상시\s*특가|상시특가/g, 'Standard Deal'], [/상시\s*조식/g, 'Standard Breakfast'], [/상시/g, 'Standard'],
    [/웰컴\s*조식\s*패키지/g, 'Welcome Breakfast Package'], [/조식/g, 'Breakfast'], [/패키지/g, 'Package'], [/웰컴/g, 'Welcome'], [/커피/g, 'Coffee'],
    [/오마이\s*멤버할인|오마이\s*멤버\s*할인/g, 'OhMy Member'], [/오마이\s*데이/g, 'OhMy Day'], [/오마이\s*위캔/g, 'OhMy Weekend'],
    [/멤버\s*기본/g, 'Member Base'], [/멤버\s*할인|멤버할인/g, 'Member Discount'], [/멤버/g, 'Member'],
    [/당일\s*특가|당일특가/g, 'Same-day Deal'], [/당일\s*할인/g, 'Same-day Discount'], [/당일/g, 'Same-day'], [/당월/g, 'This-month'],
    [/환불\s*불가|환불불가/g, 'Non-refundable'],
    [/한정\s*특가|한정특가/g, 'Limited Deal'], [/한정/g, 'Limited'], [/특가/g, 'Deal'], [/할인\s*행사|할인행사/g, 'Sale'], [/할인/g, 'Discount'],
    [/스페셜/g, 'Special'], [/베이직/g, 'Basic'], [/2인/g, '2pax'], [/예약|예역/g, 'booking'],
    [/(\d+)\s*년\s*(\d+)\s*월/g, "20$1-$2"], [/(\d+)\s*월\s*[~-]\s*(\d+)\s*월/g, '$1-$2(month)'], [/(\d+)\s*월/g, '$1(month)'],
    [/지금\s*예약이\s*가장\s*저렴|지금\s*booking이\s*가장\s*저렴/g, 'Book now for best price'],
    [/룸온리/g, 'Room only'], [/토\s*,\s*일/g, 'Sat-Sun'], [/프로모션/g, 'Promotion'], [/이상/g, '+'],
    [/\s*시(?=$|\s|\))/g, ''],
  ];
  for (const [re, rep] of R) t = t.replace(re, rep);
  return t.replace(/\s{2,}/g, ' ').replace(/\s+([%\]!,)])/g, '$1').replace(/\[\s*/g, '[').trim();
}

// 최신 프로모션에서 국가별 xlsx → 호텔 단위 집계 (민감정보 PIC/내부마커 제외)
// 파일이 폴더에 직접 있으면 사용, 없으면 최신 날짜별 하위 폴더 선택
function loadPromotions(codesWanted) {
  const dir = PROMO_CANDIDATES.find(p => fs.existsSync(p));
  if (!dir) { console.log('  (no Promotion Data folder found)'); return { byCountry: {}, badge: {}, folder: null }; }
  let srcDir = dir;
  let promoFiles = fs.readdirSync(dir).filter(f => /_promotion_result\.xlsx$/i.test(f) && !f.startsWith('~'));
  if (!promoFiles.length) {
    // 하위 날짜 폴더 중 최신 선택
    const subs = fs.readdirSync(dir).map(n => ({ n, p: path.join(dir, n) }))
      .filter(x => { try { return fs.statSync(x.p).isDirectory(); } catch (e) { return false; } });
    if (!subs.length) return { byCountry: {}, badge: {}, folder: null };
    subs.sort((a, b) => fs.statSync(b.p).mtimeMs - fs.statSync(a.p).mtimeMs);
    srcDir = subs[0].p;
    promoFiles = fs.readdirSync(srcDir).filter(f => /_promotion_result\.xlsx$/i.test(f) && !f.startsWith('~'));
  }

  // 존재하는 모든 {CC}_promotion_result.xlsx 자동 탐색 (TH 등 추가 시 자동 반영)
  const byCountry = {}; const badge = {};
  for (const file of promoFiles) {
    const cc = file.split('_')[0].toUpperCase();
    const country = PROMO_CC[cc];
    if (!country) { console.log(`  (skip unknown promo code: ${cc})`); continue; }
    const fp = path.join(srcDir, file);
    if (!fs.existsSync(fp)) continue;
    let rows;
    try {
      const wb = XLSX.readFile(fp);
      const ws = wb.Sheets['Total'] || wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
    } catch (e) { continue; }

    const byHotel = {};
    for (const r of rows) {
      if (String(r['OpenSales']).toUpperCase() !== 'TRUE') continue;
      const code = String(r['Hotel Code'] || '').trim();
      const legacyCode = String(r['Legacy Code'] || '').trim();
      const name = String(r['Hotel Name'] || '').trim();
      if (!code || !name) continue;
      const city = String(r['Region Name'] || r['Region Group'] || '—').trim();
      const promoName = String(r['planPromotionName'] || '').trim();
      const val = String(r['appliedValue'] || '').trim();
      const pctMatch = val.match(/([\d.]+)\s*%/);
      const pct = pctMatch ? parseFloat(pctMatch[1]) : null;
      const room = String(r['vendorRoomTypeNameEn'] || '').trim();
      const roomCode = String(r['Room Type Code'] || '').trim();
      const ratePlan = String(r['Rate Plan Code'] || '').trim();
      const ciFrom = String(r['checkInFromDate'] || '').slice(0, 10);
      const ciTo = String(r['checkInToDate'] || '').slice(0, 10);

      if (!byHotel[code]) byHotel[code] = { code, legacyCode, hotel: name, city, maxPct: 0, hasFixed: false, promoNames: new Set(), rooms: new Set(), ciFrom: null, ciTo: null, deals: [] };
      const h = byHotel[code];
      if (legacyCode && !h.legacyCode) h.legacyCode = legacyCode;
      if (pct != null) h.maxPct = Math.max(h.maxPct, pct); else if (val) h.hasFixed = true;
      if (promoName) h.promoNames.add(promoName);
      if (room) h.rooms.add(room);
      if (ciFrom && (!h.ciFrom || ciFrom < h.ciFrom)) h.ciFrom = ciFrom;
      if (ciTo && (!h.ciTo || ciTo > h.ciTo)) h.ciTo = ciTo;
      // 상세 딜 (호텔당 최대 40개, 프로모션명+값+룸타입코드+레이트플랜 기준 dedupe — 룸/레이트별 코드 정확히 표시)
      const key = promoName + '|' + val + '|' + roomCode + '|' + ratePlan;
      if (h.deals.length < 40 && !h.deals.some(d => d._k === key)) {
        h.deals.push({ _k: key, name: promoName, value: val, pct, room, roomCode, ratePlan, ciFrom, ciTo });
      }
    }

    const list = Object.values(byHotel).map(h => ({
      code: h.code, legacyCode: h.legacyCode || '', hotel: h.hotel, city: h.city,
      maxPct: h.maxPct ? +h.maxPct.toFixed(0) : null,
      hasFixed: h.hasFixed,
      promoCount: h.promoNames.size,
      roomCount: h.rooms.size,
      ciFrom: h.ciFrom, ciTo: h.ciTo,
      deals: h.deals.map(d => ({ name: d.name, nameEn: trPromoName(d.name), value: d.value, room: d.room, roomCode: d.roomCode || '', ratePlan: d.ratePlan || '', ciFrom: d.ciFrom, ciTo: d.ciTo })),
    })).sort((a, b) => (b.maxPct || 0) - (a.maxPct || 0) || b.promoCount - a.promoCount);

    byCountry[country] = list;
    // 배지 맵 (호텔코드 → 최대 할인율) — 랭킹 교차표시용
    list.forEach(h => { if (h.maxPct != null) badge[h.code] = h.maxPct; });
    console.log(`  Promo ${cc}: ${list.length} hotels`);
  }
  // 라벨 = 프로모 파일 중 '최신 mtime' 기준 (일부만 갱신돼도 최신 갱신일 표시). 구: promoFiles[0] mtime → 오래된 파일이 라벨을 고정하던 버그 수정.
  const latestMtime = promoFiles.length ? Math.max(...promoFiles.map(f => fs.statSync(path.join(srcDir, f)).mtimeMs)) : fs.statSync(srcDir).mtimeMs;
  const folderLabel = (srcDir === dir) ? (new Date(latestMtime)).toISOString().slice(0, 10) : path.basename(srcDir);
  return { byCountry, badge, folder: folderLabel };
}

// 호텔명 → { code, chain } 맵 (raw xlsx의 'Hotel Code' / 'Chain Brand' 컬럼)
// 이번주 + 전주 raw 파일을 읽어 두 주에 등장하는 호텔을 모두 커버
function loadHotelMeta(ranges) {
  const map = {};
  if (!fs.existsSync(RAW_BD)) return map;
  const files = fs.readdirSync(RAW_BD).filter(f => /\.xlsx?$/i.test(f) && !f.startsWith('~'));
  const targets = [];
  ranges.forEach(([s, e]) => {
    const wf = files.find(f => f.includes(`from ${s} to ${e}`));
    if (wf && !targets.includes(wf)) targets.push(wf);
  });
  const scan = targets.length ? targets : files;
  for (const f of scan) {
    try {
      const wb = XLSX.readFile(path.join(RAW_BD, f));
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      rows.forEach(r => {
        const name = String(r['Hotel Name'] || '').trim();
        if (!name) return;
        if (!map[name]) map[name] = { code: '', chain: '' };
        const code = String(r['Hotel Code'] || '').trim();
        const chain = String(r['Chain Brand'] || '').trim();
        if (code && !map[name].code) map[name].code = code;
        if (chain && !map[name].chain) map[name].chain = chain;
      });
    } catch (e) { /* skip unreadable */ }
  }
  return map;
}
// 코드 폴백 — raw xlsx에 'Hotel Code'가 없는 신규/이름변경 호텔을 위해,
// Ellis 부킹 스토어(output/ellis-records.json)의 hotelName→hotelCode 로 보충한다.
// 정확(소문자) 매칭 후, 실패 시 접두 매칭("…Hoi An" ↔ "…Hoi An Danang")으로 커버.
const STORE_CODE = (function () {
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  const exact = {}; const freq = {}; // norm -> {code: count}
  try {
    const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'ellis-records.json'), 'utf8'));
    const list = Array.isArray(recs) ? recs : (recs.list || recs.records || []);
    for (const r of list) {
      const n = norm(r.hotelName); const code = String(r.hotelCode || '').trim();
      if (!n || !code) continue;
      (freq[n] = freq[n] || {})[code] = (freq[n][code] || 0) + 1;
    }
    for (const n of Object.keys(freq)) {
      exact[n] = Object.entries(freq[n]).sort((a, b) => b[1] - a[1])[0][0]; // 최빈 코드
    }
  } catch (e) { /* 캐시 없으면 폴백 비활성 */ }
  const entries = Object.keys(exact).map(n => [n, exact[n]]);
  return {
    lookup(name) {
      const q = norm(name);
      if (!q) return '';
      if (exact[q]) return exact[q];
      // 접두 매칭: 저장명이 질의로 시작하거나 그 반대 (가장 긴 일치 우선)
      let best = '', bestLen = 0;
      for (const [n, code] of entries) {
        if (q.length >= 8 && (n.startsWith(q) || q.startsWith(n))) {
          const l = Math.min(n.length, q.length);
          if (l > bestLen) { bestLen = l; best = code; }
        }
      }
      return best;
    }
  };
})();

// 부킹일 → 주(週) 키 (그 주의 토요일). 지수/트렌드 버킷용
function weekKeyOf(d) {
  const off = (d.getDay() + 1) % 7;
  const sat = new Date(d); sat.setDate(d.getDate() - off);
  return `${sat.getFullYear()}-${String(sat.getMonth()+1).padStart(2,'0')}-${String(sat.getDate()).padStart(2,'0')}`;
}

// 국가별 노출 개수
const COUNTRY_LIMITS = { Japan: 100, Korea: 50, Vietnam: 50, Thailand: 50, 'Hong Kong': 50 };
const COUNTRY_META = {
  Japan:      { en: 'Japan',     ko: '일본',   zh: '日本',   vi: 'Nhật Bản',  flag: '🇯🇵' },
  Korea:      { en: 'Korea',     ko: '한국',   zh: '韩国',   vi: 'Hàn Quốc',  flag: '🇰🇷' },
  Vietnam:    { en: 'Vietnam',   ko: '베트남', zh: '越南',   vi: 'Việt Nam',  flag: '🇻🇳' },
  'Hong Kong':{ en: 'Hong Kong', ko: '홍콩',   zh: '香港',   vi: 'Hồng Kông', flag: '🇭🇰' },
  Taiwan:     { en: 'Taiwan',    ko: '대만',   zh: '台湾',   vi: 'Đài Loan',  flag: '🇹🇼' },
  Thailand:   { en: 'Thailand',  ko: '태국',   zh: '泰国',   vi: 'Thái Lan',  flag: '🇹🇭' },
  Malaysia:   { en: 'Malaysia',  ko: '말레이시아', zh: '马来西亚', vi: 'Malaysia',  flag: '🇲🇾' },
  Singapore:  { en: 'Singapore', ko: '싱가포르', zh: '新加坡', vi: 'Singapore', flag: '🇸🇬' },
};
// 프로모션 파일 코드 → 국가명
const PROMO_CC = { JP: 'Japan', KR: 'Korea', VN: 'Vietnam', HK: 'Hong Kong', TW: 'Taiwan', TH: 'Thailand' };

// 추천 호텔(Preferred) 수동 추가 목록 — preferred-hotels.json (국가별)
const PREFERRED_EXTRA = (function () {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'preferred-hotels.json'), 'utf8')); }
  catch (e) { return {}; }
})();

// 룸코드 매핑 — 하드블록엔 룸타입명만 있어 코드가 없다. Ellis 실적 캐시(output/ellis-records.json)에서
// hotelCode + roomTypeName → roomTypeCode 를 만들어 추천 호텔 탭에 룸코드를 채운다. 미매칭이면 공란.
const ELLIS_ROOMCODE = (function () {
  const map = {}; // hotelCode(str) -> { roomTypeName -> roomTypeCode }
  try {
    const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'ellis-records.json'), 'utf8'));
    for (const r of recs) {
      const hc = r && r.hotelCode != null ? String(r.hotelCode) : '';
      const rn = (r && r.roomTypeName || '').trim();
      const rc = r && r.roomTypeCode != null ? String(r.roomTypeCode).trim() : '';
      if (!hc || !rn || !rc) continue;
      (map[hc] || (map[hc] = {}))[rn] = rc;
    }
  } catch (e) { /* no ellis cache — codes stay blank */ }
  return map;
})();
function roomCodeFor(hotelCode, roomTypeName) {
  const m = ELLIS_ROOMCODE[String(hotelCode)];
  return (m && m[(roomTypeName || '').trim()]) || '';
}

// 하드블럭(보장 알로트먼트) 폴더 후보
const HB_CANDIDATES = [
  path.join(ROOT, 'HardBlock'),
  path.join(ROOT, '..', 'AI CRM_Claude', 'HardBlock'),
  path.join(ROOT, '..', 'HardBlock'),
];
// 파일명 → 국가 (지역파일은 국가로 합침)
function hbFileCountry(fname) {
  const f = fname.toLowerCase();
  if (f.includes('korea')) return 'Korea';
  if (f.includes('tokyo') || f.includes('kyushu') || f.includes('okinawa') || f.includes('japan') || f.includes('osaka') || f.includes('hokkaido')) return 'Japan';
  if (f.includes('vietnam') || f.includes('hanoi') || f.includes('danang')) return 'Vietnam';
  return null;
}
// 하드블럭 로드 — SUMMARY 시트에서 호텔별 Remaining(가능 재고) 중심 집계
// 민감정보(Sold/Reduction rate)는 요약 밴드로만 반영, 원본 수치 비노출
function loadHardBlock() {
  const dir = HB_CANDIDATES.find(p => fs.existsSync(p));
  if (!dir) { console.log('  (no HardBlock folder found)'); return { byCountry: {}, folder: null }; }
  // xlsx가 폴더에 바로 있으면 사용, 없으면 최신 날짜별 하위 폴더 선택
  let srcDir = dir;
  let files = fs.readdirSync(dir).filter(f => /\.xlsx?$/i.test(f) && !f.startsWith('~'));
  if (!files.length) {
    const subs = fs.readdirSync(dir).map(n => ({ n, p: path.join(dir, n) }))
      .filter(x => { try { return fs.statSync(x.p).isDirectory(); } catch (e) { return false; } });
    if (subs.length) {
      subs.sort((a, b) => fs.statSync(b.p).mtimeMs - fs.statSync(a.p).mtimeMs);
      srcDir = subs[0].p;
      files = fs.readdirSync(srcDir).filter(f => /\.xlsx?$/i.test(f) && !f.startsWith('~'));
    }
  }
  const acc = {}; // country -> code -> hotel
  for (const file of files) {
    const country = hbFileCountry(file);
    if (!country) continue;
    let rows;
    try {
      const wb = XLSX.readFile(path.join(srcDir, file));
      const ws = wb.Sheets['SUMMARY'] || wb.Sheets[wb.SheetNames[wb.SheetNames.length - 1]];
      rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    } catch (e) { continue; }
    const hidx = rows.findIndex(r => r[0] === 'City' && r.includes('Hotel Name'));
    if (hidx < 0) continue;
    const H = rows[hidx];
    const iRoom = H.indexOf('Room type'), iDet = H.indexOf('Details'), iTot = H.indexOf('Total');
    const months = [];
    H.forEach((h, i) => { if (/^[A-Za-z]{3}\s*\d{4}$/.test(String(h).trim())) months.push({ name: String(h).trim(), i }); });
    if (!acc[country]) acc[country] = {};
    const cmap = acc[country];
    for (let r = hidx + 1; r < rows.length; r++) {
      const row = rows[r];
      const city = String(row[0] || '').trim();
      const code = String(row[2] || '').trim();
      const name = String(row[3] || '').trim();
      const rt = String(row[iRoom] || '').trim();
      const det = String(row[iDet] || '').trim();
      if (!code || !name || rt === 'Sub Total' || !det) continue;
      if (det !== 'Remaining room' && det !== 'Hard block room') continue;
      const tot = Number(row[iTot]) || 0;
      if (!cmap[code]) cmap[code] = { code, name, city, total: 0, avail: 0, monthly: {}, rooms: {} };
      const h = cmap[code];
      if (!h.rooms[rt]) h.rooms[rt] = { roomType: rt, total: 0, avail: 0 };
      if (det === 'Hard block room') { h.total += tot; h.rooms[rt].total += tot; }
      if (det === 'Remaining room') {
        h.avail += tot; h.rooms[rt].avail += tot;
        months.forEach(m => { const v = Number(row[m.i]) || 0; if (v) h.monthly[m.name] = (h.monthly[m.name] || 0) + v; });
      }
    }
  }
  const byCountry = {};
  for (const [country, cmap] of Object.entries(acc)) {
    const list = Object.values(cmap).map(h => {
      const ratio = h.total ? h.avail / h.total : 0;
      const status = ratio >= 0.5 ? 'available' : ratio >= 0.2 ? 'limited' : 'almost';
      const monthly = Object.entries(h.monthly).map(([month, avail]) => ({ month, avail }))
        .sort((a, b) => monthKey(a.month) - monthKey(b.month)).filter(m => m.avail > 0).slice(0, 8);
      // 추천 호텔 탭은 수량을 표시하지 않는 '하드블록 시설 목록'이므로, 잔여 0(현재 완판)인
      // 룸타입·호텔도 전부 노출한다. 하드블록된(total>0) 전 룸타입을 잔여 많은 순으로 최대 40개.
      const rooms = Object.values(h.rooms).filter(r => r.total > 0).sort((a, b) => b.avail - a.avail).slice(0, 40);
      return { code: h.code, hotel: h.name, city: h.city, total: h.total, avail: h.avail, status, monthly, rooms };
    }).filter(h => h.total > 0).sort((a, b) => b.avail - a.avail);
    byCountry[country] = list;
    console.log(`  HardBlock ${country}: ${list.length} hotels, ${list.reduce((s, h) => s + h.avail, 0)} rooms available`);
  }
  return { byCountry, folder: path.basename(srcDir) };
}
function monthKey(mn) { const [mon, y] = mn.split(/\s+/); const mi = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(mon); return (+y) * 12 + (mi < 0 ? 0 : mi); }

// ── 월간 리뷰 (전달 체크아웃 기준) ──
function coDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'number') { const ep = new Date(Date.UTC(1899, 11, 30)); return new Date(ep.getTime() + v * 86400000); }
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) { let y = +m[3]; if (y < 100) y += 2000; return new Date(y, +m[1] - 1, +m[2]); }
  return null;
}
function aggMonthFile(fp, monthStr) {
  const wb = XLSX.readFile(fp, { dense: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const H = rows[0];
  const iCo = H.indexOf('Hotel Country'), iName = H.indexOf('Hotel Name'), iCode = H.indexOf('Hotel Code'),
    iReg = H.indexOf('Hotel Region'), iCoD = H.indexOf('Check Out Date'), iCiD = H.indexOf('Check In Date'),
    iBd = H.indexOf('Booking Date'), iRn = (H.indexOf('Number Room Night(s)') >= 0 ? H.indexOf('Number Room Night(s)') : H.indexOf('Total Room Nights')),
    iSt = H.indexOf('Booking Status'), iBic = H.indexOf('Booking Item Code');
  const acc = {}; const seen = new Set();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]; if (!row) continue;
    const co = row[iCo]; if (!COUNTRY_LIMITS[co]) continue;
    const st = String(row[iSt] || '').toLowerCase(); if (st !== 'confirmed' && st !== 'reserved') continue;
    const cod = coDate(row[iCoD]); if (!cod) continue;
    const mk = cod.getFullYear() + '-' + String(cod.getMonth() + 1).padStart(2, '0'); if (mk !== monthStr) continue;
    const bic = String(row[iBic] || ''); if (bic && seen.has(bic)) continue; if (bic) seen.add(bic);
    const code = String(row[iCode] || '').trim(); const name = String(row[iName] || '').trim(); if (!name) continue;
    const city = String(row[iReg] || '—').trim(); const rn = Number(String(row[iRn] || '').replace(/,/g, '')) || 0;
    if (!acc[co]) acc[co] = { hotels: {}, cities: {}, losSum: 0, losCnt: 0, leadSum: 0, leadCnt: 0 };
    const a = acc[co]; const hk = code || name;
    if (!a.hotels[hk]) a.hotels[hk] = { code, name, city, rn: 0 };
    a.hotels[hk].rn += rn;
    if (city && city !== '—') a.cities[city] = (a.cities[city] || 0) + rn;
    if (rn > 0) { a.losSum += rn; a.losCnt++; }
    const ci = coDate(row[iCiD]), bd = coDate(row[iBd]);
    if (ci && bd) { const lt = Math.round((ci - bd) / 86400000); if (lt >= 0 && lt < 400) { a.leadSum += lt; a.leadCnt++; } }
  }
  return acc;
}
function loadMonthlyReview() {
  if (!fs.existsSync(RAW_CO)) { console.log('  (no checkout raw folder)'); return null; }
  const files = fs.readdirSync(RAW_CO).filter(f => /\.xlsx?$/i.test(f) && !f.startsWith('~'));
  const monthFiles = files.map(f => { const m = f.match(/from (\d{4})-(\d{2})-01 to/); return m ? { month: m[1] + '-' + m[2], f } : null; }).filter(Boolean);
  if (!monthFiles.length) { console.log('  (no monthly checkout files)'); return null; }
  monthFiles.sort((a, b) => b.month.localeCompare(a.month));
  const target = monthFiles[0], prior = monthFiles[1] || null;
  console.log(`  target month: ${target.month}, prior: ${prior ? prior.month : '(none)'}`);
  const curAcc = aggMonthFile(path.join(RAW_CO, target.f), target.month);
  const prevAcc = prior ? aggMonthFile(path.join(RAW_CO, prior.f), prior.month) : {};
  const byCountry = {};
  for (const co of Object.keys(COUNTRY_LIMITS)) {
    const a = curAcc[co]; if (!a) continue;
    const p = prevAcc[co] || { hotels: {}, cities: {} };
    const prevHRank = {}; Object.entries(p.hotels || {}).sort((x, y) => y[1].rn - x[1].rn).forEach(([k], i) => { prevHRank[k] = i + 1; });
    const topHotels = Object.entries(a.hotels).sort((x, y) => y[1].rn - x[1].rn).slice(0, 30).map(([k, h], i) => {
      const rank = i + 1; const pr = prevHRank[k] || null;
      return { rank, hotel: h.name, code: h.code, city: h.city, prevRank: pr, change: pr ? (pr - rank) : null, isNew: !pr };
    });
    const cityTot = Object.values(a.cities).reduce((s, v) => s + v, 0) || 1;
    const prevCRank = {}; Object.entries(p.cities || {}).sort((x, y) => y[1] - x[1]).forEach(([k], i) => { prevCRank[k] = i + 1; });
    const topCities = Object.entries(a.cities).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([city, rn], i) => {
      const rank = i + 1; const pr = prevCRank[city] || null;
      return { rank, city, share: +(rn / cityTot * 100).toFixed(1), prevRank: pr, change: pr ? (pr - rank) : null, isNew: !pr };
    });
    const risers = topHotels.filter(h => h.change != null && h.change > 0).sort((x, y) => y.change - x.change);
    byCountry[co] = {
      topHotels, topCities,
      avgLOS: a.losCnt ? +(a.losSum / a.losCnt).toFixed(1) : null,
      avgLead: a.leadCnt ? Math.round(a.leadSum / a.leadCnt) : null,
      insight: {
        topHotel: topHotels[0] ? { hotel: topHotels[0].hotel, city: topHotels[0].city } : null,
        topCity: topCities[0] ? { city: topCities[0].city, share: topCities[0].share } : null,
        riser: risers[0] ? { hotel: risers[0].hotel, city: risers[0].city, change: risers[0].change } : null,
        newCount: topHotels.filter(h => h.isNew).length,
      },
    };
    console.log(`  Monthly ${co}: ${topHotels.length} hotels, ${topCities.length} cities`);
  }
  return { month: target.month, priorMonth: prior ? prior.month : null, byCountry };
}

function parseCsvLine(line) {
  const out = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) { if (c === '"') { if (line[i+1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c; }
    else { if (c === ',') { out.push(cur); cur = ''; } else if (c === '"') inQ = true; else cur += c; }
  }
  out.push(cur); return out;
}
function pd(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d);
}
const num = v => Number(String(v || '').replace(/,/g, '')) || 0;
const fmtDate = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

async function readCsv(fp, onRow) {
  const rl = readline.createInterface({ input: fs.createReadStream(fp), crlfDelay: Infinity });
  let h = null;
  for await (const line of rl) {
    if (!line) continue;
    if (!h) { h = parseCsvLine(line); continue; }
    const p = parseCsvLine(line);
    const r = {}; for (let i = 0; i < h.length; i++) r[h[i]] = p[i] || '';
    onRow(r);
  }
}

// 직전 완료 주의 토요일
function lastSaturday(d = new Date(2026, 5, 27)) {
  const day = d.getDay();
  const off = (day + 1) % 7;
  const sat = new Date(d);
  sat.setDate(d.getDate() - off - (day === 6 ? 0 : 0));
  // "직전 완료 주": 이번 토요일이 아니라 지난 주 토요일까지 (리포트와 동일 규칙)
  return sat;
}

(async () => {
  const arg = process.argv[2];
  let weekStart;
  if (arg && /^\d{4}-\d{2}-\d{2}$/.test(arg)) {
    weekStart = pd(arg);
  } else {
    // 기본: 최신 bd_YYYY-MM-DD_*.csv 주 자동 선택 (없으면 2026-06-20 폴백)
    const bdWeeks = fs.readdirSync(PROCESSED)
      .map(f => (f.match(/^bd_(\d{4}-\d{2}-\d{2})_\d{4}-\d{2}-\d{2}\.csv$/) || [])[1])
      .filter(Boolean).sort();
    weekStart = bdWeeks.length ? pd(bdWeeks[bdWeeks.length - 1]) : new Date(2026, 5, 20);
  }
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6);
  const prevStart = new Date(weekStart); prevStart.setDate(weekStart.getDate() - 7);
  const prevEnd = new Date(weekStart); prevEnd.setDate(weekStart.getDate() - 1);

  console.log('=== OMH Public Top-Selling Rankings ===');
  console.log(`This week: ${fmtDate(weekStart)} ~ ${fmtDate(weekEnd)}`);
  console.log(`Prev week: ${fmtDate(prevStart)} ~ ${fmtDate(prevEnd)}\n`);

  // 호텔별 집계 (국가별) — RN 기준
  // acc[country][hotel] = { rn, city }
  // 지수/트렌드용: 최근 12주 윈도우
  const INDEX_WEEKS = 12;
  const indexStart = new Date(weekStart); indexStart.setDate(weekStart.getDate() - 7 * (INDEX_WEEKS - 1));

  function emptyAcc() { const o = {}; for (const c of Object.keys(COUNTRY_LIMITS)) o[c] = {}; return o; }
  const thisAcc = emptyAcc(), prevAcc = emptyAcc();     // 호텔별 (this/prev week)
  const cityThis = emptyAcc(), cityPrev = emptyAcc();   // 도시별 (this/prev week)
  const seenThis = new Set(), seenPrev = new Set();
  // 시즌성(이번주): 국가별 체크인月 카운트 / 리드타임 / LOS
  const season = {};
  for (const co of Object.keys(COUNTRY_LIMITS)) season[co] = { ci: {}, leadSum: 0, leadCnt: 0, losSum: 0, losCnt: 0, losDist: {}, leadDist: {}, dow: [0,0,0,0,0,0,0] };
  // 주간 예약수 (국가 × 주) — 수요 지수용 (지수화하므로 절대값 비노출)
  const weekCounts = {};
  for (const co of Object.keys(COUNTRY_LIMITS)) weekCounts[co] = {};
  const seenWeek = new Set();

  const bdFiles = fs.readdirSync(PROCESSED).filter(f => f.startsWith('bd_') && f.endsWith('.csv'));
  for (const f of bdFiles) {
    await readCsv(path.join(PROCESSED, f), (r) => {
      const co = r.hotelCountry;
      if (!COUNTRY_LIMITS[co]) return;
      const st = (r.bookingStatus || '').toLowerCase();
      if (st !== 'confirmed' && st !== 'reserved') return;
      const bd = pd(r.bookingDate);
      if (!bd) return;
      const code = r.bookingItemCode;
      const hotel = (r.hotelName || '').trim();
      if (!hotel) return;
      const city = (r.hotelRegion || '—').trim();
      const rn = num(r.roomNights);
      const ci = pd(r.checkInDate);

      // 주간 수요 지수 (최근 12주)
      if (bd >= indexStart && bd <= weekEnd) {
        const wkKey = code + '|' + weekKeyOf(bd);
        if (!seenWeek.has(wkKey)) {
          seenWeek.add(wkKey);
          const wk = weekKeyOf(bd);
          weekCounts[co][wk] = (weekCounts[co][wk] || 0) + 1;
        }
      }

      const inThis = bd >= weekStart && bd <= weekEnd;
      const inPrev = bd >= prevStart && bd <= prevEnd;
      if (inThis && !seenThis.has(code)) {
        seenThis.add(code);
        const m = thisAcc[co];
        if (!m[hotel]) m[hotel] = { rn: 0, bk: 0, city };
        m[hotel].rn += rn; m[hotel].bk += 1;
        // 도시 집계
        const cm = cityThis[co];
        if (!cm[city]) cm[city] = { rn: 0, bk: 0 };
        cm[city].rn += rn; cm[city].bk += 1;
        // 시즌성
        const s = season[co];
        if (ci) { const mk = `${ci.getFullYear()}-${String(ci.getMonth()+1).padStart(2,'0')}`; s.ci[mk] = (s.ci[mk] || 0) + 1; s.dow[ci.getDay()]++; }
        if (ci) { const lt = Math.round((ci - bd) / 86400000); if (lt >= 0 && lt < 400) {
          s.leadSum += lt; s.leadCnt++;
          const lb = lt < 7 ? '<7' : lt < 15 ? '7-14' : lt < 31 ? '15-30' : lt < 61 ? '31-60' : '60+';
          s.leadDist[lb] = (s.leadDist[lb] || 0) + 1;
        } }
        if (rn > 0) { s.losSum += rn; s.losCnt++; const lk = rn >= 4 ? '4+' : String(rn); s.losDist[lk] = (s.losDist[lk] || 0) + 1; }
      }
      if (inPrev && !seenPrev.has(code)) {
        seenPrev.add(code);
        const m = prevAcc[co];
        if (!m[hotel]) m[hotel] = { rn: 0, bk: 0, city };
        m[hotel].rn += rn; m[hotel].bk += 1;
        const cm = cityPrev[co];
        if (!cm[city]) cm[city] = { rn: 0, bk: 0 };
        cm[city].rn += rn; cm[city].bk += 1;
      }
    });
  }

  // 호텔 메타(코드+체인) 로드
  console.log('Loading hotel meta (code, chain) from raw...');
  const metaMap = loadHotelMeta([[fmtDate(weekStart), fmtDate(weekEnd)], [fmtDate(prevStart), fmtDate(prevEnd)]]);
  const codeMap = {}; Object.entries(metaMap).forEach(([n, m]) => { codeMap[n] = m.code; });
  console.log(`  ${Object.keys(metaMap).length} hotels mapped\n`);

  // 프로모션 로드 (매주 월요일 수신 파일)
  console.log('Loading promotions...');
  const promo = loadPromotions();
  console.log(`  folder: ${promo.folder || '(none)'}\n`);

  // 하드블럭(보장 알로트먼트) 로드
  console.log('Loading hard block allotment...');
  const hardblock = loadHardBlock();
  console.log(`  folder: ${hardblock.folder || '(none)'}\n`);

  // 월간 리뷰 비활성 (2026-11-28 Aiden 지시: 고객 대시보드에서 월간리뷰 제거).
  // 탭도 뺐고 monthly 참조는 전부 null 가드되어 있어 null로 두면 안전. 무거운 체크아웃(32MB×2) 로드도 생략 → 빌드 단축.
  const monthly = null;
  console.log('Monthly review: disabled (removed from client dashboard)\n');

  // 순위 산출 + 전주 대비 변동
  const countries = {};
  const NEW_HOTEL_CODES = new Set(); // 이번 주 신규 진입(전주 랭킹에 없던) 호텔 코드 — 배너 NEW 태그 자동판정용
  for (const co of Object.keys(COUNTRY_LIMITS)) {
    // 전주 전체 순위 맵 (RN desc)
    const prevRanked = Object.entries(prevAcc[co]).sort((a, b) => b[1].rn - a[1].rn);
    const prevRankMap = {};
    prevRanked.forEach(([h], i) => { prevRankMap[h] = i + 1; });

    const ranked = Object.entries(thisAcc[co])
      .sort((a, b) => b[1].rn - a[1].rn || b[1].bk - a[1].bk)
      .slice(0, COUNTRY_LIMITS[co])
      .map(([hotel, v], i) => {
        const rank = i + 1;
        const prevRank = prevRankMap[hotel] || null;
        const change = prevRank ? (prevRank - rank) : null; // +상승 / -하락
        const hcode = codeMap[hotel] || STORE_CODE.lookup(hotel) || '';
        const promoPct = (hcode && promo.badge[hcode] != null) ? promo.badge[hcode] : null;
        return { rank, hotel, code: hcode, city: v.city, prevRank, change, isNew: !prevRank, promoPct };
      });

    const cities = [...new Set(ranked.map(h => h.city).filter(c => c && c !== '—'))].sort();

    // ── 고객사용 인사이트 (민감정보 없음, 순위 기반만) ──
    const climbers = ranked.filter(h => h.change != null && h.change > 0).sort((a, b) => b.change - a.change);
    const fallers = ranked.filter(h => h.change != null && h.change < 0).sort((a, b) => a.change - b.change);
    const news = ranked.filter(h => h.isNew);
    news.forEach(h => { if (h.code) NEW_HOTEL_CODES.add(String(h.code)); });
    // 도시별 호텔 수 (top 리스트 내) — 가장 많은 도시 = 핫 시티
    const cityCount = {};
    ranked.forEach(h => { if (h.city && h.city !== '—') cityCount[h.city] = (cityCount[h.city] || 0) + 1; });
    const hotCity = Object.entries(cityCount).sort((a, b) => b[1] - a[1])[0] || null;
    // 도시별 상승 (상승한 호텔 수 + 누적 계단) — 가장 뜨는 도시 = 상승 호텔이 가장 많은 도시
    const cityMomentum = {}; const cityRiseCnt = {};
    ranked.forEach(h => { if (h.change > 0 && h.city && h.city !== '—') { cityMomentum[h.city] = (cityMomentum[h.city] || 0) + h.change; cityRiseCnt[h.city] = (cityRiseCnt[h.city] || 0) + 1; } });
    // 상승 호텔 수 우선, 동수면 누적 계단으로 정렬
    const risingCity = Object.keys(cityRiseCnt).sort((a, b) => cityRiseCnt[b] - cityRiseCnt[a] || cityMomentum[b] - cityMomentum[a])[0] || null;

    const insights = {
      topHotel: ranked[0] ? { hotel: ranked[0].hotel, city: ranked[0].city } : null,
      topClimber: climbers[0] ? { hotel: climbers[0].hotel, city: climbers[0].city, change: climbers[0].change } : null,
      topFaller: fallers[0] ? { hotel: fallers[0].hotel, city: fallers[0].city, change: fallers[0].change } : null,
      newCount: news.length,
      newExample: news[0] ? { hotel: news[0].hotel, city: news[0].city } : null,
      hotCity: hotCity ? { city: hotCity[0], count: hotCity[1] } : null,
      risingCity: risingCity ? { city: risingCity, count: cityRiseCnt[risingCity], up: cityMomentum[risingCity] } : null,
      climbCount: climbers.length,
      fallCount: fallers.length,
    };

    // ── 고객사(파트너) 권장 대응 액션 (데이터 기반, 순위만 사용) ──
    const actions = [];
    if (insights.risingCity) actions.push({ key: 'recRisingCity', p: { city: insights.risingCity.city, n: insights.risingCity.count } });
    if (insights.topClimber && insights.topClimber.change >= 5) actions.push({ key: 'recClimber', p: { hotel: insights.topClimber.hotel, city: insights.topClimber.city, n: insights.topClimber.change } });
    if (insights.newCount >= 1) actions.push({ key: 'recNew', p: { n: insights.newCount, hotel: insights.newExample ? insights.newExample.hotel : '' } });
    if (insights.hotCity) actions.push({ key: 'recHotCity', p: { city: insights.hotCity.city, n: insights.hotCity.count } });
    if (insights.topFaller && insights.topFaller.change <= -5) actions.push({ key: 'recFaller', p: { hotel: insights.topFaller.hotel, n: Math.abs(insights.topFaller.change) } });
    if (insights.topHotel) actions.push({ key: 'recTop', p: { hotel: insights.topHotel.hotel, city: insights.topHotel.city } });
    insights.actions = actions.slice(0, 4);

    // ── 도시 랭킹 (RN 기준, 전주 대비 순위 변동, share% ) ── 절대 RN 비노출
    const cityPrevRanked = Object.entries(cityPrev[co]).sort((a, b) => b[1].rn - a[1].rn);
    const cityPrevRank = {}; cityPrevRanked.forEach(([c], i) => { cityPrevRank[c] = i + 1; });
    const cityThisArr = Object.entries(cityThis[co]).filter(([c]) => c && c !== '—');
    const cityTotalRn = cityThisArr.reduce((s, [, v]) => s + v.rn, 0) || 1;
    const cityHotelCount = {};
    ranked.forEach(h => { if (h.city && h.city !== '—') cityHotelCount[h.city] = (cityHotelCount[h.city] || 0) + 1; });
    const cityRanking = cityThisArr
      .sort((a, b) => b[1].rn - a[1].rn)
      .slice(0, 20)
      .map(([c, v], i) => {
        const rank = i + 1;
        const pr = cityPrevRank[c] || null;
        return { rank, city: c, prevRank: pr, change: pr ? (pr - rank) : null, isNew: !pr,
          share: +(v.rn / cityTotalRn * 100).toFixed(1), hotels: cityHotelCount[c] || 0 };
      });

    // ── 시즌성 (체크인月 분포 % / 평균 리드타임 / 평균 숙박일수) ── 절대값 비노출
    const s = season[co];
    const ciTot = Object.values(s.ci).reduce((a, b) => a + b, 0) || 1;
    const checkinMonths = Object.entries(s.ci).sort().map(([m, n]) => ({ month: m, pct: +(n / ciTot * 100).toFixed(1) }));
    // 숙박일수 분포 (1/2/3/4+박)
    const losTot = Object.values(s.losDist).reduce((a, b) => a + b, 0) || 1;
    const losDist = ['1','2','3','4+'].map(k => ({ nights: k, pct: +((s.losDist[k] || 0) / losTot * 100).toFixed(1) }));
    // 리드타임 분포 (<7 / 7-14 / 15-30 / 31-60 / 60+ 일)
    const leadTot = Object.values(s.leadDist).reduce((a, b) => a + b, 0) || 1;
    const leadDist = ['<7','7-14','15-30','31-60','60+'].map(k => ({ band: k, pct: +((s.leadDist[k] || 0) / leadTot * 100).toFixed(1) }));
    // 체크인 요일 패턴 (일~토)
    const dowTot = s.dow.reduce((a, b) => a + b, 0) || 1;
    const dowDist = s.dow.map((n, i) => ({ dow: i, pct: +(n / dowTot * 100).toFixed(1) }));
    const seasonality = {
      checkinMonths, losDist, leadDist, dowDist,
      avgLeadDays: s.leadCnt ? Math.round(s.leadSum / s.leadCnt) : null,
      avgLOS: s.losCnt ? +(s.losSum / s.losCnt).toFixed(1) : null,
    };

    // ── 수요 지수 (최근 12주, 첫 주 = 100) ── 절대 건수 비노출
    const wkKeys = Object.keys(weekCounts[co]).sort();
    let demandIndex = [];
    if (wkKeys.length) {
      const base = weekCounts[co][wkKeys[0]] || 1;
      demandIndex = wkKeys.map(wk => ({ week: wk, idx: Math.round(weekCounts[co][wk] / base * 100) }));
    }

    // ── 체인/브랜드 모멘텀 (RN 기준 순위 + 전주 변동) ── 절대값 비노출
    const chainThis = {}, chainPrev = {};
    Object.entries(thisAcc[co]).forEach(([h, v]) => { const ch = (metaMap[h] && metaMap[h].chain) || ''; if (ch) chainThis[ch] = (chainThis[ch] || 0) + v.rn; });
    Object.entries(prevAcc[co]).forEach(([h, v]) => { const ch = (metaMap[h] && metaMap[h].chain) || ''; if (ch) chainPrev[ch] = (chainPrev[ch] || 0) + v.rn; });
    const chainPrevRanked = Object.entries(chainPrev).sort((a, b) => b[1] - a[1]);
    const chainPrevRank = {}; chainPrevRanked.forEach(([c], i) => { chainPrevRank[c] = i + 1; });
    const chainTotal = Object.values(chainThis).reduce((a, b) => a + b, 0) || 1;
    const chainRanking = Object.entries(chainThis).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([c, rn], i) => {
      const rank = i + 1; const pr = chainPrevRank[c] || null;
      return { rank, chain: c, prevRank: pr, change: pr ? (pr - rank) : null, isNew: !pr, share: +(rn / chainTotal * 100).toFixed(1) };
    });

    // ── 무버스 보드 (급상승/급락/신규) ──
    const movers = {
      climbers: climbers.slice(0, 10).map(h => ({ hotel: h.hotel, city: h.city, code: h.code, change: h.change, rank: h.rank })),
      fallers: fallers.slice(0, 10).map(h => ({ hotel: h.hotel, city: h.city, code: h.code, change: h.change, rank: h.rank })),
      newcomers: news.slice(0, 15).map(h => ({ hotel: h.hotel, city: h.city, code: h.code, rank: h.rank })),
    };

    const promotions = promo.byCountry[co] || [];
    const promoCities = [...new Set(promotions.map(p => p.city).filter(c => c && c !== '—'))].sort();
    const hb = buildHardBlock(hardblock.byCountry[co] || []);
    mergePreferred(hb, PREFERRED_EXTRA[co]);
    countries[co] = {
      meta: COUNTRY_META[co], total: ranked.length, cities, hotels: ranked, insights,
      cityRanking, seasonality,
      promotions, promoCities,
      promoSummary: {
        hotels: promotions.length,
        maxPct: promotions.reduce((m, p) => Math.max(m, p.maxPct || 0), 0),
        avgPct: promotions.length ? +(promotions.filter(p=>p.maxPct!=null).reduce((s,p)=>s+p.maxPct,0) / Math.max(1,promotions.filter(p=>p.maxPct!=null).length)).toFixed(0) : 0,
      },
      hardblock: hb.rows, hbCities: hb.cities, hbSummary: hb.summary,
      monthly: (monthly && monthly.byCountry[co]) ? monthly.byCountry[co] : null,
    };
    console.log(`${co}: ${ranked.length} hotels, ${cityRanking.length} cities ranked, ${chainRanking.length} chains, lead=${seasonality.avgLeadDays}d, LOS=${seasonality.avgLOS}, idxW=${demandIndex.length}`);
  }

  // ── 프로모션 전용 국가 (랭킹 데이터 없음: HK/TW/TH 등) ──
  const rankOrder = Object.keys(COUNTRY_LIMITS);
  const promoOnly = Object.keys(promo.byCountry)
    .filter(co => !rankOrder.includes(co))
    .sort((a, b) => (promo.byCountry[b].length) - (promo.byCountry[a].length));
  for (const co of promoOnly) {
    const promotions = promo.byCountry[co] || [];
    if (!promotions.length) continue;
    const promoCities = [...new Set(promotions.map(p => p.city).filter(c => c && c !== '—'))].sort();
    countries[co] = {
      meta: COUNTRY_META[co] || { en: co, ko: co, zh: co, flag: '🌐' },
      total: 0, cities: [], hotels: [], insights: null,
      cityRanking: [], seasonality: null,
      promoOnly: true,
      promotions, promoCities,
      promoSummary: {
        hotels: promotions.length,
        maxPct: promotions.reduce((m, p) => Math.max(m, p.maxPct || 0), 0),
        avgPct: promotions.length ? +(promotions.filter(p=>p.maxPct!=null).reduce((s,p)=>s+p.maxPct,0) / Math.max(1,promotions.filter(p=>p.maxPct!=null).length)).toFixed(0) : 0,
      },
    };
    console.log(`${co}: (promo-only) ${promotions.length} promo hotels`);
  }

  // ── 신규 시장 공급 쇼케이스 (부킹 랭킹 없음, 엘리스 인벤토리 기반: MY/SG 등) ──
  const NEWMARKET_CC = { MY: 'Malaysia', SG: 'Singapore', TW: 'Taiwan', HK: 'Hong Kong', TH: 'Thailand' };
  let showcase = {};
  try { showcase = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'newmarket-showcase.json'), 'utf8')); }
  catch (e) { console.log('  (no newmarket-showcase.json — new-market tabs skipped)'); }
  const newMarketOrder = [];
  for (const [cc, co] of Object.entries(NEWMARKET_CC)) {
    if (COUNTRY_LIMITS[co]) continue; // 랭킹 대상 국가는 신규시장 쇼케이스에서 제외 (부킹 랭킹으로 전환)
    const sc = showcase[cc];
    if (!sc) continue;
    countries[co] = {
      meta: COUNTRY_META[co] || { en: co, ko: co, zh: co, flag: '🌐' },
      total: 0, cities: [], hotels: [], insights: null, cityRanking: [], seasonality: null,
      newMarket: true, showcase: sc,
    };
    newMarketOrder.push(co);
    console.log(`${co}: (new-market showcase) ${sc.total}${sc.capped ? '+' : ''} hotels, ${sc.regionCount} regions, ${sc.fiveStarCount} 5-star`);
  }

  const DATA = {
    period: { start: fmtDate(weekStart), end: fmtDate(weekEnd) },
    generated: fmtDate(new Date(2026, 5, 27)),
    promoFolder: promo.folder || null,
    hbFolder: hardblock.folder ? ((hardblock.folder.match(/\d{4}-\d{2}-\d{2}/) || [hardblock.folder])[0]) : null,
    monthlyMonth: monthly ? monthly.month : null,
    monthlyPrior: monthly ? monthly.priorMonth : null,
    order: [...rankOrder, ...newMarketOrder, ...promoOnly.filter(co => !newMarketOrder.includes(co))],
    countries,
    banners: (function () {
      let bz;
      try { bz = JSON.parse(fs.readFileSync(path.join(ROOT, 'banners.json'), 'utf8')); }
      catch (e) { console.log('  (no banners.json — banner zone will show ad-space placeholder)'); return {}; }
      // 배너 enrich: 실제 체감 할인율(disc) + 신규 태그(isNew) 주입
      //   disc  = 수동 b.disc 우선, 없으면 프로모션 데이터의 호텔 max 할인% (promo.badge[code])
      //   isNew = 수동 b.new(true/false) 우선, 없으면 이번 주 신규 진입 호텔이면 자동 true
      try {
        for (const cc of Object.keys(bz)) {
          if (!Array.isArray(bz[cc])) continue;
          bz[cc].forEach(b => {
            if (!b || typeof b !== 'object') return;
            const code = b.code != null ? String(b.code) : '';
            if (b.disc == null && code && promo.badge[code] != null) b.disc = promo.badge[code];
            if (b.new === true) b.isNew = true;
            else if (b.new === false) b.isNew = false;
            else b.isNew = code ? NEW_HOTEL_CODES.has(code) : false;
          });
        }
      } catch (e) { /* enrich 실패해도 배너 자체는 노출 */ }
      return bz;
    })(),
  };

  const html = buildHtml(DATA);
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');
  // JSON도 별도 저장 (선택)
  fs.writeFileSync(path.join(OUT_DIR, 'rankings.json'), JSON.stringify(DATA, null, 2), 'utf8');
  console.log(`\n✅ Wrote ${path.join(OUT_DIR, 'index.html')}`);
})();

// 하드블럭 목록 — 호텔 단위로 룸타입 묶음 (블록 수량 비노출)
function buildHardBlock(list) {
  if (!list || !list.length) return { rows: [], cities: [], summary: null };
  const rows = list.map(h => {
    const names = [...new Set((h.rooms || []).map(rm => rm.roomType))];
    return {
      hotel: h.hotel, code: h.code, city: h.city,
      // roomTypes: [{name, roomCode}] — 룸코드는 Ellis 매핑, 미매칭이면 ''
      roomTypes: names.map(name => ({ name, roomCode: roomCodeFor(h.code, name) })),
    };
  }).filter(r => r.roomTypes.length);
  rows.sort((a, b) => (a.city || '').localeCompare(b.city || '') || (a.hotel || '').localeCompare(b.hotel || ''));
  const cities = [...new Set(rows.map(r => r.city).filter(c => c && c !== '—'))].sort();
  const summary = { hotels: rows.length, roomTypes: rows.reduce((s, r) => s + r.roomTypes.length, 0) };
  return { rows, cities, summary };
}

// 추천 호텔 수동 목록 병합 — 코드 기준 dedupe (같은 코드면 룸타입 union), 도시·요약 재계산
function mergePreferred(hb, extra) {
  if (!extra || !extra.length) return;
  for (const e of extra) {
    if (!e || !e.code) continue;
    const code = String(e.code);
    // preferred-hotels.json 의 roomTypes 는 문자열 배열 → {name, roomCode} 로 정규화 (룸코드는 Ellis 매핑)
    const rt = (Array.isArray(e.roomTypes) ? e.roomTypes.filter(Boolean) : [])
      .map(name => ({ name: String(name), roomCode: roomCodeFor(code, name) }));
    const found = hb.rows.find(r => String(r.code) === code);
    if (found) {
      const have = new Set((found.roomTypes || []).map(x => x.name));
      for (const x of rt) if (!have.has(x.name)) { found.roomTypes.push(x); have.add(x.name); }
      if (!found.hotel && e.hotel) found.hotel = e.hotel;
      if ((!found.city || found.city === '—') && e.city) found.city = e.city;
    } else if (rt.length) {
      hb.rows.push({ hotel: e.hotel || '', code, city: e.city || '—', roomTypes: rt });
    }
  }
  hb.rows.sort((a, b) => (a.city || '').localeCompare(b.city || '') || (a.hotel || '').localeCompare(b.hotel || ''));
  hb.cities = [...new Set(hb.rows.map(r => r.city).filter(c => c && c !== '—'))].sort();
  hb.summary = { hotels: hb.rows.length, roomTypes: hb.rows.reduce((s, r) => s + r.roomTypes.length, 0) };
}

// ════════════════════════════════════════════════════════════════
function buildHtml(DATA) {
  const json = JSON.stringify(DATA);
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>OhMyHotel · Weekly Top-Selling Hotels</title>
<meta name="description" content="OhMyHotel weekly top-selling hotel rankings by country — booking-based, updated weekly.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" rel="stylesheet">
<style>
  :root {
    --bg: #0b1020; --bg2: #121a2e; --card: #161f38; --card2:#1b2542;
    --text: #e8eefc; --muted: #93a0bd; --line: #26304d;
    --accent: #6ea8fe; --accent2:#9b8cff;
    --up: #f43f5e; --down: #3b82f6; --new: #fbbf24; --same:#3b82f6;
    --shadow: 0 6px 24px rgba(0,0,0,.35);
  }
  [data-theme="light"] {
    --bg: #f4f6fb; --bg2:#ffffff; --card:#ffffff; --card2:#f0f3fa;
    --text:#13203b; --muted:#5a678a; --line:#e1e7f2;
    --accent:#2563eb; --accent2:#7c3aed;
    --up:#dc2626; --down:#2563eb; --new:#d97706; --same:#2563eb;
    --shadow: 0 6px 20px rgba(20,40,80,.08);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: 'Pretendard', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased;
    transition: background .25s, color .25s;
  }
  .wrap { max-width: 1600px; margin: 0 auto; padding: 22px 28px 60px; }
  header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom: 6px; }
  .brand { display:flex; align-items:center; gap:10px; }
  .brand .logo { font-size: 26px; }
  .brand h1 { font-size: 19px; margin:0; font-weight:800; letter-spacing:-.02em; }
  .brand .sub { font-size: 12px; color: var(--muted); margin-top:2px; }
  .top-actions { display:flex; align-items:center; gap:8px; }
  .btn {
    background: var(--card); color: var(--text); border:1px solid var(--line); border-radius: 10px;
    padding: 7px 12px; font-size: 13px; cursor:pointer; transition: all .15s; font-weight:600;
  }
  .btn:hover { border-color: var(--accent); }
  .visit-counter { display:inline-flex; align-items:center; gap:5px; border:1px solid var(--line); border-radius:10px; padding:7px 11px; font-size:12px; font-weight:700; color:var(--muted); background:var(--card); white-space:nowrap; }
  .visit-counter b { color:var(--accent); font-weight:800; font-variant-numeric:tabular-nums; }
  .lang-toggle { display:flex; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .lang-toggle button { background:var(--card); color:var(--muted); border:0; padding:7px 11px; cursor:pointer; font-size:12px; font-weight:700; }
  .lang-toggle button.on { background: var(--accent); color:#fff; }

  .period-bar {
    display:flex; align-items:center; gap:10px; flex-wrap:wrap;
    background: linear-gradient(135deg, var(--card), var(--card2)); border:1px solid var(--line);
    border-radius: 14px; padding: 12px 16px; margin: 14px 0; box-shadow: var(--shadow);
  }
  .period-bar .pill { font-size:12px; color:var(--muted); }
  .period-bar .range { font-size:15px; font-weight:800; color:var(--text); }
  .period-bar .tag { font-size:11px; padding:3px 8px; border-radius:999px; background:var(--accent); color:#fff; font-weight:700; }

  .controls { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin: 14px 0 8px; }
  .dlbtn { margin-left:auto; display:inline-flex; align-items:center; gap:5px; background:#107c41; color:#fff; border:0; border-radius:8px; padding:8px 14px; font-size:13px; font-weight:700; cursor:pointer; transition:background .15s; }
  .dlbtn:hover { background:#0b5f31; }
  .country-pills { display:flex; gap:8px; flex-wrap:wrap; }
  .country-pills button {
    background: var(--card); border:1px solid var(--line); color:var(--muted); border-radius:999px;
    padding:8px 16px; cursor:pointer; font-weight:700; font-size:13px; transition:all .15s; display:flex; align-items:center; gap:6px;
  }
  .country-pills button.on { background: var(--accent); color:#fff; border-color:var(--accent); }
  .country-pills .cnt { font-size:11px; opacity:.85; }
  select, input[type=search] {
    background: var(--card); color: var(--text); border:1px solid var(--line); border-radius:10px;
    padding: 8px 11px; font-size:13px; font-family:inherit; outline:none;
  }
  input[type=search] { min-width: 180px; flex:1; }
  select:focus, input:focus { border-color: var(--accent); }
  .meta-row { font-size:12px; color:var(--muted); margin: 6px 2px 12px; }

  .legend { display:flex; gap:14px; flex-wrap:wrap; font-size:11.5px; color:var(--muted); margin-bottom:10px; }
  .legend span b { font-weight:800; }
  .up { color: var(--up); } .down { color: var(--down); } .new { color: var(--new); } .same { color: var(--same); }

  .tabnav { display:flex; gap:6px; flex-wrap:wrap; margin:16px 0 8px; border-bottom:1px solid var(--line); }
  .tabnav .tab { background:transparent; border:0; border-bottom:2px solid transparent; color:var(--muted); padding:9px 16px; cursor:pointer; font-weight:700; font-size:13.5px; margin-bottom:-1px; }
  .tabnav .tab:hover { color:var(--text); }
  .tabnav .tab.on { color:var(--accent); border-bottom-color:var(--accent); }
  .tabnav .tab.promo-tab { color:#fb7185; }
  .tabnav .tab.promo-tab.on { color:#fb7185; border-bottom-color:#fb7185; }
  .tabnav .tab.hb-tab { color:#22c55e; }
  .tabnav .tab.hb-tab.on { color:#22c55e; border-bottom-color:#22c55e; }
  .tabnav .tab.month-tab { color:#a78bfa; }
  .tabnav .tab.month-tab.on { color:#a78bfa; border-bottom-color:#a78bfa; }
  .month-hero { background:linear-gradient(135deg,rgba(167,139,250,.12),transparent); border:1px solid var(--line); border-left:4px solid #a78bfa; border-radius:14px; padding:16px 18px; margin-bottom:14px; }
  .month-hero .mh-badge { display:inline-block; font-size:11px; font-weight:800; color:#fff; background:linear-gradient(135deg,#7c3aed,#a78bfa); border-radius:999px; padding:3px 12px; margin-bottom:8px; }
  .month-hero h2 { margin:2px 0 4px; font-size:22px; font-weight:800; }
  .month-hero .mh-sub { font-size:12px; color:var(--muted); }
  .two-col { display:grid; grid-template-columns:1.4fr 1fr; gap:22px; align-items:start; }
  @media (max-width:900px){ .two-col { grid-template-columns:1fr; } }
  .avail-chip { display:inline-block; min-width:52px; text-align:center; font-weight:800; font-size:14px; color:#fff; border-radius:8px; padding:4px 8px; background:linear-gradient(135deg,#16a34a,#22c55e); }
  .st-badge { font-size:9px; font-weight:800; border-radius:5px; padding:1px 6px; }
  .st-available { background:rgba(34,197,94,.2); color:#22c55e; }
  .st-limited { background:rgba(234,179,8,.2); color:#eab308; }
  .st-almost { background:rgba(244,63,94,.2); color:#fb7185; }
  .mo-pills { display:flex; flex-wrap:wrap; gap:5px; }
  .mo-pill { font-size:10px; background:var(--bg2); border:1px solid var(--line); border-radius:6px; padding:2px 7px; color:var(--muted); }
  .mo-pill b { color:#22c55e; }
  .promo-badge { display:inline-block; font-size:9px; font-weight:800; color:#fff; background:linear-gradient(90deg,#f43f5e,#fb7185); border-radius:5px; padding:1px 5px; margin-left:6px; vertical-align:middle; }
  .promo-controls { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin:8px 0; }
  .promo-hotel { cursor:pointer; }
  .pct-chip { display:inline-block; min-width:52px; text-align:center; font-weight:800; font-size:14px; color:#fff; background:linear-gradient(135deg,#f43f5e,#fb7185); border-radius:8px; padding:4px 8px; }
  .pct-chip.fixed { background:linear-gradient(135deg,#8b5cf6,#a78bfa); }
  .promo-detail td { background:var(--bg2); }
  .deal-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:5px 0; border-bottom:1px solid var(--line); font-size:12px; }
  .deal-row:last-child { border-bottom:0; }
  .deal-row .dv { font-weight:800; color:#fb7185; min-width:70px; }
  .deal-row .dn { flex:1; color:var(--text); }
  .deal-row .dr { color:var(--muted); font-size:11px; }
  .deal-row .dd { color:var(--muted); font-size:11px; }
  .sec-title { font-size:14px; font-weight:800; color:var(--text); margin:18px 2px 8px; display:flex; align-items:center; gap:7px; }
  .sec-sub { font-size:11.5px; color:var(--muted); margin:0 2px 12px; }
  .bar-track { background:var(--line); border-radius:6px; height:9px; overflow:hidden; display:inline-block; vertical-align:middle; }
  .bar-fill { height:100%; background:linear-gradient(90deg,var(--accent),var(--accent2)); border-radius:6px; }
  .stat-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin:6px 0 8px; }
  .stat-card { background:linear-gradient(135deg,var(--card),var(--card2)); border:1px solid var(--line); border-radius:12px; padding:16px; text-align:center; }
  .stat-card .sv { font-size:30px; font-weight:800; color:var(--accent); }
  .stat-card .sl { font-size:12px; color:var(--muted); margin-top:4px; }
  .month-row { display:flex; align-items:center; gap:10px; margin:5px 0; }
  .month-row .ml { width:64px; font-size:12px; color:var(--muted); }
  .month-row .mt { flex:1; }
  .month-row .mp { width:52px; text-align:right; font-size:12px; font-weight:700; color:var(--text); }
  .month-row.peak .mp { color:var(--new); }
  .vchart { display:flex; align-items:flex-end; gap:6px; height:150px; }
  .vcol { flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; }
  .vcol .vv { font-size:10px; color:var(--muted); font-weight:700; margin-bottom:3px; }
  .vcol .bar { width:100%; max-width:46px; background:linear-gradient(180deg,var(--accent2),var(--accent)); border-radius:5px 5px 0 0; min-height:3px; }
  .vcol.peak .bar { background:linear-gradient(180deg,#fbbf24,#f59e0b); }
  .vlabels { display:flex; gap:6px; margin-top:6px; margin-bottom:6px; }
  .vlab { flex:1; text-align:center; font-size:10px; color:var(--muted); white-space:nowrap; }
  .season-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:22px; margin-top:8px; }
  .spark { display:flex; align-items:flex-end; gap:4px; height:90px; padding:8px 0; }
  .spark .sb { flex:1; background:linear-gradient(180deg,var(--accent2),var(--accent)); border-radius:4px 4px 0 0; min-height:3px; position:relative; }
  .spark .sb .sbv { position:absolute; top:-16px; left:0; right:0; text-align:center; font-size:9px; color:var(--muted); }
  .spark .sb .sbw { position:absolute; bottom:-16px; left:0; right:0; text-align:center; font-size:8px; color:var(--muted); }
  .movers-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:14px; }
  .mover-col h4 { font-size:12.5px; font-weight:800; margin:0 0 8px; }
  .rank-cols { display:grid; grid-template-columns: 1fr 1fr; gap: 0 40px; align-items:start; }
  @media (max-width: 900px) { .rank-cols { grid-template-columns: 1fr; gap:0; } }
  table { width:100%; border-collapse: collapse; }
  thead th {
    text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted);
    padding: 8px 10px; border-bottom:1px solid var(--line); position:sticky; top:0; background:var(--bg);
  }
  thead th.r { text-align:right; } thead th.c { text-align:center; }
  tbody tr { border-bottom:1px solid var(--line); }
  tbody tr:hover { background: var(--card2); }
  td { padding: 10px; font-size: 14px; vertical-align: middle; }
  td.rank { font-weight:800; font-size:15px; width:46px; color:var(--text); }
  td.rank .medal { font-size:16px; }
  td.change { width:74px; text-align:center; white-space:nowrap; font-weight:800; font-size:13px; }
  td.hotel { font-weight:600; }
  td.hotel .newbadge { font-size:9px; font-weight:800; color:#1a1205; background:var(--new); border-radius:5px; padding:1px 5px; margin-left:6px; vertical-align:middle; }
  td.city { color:var(--muted); font-size:13px; white-space:nowrap; }
  td.code { color:var(--muted); font-size:12px; font-family:'SFMono-Regular',Consolas,monospace; white-space:nowrap; }
  thead th.code { white-space:nowrap; }
  .rt-line { display:flex; align-items:center; gap:7px; padding:1px 0; }
  .rt-code { font-family:'SFMono-Regular',Consolas,monospace; font-size:10.5px; font-weight:700; color:var(--accent); background:var(--bg2); border:1px solid var(--line); border-radius:5px; padding:1px 6px; white-space:nowrap; }
  .topglow td.rank { color: var(--accent); }

  /* ── Ad / Announcement banners (3-up grid, image + 3-line copy) ── */
  #bannerZone { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:14px; }
  .ad-banner { position:relative; display:flex; flex-direction:column; background:linear-gradient(160deg, rgba(240,133,31,.13), rgba(240,133,31,.02)); border:1px solid rgba(240,133,31,.4); border-top:3px solid #F0851F; border-radius:12px; overflow:hidden; }
  .ad-banner .ab-disc { position:absolute; top:10px; left:10px; z-index:3; background:linear-gradient(135deg,#e8312b,#c0120c); color:#fff; font-size:16px; font-weight:900; line-height:1; padding:6px 11px; border-radius:9px; box-shadow:0 2px 7px rgba(192,18,12,.5); letter-spacing:.01em; }
  .ad-banner .ab-new { position:absolute; top:13px; right:-27px; z-index:3; transform:rotate(45deg); background:linear-gradient(135deg,#e8312b,#c0120c); color:#fff; font-size:11px; font-weight:900; letter-spacing:.09em; padding:4px 32px; box-shadow:0 2px 6px rgba(0,0,0,.28); }
  .ad-banner .ab-img { display:block; margin:0 auto; max-width:100%; width:auto; max-height:230px; height:auto; }
  .ad-banner .ab-img.ph { width:100%; height:190px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; background:linear-gradient(135deg,#1E2761,#0E1735); color:#fff; }
  .ad-banner .ab-img.ph span { font-size:30px; }
  .ad-banner .ab-img.ph b { font-size:14px; letter-spacing:.02em; }
  .ad-banner .ab-body { padding:12px 14px 13px; display:flex; flex-direction:column; flex:1; }
  .ad-banner .ab-tag { align-self:flex-start; background:#F0851F; color:#fff; font-size:10px; font-weight:800; padding:2px 8px; border-radius:20px; margin-bottom:7px; letter-spacing:.03em; }
  .ad-banner .ab-line { font-size:12px; color:var(--text); line-height:1.45; }
  .ad-banner .ab-line.first { font-size:14px; font-weight:800; color:var(--text); margin-bottom:3px; }
  .ad-banner .ab-hotel { margin-top:auto; padding-top:9px; border-top:1px solid var(--line); display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; font-size:13px; }
  .ad-banner .ab-code { font-family:'SFMono-Regular',Consolas,monospace; font-size:11px; font-weight:800; background:var(--bg2); border:1px solid var(--line); color:var(--accent); padding:2px 7px; border-radius:6px; align-self:center; }
  .ad-banner .ab-name { font-size:16px; font-weight:800; color:var(--text); letter-spacing:-.01em; }
  .ad-banner .ab-city { font-size:12px; color:var(--muted); }
  .ad-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; border:1.5px dashed var(--line); border-radius:12px; padding:18px 14px; color:var(--muted); font-size:13px; min-height:150px; background:rgba(255,255,255,.01); }
  .ad-empty b { color:var(--accent2); }
  @media(max-width:900px){ #bannerZone{grid-template-columns:1fr} }

  /* ── New-market supply showcase ── */
  .sc-hero { background:linear-gradient(135deg, rgba(59,130,246,.14), rgba(99,102,241,.04)); border:1px solid rgba(99,102,241,.35); border-left:4px solid var(--accent); border-radius:14px; padding:18px 20px; margin-bottom:14px; }
  .sc-hero .sc-badge { display:inline-block; background:var(--accent); color:#fff; font-size:11px; font-weight:800; padding:3px 10px; border-radius:20px; letter-spacing:.03em; }
  .sc-hero h2 { margin:9px 0 4px; font-size:20px; font-weight:800; color:var(--text); }
  .sc-hero p { margin:0; color:var(--muted); font-size:13px; }
  .sc-banners { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:14px; }
  .sc-kpis { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:14px; }
  .sc-kpi { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; text-align:center; }
  .sc-kpi .v { font-size:30px; font-weight:800; color:var(--text); letter-spacing:-.02em; }
  .sc-kpi .l { font-size:12px; color:var(--muted); font-weight:600; margin-top:3px; }
  .sc-card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin-bottom:14px; }
  .sc-card .sc-h { font-size:15px; font-weight:800; color:var(--text); margin-bottom:12px; }
  .sc-bar { display:grid; grid-template-columns:130px 1fr 46px; align-items:center; gap:10px; margin-bottom:7px; font-size:12px; }
  .sc-bar .nm { color:var(--text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sc-bar .tr { background:var(--bg2); border-radius:6px; height:12px; overflow:hidden; }
  .sc-bar .tr i { display:block; height:100%; background:linear-gradient(90deg,#3b82f6,#6366f1); border-radius:6px; }
  .sc-bar .tr i.gold { background:linear-gradient(90deg,#f0851f,#fbbf24); }
  .sc-bar .vn { text-align:right; color:var(--muted); font-weight:700; }
  .sc-note { font-size:11px; color:var(--muted); margin-top:8px; }
  .sc-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; }
  .sc-hotel { background:var(--bg2); border:1px solid var(--line); border-radius:12px; padding:13px 14px; }
  .sc-hotel .star { color:#fbbf24; font-size:12px; letter-spacing:1px; }
  .sc-hotel .hn { font-weight:700; color:var(--text); font-size:13px; margin:4px 0 2px; line-height:1.35; }
  .sc-hotel .hr { color:var(--muted); font-size:12px; }
  .sc-hotel .hc { font-family:'SFMono-Regular',Consolas,monospace; font-size:11px; color:var(--accent); margin-top:6px; }
  .sc-foot { color:var(--muted); font-size:11px; margin-top:8px; text-align:center; }
  @media(max-width:900px){ .sc-banners,.sc-kpis,.sc-grid{grid-template-columns:1fr} .sc-bar{grid-template-columns:100px 1fr 40px} }

  .insight-card {
    background: linear-gradient(135deg, var(--card), var(--card2));
    border:1px solid var(--line); border-left:4px solid var(--accent2);
    border-radius:14px; padding:14px 16px; margin:14px 0 4px; box-shadow:var(--shadow);
  }
  .insight-card .ic-title { font-size:13px; font-weight:800; color:var(--accent2); margin-bottom:10px; display:flex; align-items:center; gap:7px; }
  .insight-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:10px; }
  .insight-item { background:var(--bg2); border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
  .insight-item .lbl { font-size:10.5px; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; margin-bottom:4px; display:flex; align-items:center; gap:5px; }
  .insight-item .val { font-size:13.5px; font-weight:700; color:var(--text); line-height:1.35; }
  .insight-item .val small { font-weight:600; color:var(--muted); font-size:11.5px; }
  .insight-item .val .up { color:var(--up); } .insight-item .val .down { color:var(--down); }
  .rec-block { margin-top:14px; padding-top:12px; border-top:1px dashed var(--line); }
  .rec-block .rec-head { font-size:12px; font-weight:800; color:var(--accent); margin-bottom:8px; display:flex; align-items:center; gap:6px; }
  .rec-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:8px; }
  .rec-item { background:var(--bg2); border:1px solid var(--line); border-left:3px solid var(--accent); border-radius:9px; padding:9px 12px; font-size:12.5px; color:var(--text); line-height:1.5; }
  .rec-item b { color:var(--accent2); }
  @media (max-width: 560px) {
    td.code { display:none; } thead th.code { display:none; }
  }

  .empty { text-align:center; color:var(--muted); padding:40px 0; font-size:14px; }
  footer { margin-top: 26px; font-size:11px; color:var(--muted); text-align:center; line-height:1.7; }
  .disclaimer { margin-top:8px; font-size:10.5px; color:var(--muted); opacity:.8; }
  @media (max-width: 560px) {
    td.city { display:none; } thead th.city { display:none; }
    .brand h1 { font-size:16px; }
  }
</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">
      <div class="logo">🏨</div>
      <div>
        <h1 data-i18n="title">Weekly Top-Selling Hotels</h1>
        <div class="sub" data-i18n="subtitle">by OhMyHotel · Booking-based weekly ranking</div>
      </div>
    </div>
    <div class="top-actions">
      <div class="visit-counter" id="visitCounter" title="Total visits">👁 <b id="visitNum">99</b></div>
      <div class="lang-toggle">
        <button id="langKo" onclick="setLang('ko')">한국어</button>
        <button id="langEn" class="on" onclick="setLang('en')">EN</button>
        <button id="langZh" onclick="setLang('zh')">中文</button>
        <button id="langVi" onclick="setLang('vi')">VI</button>
      </div>
      <button class="btn" id="themeBtn" onclick="toggleTheme()">🌙 <span data-i18n="dark">Dark</span></button>
    </div>
  </header>

  <div class="period-bar">
    <span class="tag" data-i18n="weekTag">This Week</span>
    <span class="range" id="periodRange"></span>
    <span class="pill" data-i18n="basis">Booking date basis · updated weekly</span>
  </div>

  <div class="controls">
    <div class="country-pills" id="countryPills"></div>
  </div>

  <div class="tabnav" id="tabNav">
    <button class="tab on" data-view="hotels" onclick="showView('hotels')" data-i18n="tabHotels">Hotels</button>
    <button class="tab showcase-tab" data-view="showcase" onclick="showView('showcase')" data-i18n="tabShowcase">Inventory</button>
    <button class="tab promo-tab" data-view="promos" onclick="showView('promos')" data-i18n="tabPromos">Promotions</button>
    <button class="tab hb-tab" data-view="hardblock" onclick="showView('hardblock')" data-i18n="tabHardblock">Preferred Hotels</button>
    <button class="tab" data-view="cities" onclick="showView('cities')" data-i18n="tabCities">Cities</button>
    <button class="tab" data-view="season" onclick="showView('season')" data-i18n="tabSeason">Seasonality</button>
  </div>

  <div id="viewHotels" class="view">
  <div id="bannerZone"></div>
  <div class="insight-card" id="insightCard"></div>
  <div class="controls">
    <select id="cityFilter" onchange="render()"></select>
    <input type="search" id="searchBox" oninput="render()" placeholder="Search hotel...">
    <select id="changeFilter" onchange="render()">
      <option value="all" data-i18n="fltAll">All movements</option>
      <option value="up" data-i18n="fltUp">▲ Up only</option>
      <option value="down" data-i18n="fltDown">▼ Down only</option>
      <option value="new" data-i18n="fltNew">NEW only</option>
    </select>
    <button id="dlBtn" class="dlbtn" onclick="downloadExcel()" title="Excel"><span style="font-size:14px">⬇</span> <span data-i18n="dlExcel">Download Excel</span></button>
  </div>

  <div class="legend">
    <span><b class="up">▲ N</b> <span data-i18n="legUp">up N ranks</span></span>
    <span><b class="down">▼ N</b> <span data-i18n="legDown">down N ranks</span></span>
    <span><b class="new">NEW</b> <span data-i18n="legNew">new entry</span></span>
    <span><b class="same">=</b> <span data-i18n="legSame">no change</span></span>
  </div>
  <div class="meta-row" id="metaRow"></div>

  <div class="rank-cols">
    <table>
      <thead>
        <tr>
          <th class="r">#</th>
          <th class="c" data-i18n="thChange">Change</th>
          <th data-i18n="thHotel">Hotel</th>
          <th class="code" data-i18n="thCode">Code</th>
          <th class="city" data-i18n="thCity">City</th>
        </tr>
      </thead>
      <tbody id="tbodyL"></tbody>
    </table>
    <table id="tableR">
      <thead>
        <tr>
          <th class="r">#</th>
          <th class="c" data-i18n="thChange">Change</th>
          <th data-i18n="thHotel">Hotel</th>
          <th class="code" data-i18n="thCode">Code</th>
          <th class="city" data-i18n="thCity">City</th>
        </tr>
      </thead>
      <tbody id="tbodyR"></tbody>
    </table>
  </div>
  <div class="empty" id="emptyMsg" style="display:none" data-i18n="noResult">No hotels match your filter.</div>
  </div>

  <div id="viewShowcase" class="view" style="display:none"></div>
  <div id="viewMonthly" class="view" style="display:none"></div>
  <div id="viewPromos" class="view" style="display:none"></div>
  <div id="viewHardblock" class="view" style="display:none"></div>
  <div id="viewCities" class="view" style="display:none"></div>
  <div id="viewSeason" class="view" style="display:none"></div>

  <footer>
    <div data-i18n="footer">© OhMyHotel — Weekly top-selling hotel rankings shared with our valued partners.</div>
    <div class="disclaimer" data-i18n="disclaimer">Rankings reflect relative booking volume for the period. Figures are indicative and exclude confidential commercial data.</div>
    <div id="genStamp" style="margin-top:4px;"></div>
  </footer>
</div>

<script>
const DATA = ${json};
const I18N = {
  en: {
    title:'Weekly Top-Selling Hotels', subtitle:'by OhMyHotel · Booking-based weekly ranking',
    weekTag:'This Week', basis:'Booking date basis · updated weekly', dark:'Dark', light:'Light',
    fltAll:'All movements', fltUp:'▲ Up only', fltDown:'▼ Down only', fltNew:'NEW only',
    dlExcel:'Download Excel', colRank:'Rank',
    legUp:'up N ranks', legDown:'down N ranks', legNew:'new entry', legSame:'no change',
    thChange:'Change', thHotel:'Hotel', thCode:'Code', thLegacy:'Legacy Code', thCity:'City', noResult:'No hotels match your filter.',
    allCities:'All cities', search:'Search hotel...',
    footer:'© OhMyHotel — Weekly top-selling hotel rankings shared with our valued partners.',
    disclaimer:'Rankings reflect relative booking volume for the period. Figures are indicative and exclude confidential commercial data.',
    showing:'Showing', of:'of', hotels:'hotels', gen:'Generated', newTxt:'NEW',
    adEmpty:'Advertising space available', adEmptyHint:'Feature your new property or promotion here — contact your OMH manager.',
    insTitle:'Market Insights', insTop:'#1 This Week', insClimber:'Biggest Climber', insFaller:'Biggest Drop',
    insNew:'New Entries', insHotCity:'Most-Booked City', insRising:'Rising City', ranks:'ranks', entries:'entries', hotelsIn:'hotels in top', riseUnit:'hotels rising', riseCum:'▲{n} ranks total',
    recTitle:'Recommended Actions for Partners',
    recRisingCity:'🔥 <b>{city}</b> has {n} hotels climbing the ranks — expand inventory & marketing focus here before competitors.',
    recClimber:'🚀 <b>{hotel}</b> ({city}) jumped +{n} ranks — secure allocation and give it featured placement while momentum lasts.',
    recNew:'✨ {n} new hotel(s) entered the top list (e.g. {hotel}) — early-mover advantage; onboard/feature them now.',
    recHotCity:'📍 <b>{city}</b> holds {n} of the top hotels — keep strong coverage & competitive rates in this core hub.',
    recFaller:'⚠️ <b>{hotel}</b> fell {n} ranks — review rate competitiveness or rebalance promotion to recover.',
    recTop:'🏆 <b>{hotel}</b> ({city}) stays #1 — a proven bestseller; prioritize availability & visibility.',
    tabHotels:'Hotels', tabCities:'Cities', tabSeason:'Seasonality', tabTrends:'Trends',
    tabShowcase:'Inventory', scBadge:'New Market', scTitle:'Available Inventory', scSub:'Our live, sellable supply in this emerging market — ready for you to promote.', scKpiHotels:'Sellable hotels', scKpiRegions:'Cities / regions', scKpi5star:'5-star hotels', scRegions:'Top regions by supply', scRegNote:'All approved & sellable now via OMH.', scStars:'By star rating', scFeatured:'Featured 5-star hotels', scFoot:'Inventory sourced live from OMH (ELLIS). Booking rankings will appear once demand builds.',
    cityRankTitle:'City Ranking', cityRankSub:'Cities by relative demand this week · WoW rank change · share of country',
    thShare:'Share', thHotels:'Hotels', thCity2:'City',
    seasonTitle:'When Travelers Stay', checkinTitle:'Check-in Month Distribution', checkinSub:'Share of stays by check-in month (this week bookings)',
    leadLbl:'Avg Lead Time', losLbl:'Avg Length of Stay', days:'days', nights:'nights',
    losDistTitle:'🛏 Length of Stay', losDistSub:'Share of bookings by nights stayed', losUnit:'nights',
    leadDistTitle:'⏱ Booking Lead Time', leadDistSub:'How far ahead travelers book (days before check-in)', leadUnit:'days',
    dowTitle:'📆 Check-in Day Pattern', dowSub:'Share of stays starting on each weekday', dowNames:'Sun,Mon,Tue,Wed,Thu,Fri,Sat',
    demandTitle:'Demand Index', demandSub:'Weekly booking momentum (first week = 100) · relative, no absolute volumes',
    chainTitle:'Chain / Brand Momentum', chainSub:'Hotel chains by relative demand · WoW rank change', thChain:'Chain / Brand',
    moversTitle:'Movers Board', climbersLbl:'🚀 Top Climbers', newcomersLbl:'✨ New Entries', fallersLbl:'📉 Top Drops', noData:'No data',
    tabPromos:'Promotions', promoTitle:'Active Promotions', promoSub:'Live deals you can promote now · sorted by best discount · updated weekly',
    thDiscount:'Discount', thPromoCount:'Promos', thStay:'Stay Period', promoUpTo:'up to', promoFixed:'Special', promoHotelsWith:'hotels on promotion', promoMax:'max discount',
    dealRoom:'Room', dealStay:'Stay', dealRoomCode:'Room Type Code', dealRatePlan:'Rate Plan Code', promoAllCities:'All cities', dlPromos:'⬇ CSV', dlXlsx:'⬇ Excel', dlLoading:'Preparing…',
    tabHardblock:'Preferred Hotels', hbTitle:'Preferred / Recommended Hotels', hbSub:'Handpicked properties we recommend prioritizing — great choices to feature & sell · updated weekly',
    hbRooms:'rooms available', hbHotels:'hotels', hbAlmost:'almost sold out', thAvail:'Available', thTotal:'Allotment', thRoomTypes:'Room Types', thByMonth:'By Month', thRoomType:'Room Type',
    stAvailable:'Available', stLimited:'Limited', stAlmost:'Almost gone',
    hbRecTitle:'Why These Hotels', hbRecAvail:'✅ Handpicked properties we recommend prioritizing for your customers.',
    hbRecAlmost:'🔥 {n} hotels are almost sold out — secure these for your customers now before they close.',
    hbRecPeak:'📅 Peak availability in {month} ({rooms} rooms) — plan campaigns around this window.',
    hbRecCity:'📍 {city} has the most recommended hotels ({rooms}).',
    tabMonthly:'Monthly Review', monthBadge:'📅 Monthly Review', monthBasis:'Based on completed stays (check-out)', monthViewable:'this month’s review of the previous month',
    monthTopHotels:'Top Hotels of the Month', monthTopHotelsSub:'Most-stayed hotels · rank change vs prior month', monthTopCitiesT:'Top Destinations', monthTopCitiesSub:'By share of stays · vs prior month',
    monthHi:'Month Highlights', hiTopHotel:'#1 Hotel', hiTopCity:'Top City', hiRiser:'Biggest Riser', hiNew:'New in Top 30',
    monthNamesFull:'January,February,March,April,May,June,July,August,September,October,November,December',
    csvHotel:'Hotel', csvCode:'Code', csvLegacy:'Legacy Code', csvCity:'City', csvPromo:'Promotion', csvDiscount:'Discount', csvRoom:'Room Type', csvRoomCode:'Room Type Code', csvRatePlan:'Rate Plan Code', csvStayFrom:'Stay From', csvStayTo:'Stay To'
  },
  ko: {
    title:'주간 인기 호텔 랭킹', subtitle:'by OhMyHotel · 부킹 기준 주간 순위',
    weekTag:'이번 주', basis:'부킹데이트 기준 · 매주 업데이트', dark:'다크', light:'라이트',
    fltAll:'전체 변동', fltUp:'▲ 상승만', fltDown:'▼ 하락만', fltNew:'신규만',
    dlExcel:'엑셀 다운로드', colRank:'순위',
    legUp:'N계단 상승', legDown:'N계단 하락', legNew:'신규 진입', legSame:'변동 없음',
    thChange:'변동', thHotel:'호텔', thCode:'코드', thLegacy:'레거시 코드', thCity:'도시', noResult:'조건에 맞는 호텔이 없습니다.',
    allCities:'전체 도시', search:'호텔 검색...',
    footer:'© OhMyHotel — 파트너사와 공유하는 주간 인기 호텔 랭킹입니다.',
    disclaimer:'순위는 해당 기간의 상대적 예약량을 반영하며, 기밀 상업 데이터는 포함하지 않습니다.',
    showing:'표시', of:'/', hotels:'개', gen:'생성', newTxt:'신규',
    adEmpty:'이 자리에 광고를 받습니다', adEmptyHint:'신규 등록·프로모션을 이곳에 노출하세요 — OMH 담당자에게 문의.',
    insTitle:'마켓 인사이트', insTop:'이번 주 1위', insClimber:'최대 상승', insFaller:'최대 하락',
    insNew:'신규 진입', insHotCity:'최다 예약 도시', insRising:'급상승 도시', ranks:'계단', entries:'곳', hotelsIn:'개 호텔 (상위권)', riseUnit:'개 호텔 상승', riseCum:'누적 ▲{n}계단',
    recTitle:'파트너 권장 대응',
    recRisingCity:'🔥 <b>{city}</b>에서 {n}개 호텔이 순위 상승 중 — 경쟁사보다 먼저 이 지역 인벤토리 확보 및 마케팅 집중을 권장합니다.',
    recClimber:'🚀 <b>{hotel}</b>({city})가 +{n}계단 급상승 — 상승세가 유지될 때 물량 확보 및 상단 노출(피처링)을 권장합니다.',
    recNew:'✨ 신규 호텔 {n}곳 진입(예: {hotel}) — 선점 기회입니다. 지금 등록·노출을 늘리세요.',
    recHotCity:'📍 <b>{city}</b>에 상위 호텔 {n}곳 집중 — 핵심 허브인 만큼 커버리지와 가격 경쟁력을 유지하세요.',
    recFaller:'⚠️ <b>{hotel}</b> {n}계단 하락 — 요율 경쟁력 점검 또는 프로모션 재조정으로 회복을 노리세요.',
    recTop:'🏆 <b>{hotel}</b>({city}) 1위 유지 — 검증된 베스트셀러입니다. 재고·노출을 우선 확보하세요.',
    tabHotels:'호텔', tabCities:'도시', tabSeason:'시즌성', tabTrends:'트렌드',
    tabShowcase:'인벤토리', scBadge:'신규 시장', scTitle:'판매 가능 인벤토리', scSub:'이 신규 시장에서 지금 바로 판매 가능한 OMH 실시간 공급 — 홍보에 활용하세요.', scKpiHotels:'판매 가능 호텔', scKpiRegions:'도시 / 지역', scKpi5star:'5성 호텔', scRegions:'공급 상위 지역', scRegNote:'모두 승인 완료 · OMH에서 즉시 판매 가능.', scStars:'성급 분포', scFeatured:'대표 5성 호텔', scFoot:'인벤토리는 OMH(ELLIS)에서 실시간 수집. 부킹 랭킹은 수요가 쌓이면 표시됩니다.',
    cityRankTitle:'도시 랭킹', cityRankSub:'이번 주 상대 수요 기준 도시 순위 · 전주 대비 변동 · 국가 내 비중',
    thShare:'비중', thHotels:'호텔수', thCity2:'도시',
    seasonTitle:'여행객은 언제 묵나', checkinTitle:'체크인月 분포', checkinSub:'체크인 月별 숙박 비중 (이번 주 예약 기준)',
    leadLbl:'평균 리드타임', losLbl:'평균 숙박일수', days:'일', nights:'박',
    losDistTitle:'🛏 숙박일수 분포', losDistSub:'숙박 박수별 예약 비중', losUnit:'박',
    leadDistTitle:'⏱ 예약 리드타임 분포', leadDistSub:'체크인 며칠 전에 예약하는지 (일)', leadUnit:'일',
    dowTitle:'📆 체크인 요일 패턴', dowSub:'요일별 투숙 시작 비중', dowNames:'일,월,화,수,목,금,토',
    demandTitle:'수요 지수', demandSub:'주간 예약 모멘텀 (첫 주 = 100) · 상대 지수, 절대 물량 비노출',
    chainTitle:'체인/브랜드 모멘텀', chainSub:'상대 수요 기준 호텔 체인 순위 · 전주 대비 변동', thChain:'체인/브랜드',
    moversTitle:'무버스 보드', climbersLbl:'🚀 급상승', newcomersLbl:'✨ 신규 진입', fallersLbl:'📉 급락', noData:'데이터 없음',
    tabPromos:'프로모션', promoTitle:'진행 중 프로모션', promoSub:'지금 바로 판매·홍보 가능한 라이브 딜 · 최대 할인순 · 매주 업데이트',
    thDiscount:'할인', thPromoCount:'프로모션', thStay:'투숙 기간', promoUpTo:'최대', promoFixed:'특가', promoHotelsWith:'개 호텔 프로모션 중', promoMax:'최대 할인',
    dealRoom:'룸타입', dealStay:'투숙', dealRoomCode:'룸타입코드', dealRatePlan:'레이트플랜코드', promoAllCities:'전체 도시', dlPromos:'⬇ CSV', dlXlsx:'⬇ 엑셀', dlLoading:'준비 중…',
    tabHardblock:'추천 호텔', hbTitle:'추천 호텔 (Preferred)', hbSub:'저희가 우선 추천드리는 엄선 호텔 — 노출·판매하기 좋은 상품 · 매주 업데이트',
    hbRooms:'실 판매가능', hbHotels:'개 호텔', hbAlmost:'개 마감임박', thAvail:'가능 재고', thTotal:'보장 블록', thRoomTypes:'룸타입', thByMonth:'월별', thRoomType:'룸타입',
    stAvailable:'여유', stLimited:'제한적', stAlmost:'마감임박',
    hbRecTitle:'추천 이유', hbRecAvail:'✅ 고객에게 우선 추천하기 좋은 엄선된 호텔입니다. 적극 노출·판매를 권장합니다.',
    hbRecAlmost:'🔥 {n}개 호텔이 마감 임박 — 마감 전에 고객 물량을 지금 확보하세요.',
    hbRecPeak:'📅 {month}에 재고 가장 많음({rooms}실) — 이 시기 캠페인 기획을 권장합니다.',
    hbRecCity:'📍 {city}에 추천 호텔이 가장 많습니다({rooms}).',
    tabMonthly:'월간 리뷰', monthBadge:'📅 월간 리뷰', monthBasis:'체크아웃(투숙 완료) 기준', monthViewable:'전달 실적을 이번 달 내내 조회',
    monthTopHotels:'이달의 Top 호텔', monthTopHotelsSub:'투숙 많은 호텔 · 전월 대비 순위 변동', monthTopCitiesT:'Top 목적지', monthTopCitiesSub:'투숙 비중순 · 전월 대비',
    monthHi:'이달의 하이라이트', hiTopHotel:'1위 호텔', hiTopCity:'Top 도시', hiRiser:'최대 상승', hiNew:'Top30 신규',
    monthNamesFull:'1월,2월,3월,4월,5월,6월,7월,8월,9월,10월,11월,12월',
    csvHotel:'호텔', csvCode:'코드', csvLegacy:'레거시 코드', csvCity:'도시', csvPromo:'프로모션', csvDiscount:'할인', csvRoom:'룸타입', csvRoomCode:'룸타입코드', csvRatePlan:'레이트플랜코드', csvStayFrom:'투숙시작', csvStayTo:'투숙종료'
  },
  zh: {
    title:'每周热销酒店排行榜', subtitle:'by OhMyHotel · 基于预订的每周排名',
    weekTag:'本周', basis:'预订日期基准 · 每周更新', dark:'深色', light:'浅色',
    fltAll:'全部变动', fltUp:'▲ 仅上升', fltDown:'▼ 仅下降', fltNew:'仅新进榜',
    dlExcel:'下载 Excel', colRank:'排名',
    legUp:'上升N位', legDown:'下降N位', legNew:'新进榜', legSame:'无变动',
    thChange:'变动', thHotel:'酒店', thCode:'编号', thLegacy:'旧编号', thCity:'城市', noResult:'没有符合条件的酒店。',
    allCities:'全部城市', search:'搜索酒店...',
    footer:'© OhMyHotel — 与合作伙伴共享的每周热销酒店排行榜。',
    disclaimer:'排名反映该期间的相对预订量，为指示性数据，不含机密商业信息。',
    showing:'显示', of:'/', hotels:'家', gen:'生成', newTxt:'新',
    adEmpty:'此处可投放广告', adEmptyHint:'在此展示您的新上线或促销 — 请联系 OMH 团队。',
    insTitle:'市场洞察', insTop:'本周第一', insClimber:'最大上升', insFaller:'最大下降',
    insNew:'新进榜', insHotCity:'预订最多城市', insRising:'上升最快城市', ranks:'位', entries:'家', hotelsIn:'家酒店（前列）', riseUnit:'家酒店上升', riseCum:'累计▲{n}位',
    recTitle:'给合作伙伴的建议',
    recRisingCity:'🔥 <b>{city}</b> 有 {n} 家酒店排名上升 — 建议抢先扩充该地区库存并加强营销。',
    recClimber:'🚀 <b>{hotel}</b>（{city}）上升 +{n} 位 — 趁势头正旺，建议锁定配额并给予首页推荐位。',
    recNew:'✨ {n} 家新酒店进榜（例：{hotel}）— 抢占先机，建议现在上架并加强曝光。',
    recHotCity:'📍 <b>{city}</b> 集中了 {n} 家上榜酒店 — 作为核心枢纽，请保持覆盖与价格竞争力。',
    recFaller:'⚠️ <b>{hotel}</b> 下降 {n} 位 — 建议检查价格竞争力或调整促销以恢复。',
    recTop:'🏆 <b>{hotel}</b>（{city}）稳居第一 — 经过验证的畅销酒店，请优先保障库存与曝光。',
    tabHotels:'酒店', tabCities:'城市', tabSeason:'季节性', tabTrends:'趋势',
    tabShowcase:'库存', scBadge:'新市场', scTitle:'可售库存', scSub:'我们在该新兴市场的实时可售供给——欢迎推广。', scKpiHotels:'可售酒店', scKpiRegions:'城市 / 地区', scKpi5star:'五星酒店', scRegions:'供给最多地区', scRegNote:'均已审核 · 可通过 OMH 立即销售。', scStars:'星级分布', scFeatured:'精选五星酒店', scFoot:'库存实时来自 OMH（ELLIS）。需求形成后将显示预订排名。',
    cityRankTitle:'城市排行', cityRankSub:'按本周相对需求的城市排名 · 环比排名变动 · 国家内占比',
    thShare:'占比', thHotels:'酒店数', thCity2:'城市',
    seasonTitle:'旅客何时入住', checkinTitle:'入住月份分布', checkinSub:'各入住月份的住宿占比（本周预订）',
    leadLbl:'平均提前预订', losLbl:'平均住宿天数', days:'天', nights:'晚',
    losDistTitle:'🛏 住宿天数分布', losDistSub:'按住宿晚数的预订占比', losUnit:'晚',
    leadDistTitle:'⏱ 预订提前期分布', leadDistSub:'入住前多少天预订（天）', leadUnit:'天',
    dowTitle:'📆 入住星期规律', dowSub:'各星期入住的占比', dowNames:'日,一,二,三,四,五,六',
    demandTitle:'需求指数', demandSub:'每周预订势头（首周=100）· 相对指数，不含绝对量',
    chainTitle:'连锁/品牌势头', chainSub:'按相对需求的酒店连锁排名 · 环比变动', thChain:'连锁/品牌',
    moversTitle:'变动榜', climbersLbl:'🚀 上升最快', newcomersLbl:'✨ 新进榜', fallersLbl:'📉 下降最快', noData:'无数据',
    tabPromos:'促销', promoTitle:'进行中的促销', promoSub:'现在即可推广销售的实时优惠 · 按最大折扣排序 · 每周更新',
    thDiscount:'折扣', thPromoCount:'促销数', thStay:'入住期间', promoUpTo:'最高', promoFixed:'特惠', promoHotelsWith:'家酒店促销中', promoMax:'最大折扣',
    dealRoom:'房型', dealStay:'入住', promoAllCities:'全部城市', dlPromos:'⬇ CSV', dlXlsx:'⬇ Excel', dlLoading:'准备中…',
    tabHardblock:'推荐酒店', hbTitle:'推荐酒店 (Preferred)', hbSub:'我们优先推荐的精选酒店 — 适合优先展示与销售 · 每周更新',
    hbRooms:'间可售', hbHotels:'家酒店', hbAlmost:'家即将售罄', thAvail:'可售', thTotal:'配额', thRoomTypes:'房型', thByMonth:'按月', thRoomType:'房型',
    stAvailable:'充足', stLimited:'有限', stAlmost:'即将售罄',
    hbRecTitle:'推荐理由', hbRecAvail:'✅ 值得优先向客户推荐的精选酒店，建议积极展示与销售。',
    hbRecAlmost:'🔥 {n} 家酒店即将售罄 — 请在关闭前为客户锁定房源。',
    hbRecPeak:'📅 {month} 房源最多（{rooms} 间）— 建议围绕该时段策划活动。',
    hbRecCity:'📍 {city} 的推荐酒店最多（{rooms}）。',
    tabMonthly:'月度回顾', monthBadge:'📅 月度回顾', monthBasis:'基于已完成入住（退房）', monthViewable:'本月回顾上月业绩',
    monthTopHotels:'本月热门酒店', monthTopHotelsSub:'入住最多的酒店 · 环比排名变动', monthTopCitiesT:'热门目的地', monthTopCitiesSub:'按入住占比 · 环比',
    monthHi:'本月亮点', hiTopHotel:'第一酒店', hiTopCity:'热门城市', hiRiser:'最大上升', hiNew:'Top30新进',
    monthNamesFull:'1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月',
    csvHotel:'酒店', csvCode:'编号', csvLegacy:'旧编号', csvCity:'城市', csvPromo:'促销', csvDiscount:'折扣', csvRoom:'房型', csvStayFrom:'入住开始', csvStayTo:'入住结束'
  },
  vi: {
    title:'Khách sạn bán chạy trong tuần', subtitle:'by OhMyHotel · Xếp hạng tuần theo lượng đặt phòng',
    weekTag:'Tuần này', basis:'Theo ngày đặt · cập nhật hàng tuần', dark:'Tối', light:'Sáng',
    fltAll:'Tất cả biến động', fltUp:'▲ Chỉ tăng', fltDown:'▼ Chỉ giảm', fltNew:'Chỉ MỚI',
    dlExcel:'Tải Excel', colRank:'Hạng',
    legUp:'tăng N hạng', legDown:'giảm N hạng', legNew:'mới vào bảng', legSame:'không đổi',
    thChange:'Biến động', thHotel:'Khách sạn', thCode:'Mã', thLegacy:'Mã cũ', thCity:'Thành phố', noResult:'Không có khách sạn phù hợp bộ lọc.',
    allCities:'Tất cả thành phố', search:'Tìm khách sạn...',
    footer:'© OhMyHotel — Xếp hạng khách sạn bán chạy hàng tuần chia sẻ cùng đối tác.',
    disclaimer:'Xếp hạng phản ánh lượng đặt phòng tương đối trong kỳ. Số liệu mang tính tham khảo, không bao gồm dữ liệu thương mại mật.',
    showing:'Hiển thị', of:'/', hotels:'khách sạn', gen:'Tạo lúc', newTxt:'MỚI',
    adEmpty:'Còn trống vị trí quảng cáo', adEmptyHint:'Giới thiệu khách sạn mới hoặc khuyến mãi tại đây — liên hệ quản lý OMH.',
    insTitle:'Thông tin thị trường', insTop:'Số 1 tuần này', insClimber:'Tăng mạnh nhất', insFaller:'Giảm mạnh nhất',
    insNew:'Mới vào bảng', insHotCity:'Thành phố đặt nhiều nhất', insRising:'Thành phố tăng nhanh', ranks:'hạng', entries:'khách sạn', hotelsIn:'khách sạn (top)', riseUnit:'khách sạn tăng hạng', riseCum:'▲{n} hạng tổng',
    recTitle:'Khuyến nghị cho đối tác',
    recRisingCity:'🔥 <b>{city}</b> có {n} khách sạn đang tăng hạng — nên mở rộng kho phòng & tập trung marketing trước đối thủ.',
    recClimber:'🚀 <b>{hotel}</b> ({city}) tăng +{n} hạng — hãy chốt phân bổ và cho vị trí nổi bật khi còn đà.',
    recNew:'✨ {n} khách sạn mới vào bảng (vd: {hotel}) — lợi thế đi trước; hãy lên sàn/giới thiệu ngay.',
    recHotCity:'📍 <b>{city}</b> chiếm {n} khách sạn top — giữ độ phủ & giá cạnh tranh ở trung tâm này.',
    recFaller:'⚠️ <b>{hotel}</b> giảm {n} hạng — xem lại giá hoặc điều chỉnh khuyến mãi để phục hồi.',
    recTop:'🏆 <b>{hotel}</b> ({city}) giữ số 1 — khách sạn bán chạy đã kiểm chứng; ưu tiên kho phòng & hiển thị.',
    tabHotels:'Khách sạn', tabCities:'Thành phố', tabSeason:'Mùa vụ', tabTrends:'Xu hướng',
    tabShowcase:'Kho phòng', scBadge:'Thị trường mới', scTitle:'Kho phòng khả dụng', scSub:'Nguồn cung trực tiếp, sẵn bán của OMH tại thị trường mới nổi này — sẵn sàng để bạn quảng bá.', scKpiHotels:'Khách sạn sẵn bán', scKpiRegions:'Thành phố / khu vực', scKpi5star:'Khách sạn 5 sao', scRegions:'Khu vực nhiều nguồn cung nhất', scRegNote:'Tất cả đã duyệt · bán ngay qua OMH.', scStars:'Theo hạng sao', scFeatured:'Khách sạn 5 sao nổi bật', scFoot:'Kho phòng lấy trực tiếp từ OMH (ELLIS). Xếp hạng đặt phòng sẽ hiện khi có nhu cầu.',
    cityRankTitle:'Xếp hạng thành phố', cityRankSub:'Thành phố theo nhu cầu tương đối tuần này · biến động hạng so tuần trước · tỷ trọng trong nước',
    thShare:'Tỷ trọng', thHotels:'Số KS', thCity2:'Thành phố',
    seasonTitle:'Du khách lưu trú khi nào', checkinTitle:'Phân bố tháng nhận phòng', checkinSub:'Tỷ trọng lưu trú theo tháng nhận phòng (đặt trong tuần này)',
    leadLbl:'Đặt trước TB', losLbl:'Số đêm lưu trú TB', days:'ngày', nights:'đêm',
    losDistTitle:'🛏 Số đêm lưu trú', losDistSub:'Tỷ trọng đặt theo số đêm', losUnit:'đêm',
    leadDistTitle:'⏱ Thời gian đặt trước', leadDistSub:'Du khách đặt trước bao lâu (ngày trước khi nhận phòng)', leadUnit:'ngày',
    dowTitle:'📆 Mẫu hình ngày nhận phòng', dowSub:'Tỷ trọng lưu trú bắt đầu theo thứ', dowNames:'CN,T2,T3,T4,T5,T6,T7',
    demandTitle:'Chỉ số nhu cầu', demandSub:'Đà đặt phòng theo tuần (tuần đầu = 100) · chỉ số tương đối, không có số tuyệt đối',
    chainTitle:'Đà chuỗi / thương hiệu', chainSub:'Chuỗi khách sạn theo nhu cầu tương đối · biến động so tuần trước', thChain:'Chuỗi / thương hiệu',
    moversTitle:'Bảng biến động', climbersLbl:'🚀 Tăng mạnh nhất', newcomersLbl:'✨ Mới vào bảng', fallersLbl:'📉 Giảm mạnh nhất', noData:'Không có dữ liệu',
    tabPromos:'Khuyến mãi', promoTitle:'Khuyến mãi đang chạy', promoSub:'Ưu đãi trực tiếp bạn có thể bán ngay · sắp theo giảm giá tốt nhất · cập nhật hàng tuần',
    thDiscount:'Giảm giá', thPromoCount:'Khuyến mãi', thStay:'Thời gian lưu trú', promoUpTo:'tối đa', promoFixed:'Đặc biệt', promoHotelsWith:'khách sạn đang khuyến mãi', promoMax:'giảm tối đa',
    dealRoom:'Phòng', dealStay:'Lưu trú', dealRoomCode:'Mã loại phòng', dealRatePlan:'Mã gói giá', promoAllCities:'Tất cả thành phố', dlPromos:'⬇ CSV', dlXlsx:'⬇ Excel', dlLoading:'Đang chuẩn bị…',
    tabHardblock:'Khách sạn đề xuất', hbTitle:'Khách sạn đề xuất (Preferred)', hbSub:'Những khách sạn chọn lọc chúng tôi khuyên ưu tiên — lựa chọn tốt để giới thiệu & bán · cập nhật hàng tuần',
    hbRooms:'phòng khả dụng', hbHotels:'khách sạn', hbAlmost:'sắp hết phòng', thAvail:'Khả dụng', thTotal:'Phân bổ', thRoomTypes:'Loại phòng', thByMonth:'Theo tháng', thRoomType:'Loại phòng',
    stAvailable:'Còn phòng', stLimited:'Hạn chế', stAlmost:'Sắp hết',
    hbRecTitle:'Vì sao chọn các khách sạn này', hbRecAvail:'✅ Khách sạn chọn lọc nên ưu tiên cho khách của bạn.',
    hbRecAlmost:'🔥 {n} khách sạn sắp hết phòng — hãy giữ chỗ cho khách trước khi đóng.',
    hbRecPeak:'📅 Nhiều phòng nhất vào {month} ({rooms} phòng) — nên lên chiến dịch quanh thời điểm này.',
    hbRecCity:'📍 {city} có nhiều khách sạn đề xuất nhất ({rooms}).',
    tabMonthly:'Đánh giá tháng', monthBadge:'📅 Đánh giá tháng', monthBasis:'Dựa trên lượt lưu trú đã hoàn tất (trả phòng)', monthViewable:'đánh giá tháng trước trong tháng này',
    monthTopHotels:'Khách sạn hàng đầu trong tháng', monthTopHotelsSub:'Khách sạn lưu trú nhiều · biến động hạng so tháng trước', monthTopCitiesT:'Điểm đến hàng đầu', monthTopCitiesSub:'Theo tỷ trọng lưu trú · so tháng trước',
    monthHi:'Điểm nổi bật trong tháng', hiTopHotel:'KS số 1', hiTopCity:'Thành phố top', hiRiser:'Tăng mạnh nhất', hiNew:'Mới vào Top 30',
    monthNamesFull:'Tháng 1,Tháng 2,Tháng 3,Tháng 4,Tháng 5,Tháng 6,Tháng 7,Tháng 8,Tháng 9,Tháng 10,Tháng 11,Tháng 12',
    csvHotel:'Khách sạn', csvCode:'Mã', csvLegacy:'Mã cũ', csvCity:'Thành phố', csvPromo:'Khuyến mãi', csvDiscount:'Giảm giá', csvRoom:'Loại phòng', csvRoomCode:'Mã loại phòng', csvRatePlan:'Mã gói giá', csvStayFrom:'Lưu trú từ', csvStayTo:'Lưu trú đến'
  }
};

let lang = 'en';
// 프로모션 탭 임시 중단 스위치 — 엘리스 MCP 재개 시 true로 되돌리면 원복 (2026-08-11)
const PROMO_ENABLED = false;
// 프로모션 비활성 시: 프로모션 전용 국가(HK/TW/TH 등 랭킹 없음)는 네비에서 제외
const ORDER = PROMO_ENABLED ? DATA.order : DATA.order.filter(co => { const c = DATA.countries[co]; return !(c && c.promoOnly); });
let country = ORDER[0];
let view = 'hotels';

function t(k){ return (I18N[lang] && I18N[lang][k]) || k; }

function renderCurrentView(){
  if (view === 'hotels') render();
  else if (view === 'showcase') renderShowcase();
  else if (view === 'monthly') renderMonthly();
  else if (view === 'promos') renderPromotions();
  else if (view === 'hardblock') renderHardblock();
  else if (view === 'cities') renderCities();
  else if (view === 'season') renderSeason();
}
function isNewMarket(){ const c=DATA.countries[country]; return !!(c && c.newMarket); }
function showView(v){
  if (v === 'promos' && !PROMO_ENABLED) v = 'hotels';   // 프로모션 임시 중단
  view = v;
  ['hotels','showcase','monthly','promos','hardblock','cities','season'].forEach(name => {
    const el = document.getElementById('view' + name.charAt(0).toUpperCase() + name.slice(1));
    if (el) el.style.display = (name === v) ? '' : 'none';
  });
  document.querySelectorAll('.tabnav .tab').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  renderCurrentView();
}

function applyI18n(){
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.getElementById('searchBox').placeholder = t('search');
  document.documentElement.lang = lang;
}

function setLang(l){
  lang = l;
  document.getElementById('langEn').classList.toggle('on', l==='en');
  document.getElementById('langKo').classList.toggle('on', l==='ko');
  document.getElementById('langZh').classList.toggle('on', l==='zh');
  document.getElementById('langVi').classList.toggle('on', l==='vi');
  buildCountryPills();
  buildCityFilter();
  applyI18n();
  renderCurrentView();
  try{ localStorage.setItem('omh_pub_lang', l); }catch(e){}
}

function toggleTheme(){
  const cur = document.documentElement.getAttribute('data-theme');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  document.getElementById('themeBtn').innerHTML = next==='dark' ? '🌙 <span>'+t('dark')+'</span>' : '☀️ <span>'+t('light')+'</span>';
  try{ localStorage.setItem('omh_pub_theme', next); }catch(e){}
}

function buildCountryPills(){
  const el = document.getElementById('countryPills');
  el.innerHTML = ORDER.map(co => {
    const c = DATA.countries[co]; if(!c) return '';
    const label = c.meta[lang] || c.meta.en;
    const cnt = c.newMarket ? ('🆕'+(c.showcase?c.showcase.total:0)+(c.showcase&&c.showcase.capped?'+':''))
      : c.promoOnly ? ('🏷'+(c.promoSummary?c.promoSummary.hotels:0)) : c.total;
    return '<button class="'+(co===country?'on':'')+'" onclick="setCountry(\\''+co+'\\')">'+c.meta.flag+' '+label+' <span class="cnt">('+cnt+')</span></button>';
  }).join('');
}
function isPromoOnly(){ const c=DATA.countries[country]; return !!(c && c.promoOnly); }
function updateTabs(){
  const c = DATA.countries[country]; const po = !!(c && c.promoOnly); const nm = !!(c && c.newMarket);
  const hasHb = !!(c && c.hardblock && c.hardblock.length);
  const hasMonthly = !!(c && c.monthly && c.monthly.topHotels && c.monthly.topHotels.length);
  const hasPromo = PROMO_ENABLED && !!(c && c.promotions && c.promotions.length);
  document.querySelectorAll('.tabnav .tab').forEach(b => {
    const v = b.dataset.view;
    let show;
    if (nm) show = (v === 'showcase');              // 신규시장: 인벤토리 탭만
    else if (v === 'showcase') show = false;        // 일반 국가는 쇼케이스 탭 숨김
    else if (po) show = PROMO_ENABLED && (v === 'promos');
    else if (v === 'promos') show = hasPromo;       // 프로모션 없는 주는 탭 숨김
    else if (v === 'hardblock') show = hasHb;
    else if (v === 'monthly') show = hasMonthly;
    else show = true;
    b.style.display = show ? '' : 'none';
  });
}

function setCountry(co){
  country = co;
  document.getElementById('cityFilter').value = '';
  buildCountryPills();
  buildCityFilter();
  updateTabs();
  const curBtn = document.querySelector('.tabnav .tab[data-view="'+view+'"]');
  if (isNewMarket()) { if (view !== 'showcase') showView('showcase'); else renderCurrentView(); }
  else if (isPromoOnly()) { if (view !== 'promos') showView('promos'); else renderCurrentView(); }
  else if (view === 'showcase' || (curBtn && curBtn.style.display === 'none')) { showView('hotels'); }
  else renderCurrentView();
}

function buildCityFilter(){
  const c = DATA.countries[country]; if(!c) return;
  const sel = document.getElementById('cityFilter');
  const cur = sel.value;
  sel.innerHTML = '<option value="">'+t('allCities')+' ('+c.cities.length+')</option>' +
    c.cities.map(ct => '<option value="'+ct.replace(/"/g,'&quot;')+'">'+ct+'</option>').join('');
  if (cur && c.cities.includes(cur)) sel.value = cur;
}

function changeCell(h){
  if (h.isNew) return '<span class="new">'+t('newTxt')+'</span>';
  if (h.change == null) return '<span class="same">—</span>';
  if (h.change > 0) return '<span class="up" title="'+h.prevRank+' → '+h.rank+'">▲'+h.change+'</span>';
  if (h.change < 0) return '<span class="down" title="'+h.prevRank+' → '+h.rank+'">▼'+Math.abs(h.change)+'</span>';
  return '<span class="same">=</span>';
}
function medal(rank){
  if(rank===1) return '<span class="medal">🥇</span>';
  if(rank===2) return '<span class="medal">🥈</span>';
  if(rank===3) return '<span class="medal">🥉</span>';
  return rank;
}

function render(){
  const c = DATA.countries[country]; if(!c) return;
  const cityF = document.getElementById('cityFilter').value;
  const q = (document.getElementById('searchBox').value||'').trim().toLowerCase();
  const chF = document.getElementById('changeFilter').value;

  let rows = c.hotels.filter(h => {
    if (cityF && h.city !== cityF) return false;
    if (q && !h.hotel.toLowerCase().includes(q)) return false;
    if (chF === 'up' && !(h.change > 0)) return false;
    if (chF === 'down' && !(h.change < 0)) return false;
    if (chF === 'new' && !h.isNew) return false;
    return true;
  });

  const rowHtml = (h) => {
    const topCls = h.rank <= 3 ? ' class="topglow"' : '';
    const nb = h.isNew ? ' <span class="newbadge">'+t('newTxt')+'</span>' : '';
    return '<tr'+topCls+'>'+
      '<td class="rank" style="text-align:right">'+medal(h.rank)+'</td>'+
      '<td class="change">'+changeCell(h)+'</td>'+
      '<td class="hotel">'+escapeHtml(h.hotel)+nb+'</td>'+
      '<td class="code">'+(h.code ? escapeHtml(h.code) : '—')+'</td>'+
      '<td class="city">'+escapeHtml(h.city)+'</td>'+
    '</tr>';
  };
  // 2단 분할: 왼쪽 = 상위 절반, 오른쪽 = 하위 절반 (좁은 화면에선 자동 1단 stack)
  const half = Math.ceil(rows.length / 2);
  document.getElementById('tbodyL').innerHTML = rows.slice(0, half).map(rowHtml).join('');
  document.getElementById('tbodyR').innerHTML = rows.slice(half).map(rowHtml).join('');
  // 오른쪽 테이블이 비면 숨김 (검색 결과 적을 때 헤더만 뜨는 것 방지)
  document.getElementById('tableR').style.visibility = rows.length > half ? 'visible' : 'hidden';

  document.getElementById('emptyMsg').style.display = rows.length ? 'none' : 'block';
  document.getElementById('metaRow').textContent =
    t('showing')+' '+rows.length+' '+t('of')+' '+c.total+' '+t('hotels');
  renderBanner();
  renderInsight();
}

// 현재 국가 톱리스트를 엑셀(.xlsx)로 다운로드 — 화면에 적용된 필터 그대로
function downloadExcel(){
  const c = DATA.countries[country]; if(!c || !c.hotels) return;
  const cityF = document.getElementById('cityFilter').value;
  const q = (document.getElementById('searchBox').value||'').trim().toLowerCase();
  const chF = document.getElementById('changeFilter').value;
  const rows = c.hotels.filter(h => {
    if (cityF && h.city !== cityF) return false;
    if (q && !h.hotel.toLowerCase().includes(q)) return false;
    if (chF === 'up' && !(h.change > 0)) return false;
    if (chF === 'down' && !(h.change < 0)) return false;
    if (chF === 'new' && !h.isNew) return false;
    return true;
  });
  const chTxt = (h) => h.isNew ? t('newTxt') : (h.change > 0 ? '▲'+h.change : (h.change < 0 ? '▼'+Math.abs(h.change) : '='));
  const header = [t('colRank'), t('thChange'), t('thHotel'), t('thCode'), t('thCity')];
  const aoa = [header].concat(rows.map(h => [h.rank, chTxt(h), h.hotel, (h.code||''), h.city]));
  if (typeof XLSX === 'undefined'){ alert('Excel 모듈을 불러오지 못했습니다. 잠시 후 다시 시도하세요.'); return; }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{wch:6},{wch:8},{wch:40},{wch:12},{wch:16}];
  const wb = XLSX.utils.book_new();
  const cn = (c.meta && (c.meta.en || c.meta.name)) ? (c.meta.en || c.meta.name) : country;
  XLSX.utils.book_append_sheet(wb, ws, String(cn).slice(0,28));
  const period = (DATA.period && DATA.period.end) ? DATA.period.end : '';
  XLSX.writeFile(wb, 'OMH_TopHotels_'+String(cn).replace(/[^A-Za-z0-9]/g,'')+'_'+period+'.xlsx');
}

function emptyCardHtml(){
  return '<div class="ad-empty">📢 <b>'+t('adEmpty')+'</b><div style="font-size:11px;margin-top:5px">'+t('adEmptyHint')+'</div></div>';
}
// 3-up 그리드 고정 (광고 최대 3개 예정). 빈 슬롯은 "광고 받습니다"로 채움 (최소 3칸, 3의 배수)
function fillBannerZone(el){
  if(!el) return;
  let cards = bannerCardsHtml();
  el.style.gridTemplateColumns='repeat(3,1fr)';
  const slots = Math.max(3, Math.ceil(cards.length / 3) * 3);
  while (cards.length < slots) cards.push(emptyCardHtml());
  el.innerHTML = cards.join('');
}
function renderBanner(){ fillBannerZone(document.getElementById('bannerZone')); }

// ── 신규 시장 공급 쇼케이스 ──
function bannerCardsHtml(){
  const list = (DATA.banners && DATA.banners[country]) || [];
  const items = Array.isArray(list) ? list.filter(b => b && (b.lines || b.ko || b.en || b.zh)) : [];
  return items.map(b => {
    const L = b.lines || {};
    const lines = (L[lang] || L.en || L.ko || L.zh || []).slice(0, 3);
    const tagObj = b.tag || {};
    const tagTxt = typeof tagObj === 'string' ? tagObj : (tagObj[lang] || tagObj.en || tagObj.ko || tagObj.zh || '');
    const tag = tagTxt ? '<span class="ab-tag">'+escapeHtml(tagTxt)+'</span>' : '';
    const img = b.image
      ? '<img class="ab-img" src="'+encodeURI(b.image)+'" alt="'+escapeHtml(b.hotel || '')+'">'
      : '<div class="ab-img ph"><span>🏨</span><b>'+escapeHtml(b.city || b.hotel || '')+'</b></div>';
    const lineHtml = lines.map((s, i) => '<div class="ab-line'+(i===0?' first':'')+'">'+escapeHtml(s)+'</div>').join('');
    let hotel = '';
    if(b.code || b.hotel){
      hotel = '<div class="ab-hotel">'
        + (b.code ? '<span class="ab-code">'+escapeHtml(b.code)+'</span>' : '')
        + (b.hotel ? '<span class="ab-name">'+escapeHtml(b.hotel)+'</span>' : '')
        + (b.city ? '<span class="ab-city">· '+escapeHtml(b.city)+'</span>' : '')
        + '</div>';
    }
    const disc = (b.disc != null && +b.disc > 0) ? '<span class="ab-disc">-'+(+b.disc)+'%</span>' : '';
    const newf = b.isNew ? '<span class="ab-new">NEW</span>' : '';
    return '<div class="ad-banner">'+newf+disc+img+'<div class="ab-body">'+tag+lineHtml+hotel+'</div></div>';
  });
}
function renderShowcase(){
  const c = DATA.countries[country]; const el = document.getElementById('viewShowcase');
  if(!c || !c.showcase){ el.innerHTML=''; return; }
  const s = c.showcase; const name = c.meta[lang] || c.meta.en;
  const totalTxt = (s.total||0).toLocaleString() + (s.capped ? '+' : '');
  let h = '';
  // hero
  h += '<div class="sc-hero"><span class="sc-badge">🆕 '+t('scBadge')+'</span>'
     + '<h2>'+c.meta.flag+' '+escapeHtml(name)+' — '+t('scTitle')+'</h2>'
     + '<p>'+t('scSub')+'</p></div>';
  // ad banner (Pelangi 등) — 동적 레이아웃은 렌더 후 fillBannerZone()에서 채움
  h += '<div class="sc-banners" id="scBannerZone"></div>';
  // KPI stats
  h += '<div class="sc-kpis">'
     + '<div class="sc-kpi"><div class="v">'+totalTxt+'</div><div class="l">'+t('scKpiHotels')+'</div></div>'
     + '<div class="sc-kpi"><div class="v">'+(s.regionCount||0)+'</div><div class="l">'+t('scKpiRegions')+'</div></div>'
     + '<div class="sc-kpi"><div class="v">'+(s.fiveStarCount||0)+(s.capped?'+':'')+'</div><div class="l">'+t('scKpi5star')+'</div></div>'
     + '</div>';
  // top regions (bars) — only if >1 region
  if (s.topRegions && s.topRegions.length > 1){
    const max = Math.max.apply(null, s.topRegions.map(r=>r.n));
    h += '<div class="sc-card"><div class="sc-h">📍 '+t('scRegions')+'</div>'
      + s.topRegions.map(r => '<div class="sc-bar"><span class="nm">'+escapeHtml(r.name)+'</span>'
        + '<span class="tr"><i style="width:'+Math.round(r.n/max*100)+'%"></i></span>'
        + '<span class="vn">'+r.n+(s.capped?'':'')+'</span></div>').join('')
      + '<div class="sc-note">'+t('scRegNote')+'</div></div>';
  }
  // star distribution
  if (s.stars && s.stars.length){
    const maxS = Math.max.apply(null, s.stars.map(x=>x.n));
    h += '<div class="sc-card"><div class="sc-h">⭐ '+t('scStars')+'</div>'
      + s.stars.map(x => '<div class="sc-bar"><span class="nm">'+x.star+'★</span>'
        + '<span class="tr"><i class="gold" style="width:'+Math.round(x.n/maxS*100)+'%"></i></span>'
        + '<span class="vn">'+x.n+'</span></div>').join('')
      + '</div>';
  }
  // featured 5-star hotels
  if (s.featured && s.featured.length){
    h += '<div class="sc-card"><div class="sc-h">🏆 '+t('scFeatured')+'</div><div class="sc-grid">'
      + s.featured.map(f => '<div class="sc-hotel"><div class="star">'+('★'.repeat(Math.round(parseFloat(f.star)||5)))+'</div>'
        + '<div class="hn">'+escapeHtml(f[lang]||f.en||'')+'</div>'
        + '<div class="hr">'+escapeHtml(f.region||'')+'</div>'
        + '<div class="hc">'+t('thCode')+' '+f.code+'</div></div>').join('')
      + '</div></div>';
  }
  h += '<div class="sc-foot">'+t('scFoot')+'</div>';
  el.innerHTML = h;
  fillBannerZone(document.getElementById('scBannerZone'));
}

function insItem(label, icon, valHtml){
  if(!valHtml) return '';
  return '<div class="insight-item"><div class="lbl">'+icon+' '+label+'</div><div class="val">'+valHtml+'</div></div>';
}
function renderInsight(){
  const c = DATA.countries[country]; const el = document.getElementById('insightCard');
  if(!c || !c.insights){ el.style.display='none'; return; }
  el.style.display='';
  const ins = c.insights;
  const cityLbl = (lang==='ko'?'':lang==='zh'?'':'') ;
  const items = [];
  if(ins.topHotel) items.push(insItem(t('insTop'),'🏆','<b>'+escapeHtml(ins.topHotel.hotel)+'</b> <small>'+escapeHtml(ins.topHotel.city)+'</small>'));
  if(ins.topClimber) items.push(insItem(t('insClimber'),'🚀','<span class="up">▲'+ins.topClimber.change+' '+t('ranks')+'</span> '+escapeHtml(ins.topClimber.hotel)+' <small>'+escapeHtml(ins.topClimber.city)+'</small>'));
  if(ins.topFaller) items.push(insItem(t('insFaller'),'📉','<span class="down">▼'+Math.abs(ins.topFaller.change)+' '+t('ranks')+'</span> '+escapeHtml(ins.topFaller.hotel)+' <small>'+escapeHtml(ins.topFaller.city)+'</small>'));
  if(ins.newCount) items.push(insItem(t('insNew'),'✨','<b>'+ins.newCount+'</b> '+t('entries')+(ins.newExample?' <small>'+escapeHtml(ins.newExample.hotel)+'</small>':'')));
  if(ins.hotCity) items.push(insItem(t('insHotCity'),'📍','<b>'+escapeHtml(ins.hotCity.city)+'</b> <small>'+ins.hotCity.count+' '+t('hotelsIn')+'</small>'));
  if(ins.risingCity) items.push(insItem(t('insRising'),'🔥','<b>'+escapeHtml(ins.risingCity.city)+'</b> <small class="up">🔺'+ins.risingCity.count+' '+t('riseUnit')+'</small>'+(ins.risingCity.up?' <small style="color:var(--muted)">('+t('riseCum').replace('{n}',ins.risingCity.up)+')</small>':'')));

  // 권장 대응 액션 (템플릿 채우기)
  let recHtml = '';
  if (ins.actions && ins.actions.length) {
    const recs = ins.actions.map(a => {
      let txt = t(a.key);
      Object.entries(a.p || {}).forEach(([k, v]) => { txt = txt.replace('{' + k + '}', escapeHtml(String(v))); });
      return '<div class="rec-item">' + txt + '</div>';
    }).join('');
    recHtml = '<div class="rec-block"><div class="rec-head">🎯 ' + t('recTitle') + '</div><div class="rec-list">' + recs + '</div></div>';
  }

  el.innerHTML = '<div class="ic-title">💡 '+t('insTitle')+' · '+(c.meta[lang]||c.meta.en)+'</div><div class="insight-grid">'+items.join('')+'</div>'+recHtml;
}

function escapeHtml(s){ return String(s).replace(/[&<>"]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m])); }
function cName(c){ return c.meta[lang] || c.meta.en; }

// ── Cities view ──
function renderCities(){
  const c = DATA.countries[country]; const el = document.getElementById('viewCities');
  if(!c){ el.innerHTML=''; return; }
  const rows = (c.cityRanking||[]).map(x => {
    const topCls = x.rank<=3 ? ' class="topglow"' : '';
    return '<tr'+topCls+'>'+
      '<td class="rank" style="text-align:right">'+medal(x.rank)+'</td>'+
      '<td class="change">'+changeCell(x)+'</td>'+
      '<td class="hotel">'+escapeHtml(x.city)+'</td>'+
      '<td style="text-align:right">'+x.hotels+'</td>'+
      '<td style="min-width:120px"><div style="display:flex;align-items:center;gap:8px;justify-content:flex-end"><div class="bar-track" style="width:70px"><div class="bar-fill" style="width:'+Math.min(100,x.share*2.2)+'%"></div></div><b style="width:44px;text-align:right">'+x.share+'%</b></div></td>'+
    '</tr>';
  }).join('');
  el.innerHTML =
    '<div class="sec-title">🏙 '+t('cityRankTitle')+' · '+cName(c)+'</div>'+
    '<div class="sec-sub">'+t('cityRankSub')+'</div>'+
    '<table><thead><tr><th class="r">#</th><th class="c">'+t('thChange')+'</th><th>'+t('thCity2')+'</th><th class="r">'+t('thHotels')+'</th><th class="r">'+t('thShare')+'</th></tr></thead><tbody>'+
    (rows||'<tr><td colspan="5" class="empty">'+t('noData')+'</td></tr>')+'</tbody></table>';
}

// ── Monthly Review view (previous month, check-out based) ──
function monthLabel(mstr){
  if(!mstr) return '';
  const [y,mo]=mstr.split('-'); const names=t('monthNamesFull').split(','); const nm=names[+mo-1]||mo;
  if(lang==='ko') return y+'년 '+nm;
  if(lang==='zh') return y+'年'+nm;
  return nm+' '+y;
}
function renderMonthly(){
  const c=DATA.countries[country]; const el=document.getElementById('viewMonthly');
  if(!c || !c.monthly || !c.monthly.topHotels || !c.monthly.topHotels.length){ el.innerHTML='<div class="empty">'+t('noData')+'</div>'; return; }
  const m=c.monthly; const ins=m.insight||{};
  const lbl=monthLabel(DATA.monthlyMonth);
  // 하이라이트 카드
  const hi=[];
  if(ins.topHotel) hi.push(insItem(t('hiTopHotel'),'🏆','<b>'+escapeHtml(ins.topHotel.hotel)+'</b> <small>'+escapeHtml(ins.topHotel.city)+'</small>'));
  if(ins.topCity) hi.push(insItem(t('hiTopCity'),'📍','<b>'+escapeHtml(ins.topCity.city)+'</b> <small>'+ins.topCity.share+'%</small>'));
  if(ins.riser) hi.push(insItem(t('hiRiser'),'🚀','<span class="up">▲'+ins.riser.change+'</span> '+escapeHtml(ins.riser.hotel)+' <small>'+escapeHtml(ins.riser.city)+'</small>'));
  if(ins.newCount) hi.push(insItem(t('hiNew'),'✨','<b>'+ins.newCount+'</b>'));
  if(m.avgLOS!=null) hi.push(insItem(t('losLbl'),'🛏','<b>'+m.avgLOS+'</b> <small>'+t('nights')+'</small>'));
  if(m.avgLead!=null) hi.push(insItem(t('leadLbl'),'⏱','<b>'+m.avgLead+'</b> <small>'+t('days')+'</small>'));
  // 호텔 행
  const hRows=m.topHotels.map(h=>{
    const topCls=h.rank<=3?' class="topglow"':'';
    return '<tr'+topCls+'>'+
      '<td class="rank" style="text-align:right">'+medal(h.rank)+'</td>'+
      '<td class="change">'+changeCell(h)+'</td>'+
      '<td class="hotel">'+escapeHtml(h.hotel)+(h.isNew?' <span class="newbadge">'+t('newTxt')+'</span>':'')+'</td>'+
      '<td class="code">'+escapeHtml(h.code||'')+'</td>'+
      '<td class="city">'+escapeHtml(h.city)+'</td>'+
    '</tr>';
  }).join('');
  // 도시 행
  const cRows=m.topCities.map(x=>
    '<tr>'+
      '<td class="rank" style="text-align:right">'+x.rank+'</td>'+
      '<td class="change">'+changeCell(x)+'</td>'+
      '<td class="hotel">'+escapeHtml(x.city)+'</td>'+
      '<td style="min-width:110px"><div style="display:flex;align-items:center;gap:8px;justify-content:flex-end"><div class="bar-track" style="width:64px"><div class="bar-fill" style="width:'+Math.min(100,x.share*2.2)+'%"></div></div><b style="width:44px;text-align:right">'+x.share+'%</b></div></td>'+
    '</tr>'
  ).join('');

  el.innerHTML =
    '<div class="month-hero"><div class="mh-badge">'+t('monthBadge')+'</div>'+
      '<h2>'+escapeHtml(lbl)+' · '+cName(c)+'</h2>'+
      '<div class="mh-sub">'+t('monthBasis')+' · '+t('monthViewable')+'</div></div>'+
    '<div class="insight-card" style="border-left-color:#a78bfa"><div class="ic-title" style="color:#a78bfa">💡 '+t('monthHi')+'</div><div class="insight-grid">'+hi.join('')+'</div></div>'+
    '<div class="two-col">'+
      '<div><div class="sec-title">🏆 '+t('monthTopHotels')+'</div><div class="sec-sub">'+t('monthTopHotelsSub')+'</div>'+
        '<table><thead><tr><th class="r">#</th><th class="c">'+t('thChange')+'</th><th>'+t('thHotel')+'</th><th class="code">'+t('thCode')+'</th><th class="city">'+t('thCity')+'</th></tr></thead><tbody>'+hRows+'</tbody></table></div>'+
      '<div><div class="sec-title">📍 '+t('monthTopCitiesT')+'</div><div class="sec-sub">'+t('monthTopCitiesSub')+'</div>'+
        '<table><thead><tr><th class="r">#</th><th class="c">'+t('thChange')+'</th><th>'+t('thCity2')+'</th><th class="r">'+t('thShare')+'</th></tr></thead><tbody>'+cRows+'</tbody></table></div>'+
    '</div>';
}

// ── Promotions view ──
let promoCity = '', promoQ = '';
function onPromoFilter(){ promoCity = document.getElementById('promoCityF').value; promoQ = (document.getElementById('promoSearch').value||'').trim().toLowerCase(); renderPromoRows(); }
function togglePromo(i){ const r=document.getElementById('promoDetail_'+i); if(r) r.style.display = r.style.display==='none'?'':'none'; }
function renderPromoRows(){
  const c = DATA.countries[country]; const tb=document.getElementById('promoTbody'); if(!tb) return;
  let list = (c.promotions||[]).filter(p => {
    if (promoCity && p.city !== promoCity) return false;
    if (promoQ && !p.hotel.toLowerCase().includes(promoQ)) return false;
    return true;
  });
  tb.innerHTML = list.map((p, i) => {
    const chip = p.maxPct!=null ? '<span class="pct-chip">-'+p.maxPct+'%</span>' : (p.hasFixed?'<span class="pct-chip fixed">'+t('promoFixed')+'</span>':'—');
    const stay = (p.ciFrom||'') + (p.ciTo?(' ~ '+ (p.ciTo>'2098'?'∞':p.ciTo)) : '');
    const deals = (p.deals||[]).map(d => {
      const dv = d.value ? escapeHtml(d.value) : '';
      const dstay = d.ciFrom ? (d.ciFrom+(d.ciTo?(' ~ '+(d.ciTo>'2098'?'∞':d.ciTo)):'')) : '';
      const dnm = (lang !== 'ko' && d.nameEn) ? d.nameEn : (d.name || '');
      const codeCss = 'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:700;color:var(--accent,#2FB37E)';
      return '<div class="deal-row"><span class="dv">'+dv+'</span><span class="dn">'+escapeHtml(dnm)+'</span>'+(d.room?'<span class="dr">· '+escapeHtml(d.room)+'</span>':'')+(d.roomCode?'<span class="dr">· '+t('dealRoomCode')+' <b style="'+codeCss+'">'+escapeHtml(d.roomCode)+'</b></span>':'')+(d.ratePlan?'<span class="dr">· '+t('dealRatePlan')+' <b style="'+codeCss+'">'+escapeHtml(d.ratePlan)+'</b></span>':'')+(dstay?'<span class="dd">· '+t('dealStay')+' '+dstay+'</span>':'')+'</div>';
    }).join('');
    return '<tr class="promo-hotel" onclick="togglePromo('+i+')">'+
        '<td>'+chip+'</td>'+
        '<td class="hotel">'+escapeHtml(p.hotel)+'</td>'+
        '<td class="code">'+escapeHtml(p.code)+'</td>'+
        '<td class="code">'+(p.legacyCode?escapeHtml(p.legacyCode):'—')+'</td>'+
        '<td class="city">'+escapeHtml(p.city)+'</td>'+
        '<td style="text-align:right">'+p.promoCount+'</td>'+
        '<td class="city" style="font-size:11px">'+escapeHtml(stay)+'</td>'+
      '</tr>'+
      '<tr class="promo-detail" id="promoDetail_'+i+'" style="display:none"><td colspan="7" style="padding:8px 14px">'+deals+'</td></tr>';
  }).join('') || '<tr><td colspan="7" class="empty">'+t('noData')+'</td></tr>';
  document.getElementById('promoMeta').textContent = t('showing')+' '+list.length+' '+t('of')+' '+(c.promotions?c.promotions.length:0);
}
// 현재 필터 기준 프로모션 → 행 배열 (헤더 + 딜 단위 rows)
function buildPromoAoA(){
  const c = DATA.countries[country]; if(!c || !c.promotions) return null;
  const list = c.promotions.filter(p => (!promoCity || p.city===promoCity) && (!promoQ || p.hotel.toLowerCase().includes(promoQ)));
  const head = [t('csvHotel'),t('csvCode'),t('csvLegacy'),t('csvCity'),t('csvPromo'),t('csvDiscount'),t('csvRoom'),t('csvRoomCode'),t('csvRatePlan'),t('csvStayFrom'),t('csvStayTo')];
  const rows = [head];
  list.forEach(p => {
    const deals = (p.deals && p.deals.length) ? p.deals : [{name:'',value:(p.maxPct!=null?('-'+p.maxPct+'%'):''),room:'',roomCode:'',ratePlan:'',ciFrom:p.ciFrom,ciTo:p.ciTo}];
    deals.forEach(d => {
      const dnm = (lang !== 'ko' && d.nameEn) ? d.nameEn : (d.name||'');
      rows.push([p.hotel,p.code,p.legacyCode||'',p.city,dnm,d.value,d.room,d.roomCode||'',d.ratePlan||'',d.ciFrom,(d.ciTo && d.ciTo>'2098'?'':d.ciTo)]);
    });
  });
  return { rows, count: list.length };
}
function promoFileName(ext){ const c=DATA.countries[country]; return 'OMH_Promotions_'+((c&&c.meta.en)||country)+'_'+DATA.period.end+'.'+ext; }
function triggerDownload(blob, filename){
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
}
function downloadPromos(){
  const data = buildPromoAoA(); if(!data) return;
  const esc = s => { s = String(s==null?'':s); return /[",\\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; };
  const csv = '\\ufeff' + data.rows.map(r => r.map(esc).join(',')).join('\\r\\n'); // UTF-8 BOM
  triggerDownload(new Blob([csv], { type:'text/csv;charset=utf-8;' }), promoFileName('csv'));
}
// SheetJS 지연 로드 (클릭 시에만 CDN에서)
function ensureXLSX(cb){
  if (window.XLSX && window.XLSX.utils) return cb();
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
  s.onload = () => cb();
  s.onerror = () => { cb(new Error('load failed')); };
  document.head.appendChild(s);
}
function downloadPromosXlsx(btn){
  const data = buildPromoAoA(); if(!data) return;
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.textContent = t('dlLoading'); btn.disabled = true; }
  ensureXLSX((err) => {
    if (btn) { btn.textContent = orig; btn.disabled = false; }
    if (err || !window.XLSX) { downloadPromos(); return; } // CDN 실패 시 CSV로 폴백
    const ws = XLSX.utils.aoa_to_sheet(data.rows);
    ws['!cols'] = [{wch:34},{wch:9},{wch:16},{wch:30},{wch:12},{wch:22},{wch:12},{wch:12}];
    const wb = XLSX.utils.book_new();
    const c = DATA.countries[country];
    XLSX.utils.book_append_sheet(wb, ws, ((c&&c.meta.en)||country).slice(0,28));
    XLSX.writeFile(wb, promoFileName('xlsx'));
  });
}
function renderPromotions(){
  const c = DATA.countries[country]; const el=document.getElementById('viewPromos');
  if(!c){ el.innerHTML=''; return; }
  const sum = c.promoSummary||{hotels:0,maxPct:0,avgPct:0};
  const cities = c.promoCities||[];
  el.innerHTML =
    '<div class="sec-title" style="color:#fb7185">🏷 '+t('promoTitle')+' · '+cName(c)+'</div>'+
    '<div class="sec-sub">'+t('promoSub')+(DATA.promoFolder?(' · '+escapeHtml(DATA.promoFolder)):'')+'</div>'+
    '<div class="stat-cards" style="margin-bottom:10px">'+
      '<div class="stat-card"><div class="sv" style="color:#fb7185">'+sum.hotels+'</div><div class="sl">'+t('promoHotelsWith')+'</div></div>'+
      '<div class="stat-card"><div class="sv" style="color:#fb7185">'+(sum.maxPct||'—')+'%</div><div class="sl">'+t('promoMax')+'</div></div>'+
    '</div>'+
    '<div class="promo-controls">'+
      '<select id="promoCityF" onchange="onPromoFilter()"><option value="">'+t('promoAllCities')+' ('+cities.length+')</option>'+cities.map(ct=>'<option value="'+ct.replace(/"/g,'&quot;')+'">'+ct+'</option>').join('')+'</select>'+
      '<input type="search" id="promoSearch" oninput="onPromoFilter()" placeholder="'+t('search')+'">'+
      '<button class="btn" onclick="downloadPromosXlsx(this)" style="border-color:#22c55e;color:#22c55e">'+t('dlXlsx')+'</button>'+
      '<button class="btn" onclick="downloadPromos()" style="border-color:#fb7185;color:#fb7185">'+t('dlPromos')+'</button>'+
      '<span id="promoMeta" class="meta-row" style="margin:0 0 0 auto"></span>'+
    '</div>'+
    '<table><thead><tr><th>'+t('thDiscount')+'</th><th>'+t('thHotel')+'</th><th class="code">'+t('thCode')+'</th><th class="code">'+t('thLegacy')+'</th><th class="city">'+t('thCity')+'</th><th class="r">'+t('thPromoCount')+'</th><th class="city">'+t('thStay')+'</th></tr></thead><tbody id="promoTbody"></tbody></table>';
  promoCity=''; promoQ='';
  renderPromoRows();
}

// ── Preferred / Recommended Hotels view ── 호텔명·룸타입·코드·도시만 (수량 비노출)
let hbCity = '', hbQ = '';
function onHbFilter(){ hbCity=document.getElementById('hbCityF').value; hbQ=(document.getElementById('hbSearch').value||'').trim().toLowerCase(); renderHbRows(); }
function renderHbRows(){
  const c=DATA.countries[country]; const tb=document.getElementById('hbTbody'); if(!tb) return;
  const rtText = r => (r.roomTypes||[]).map(x => (x.name||'')+' '+(x.roomCode||'')).join(' ');
  let list=(c.hardblock||[]).filter(r => (!hbCity||r.city===hbCity) && (!hbQ||(r.hotel+' '+rtText(r)).toLowerCase().includes(hbQ)));
  tb.innerHTML = list.map(r =>
    '<tr>'+
      '<td class="hotel" style="vertical-align:top">'+escapeHtml(r.hotel)+'</td>'+
      '<td>'+(r.roomTypes||[]).map(rt=>'<div class="rt-line">'+escapeHtml(rt.name||'')+(rt.roomCode?'<span class="rt-code">'+escapeHtml(rt.roomCode)+'</span>':'')+'</div>').join('')+'</td>'+
      '<td class="code" style="vertical-align:top">'+escapeHtml(r.code)+'</td>'+
      '<td class="city" style="vertical-align:top">'+escapeHtml(r.city)+'</td>'+
    '</tr>'
  ).join('') || '<tr><td colspan="4" class="empty">'+t('noData')+'</td></tr>';
  document.getElementById('hbMeta').textContent=t('showing')+' '+list.length+' '+t('of')+' '+(c.hardblock?c.hardblock.length:0);
}
function renderHardblock(){
  const c=DATA.countries[country]; const el=document.getElementById('viewHardblock');
  if(!c || !c.hardblock || !c.hardblock.length){ el.innerHTML='<div class="empty">'+t('noData')+'</div>'; return; }
  const sum=c.hbSummary||{hotels:0,roomTypes:0}; const cities=c.hbCities||[];
  el.innerHTML =
    '<div class="sec-title" style="color:#22c55e">⭐ '+t('hbTitle')+' · '+cName(c)+'</div>'+
    '<div class="sec-sub">'+t('hbSub')+(DATA.hbFolder?(' · '+escapeHtml(DATA.hbFolder)):'')+'</div>'+
    '<div class="rec-block" style="margin-top:0;border-top:0;padding-top:0"><div class="rec-list"><div class="rec-item" style="border-left-color:#22c55e">'+t('hbRecAvail')+'</div></div></div>'+
    '<div class="promo-controls">'+
      '<select id="hbCityF" onchange="onHbFilter()"><option value="">'+t('promoAllCities')+' ('+cities.length+')</option>'+cities.map(ct=>'<option value="'+ct.replace(/"/g,'&quot;')+'">'+ct+'</option>').join('')+'</select>'+
      '<input type="search" id="hbSearch" oninput="onHbFilter()" placeholder="'+t('search')+'">'+
      '<span id="hbMeta" class="meta-row" style="margin:0 0 0 auto"></span>'+
    '</div>'+
    '<table><thead><tr><th>'+t('thHotel')+'</th><th>'+t('thRoomType')+'</th><th class="code">'+t('thCode')+'</th><th class="city">'+t('thCity')+'</th></tr></thead><tbody id="hbTbody"></tbody></table>';
  hbCity=''; hbQ=''; renderHbRows();
}

// ── Seasonality view ──
function vbar(items){
  const max = Math.max(1, ...items.map(i=>i.pct));
  const bars = items.map(i=>'<div class="vcol'+(i.peak?' peak':'')+'"><div class="vv">'+i.pct+'%</div><div class="bar" style="height:'+(i.pct/max*100).toFixed(0)+'%"></div></div>').join('');
  const labs = items.map(i=>'<div class="vlab">'+escapeHtml(i.label)+'</div>').join('');
  return '<div class="vchart">'+bars+'</div><div class="vlabels">'+labs+'</div>';
}
function renderSeason(){
  const c = DATA.countries[country]; const el = document.getElementById('viewSeason');
  if(!c || !c.seasonality){ el.innerHTML=''; return; }
  const s = c.seasonality;
  const monthName = (m)=>{ const [y,mo]=m.split('-'); const names=(lang==='ko'?['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월']:lang==='zh'?['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']); return names[+mo-1]+" '"+y.slice(2); };
  const dowNames = t('dowNames').split(',');
  const maxM = Math.max(1, ...s.checkinMonths.map(m=>m.pct));
  const monthItems = s.checkinMonths.map(m=>({ label:monthName(m.month), pct:m.pct, peak:m.pct===maxM }));
  const losItems = (s.losDist||[]).map(x=>({ label:x.nights, pct:x.pct }));
  const leadItems = (s.leadDist||[]).map(x=>({ label:x.band, pct:x.pct }));
  const dowItems = (s.dowDist||[]).map(x=>({ label:dowNames[x.dow]||x.dow, pct:x.pct }));

  el.innerHTML =
    '<div class="sec-title">📅 '+t('seasonTitle')+' · '+cName(c)+'</div>'+
    '<div class="stat-cards">'+
      '<div class="stat-card"><div class="sv">'+(s.avgLeadDays!=null?s.avgLeadDays:'—')+'</div><div class="sl">'+t('leadLbl')+' ('+t('days')+')</div></div>'+
      '<div class="stat-card"><div class="sv">'+(s.avgLOS!=null?s.avgLOS:'—')+'</div><div class="sl">'+t('losLbl')+' ('+t('nights')+')</div></div>'+
    '</div>'+
    '<div class="sec-title" style="font-size:13px">'+t('checkinTitle')+'</div>'+
    '<div class="sec-sub">'+t('checkinSub')+'</div>'+
    (monthItems.length ? vbar(monthItems) : '<div class="empty">'+t('noData')+'</div>')+
    '<div class="season-grid">'+
      '<div><div class="sec-title" style="font-size:13px;margin-top:6px">'+t('losDistTitle')+' <span style="font-size:10px;color:var(--muted)">('+t('losUnit')+')</span></div>'+
        '<div class="sec-sub">'+t('losDistSub')+'</div>'+ (losItems.length?vbar(losItems):'<div class="empty">'+t('noData')+'</div>') +'</div>'+
      '<div><div class="sec-title" style="font-size:13px;margin-top:6px">'+t('leadDistTitle')+' <span style="font-size:10px;color:var(--muted)">('+t('leadUnit')+')</span></div>'+
        '<div class="sec-sub">'+t('leadDistSub')+'</div>'+ (leadItems.length?vbar(leadItems):'<div class="empty">'+t('noData')+'</div>') +'</div>'+
      '<div><div class="sec-title" style="font-size:13px;margin-top:6px">'+t('dowTitle')+'</div>'+
        '<div class="sec-sub">'+t('dowSub')+'</div>'+ (dowItems.length?vbar(dowItems):'<div class="empty">'+t('noData')+'</div>') +'</div>'+
    '</div>';
}

// init
(function(){
  try {
    const sl = localStorage.getItem('omh_pub_lang'); if (sl) lang = sl;
    const st = localStorage.getItem('omh_pub_theme'); if (st) document.documentElement.setAttribute('data-theme', st);
  } catch(e){}
  document.getElementById('periodRange').textContent = DATA.period.start + '  ~  ' + DATA.period.end;
  document.getElementById('genStamp').textContent = (lang==='ko'?'생성: ':lang==='zh'?'生成: ':'Generated: ') + DATA.generated;
  document.getElementById('langEn').classList.toggle('on', lang==='en');
  document.getElementById('langKo').classList.toggle('on', lang==='ko');
  document.getElementById('langZh').classList.toggle('on', lang==='zh');
  const th = document.documentElement.getAttribute('data-theme') || 'dark';
  document.getElementById('themeBtn').innerHTML = th==='dark' ? '🌙 <span>'+t('dark')+'</span>' : '☀️ <span>'+t('light')+'</span>';
  buildCountryPills();
  buildCityFilter();
  updateTabs();
  applyI18n();
  showView('hotels');
})();
// 방문 카운터 (Abacus · 무가입 JSON+CORS). 99 베이스: 98 + 실제값 → 첫 방문 99부터.
(function(){
  var el = document.getElementById('visitNum'); if(!el) return;
  var BASE = 98;
  fetch('https://abacus.jasoncameron.dev/hit/bstars00-omh/visits')
    .then(function(r){ return r.json(); })
    .then(function(d){ if(d && typeof d.value==='number'){ try{ el.textContent=(BASE+d.value).toLocaleString(); }catch(e){} } })
    .catch(function(){ /* 실패 시 기본 99 유지 */ });
})();
</script>
</body>
</html>`;
}
