const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const OUTPUT = path.join(ROOT, 'output');

// Find latest dashboard HTML
const htmlFiles = fs.readdirSync(OUTPUT)
  .filter(f => f.startsWith('OMH_Weekly_Dashboard_') && f.endsWith('.html'))
  .sort()
  .reverse();

if (htmlFiles.length === 0) {
  console.error('No dashboard HTML found in output/. Run generate-weekly.js first.');
  process.exit(1);
}

const latest = htmlFiles[0];
const dateMatch = latest.match(/(\d{4}-\d{2}-\d{2})/);
const dateStr = dateMatch ? dateMatch[1] : 'latest';

console.log(`Deploying: ${latest}`);

// Inject password gate (docs pages are public on GitHub Pages)
function withGate(html) {
  if (html.includes('omh-gate') || html.includes('loginOverlay')) return html; // 자체 로그인 있는 페이지는 게이트 주입 안 함(이중 비번 방지)
  const snippet = fs.readFileSync(path.join(__dirname, 'gate-snippet.html'), 'utf8');
  const m = html.match(/<body[^>]*>/i);
  if (!m) return html;
  return html.replace(m[0], m[0] + '\n' + snippet);
}

// 마켓플레이스 트래커 탭 주입 (output/marketplace-panel.html 이 있을 때만).
//   generate-dashboard.js 는 건드리지 않고, 생성된 대시보드에 상단 탭 1개 + 패널을 끼운다.
//   탭 전환 JS 는 .tab-btn[data-tab] → #id 범용이라 추가 스크립트가 필요 없다.
function injectMarketplace(html) {
  const panelPath = path.join(OUTPUT, 'marketplace-panel.html');
  if (!fs.existsSync(panelPath)) return html;
  if (html.includes('data-tab="tabMarketplace"')) return html; // 중복 방지
  const frag = fs.readFileSync(panelPath, 'utf8');
  let out = html.replace(
    /(<div class="tab-btn" data-tab="tabOnboarding"[^>]*>.*?<\/div>)/,
    '$1<div class="tab-btn" data-tab="tabMarketplace">🛒 마켓플레이스</div>'
  );
  // 패널은 온보딩 패널 바로 뒤(형제)로. 앵커가 없으면 </body> 앞에 붙인다.
  if (/<div id="tabHotel"/.test(out)) {
    out = out.replace(/<div id="tabHotel"/, `<div id="tabMarketplace" class="tab-panel">${frag}</div><div id="tabHotel"`);
  } else {
    out = out.replace(/<\/body>/i, `<div id="tabMarketplace" class="tab-panel">${frag}</div></body>`);
  }
  console.log('  + 마켓플레이스 탭 주입됨');
  return out;
}

// 재무(CCO) 탭 주입 (output/financial-panel.html 이 있을 때만).
//   내용은 AES-GCM 암호화 블롭이라, 공개 URL에 올라가도 비번(별도) 없이는 복호화 불가.
//   탭 전환 JS 는 .tab-btn[data-tab] → #id 범용이라 추가 스크립트 불필요.
function injectFinancial(html) {
  const panelPath = path.join(OUTPUT, 'financial-panel.html');
  if (!fs.existsSync(panelPath)) return html;
  if (html.includes('data-tab="tabFinancial"')) return html; // 중복 방지
  const frag = fs.readFileSync(panelPath, 'utf8');
  // 탭 버튼: 마켓플레이스 탭이 있으면 그 뒤, 없으면 온보딩 탭 뒤.
  let out = html;
  if (/<div class="tab-btn" data-tab="tabMarketplace"[^>]*>.*?<\/div>/.test(out)) {
    out = out.replace(
      /(<div class="tab-btn" data-tab="tabMarketplace"[^>]*>.*?<\/div>)/,
      '$1<div class="tab-btn" data-tab="tabFinancial">🔒 재무(CCO)</div>'
    );
  } else {
    out = out.replace(
      /(<div class="tab-btn" data-tab="tabOnboarding"[^>]*>.*?<\/div>)/,
      '$1<div class="tab-btn" data-tab="tabFinancial">🔒 재무(CCO)</div>'
    );
  }
  // 패널 삽입. ⚠ /<\/body>/ 는 인쇄 함수(printWin.document.write)의 템플릿 문자열 안
  //   </body> 를 먼저 잡아 스크립트를 깨뜨린다. 그래서 실제 탭 패널 앵커(tabHotel)를 쓰고,
  //   없을 때만 "마지막" </body> 앞에 붙인다(첫 </body> 금지).
  const fpanel = `<div id="tabFinancial" class="tab-panel">${frag}</div>`;
  if (/<div id="tabHotel"/.test(out)) {
    out = out.replace(/<div id="tabHotel"/, `${fpanel}<div id="tabHotel"`);
  } else {
    const li = out.lastIndexOf('</body>');
    if (li >= 0) out = out.slice(0, li) + fpanel + out.slice(li);
    else out = out + fpanel;
  }
  console.log('  + 재무(CCO) 암호화 탭 주입됨');
  return out;
}

// Copy to docs/index.html
if (!fs.existsSync(DOCS)) fs.mkdirSync(DOCS);
const gated = injectFinancial(injectMarketplace(withGate(fs.readFileSync(path.join(OUTPUT, latest), 'utf8'))));
fs.writeFileSync(path.join(DOCS, 'index.html'), gated);

// 독립 페이지(docs/marketplace-tracker.html)에도 게이트 주입 (공개 URL 보호)
const mtPath = path.join(DOCS, 'marketplace-tracker.html');
if (fs.existsSync(mtPath)) {
  fs.writeFileSync(mtPath, withGate(fs.readFileSync(mtPath, 'utf8')));
  console.log('  + marketplace-tracker.html 게이트 적용');
}

// Also keep archive
fs.writeFileSync(path.join(DOCS, latest), gated);

console.log('Updated docs/index.html (password gate applied)');

// Git commit & push
try {
  execSync('git add docs/', { cwd: ROOT, stdio: 'inherit' });
  execSync(`git commit -m "Weekly Report ${dateStr}" --allow-empty`, { cwd: ROOT, stdio: 'inherit' });
  execSync('git push', { cwd: ROOT, stdio: 'inherit' });
  console.log(`\nDeployed! URL: https://bstars00-rgb.github.io/-/`);
  console.log(`Archive: https://bstars00-rgb.github.io/-/${latest}`);
} catch (e) {
  console.error('Git push failed:', e.message);
}
