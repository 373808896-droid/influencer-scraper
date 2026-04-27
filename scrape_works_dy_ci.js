/**
 * 抖音作品数据抓取脚本 - CI版（GitHub Actions 专用）
 * 
 * 改进点：
 * - 无头浏览器模式（headless Chromium）
 * - Cookie认证（替代本地QQ浏览器登录态）
 * - 微信通知（Server酱）
 * - 完整错误处理和日志输出
 * 
 * 环境变量：
 *   CI_MODE=true           → CI环境标识
 *   HEADLESS=true          → 无头浏览器模式
 *   DOUYIN_COOKIES         → 抖音登录Cookie
 *   SERVERCHAN_SENDKEY     → Server酱SendKey（微信通知）
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

// ========== 配置 ==========
const IS_CI = process.env.CI_MODE === 'true';
const IS_HEADLESS = process.env.HEADLESS === 'true' || IS_CI;
const DATA_FILE = path.join(__dirname, 'scrape_results_FINAL.json');
const OUTPUT_JSON = path.join(__dirname, 'works_douyin.json');
const OUTPUT_XLSX = path.join(__dirname, '抖音达人作品数据.xlsx');
const SEED_DATA_FILE = path.join(__dirname, 'influencer-management/frontend/src/data/seedData.js');
const LOG_FILE = path.join(IS_CI ? process.env.GITHUB_WORKSPACE || __dirname : __dirname, 'scrape_dy_ci_log.txt');

const SERVERCHAN_KEY = process.env.SERVERCHAN_SENDKEY || '';
const COOKIES_STR = process.env.DOUYIN_COOKIES || '';

// 清空日志
try { fs.writeFileSync(LOG_FILE, ''); } catch(e) {}
function log(msg) {
  const ts = new Date().toLocaleString();
  const line = `[${ts}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch(e) {}
}

log('=' .repeat(60));
log(`抖音作品数据抓取 CI版`);
log(`环境: ${IS_CI ? 'GitHub Actions CI' : '本地'}`);
log(`无头模式: ${IS_HEADLESS ? '是' : '否'}`);
log(`Cookie: ${COOKIES_STR ? `已配置(${COOKIES_STR.length}字符)` : '❌ 未配置'}`);
log(`微信通知: ${SERVERCHAN_KEY ? '已配置(Server酱)' : '❌ 未配置'}`);
log(`开始时间: ${new Date().toLocaleString()}`);
log('=' .repeat(60));

// ========== 统计变量 ==========
let stats = {
  totalInfluencers: 0,
  successInfluencers: 0,
  totalWorks: 0,
  validWorks: 0,
  failedWorks: 0,
  skippedInvalid: 0,
  errors: []
};

(async () => {
  // ====== 1. 检查前置条件 ======
  log('\n[1/6] 检查前置条件...');
  
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`达人数据源文件不存在: ${DATA_FILE}`);
  }
  log(`  ✅ 数据源文件: ${DATA_FILE}`);

  if (!COOKIES_STR && !IS_CI) {
    log('  ⚠️ 未配置 Cookie，将尝试无登录状态抓取（可能受限）');
  }

  // 读取达人列表
  const finalData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  const dyList = (finalData.results?.douyin || []).filter(r => r.finalUrl && r.followers > 0);
  
  // CI模式下限制数量用于测试，生产可去掉
  const MAX_INFLUENCERS = parseInt(process.env.MAX_INFLUENCERS || '9999');
  const runList = dyList.slice(0, Math.min(dyList.length, MAX_INFLUENCERS));
  
  stats.totalInfluencers = runList.length;
  log(`  ✅ 抖音达人: 共${dyList.length}个，本次抓取${runList.length}个`);

  // ====== 2. 启动浏览器 ======
  log('\n[2/6] 启动浏览器...');

  let context;
  try {
    const launchOpts = {
      headless: IS_HEADLESS,
      args: [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      ]
    };

    let browser;
    if (IS_CI) {
      // CI环境使用系统chromium
      browser = await chromium.launch(launchOpts);
      context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 800 },
      });
    } else {
      // 本地环境使用持久化上下文（保留登录态）
      const browserPath = process.env.BROWSER_PATH || 'D:\\QQBrowser\\21.0.8335.400\\QQBrowser.exe';
      try {
        context = await chromium.launchPersistentContext(
          path.join(__dirname, 'browser_session', 'default'),
          { ...launchOpts, executablePath: browserPath }
        );
      } catch(e) {
        log(`  ⚠️ 持久化上下文启动失败: ${e.message}，回退到普通模式`);
        context = await chromium.launch(launchOpts);
      }
    }
    
    log('  ✅ 浏览器已启动');
  } catch(e) {
    throw new Error(`浏览器启动失败: ${e.message}`);
  }

  const mainPage = await context.newPage();

  // ====== 3. 登录抖音（设置Cookie）=====
  log('\n[3/6] 准备登录状态...');

  if (COOKIES_STR) {
    try {
      await mainPage.goto('https://www.douyin.com', { waitUntil: 'domcontentloaded', timeout: 20000 });
      
      // 解析并注入Cookie
      const cookiePairs = COOKIES_STR.split(';').map(c => c.trim()).filter(Boolean);
      const cookies = [];
      
      for (const pair of cookiePairs) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx <= 0) continue;
        cookies.push({
          name: pair.substring(0, eqIdx).trim(),
          value: pair.substring(eqIdx + 1).trim(),
          domain: '.douyin.com',
          path: '/'
        });
      }

      await context.addCookies(cookies);
      log(`  ✅ 已注入 ${cookies.length} 个 Cookie`);
      
      await mainPage.waitForTimeout(2000);
      await mainPage.reload({ waitUntil: 'domcontentloaded' });
      await mainPage.waitForTimeout(3000);

      // 验证登录状态
      const bodyText = await mainPage.textContent('body').catch(() => '');
      if (bodyText.includes('创作中心') || bodyText.includes('消息')) {
        log('  ✅ Cookie有效，已登录');
      } else {
        log('  ⚠️ Cookie可能已过期，继续尝试抓取...');
      }
    } catch(e) {
      log(`  ⚠️ Cookie设置失败: ${e.message?.substring(0,50)}`);
    }
  } else {
    // 无Cookie时访问首页检查是否需要登录
    try {
      await mainPage.goto('https://www.douyin.com', { waitUntil: 'domcontentloaded', timeout: 15000 });
      await mainPage.waitForTimeout(2000);
      log('  ⚠️ 无Cookie配置，部分内容可能无法获取');
    } catch(e) {}
  }

  // ====== 4. 逐个达人抓取 ======
  log('\n[4/6] 开始抓取达人数据...');
  
  const allResults = [];

  for (let i = 0; i < runList.length; i++) {
    const inf = runList[i];
    log(`\n[${String(i+1).padStart(2)}/${runList.length}] ${inf.name} (${formatFollowers(inf.followers)}粉丝)`);

    try {
      const result = await scrapeInfluencer(context, mainPage, inf);
      allResults.push(result);

      if ((result.works || []).length > 0) {
        stats.successInfluencers++;
        stats.validWorks += result.works.filter(w => 
          w.likes > 0 || w.comments > 0 || (w.title && w.title !== '')
        ).length;
        stats.totalWorks += (result.works || []).length;
      }

      // 随机间隔避免被限流
      const delay = 1500 + Math.random() * 1500;
      log(`    ⏱ 等待 ${Math.round(delay)}ms...`);
      await new Promise(r => setTimeout(r, delay));

    } catch(err) {
      stats.errors.push(`${inf.name}: ${err.message?.substring(0,60)}`);
      log(`  ❌ 达人抓取失败: ${err.message?.substring(0,60)}`);
      allResults.push({ name: inf.name, works: [], error: err.message?.substring(0,80) });
    }
  }

  // ====== 5. 匹配战场信息 & 保存结果 ======
  log('\n[5/6] 处理数据并保存...');

  // 匹配战场和游戏产品
  matchBattlefield(allResults);

  // 过滤完全无效的数据
  for (const inf of allResults) {
    if (!inf.works) continue;
    const beforeCount = inf.works.length;
    inf.works = inf.works.filter(w => {
      return (w.title && w.title !== '') ||
             (w.publishDate && w.publishDate !== '') ||
             (w.likes > 0 || w.comments > 0 || w.shares > 0 || w.favorites > 0);
    });
    stats.skippedInvalid += beforeCount - inf.works.length;
  }

  // 构建最终输出
  const output = {
    scrapedAt: new Date().toISOString(),
    platform: 'douyin',
    targetMonth: getTargetMonth(),
    version: 'CI-V1-GitHubActions',
    summary: {
      totalInfluencers: allResults.length,
      withData: allResults.filter(r => (r.works||[]).length > 0).length,
      totalWorksFound: allResults.reduce((sum, r) => sum + (r.works||[]).length, 0)
    },
    data: allResults
  };

  // 保存JSON
  fs.writeFileSync(OUTPUT_JSON, JSON.stringify(output, null, 2));
  log(`  ✅ JSON: ${OUTPUT_JSON}`);

  // 生成Excel
  generateExcel(output);
  log(`  ✅ Excel: ${OUTPUT_XLSX}`);

  // 更新统计
  stats.totalWorks = output.summary.totalWorksFound;

  // ====== 6. 关闭浏览器 ======
  log('\n[6/6] 完成！');
  await context.close();
  if (browser) await browser.close();

  // 输出最终汇总
  printSummary();

  // 发送微信通知（Server酱）
  await sendServerChanNotification(stats);

  // 写入统计文件供通知脚本读取
  fs.writeFileSync(path.join(__dirname, '_scrape_stats.json'), JSON.stringify(stats, null, 2));

  process.exit(stats.errors.length > 0 && stats.successInfluencers === 0 ? 1 : 0);

})().catch(err => {
  log(`\n💥 致命错误: ${err.message}`);
  log(err.stack || '');
  stats.errors.push(`致命: ${err.message}`);
  
  // 尝试发送失败通知
  sendServerChanNotification(stats).catch(() => {});
  fs.writeFileSync(path.join(__dirname, '_scrape_stats.json'), JSON.stringify(stats, null, 2));
  process.exit(1);
});


// ========== 核心函数 ==========

/**
 * 单个达人的视频列表抓取
 */
