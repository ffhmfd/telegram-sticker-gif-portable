import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const PATHS = {
  ffmpeg: path.join(ROOT, "vendor", "ffmpeg", "ffmpeg.exe"),
  ffprobe: path.join(ROOT, "vendor", "ffmpeg", "ffprobe.exe"),
  cache: path.join(ROOT, "cache"),
  output: path.join(ROOT, "output"),
  configDir: path.join(ROOT, "config"),
  config: path.join(ROOT, "config", "config.json"),
  lottieWeb: path.join(ROOT, "node_modules", "lottie-web", "build", "player", "lottie.min.js")
};

const MAX_GIF_COMPATIBLE_TGS_FPS = 50;

function printHelp() {
  console.log(`
Telegram public sticker pack to GIF converter

Usage:
  convert.bat <pack-url-or-name> [options]

Options:
  --token <token>       Telegram Bot Token. Saved for later use by default.
  --out <folder>        Output folder. Default: output/<pack-name>
  --fps <value>         preserve, 30, 24, 15, etc. Default: preserve
  --scale <value>       512 or original. Default: 512
  --overwrite           Replace existing GIF files.
  --keep-temp           Keep temporary frame and palette files.
  --no-save-token       Do not save a token passed with --token or prompt.
  --self-test           Check local portable runtime files.
  --help                Show this help.

Examples:
  convert.bat https://t.me/addstickers/pack_name
  convert.bat pack_name --fps 30 --scale 512

Note:
  TGS stickers above 50 FPS are resampled to 50 FPS by default because many GIF
  viewers play 1-centisecond frame delays too slowly.
`);
}

function parseArgs(argv) {
  const opts = {
    pack: "",
    token: "",
    out: "",
    fps: "preserve",
    scale: "512",
    overwrite: false,
    keepTemp: false,
    saveToken: true,
    help: false,
    selfTest: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--self-test") opts.selfTest = true;
    else if (arg === "--overwrite") opts.overwrite = true;
    else if (arg === "--keep-temp") opts.keepTemp = true;
    else if (arg === "--no-save-token") opts.saveToken = false;
    else if (arg === "--token") opts.token = argv[++i] || "";
    else if (arg === "--out") opts.out = argv[++i] || "";
    else if (arg === "--fps") opts.fps = argv[++i] || "preserve";
    else if (arg === "--scale") opts.scale = argv[++i] || "512";
    else if (!opts.pack) opts.pack = arg;
    else throw new Error(`Unknown extra argument: ${arg}`);
  }

  return opts;
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function pathExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

function sanitizeName(value, fallback = "item") {
  const clean = String(value || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return clean || fallback;
}

function parseStickerPackName(inputValue) {
  const trimmed = String(inputValue || "").trim();
  if (!trimmed) return "";

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    if (/(^|\.)t\.me$/i.test(url.hostname) || /(^|\.)telegram\.me$/i.test(url.hostname)) {
      const parts = url.pathname.split("/").filter(Boolean);
      const addIndex = parts.findIndex((part) => part.toLowerCase() === "addstickers");
      if (addIndex >= 0 && parts[addIndex + 1]) {
        return parts[addIndex + 1];
      }
    }
  } catch {
    // Plain sticker pack names are handled below.
  }

  return trimmed.replace(/^@/, "");
}

async function readConfig() {
  try {
    return JSON.parse(await fsp.readFile(PATHS.config, "utf8"));
  } catch {
    return {};
  }
}

async function writeConfig(config) {
  await ensureDir(PATHS.configDir);
  await fsp.writeFile(PATHS.config, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

async function promptForMissing(opts) {
  const rl = readline.createInterface({ input, output });
  try {
    if (!opts.pack) {
      opts.pack = await rl.question("Sticker pack link or name: ");
    }

    const config = await readConfig();
    if (!opts.token) {
      opts.token = process.env.TELEGRAM_BOT_TOKEN || config.telegramBotToken || "";
    }

    if (!opts.token) {
      opts.token = await rl.question("Telegram Bot Token: ");
      if (opts.saveToken && opts.token.trim()) {
        config.telegramBotToken = opts.token.trim();
        await writeConfig(config);
        console.log("Token saved in config/config.json");
      }
    } else if (opts.token && opts.saveToken && opts.token !== config.telegramBotToken) {
      config.telegramBotToken = opts.token.trim();
      await writeConfig(config);
    }
  } finally {
    rl.close();
  }
}

function runProcess(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: options.cwd || ROOT,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdoutText = "";
    let stderrText = "";
    child.stdout.on("data", (chunk) => {
      stdoutText += chunk.toString();
      if (options.echo) process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrText += chunk.toString();
      if (options.echo) process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout: stdoutText, stderr: stderrText });
      } else {
        const tail = stderrText.split(/\r?\n/).slice(-12).join("\n");
        reject(new Error(`${path.basename(exe)} failed with exit code ${code}\n${tail}`));
      }
    });
  });
}

