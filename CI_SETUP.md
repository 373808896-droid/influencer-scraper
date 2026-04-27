# GitHub Actions 自动抓取 - 部署指南

## 📋 概述

将抖音/快手达人作品数据抓取部署到 GitHub Actions，实现：
- ✅ **每天自动运行**（北京时间 09:00）
- ✅ **手动触发**（GitHub 页面一键运行）
- ✅ **微信推送通知**（Server酱）
- ✅ **结果文件下载**（Excel + JSON 自动保存）

---

## 🔧 部署步骤（3步搞定）

### 第一步：配置 GitHub Secrets（2个）

进入仓库 `https://github.com/373808896-droid/influencer-management` → **Settings** → 左侧 **Secrets and variables** → **Actions**

#### Secret 1: `DOUYIN_COOKIES`
抖音登录后的 Cookie 字符串（已提取保存至 `douyin_cookies.txt`）

#### Secret 2: `SERVERCHAN_SENDKEY`
Server酱 SendKey：**SCT342897TcIAbTfZSKhIpLqwA5B6Kn12I**

> ⚠️ Cookie 有效期约30天，过期后需重新设置！

### 第二步：推送代码

```bash
git add .
git commit -m "feat: GitHub Actions自动抓取+微信通知"
git push origin main
```

需要推送的文件：
```
.github/workflows/scrape-douyin.yml    ← 工作流配置
scrape_works_dy_ci.js                   ← CI版抓取脚本
scrape_results_FINAL.json               ← 达人URL数据源
influencer-management/frontend/src/data/seedData.js  ← 战场匹配数据
scripts/wecom_notify.js                 ← 微信通知脚本
package.json                            ← 依赖声明
.gitignore                              ← 敏感文件排除
```

### 第三步：验证

1. 仓库 **Actions** 标签页 → 看到「**抖音数据自动抓取**」工作流
2. 点击 **Run workflow** → 选择 `douyin` → **Run**
3. 观察日志等待完成
4. **微信收到通知** ✅
5. **Artifacts** 区域下载 Excel 文件

---

## 📱 通知效果示例

微信收到的消息：

```
✅ 抖音数据抓取完成

📊 数据概况
┌──────────┬────────┐
│ 达人总数 │   64   │
│ 成功达人 │   62   │
│ 作品总数 │  1256  │
│ 有效作品 │  1198  │
└──────────┴────────┘

时间: 2026/4/27 11:20
由 GitHub Actions 自动发送
```

---

## ⏰ 定时任务

| 设置 | 值 |
|------|---|
| 时区 | UTC (北京时间-8) |
| 执行时间 | 每天 09:00 |
| Cron | `0 1 * * *` |

---

## ❓ 常见问题

**Q: Cookie 过期了？**
→ 重新运行 `node extract_cookies.js` 提取新Cookie，更新Secret。

**Q: 收不到微信通知？**
→ 检查 Server酱 SendKey 是否正确，登录 sct.ftqq.com 确认账号状态。

**Q: 如何只测试少量达人？**
→ 手动触发时环境变量设 `MAX_INFLUENCERS=5`
