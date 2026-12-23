/**
 * Local LLM inference at a glance: tokens per second, the models in memory
 * and the request queue of the Ollama, llama.cpp, vLLM, TGI or
 * OpenAI-compatible servers on your LAN. Dark while nothing is generating.
 */
import { defineSource, definePlugin, defineWidget, drawEmpty, drawMore, listLayout, listOptions, matchFilter, t, type Filter, type Graphics, type Localized, type RenderContext } from '@kiosko/sdk';
import { DEFAULT_ENDPOINTS, HISTORY_MS, KINDS, baseUrl, busy, countdown, demoData, fmtBytes, fmtCtx, fmtTps, readServers, type Endpoint, type LlmData, type LoadedModel, type ServerStatus } from './llm.ts';
import { acquireProxy } from './proxy.ts';
import { drawSpeed, pickSpeed } from './speed.ts';

export * from './llm.ts';
export * from './prom.ts';
export * from './meter.ts';
export * from './speed.ts';
export { METERED, SpeedLog, acquireProxy, closeAllProxies, pointsAtItself, proxyAt, startProxy, type Proxy, type ProxySnapshot, type ProxySpeed } from './proxy.ts';

const SOURCE = 'llm/servers';

export const servers = defineSource({
  id: 'servers',
  name: { en: 'LLM servers', es: 'Servidores de LLM', de: 'LLM-Server', 'zh-Hant': 'LLM 伺服器', 'zh-Hans': 'LLM 服务器' },
  description: {
    en: 'Local inference servers (Ollama, llama.cpp, vLLM, TGI, OpenAI-compatible): reachability, loaded models, queue, tokens/s, KV cache and time to first token, where each exposes them.',
    es: 'Servidores de inferencia locales (Ollama, llama.cpp, vLLM, TGI, compatibles con OpenAI): si responden, modelos cargados, cola, tokens/s, caché KV y tiempo hasta el primer token, según lo que expone cada uno.',
    de: 'Lokale Inferenzserver (Ollama, llama.cpp, vLLM, TGI, OpenAI-kompatibel): Erreichbarkeit, geladene Modelle, Warteschlange, Tokens/s, KV-Cache und Zeit bis zum ersten Token, soweit der jeweilige Server sie bereitstellt.',
    'zh-Hant': '本機推論伺服器（Ollama、llama.cpp、vLLM、TGI、OpenAI 相容）：是否可連線、已載入的模型、佇列、tokens/s、KV 快取與首個 token 時間，視各伺服器提供的資料而定。',
    'zh-Hans': '本地推理服务器（Ollama、llama.cpp、vLLM、TGI、兼容 OpenAI）：是否可达、已加载的模型、队列、tokens/s、KV 缓存和首 token 时间，取决于各服务器提供的数据。',
  },
  options: t.object({
    endpoints: t.list(
      t.object({
        name: t.string({ placeholder: 'ollama', label: { en: 'Name', es: 'Nombre', de: 'Name', 'zh-Hant': '名稱', 'zh-Hans': '名称' } }),
        kind: t.enum(KINDS, { label: { en: 'Server', es: 'Servidor', de: 'Server', 'zh-Hant': '伺服器', 'zh-Hans': '服务器' }, labels: { ollama: 'Ollama', llamacpp: 'llama.cpp server', vllm: 'vLLM', openai: { en: 'OpenAI-compatible (LM Studio…)', es: 'Compatible con OpenAI (LM Studio…)', de: 'OpenAI-kompatibel (LM Studio…)', 'zh-Hant': 'OpenAI 相容（LM Studio…）', 'zh-Hans': '兼容 OpenAI（LM Studio…）' }, tgi: 'TGI' } }),
        url: t.string({ format: 'url', risk: 'network', placeholder: 'http://192.168.1.40:11434', label: { en: 'Address', es: 'Dirección', de: 'Adresse', 'zh-Hant': '位址', 'zh-Hans': '地址' } }),
        token: t.string({ secret: true, label: { en: 'Bearer token', es: 'Token Bearer', de: 'Bearer-Token', 'zh-Hant': 'Bearer 權杖', 'zh-Hans': 'Bearer 令牌' }, help: { en: 'Only if the server asks for an API key.', es: 'Solo si el servidor pide una clave de API.', de: 'Nur wenn der Server einen API-Schlüssel verlangt.', 'zh-Hant': '僅在伺服器要求 API 金鑰時填寫。', 'zh-Hans': '仅当服务器要求 API 密钥时填写。' } }),
        proxyPort: t.integer({
          default: 0,
          min: 0,
          max: 65535,
          risk: 'network',
          label: { en: 'Measuring proxy port', es: 'Puerto del proxy de medición', de: 'Port des Mess-Proxys', 'zh-Hant': '測速代理連接埠', 'zh-Hans': '测速代理端口' },
          help: {
            en: '0 = off. For Ollama and LM Studio, which keep no tokens/s of their own: Kiosko listens on this port and passes everything to the server unchanged, reading only the counts and timings of each answer. Point your apps here (OLLAMA_HOST=127.0.0.1:11435, or the base URL http://127.0.0.1:11435/v1). Works only while Kiosko runs.',
            es: '0 = apagado. Para Ollama y LM Studio, que no guardan tokens/s: Kiosko escucha en este puerto y pasa todo al servidor sin cambios, leyendo solo las cuentas y los tiempos de cada respuesta. Apunta tus aplicaciones aquí (OLLAMA_HOST=127.0.0.1:11435, o la URL base http://127.0.0.1:11435/v1). Solo funciona mientras Kiosko está en marcha.',
            de: '0 = aus. Für Ollama und LM Studio, die selbst keine Tokens/s festhalten: Kiosko lauscht auf diesem Port, reicht alles unverändert an den Server weiter und liest nur Anzahlen und Zeiten jeder Antwort. Richte deine Apps hierher (OLLAMA_HOST=127.0.0.1:11435 oder die Basis-URL http://127.0.0.1:11435/v1). Funktioniert nur, solange Kiosko läuft.',
            'zh-Hant': '0 = 關閉。適用於本身不記錄 tokens/s 的 Ollama 與 LM Studio：Kiosko 在此連接埠監聽，將所有內容原封不動轉給伺服器，只讀取每個回答的 token 數與耗時。請讓你的應用程式改連這裡（OLLAMA_HOST=127.0.0.1:11435，或基礎 URL http://127.0.0.1:11435/v1）。僅在 Kiosko 執行時有效。',
            'zh-Hans': '0 = 关闭。适用于自身不记录 tokens/s 的 Ollama 和 LM Studio：Kiosko 在此端口监听，把所有内容原样转给服务器，只读取每个回答的 token 数和耗时。请让你的应用改连这里（OLLAMA_HOST=127.0.0.1:11435，或基础 URL http://127.0.0.1:11435/v1）。仅在 Kiosko 运行时有效。',
          },
        }),
        proxyHost: t.string({
          default: '127.0.0.1',
          risk: 'network',
          advanced: true,
          placeholder: '127.0.0.1',
          label: { en: 'Measuring proxy listens on', es: 'El proxy de medición escucha en', de: 'Mess-Proxy lauscht auf', 'zh-Hant': '測速代理監聽位址', 'zh-Hans': '测速代理监听地址' },
          help: {
            en: '127.0.0.1: only this computer. Another address (0.0.0.0) lets every machine that reaches this one use the server through the proxy, with no password of its own.',
            es: '127.0.0.1: solo este ordenador. Otra dirección (0.0.0.0) deja usar el servidor a través del proxy a cualquier máquina que llegue a esta, sin contraseña propia.',
            de: '127.0.0.1: nur dieser Rechner. Eine andere Adresse (0.0.0.0) lässt jeden Rechner, der diesen erreicht, den Server über den Proxy nutzen, ohne eigenes Passwort.',
            'zh-Hant': '127.0.0.1：僅限本機。其他位址（0.0.0.0）會讓任何能連到本機的電腦經由代理使用該伺服器，且代理本身沒有密碼。',
            'zh-Hans': '127.0.0.1：仅限本机。其他地址（0.0.0.0）会让任何能连到本机的电脑通过代理使用该服务器，且代理本身没有密码。',
          },
        }),
      }),
      { default: DEFAULT_ENDPOINTS, max: 12, label: { en: 'Servers', es: 'Servidores', de: 'Server', 'zh-Hant': '伺服器', 'zh-Hans': '服务器' } },
    ),
  }),
  intervalMs: 5000,
  // The whole read: every server is polled in parallel, each with a share of it (see `serverBudget`).
  timeoutMs: 2500,
  read: ({ options, signal, timeoutMs }) => readServers(options.endpoints, { timeoutMs: serverBudget(timeoutMs), signal }),
  // The measuring proxies run while the source does: from the first widget that uses it until the last goes, or the options change.
  watch: ({ options }) => startProxies(options.endpoints),
  demo: ({ now, locale }) => demoData(now, locale),
  choices: {
    servers: (data) => data.servers.map((s) => ({ value: s.name, label: s.url })),
    models: (data) => [...new Set(data.servers.flatMap((s) => [...(s.speeds ?? []).map((m) => m.model), ...s.models.map((m) => m.name)]))].map((value) => ({ value })),
  },
});

