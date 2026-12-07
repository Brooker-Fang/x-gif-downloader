# X GIF Downloader

On X (Twitter), GIFs in posts are not `.gif` files. They are short looping MP4s (URLs usually look like `https://video.twimg.com/tweet_video/….mp4`).

This Chrome extension shows a **Download GIF** button on those GIFs and on short videos of about 15 seconds or less. After you click it, the extension decodes the video frame by frame in your own browser, encodes a **real looping `.gif` file**, and saves it to your computer. The video is never uploaded to a server.

在 X（Twitter）里，帖子上的 GIF 并不是 `.gif` 文件，而是一段短循环 MP4（地址通常类似 `https://video.twimg.com/tweet_video/….mp4`）。

这个 Chrome 扩展会在这类 GIF 和不超过约 15 秒的短视频上显示 **Download GIF**。点击之后，扩展在你自己的浏览器里把视频逐帧解码，编码成**真正会循环的 `.gif` 文件**，再保存到电脑。视频不会上传到任何服务器。

## Install / 安装

Chrome 111 or newer is required. 需要 Chrome 111 或更新版本。

1. Clone this repository, or on GitHub choose Code → Download ZIP and unzip it.
   克隆这个仓库，或者在 GitHub 上选 Code → Download ZIP，然后解压。
2. Open Chrome and go to `chrome://extensions/`.
   打开 Chrome，地址栏输入 `chrome://extensions/`。
3. Turn on **Developer mode** in the top-right corner.
   打开右上角的「开发者模式」。
4. Click **Load unpacked**.
   点击「加载已解压的扩展程序」。
5. Select the folder that contains `manifest.json` (the repository root after unzipping, not the inner `src` folder).
   选中**包含 `manifest.json` 的那一层文件夹**（解压后的仓库根目录，不要选到里面的 `src`）。
6. Open [x.com](https://x.com) or [twitter.com](https://twitter.com). If the page is already open, refresh it.
   打开 [x.com](https://x.com) 或 [twitter.com](https://twitter.com)。如果页面本来就开着，刷新一次。

This extension is not on the Chrome Web Store, so it has to be loaded this way.
扩展没有上架 Chrome 网上应用店，所以需要用上面的方式加载。

## Use / 使用

1. Open a post that has a GIF. Timeline GIFs work too. You can try this public post: <https://x.com/iAl3eez/status/2129544633084735866>
   打开一条带 GIF 的帖子，时间线里的 GIF 也可以。可以用这条公开帖子试：<https://x.com/iAl3eez/status/2129544633084735866>
2. **Download GIF** appears in the top-right corner of the clip.
   GIF 画面右上角会出现 **Download GIF**。
3. Click it. The button shows download, decode, and encode progress.
   点一下，按钮会依次显示下载、解码和生成进度。
4. When it finishes, the browser saves the file to the `X-GIF` folder in your default downloads directory, with a name like `X-GIF/HY2b6guWAAAyiZ8.gif`.
   完成后，浏览器把文件保存到默认下载目录的 `X-GIF` 文件夹，文件名类似 `X-GIF/HY2b6guWAAAyiZ8.gif`。
5. Open it in your system image viewer. It should be a looping GIF, not an MP4.
   用系统的图片查看器打开，它应当是循环播放的 GIF，而不是 MP4。

Regular long videos do not get this button.
普通的长视频不会出现这个按钮。

## If conversion fails / 转换失败时

If decoding or encoding fails, the extension downloads the original MP4 instead, and the button shows **Saved MP4**. That at least keeps the clip, which you can convert to a GIF with another tool.

如果解码或编码失败，扩展会改为下载原始 MP4，按钮显示 **Saved MP4**。这样至少能把画面留下来，再用别的工具转成 GIF。

## Limits / 限制

- Only GIFs (`tweet_video` looping clips) and short videos of about **15 seconds or less** are converted. Longer videos are not turned into a full GIF.
  只处理 GIF（`tweet_video` 这类循环短片）以及大约 **15 秒以内**的短视频。更长的视频不会整段转成 GIF。
- Conversion is entirely local: the browser's own video decoder extracts frames, and the bundled GIF encoder writes the file. You do not need ffmpeg, and media is not sent to anyone else's server.
  转换完全在本地完成：浏览器自带的视频解码器负责拆帧，扩展里自带的 GIF 编码器负责写文件。不需要另装 ffmpeg，也不会把媒体送到别人的服务器。
- The first conversion usually takes a second or two (the sample GIF is about 2.6 seconds). A 10-plus-second clip has more frames and is clearly slower; progress is shown on the button.
  第一次转换通常也只要一两秒（像示例里约 2.6 秒的 GIF）。十几秒的短片帧数更多，会明显更慢，按钮上能看到进度。
- GIFs are limited to 256 colors. The extension uses a global palette and dithering, so short clips look close to the original video, but fine gradients are still rougher than MP4, and the file is often larger than the original MP4.
  GIF 最多 256 色。扩展会做全局调色板和抖动，短片看起来接近原视频，但细腻的渐变仍会比 MP4 粗糙，文件也往往比原来的 MP4 大。
- If the longer edge is over 480 pixels, the frame is scaled down to 480 to keep the GIF from getting too large.
  画面最长边超过 480 像素时会缩小到 480，避免 GIF 过大。
- Access to `video.twimg.com` is required. The button will not appear if the post's media has not loaded yet.
  需要能访问 `video.twimg.com`。如果帖子媒体还没加载出来，按钮不会出现。
- This is a Manifest V3 extension, installed with **Load unpacked**. After you update the code, click Reload on `chrome://extensions/`.
  这是 Manifest V3 扩展，用「加载已解压的扩展程序」安装。更新代码后，在 `chrome://extensions/` 里点一次刷新。

## Layout / 目录

```text
manifest.json          Extension manifest / 扩展清单
src/content.js         Finds GIFs and places the button / 在帖子上找到 GIF 并放上按钮
src/inject.js          Reads media URLs already returned by the page / 读取页面里已经返回的媒体地址
src/background.js      Downloads the MP4, runs conversion, saves the file / 下载 MP4、调度转换、保存文件
src/offscreen.html     Local conversion page / 本地转码页面
src/convert.js         MP4 → GIF
src/popup.html         Toolbar instructions / 工具栏说明
icons/                 Extension icons / 扩展图标
lib/                   gifenc (MIT) and mp4box.js (BSD-3-Clause)
```

Third-party licenses are in `lib/gifenc.LICENSE` and `lib/mp4box/LICENSE`.
第三方许可见 `lib/gifenc.LICENSE` 和 `lib/mp4box/LICENSE`。

## Development / 开发

Media URL parsing can be run directly with Node:

媒体地址解析可以用 Node 直接跑：

```bash
node tests/media.test.js
```

## License / 许可

MIT, see [LICENSE](LICENSE).
MIT，见 [LICENSE](LICENSE)。
