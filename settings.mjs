// 仅在 Zenshi 官方沙箱内运行。省略外层 HTML，让宿主组装文档并注入设置桥。
const styles = `<style>
:root{color-scheme:light dark;--ink:light-dark(#20252b,#eceff2);--muted:light-dark(#565e67,#b5bdc8);
 --bg:light-dark(#fcfcfd,#20252b);--surface:light-dark(#eceff2,#313840);--accent:light-dark(#175da6,#89c3ff);
 --danger:light-dark(#b42318,#ffb4a9);
 --line:color-mix(in srgb,currentColor 17%,transparent);--hover:color-mix(in srgb,currentColor 7%,transparent);
 color:var(--ink);font:13px/1.55 'Segoe UI','Microsoft YaHei UI',system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;padding:16px 20px;background:var(--bg)}[hidden]{display:none!important}
button,input,textarea{font:inherit;color:inherit}button{display:inline-flex;align-items:center;justify-content:center;gap:8px;
 min-height:32px;border:1px solid var(--line);border-radius:8px;padding:4px 12px;background:none;cursor:pointer;
 transition:background-color 120ms ease-out,transform 120ms ease-out}
button:hover:not(:disabled){background:var(--hover)}button:active:not(:disabled){transform:scale(.98)}
button:disabled,fieldset:disabled{opacity:.55;cursor:default}button.primary,button.primary:hover:not(:disabled){background:var(--ink);color:var(--bg)}
:focus-visible,input:focus-visible+span{outline:2px solid var(--accent);outline-offset:1px}
p{font-size:12px;color:var(--muted);margin:6px 0 0;overflow-wrap:anywhere}strong{font-weight:600}
section{border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:16px}
.row,footer{display:flex;align-items:center;justify-content:space-between;gap:8px}footer{flex-wrap:wrap}
#model{width:100%;min-height:36px;margin-top:8px;padding:4px 10px}
svg{flex:none;width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.name,.meta{min-width:0;overflow-wrap:anywhere;text-align:left}
#selected{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta{flex:none;color:var(--muted);max-width:44%;font-size:12px;font-weight:400}
.meta.source{background:var(--surface);border-radius:4px;padding:1px 6px}
#list [aria-pressed=true] .source{background:var(--bg);color:var(--accent)}
#list button,#model{justify-content:flex-start}
#list button svg,#model svg:last-child{margin-left:auto}
#list [aria-pressed=true] svg{color:var(--accent)}
#picker{position:fixed;inset:88px 20px auto;margin:0;width:auto;
 padding:4px;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 24px var(--line)}
#picker:popover-open{display:flex;flex-direction:column;max-height:min(284px,calc(100dvh - 100px))}
.search{padding:4px 8px;color:var(--muted);border-bottom:1px solid var(--line)}
#filter{min-width:0;flex:1;padding:4px;background:none;border:0;color:var(--ink)}#filter::placeholder{color:var(--muted)}
#list{overflow:auto;overscroll-behavior:contain;padding:4px 0 0}#list button{width:100%;border:0;border-radius:4px;min-height:32px;padding:4px 8px}
#list button:focus-visible{outline-offset:-2px}#list [aria-pressed=true]{background:var(--surface);font-weight:600}
#list button:not([aria-pressed=true]) svg{visibility:hidden}#none{padding:8px;margin:0}
label{cursor:pointer}label>input:is([type=radio],[type=checkbox]){position:absolute;opacity:0;width:1px;height:1px;margin:0}
#toggle{height:20px;width:34px;display:flex;border-radius:12px;padding:3px;background:var(--muted)}
#toggle:before{content:'';width:14px;height:14px;border-radius:50%;background:var(--bg);transition:transform 150ms ease-out}
:checked+#toggle{background:var(--accent)}:checked+#toggle:before{transform:translateX(14px)}
fieldset{border:0;min-width:0;margin:12px 0 0;padding:0}.counts{display:flex;background:var(--surface);padding:4px;border-radius:8px}
.counts span{display:grid;place-items:center;width:36px;min-height:24px;border-radius:4px;font-variant-numeric:tabular-nums}
.counts :checked+span{background:var(--bg);font-weight:600;box-shadow:0 1px 3px var(--line)}fieldset:disabled label{cursor:default}
#status{min-height:20px;color:var(--accent)}#status[data-error=true]{color:var(--danger)}
textarea{display:block;border-radius:8px;border:1px solid var(--line);width:100%;height:calc(100dvh - 144px);min-height:108px;background:var(--surface);padding:12px;margin:12px 0;resize:none;line-height:1.65}
@media(max-width:360px){body{padding:12px}#picker{inset:84px 12px auto}.counts span{width:30px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}button:active:not(:disabled){transform:none}}
@media(forced-colors:active){#toggle,.counts :checked+span,#list [aria-pressed=true]{outline:1px solid Highlight}#toggle:before{background:ButtonText}}
</style>`;