/** Starts the proxies the endpoints ask for; returns what stops them. */
export function startProxies(endpoints: Endpoint[]): () => void {
  const stops = endpoints
    .filter((e) => (e.proxyPort ?? 0) > 0 && e.url?.trim())
    .map((e) => acquireProxy({ upstream: baseUrl(e.url), host: e.proxyHost?.trim() || '127.0.0.1', port: e.proxyPort! }));
  return () => stops.forEach((stop) => stop());
}

/**
 * How long one server may take, all its requests together: most of the
 * read's timeout, so a server that hangs is reported down before Kiosko
 * gives up the whole read (and with it the servers that did answer).
 */
export function serverBudget(readTimeoutMs: number): number {
  return Math.max(200, Math.round(readTimeoutMs * 0.8));
}

type Ctx = RenderContext<any, unknown>;
type State = { options: { servers: Filter }; sources: Record<string, unknown> };
const dataOf = (sources: Record<string, unknown>) => sources[SOURCE] as LlmData | undefined;
const demo = ({ now, locale }: { now: number; locale: string }) => ({ sources: { [SOURCE]: demoData(now, locale) } });

/** The `servers` option of every widget: which servers it shows, by name or address. */
const serversOption = () =>
  t.filter({
    label: { en: 'Servers', es: 'Servidores', de: 'Server', 'zh-Hant': '伺服器', 'zh-Hans': '服务器' },
    help: { en: 'Empty: all. Names (as in the source) or patterns, comma-separated: * matches anything, a leading ! leaves out (vllm, gpu-*, !ollama).', es: 'Vacío: todos. Nombres (los de la fuente) o patrones separados por comas: * vale por cualquier cosa y un ! delante excluye (vllm, gpu-*, !ollama).', de: 'Leer: alle. Namen (wie in der Datenquelle) oder Muster, durch Kommas getrennt: * steht für beliebigen Text, ein vorangestelltes ! schließt aus (vllm, gpu-*, !ollama).', 'zh-Hant': '留空：全部。以逗號分隔的名稱（與資料來源中相同）或模式：* 符合任何內容，開頭加 ! 表示排除（vllm, gpu-*, !ollama）。', 'zh-Hans': '留空：全部。以逗号分隔的名称（与数据源中相同）或模式：* 匹配任意内容，开头加 ! 表示排除（vllm, gpu-*, !ollama）。' },
  });

/** The servers a widget shows: those its `servers` filter lets through. */
export function serversOf(data: LlmData, filter: Filter): ServerStatus[] {
  return data.servers.filter((s) => matchFilter([s.name, s.url], filter));
}

const shownServers = ({ options, sources }: State) => {
  const data = dataOf(sources);
  return data ? serversOf(data, options.servers) : [];
};
// Dark while none of the widget's servers is generating.
const idle = (st: State) => !shownServers(st).some(busy);

