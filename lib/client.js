window.__ModuleLoader__.load({
  id: '@local/dsh-music-composer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // Loader row id（= cordis.patch.yml 的 id）。dsh-settings 用 entry.options.id 作为命名空间；
    // 个别组合会给 entry.id 加 include: 前缀，故把两种都纳入 whileServed 探测。
    const NS = 'dsh-music-composer';
    const NS_CANDIDATES = [NS, `include:${NS}`];

    const S = {
      page: {
        display: 'grid', gap: 18, maxWidth: 720, paddingBottom: 24,
        color: 'var(--dsw-alias-label-primary, inherit)',
      },
      title: { margin: 0, fontSize: 18, fontWeight: 600 },
      subtitle: {
        margin: '6px 0 0', fontSize: 13, lineHeight: 1.6,
        color: 'var(--dsw-alias-label-secondary, #666)',
      },
      card: {
        display: 'grid', gap: 16, padding: 16,
        borderRadius: 'var(--dsw-radius-lg, 12px)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.25))',
      },
      field: { display: 'grid', gap: 6 },
      label: { fontSize: 13, fontWeight: 500 },
      hint: {
        margin: 0, fontSize: 12, lineHeight: 1.55,
        color: 'var(--dsw-alias-label-tertiary, #888)',
      },
      input: {
        width: '100%', boxSizing: 'border-box',
        padding: '8px 10px', fontSize: 13,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        color: 'inherit', fontFamily: 'inherit',
      },
      select: {
        width: '100%', boxSizing: 'border-box',
        padding: '8px 10px', fontSize: 13,
        borderRadius: 'var(--dsw-radius-md, 8px)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))',
        background: 'var(--dsw-alias-bg-layer-2, transparent)',
        color: 'inherit', fontFamily: 'inherit',
      },
      msgOk: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary, #2a2)' },
      msgErr: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary, #d33)' },
    };

    const LANG_OPTIONS = [
      { value: 'auto', label: '自动（按操作系统语言：中文系统用中文名，其它用英文/拼音）' },
      { value: 'zh', label: '中文（谱面用中文乐器名与曲名）' },
      { value: 'en', label: 'English（谱面用英文/拼音）' },
    ];

    const FONT_OPTIONS = [
      { value: 'generaluser-gs', label: 'GeneralUser GS（默认，约 8.4 MB）' },
      { value: 'fluid-r3', label: 'FluidR3 GM（约 36 MB，管弦更厚）' },
      { value: 'auto', label: 'auto（优先缓存中的 GM 多音色音源）' },
    ];

    function MusicSettings({ ctx, ns }) {
      const form = React.useMemo(() => ctx.configForms.get(ns), [ctx, ns]);
      const [snap, setSnap] = React.useState(() => form.getSnapshot());
      const [msg, setMsg] = React.useState(null);
      const [draft, setDraft] = React.useState({});

      // 订阅共享 form 快照（revision / 值变化自动刷新）
      React.useEffect(() => form.subscribe(() => setSnap(form.getSnapshot())), [form]);

      const value = snap.value || {};
      const writable = snap.writable === true && snap.status === 'ready';
      const pick = (k, fallback) => (k in draft ? draft[k] : (value[k] ?? fallback));

      // S1：快照追平后丢弃对应 draft，未追平的继续显示用户输入（避免闪回）
      React.useEffect(() => {
        setDraft((d) => {
          const keep = {};
          let changed = false;
          for (const [k, v] of Object.entries(d)) {
            if (String(value[k] ?? '') === String(v)) changed = true;
            else keep[k] = v;
          }
          return changed ? keep : d;
        });
      }, [snap]);

      // S1/S4：写入失败或传输异常都要清 draft 并给出可读提示
      const commit = async (key, v) => {
        try {
          const ok = await form.set(key, v);
          if (!ok) {
            setDraft((d) => { const n = { ...d }; delete n[key]; return n; });
            setMsg({ kind: 'err', text: '保存被拒绝（可能只读配置或有并发修改），已回读最新值。' });
          } else {
            setMsg({ kind: 'ok', text: '已保存，下一次调用工具即生效（无需重启）。' });
          }
        } catch (error) {
          setDraft((d) => { const n = { ...d }; delete n[key]; return n; });
          setMsg({ kind: 'err', text: '保存失败（连接中断）：' + String(error?.message ?? error) });
        }
      };

      if (snap.status === 'loading') {
        return h('div', { style: S.page }, h('p', { style: S.hint }, '正在读取设置…'));
      }
      if (snap.status === 'unavailable') {
        return h('div', { style: S.page },
          h('p', { style: S.hint }, '宿主未提供本插件的设置命名空间（插件可能未启用或版本不匹配）。'));
      }

      // S3：自定义音源路径（.sf2/.sf3）不在预设选项里时补一个，避免显示为空被误覆盖
      const currentFont = pick('defaultSoundfont', 'generaluser-gs');
      const fontOptions = FONT_OPTIONS.some((o) => o.value === currentFont)
        ? FONT_OPTIONS
        : [{ value: currentFont, label: `自定义：${currentFont}` }, ...FONT_OPTIONS];
      const uid = (k) => `dsh-music-composer-${k}`;

      return h('div', { style: S.page },
        h('div', null,
          h('h2', { style: S.title }, '音乐生成'),
          h('p', { style: S.subtitle }, '音源与转码工具配置。改完保存即生效，不必重启；渲染/转码在下一次调用工具时使用新值。')),

        h('div', { style: S.card },
          // 默认音源
          h('div', { style: S.field },
            h('label', { style: S.label, htmlFor: uid('soundfont') }, '默认音源'),
            h('select', {
              id: uid('soundfont'), style: S.select, disabled: !writable,
              value: currentFont,
              onChange: (e) => commit('defaultSoundfont', e.target.value),
            }, fontOptions.map((o) => h('option', { key: o.value, value: o.value }, o.label))),
            h('p', { style: S.hint }, '单音色民乐音源（曲笛/北箫/口弦/二胡）不能设为主音源，请用 multitrack 工具按组指定。')),

          // 谱面文字语言
          h('div', { style: S.field },
            h('label', { style: S.label, htmlFor: uid('lang') }, '谱面文字语言'),
            h('select', {
              id: uid('lang'), style: S.select, disabled: !writable,
              value: pick('scoreTextLang', 'auto'),
              onChange: (e) => commit('scoreTextLang', e.target.value),
            }, LANG_OPTIONS.map((o) => h('option', { key: o.value, value: o.value }, o.label))),
            h('p', { style: S.hint }, '中文名需要本机有中文字体；非中文系统默认用英文/拼音，避免谱面出现方块。')),

          // 音源目录
          h('div', { style: S.field },
            h('label', { style: S.label, htmlFor: uid('dir') }, '音源缓存目录'),
            h('input', {
              id: uid('dir'), style: S.input, disabled: !writable, spellCheck: false,
              value: pick('soundfontDir', '~/.dsh-music-composer/soundfonts'),
              onChange: (e) => setDraft((d) => ({ ...d, soundfontDir: e.target.value })),
              onBlur: (e) => { if (draft.soundfontDir !== undefined) commit('soundfontDir', e.target.value); },
              onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
            })),

          // 增益
          h('div', { style: S.field },
            h('label', { style: S.label, htmlFor: uid('gain') }, '渲染总增益（0-2）'),
            h('input', {
              id: uid('gain'), style: S.input, type: 'number', min: 0, max: 2, step: 0.05,
              disabled: !writable,
              value: pick('defaultGain', 0.5),
              onChange: (e) => setDraft((d) => ({ ...d, defaultGain: e.target.value })),
              onBlur: (e) => {
                // S2：没编辑不写；清空=放弃编辑（不能把空串算成 0 导致静音）；非法值不写；未变不写
                if (draft.defaultGain === undefined) return;
                const raw = String(e.target.value).trim();
                const clear = () => setDraft((d) => { const n = { ...d }; delete n.defaultGain; return n; });
                if (raw === '') return clear();
                const n = Number(raw);
                if (!Number.isFinite(n)) return clear();
                const clamped = Math.max(0, Math.min(2, n));
                if (clamped === value.defaultGain) return clear();
                commit('defaultGain', clamped);
              },
            })),

          // ffmpeg 路径
          h('div', { style: S.field },
            h('label', { style: S.label, htmlFor: uid('ffmpeg') }, 'ffmpeg 路径'),
            h('input', {
              id: uid('ffmpeg'), style: S.input, disabled: !writable, spellCheck: false,
              placeholder: '留空自动探测；如 E:\\tools\\ffmpeg\\bin\\ffmpeg.exe',
              value: pick('ffmpegPath', ''),
              onChange: (e) => setDraft((d) => ({ ...d, ffmpegPath: e.target.value })),
              onBlur: (e) => { if (draft.ffmpegPath !== undefined) commit('ffmpegPath', e.target.value); },
              onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
            }),
            h('p', { style: S.hint }, 'ffmpeg 不在系统 PATH 时填绝对路径；留空则自动探测，找不到时用纯 WASM 编码兜底。')),

          msg === null ? null : h('p', { style: msg.kind === 'ok' ? S.msgOk : S.msgErr }, msg.text),
        ),

        !writable
          ? h('p', { style: S.hint }, '当前设置文档是只读的，修改不会保存。')
          : null,
      );
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        // B1：settings.section 是别的包声明的槽位，必须先 slots.inject 再 register，
        // 否则激活期抛「registering into an undeclared slot」导致整个入口失活。
        // whileServed：Host 不服务本命名空间时不注册栏目，避免空壳设置页。
        ctx.effect(() => ctx.configForms.whileServed(NS_CANDIDATES, (served) => {
          const ns = NS_CANDIDATES.find((n) => served.has(n)) || NS;
          return ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: ns,
            order: 63,
            label: () => '音乐生成',
          }, () => h(MusicSettings, { ctx, ns })));
        }), 'music-composer: settings section');
      },
    };
  },
});