function parseRate(rate) {
  if (!rate || rate === "0/0") return 0;
  const [a, b] = String(rate).split("/").map(Number);
  if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
  const direct = Number(rate);
  return Number.isFinite(direct) ? direct : 0;
}

function normalizeFps(requested, sourceFps, fallback = 30) {
  if (requested === "preserve") {
    const fps = sourceFps || fallback;
    return Math.max(1, Math.min(120, Number(fps.toFixed(3))));
  }
  const fps = Number(requested);
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`Invalid --fps value: ${requested}`);
  }
  return Math.max(1, Math.min(120, Number(fps.toFixed(3))));
}

function resolveTgsTiming(requestedFps, sourceFps, ip, op) {
  const safeSourceFps = Number.isFinite(sourceFps) && sourceFps > 0 ? sourceFps : 60;
  const startFrame = Number.isFinite(ip) ? ip : 0;
  const endFrame = Number.isFinite(op) && op > startFrame ? op : startFrame + safeSourceFps;
  const sourceFrameCount = Math.max(1, endFrame - startFrame);
  const duration = sourceFrameCount / safeSourceFps;
  const wantedFps = normalizeFps(requestedFps, safeSourceFps, 60);
  const outputFps = Math.min(wantedFps, MAX_GIF_COMPATIBLE_TGS_FPS);
  const outputFrameCount = Math.max(1, Math.round(duration * outputFps));

  return {
    ip: startFrame,
    op: endFrame,
    sourceFps: safeSourceFps,
    sourceFrameCount,
    sourceDuration: duration,
    fps: outputFps,
    requestedFps: wantedFps,
    frameCount: outputFrameCount,
    resampledForGifCompatibility: outputFps !== wantedFps
  };
}

function scaleFilter(scale) {
  if (String(scale).toLowerCase() === "original") return "";
  const size = Number(scale);
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`Invalid --scale value: ${scale}`);
  }
  return `scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos`;
}

function joinFilters(filters) {
  return filters.filter(Boolean).join(",");
}

async function telegramApi(token, method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload || {})
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) {
    const message = json?.description || response.statusText || "Unknown Telegram API error";
    throw new Error(`${method}: ${message}`);
  }
  return json.result;
}