/** Why a widget has nothing to show: no servers at all, or none past the filter. */
const noServers = (data: LlmData): Localized => (data.servers.length ? MSG.filtered : MSG.none);

function bars(g: Graphics, ctx: Ctx, values: number[], x: number, y: number, w: number, h: number, color: string) {
  if (values.length < 2 || w < 8 || h < 4) return;
  g.fillStyle = color;
  for (const b of ctx.kit.sparkBars(values, w, h, { gap: 1, minHeight: 1, max: Math.max(1, ...values) })) g.fillRect(x + b.x, y + b.y, b.w, b.h);
}

const MSG = {
  none: { en: 'No servers configured', es: 'Sin servidores configurados', de: 'Keine Server eingerichtet', 'zh-Hant': '未設定伺服器', 'zh-Hans': '未配置服务器' },
  filtered: { en: 'No server matches the filter', es: 'Ningún servidor coincide con el filtro', de: 'Kein Server passt zum Filter', 'zh-Hant': '沒有符合篩選條件的伺服器', 'zh-Hans': '没有符合筛选条件的服务器' },
  down: { en: 'down', es: 'caído', de: 'offline', 'zh-Hant': '離線', 'zh-Hans': '离线' },
  noModels: { en: 'No models loaded', es: 'Ningún modelo cargado', de: 'Keine Modelle geladen', 'zh-Hant': '未載入模型', 'zh-Hans': '未加载模型' },
};

/** Servers of the throughput widget: those its filter lets through and, with `onlyWithRate`, that report tokens/s. */
export function rateServers(data: LlmData, o: { servers: Filter; onlyWithRate: boolean }): ServerStatus[] {
  return serversOf(data, o.servers).filter((s) => !o.onlyWithRate || !s.reachable || s.genTps !== undefined || s.history.length > 0);
}

export const throughput = defineWidget({
  id: 'throughput',
  name: { en: 'Tokens per second', es: 'Tokens por segundo', de: 'Tokens pro Sekunde', 'zh-Hant': '每秒 token 數', 'zh-Hans': '每秒 token 数' },
  description: {
    en: 'Generation tokens per second of each server in big figures, prompt processing in small, and a sparkline of the last minutes. Dim while idle.',
    es: 'Tokens por segundo generados por cada servidor en grande, el procesado del prompt en pequeño y una gráfica de los últimos minutos. Apagado en reposo.',
    de: 'Generierte Tokens pro Sekunde jedes Servers in großen Ziffern, die Prompt-Verarbeitung klein, und eine Sparkline der letzten Minuten. Gedimmt im Leerlauf.',
    'zh-Hant': '以大字顯示各伺服器每秒生成的 token 數，小字顯示提示處理速度，並附最近幾分鐘的走勢線。閒置時保持暗色。',
    'zh-Hans': '以大字显示各服务器每秒生成的 token 数，小字显示提示词处理速度，并附最近几分钟的迷你走势图。空闲时保持暗色。',
  },
  icon: 'activity',
  category: 'dev',
  tags: ['llm', 'ollama', 'vllm', 'llama.cpp', 'ai'],
  size: { min: { w: 160, h: 90 }, preferred: { w: 720, h: 220 } },
  sources: [SOURCE],
  options: t.object({
    historyMs: t.duration({ default: 10 * 60_000, min: 60_000, max: HISTORY_MS, label: { en: 'Sparkline span', es: 'Duración de la gráfica', de: 'Zeitraum der Sparkline', 'zh-Hant': '走勢線時長', 'zh-Hans': '走势图时长' }, help: { en: 'Up to 30 min, what the source keeps.', es: 'Hasta 30 min, lo que guarda la fuente.', de: 'Bis 30 Min., so viel bewahrt die Datenquelle auf.', 'zh-Hant': '最多 30 分鐘，即資料來源保留的長度。', 'zh-Hans': '最多 30 分钟，即数据源保留的长度。' } }),
    onlyWithRate: t.boolean({ default: true, label: { en: 'Only servers that report tokens/s', es: 'Solo servidores que dan tokens/s', de: 'Nur Server, die Tokens/s melden', 'zh-Hant': '僅限回報 tokens/s 的伺服器', 'zh-Hans': '仅限报告 tokens/s 的服务器' }, help: { en: 'Ollama and LM Studio report it only through the measuring proxy (see the source).', es: 'Ollama y LM Studio solo lo dan a través del proxy de medición (ver la fuente).', de: 'Ollama und LM Studio melden sie nur über den Mess-Proxy (siehe Datenquelle).', 'zh-Hant': 'Ollama 與 LM Studio 只能經由測速代理回報（見資料來源）。', 'zh-Hans': 'Ollama 和 LM Studio 只能通过测速代理报告（见数据源）。' } }),
    servers: serversOption(),
  }),
  idle,
  empty: ({ options, sources }) => {
    const data = dataOf(sources);
    return Boolean(data) && !rateServers(data!, options).length;
  },
  render(g, ctx) {
    const { options, sources, box, theme, kit, now, t: tr } = ctx;
    const data = dataOf(sources);
    if (!data) return;
    const { colors, fonts } = theme;
    const list = rateServers(data, options);
    if (!list.length) {
      const some = serversOf(data, options.servers).length > 0;
      return drawEmpty(g, ctx, tr(some ? { en: 'No server reports tokens/s', es: 'Ningún servidor da tokens/s', de: 'Kein Server meldet Tokens/s', 'zh-Hant': '沒有伺服器回報 tokens/s', 'zh-Hans': '没有服务器报告 tokens/s' } : noServers(data)));
    }
    const wide = box.w / box.h >= 2.2;
    // As many cells as stay readable: the rest wait for a bigger tile (or another widget with a filter).
    const n = Math.min(list.length, Math.max(1, Math.floor(wide ? box.w / 110 : box.h / 44)));
    const cw = wide ? box.w / n : box.w, ch = wide ? box.h : box.h / n;
    list.slice(0, n).forEach((s, i) => {
      const x = box.x + (wide ? i * cw : 0), y = box.y + (wide ? 0 : i * ch);
      const pad = Math.min(cw, ch) * 0.06;
      const w = cw - pad * 2, h = ch - pad;
      const on = busy(s);
      const nameS = Math.round(Math.max(11, Math.min(26, h * 0.16)));
      const name = { size: nameS, family: fonts.sans, color: colors.inkDim };
      kit.drawTracked(g, kit.truncate(g, s.name, w, name), x + pad, y + nameS, name);
      if (!s.reachable) {
        kit.drawTracked(g, tr(MSG.down), x + pad, y + nameS * 2.4, { size: nameS, family: fonts.sans, color: colors.alert });
        return;
      }
      // Big number on the left; sparkline to its right (cells much wider than tall) or below (the others).
      const beside = !wide && w >= h * 2.4;
      const bigS = Math.round(Math.max(16, beside ? Math.min(h * 0.62, w * 0.16) : Math.min(h * (wide ? 0.5 : 0.55), w * 0.28)));
      const big = { size: bigS, family: fonts.sansBold, color: on ? colors.ink : colors.inkFaint };
      const by = y + nameS * 1.3 + bigS;
      const bw = kit.drawTracked(g, fmtTps(s.genTps), x + pad, by, big);
      const small = { size: Math.round(bigS * 0.3), family: fonts.sans, color: colors.inkDim };
      kit.drawTracked(g, 'tok/s', x + pad + bw + small.size * 0.4, by, small);
      if (s.promptTps !== undefined) kit.drawTracked(g, `${tr({ en: 'prompt', es: 'prompt', de: 'Prompt', 'zh-Hant': '提示', 'zh-Hans': '提示词' })} ${fmtTps(s.promptTps)}`, x + pad + bw + small.size * 0.4, by - small.size * 1.3, { ...small, color: colors.inkFaint });
      const vals = s.history.filter(([tm]) => tm > now - options.historyMs).map(([, v]) => v);
      const sx = beside ? x + pad + w * 0.46 : x + pad, sy = beside ? y + nameS * 0.3 : by + bigS * 0.12;
      const sw = x + pad + w - sx, sh = beside ? by - sy : y + ch - pad - sy;
      if (sh > 10) bars(g, ctx, vals, sx, sy, sw, sh, on ? colors.info : colors.inkFaint);
    });
  },
  demo,
});