// 同一函数嵌入沙箱运行；只保留显示和选择所需的字段，不把完整接口地址放进标题或搜索。
/** @param {readonly (import('@zenshi/plugin-sdk').PluginProviderInfo & {providerLabel?: string})[]} providers */
export function modelOptions(providers) {
  const counts = new Map();
  const items = [];
  for (const p of providers) {
    if (!p.enabled || !p.id || p.id !== p.id.trim() || /^(auto|group)\//i.test(p.id)) continue;
    const alias = p.name?.trim();
    const provider = p.providerLabel?.trim();
    let name = alias && alias !== p.id ? alias : p.model || p.id;
    // 只去掉别名末尾与供应商完全一致的括号，不改模型 ID 或其他备注。
    if (provider && name === alias) {
      const suffix = name.match(/\(([^()]+)\)$|（([^（）]+)）$/u);
      if (suffix && (suffix[1] || suffix[2]).trim().toLowerCase() === provider.toLowerCase()) {
        name = name.slice(0, suffix.index).trimEnd() || name;
      }
    }
    let host = '';
    if (p.baseUrl) {
      try {
        const url = new URL(p.baseUrl);
        if (url.protocol === 'https:' || url.protocol === 'http:') host = url.host;
      } catch { /* 地址无效时仍可按 ID 选择。 */ }
    }
    const detail = provider || host || p.id;
    const title = [...new Set([name, detail, p.model, host, p.protocol, p.id].filter(Boolean))].join(' · ');
    const key = JSON.stringify([name, detail]).toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
    items.push({ id: p.id, name, detail, title, key });
  }
  return items.map(({ key, id, name, detail, title }) => ({
    id, name, title, detail: counts.get(key) > 1 ? detail + ' · ' + id : detail,
  }));
}

const check = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
export const settingsHtml = `${styles}
<main lang="zh-CN">
<section>
  <strong id="title">增强模型</strong>
  <button id="model" aria-labelledby="title selected detail" popovertarget="picker" disabled>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/></svg>
    <span class="name" id="selected">正在读取配置…</span><span class="meta" id="detail"></span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
  </button>
  <div id="picker" popover="auto" aria-label="选择模型">
    <label class="search row"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
    <input type="search" id="filter" placeholder="搜索模型或供应商…" aria-label="搜索模型或供应商" autocomplete="off"></label>
    <div id="list" aria-label="可选模型" role="group"></div><p id="none" role="status" hidden>没有匹配的模型</p>
  </div>
  <p>只用于增强，不改变聊天模型。可在 Zenshi 的模型设置中添加接口。</p>
</section>
<section>
  <label class="row"><strong>附带对话上下文</strong><input id="context" type="checkbox" role="switch" aria-describedby="privacy" disabled><span id="toggle"></span></label>
  <p id="privacy">开启后，最近的问答会随草稿发给所选模型，最多 6000 字。</p>
  <fieldset id="rounds" disabled><div class="row"><span>携带轮数</span><div class="counts" role="radiogroup" aria-label="携带轮数">
    ${[1,2,3,4].map(n => `<label><input type="radio" name="count" value="${n}" aria-label="${n} 轮"><span>${n}</span></label>`).join('')}
  </div></div></fieldset>
</section>
<footer><button id="test" disabled>测试连接</button><button class="primary" id="save" disabled>保存设置</button></footer>
<p>测试仅发送固定短句，不含草稿和上文，可能产生费用。</p>
<p id="status" role="status" aria-live="polite"></p>
</main>
<script>
(async () => {
  const api = window.zenshiPlugin;
  const $ = id => document.getElementById(id);
  const model = $('model'), picker = $('picker'), filter = $('filter'), list = $('list');
  const context = $('context'), rounds = $('rounds'), test = $('test'), save = $('save');
  const status = (text, error = false) => { $('status').textContent = text; $('status').dataset.error = error; };
  try {
    const [providers, config] = await Promise.all([api.getProviders(), api.getConfig()]);
    const items = [{id:'', name:'跟随 Zenshi', detail:'优先辅助模型', title:'跟随 Zenshi · 优先辅助模型'},
      ...(${modelOptions})(providers)];
    let selected = items.find(p => p.id === (config.endpointId === undefined ? '' : config.endpointId));
    context.checked = config.includeRecentContext === true;
    const count = [1,2,3,4].includes(config.recentContextCount) ? config.recentContextCount : 1;
    rounds.querySelectorAll('input')[count-1].checked = true;
    const busy = value => {
      model.disabled = context.disabled = value;
      rounds.disabled = value || !context.checked;
      save.disabled = test.disabled = value || !selected;
    };
    const refresh = () => {
      $('selected').textContent = selected?.name ?? '原接口不可用，请重新选择';
      $('detail').textContent = selected?.detail ?? '';
      $('detail').classList.toggle('source', Boolean(selected?.id));
      model.title = selected?.title ?? '';
      busy(false);
    };
    const changed = () => { refresh(); status('尚未保存'); };
    context.onchange = rounds.onchange = changed;
    refresh();
    for (const p of items) {
      const row = document.createElement('button');
      const name = document.createElement('span'), meta = document.createElement('span');
      name.className = 'name'; name.textContent = p.name;
      meta.className = p.id ? 'meta source' : 'meta'; meta.textContent = p.detail;
      row.title = p.title;
      row.append(name,meta); row.insertAdjacentHTML('beforeend','${check}');
      row.onclick = () => { selected = p; picker.hidePopover(); changed(); model.focus(); };
      list.append(row);
    }
    const rows = Array.from(list.children);
    filter.oninput = () => {
      const terms = filter.value.trim().toLowerCase().split(/\\s+/);
      for (const row of rows) {
        const text = row.title.toLowerCase();
        row.hidden = !terms.every(term => text.includes(term));
      }
      $('none').hidden = rows.some(row => !row.hidden);
      list.scrollTop = 0;
    };
    picker.ontoggle = () => {
      if (!picker.matches(':popover-open')) return;
      filter.value = ''; filter.oninput();
      rows.forEach((row,i) => row.setAttribute('aria-pressed',String(items[i] === selected)));
      list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
      filter.focus();
    };
    picker.onkeydown = e => {
      if (e.isComposing) return;
      const visible = rows.filter(row => !row.hidden);
      const i = visible.indexOf(document.activeElement);
      if (e.key === 'Enter' && i < 0) {
        if (filter.value.trim()) visible[0]?.click();
      } else if (e.key === 'ArrowDown') (visible[i+1] || filter).focus();
      else if (e.key === 'ArrowUp') (i < 0 ? visible.at(-1) : visible[i-1] || filter)?.focus();
      else if (e.key === 'Escape') { picker.hidePopover(); model.focus(); }
      else return;
      e.preventDefault();
    };
    test.onclick = async () => {
      busy(true); status('正在测试…');
      let timer;
      try {
        const ok = await Promise.race([api.call('testConnection', selected.id),
          new Promise(resolve => { timer = setTimeout(() => resolve(false), 16000); })]);
        if (ok === true) status('连接成功。');
        else status('未收到有效回复，请检查接口和模型。',true);
      } catch { status('测试未完成，请在活动会话中重试。',true); }
      finally { clearTimeout(timer); busy(false); }
    };
    save.onclick = async () => {
      busy(true); status('正在保存…');
      const patch = {endpointId:selected.id, includeRecentContext:context.checked,
        recentContextCount:Number(rounds.querySelector(':checked').value)};
      let timer, off;
      try {
        const confirmed = new Promise(resolve => {
          off = api.onConfigChange(c => { if (Object.keys(patch).every(k => c[k] === patch[k])) resolve(true); });
        });
        await api.setConfig(patch);
        // 新版会先等待写入结果，旧版仅投递消息。回执等待从 setConfig 返回后开始。
        const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), 5000); });
        if (await Promise.race([confirmed, timeout])) status('已保存，下次增强生效。');
        else status('未确认保存，请重新打开设置检查。',true);
      } catch { status('保存失败，请重试。',true); }
      finally { clearTimeout(timer); off?.(); busy(false); }
    };
  } catch { status('未能读取配置，请重新打开设置。',true); }
})();
</script>`;

/** @param {string} reason @param {string} output */
export function previewHtml(reason, output) {
  // 模型输出仅作为只读文本，不拼入脚本或属性。
  const safe = output.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `${styles}<main lang="zh-CN"><strong>${reason}，原稿未改动。</strong>
<textarea id="result" aria-label="增强结果" readonly spellcheck="false">${safe}</textarea>
<footer><button id="close">关闭</button><button id="copy" class="primary">复制结果</button></footer>
<p id="status" role="status"></p></main>
<script>
document.getElementById('close').onclick = () => window.zenshiPlugin.closePanel();
document.getElementById('copy').onclick = async () => {
  const result = document.getElementById('result');
  result.focus(); result.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch {}
  if (!copied) try { await navigator.clipboard.writeText(result.value); copied = true; } catch {}
  document.getElementById('status').textContent = copied ? '已复制。' : '已选中结果，请按 Ctrl+C 或 ⌘C 复制。';
};
</script>`;
}
