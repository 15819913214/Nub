/**
 * 第三方沙箱插件宿主（sandbox="allow-scripts" 零同源越权风险）
 * 通过 postMessage 暴露标准全局 `nt` API（nt.data / nt.apply / nt.badges / nt.ui.toast），并施加每分钟 60 次写限流
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { type MutationOp } from '@nub/core';
import { useNub } from '../store/NubContext';

export const PluginHost: React.FC<{ pluginId: string; pageId: string }> = ({ pluginId, pageId }) => {
  const { snapshot, mutate, showToast } = useNub();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const writeTimesRef = useRef<number[]>([]);

  const plugin = snapshot.plugins.find((p) => p.id === pluginId);
  const page = plugin?.manifest?.pages?.find((pg) => pg.id === pageId);
  const htmlContent = page ? plugin?.manifest?.files[page.file] ?? '' : '';

  const srcDoc = useMemo(() => {
    const bridgeScript = `<script>
      (function() {
        var reqId = 0;
        var pending = {};
        window.addEventListener('message', function(ev) {
          var m = ev.data;
          if (!m || !m.__nub_res) return;
          var p = pending[m.id];
          if (!p) return;
          delete pending[m.id];
          if (m.error) p.reject(new Error(m.error));
          else p.resolve(m.result);
        });
        function call(method, payload) {
          return new Promise(function(resolve, reject) {
            var id = ++reqId;
            pending[id] = { resolve: resolve, reject: reject };
            parent.postMessage({ __nub_req: true, id: id, method: method, payload: payload }, '*');
          });
        }
        window.nt = {
          data: function() { return call('data'); },
          apply: function(ops) { return call('apply', { ops: ops }); },
          ui: { toast: function(msg) { return call('toast', { message: msg }); } },
          badges: { set: function(taskId, badge) { return call('badge', { taskId: taskId, badge: badge }); } }
        };
      })();
    </script>`;
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:20px;font-family:system-ui,sans-serif;color:#171d1a;background:transparent;}</style>${bridgeScript}</head><body>${htmlContent}</body></html>`;
  }, [htmlContent]);

  useEffect(() => {
    const onMessage = async (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      const msg = ev.data as { __nub_req?: boolean; id?: number; method?: string; payload?: Record<string, unknown> };
      if (!msg?.__nub_req || !msg.id) return;

      const reply = (result?: unknown, error?: string) => {
        iframeRef.current?.contentWindow?.postMessage({ __nub_res: true, id: msg.id, result, error }, '*');
      };

      try {
        if (msg.method === 'data') {
          reply({
            tasks: snapshot.tasks,
            folders: snapshot.folders,
            dependencies: snapshot.dependencies,
            completions: snapshot.completions,
          });
          return;
        }
        if (msg.method === 'toast') {
          showToast({ message: String(msg.payload?.message ?? '') });
          reply(true);
          return;
        }
        if (msg.method === 'apply' || msg.method === 'badge') {
          // 每分钟最多 60 次写入限流保护
          const now = Date.now();
          writeTimesRef.current = writeTimesRef.current.filter((t) => now - t < 60_000);
          if (writeTimesRef.current.length >= 60) {
            reply(undefined, '写入频率超过每分钟 60 次上限');
            return;
          }
          writeTimesRef.current.push(now);

          if (msg.method === 'apply') {
            const ops = (msg.payload?.ops ?? []) as MutationOp[];
            const res = await mutate(ops, { actor: `插件“${pluginId}”`, plugin: pluginId });
            reply(res);
            return;
          }
          if (msg.method === 'badge') {
            const taskId = String(msg.payload?.taskId ?? '');
            const b = msg.payload?.badge as { text: string; color?: 'primary' | 'error' | 'warn' | 'neutral'; place?: 'title' | null } | null;
            await mutate([
              {
                op: 'plugin.badge',
                badge: b
                  ? { plugin_id: pluginId, task_id: taskId, text: b.text.slice(0, 8), color: b.color ?? 'primary', place: b.place }
                  : { plugin_id: pluginId, task_id: taskId, remove: true },
              },
            ]);
            reply(true);
            return;
          }
        }
        reply(undefined, `未知插件接口：${msg.method}`);
      } catch (err) {
        reply(undefined, err instanceof Error ? err.message : String(err));
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [snapshot, mutate, showToast, pluginId]);

  if (!plugin || !page) {
    return (
      <div className="p-10 text-center text-sm" style={{ color: 'var(--on-surface-variant)' }}>
        未找到该插件页面或插件已停用。
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col">
      <div className="px-6 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--outline-variant)' }}>
        <h1 className="text-lg font-bold">{page.title}</h1>
        <span className="text-xs px-2.5 py-0.5 rounded-full" style={{ background: 'var(--surface-container)', color: 'var(--on-surface-variant)' }}>
          沙箱隔离运行中
        </span>
      </div>
      <iframe
        ref={iframeRef}
        title={page.title}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        className="flex-1 w-full border-0"
      />
    </div>
  );
};
