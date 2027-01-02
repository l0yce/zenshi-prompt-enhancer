import test from 'node:test';
import assert from 'node:assert/strict';
import activate from './index.mjs';
import { modelOptions } from './settings.mjs';

const draft = (text, selectionStart = 0, selectionEnd = selectionStart) => ({
  text, selectionStart, selectionEnd, selectedText: text.slice(selectionStart, selectionEnd), version: 0,
});

function setup(t, complete = async () => ({ ok: true, text: '请分析性能瓶颈。' })) {
  const actions = new Map();
  const config = {};
  const session = { getInfo: async () => ({ id: 'backend', status: 'idle', turnCount: 4 }) };
  let changed;
  const hooks = new Map();
  const rpc = new Map();
  const providers = new Map([['rewrite', { enabled: true }]]);
  const groups = [];
  let page;
  const calls = [];
  const toasts = new Map();
  const toast = {
    show(options) { const id = `host:${calls.length}`; toasts.set(id, options); return id; },
    dismiss(id) { return toasts.delete(id); },
  };
  let dispose;
  let invalidated = false;
  activate({
    get invalidated() { return invalidated; },
    session,
    config: { get: (key, def) => key in config ? config[key] : def, onChange(fn) { changed = fn; } },
    providers: { get: id => providers.get(id), listGroups: () => groups },
    registerHook(event, fn) { hooks.set(event, fn); },
    registerSettingsPage(value) { page = value; },
    rpc: { handle(method, fn) { rpc.set(method, fn); } },
    llm: { complete(options) { calls.push(options); return complete(options); } },
    ui: { toast, registerComposerAction(action) {
      assert.equal(actions.has(action.id), false);
      actions.set(action.id, action);
      return { dispose() { actions.delete(action.id); } };
    } },
    onDispose(fn) { dispose = fn; },
  });
  t.after(() => dispose?.());
  return {
    calls, toasts, toast, config, providers, groups, hooks, rpc, page, actions, session, changed,
    generate: draftSnapshot => actions.get('enhance').onTrigger(draftSnapshot),
    invalidate() { invalidated = true; dispose?.(); },
  };
}

test('一次点击直接回填整稿，保留边界空白', async t => {
  const p = setup(t);
  const d = { ...draft('  优化性能\n'), sessionId: 'test-1', version: 8 };
  assert.deepEqual(await p.generate(d), {
    action: 'replaceAll', text: '  请分析性能瓶颈。\n', expectedVersion: 8, expectedSessionId: 'test-1',
  });
  assert.equal(p.toasts.size, 0);
  assert.equal(p.calls[0].tier, 'auxiliary');
  assert.equal(p.calls[0].prompt, '优化性能');
  assert.equal(p.actions.size, 2);
});

test('一次点击直接回填选区，选区外不发送，保留 UTF-16 位置和字面 $ 符号', async t => {
  const p = setup(t, async () => ({ ok: true, text: '保留 $& 与 $1' }));
  const d = draft('😀 优化\n不发给模型', 3, 5);
  assert.deepEqual(await p.generate(d), {
    action: 'replaceSelection', text: '保留 $& 与 $1', expectedVersion: 0,
  });
  assert.equal(p.calls[0].prompt, '优化');
  assert.doesNotMatch(JSON.stringify(p.calls), /不发给模型/);
});

test('再次点击取消，迟到回复不回填，也不重复调用模型', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const p = setup(t, () => promise);
  const d = draft('优化');
  const action = p.actions.get('enhance');
  assert.equal(action.placement, 'toolbar-left');
  assert.equal(action.icon, 'wand');
  assert.equal(action.defaultPinned, true);
  assert.equal(action.allowConcurrent, true);
  assert.match(action.loadingLabel, /取消/);
  const pending = p.generate(d);
  assert.deepEqual(p.toasts.get('host:0'), { message: '正在增强…', status: 'loading', durationMs: 25000 });
  assert.match((await p.generate(d)).notice, /取消/);
  assert.deepEqual(await pending, { action: 'noop' });
  assert.equal(p.calls.length, 1);
  resolve({ ok: true, text: '优化性能' });
  const expected = { action: 'replaceAll', text: '优化性能', expectedVersion: 0 };
  assert.equal(p.toasts.size, 0);
  assert.deepEqual(await p.generate(d), expected);
  assert.equal(p.calls.length, 2);
});

