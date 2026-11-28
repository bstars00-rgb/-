const fs = require('fs');
const path = require('path');

const PROCESSED = path.join(__dirname, '..', 'processed');
const YTD_FILE = path.join(PROCESSED, 'ytd_accumulator.json');

function loadYTD() {
  if (fs.existsSync(YTD_FILE)) return JSON.parse(fs.readFileSync(YTD_FILE, 'utf8'));
  return { months: {}, processedCodes: {} };
}

function saveYTD(ytd) {
  fs.writeFileSync(YTD_FILE, JSON.stringify(ytd, null, 2), 'utf8');
}

// Parse CSV row values
function parseNum(v) { return Number(String(v || 0).replace(/,/g, '')) || 0; }

// Add rows to YTD accumulator, deduplicating by bookingItemCode per month
function accumulateRows(ytd, rows, monthKey) {
  if (!ytd.months[monthKey]) ytd.months[monthKey] = {};
  if (!ytd.processedCodes[monthKey]) ytd.processedCodes[monthKey] = [];

  const existingCodes = new Set(ytd.processedCodes[monthKey]);
  let added = 0, skipped = 0;

  for (const r of rows) {
    const code = r.bookingItemCode;
    if (!code || existingCodes.has(code)) { skipped++; continue; }

    const channel = r.sellerName || 'Unknown';
    const countryLabel = { Japan: 'JP', Korea: 'KR', Vietnam: 'VN' };
    const country = countryLabel[r.hotelCountry] || 'OTH';
    const key = channel + '|' + country;

    if (!ytd.months[monthKey][key]) {
      ytd.months[monthKey][key] = { channel, country, cfd: 0, ttv: 0, revenue: 0 };
    }
    ytd.months[monthKey][key].cfd += 1;
    ytd.months[monthKey][key].ttv += parseNum(r.billingJPY);
    ytd.months[monthKey][key].revenue += parseNum(r.revenueJPY);

    existingCodes.add(code);
    added++;
  }

  ytd.processedCodes[monthKey] = Array.from(existingCodes);
  return { added, skipped };
}