export const speed = defineWidget({
  id: 'speed',
  name: { en: 'Generation speed', es: 'Velocidad de generación', de: 'Generierungstempo', 'zh-Hant': '生成速度', 'zh-Hans': '生成速度' },
  description: {
    en: 'Tokens per second like a game shows FPS: the speed of one server or model, huge, the slowest tenth of the recent answers and the time to first token, and a curve of the last minutes. Dim while idle.',
    es: 'Los tokens por segundo como un juego muestra los FPS: la velocidad de un servidor o modelo, en grande, el 10 % más lento de las últimas respuestas y el tiempo hasta el primer token, y una curva de los últimos minutos. Apagado en reposo.',
    de: 'Tokens pro Sekunde, wie ein Spiel FPS zeigt: das Tempo eines Servers oder Modells groß, die langsamsten 10 % der letzten Antworten und die Zeit bis zum ersten Token, dazu eine Kurve der letzten Minuten. Gedimmt im Leerlauf.',
    'zh-Hant': '像遊戲顯示 FPS 一樣顯示每秒 token 數：以大字顯示單一伺服器或模型的速度，加上最近回答中最慢 10% 的速度與首個 token 時間，以及最近幾分鐘的曲線。閒置時保持暗色。',
    'zh-Hans': '像游戏显示 FPS 一样显示每秒 token 数：以大字显示单个服务器或模型的速度，加上最近回答中最慢 10% 的速度和首 token 时间，以及最近几分钟的曲线。空闲时保持暗色。',
  },
  icon: 'gauge',
  category: 'dev',
  tags: ['llm', 'tokens per second', 'ttft', 'ollama', 'lm studio', 'vllm', 'llama.cpp', 'ai'],
  size: { min: { w: 120, h: 40 }, preferred: { w: 960, h: 462 } },
  sources: [SOURCE],
  options: t.object({
    server: t.string({ default: '', placeholder: 'ollama', choices: { source: SOURCE, list: 'servers' }, label: { en: 'Server', es: 'Servidor', de: 'Server', 'zh-Hant': '伺服器', 'zh-Hans': '服务器' }, help: { en: 'Empty: the one generating now, else the last that did. A name as in the source, or a pattern (gpu-*).', es: 'Vacío: el que esté generando, si no el último que lo hizo. Un nombre de la fuente o un patrón (gpu-*).', de: 'Leer: der gerade generierende, sonst der zuletzt aktive. Ein Name wie in der Datenquelle oder ein Muster (gpu-*).', 'zh-Hant': '留空：正在生成的伺服器，否則為最後生成的那台。可填資料來源中的名稱或模式（gpu-*）。', 'zh-Hans': '留空：正在生成的服务器，否则为最后生成的那台。可填数据源中的名称或模式（gpu-*）。' } }),
    model: t.string({ default: '', placeholder: 'qwen3:*', choices: { source: SOURCE, list: 'models' }, label: { en: 'Model', es: 'Modelo', de: 'Modell', 'zh-Hant': '模型', 'zh-Hans': '模型' }, help: { en: 'Empty: all the models of the server together. Per model with the measuring proxy; other servers, the model they hold.', es: 'Vacío: todos los modelos del servidor juntos. Por modelo con el proxy de medición; en otros servidores, el modelo que tengan cargado.', de: 'Leer: alle Modelle des Servers zusammen. Pro Modell mit dem Mess-Proxy; bei anderen Servern das geladene Modell.', 'zh-Hant': '留空：該伺服器所有模型合計。啟用測速代理時可分模型；其他伺服器則為其載入的模型。', 'zh-Hans': '留空：该服务器所有模型合计。开启测速代理时可分模型；其他服务器则为其加载的模型。' } }),
    warnBelow: t.integer({ default: 10, min: 0, max: 1000, unit: 'tok/s', label: { en: 'Amber under', es: 'Ámbar por debajo de', de: 'Gelb unter', 'zh-Hant': '低於此值顯示琥珀色', 'zh-Hans': '低于此值显示琥珀色' }, help: { en: 'Tok/s; 0 = never. About reading speed: slower than this, you wait for the text.', es: 'Tok/s; 0 = nunca. Más o menos la velocidad de lectura: por debajo, esperas al texto.', de: 'Tok/s; 0 = nie. Etwa Lesetempo: darunter wartet man auf den Text.', 'zh-Hant': 'Tok/s；0 = 不使用。約為閱讀速度：低於此值就得等文字出來。', 'zh-Hans': 'Tok/s；0 = 不使用。约为阅读速度：低于此值就得等文字出来。' } }),
    alertBelow: t.integer({ default: 5, min: 0, max: 1000, unit: 'tok/s', label: { en: 'Red under', es: 'Rojo por debajo de', de: 'Rot unter', 'zh-Hant': '低於此值顯示紅色', 'zh-Hans': '低于此值显示红色' }, help: { en: 'Tok/s; 0 = never. Typically a model that spilled out of VRAM.', es: 'Tok/s; 0 = nunca. Lo típico de un modelo que no cabe en la VRAM.', de: 'Tok/s; 0 = nie. Typisch für ein Modell, das nicht in den VRAM passt.', 'zh-Hant': 'Tok/s；0 = 不使用。常見於顯示記憶體放不下的模型。', 'zh-Hans': 'Tok/s；0 = 不使用。常见于显存放不下的模型。' } }),
    historyMs: t.duration({ default: 10 * 60_000, min: 60_000, max: HISTORY_MS, label: { en: 'Curve span', es: 'Duración de la curva', de: 'Zeitraum der Kurve', 'zh-Hant': '曲線時長', 'zh-Hans': '曲线时长' }, help: { en: 'Up to 30 min, what the source keeps.', es: 'Hasta 30 min, lo que guarda la fuente.', de: 'Bis 30 Min., so viel bewahrt die Datenquelle auf.', 'zh-Hant': '最多 30 分鐘，即資料來源保留的長度。', 'zh-Hans': '最多 30 分钟，即数据源保留的长度。' } }),
    showName: t.boolean({ default: true, label: { en: 'Show the server and model', es: 'Mostrar el servidor y el modelo', de: 'Server und Modell zeigen', 'zh-Hant': '顯示伺服器與模型', 'zh-Hans': '显示服务器和模型' } }),
  }),
  // Data changes are what move it: the source reads every few seconds.
  redraw: 'never',
  idle: ({ options, sources }) => {
    const data = dataOf(sources);
    return !data || !pickSpeed(data, options)?.on;
  },
  empty: ({ options, sources }) => {
    const data = dataOf(sources);
    return Boolean(data) && !pickSpeed(data!, options);
  },
  render(g, ctx) {
    drawSpeed(g, ctx, dataOf(ctx.sources), ctx.options);
  },
  demo,
});