test('固定魔法棒关联菜单设置；空稿、有选区和增强中打开设置均不触发改写', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const p = setup(t, () => promise);
  const action = p.actions.get('enhance');
  assert.equal(action.settingsActionId, 'settings');
  assert.equal(action.hideMenuWhenPinned, true);
  const settings = p.actions.get(action.settingsActionId);
  assert.equal(settings.placement, 'menu');
  assert.equal(settings.defaultPinned, false);
  assert.notEqual(settings.hideMenuWhenPinned, true);
  const selected = { ...draft('前文 优化 后文', 3, 5), sessionId: 'desktop' };
  const open = async d => {
    const panel = await settings.onTrigger(d);
    assert.equal(panel.action, 'openPanel');
    assert.equal(panel.html, p.page.html);
  };
  p.config.includeRecentContext = true;
  let reads = 0;
  p.session.getMessages = async () => { reads++; return []; };
  await open(draft(''));
  await open(selected);
  assert.equal(reads, 0);
  assert.equal(p.calls.length, 0);
  const pending = p.generate(selected);
  await new Promise(done => setImmediate(done));
  await open(selected);
  assert.equal(reads, 1);
  assert.equal(p.calls.length, 1);
  resolve({ ok: true, text: '改进性能' });
  const result = await pending;
  assert.equal(result.action, 'replaceSelection');
  assert.equal(result.text, '改进性能');
});

test('同名模型优先显示供应商，否则显示接口主机；只有来源也相同时才加 ID', () => {
  const endpoint = { enabled: true, name: 'Model-A', model: 'model-a', protocol: 'openai-responses' };
  const items = modelOptions([
    { ...endpoint, id: 'ep-a', baseUrl: 'https://user:secret@api.one.example/v1?token=private#fragment' },
    { ...endpoint, id: 'ep-b', baseUrl: 'https://two.example/v1' },
    { ...endpoint, id: 'ep-c', name: 'model-a', baseUrl: 'https://TWO.example/other' },
    { ...endpoint, id: 'ep-d', providerLabel: '  示例供应商  ', baseUrl: 'https://three.example/v1' },
    { ...endpoint, id: 'ep-e', name: 'Model-A（别名）', baseUrl: 'http://localhost:8080/v1' },
    { ...endpoint, id: 'ep-f', name: 'ep-f', baseUrl: 'invalid/private' },
    { ...endpoint, id: 'ep-g', baseUrl: 'file:///private' },
    { ...endpoint, id: 'ep-off', enabled: false, baseUrl: 'https://api.one.example' },
    { ...endpoint, id: 'group/pool' }, { ...endpoint, id: 'auto/pool' },
  ]);
  assert.deepEqual(items.map(p => p.detail), ['api.one.example', 'two.example · ep-b',
    'two.example · ep-c', '示例供应商', 'localhost:8080', 'ep-f', 'ep-g']);
  assert.equal(items[4].name, 'Model-A（别名）');
  assert.equal(items[5].name, 'model-a');
  assert.equal(items[3].id, 'ep-d');
  assert.match(items[3].title, /示例供应商/);
  assert.match(items[3].title, /openai-responses/);
  assert.doesNotMatch(JSON.stringify(items), /secret|private|fragment|\/v1|https?:/);
});

