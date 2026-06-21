# Telegram 贴纸转 GIF 便携工具

这是一个 Windows x64 便携命令行工具，用于把公开 Telegram 贴纸包批量转换为高质量 GIF。

## 第一次准备

在 PowerShell 里进入本文件夹，然后运行：

```powershell
.\setup-portable.ps1
```

这个脚本会把以下内容下载到项目文件夹内：

- `runtime/node/`：便携 Node.js
- `vendor/ffmpeg/`：便携 FFmpeg 和 FFprobe
- `node_modules/`：程序依赖和 TGS 渲染用的便携 Chromium

完成后，本工具不会调用系统 PATH 里的 Node 或 FFmpeg。

## 使用方法

```bat
convert.bat https://t.me/addstickers/pack_name
```

也可以只输入贴纸包名：

```bat
convert.bat pack_name
```

第一次运行时会提示输入 Telegram Bot Token，并保存到 `config/config.json`。也可以直接传入：

```bat
convert.bat pack_name --token 123456:ABCDEF
```

## 常用选项

```bat
convert.bat pack_name --fps preserve --scale 512
convert.bat pack_name --fps 30 --overwrite
convert.bat pack_name --out D:\stickers\gif
```

- `--fps preserve`：默认，尽量保留原帧率
- `--fps 30`：强制输出 30 FPS
- `--scale 512`：默认，输出最大 512px
- `--scale original`：尽量保留原始尺寸
- `--overwrite`：覆盖已有 GIF
- `--keep-temp`：保留临时帧，方便检查 TGS 渲染

TGS 动画贴纸如果原始帧率高于 50 FPS，默认会重采样到 50 FPS，同时保持原始时长。这样可以避开很多 GIF 播放器对 1/100 秒帧延迟的兼容性问题，避免输出 GIF 播放速度变慢。

## 输出

默认输出到：

```text
output/<pack-name>/
```

每次转换会生成：

- `001_xxx.gif`
- `002_xxx.gif`
- `manifest.json`

`manifest.json` 会记录每个贴纸的来源、输出路径、转换状态和失败原因。

## 打包迁移

准备完成后，可以直接压缩整个项目文件夹。也可以运行：

```powershell
.\pack-portable.ps1
```

生成的压缩包可复制到其它 Windows x64 电脑，解压后运行 `convert.bat`。

打包脚本会排除 `cache/`、`output/`、`.downloads/` 和已保存的 `config/config.json`，避免把临时文件或 Bot Token 一起打包。

## 支持格式

- 静态贴纸：WebP -> GIF
- 视频贴纸：WebM -> GIF
- 动画贴纸：TGS/Lottie -> GIF

注意：GIF 的时间精度有限。对于 60 FPS 动画贴纸，程序会尽量保留帧数和时长，但不同 GIF 播放器的实际播放效果可能不同。

## 自检

```bat
convert.bat --self-test
```

如果提示缺少运行时或依赖，重新运行：

```powershell
.\setup-portable.ps1
```
