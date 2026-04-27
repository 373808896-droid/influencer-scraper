/**
 * 微信通知脚本（Server酱）
 * 
 * 通过 Server酱 (sct.ftqq.com) 发送抓取结果到微信
 * 
 * 环境变量：
 *   SERVERCHAN_SENDKEY - Server酱的SendKey
 *   RUN_STATUS - GitHub Actions运行状态（success/failure）
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const SENDKEY = process.env.SERVERCHAN_SENDKEY || '';
const RUN_STATUS = process.env.RUN_STATUS || 'unknown';
const RUN_NUMBER = process.env.RUN_NUMBER || '-';
const RUN_ID = process.env.RUN_ID || '-';

// 读取统计数据
let stats = {};
try {
  const statsFile = path.join(__dirname, '..', '_scrape_stats.json');
  stats = JSON.parse(fs.readFileSync(statsFile, 'utf-8'));
} catch(e) {
  console.log('⚠️ 未找到统计数据文件，使用空数据');
  stats = { totalInfluencers: 0, successInfluencers: 0, totalWorks: 0, errors: [] };
}

if (!SENDKEY) {
  console.log('⚠️ SERVERCHAN_SENDKEY 未配置，跳过通知');
  process.exit(0);
}

const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
const isSuccess = RUN_STATUS === 'success' && (stats.errors?.length === 0 || stats.successInfluencers > 0);

// 构建消息
const statusIcon = isSuccess ? '✅' : (RUN_STATUS === 'failure' ? '❌' : '⚠️');
const statusText = isSuccess ? '成功' : (RUN_STATUS === 'failure' ? '失败' : '部分完成');

// Server酱支持Markdown
const title = `${statusIcon} 抖音数据抓取${statusText}`;

const desp = `
## 📊 数据概况

| 项目 | 数量 |
|------|------|
| 达人总数 | ${stats.totalInfluencers || 0} |
| 成功达人 | ${stats.successInfluencers || 0} |
| 作品总数 | ${stats.totalWorks || 0} |
| 有效作品 | ${stats.validWorks || 0} |
| 跳过无效 | ${stats.skippedInvalid || 0} |

> **时间**: ${now}
> **编号**: #${RUN_NUMBER}

${(stats.errors?.length > 0) ? `\n## ⚠️ 错误详情\n${stats.errors.slice(0, 5).map((e, i) => `${i+1}. ${e}`).join('\n')}${stats.errors.length > 5 ? `\n...共 ${stats.errors.length} 个错误` : ''}` : ''}

---
*由 GitHub Actions 自动发送*
`;

// Server酱 API: GET https://sctapi.ftqq.com/{SendKey}.send?title=xxx&desp=xxx
const apiUrl = `https://sctapi.ftqq.com/${SENDKEY}.send`;
const queryParams = new URLSearchParams({
  title: title,
  desp: desp,
  channel: '9'  // 通道9=微信服务号推送（更稳定）
});

console.log(`📱 发送微信通知(Server酱)...`);
console.log(`   状态: ${statusText}`);

const reqUrl = `${apiUrl}?${queryParams.toString()}`;
const urlObj = new URL(reqUrl);

https.get(reqUrl, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log(`✅ 微信通知已发送: ${data}`);
    process.exit(0);
  });
}).on('error', (e) => {
  // 备用：用POST方式重试
  console.log(`  ⚠️ GET方式失败: ${e.message}, 尝试POST方式...`);
  
  const body = `title=${encodeURIComponent(title)}&desp=${encodeURIComponent(desp)}`;
  
  const postReq = https.request(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
    timeout: 10000
  }, (res2) => {
    let d = '';
    res2.on('data', c => d += c);
    res2.on('end', () => {
      console.log(`✅ 微信通知已发送(POST): ${d}`);
      process.exit(0);
    });
  });

  postReq.on('error', (e2) => {
    console.error(`❌ 通知发送失败: ${e2.message}`);
    process.exit(1);
  });

  postReq.write(body);
  postReq.end();
});