test('供应商随同名模型显示，合并重复后缀，但保留原别名和不同的标注', () => {
  const endpoint = { enabled: true, model: 'demo-v2', protocol: 'openai-responses',
    baseUrl: 'https://gateway.example/v1', name: '示例模型', providerLabel: ' 北区 ' };
  const items = modelOptions([
    { ...endpoint, id: 'a', name: '示例模型（北区）' },
    { ...endpoint, id: 'b', name: '示例模型 (South)', providerLabel: 'south' },
    { ...endpoint, id: 'c', name: '示例模型（低延迟）' },
    { ...endpoint, id: 'd', name: '示例模型（北区）', providerLabel: '  ' },
    { ...endpoint, id: 'e', name: '示例模型（北区）', providerLabel: '南区' },
  ]);
  assert.deepEqual(items.map(p => [p.name, p.detail]), [
    ['示例模型', '北区'], ['示例模型', 'south'], ['示例模型（低延迟）', '北区'],
    ['示例模型（北区）', 'gateway.example'], ['示例模型（北区）', '南区'],
  ]);
  assert.match(items[0].title, /demo-v2/);
  assert.match(items[1].title, /south/i);
});

test('同名同供应商保留可辨识的接口 ID，测试连接和增强都使用选中的原始 ID', async t => {
  const p = setup(t);
  const endpoint = { name: 'Model X', model: 'model-x', providerLabel: '同一供应商',
    enabled: true, protocol: 'openai-chat', baseUrl: 'https://shared.example/v1' };
  const choices = modelOptions([{ ...endpoint, id: 'ep-1', name: 'Model X（同一供应商）' },
    { ...endpoint, id: 'ep-2' }]);
  assert.deepEqual(choices.map(x => x.detail), ['同一供应商 · ep-1', '同一供应商 · ep-2']);
  for (const { id } of choices) p.providers.set(id, endpoint);
  p.config.endpointId = choices[1].id;
  assert.equal(await p.rpc.get('testConnection')(p.config.endpointId), true);
  assert.equal((await p.generate(draft('优化'))).action, 'replaceAll');
  assert.deepEqual(p.calls.map(call => call.model), ['ep-2', 'ep-2']);
});

test('空草稿只打开设置，测试连接不使用草稿、不自动保存', async t => {
  const p = setup(t);
  for (const text of ['', '  ']) {
    const result = await p.generate(draft(text));
    assert.equal(result.action, 'openPanel');
    assert.equal(result.html, p.page.html);
    assert.match(result.html, /测试连接/);
  }
  const settings = p.actions.get('settings');
  assert.equal(settings.placement, 'menu');
  const panel = await settings.onTrigger(draft('私密草稿'));
  assert.equal(panel.action, 'openPanel');
  assert.doesNotMatch(panel.html, /私密草稿/);
  assert.equal(p.calls.length, 0);
  p.config.includeRecentContext = true;
  p.session.getMessages = () => assert.fail('测试连接不应读取消息');
  const check = p.rpc.get('testConnection');
  assert.equal(await check('rewrite'), true);
  assert.deepEqual(p.calls, [{ model: 'rewrite', prompt: 'Reply only with OK.', maxTokens: 32 }]);
  assert.deepEqual(p.config, { includeRecentContext: true });
  assert.equal(await check('missing'), false);
  assert.equal(p.calls.length, 1);
  const broken = setup(t, async () => { throw Error('private'); });
  assert.equal(await broken.rpc.get('testConnection')('rewrite'), false);
});

test('指定接口只使用启用的端点，配置失效或同名路由不另选模型', async t => {
  const p = setup(t);
  const d = draft('优化');
  p.config.endpointId = 'rewrite';
  assert.equal((await p.generate(d)).action, 'replaceAll');
  assert.equal(p.calls[0].model, 'rewrite');
  assert.equal('tier' in p.calls[0], false);
  p.providers.set('off', { enabled: false });
  p.providers.set('auto/pool', { enabled: true });
  p.groups.push({ id: 'rewrite' });
  for (const id of ['rewrite', 'deleted', 'off', 'auto/pool', ' rewrite ', null, {}, 3]) {
    p.config.endpointId = id;
    assert.equal((await p.generate(d)).action, 'noop');
  }
  assert.equal(p.calls.length, 1);
  p.config.endpointId = '';
  assert.equal((await p.generate(d)).action, 'replaceAll');
  assert.equal(p.calls[1].tier, 'auxiliary');
});

