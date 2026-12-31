<div align="center">

<img src="docs/avatar.jpg" width="120" height="120" alt="作者头像 Lux_" style="border-radius:50%" />

# 教务课表

**多学校课表同步 · 教务 / 学习通导入 · 考试与成绩 · 上课提醒**

作者：**Lux_**  
版本号：**v1.0.9**（versionCode 10）  
编程语言：**Java（Android 原生）** + **HTML / CSS / JavaScript（WebView 界面）**  
反馈 QQ：**2899381628**（直接搜索 QQ 号添加）

</div>

> **中南民大课表 v1.0.9 下载（中南民族大学专属版，包名 `com.lux.kebiao.scuec`）**：[直接下载 APK](https://github.com/lixiaaaaa123/jiaowu-kebiao/releases/download/scuec-v1.0.9/scuec-kebiao-v1.0.9.apk) ｜ [版本页](https://github.com/lixiaaaaa123/jiaowu-kebiao/releases/tag/scuec-v1.0.9)


---

## 这是什么

教务课表是一款 Android 第三方课表工具，不依赖自建后台服务器，课表数据从学校教务系统直接同步到本机。支持多所学校档案切换、多学期课表管理、教务系统统一身份认证（账号密码 CAS / 柳职大新版统一身份认证 App 内网页登录）、学习通课表导入、考试成绩与考试安排、上课提醒、课表当前时间红线、默认 / 深色 / 毛玻璃 / iOS / 曼巴 / 初号机六套主题等。

> 非学校官方应用，个人开发，数据只保存在本机。

## 主要功能

- **多学校档案**：一个 App 管理多所学校，支持柳州职业技术大学、广西现代职业技术学院、中南民族大学等教务/认证结构。
- **教务同步**：账号密码或统一身份认证登录，拉取课表、考试、成绩；柳州职业技术大学新版统一身份认证在 App 内网页登录一次后复用教务会话同步，不保存密码。
- **学习通导入**：登录学习通后导入课表并合并到当前档案；导入按学年学期自动匹配已有学期，没有匹配时自动新建学期并切换过去。
- **多学期管理**：每所学校档案可添加多个学期，每个学期独立保存名称、第 1 周开学日期、课程与考试；在「设置 → 学期与提醒」中切换、编辑、删除（至少保留一个）。旧版本单学期数据升级后自动迁移为第一条学期。非当前学期固定显示第 1 周，不显示当天列高亮和当前时间红线，今日页与上课提醒不显示该学期课程。
- **课表视图**：胶囊周切换与细网格课表，第 N 周切换、单双周 / 周次解析、9 / 10 / 11 / 12 节作息模板；课表页右上角可快捷切换作息模板；当前时间红线始终显示并压在课程块上方；当天所在列整列高亮，表头显示蓝色胶囊标记，跨天自动切换。
- **设置中心**：按「教务 / 课表偏好 / 系统」三组展示六个入口（学校与教务、学期与提醒、外观与今日页、交互与触感、数据与隐私、关于与反馈），每项压缩为标题 + 一行摘要 + 状态标签，配统一线性图标，进入独立二级页；系统返回键优先返回设置二级页。
- **今日状态**：今日页顶部卡片与课表红线共用 `core.js` 的时间/作息逻辑，正确区分「正在上课（距下课倒计时）」「下一节课」「今日课程已全部结束」；上课前和上课中不会误报已结束。
- **考试 / 成绩**：考试按时间进入课表（带「考试」标记），成绩页按学期汇总。
- **上课提醒**：本地通知提醒，按课表时间推送，支持测试通知与开机后恢复提醒。
- **通知栏上课倒计时**：开启后仅在上课期间显示低优先级常驻通知，使用系统 Chronometer 实时显示「距下课还有」的倒计时，附课程名、教室、节次和每分钟更新的进度条；下课后自动消失并自动衔接到下一节，点击通知回到今日页。默认关闭，可在「设置 → 学期与提醒」开启或预览；开机、修改时间 / 时区、应用更新后自动重排。
- **主题与外观**：默认、深色、毛玻璃、iOS、曼巴、初号机六套主题；初号机主题带原创抽象壁纸与海报式界面；状态栏颜色与图标明暗随主题自动同步。
- **关于与更新**：
  - 「关于与反馈」展示作者头像、作者名 **Lux_**、版本号、编程语言、反馈 QQ **2899381628**。
  - **检查更新**：读取 GitHub Releases 最新版本接口，手动检查当前是否为最新版；发现新版本弹出更新说明。
  - **应用内下载更新**：点「去下载」不再跳浏览器，App 内直接下载 APK 并显示进度，可随时取消、失败重试；下载完成后校验包名与签名，通过后调起系统安装器；首次安装会引导开启「安装未知应用」权限，返回 App 后自动继续安装。
  - **自动检查更新**：默认开启，打开 App 时静默检查一次；发现新版本弹窗提示；可在「关于」里关闭，失败不打扰。
- **隐私**：无后台服务器，不上传用户课表、成绩、账号密码；检查更新只访问公开的 GitHub Releases 接口，下载更新只从 GitHub Release 下载 APK 并校验签名，不携带任何账号信息。

## 下载

- 本校本版本 APK：<https://github.com/lixiaaaaa123/jiaowu-kebiao/releases/download/scuec-v1.0.9/scuec-kebiao-v1.0.9.apk>
- 当前版本：**v1.0.9**（见 [scuec-v1.0.9](https://github.com/lixiaaaaa123/jiaowu-kebiao/releases/tag/scuec-v1.0.9)）
- 开发日志：[CHANGELOG.md](CHANGELOG.md)（正式版 v1.0.9 – v1.0.0 + 开发阶段记录）

## 技术栈

| 层级 | 技术 | 说明 |
| --- | --- | --- |
| Android 原生层 | **Java** | Activity、WebView 桥接、教务 / 学习通网络请求、提醒通知、更新检查 |
| 界面层 | **HTML / CSS / JavaScript** | 单页应用，打包在 `app/src/main/assets/`，离线运行；`core.js` 承载作息时间、课程状态与课表解析等纯逻辑 |
| 构建 | Gradle 8.9 + Android Gradle Plugin 8.7.3 | compileSdk 35 / minSdk 26 / targetSdk 35 |
| 更新 | GitHub Releases API | `UpdateClient.java` 检查最新 Release；`UpdateDownloader.java` 应用内下载、校验并调起系统安装器；`ApkProvider.java` 提供安装包文件内容源 |

## 目录结构

```text
.
├── app/
│   ├── build.gradle                     # 应用模块配置（签名从本机配置读取）
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── java/com/gxxd/kebiao/        # Java 原生层
│       │   ├── MainActivity.java        # WebView 容器 + 文件/权限/返回键
│       │   ├── Bridge.java              # JS ↔ Java 桥（同步、存储、提醒、检查更新、打开链接）
│       │   ├── UpdateClient.java        # GitHub Releases 版本检查
│       │   ├── UpdateDownloader.java    # 应用内下载 APK、进度/取消、包名与签名校验、调起安装器
│       │   ├── ApkProvider.java         # 只读 ContentProvider，向系统安装器提供 APK 文件
│       │   ├── JwClient.java            # 教务系统抓取与解析
│       │   ├── ChaoxingClient.java      # 学习通接口
│       │   ├── ChaoxingLoginActivity.java
│       │   ├── WebLoginActivity.java    # 统一身份认证 / 教务登录 WebView
│       │   ├── Store.java               # 本机档案与配置存储
│       │   ├── Notifier.java / ReminderReceiver.java / BootReceiver.java
│       ├── assets/                      # 前端界面（HTML / CSS / JS）
│       │   ├── core.js                  # 作息模板、时间定位、课程状态、课表解析（今日页与红线共用）
│       │   └── app.js                   # 页面渲染、路由、同步与提醒等业务
│       └── res/                         # 图标、主题、字符串
├── tests/core.test.js                   # 核心逻辑自动化测试（node tests/core.test.js）
├── docs/avatar.jpg                      # 作者头像
├── build.gradle
├── settings.gradle
├── gradle.properties
├── gradlew / gradlew.bat
└── keystore.properties.example          # 签名配置示例（不要提交真实密钥）
```

## 构建

环境要求：JDK 17+（开发使用 JDK 21）、Android SDK（compileSdk 35、build-tools 36.0.0）、Gradle 8.9。

```bash
# 1. 准备签名配置（可选；不配置则输出未签名 release 包）
cp keystore.properties.example keystore.properties
# 编辑 keystore.properties，填入你自己的 keystore 路径与密码

# 2. 编译 release
./gradlew assembleRelease
# 产物：app/build/outputs/apk/release/app-release.apk
```

也可以用环境变量代替 `keystore.properties`：`KB_KEYSTORE`、`KB_STORE_PASSWORD`、`KB_KEY_ALIAS`、`KB_KEY_PASSWORD`。

## 测试

```bash
node tests/core.test.js
```

覆盖课名/节次/周次解析、单节课状态、当天整体状态（上课前 / 上课中 / 课间 / 全部结束）以及课表红线位置计算。

## 检查更新说明

- 请求地址：`https://api.github.com/repos/lixiaaaaa123/jiaowu-kebiao/releases?per_page=100`，按标签前缀 `scuec-` 筛选本校更新
- 读取字段：`tag_name`（版本号）、`body`（更新说明）、`html_url`（发布页）
- 版本比较：按 `主版本.次版本.修订号` 逐段比较，仅当远端版本大于当前 `BuildConfig.VERSION_NAME` 时提示更新。
- 自动检查：默认开启；每次启动 App 在隐私声明确认后静默检查一次；可在「关于与反馈」关闭；网络失败静默忽略，不弹窗不打扰。
- 手动检查：在「关于与反馈 → 检查更新」触发，结果会明确提示「已是最新版本」或「发现新版本」。
- 应用内下载：仅允许下载仓库 Release 的 `.apk` 链接，支持重定向；下载到应用私有目录，显示进度并可取消；完成后校验 APK 包名必须为 `com.lux.kebiao.scuec` 且签名证书与当前安装应用一致，校验通过才调起系统安装器；首次安装需在系统设置允许「安装未知应用」，返回后自动继续安装。

## 反馈

- 作者：**Lux_**
- 反馈 QQ：**2899381628**
- GitHub Issues：<https://github.com/lixiaaaaa123/jiaowu-kebiao/issues>

## 声明

本项目为个人学习与自用工具，非任何学校官方产品。请遵守所在学校教务系统的使用规定，不要将本工具用于高频请求或商业化抓取。
