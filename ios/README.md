# iOS(Capacitor)

用 Capacitor 把同一个 PWA 包成 iOS App。**界面与安卓/网页版完全一致**(同一份 `app/` 代码)。

## 出一条 IPA

### 方式 A:GitHub Actions(推荐,不需要 Mac)

工作流:`.github/workflows/build-ios.yml`

1. 把仓库推到 GitHub
2. Actions → 「构建 iOS IPA」→ Run workflow
3. 产物 Artifacts 里下载 `.ipa`

### 方式 B:本机(macOS + Xcode)

```bash
cd tools/ssq_generator/ios
npm install
mkdir -p www && cp -r ../app/* www/ && rm -f www/README.md
npx cap add ios
npx cap sync ios
npx cap open ios      # 在 Xcode 里选设备 → Product → Archive
```

## ⚠️ 装到 iPhone 的签名前提(这是 iOS 和 Android 最大的区别)

| 方式 | 需要 | 有效期 | 费用 |
|---|---|---|---|
| **免费 Apple ID** | Xcode 免费 provisioning | **7 天**,到期要重签 | 0 |
| **付费开发者账号** | Apple Developer Program | **1 年** | $99/年 |
| TestFlight | 付费账号 | 90 天/版本 | $99/年 |

**Android 的 APK 直接传就能装;iOS 的 IPA 必须经过苹果的签名体系。**
没有账号的话,GitHub Actions 只能产出**未签名**的 IPA,装不上真机。

## 如果暂时不想折腾签名

**用 PWA 就够了**:iPhone 用 Safari 打开网页 → 分享 → 「添加到主屏幕」。
得到的是独立图标、全屏、可离线、能存留痕和战绩 —— 体验和原生 App 基本一样,零成本零门槛。

## 数据更新

iOS 走 `CapacitorHttp`(Capacitor 的原生 HTTP 插件,不受 CORS 限制),
和安卓的原生桥是同一套思路:应用内点右上角刷新按钮即可抓到最新开奖数据。

安卓用自建的 `AndroidBridge`(Java 实现),iOS 用 Capacitor 内置的 `CapacitorHttp`。

---

**免责**:本工具是统计方法论演示与个人记录工具,不构成任何购彩推荐。
