/**
 * Nub 基于 electron-builder .blockmap (v2 gzip) 的真正增量差分更新下载引擎
 * 工作原理：
 * 1. 下载远端轻量 .blockmap（~100KB），与本机缓存的上一版本 base.blockmap 按 chunk checksum 逐块比对
 * 2. 命中相同 checksum 且长度一致的块直接从本地 base.exe 零流量拷贝；
 * 3. 差异块合并相邻间隙（<= 8KB）成极少数连续 HTTP Range: bytes=start-end 区间下载；
 * 4. 边重建新安装包边流式计算 SHA-512，严格校验大小、PE 魔数 "MZ" 与整包 SHA-512；
 * 5. 若本机尚无基线或远端不支持 Range，则自动无缝回退为全量流式下载，确保 100% 升级成功率。
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { once } from 'node:events';

export function parseBlockmapBuffer(buf) {
  const jsonStr = zlib.gunzipSync(buf).toString('utf-8');
  const data = JSON.parse(jsonStr);
  const fileEntry = Array.isArray(data.files) ? data.files[0] : null;
  if (!fileEntry || !Array.isArray(fileEntry.sizes) || !Array.isArray(fileEntry.checksums)) {
    throw new Error('blockmap 格式无效');
  }
  const chunks = [];
  let cursor = Number(fileEntry.offset || 0);
  for (let i = 0; i < fileEntry.sizes.length; i++) {
    const size = Number(fileEntry.sizes[i]);
    const checksum = String(fileEntry.checksums[i]);
    chunks.push({ index: i, offset: cursor, size, checksum });
    cursor += size;
  }
  return {
    version: data.version || '2',
    totalSize: cursor,
    chunks,
  };
}

/** 规划差分下载计划：计算复用字节、需拉取字节及合并后的连续 HTTP Range 列表 */
export function planDifferential(oldBm, newBm, gapMergeBytes = 8192) {
  const oldIndex = new Map();
  for (const c of oldBm.chunks) {
    if (!oldIndex.has(c.checksum)) {
      oldIndex.set(c.checksum, { offset: c.offset, size: c.size });
    }
  }

  let reuseBytes = 0;
  let missingBytes = 0;
  let reusedChunks = 0;
  const missingRanges = [];
  const operations = []; // { type: 'copy', oldOffset, size } | { type: 'download', newOffset, size }

  for (const nc of newBm.chunks) {
    const match = oldIndex.get(nc.checksum);
    if (match && match.size === nc.size) {
      reuseBytes += nc.size;
      reusedChunks += 1;
      const lastOp = operations[operations.length - 1];
      if (lastOp && lastOp.type === 'copy' && lastOp.oldOffset + lastOp.size === match.offset) {
        lastOp.size += nc.size;
      } else {
        operations.push({ type: 'copy', oldOffset: match.offset, size: nc.size });
      }
    } else {
      missingBytes += nc.size;
      const lastOp = operations[operations.length - 1];
      if (lastOp && lastOp.type === 'download' && lastOp.newOffset + lastOp.size === nc.offset) {
        lastOp.size += nc.size;
      } else {
        operations.push({ type: 'download', newOffset: nc.offset, size: nc.size });
      }
    }
  }

  // 将所有 download 操作合并为紧凑连续 HTTP Range 区间（小间隔 <= 8KB 一并拉取以极大减少请求往返次数）
  for (const op of operations) {
    if (op.type !== 'download') continue;
    const start = op.newOffset;
    const end = op.newOffset + op.size - 1;
    const prev = missingRanges[missingRanges.length - 1];
    if (prev && start - prev.end - 1 <= gapMergeBytes) {
      prev.end = end;
    } else {
      missingRanges.push({ start, end });
    }
  }

  const downloadBytes = missingRanges.reduce((acc, r) => acc + (r.end - r.start + 1), 0);
  return {
    totalSize: newBm.totalSize,
    reuseBytes,
    missingBytes,
    downloadBytes,
    reusedChunks,
    totalChunks: newBm.chunks.length,
    ranges: missingRanges,
    operations,
  };
}

async function fetchBufferWithHeaders(netFetch, url, headers = {}) {
  const res = await netFetch(url, {
    headers: { 'User-Agent': 'Nub-Desktop', ...headers },
    redirect: 'follow',
  });
  return res;
}

/** 从本地旧安装包按偏移流式拷贝指定长度到 WriteStream，同时更新 SHA-512 哈希 */
async function copyFromFd(fd, offset, length, ws, sha512) {
  const bufSize = 256 * 1024;
  const buf = Buffer.allocUnsafe(Math.min(bufSize, length));
  let remaining = length;
  let pos = offset;
  while (remaining > 0) {
    const toRead = Math.min(buf.length, remaining);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, pos);
    if (bytesRead <= 0) {
      throw new Error('本地基线文件读取意外提前结束');
    }
    const slice = bytesRead === buf.length ? buf : buf.subarray(0, bytesRead);
    sha512.update(slice);
    if (!ws.write(Buffer.from(slice))) {
      await once(ws, 'drain');
    }
    pos += bytesRead;
    remaining -= bytesRead;
  }
}