/** One row of `llm/models`: a loaded model and the server that holds it. */
export interface ModelRow {
  s: ServerStatus;
  m: LoadedModel;
}

export function modelRows(data: LlmData, filter: Filter): ModelRow[] {
  return serversOf(data, filter).flatMap((s) => s.models.map((m) => ({ s, m })));
}

/** "21 GB (87% GPU)", "22 GB VRAM", "640 MB". */
function sizeText(m: LoadedModel): string {
  if (m.vramBytes !== undefined && m.sizeBytes !== undefined && m.vramBytes < m.sizeBytes * 0.98) return `${fmtBytes(m.sizeBytes)} (${Math.round((m.vramBytes / m.sizeBytes) * 100)}% GPU)`;
  return m.vramBytes !== undefined ? `${fmtBytes(m.vramBytes)} VRAM` : fmtBytes(m.sizeBytes);
}

export const models = defineWidget({
  id: 'models',
  name: { en: 'Loaded models', es: 'Modelos cargados', de: 'Geladene Modelle', 'zh-Hant': '已載入模型', 'zh-Hans': '已加载模型' },
  description: {
    en: 'The models in memory across your servers: size and VRAM, context length and, for Ollama, how long until keep-alive unloads them.',
    es: 'Los modelos en memoria en tus servidores: tamaño y VRAM, longitud de contexto y, en Ollama, cuánto falta para que el keep-alive los descargue.',
    de: 'Die Modelle im Speicher deiner Server: Größe und VRAM, Kontextlänge und bei Ollama, wie lange es dauert, bis Keep-alive sie entlädt.',
    'zh-Hant': '你各伺服器記憶體中的模型：大小與顯示記憶體、上下文長度，以及 Ollama 的 keep-alive 還有多久會將其卸載。',
    'zh-Hans': '你各服务器内存中的模型：大小和显存、上下文长度，以及 Ollama 的 keep-alive 还有多久将其卸载。',
  },
  icon: 'cpu',
  category: 'dev',
  tags: ['llm', 'ollama', 'vram', 'ai'],
  size: { min: { w: 220, h: 80 }, preferred: { w: 600, h: 220 } },
  sources: [SOURCE],
  options: t.object({
    showServer: t.boolean({ default: true, label: { en: 'Show the server name', es: 'Mostrar el servidor', de: 'Servernamen anzeigen', 'zh-Hant': '顯示伺服器名稱', 'zh-Hans': '显示服务器名称' } }),
    servers: serversOption(),
    ...listOptions({ layouts: ['one-line', 'detailed'] }),
  }),
  redraw: { everyMs: 5000 },
  idle,
  empty: ({ options, sources }) => {
    const data = dataOf(sources);
    return Boolean(data) && !modelRows(data!, options.servers).length;
  },
  render(g, ctx) {
    const { options, sources, box, theme, kit, now, t: tr } = ctx;
    const data = dataOf(sources);
    if (!data) return;
    const { colors, fonts } = theme;
    const rows = modelRows(data, options.servers);
    if (!rows.length) return drawEmpty(g, ctx, tr(serversOf(data, options.servers).length ? MSG.noModels : noServers(data)));
    const plan = listLayout(box, rows.length, options, {
      sizes: { 'one-line': { min: 18, max: 44 }, detailed: { min: 34, max: 80 } },
      // Two lines while every row still has room for them.
      auto: (b, n) => (b.h / Math.max(1, n) >= 34 ? 'detailed' : 'one-line'),
    });
    const detailed = plan.layout === 'detailed';
    const ts = Math.round(plan.rowH * (detailed ? 0.42 : 0.56));
    const ms = Math.round(detailed ? plan.rowH * 0.3 : ts * 0.78);
    plan.rows.forEach((row, i) => {
      const { s, m } = rows[i]!;
      const on = busy(s);
      const base = detailed ? row.y + ts : row.y + row.h * 0.5 + ts * 0.36;
      const left = countdown(m.expiresAt, now, ctx.fmt);
      const soon = m.expiresAt !== undefined && Date.parse(m.expiresAt) - now < 60_000;
      const cd = { size: detailed ? ts : ms, family: fonts.mono, color: soon ? colors.warn : colors.inkDim };
      const cw = left ? kit.drawTracked(g, left, box.x + box.w, base, { ...cd, align: 'right' }) : 0;
      const room = box.w - cw - (cw ? ts * 0.6 : 0);
      const title = { size: ts, family: fonts.sans, color: on ? colors.ink : colors.inkDim };
      const nw = kit.drawTracked(g, kit.truncate(g, m.name, room, title), box.x, base, title);
      const mo = { size: ms, family: fonts.mono, color: colors.inkFaint };
      if (detailed) {
        const meta = [options.showServer ? s.name : '', sizeText(m), m.contextLength ? `ctx ${fmtCtx(m.contextLength)}` : '', m.quantization ?? ''].filter(Boolean).join(' · ');
        kit.drawTracked(g, kit.truncate(g, meta, box.w, mo), box.x, base + ms * 1.35, mo);
        return;
      }
      // One line: the server and the size after the name, in what's left.
      const meta = [options.showServer ? s.name : '', sizeText(m)].filter(Boolean).join(' · ');
      const gap = ts * 0.5;
      if (meta && room - nw - gap > ms * 3) kit.drawTracked(g, kit.truncate(g, meta, room - nw - gap, mo), box.x + nw + gap, base, mo);
    });
    drawMore(g, ctx, plan);
  },
  demo,
});