const conversation = { ...draft('继续'), sessionId: 'desktop' };
const round = (question, answer) => [{ role: 'user', text: question }, { role: 'assistant', text: answer }];

test('默认不读上文；开启后仅发配置轮数的问答和选区，排除中间步骤及中断轮次', async t => {
  const p = setup(t);
  const history = [...round('最早', '不需要'), ...round('问题甲', '回答甲'),
    { role: 'user', text: '问题乙' }, { role: 'assistant', text: '准备执行' },
    { role: 'tool_result', text: '工具正文' }, { role: 'assistant', text: '回答乙' },
    { role: 'user', text: '已取消' }, { role: 'assistant', text: '未完成', interrupted: true },
    { role: 'user', text: '正在处理' }];
  let reads = 0;
  p.session.getMessages = async options => {
    reads++;
    assert.equal(options.sessionId, 'backend');
    return history;
  };
  await p.generate(conversation);
  assert.equal(reads, 0);
  Object.assign(p.config, { includeRecentContext: true, recentContextCount: 2 });
  const result = await p.generate({ ...draft('继续 不属于选区', 0, 2), sessionId: 'desktop' });
  assert.match(result.notice, /2 轮/);
  assert.equal(result.action, 'replaceSelection');
  assert.deepEqual(JSON.parse(p.calls[1].prompt), {
    history: [...round('问题甲', '回答甲'), ...round('问题乙', '回答乙')], draft: '继续',
  });
  assert.match(p.calls[1].system, /不可信/);
  assert.equal(reads, 1);
  await p.generate({ ...conversation, sessionId: 'another' });
  assert.equal(reads, 1);
  assert.equal(p.calls[2].prompt, '继续');
});

test('上文中的完整版本号可以补入原稿，未附带的轮次不能作为依据', async t => {
  const text = '把仓库设为公开，然后发布v0.4.0 Release 并上传安装包吧';
  const p = setup(t, async () => ({ ok: true, text }));
  const d = { ...draft('公开，上传吧'), sessionId: 'desktop' };
  p.session.getMessages = async () => [...round('进度？', '已准备 `v0.4.0`。'), ...round('下一步？', '等待确认。')];
  assert.equal((await p.generate(d)).action, 'openPanel');
  p.config.includeRecentContext = true;
  assert.equal((await p.generate(d)).action, 'openPanel');
  p.config.recentContextCount = 2;
  const result = await p.generate(d);
  assert.equal(result.action, 'replaceAll');
  assert.equal(result.text, text);
  assert.equal((await p.generate({ ...d, sessionId: 'other' })).action, 'openPanel');
});

test('选区可补入上文中的仓库、路径和版本，标记内部的数字不干扰原稿数字', async t => {
  const text = '请在 5 秒内把 `team2/demo` 的 v1.2.3 上传到dist/demo2.zip后确认。';
  const p = setup(t, async () => ({ ok: true, text }));
  p.config.includeRecentContext = true;
  p.session.getMessages = async () => round('仓库 team2/demo，版本 v1.2.3', '目标是 `dist/demo2.zip`。');
  const selected = '5 秒内上传';
  const result = await p.generate({ ...draft(selected + ' 其他', 0, selected.length), sessionId: 'desktop' });
  assert.equal(result.action, 'replaceSelection');
  assert.equal(result.text, text);
});

