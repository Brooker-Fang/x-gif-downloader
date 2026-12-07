# X GIF Downloader

在 X（Twitter）里，帖子上的 GIF 并不是 `.gif` 文件，而是一段短循环 MP4（地址通常类似 `https://video.twimg.com/tweet_video/….mp4`）。

这个 Chrome 扩展会在这类 GIF 和不超过约 15 秒的短视频上显示「下载 GIF」。点击之后，扩展在你自己的浏览器里把视频逐帧解码，编码成**真正会循环的 `.gif` 文件**，再保存到电脑。视频不会上传到任何服务器。

## 安装

需要 Chrome 111 或更新版本。

1. 克隆这个仓库，或者在 GitHub 上选 Code → Download ZIP，然后解压。
2. 打开 Chrome，地址栏输入 `chrome://extensions/`。
3. 打开右上角的「开发者模式」。
4. 点击「加载已解压的扩展程序」。
5. 选中**包含 `manifest.json` 的那一层文件夹**（解压后的仓库根目录，不要选到里面的 `src`）。
6. 打开 [x.com](https://x.com) 或 [twitter.com](https://twitter.com)。如果页面本来就开着，刷新一次。

扩展没有上架 Chrome 网上应用店，所以需要用上面的方式加载。

## 使用

1. 打开一条带 GIF 的帖子，时间线里的 GIF 也可以。可以用这条公开帖子试：<https://x.com/iAl3eez/status/2129544633084735866>
2. GIF 画面左上角（从右到左的界面则在起始一侧）会出现「下载 GIF」。
3. 点一下，按钮会依次显示下载、解码和生成进度。
4. 完成后，浏览器把文件保存到默认下载目录的 `X-GIF` 文件夹，文件名类似 `X-GIF/HY2b6guWAAAyiZ8.gif`。
5. 用系统的图片查看器打开，它应当是循环播放的 GIF，而不是 MP4。

普通的长视频不会出现这个按钮。

## 转换失败时

如果解码或编码失败，扩展会改为下载原始 MP4，按钮显示「已保存 MP4」。这样至少能把画面留下来，再用别的工具转成 GIF。

## 限制

- 只处理 GIF（`tweet_video` 这类循环短片）以及大约 **15 秒以内**的短视频。更长的视频不会整段转成 GIF。
- 转换完全在本地完成：浏览器自带的视频解码器负责拆帧，扩展里自带的 GIF 编码器负责写文件。不需要另装 ffmpeg，也不会把媒体送到别人的服务器。
- 第一次转换通常也只要一两秒（像示例里约 2.6 秒的 GIF）。十几秒的短片帧数更多，会明显更慢，按钮上能看到进度。
- GIF 最多 256 色。扩展会做全局调色板和抖动，短片看起来接近原视频，但细腻的渐变仍会比 MP4 粗糙，文件也往往比原来的 MP4 大。
- 画面最长边超过 480 像素时会缩小到 480，避免 GIF 过大。
- 需要能访问 `video.twimg.com`。如果帖子媒体还没加载出来，按钮不会出现。
- 这是 Manifest V3 扩展，用「加载已解压的扩展程序」安装。更新代码后，在 `chrome://extensions/` 里点一次刷新。

## 目录

```text
manifest.json          扩展清单
src/content.js         在帖子上找到 GIF 并放上按钮
src/inject.js          读取页面里已经返回的媒体地址
src/background.js      下载 MP4、调度转换、保存文件
src/offscreen.html     本地转码页面
src/convert.js         MP4 → GIF
src/popup.html         工具栏说明
icons/                 扩展图标
lib/                   gifenc（MIT）和 mp4box.js（BSD-3-Clause）
```

第三方许可见 `lib/gifenc.LICENSE` 和 `lib/mp4box/LICENSE`。

## 开发

媒体地址解析可以用 Node 直接跑：

```bash
node tests/media.test.js
```

## 许可

MIT，见 [LICENSE](LICENSE)。