async function downloadTelegramFile(token, filePath, target) {
  if (await pathExists(target)) return;

  const url = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status} ${response.statusText}`);
  }

  await ensureDir(path.dirname(target));
  const temp = `${target}.part`;
  const data = Buffer.from(await response.arrayBuffer());
  await fsp.writeFile(temp, data);
  await fsp.rename(temp, target);
}

async function probeVideo(inputFile) {
  const { stdout } = await runProcess(PATHS.ffprobe, [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate,duration:format=duration",
    "-of", "json",
    inputFile
  ]);
  const data = JSON.parse(stdout || "{}");
  const stream = data.streams?.[0] || {};
  const fps = parseRate(stream.avg_frame_rate) || parseRate(stream.r_frame_rate);
  return {
    width: stream.width || 0,
    height: stream.height || 0,
    fps,
    duration: Number(stream.duration || data.format?.duration || 0)
  };
}

async function convertWithPalette(inputArgs, vf, outputFile, tempDir) {
  const palette = path.join(tempDir, "palette.png");
  await ensureDir(tempDir);

  await runProcess(PATHS.ffmpeg, [
    "-hide_banner", "-y",
    ...inputArgs,
    "-vf", joinFilters([vf, "palettegen=stats_mode=full:reserve_transparent=on:transparency_color=ffffff"]),
    "-frames:v", "1",
    "-update", "1",
    palette
  ]);

  await runProcess(PATHS.ffmpeg, [
    "-hide_banner", "-y",
    ...inputArgs,
    "-i", palette,
    "-lavfi", `[0:v]${vf ? `${vf},` : ""}format=rgba[x];[x][1:v]paletteuse=dither=sierra2_4a:alpha_threshold=128`,
    "-loop", "0",
    outputFile
  ]);
}

async function convertStaticWebp(inputFile, outputFile, opts, tempDir) {
  const vf = scaleFilter(opts.scale);
  await convertWithPalette(["-i", inputFile], vf, outputFile, tempDir);
  return { fps: 0, kind: "static_webp" };
}

async function convertWebm(inputFile, outputFile, opts, tempDir) {
  const info = await probeVideo(inputFile);
  const fps = normalizeFps(opts.fps, info.fps, 30);
  const vf = joinFilters([`fps=${fps}`, scaleFilter(opts.scale)]);
  await convertWithPalette(["-i", inputFile], vf, outputFile, tempDir);
  return { fps, kind: "video_webm", sourceFps: info.fps, duration: info.duration };
}

async function renderTgsFrames(inputFile, frameDir, opts) {
  if (!(await pathExists(PATHS.lottieWeb))) {
    throw new Error("lottie-web is missing. Run setup-portable.ps1 first.");
  }

  const compressed = await fsp.readFile(inputFile);
  const animationData = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
  const sourceFps = Number(animationData.fr || 60);
  const ip = Number(animationData.ip || 0);
  const op = Number(animationData.op || Math.max(1, ip + sourceFps));
  const timing = resolveTgsTiming(opts.fps, sourceFps, ip, op);
  const sourceWidth = Number(animationData.w || 512);
  const sourceHeight = Number(animationData.h || 512);
  const requestedScale = String(opts.scale).toLowerCase() === "original" ? Math.max(sourceWidth, sourceHeight) : Number(opts.scale || 512);
  const viewportSize = Math.max(1, Math.floor(requestedScale || 512));

  await ensureDir(frameDir);

  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: viewportSize, height: viewportSize },
      deviceScaleFactor: 1
    });
    await page.setContent(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    html, body, #stage {
      width: 100%;
      height: 100%;
      margin: 0;
      overflow: hidden;
      background: transparent;
    }
    svg {
      width: 100%;
      height: 100%;
      display: block;
    }
  </style>
</head>
<body><div id="stage"></div></body>
</html>`);
    await page.addScriptTag({ path: PATHS.lottieWeb });
    await page.evaluate((data) => new Promise((resolve, reject) => {
      const stage = document.getElementById("stage");
      window.__anim = window.lottie.loadAnimation({
        container: stage,
        renderer: "svg",
        loop: false,
        autoplay: false,
        animationData: data,
        rendererSettings: {
          preserveAspectRatio: "xMidYMid meet"
        }
      });
      const timer = setTimeout(() => reject(new Error("Timed out loading Lottie animation.")), 15000);
      window.__anim.addEventListener("DOMLoaded", () => {
        clearTimeout(timer);
        resolve();
      });
    }), animationData);
    await page.evaluate(() => {
      if (window.__anim?.setSubframe) window.__anim.setSubframe(true);
      if (window.lottie?.setSubframe) window.lottie.setSubframe(true);
    });

    for (let frameIndex = 0; frameIndex < timing.frameCount; frameIndex += 1) {
      const seconds = frameIndex / timing.fps;
      const lottieFrame = Math.min(timing.op - 0.001, timing.ip + seconds * timing.sourceFps);
      await page.evaluate((frame) => new Promise((resolve) => {
        window.__anim.goToAndStop(frame, true);
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }), lottieFrame);
      const framePath = path.join(frameDir, `${String(frameIndex).padStart(6, "0")}.png`);
      await page.screenshot({ path: framePath, omitBackground: true });
      if ((frameIndex + 1) % 25 === 0 || frameIndex + 1 === timing.frameCount) {
        console.log(`    rendered ${frameIndex + 1}/${timing.frameCount} frames`);
      }
    }
  } finally {
    await browser.close();
  }

  return { ...timing, width: viewportSize, height: viewportSize };
}

async function convertTgs(inputFile, outputFile, opts, tempDir) {
  const frameDir = path.join(tempDir, "frames");
  const info = await renderTgsFrames(inputFile, frameDir, opts);
  const pattern = path.join(frameDir, "%06d.png");
  const vf = "format=rgba";
  await convertWithPalette(["-framerate", String(info.fps), "-start_number", "0", "-i", pattern], vf, outputFile, tempDir);
  return { ...info, kind: "animated_tgs" };
}

function stickerKind(sticker, filePath) {
  const ext = path.extname(filePath || "").toLowerCase();
  if (sticker.is_animated || ext === ".tgs") return "tgs";
  if (sticker.is_video || ext === ".webm") return "webm";
  return "webp";
}

async function convertSticker(rawFile, outputFile, sticker, filePath, opts, tempDir) {
  const kind = stickerKind(sticker, filePath);
  if (kind === "tgs") return convertTgs(rawFile, outputFile, opts, tempDir);
  if (kind === "webm") return convertWebm(rawFile, outputFile, opts, tempDir);
  return convertStaticWebp(rawFile, outputFile, opts, tempDir);
}