/** Over a threshold: waiting requests or KV cache. */
export function congested(s: ServerStatus, o: { waitingAlert: number; kvAlert: number }): boolean {
  return s.reachable && ((s.waiting ?? 0) >= o.waitingAlert || (s.kvUsage ?? 0) * 100 >= o.kvAlert);
}

/** Amber from `warn`, red from `alert`, quiet below. */
export function thresholdLevel(value: number, warn: number, alert: number): 'ok' | 'warn' | 'alert' {
  return value >= alert ? 'alert' : value >= warn ? 'warn' : 'ok';
}

/** Servers of the queue widget: those its filter lets through and, with `onlyWithQueue`, that report a queue. */
export function queueServers(data: LlmData, o: { servers: Filter; onlyWithQueue: boolean }): ServerStatus[] {
  return serversOf(data, o.servers).filter((s) => !o.onlyWithQueue || !s.reachable || s.running !== undefined || s.kvUsage !== undefined);
}

export const queue = defineWidget({
  id: 'queue',
  name: { en: 'Inference queue', es: 'Cola de inferencia', de: 'Inferenz-Warteschlange', 'zh-Hant': '推論佇列', 'zh-Hans': '推理队列' },
  description: {
    en: 'Requests running and waiting on each server, with its KV cache usage. Turns red, and keeps the tile, when too many wait or the cache is nearly full.',
    es: 'Peticiones en curso y en espera en cada servidor, con el uso de su caché KV. Se pone en rojo, y se queda la tesela, si esperan demasiadas o la caché está casi llena.',
    de: 'Laufende und wartende Anfragen pro Server, mit der Auslastung des KV-Cache. Wird rot und behält die Kachel, wenn zu viele warten oder der Cache fast voll ist.',
    'zh-Hant': '各伺服器執行中與等待中的請求，以及其 KV 快取用量。等待的請求過多或快取將滿時會變紅，並持續佔用方格。',
    'zh-Hans': '各服务器运行中和等待中的请求，以及其 KV 缓存用量。等待的请求过多或缓存将满时会变红，并持续占用格子。',
  },
  icon: 'layers',
  category: 'dev',
  tags: ['llm', 'vllm', 'llama.cpp', 'ai'],
  size: { min: { w: 220, h: 80 }, preferred: { w: 600, h: 200 } },
  sources: [SOURCE],
  options: t.object({
    waitingWarn: t.integer({ default: 1, min: 1, max: 100, label: { en: 'Amber when this many requests wait', es: 'Ámbar cuando esperan estas peticiones', de: 'Gelb ab so vielen wartenden Anfragen', 'zh-Hant': '等待請求達此數量時顯示琥珀色', 'zh-Hans': '等待请求达到此数量时显示琥珀色' } }),
    waitingAlert: t.integer({ default: 3, min: 1, max: 100, label: { en: 'Red when this many requests wait', es: 'Rojo cuando esperan estas peticiones', de: 'Rot ab so vielen wartenden Anfragen', 'zh-Hant': '等待請求達此數量時顯示紅色', 'zh-Hans': '等待请求达到此数量时显示红色' } }),
    kvWarn: t.integer({ default: 75, min: 10, max: 100, unit: '%', slider: true, label: { en: 'Amber when the KV cache reaches', es: 'Ámbar cuando la caché KV llega a', de: 'Gelb ab KV-Cache-Auslastung', 'zh-Hant': 'KV 快取達到此值時顯示琥珀色', 'zh-Hans': 'KV 缓存达到此值时显示琥珀色' } }),
    kvAlert: t.integer({ default: 90, min: 10, max: 100, unit: '%', slider: true, label: { en: 'Red when the KV cache reaches', es: 'Rojo cuando la caché KV llega a', de: 'Rot ab KV-Cache-Auslastung', 'zh-Hant': 'KV 快取達到此值時顯示紅色', 'zh-Hans': 'KV 缓存达到此值时显示红色' } }),
    onlyWithQueue: t.boolean({ default: true, label: { en: 'Only servers that report a queue', es: 'Solo servidores que dan cola', de: 'Nur Server, die eine Warteschlange melden', 'zh-Hant': '僅限回報佇列的伺服器', 'zh-Hans': '仅限报告队列的服务器' } }),
    servers: serversOption(),
    ...listOptions(),
  }),
  idle,
  urgent: ({ options, sources }) => shownServers({ options, sources }).some((s) => congested(s, options)),
  empty: ({ options, sources }) => {
    const data = dataOf(sources);
    return Boolean(data) && !queueServers(data!, options).length;
  },
  render(g, ctx) {
    const { options, sources, box, theme, kit, t: tr } = ctx;
    const data = dataOf(sources);
    if (!data) return;
    const { colors, fonts } = theme;
    const list = queueServers(data, options);
    if (!list.length) {
      const some = serversOf(data, options.servers).length > 0;
      return drawEmpty(g, ctx, tr(some ? { en: 'No server reports a queue', es: 'Ningún servidor da cola', de: 'Kein Server meldet eine Warteschlange', 'zh-Hant': '沒有伺服器回報佇列', 'zh-Hans': '没有服务器报告队列' } : noServers(data)));
    }
    const plan = listLayout(box, list.length, options, { sizes: { detailed: { min: 30, max: Math.max(90, box.w * 0.3) } } });
    const rowH = plan.rowH;
    // In a tall row the width decides the text; the bar takes the rest.
    const ts = Math.round(Math.min(rowH * 0.36, box.w / 14));
    plan.rows.forEach((row, i) => {
      const s = list[i]!;
      const top = row.y;
      const hot = congested(s, options);
      const on = busy(s);
      const name = { size: ts, family: fonts.sans, color: hot ? colors.alert : on ? colors.ink : colors.inkDim };
      if (!s.reachable) {
        const dw = kit.drawTracked(g, tr(MSG.down), box.x + box.w, top + ts, { size: ts, family: fonts.sans, color: colors.alert, align: 'right' });
        kit.drawTracked(g, kit.truncate(g, s.name, box.w - dw - ts, name), box.x, top + ts, { ...name, color: colors.inkDim });
        return;
      }
      const full = `${s.running ?? '–'} ${tr({ en: 'run', es: 'en curso', de: 'aktiv', 'zh-Hant': '執行', 'zh-Hans': '运行' })} · ${s.waiting ?? '–'} ${tr({ en: 'wait', es: 'esperan', de: 'wartend', 'zh-Hant': '等待', 'zh-Hans': '等待' })}`;
      // At most two thirds of the row: a bit smaller first, then the numbers alone ("2 · 1"), never out of the box.
      const room = box.w * 0.66;
      const wait = thresholdLevel(s.waiting ?? 0, options.waitingWarn, options.waitingAlert);
      const base = { family: fonts.mono, color: wait === 'alert' ? colors.alert : wait === 'warn' ? colors.warn : on ? colors.info : colors.inkFaint };
      const fitted = kit.fitSize(g, full, room, { ...base, size: ts }, Math.max(9, Math.round(ts * 0.75)));
      const counts = kit.measureTracked(g, full, { ...base, size: fitted }) <= room ? full : `${s.running ?? '–'} · ${s.waiting ?? '–'}`;
      const co = { ...base, size: counts === full ? fitted : ts };
      const cw = kit.drawTracked(g, kit.truncate(g, counts, box.w, co), box.x + box.w, top + ts, { ...co, align: 'right' });
      kit.drawTracked(g, kit.truncate(g, s.name, box.w - cw - ts, name), box.x, top + ts, name);
      if (s.kvUsage !== undefined) {
        const kv = thresholdLevel(s.kvUsage * 100, options.kvWarn, options.kvAlert);
        const kvHot = kv === 'alert';
        const kvColor = kvHot ? colors.alert : kv === 'warn' ? colors.warn : null;
        const by = top + ts * 1.45, bh = Math.max(4, rowH * 0.22, Math.min(rowH * 0.34, rowH - ts * 2.35));
        const lab = { size: Math.round(Math.min(bh * 1.1, ts * 0.8)), family: fonts.mono, color: kvColor ?? colors.inkDim };
        const lw = kit.drawTracked(g, `KV ${Math.round(s.kvUsage * 100)}%`, box.x + box.w, by + bh - (bh * 1.1 - lab.size) / 2, { ...lab, align: 'right' });
        const bw = box.w - lw - ts * 0.5;
        g.fillStyle = colors.surfaceEdge;
        g.fillRect(box.x, by, bw, bh);
        g.fillStyle = kvColor ?? (on ? colors.info : colors.inkFaint);
        g.fillRect(box.x, by, bw * Math.min(1, Math.max(0, s.kvUsage)), bh);
      }
    });
    drawMore(g, ctx, plan);
  },
  demo,
});