// Build YTD from all CSV files
function buildFullYTD() {
  const ytd = { months: {}, processedCodes: {} };
  const seenCodes = {};   // monthKey -> Set(code) : O(1) 중복제거 (기존 array.includes 는 O(n²)로 수시간 소요)

  const csvFiles = fs.readdirSync(PROCESSED).filter(f => f.endsWith('.csv')).sort();
  console.log('Building YTD from', csvFiles.length, 'CSV files...');

  for (const f of csvFiles) {
    const fp = path.join(PROCESSED, f);
    const content = fs.readFileSync(fp, 'utf8');
    const lines = content.split('\n');
    const headers = lines[0].trim().split(',');

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // Simple CSV parse
      const vals = [];
      let cur = '', inQ = false;
      for (let j = 0; j <= line.length; j++) {
        const ch = line[j];
        if (j === line.length) { vals.push(cur); break; }
        if (inQ) { if (ch === '"' && line[j+1] === '"') { cur += '"'; j++; } else if (ch === '"') { inQ = false; } else { cur += ch; } }
        else { if (ch === '"') { inQ = true; } else if (ch === ',') { vals.push(cur); cur = ''; } else { cur += ch; } }
      }

      const row = {};
      headers.forEach((h, idx) => { row[h] = vals[idx] || ''; });

      // Filter: Confirmed + Reserved only
      const status = (row.bookingStatus || '').toLowerCase();
      if (status !== 'confirmed' && status !== 'reserved') continue;

      // Determine month key from booking date (for bd_ files) or checkout date (for checkout files)
      let dateStr;
      if (f.startsWith('bd_')) {
        dateStr = row.bookingDate;
      } else {
        dateStr = row.checkOutDate;
      }
      if (!dateStr) continue;
      const d = new Date(dateStr);
      if (isNaN(d)) continue;
      const monthKey = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2, '0')}`;

      rows.push(row);
      // Accumulate inline
      const channel = row.sellerName || 'Unknown';
      const countryLabel = { Japan: 'JP', Korea: 'KR', Vietnam: 'VN' };
      const country = countryLabel[row.hotelCountry] || 'OTH';
      const key = channel + '|' + country;

      if (!ytd.months[monthKey]) ytd.months[monthKey] = {};
      if (!seenCodes[monthKey]) seenCodes[monthKey] = new Set();

      const code = row.bookingItemCode;
      if (!code) continue;
      const seen = seenCodes[monthKey];
      if (seen.has(code)) continue;

      if (!ytd.months[monthKey][key]) {
        ytd.months[monthKey][key] = { channel, country, cfd: 0, ttv: 0, revenue: 0 };
      }
      ytd.months[monthKey][key].cfd += 1;
      ytd.months[monthKey][key].ttv += parseNum(row.billingJPY);
      ytd.months[monthKey][key].revenue += parseNum(row.revenueJPY);
      seen.add(code);
    }
    console.log(`  ${f}: processed`);
  }

  // Remove processedCodes from output (too large) — only keep months
  const result = { months: ytd.months, lastUpdated: new Date().toISOString() };

  // Save
  saveYTD(result);
  console.log(`\nYTD saved: ${YTD_FILE}`);
  console.log('Months:', Object.keys(result.months).sort().join(', '));

  // Summary
  for (const [month, data] of Object.entries(result.months).sort()) {
    const totals = Object.values(data).reduce((s, v) => ({ cfd: s.cfd + v.cfd, ttv: s.ttv + v.ttv, revenue: s.revenue + v.revenue }), { cfd: 0, ttv: 0, revenue: 0 });
    const margin = totals.ttv ? (totals.revenue / totals.ttv * 100).toFixed(1) : 0;
    console.log(`  ${month}: ${totals.cfd} CFD, ¥${Math.round(totals.ttv).toLocaleString()} TTV, ¥${Math.round(totals.revenue).toLocaleString()} Margin (${margin}%)`);
  }

  return result;
}

// Export for use in generate-weekly.js
function getYTDForDashboard() {
  if (!fs.existsSync(YTD_FILE)) return null;
  const ytd = JSON.parse(fs.readFileSync(YTD_FILE, 'utf8'));

  // Transform: group by channel, then months × countries
  const channels = {};
  for (const [month, data] of Object.entries(ytd.months)) {
    for (const [, v] of Object.entries(data)) {
      if (!channels[v.channel]) channels[v.channel] = {};
      if (!channels[v.channel][month]) channels[v.channel][month] = {};
      channels[v.channel][month][v.country] = { cfd: v.cfd, ttv: Math.round(v.ttv), revenue: Math.round(v.revenue), margin: v.ttv ? v.revenue / v.ttv : 0 };
    }
  }

  // Top 10 channels by total TTV
  const channelTotals = Object.entries(channels).map(([ch, months]) => {
    const total = Object.values(months).reduce((s, countries) => {
      const ct = Object.values(countries).reduce((s2, v) => s2 + v.ttv, 0);
      return s + ct;
    }, 0);
    return { channel: ch, total };
  }).sort((a, b) => b.total - a.total);

  const top10 = channelTotals.slice(0, 10).map(c => c.channel);
  const allMonths = Object.keys(ytd.months).sort();

  const result = {
    months: allMonths,
    channels: top10.map(ch => ({
      channel: ch,
      data: allMonths.map(m => {
        const countries = channels[ch][m] || {};
        const totals = Object.entries(countries).reduce((s, [co, v]) => {
          s.countries[co] = v;
          s.cfd += v.cfd; s.ttv += v.ttv; s.revenue += v.revenue;
          return s;
        }, { countries: {}, cfd: 0, ttv: 0, revenue: 0 });
        return { month: m, ...totals, margin: totals.ttv ? totals.revenue / totals.ttv : 0 };
      })
    })),
    lastUpdated: ytd.lastUpdated,
  };

  return result;
}

if (require.main === module) {
  buildFullYTD();
}

module.exports = { buildFullYTD, getYTDForDashboard, accumulateRows, loadYTD, saveYTD };