async function selfTest() {
  const checks = [
    ["Portable FFmpeg", PATHS.ffmpeg],
    ["Portable FFprobe", PATHS.ffprobe],
    ["lottie-web", PATHS.lottieWeb]
  ];

  let ok = true;
  for (const [label, target] of checks) {
    const exists = await pathExists(target);
    console.log(`${exists ? "OK " : "ERR"} ${label}: ${target}`);
    ok = ok && exists;
  }

  try {
    const { stdout } = await runProcess(PATHS.ffmpeg, ["-version"]);
    console.log(`OK  ${stdout.split(/\r?\n/)[0]}`);
  } catch (error) {
    ok = false;
    console.log(`ERR FFmpeg failed: ${error.message}`);
  }

  try {
    await import("playwright");
    console.log("OK  Playwright dependency");
  } catch (error) {
    ok = false;
    console.log(`ERR Playwright dependency: ${error.message}`);
  }

  if (!ok) {
    console.log("\nRun setup-portable.ps1 before converting stickers.");
    process.exitCode = 1;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.selfTest) {
    await selfTest();
    return;
  }

  await promptForMissing(opts);
  const packName = parseStickerPackName(opts.pack);
  if (!packName) throw new Error("Sticker pack name is required.");
  if (!opts.token.trim()) throw new Error("Telegram Bot Token is required.");
  if (!(await pathExists(PATHS.ffmpeg)) || !(await pathExists(PATHS.ffprobe))) {
    throw new Error("Portable FFmpeg/FFprobe is missing. Run setup-portable.ps1 first.");
  }

  await ensureDir(PATHS.cache);
  await ensureDir(PATHS.output);

  const safePackName = sanitizeName(packName, "sticker_pack");
  const rawDir = path.join(PATHS.cache, safePackName, "raw");
  const tempRoot = path.join(PATHS.cache, safePackName, "temp");
  const outDir = path.resolve(ROOT, opts.out || path.join("output", safePackName));
  await ensureDir(rawDir);
  await ensureDir(tempRoot);
  await ensureDir(outDir);

  console.log(`Fetching sticker pack: ${packName}`);
  const stickerSet = await telegramApi(opts.token.trim(), "getStickerSet", { name: packName });
  const stickers = stickerSet.stickers || [];
  console.log(`Found ${stickers.length} stickers. Output: ${outDir}`);

  const manifest = {
    pack: packName,
    title: stickerSet.title || "",
    generatedAt: new Date().toISOString(),
    options: { fps: opts.fps, scale: opts.scale },
    stickers: []
  };

  for (let i = 0; i < stickers.length; i += 1) {
    const sticker = stickers[i];
    const index = String(i + 1).padStart(3, "0");
    const id = sanitizeName(sticker.file_unique_id || sticker.file_id || index, index);
    const outputFile = path.join(outDir, `${index}_${id}.gif`);
    const record = {
      index: i + 1,
      emoji: sticker.emoji || "",
      fileUniqueId: sticker.file_unique_id || "",
      output: path.relative(ROOT, outputFile),
      status: "pending"
    };

    try {
      console.log(`[${i + 1}/${stickers.length}] ${record.emoji || ""} ${id}`);
      if ((await pathExists(outputFile)) && !opts.overwrite) {
        console.log("    skipped existing GIF");
        record.status = "skipped";
        manifest.stickers.push(record);
        continue;
      }

      const file = await telegramApi(opts.token.trim(), "getFile", { file_id: sticker.file_id });
      const ext = path.extname(file.file_path || "") || (sticker.is_animated ? ".tgs" : sticker.is_video ? ".webm" : ".webp");
      const rawFile = path.join(rawDir, `${index}_${id}${ext}`);
      record.telegramFilePath = file.file_path;
      record.source = path.relative(ROOT, rawFile);

      await downloadTelegramFile(opts.token.trim(), file.file_path, rawFile);

      const stickerTemp = path.join(tempRoot, `${index}_${id}`);
      if (await pathExists(stickerTemp)) {
        await fsp.rm(stickerTemp, { recursive: true, force: true });
      }
      await ensureDir(stickerTemp);

      const conversion = await convertSticker(rawFile, outputFile, sticker, file.file_path, opts, stickerTemp);
      record.status = "ok";
      record.conversion = conversion;

      if (!opts.keepTemp) {
        await fsp.rm(stickerTemp, { recursive: true, force: true });
      }
      console.log(`    saved ${path.relative(ROOT, outputFile)}`);
    } catch (error) {
      record.status = "failed";
      record.error = error.message;
      console.log(`    failed: ${error.message}`);
    }

    manifest.stickers.push(record);
    await fsp.writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  const okCount = manifest.stickers.filter((item) => item.status === "ok").length;
  const skippedCount = manifest.stickers.filter((item) => item.status === "skipped").length;
  const failedCount = manifest.stickers.filter((item) => item.status === "failed").length;
  console.log("");
  console.log(`Done. OK: ${okCount}, skipped: ${skippedCount}, failed: ${failedCount}`);
  console.log(`Manifest: ${path.join(outDir, "manifest.json")}`);
}

if (process.argv[1] && path.basename(process.argv[1]).toLowerCase() === "index.js") {
  main().catch((error) => {
    console.error("");
    console.error(`[ERROR] ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  convertTgs,
  normalizeFps,
  renderTgsFrames,
  resolveTgsTiming
};