export const status = defineWidget({
  id: 'status',
  name: { en: 'LLM servers', es: 'Servidores LLM', de: 'LLM-Server', 'zh-Hant': 'LLM 伺服器', 'zh-Hans': 'LLM 服务器' },
  description: {
    en: 'One line per server for small panels: up or down, the loaded model and its tokens per second.',
    es: 'Una línea por servidor para pantallas pequeñas: si está activo, el modelo cargado y sus tokens por segundo.',
    de: 'Eine Zeile pro Server für kleine Panels: erreichbar oder nicht, das geladene Modell und seine Tokens pro Sekunde.',
    'zh-Hant': '每台伺服器一行，適合小面板：是否上線、已載入的模型及其每秒 token 數。',
    'zh-Hans': '每台服务器一行，适合小尺寸副屏：是否在线、已加载的模型及其每秒 token 数。',
  },
  icon: 'server',
  category: 'dev',
  tags: ['llm', 'ollama', 'ai'],
  size: { min: { w: 140, h: 40 }, preferred: { w: 320, h: 160 } },
  sources: [SOURCE],
  options: t.object({
    servers: serversOption(),
    ...listOptions(),
  }),
  idle,
  empty: ({ options, sources }) => Boolean(dataOf(sources)) && !shownServers({ options, sources }).length,
  render(g, ctx) {
    const { options, sources, box, theme, kit, t: tr } = ctx;
    const data = dataOf(sources);
    if (!data) return;
    const { colors, fonts } = theme;
    const list = serversOf(data, options.servers);
    if (!list.length) return drawEmpty(g, ctx, tr(noServers(data)));
    const plan = listLayout(box, list.length, options, { sizes: { 'one-line': { min: 18, max: Math.max(48, box.w * 0.24) } } });
    const rateOf = (s: ServerStatus) => (!s.reachable ? tr(MSG.down) : s.genTps !== undefined ? `${fmtTps(s.genTps)} t/s` : '');
    const labelOf = (s: ServerStatus) => (s.models[0] ? `${s.name} · ${s.models[0].name}` : s.name);
    const s1 = Math.round(plan.rowH * 0.62);
    // The model goes after the server's name or, where that would cut it and the rows are tall, under it.
    const two = plan.rowH >= 44 && list.slice(0, plan.shown).some((s) => kit.measureTracked(g, labelOf(s), { size: s1, family: fonts.sans }) + kit.measureTracked(g, rateOf(s), { size: s1, family: fonts.mono }) + s1 * 1.2 > box.w);
    const s0 = two ? Math.round(Math.min(plan.rowH * 0.46, box.w / 13)) : s1;
    const dot = s0 * 0.26;
    const x0 = box.x + dot * 3;
    plan.rows.forEach((row, i) => {
      const s = list[i]!;
      const model = two ? s.models[0]?.name : undefined;
      const ms = Math.round(s0 * 0.75);
      const base = !two ? row.y + row.h * 0.72 : row.y + row.h / 2 + s0 * 0.36 - (model ? ms * 0.65 : 0);
      const on = busy(s);
      g.fillStyle = !s.reachable ? colors.alert : on ? colors.info : colors.inkFaint;
      g.beginPath();
      g.arc(box.x + dot, base - s0 * 0.33, dot, 0, Math.PI * 2);
      g.fill();
      const right = rateOf(s);
      const ro = { size: s0, family: fonts.mono, color: !s.reachable ? colors.alert : on ? colors.ink : colors.inkFaint };
      const rw = right ? kit.drawTracked(g, right, box.x + box.w, base, { ...ro, align: 'right' }) : 0;
      const label = two ? s.name : labelOf(s);
      const lo = { size: s0, family: fonts.sans, color: on ? colors.ink : colors.inkDim };
      kit.drawTracked(g, kit.truncate(g, label, box.x + box.w - x0 - rw - s0 * 0.4, lo), x0, base, lo);
      if (!model) return;
      const mo = { size: ms, family: fonts.sans, color: on ? colors.inkDim : colors.inkFaint };
      kit.drawTracked(g, kit.truncate(g, model, box.x + box.w - x0, mo), x0, base + ms * 1.3, mo);
    });
    drawMore(g, ctx, plan, { indent: x0 - box.x });
  },
  demo,
});