async function scrapeInfluencer(context, mainPage, inf) {
  const result = { name: inf.name, battlefield: '', gameProduct: '', works: [] };
  
  // 进入达人主页
  await mainPage.goto(inf.finalUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await mainPage.waitForTimeout(4000);

  // 滚动加载视频列表
  for (let sc = 0; sc < 20; sc++) {
    const h1 = await mainPage.evaluate(() => document.body.scrollHeight);
    await mainPage.evaluate(() => window.scrollBy(0, 1500));
    await mainPage.waitForTimeout(500);
    const h2 = await mainPage.evaluate(() => document.body.scrollHeight);
    if (Math.abs(h1 - h2) < 100) break;
  }

  // 提取视频链接
  const videos = await mainPage.evaluate(() => {
    const list = [];
    const seen = new Set();
    document.querySelectorAll('a[href*="/video/"]').forEach(a => {
      const m = a.href.match(/\/video\/(\d+)/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);
      list.push({ vid: m[1], href: a.href });
    });
    return list;
  });

  log(`  📋 发现 ${videos.length} 个视频`);

  if (videos.length === 0) {
    log(`  ⚠️ 未找到任何视频`);
    return result;
  }

  // 取前30条逐个获取详情（按时间排序，最新的在前）
  const maxVideos = Math.min(videos.length, 30);
  const confirmedWorks = [];

  for (let vi = 0; vi < maxVideos; vi++) {
    const v = videos[vi];
    
    try {
      const workData = await scrapeVideoDetail(context, v.href);
      
      if (workData) {
        if (workData.isInvalid) {
          stats.skippedInvalid++;
        } else {
          confirmedWorks.push(workData);
          
          // 只记录有数据的
          if (workData.likes > 0 || workData.comments > 0) {
            log(`    ✅ ${(workData.title||'-').substring(0,25)} | ${workData.publishDate||'-'} | 赞${workData.likes} 评${workData.comments} 转${workData.shares}`);
          }
        }
      }
    } catch(err) {
      stats.failedWorks++;
    }

    // 短间隔
    await new Promise(r => setTimeout(r, 600 + Math.random() * 400));
  }

  result.works = confirmedWorks;
  log(`  ✅ 有效作品: ${confirmedWorks.length}/${maxVideos}`);

  return result;
}


/**
 * 单个视频详情页抓取（多策略）
 */
async function scrapeVideoDetail(context, url) {
  let detailPage = null;
  
  try {
    detailPage = await context.newPage();

    // 路由拦截
    let apiData = null;
    let routeSet = false;

    try {
      await detailPage.route('**/*', async (route) => {
        const reqUrl = route.request().url();
        
        if ((reqUrl.includes('/aweme/v1/web/aweme/detail/') ||
             reqUrl.includes('/aweme/detail/') ||
             reqUrl.match(/item_id[s]?=\d+/)) && !apiData) {
          
          try {
            const response = await route.fetch();
            const ct = response.headers()['content-type'] || '';
            if (ct.includes('json')) {
              const json = await response.json().catch(() => null);
              if (json && (json.aweme_detail || json.statistics)) {
                apiData = json;
              }
            }
          } catch(e) {}
        }
        await route.continue();
      });
      routeSet = true;
    } catch(e) {}

    // 规范化URL
    let cleanUrl = url;
    const vidMatch = url.match(/\/video\/(\d+)/);
    if (vidMatch) {
      cleanUrl = `https://www.douyin.com/video/${vidMatch[1]}`;
    }

    // 访问页面
    await detailPage.goto(cleanUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await detailPage.waitForTimeout(6000);

    // 提取数据
    let title = '', publishDate = '';
    let plays = 0, likes = 0, comments = 0, shares = 0, favorites = 0;

    // === 策略1: API数据 ===
    if (apiData) {
      try {
        const aweme = apiData.aweme_detail || apiData;
        const st = aweme.statistics || {};
        
        plays = extractNum(st, ['play_count', 'playCount', 'view_count']);
        likes = extractNum(st, ['digg_count', 'like_count', 'diggCount']);
        comments = extractNum(st, ['comment_count', 'commentCount']);
        shares = extractNum(st, ['share_count', 'shareCount']);
        favorites = extractNum(st, ['collect_count', 'collectCount']);

        title = (aweme.desc || '').trim();
        
        if (aweme.create_time) {
          const ts = typeof aweme.create_time === 'string' ? parseInt(aweme.create_time) : Number(aweme.create_time);
          publishDate = new Date(ts > 1e12 ? ts : ts * 1000).toISOString().split('T')[0];
        }
      } catch(e) {}
    }

    // === 策略2: SSR渲染数据 ===
    if ((!title || likes === 0)) {
      try {
        const ssrData = await detailPage.evaluate(() => {
          for (const s of document.querySelectorAll('script:not([src])')) {
            const t = s.textContent || '';
            if (t.includes('"statistics"') || t.includes('"desc"')) return t;
          }
          const el = document.getElementById('RENDER_DATA');
          return el ? decodeURIComponent(el.textContent) : null;
        });

        if (ssrData) {
          const descM = ssrData.match(/"desc"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (descM && !title) title = unescapeJson(descM[1]).trim();

          const timeM = ssrData.match(/"create_time"\s*:\s*(\d{10,13})/);
          if (timeM && !publishDate) {
            const ts = Number(timeM[1]);
            publishDate = new Date(ts > 1e12 ? ts : ts * 1000).toISOString().split('T')[0];
          }

          const statsM = ssrData.match(/"statistics"\s*:\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/);
          if (statsM) {
            try {
              const raw = statsM[1];
              const lastB = raw.lastIndexOf('}');
              const st = JSON.parse(raw.substring(0, lastB + 1));
              
              if (likes === 0) likes = extractNum(st, ['digg_count', 'like_count']);
              if (comments === 0) comments = extractNum(st, ['comment_count']);
              if (shares === 0) shares = extractNum(st, ['share_count']);
              if (favorites === 0) favorites = extractNum(st, ['collect_count']);
              if (plays === 0) plays = extractNum(st, ['play_count']);
            } catch(e) {
              // 正则备用
              const raw = statsM[1];
              if (likes === 0) likes = regexNum(raw, /digg[_\w]*count["']?\s*:\s*(\d+)/i);
              if (comments === 0) comments = regexNum(raw, /comment[_\w]*count["']?\s*:\s*(\d+)/i);
              if (shares === 0) shares = regexNum(raw, /share[_\w]*count["']?\s*:\s*(\d+)/i);
              if (favorites === 0) favorites = regexNum(raw, /collect[_\w]*count["']?\s*:\s*(\d+)/i);
              if (plays === 0) plays = regexNum(raw, /play[_\w]*count["']?\s*:\s*(\d+)/i);
            }
          }
        }
      } catch(e) {}
    }

    // === 策略3: DOM选择器 ===
    if (!title) {
      try {
        const dom = await detailPage.evaluate(() => ({
          t: document.querySelector('[data-e2e="video-desc"]')?.textContent?.trim()
               || document.querySelector('.video-desc')?.textContent?.trim()
               || '',
          d: document.querySelector('[data-e2e="video-publish-time"]')?.textContent?.trim() || ''
        }));
        
        if (dom.t) title = dom.t.replace(/-抖音.*$/, '').trim();
        if (dom.d && !publishDate) {
          const parsed = parseRelativeDate(dom.d);
          if (parsed) publishDate = parsed;
        }
      } catch(e) {}
    }

    await detailPage.close();

    // 判断无效数据
    const allZero = (likes === 0 && comments === 0 && shares === 0 && favorites === 0);
    const noMeta = (!title || title === '') && (!publishDate || publishDate === '');

    if (noMeta && allZero && url.includes('source=')) {
      return { isInvalid: true, skipReason: '搜索引擎历史链接' };
    }
    if (noMeta && allZero) {
      return { isInvalid: true, skipReason: '页面无可用数据' };
    }

    return {
      link: url,
      title: title || '',
      publishDate: publishDate || '',
      plays: plays || 0,
      likes: likes || 0,
      comments: comments || 0,
      shares: shares || 0,
      favorites: favorites || 0,
      isInvalid: false
    };

  } catch(err) {
    try { if (detailPage) await detailPage.close(); } catch(e) {}
    return null;
  }
}


/**
 * 从seedData.js匹配战场和游戏产品
 */
function matchBattlefield(results) {
  log('\n  匹配战场信息...');
  
  try {
    if (!fs.existsSync(SEED_DATA_FILE)) {
      log('  ⚠️ seedData.js 未找到');
      return;
    }

    const seedContent = fs.readFileSync(SEED_DATA_FILE, 'utf-8');
    const nameToField = {};

    const matches = seedContent.matchAll(/\{[^}]*?"达人昵称"\s*:\s*"([^"]+)"[^}]*?\}/g);
    for (const m of matches) {
      const n = m[0].match(/"达人昵称"\s*:\s*"([^"]+)"/);
      const bf = m[0].match(/"战场"\s*:\s*"([^"]+)"/);
      const gp = m[0].match(/"游戏"\s*:\s*"([^"]+)"/);
      if (n && bf) nameToField[n[1]] = { battlefield: bf[1], gameProduct: gp ? gp[1] : '' };
    }

    let matched = 0;
    for (const r of results) {
      if (nameToField[r.name]) {
        r.battlefield = nameToField[r.name].battlefield;
        r.gameProduct = nameToField[r.name].gameProduct;
        matched++;
      }
    }
    log(`  ✅ 成功匹配 ${matched}/${results.length} 个达人的战场信息`);
  } catch(e) {
    log(`  ⚠️ 战场匹配失败: ${e.message}`);
  }
}


/**
 * 生成Excel文件
 */
function generateExcel(output) {
  const rows = [];
  let seq = 1;

  for (const inf of output.data) {
    for (const w of (inf.works || [])) {
      rows.push({
        '序号': seq++,
        '战场': inf.battlefield || '',
        '游戏产品': inf.gameProduct || '',
        '达人名称': inf.name,
        '发布日期': w.publishDate || '',
        '作品链接': w.link || '',
        '作品标题': w.title || '',
        '播放量': w.plays || 0,
        '点赞量': w.likes || 0,
        '评论量': w.comments || 0,
        '转发量': w.shares || 0,
        '收藏量': w.favorites || 0
      });
    }
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    {wch:6},{wch:10},{wch:14},{wch:18},
    {wch:14},{wch:48},{wch:48},
    {wch:12},{wch:10},{wch:10},{wch:10},{wch:10}
  ];
  ws['!freeze'] = { x: 0, y: 1 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `抖音作品_${getTargetMonth()}`);
  XLSX.writeFile(wb, OUTPUT_XLSX);
}


/**
 * 发送微信通知（Server酱）
 */
async function sendServerChanNotification(statsObj) {
  if (!SERVERCHAN_KEY) {
    log('\n📱 微信通知未配置(Server酱)，跳过');
    return false;
  }

  log('\n📱 发送微信通知(Server酱)...');

  const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  const isSuccess = statsObj.errors.length === 0 || statsObj.successInfluencers > 0;
  const statusEmoji = isSuccess ? '✅' : '⚠️';

  const title = `${statusEmoji} 抖音数据抓取${isSuccess ? '完成' : '部分失败'}`;

  const desp = `## 📊 数据概况

| 项目 | 数量 |
|------|------|
| 达人总数 | ${statsObj.totalInfluencers} |
| 成功达人 | ${statsObj.successInfluencers} |
| 作品总数 | ${statsObj.totalWorks} |
| 有效作品 | ${statsObj.validWorks} |
| 跳过无效 | ${statsObj.skippedInvalid} |

> **时间**: ${now}
${statsObj.errors.length > 0 ? `\n⚠️ **错误** (${statsObj.errors.length})\n${statsObj.errors.slice(0,5).map((e, i) => `${i+1}. ${e}`).join('\n')}` : ''}

---
_由 GitHub Actions 自动发送_`;

  try {
    const https = require('https');
    
    return new Promise((resolve) => {
      const params = new URLSearchParams({ title, desp });
      const reqUrl = `https://sctapi.ftqq.com/${SERVERCHAN_KEY}.send?${params.toString()}`;
      
      https.get(reqUrl, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          log(`  ✅ 微信通知已发送: ${data}`);
          resolve(true);
        });
      }).on('error', (e) => {
        // POST备用
        log(`  ⚠️ GET失败: ${e.message}, 尝试POST...`);
        
        const body = `title=${encodeURIComponent(title)}&desp=${encodeURIComponent(desp)}`;
        const postReq = https.request(`https://sctapi.ftqq.com/${SERVERCHAN_KEY}.send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
          timeout: 10000
        }, (res2) => {
          let d = '';
          res2.on('data', c => d += c);
          res2.on('end', () => { log(`  ✅ 微信通知已发送(POST): ${d}`); resolve(true); });
        });

        postReq.on('error', (e2) => { log(`  ❌ 通知发送失败: ${e2.message}`); resolve(false); });
        postReq.write(body);
        postReq.end();
      });
    });
  } catch(e) {
    log(`  ❌ 通知异常: ${e.message}`);
    return false;
  }
}


/**
 * 打印汇总信息
 */
function printSummary() {
  log('\n' + '='.repeat(50));
  log(`✅ 抓取完成！`);
  log(`  总达人: ${stats.totalInfluencers}`);
  log(`  成功: ${stats.successInfluencers}, 作品: ${stats.totalWorks}`);
  log(`  有效: ${stats.validWorks}, 跳过无效: ${stats.skippedInvalid}`);
  if (stats.errors.length > 0) {
    log(`  ⚠️ 错误: ${stats.errors.length}`);
    stats.errors.slice(0, 5).forEach(e => log(`    - ${e}`));
  }
  log(`  时间: ${new Date().toLocaleString()}`);
  log('='.repeat(50));
}


// ========== 工具函数 ==========

function extractNum(obj, keys) {
  for (const k of keys) {
    if (typeof obj[k] === 'number' && obj[k] > 0) return obj[k];
    if (typeof obj[k] === 'string') {
      const n = parseInt(obj[k]);
      if (!isNaN(n) && n > 0) return n;
    }
  }
  return 0;
}

function regexNum(text, pattern) {
  const m = text.match(pattern);
  return m ? parseInt(m[1]) : 0;
}

function unescapeJson(str) {
  return str.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function parseRelativeDate(dateStr) {
  if (!dateStr) return null;
  const s = dateStr.trim();
  const now = new Date();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const md = s.match(/^(\d{1,2})-(\d{1,2})$/);
  if (md) return `${now.getFullYear()}-${String(md[1]).padStart(2,'0')}-${String(md[2]).padStart(2,'0')}`;
  const dm = s.match(/(\d+)\s*天前/);
  if (dm) { const d = new Date(now); d.setDate(d.getDate()-parseInt(dm[1])); return d.toISOString().split('T')[0]; }
  const hm = s.match(/(\d+)\s*小时前/);
  if (hm) { const d = new Date(now); d.setHours(d.getHours()-parseInt(hm[1])); return d.toISOString().split('T')[0]; }
  if (s.includes('昨天')) { const d = new Date(now); d.setDate(d.getDate()-1); return d.toISOString().split('T')[0]; }
  return null;
}

function formatFollowers(num) {
  if (num >= 10000) return (num/10000).toFixed(1) + '万';
  return String(num);
}

function getTargetMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
}
