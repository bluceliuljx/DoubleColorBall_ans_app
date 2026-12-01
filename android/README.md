# Android APK 构建

把 PWA(`tools/ssq_generator/app/`)包成一个**真正的 Android APK**,
装到手机上就是一个独立应用(有图标、可离线、有原生返回键)。

技术选择:**WebView 壳 + `WebViewAssetLoader`**
把 `assets/www` 通过 `https://appassets.androidplatform.net/` 提供,
这样 `localStorage` / Service Worker / `fetch` 的行为与网页版**完全一致**
(用 `file://` 的话 localStorage 不可靠、Service Worker 也不注册)。

---

## 两条出 APK 的路

### A. 云端构建(推荐:本地什么都不用装)

GitHub 的 ubuntu runner 自带 JDK 17 + Android SDK,推代码就出 APK:

1. 把仓库推到 GitHub
2. 打开 **Actions → 「构建 Android APK」→ Run workflow**
3. 完成后在 Artifacts 里下载 `ssq-generator-apk`(里面就是 .apk)

工作流:`.github/workflows/build-apk.yml`

### B. 本地构建

双击 **`build_apk.bat`**。脚本会自动下载安装到 `C:\buildtools`:

| 组件 | 大小 | 说明 |
|---|---|---|
| JDK 17 (Temurin) | ~190 MB | AGP 8.5 要求 17+ |
| Android SDK(cmdline-tools + platform-34 + build-tools 34) | ~350 MB | |
| Gradle 8.7 | ~130 MB | AGP 8.5.2 要求 Gradle 8.7+ |
| **合计** | **~700 MB** | 只装一次 |

产物:

```
app\build\outputs\apk\release\app-release.apk
```

---

## 产物

```
tools/ssq_generator/双色球选号器.apk      ← 2.39 MB,已签名,直接装
android/app/build/outputs/apk/release/app-release.apk
```

校验:

```bash
python tools/ssq_generator/verify_apk.py
```

会检查包名 / minSdk / 启动 Activity / 签名方案 / assets 完整性 / 内置数据条数。

---

## 装到手机上

1. 把 APK 传到手机(微信/QQ/数据线/网盘都行)
2. 手机设置 → 允许「安装未知来源应用」(或安装时弹窗同意)
3. 点击 APK 安装

**不需要电脑、不需要上架、不需要 Google Play。**

adb 方式:

```bash
adb install app-release.apk
```

---

## 同步 PWA 改动
改了 `tools/ssq_generator/app/` 之后,要把资源同步进 APK:

```bash
cd tools/ssq_generator
rm -rf android/app/src/main/assets/www
mkdir -p android/app/src/main/assets/www
cp -r app/* android/app/src/main/assets/www/
rm -f android/app/src/main/assets/www/README.md
```

云端构建的工作流里已经自动做了这一步。

> ⚠️ **改 `build_apk.bat` 时注意两条硬约束**(踩过坑):
> 1. **必须是纯 ASCII** —— cmd.exe 按 OEM 代码页(中文系统是 GBK)读 `.bat`,
>    UTF-8 的中文字节会被错解成 `&` `|` `^` 等元字符,把命令拆碎
>    (症状:日志里出现 `'SSQ' 不是内部或外部命令` 这种碎片)
> 2. **必须是 CRLF 行尾** —— cmd 解析批处理依赖 CRLF,LF-only 会让它错位切行
>
> 仓库里附了 `tools/ssq_generator/fix_bat.py`,改完跑一下即可规范化:
> ```bash
> python tools/ssq_generator/fix_bat.py tools/ssq_generator/android/build_apk.bat
> ```

---

## 版本与签名

| 项 | 值 |
|---|---|
| applicationId | `com.ssq.generator` |
| minSdk | 24(Android 7.0+) |
| targetSdk / compileSdk | 34 |
| 产物体积 | 2.39 MB |

**签名凭据的处理**(重要):

- 密码**不在任何提交到仓库的文件里**。
- `keystore_helper.py` 现场随机生成密码,只写进本地 `ssq-signing.properties`
  (已加入 `.gitignore`),`build.gradle` 从那里读。
- 密钥本体在 `D:\buildtools\ssq-release.jks`,不在仓库里。
- CI 里用 `secrets.APK_KEYSTORE_PASSWORD`;没配就在 runner 上生成**一次性**密钥,
  只存在于那一次运行里。

> ⚠️ 这个 keystore 是为了"能装上"而生成的,**不是**用于上架的正式密钥。
> 如果以后要发布,换成你自己的密钥并妥善保管 —— 换了密钥就无法覆盖安装升级。

---

## App 里有什么

和网页版完全一致:

| 页签 | 内容 |
|---|---|
| **选号** | 5 注 + 覆盖统计(30/33、重叠 0)+ 期望值 + 历史数据的作用 + 对照实验 |
| **战绩** | KPI 统计块 + 累计平均命中曲线(带随机期望阈值线)+ 表格视图 + 逐期明细 |
| **留痕** | 开奖前记录、开奖后结算、导出 CSV |
| **设置** | 注数、数据源、自动留痕、深浅色 |

**数据**:内置 3,534 期快照(离线可用);也可在「设置」里填 GitHub Actions 自动更新的
`latest.json` 地址(带 CORS 头,网页和 App 都能取)。

**留痕与战绩存在手机本地**,不上传任何服务器。

---

**免责**:本工具是统计方法论演示与个人记录工具,不构成任何购彩推荐,不构成投资建议。
开奖数据以中国福利彩票官方发布为准。