export default definePlugin({
  id: 'llm',
  name: { en: 'Local LLMs', es: 'LLM locales', de: 'Lokale LLMs', 'zh-Hant': '本機 LLM', 'zh-Hans': '本地大模型' },
  version: '0.3.0',
  languages: ['en', 'es', 'de', 'zh-Hant', 'zh-Hans'],
  sdk: '^0.2.0',
  permissions: { network: ['user'] },
  description: { en: 'Tokens per second (like FPS: the slow end and the time to first token too), loaded models and request queues of your local LLM servers.', es: 'Tokens por segundo (como los FPS: también el extremo lento y el tiempo hasta el primer token), modelos cargados y colas de peticiones de tus servidores de LLM locales.', de: 'Tokens pro Sekunde (wie FPS: auch das langsame Ende und die Zeit bis zum ersten Token), geladene Modelle und Anfrage-Warteschlangen deiner lokalen LLM-Server.', 'zh-Hant': '你本機 LLM 伺服器的每秒 token 數（如同 FPS：也含最慢的部分與首個 token 時間）、已載入模型與請求佇列。', 'zh-Hans': '你本地大模型服务器的每秒 token 数（如同 FPS：也含最慢的部分和首 token 时间）、已加载模型和请求队列。' },
  author: 'Kiosko',
  license: 'MIT',
  icon: 'cpu',
  widgets: [speed, throughput, models, queue, status],
  sources: [servers],
  templates: [
    {
      id: 'local-ai',
      name: { en: 'Local AI', es: 'IA local', de: 'Lokale KI', 'zh-Hant': '本機 AI', 'zh-Hans': '本地 AI' },
      icon: 'gauge',
      wide: [
        { x: 0, y: 0, w: 1 / 2, h: 1, widgets: ['speed'] },
        { x: 1 / 2, y: 0, w: 1 / 3, h: 1, widgets: ['models'] },
        { x: 5 / 6, y: 0, w: 1 / 6, h: 1, widgets: ['queue'] },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 1 / 2, widgets: ['speed'] },
        { x: 0, y: 1 / 2, w: 1, h: 1 / 2, widgets: ['models'] },
      ],
      tall: [
        { x: 0, y: 0, w: 1, h: 1 / 2, widgets: ['speed'] },
        { x: 0, y: 1 / 2, w: 1, h: 1 / 4, widgets: ['models'] },
        { x: 0, y: 3 / 4, w: 1, h: 1 / 4, widgets: ['queue'] },
      ],
    },
  ],
});