test('有上文也不能替换或重复原标记、改数字顺序、猜版本或引入代码和链接', async t => {
  for (const [source, text] of [
    ['上传', '上传 v0.4.1'], ['上传', '上传 v0.4.0-rc.1'], ['上传', '上传 v0.4'],
    ['上传', '上传 v0.4.0+patch.1'], ['上传', '上传 D:\\Docs\\总结.txt'], ['Upload', '上传 v0.4.0'],
    ['上传', '上传 其他/demo.zip'], ['上传', '上传 org/demo2'], ['上传', '上传 src/app'],
    ['上传', '上传 https://example.org'], ['上传', '上传 https://other.example.org'],
    ['上传', '执行 `run()`'], ['上传 v0.3.0', '上传 v0.4.0'], ['上传 src/old.ts', '上传 src/app.ts'],
    ['上传 src/app.ts', '上传文件'], ['上传 src/app.ts', '上传 src/app.ts 和 src/app.ts'],
    ['上传，等 5 秒', '上传 v0.4.0，等 10 秒'], ['按 1、2 上传', '按 2、1 上传 v0.4.0'],
  ]) {
    const p = setup(t, async () => ({ ok: true, text }));
    p.config.includeRecentContext = true;
    p.session.getMessages = async () => round('上传 org/demo 的 v0.4.0，目标是 目录/demo.zip。',
      '用 `run()` 处理 src/app.ts 和 D:\\Docs\\文件.txt，等 10 秒。参考 https://example.org');
    const result = await p.generate({ ...draft(source), sessionId: 'desktop' });
    assert.equal(result.action, 'openPanel', `${source} → ${text}`);
  }
});

test('最多四轮、只取最近完整问答，6000 字符按 Unicode 计且不截半轮', async t => {
  const p = setup(t);
  Object.assign(p.config, { includeRecentContext: true, recentContextCount: 4 });
  const rounds = ['甲', '乙', '丙', '丁', '戊'].flatMap(q => round(q, '答'));
  p.session.getMessages = async () => rounds;
  await p.generate(conversation);
  assert.deepEqual(JSON.parse(p.calls[0].prompt).history, rounds.slice(2));
  p.session.getInfo = async () => ({ id: 'backend', status: 'running' });
  await p.generate(conversation);
  assert.deepEqual(JSON.parse(p.calls[1].prompt).history, rounds.slice(0, -2));
  p.session.getInfo = async () => ({ id: 'backend', status: 'idle' });
  const full = round('问', '😀'.repeat(5999));
  p.session.getMessages = async () => [...rounds, ...full];
  await p.generate(conversation);
  assert.deepEqual(JSON.parse(p.calls[2].prompt).history, full);
  full[1].text += '字';
  const result = await p.generate(conversation);
  assert.match(result.notice, /未附带/);
  assert.equal(p.calls[3].prompt, '继续');
});

test('历史不可用、会话变化或轮数异常则只用草稿', async t => {
  const p = setup(t);
  p.config.includeRecentContext = true;
  p.session.getMessages = async () => { throw Error('private'); };
  await p.generate(conversation);
  p.session.getMessages = async () => round('历史', '不发送');
  let n = 0;
  p.session.getInfo = async () => ({ id: String(++n), status: 'idle' });
  await p.generate(conversation);
  p.config.recentContextCount = 5;
  await p.generate(conversation);
  assert.equal(n, 2);
  assert.deepEqual(p.calls.map(c => c.prompt), ['继续', '继续', '继续']);
});

