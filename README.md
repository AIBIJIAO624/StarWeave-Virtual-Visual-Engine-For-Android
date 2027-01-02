# StarWeave Virtual Visual Engine For Android

StarWeave 自研视觉小说引擎的安卓虚拟运行时应用。APK 体积轻量，但不是空壳：内置完整的 `.swv` 脚本运行时、`.swp` 资源包读取器和播放器功能。

## 功能

- **运行自研 .swv 脚本**：`label / say / scene / show / hide / choice / jump / call / return / set / persist / if-else / play music / play sound / end`
- **打开 .swp 游戏包**：兼容桌面版 SWPKGV1 容器（SHA-256 密钥流 + zlib），可直接解密读取脚本和资源
- **打开游戏文件夹**：通过系统文件夹选择器导入包含 `.swproj` 或 `game/` 的项目
- **内置示例游戏**：`MyFirstVN`（背景图、SVG 立绘、对话、选项、变量、条件判断、背景音乐）
- **播放器**：打字机效果、点击/空格/回车推进、数字键选选项、自动播放、快进、回退、对话历史（H）
- **存档**：6 个存档槽 + 快速存档/读档（F5 / F9），存档格式与桌面版一致（`toDict` 状态）
- **设置**：文字速度（慢/中/快/瞬间）、字号（小/中/大/特大）
- **画面**：背景图（png/jpg/jpeg/webp/bmp/gif/svg）、立绘（farleft/left/center/right/farright）、音乐/音效（ogg/mp3/wav/flac/opus/m4a）

## 架构

- `app/src/main/java/com/starweave/virtual/MainActivity.java`：WebView 宿主 + 文件选择/导入桥接（SAF，无需存储权限）
- `app/src/main/assets/engine.js`：`.swv` 解析/编译器、虚拟机、`.swp` 解密读取器（纯 JS，无外部依赖）
- `app/src/main/assets/app.js` + `index.html` + `style.css`：界面、播放器、存读档、设置、历史
- `app/src/main/assets/demo/`：内置示例项目

## 构建

推送 `v*` tag 或手动运行 Actions `Build StarWeave Virtual Android APK`；或本地：

```sh
gradle assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

## 许可

Copyright © HOS / StarWeave. 详见 LICENSE。