/** 验证 PE 魔数 MZ 与文件完整性 */
function verifyPeHeader(filePath) {
  const head = Buffer.alloc(2);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, head, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (head[0] !== 0x4d || head[1] !== 0x5a) {
    throw new Error('下载的文件不是有效的 Windows 安装程序 (PE 头校验失败)');
  }
}

/**
 * 优先执行基于 .blockmap 的增量差分下载，条件不满足或出错时自动平滑回退全量下载
 */
export async function downloadInstallerSmart({
  downloadUrl,
  blockmapUrl,
  expectedSha512,
  baseExePath,
  baseBlockmapPath,
  partPath,
  destPath,
  newBlockmapSavePath,
  minSizeBytes = 1024 * 1024,
  netFetch,
  onProgress,
}) {
  let remoteBlockmapBuf = null;

  // 尝试先获取新版 .blockmap（用于差分下载 & 缓存供下一次更新复用）
  if (blockmapUrl) {
    try {
      const bmRes = await fetchBufferWithHeaders(netFetch, blockmapUrl);
      if (bmRes.ok) {
        remoteBlockmapBuf = Buffer.from(await bmRes.arrayBuffer());
      }
    } catch {
      remoteBlockmapBuf = null;
    }
  }

  // ==================== 路径 A：增量差分下载（需本地基线 exe + blockmap 且命中率 >= 15%） ====================
  if (
    remoteBlockmapBuf &&
    baseExePath &&
    baseBlockmapPath &&
    fs.existsSync(baseExePath) &&
    fs.existsSync(baseBlockmapPath)
  ) {
    try {
      const oldBm = parseBlockmapBuffer(fs.readFileSync(baseBlockmapPath));
      const newBm = parseBlockmapBuffer(remoteBlockmapBuf);
      const baseStat = fs.statSync(baseExePath);

      if (baseStat.size === oldBm.totalSize && newBm.totalSize > 0) {
        const plan = planDifferential(oldBm, newBm);
        // 仅当真正能省下显著流量（差异拉取量 < 总包 85%）时走差分流式重建
        if (plan.downloadBytes < plan.totalSize * 0.85 && plan.ranges.length <= 256) {
          const savedMB = ((plan.totalSize - plan.downloadBytes) / (1024 * 1024)).toFixed(1);
          const dlMB = (plan.downloadBytes / (1024 * 1024)).toFixed(2);
          onProgress?.({
            phase: 'downloading',
            mode: 'differential',
            percent: 2,
            receivedBytes: 0,
            totalBytes: plan.downloadBytes,
            fullBytes: plan.totalSize,
            savedBytes: plan.totalSize - plan.downloadBytes,
            message: `启用增量差分更新（仅需下载 ${dlMB} MB，节省 ${savedMB} MB）…`,
          });

          // 1) 按合并后的 Range 区间拉取差异数据到内存映射（小体积差分包通常仅几百 KB ~ 几 MB）
          const rangeBuffers = new Map();
          let downloadedSoFar = 0;
          let lastEmit = 0;
          let rangeSupported = true;

          for (const rg of plan.ranges) {
            const expectedLen = rg.end - rg.start + 1;
            const res = await fetchBufferWithHeaders(netFetch, downloadUrl, {
              Range: `bytes=${rg.start}-${rg.end}`,
            });
            if (res.status !== 206 || !res.body) {
              rangeSupported = false;
              break;
            }
            const chunks = [];
            const reader = res.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                const b = Buffer.from(value);
                chunks.push(b);
                downloadedSoFar += b.byteLength;
                const now = Date.now();
                if (now - lastEmit >= 100) {
                  lastEmit = now;
                  const pct = Math.min(
                    88,
                    Math.max(4, Math.round((downloadedSoFar / Math.max(1, plan.downloadBytes)) * 88))
                  );
                  onProgress?.({
                    phase: 'downloading',
                    mode: 'differential',
                    percent: pct,
                    receivedBytes: downloadedSoFar,
                    totalBytes: plan.downloadBytes,
                    fullBytes: plan.totalSize,
                    savedBytes: plan.totalSize - plan.downloadBytes,
                    message: `差分下载中 (${pct}% · ${(downloadedSoFar / 1048576).toFixed(2)}/${dlMB} MB)…`,
                  });
                }
              }
            }
            const fullRangeBuf = Buffer.concat(chunks);
            if (fullRangeBuf.byteLength !== expectedLen) {
              rangeSupported = false;
              break;
            }
            rangeBuffers.set(`${rg.start}-${rg.end}`, { start: rg.start, end: rg.end, buf: fullRangeBuf });
          }

          if (rangeSupported) {
            onProgress?.({
              phase: 'downloading',
              mode: 'differential',
              percent: 92,
              receivedBytes: downloadedSoFar,
              totalBytes: plan.downloadBytes,
              fullBytes: plan.totalSize,
              savedBytes: plan.totalSize - plan.downloadBytes,
              message: '正在按 blockmap 合并校验安装包…',
            });

            // 2) 按顺序把本地复用块与已拉取的差异区间无损拼装写出新安装包，并同步计算 SHA-512
            try {
              if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
            } catch {
              // 忽略
            }
            const ws = fs.createWriteStream(partPath);
            const baseFd = fs.openSync(baseExePath, 'r');
            const sha512 = crypto.createHash('sha512');
            const rangeList = [...rangeBuffers.values()];

            try {
              for (const op of plan.operations) {
                if (op.type === 'copy') {
                  await copyFromFd(baseFd, op.oldOffset, op.size, ws, sha512);
                } else {
                  const holder = rangeList.find(
                    (r) => op.newOffset >= r.start && op.newOffset + op.size - 1 <= r.end
                  );
                  if (!holder) throw new Error('差分块定位失败');
                  const relStart = op.newOffset - holder.start;
                  const slice = holder.buf.subarray(relStart, relStart + op.size);
                  sha512.update(slice);
                  if (!ws.write(slice)) {
                    await once(ws, 'drain');
                  }
                }
              }
              await new Promise((resolve, reject) => {
                ws.on('finish', resolve);
                ws.on('error', reject);
                ws.end();
              });
            } finally {
              fs.closeSync(baseFd);
            }

            const outStat = fs.statSync(partPath);
            const actualSha512 = sha512.digest('base64');
            if (outStat.size !== plan.totalSize) {
              throw new Error(`差分重建大小不匹配 (${outStat.size} vs ${plan.totalSize})`);
            }
            if (expectedSha512 && actualSha512 !== expectedSha512) {
              throw new Error('差分重建 SHA-512 摘要校验不一致，自动回退全量下载');
            }
            verifyPeHeader(partPath);

            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
            } catch {
              // 忽略
            }
            fs.renameSync(partPath, destPath);
            if (newBlockmapSavePath) {
              fs.writeFileSync(newBlockmapSavePath, remoteBlockmapBuf);
            }

            return {
              mode: 'differential',
              totalBytes: plan.totalSize,
              downloadedBytes: downloadedSoFar,
              savedBytes: plan.totalSize - downloadedSoFar,
              reusedChunks: plan.reusedChunks,
              totalChunks: plan.totalChunks,
              sha512: actualSha512,
            };
          }
        }
      }
    } catch {
      // 差分尝试任意环节失败，静默无缝回退全量流式下载，确保更新绝不中断
    }
  }

  // ==================== 路径 B：标准全量流式下载（自动降级兜底） ====================
  try {
    if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
  } catch {
    // 忽略
  }

  onProgress?.({
    phase: 'downloading',
    mode: 'full',
    percent: 0,
    message: '正在全量下载安装包…',
  });

  const dlRes = await fetchBufferWithHeaders(netFetch, downloadUrl);
  if (!dlRes.ok || !dlRes.body) {
    throw new Error(`下载安装包失败 (HTTP ${dlRes.status})`);
  }

  const totalBytes = Number(dlRes.headers.get('content-length') || 0);
  const ws = fs.createWriteStream(partPath);
  const sha512 = crypto.createHash('sha512');
  const reader = dlRes.body.getReader();
  let receivedBytes = 0;
  let lastEmitAt = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      const buf = Buffer.from(value);
      sha512.update(buf);
      if (!ws.write(buf)) {
        await once(ws, 'drain');
      }
      receivedBytes += buf.byteLength;
      const now = Date.now();
      if (now - lastEmitAt >= 120) {
        lastEmitAt = now;
        const percent = totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 50;
        onProgress?.({
          phase: 'downloading',
          mode: 'full',
          percent,
          receivedBytes,
          totalBytes,
          savedBytes: 0,
          message: `正在下载安装包 (${percent}%)`,
        });
      }
    }
  }

  await new Promise((resolve, reject) => {
    ws.on('finish', resolve);
    ws.on('error', reject);
    ws.end();
  });

  const stat = fs.statSync(partPath);
  if (stat.size < minSizeBytes) {
    throw new Error(`安装包下载不完整（仅 ${stat.size} 字节），请重试`);
  }
  const actualSha512 = sha512.digest('base64');
  if (expectedSha512 && actualSha512 !== expectedSha512) {
    throw new Error('安装包 SHA-512 完整性校验失败，请重试');
  }
  verifyPeHeader(partPath);

  try {
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  } catch {
    // 忽略
  }
  fs.renameSync(partPath, destPath);
  if (remoteBlockmapBuf && newBlockmapSavePath) {
    fs.writeFileSync(newBlockmapSavePath, remoteBlockmapBuf);
  }

  return {
    mode: 'full',
    totalBytes: stat.size,
    downloadedBytes: stat.size,
    savedBytes: 0,
    reusedChunks: 0,
    totalChunks: 0,
    sha512: actualSha512,
  };
}