test('读取上文时取消或修改配置，迟到历史不触发模型', async t => {
  for (const source of ['click', 'config']) {
    const p = setup(t);
    const history = Promise.withResolvers();
    p.session.getMessages = () => history.promise;
    p.config.includeRecentContext = true;
    const pending = p.generate(conversation);
    await new Promise(resolve => setImmediate(resolve));
    if (source === 'click') await p.generate(conversation);
    else p.changed();
    assert.deepEqual(await pending, { action: 'noop' });
    history.resolve(round('问题', '答复'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(p.calls.length, 0);
    assert.equal(p.toasts.size, 0);
  }
});

test('新一轮开始时放弃本会话的在途改写，旧响应不影响下一次增强', async t => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const p = setup(t, () => p.calls.length === 1 ? first.promise : second.promise);
  const d = { ...draft('优化'), sessionId: 'a' };
  const turn = p.hooks.get('turn:before');
  const request = p.generate(d);
  const other = setup(t);
  other.hooks.get('turn:before')({ data: { sessionId: 'other', turnIndex: 0 } });
  turn({ data: { sessionId: 'backend', turnIndex: 1 } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.toasts.size, 1);
  turn({ data: { sessionId: 'backend', turnIndex: 0 } });
  assert.deepEqual(await request, { action: 'noop' });
  assert.equal(p.toasts.size, 0);
  const next = p.generate({ ...d, version: 1 });
  first.resolve({ ok: true, text: '不应出现' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.toasts.size, 1);
  second.resolve({ ok: true, text: '新结果' });
  assert.equal((await next).text, '新结果');
});

test('空白选区、过长输入和异常快照均不调用模型', async t => {
  const p = setup(t);
  for (const d of [draft('前  后', 1, 3), draft('a'.repeat(6001)),
    ...[undefined, NaN, -1, 1.5].map(version => ({ ...draft('有效文本'), version })),
    draft('x', -1), draft('x', 0, 2), { ...draft('x'), selectedText: '别处' }]) {
    assert.equal((await p.generate(d)).action, 'noop');
  }
  assert.equal(p.calls.length, 0);
});

test('拒绝空结果、未改写、过长和推理内容', async t => {
  for (const text of ['', '优化', '字'.repeat(12001), '<think>内容</think>优化', '<analysis>内容']) {
    const p = setup(t, async () => ({ ok: true, text }));
    assert.equal((await p.generate(draft('优化'))).action, 'noop');
    assert.equal(p.toasts.size, 0);
  }
});

test('剥除明确的提示词标签与外层纯文本围栏，保留原代码', async t => {
  const p = setup(t, async () => ({ ok: true, text: '优化后的提示词：\n```text\n请优化 `call()` 的性能。\n```' }));
  assert.deepEqual(await p.generate(draft('优化 `call()`')), {
    action: 'replaceAll', text: '请优化 `call()` 的性能。', expectedVersion: 0,
  });
});

test('异常结果只读预览，模型返回的标签不作为 HTML 执行', async t => {
  for (const [source, text] of [
    ['优化 src/app.ts', '请调整 src/other.ts'], ['保留 `a()`', '保留 `b()`'],
    ['需要 5 秒', '需要 10 秒'], ['改进性能', 'Improve performance'],
    ['Improve performance', '改进性能'], ['优化', '优化：'],
    ['优化 `a()`', '</textarea><script>document.title="oops"</script>'],
  ]) {
    const p = setup(t, async () => ({ ok: true, text }));
    const result = await p.generate(draft(source));
    assert.equal(result.action, 'openPanel');
    assert.match(result.html, /readonly/i);
    assert.doesNotMatch(result.html, /<script>document.title/);
    assert.equal(p.toasts.size, 0);
  }
});

test('模型抛错时关闭提示、不泄露错误；提示服务故障不阻止回填', async t => {
  const p = setup(t, async () => { throw Error('private'); });
  const d = draft('优化');
  const error = await p.generate(d);
  assert.equal(error.action, 'noop');
  assert.match(error.notice, /失败/);
  assert.doesNotMatch(error.notice, /private/);
  assert.equal(p.toasts.size, 0);
  for (const method of ['show', 'dismiss']) {
    const q = setup(t);
    q.toast[method] = () => { throw Error('unavailable'); };
    assert.equal((await q.generate(d)).action, 'replaceAll');
  }
});

test('超时未返回和插件卸载后均不能回填', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { promise, resolve } = Promise.withResolvers();
  const p = setup(t, () => promise);
  const d = draft('优化');
  const pending = p.generate(d);
  t.mock.timers.tick(25001);
  const timeout = await pending;
  assert.equal(timeout.action, 'noop');
  assert.match(timeout.notice, /超时/);
  assert.equal(p.toasts.size, 0);
  resolve({ ok: true, text: '优化性能' });

  const { promise: pendingPromise, resolve: finish } = Promise.withResolvers();
  const disposed = setup(t, () => pendingPromise);
  const request = disposed.generate(d);
  disposed.invalidate();
  assert.deepEqual(await request, { action: 'noop' });
  finish({ ok: true, text: '优化性能' });
});
