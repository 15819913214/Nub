# Nub 版本发布规范

## 语义化小版本递增规则
- 每次日常修复与功能小版本迭代严格按 **`+0.01`**（Patch 位 `+1`）递增，例如：
  - `v1.2.0` → `v1.2.1` → `v1.2.2` → `v1.2.3`
- 仅在重大架构换代或里程碑级大版本更新时调整次版本号（Minor）或主版本号（Major）。

## 发布同步清单
每次发版需同步更新以下位置并保持版本号完全一致：
1. `apps/desktop/package.json` 中的 `version`
2. `apps/web/src/views/SettingsView.tsx` 与 `apps/web/src/layout/AppShell.tsx` 默认显示版本号
3. `apps/web/src/landing/LandingPage.tsx` 中的 `GITHUB_RELEASES_WIN_EXE` 安装包直链
4. GitHub Release 标签 `vX.Y.Z` 及其 Windows 安装包资产 `Nub-Setup-X.Y.Z.exe`
5. GitHub Pages 根目录 `latest.json`（供客户端一键自动更新秒速免限流探测）
