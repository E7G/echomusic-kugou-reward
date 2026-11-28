import {
  awaitOperation,
  type EchoPluginContext,
  type EchoPluginOperation,
  type EchoPluginRegistration,
  type JsonValue,
  type NetworkResponse,
  type PlaybackSnapshot,
} from 'echo:plugin-sdk';

export { awaitOperation };

const VERSION = '1.0.0';
const APP_ID = 3116;
const CLIENT_VERSION = 11436;
const LISTEN_CLIENT_VERSION = 10566;
const SIGN_SECRET = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
const GATEWAY_URL = 'https://gateway.kugou.com';
const VIP_URL = 'https://kugouvip.kugou.com';
const SOURCE_ID = 90137;
const AD_ID = 12307537187;
const AD_PLAY_MS = 30000;
const DEFAULT_USER_AGENT = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
const LISTEN_USER_AGENT = 'Android13-1070-10566-201-0-ReportPlaySongToServerProtocol-wifi';
const LISTEN_ALREADY_CODE = 130012;
const AD_EXHAUSTED_CODE = 30002;
const STORAGE_KEY = 'kugouRewardState';
const MAX_LOGS = 80;
const MAX_REQUEST_ATTEMPTS = 3;
const TASK_IDS = ['dailyClaim', 'listenReward', 'adReward', 'vipStatus'] as const;
type TaskId = typeof TASK_IDS[number];
type TaskStatus = 'pending' | 'running' | 'waiting' | 'success' | 'already' | 'exhausted' | 'failed' | 'cancelled';
type LogLevel = 'info' | 'warn' | 'success' | 'error';

const TASK_LABELS: Record<TaskId, string> = {
  dailyClaim: '每日奖励领取',
  listenReward: '听歌奖励',
  adReward: '广告奖励',
  vipStatus: 'VIP 状态',
};
const DONE_STATES = new Set<TaskStatus>(['success', 'already', 'exhausted']);

interface Settings {
  autoDailyClaim: boolean;
  autoAd: boolean;
  autoListenReward: boolean;
  manualMixsongId: string;
  adMaxTimes: number;
  adDelaySeconds: number;
  requestTimeoutSeconds: number;
}
interface TaskRecord {
  id: TaskId;
  status: TaskStatus;
  attempts: number;
  completed: number;
  total: number;
  progress: number | null;
  lastAttemptAt: number;
  completedAt: number;
  error: string;
  detail: string;
  expiry: string;
  trackId: string;
}
interface Ledger {
  date: string;
  lastRunAt: number;
  tasks: Record<TaskId, TaskRecord>;
}
interface LogEntry {
  at: number;
  level: LogLevel;
  message: string;
  task: string;
}
interface State {
  schemaVersion: number;
  settings: Settings;
  ledger: Ledger;
  logs: LogEntry[];
  diagnostics: { lastStartupAt: number; lastSuccessAt: number; lastError: string };
}
interface AuthInfo {
  revision: string;
  token: string;
  userid: string;
  dfid: string;
}
interface RunControl {
  cancelled: boolean;
  pending: Set<{ cancel(): void }>;
  waiters: Set<() => void>;
}
interface GatewayResult {
  kind: 'success' | 'already' | 'exhausted';
  errorCode: number;
  message: string;
  payload: Record<string, unknown>;
  expiry?: string;
  completed?: number;
  total?: number;
  attempted?: number;
}
interface GatewayRequest {
  baseUrl?: string;
  path: string;
  method?: string;
  params?: Record<string, string | number>;
  data?: Record<string, unknown>;
  headers?: Record<string, string>;
  alreadyCodes?: number[];
  exhaustedCodes?: number[];
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string => value === undefined || value === null ? '' : String(value);
const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
};
const padNumber = (value: number, width: number): string => {
  let result = String(value);
  while (result.length < width) result = '0' + result;
  return result;
};
const todayKey = (now = Date.now()): string => {
  const d = new Date(now);
  return d.getFullYear() + '-' + padNumber(d.getMonth() + 1, 2) + '-' + padNumber(d.getDate(), 2);
};
const validMixsongId = (value: unknown): string => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(Math.trunc(n)) : '';
};
const firstValidMixsongId = (...values: unknown[]): string => {
  for (const value of values) {
    const id = validMixsongId(value);
    if (id) return id;
  }
  return '';
};
const taskIsDone = (task: TaskRecord | undefined): boolean => Boolean(task && DONE_STATES.has(task.status));

function defaultSettings(value: unknown = {}): Settings {
  const stored = asRecord(value);
  const source = asRecord(stored.settings || stored);
  return {
    autoDailyClaim: source.autoDailyClaim !== false && source.autoDailyClaim !== 0,
    autoAd: Boolean(source.autoAd !== undefined ? source.autoAd : (source.autoOpenAd !== undefined ? source.autoOpenAd : true)),
    autoListenReward: source.autoListenReward !== false && source.autoListenReward !== 0,
    manualMixsongId: firstValidMixsongId(source.manualMixsongId, source.mixsongId),
    adMaxTimes: clampInt(source.adMaxTimes, 8, 1, 8),
    adDelaySeconds: clampInt(source.adDelaySeconds, 30, 5, 120),
    requestTimeoutSeconds: clampInt(source.requestTimeoutSeconds, 20, 5, 120),
  };
}
function createTaskRecord(id: TaskId, max = 0): TaskRecord {
  return {
    id, status: 'pending', attempts: 0, completed: 0, total: max,
    progress: max > 0 ? 0 : null, lastAttemptAt: 0, completedAt: 0,
    error: '', detail: '等待执行', expiry: '', trackId: '',
  };
}
function createEmptyLedger(date = todayKey(), settings = defaultSettings()): Ledger {
  return {
    date,
    lastRunAt: 0,
    tasks: {
      dailyClaim: createTaskRecord('dailyClaim'),
      listenReward: createTaskRecord('listenReward'),
      adReward: createTaskRecord('adReward', settings.adMaxTimes),
      vipStatus: createTaskRecord('vipStatus'),
    },
  };
}
function migrateState(value: unknown): State {
  const raw = asRecord(value);
  const settings = defaultSettings(raw);
  const date = todayKey();
  const base = createEmptyLedger(date, settings);
  const oldLedger = asRecord(raw.ledger);
  let ledger = base;
  if (oldLedger.date === date) {
    const oldTasks = asRecord(oldLedger.tasks);
    const tasks = { ...base.tasks };
    for (const id of TASK_IDS) {
      const old = asRecord(oldTasks[id]);
      if (Object.keys(old).length) {
        tasks[id] = {
          ...tasks[id],
          status: (text(old.status) as TaskStatus) || 'pending',
          attempts: clampInt(old.attempts, 0, 0, 1000000),
          completed: clampInt(old.completed, 0, 0, 1000000),
          total: clampInt(old.total, tasks[id].total, 0, 1000000),
          progress: old.progress === null || old.progress === undefined ? tasks[id].progress : Math.max(0, Math.min(1, Number(old.progress) || 0)),
          lastAttemptAt: Number(old.lastAttemptAt) || 0,
          completedAt: Number(old.completedAt) || 0,
          error: text(old.error),
          detail: text(old.detail) || '等待执行',
          expiry: text(old.expiry),
          trackId: validMixsongId(old.trackId),
        };
      }
    }
    ledger = { date, lastRunAt: Number(oldLedger.lastRunAt) || 0, tasks };
  }
  ledger.tasks.adReward.total = settings.adMaxTimes;
  ledger.tasks.adReward.completed = Math.min(ledger.tasks.adReward.completed, settings.adMaxTimes);
  if (ledger.tasks.adReward.status === 'success' && ledger.tasks.adReward.completed < settings.adMaxTimes) {
    ledger.tasks.adReward.status = 'pending';
  }
  const logs = Array.isArray(raw.logs) ? raw.logs.slice(-MAX_LOGS).map((entry): LogEntry => {
    if (typeof entry === 'string') return { at: 0, level: 'info', message: entry, task: '' };
    const item = asRecord(entry);
    return {
      at: Number(item.at) || 0,
      level: (text(item.level) as LogLevel) || 'info',
      message: text(item.message),
      task: text(item.task),
    };
  }).filter((entry) => entry.message) : [];
  const diagnostics = asRecord(raw.diagnostics);
  return {
    schemaVersion: 2,
    settings,
    ledger,
    logs,
    diagnostics: {
      lastStartupAt: Number(diagnostics.lastStartupAt) || 0,
      lastSuccessAt: Number(diagnostics.lastSuccessAt) || 0,
      lastError: text(diagnostics.lastError),
    },
  };
}
function serializeState(state: State): JsonValue {
  return JSON.parse(JSON.stringify(state)) as JsonValue;
}
class GatewayError extends Error {
  retryable: boolean;
  cancelled: boolean;
  code: string;
  constructor(message: string, retryable = false, code = '') {
    super(message);
    this.name = 'GatewayError';
    this.retryable = retryable;
    this.cancelled = false;
    this.code = code;
  }
}
function normalizeApiOutcome(payload: Record<string, unknown>, alreadyCodes: number[] = [], exhaustedCodes: number[] = []): GatewayResult {
  const errorCode = Number(payload.error_code);
  const message = text(payload.msg || payload.message || payload.error_msg || asRecord(payload.data).msg);
  if (alreadyCodes.includes(errorCode)) return { kind: 'already', errorCode, message: message || '今日已领取', payload };
  if (exhaustedCodes.includes(errorCode)) return { kind: 'exhausted', errorCode, message: message || '今日次数已用尽', payload };
  if (String(payload.status) === '0' || (payload.error_code !== undefined && errorCode !== 0)) {
    throw new GatewayError(message || '接口返回状态码 ' + text(payload.status || errorCode), false, String(errorCode));
  }
  return { kind: 'success', errorCode: Number.isFinite(errorCode) ? errorCode : 0, message: message || '接口已返回成功', payload };
}
function formatExpire(value: unknown): string {
  if (value === undefined || value === null || value === '') return '未返回到期时间';
  const n = Number(value);
  const date = Number.isFinite(n) ? new Date(n < 100000000000 ? n * 1000 : n) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}
function findNestedValue(value: unknown, keys: string[], depth = 0): unknown {
  const source = asRecord(value);
  if (depth > 5) return undefined;
  for (const key of keys) if (source[key] !== undefined && source[key] !== null && source[key] !== '') return source[key];
  for (const key of Object.keys(source)) {
    const found = findNestedValue(source[key], keys, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}
function normalizeTrack(snapshot: unknown): { id: string; title: string; artist: string } {
  const root = asRecord(snapshot);
  const track = asRecord(root.track || root.song || root.currentTrack || root);
  const data = asRecord(track.data);
  const id = firstValidMixsongId(
    track.songId, data.mixSongId, data.mixsongid, data.mix_song_id,
    data.album_audio_id, data.albumAudioId, track.id,
  );
  return {
    id,
    title: text(track.title || track.name || data.songName || data.songname),
    artist: text(track.artist || data.singerName || data.singername || data.author),
  };
}
function trackEventKey(trackId: string, sequence: string, date = todayKey()): string {
  return trackId && sequence ? date + ':' + sequence + ':' + trackId : '';
}
function parseAuth(snapshot: unknown): AuthInfo {
  const root = asRecord(snapshot);
  const values: Record<string, string> = {};
  text(root.Authorization).split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index > 0) values[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  });
  return {
    revision: text(root.revision),
    token: values.token || '',
    userid: values.userid || '',
    dfid: values.dfid || '-',
  };
}
function utf8Bytes(value: string): number[] {
  const encoded = encodeURIComponent(value);
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(encoded.charCodeAt(i));
  }
  return bytes;
}
function md5(value: string): string {
  const input = utf8Bytes(value);
  const count = (((input.length + 8) >> 6) + 1) * 16;
  const words = new Uint32Array(count);
  for (let i = 0; i < input.length; i += 1) words[i >> 2] |= input[i] << ((i & 3) * 8);
  words[input.length >> 2] |= 0x80 << ((input.length & 3) * 8);
  const bitLength = input.length * 8;
  words[count - 2] = bitLength >>> 0;
  words[count - 1] = Math.floor(bitLength / 0x100000000) >>> 0;
  const shifts = [
    7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21,
  ];
  const constants: number[] = [];
  for (let i = 0; i < 64; i += 1) constants[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const rotate = (n: number, s: number): number => (n << s) | (n >>> (32 - s));
  for (let offset = 0; offset < words.length; offset += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const next = (a + f + constants[i] + words[offset + g]) >>> 0;
      a = d; d = c; c = b; b = (b + rotate(next, shifts[i])) >>> 0;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const hex = (n: number): string => {
    let result = '';
    for (let i = 0; i < 4; i += 1) {
      const byte = (n >>> (i * 8)) & 255;
      result += byte < 16 ? '0' + byte.toString(16) : byte.toString(16);
    }
    return result;
  };
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}
function stringifyParam(value: unknown): string {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
}
function queryString(params: Record<string, unknown>): string {
  return Object.keys(params).map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(stringifyParam(params[key]))).join('&');
}
function signature(params: Record<string, unknown>, body: string): string {
  const canonical = Object.keys(params).sort().map((key) => key + '=' + stringifyParam(params[key])).join('');
  return md5(SIGN_SECRET + canonical + (body || '') + SIGN_SECRET);
}

function cancelledError(): GatewayError {
  const error = new GatewayError('任务已停止');
  error.cancelled = true;
  return error;
}

class KugouGateway {
  private runtime: PluginRuntime;
  constructor(runtime: PluginRuntime) { this.runtime = runtime; }

  async request(request: GatewayRequest, control: RunControl): Promise<GatewayResult> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
      if (control.cancelled) throw cancelledError();
      const auth = await this.runtime.getAuth(control);
      const clienttime = Math.floor(Date.now() / 1000);
      const dfid = auth.dfid || '-';
      const baseMid = md5(dfid);
      const mid = baseMid + baseMid.slice(0, 7);
      const uuid = md5(dfid + mid);
      const params: Record<string, unknown> = {
        dfid, mid, uuid, appid: APP_ID, clientver: CLIENT_VERSION,
        userid: auth.userid, clienttime,
        ...(request.params || {}),
      };
      if (auth.token) params.token = auth.token;
      const body = request.data === undefined ? '' : JSON.stringify(request.data);
      params.signature = signature(params, body);
      const url = (request.baseUrl || GATEWAY_URL) + request.path + '?' + queryString(params);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': DEFAULT_USER_AGENT,
        dfid,
        mid,
        clienttime: String(clienttime),
        ...(request.data === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' }),
        ...(request.headers || {}),
      };
      let operation: EchoPluginOperation<NetworkResponse> | null = null;
      try {
        operation = this.runtime.context.net.request({
          url,
          method: request.method || 'GET',
          headers,
          ...(request.data === undefined ? {} : { body }),
          responseType: 'json',
          timeoutMs: this.runtime.state.settings.requestTimeoutSeconds * 1000,
          maxResponseBytes: 2 * 1024 * 1024,
        });
        control.pending.add(operation);
        const response = await awaitOperation(operation);
        if (control.cancelled) throw cancelledError();
        if (response.status >= 500) throw new GatewayError('酷狗接口暂时不可用（HTTP ' + response.status + '）', true, 'HTTP_' + response.status);
        if (response.status >= 400) throw new GatewayError('酷狗接口拒绝请求（HTTP ' + response.status + '）', false, 'HTTP_' + response.status);
        const payload = asRecord(response.data);
        return normalizeApiOutcome(payload, request.alreadyCodes, request.exhaustedCodes);
      } catch (error) {
        if (control.cancelled || (error as GatewayError)?.cancelled) throw cancelledError();
        const candidate = error instanceof GatewayError
          ? error
          : new GatewayError(text((error as Error)?.message) || '网络请求失败', true, text((error as { code?: string })?.code));
        lastError = candidate;
        if (!candidate.retryable || attempt === MAX_REQUEST_ATTEMPTS) throw candidate;
        await this.runtime.log('warn', '网络请求失败，' + attempt + '/' + MAX_REQUEST_ATTEMPTS + ' 次；准备重试：' + candidate.message, text(request.path));
        if (!(await this.runtime.delay(attempt * 1000, control))) throw cancelledError();
      } finally {
        if (operation) control.pending.delete(operation);
      }
    }
    throw lastError instanceof Error ? lastError : new GatewayError('酷狗接口请求失败');
  }

  dailyClaim(control: RunControl): Promise<GatewayResult> {
    return this.request({
      path: '/youth/v1/recharge/receive_vip_listen_song',
      method: 'POST',
      params: { source_id: SOURCE_ID },
      alreadyCodes: [LISTEN_ALREADY_CODE],
    }, control);
  }
  listenReport(mixsongid: string, control: RunControl): Promise<GatewayResult> {
    return this.request({
      path: '/youth/v2/report/listen_song',
      method: 'POST',
      params: { clientver: LISTEN_CLIENT_VERSION },
      data: { mixsongid: Number(mixsongid) },
      headers: { 'User-Agent': LISTEN_USER_AGENT },
      alreadyCodes: [LISTEN_ALREADY_CODE],
    }, control);
  }
  adReport(control: RunControl): Promise<GatewayResult> {
    const now = Date.now();
    return this.request({
      path: '/youth/v1/ad/play_report',
      method: 'POST',
      data: { ad_id: AD_ID, play_end: now, play_start: now - AD_PLAY_MS },
      exhaustedCodes: [AD_EXHAUSTED_CODE],
    }, control);
  }
  async vipStatus(control: RunControl): Promise<GatewayResult> {
    const result = await this.request({
      baseUrl: VIP_URL,
      path: '/v1/get_union_vip',
      params: { busi_type: 'concept' },
    }, control);
    const payload = result.payload;
    const first = Array.isArray(asRecord(payload.data).busi_vip) ? (asRecord(payload.data).busi_vip as unknown[])[0] : undefined;
    const value = asRecord(first).vip_end_time || findNestedValue(payload, ['vip_end_time', 'end_time', 'expire_time', 'vipEndTime']);
    return { ...result, expiry: formatExpire(value) };
  }
}

const createControl = (): RunControl => ({ cancelled: false, pending: new Set(), waiters: new Set() });

class PluginRuntime {
  readonly context: EchoPluginContext;
  state: State;
  statusText = '正在初始化…';
  authState = { status: 'unknown', message: '尚未检查登录状态' };
  private authCache: AuthInfo | null = null;
  private currentAccountId = '';
  private currentTrack = { id: '', title: '', artist: '' };
  private trackSequence = 0;
  private handledTrackEvents = new Set<string>();
  private running = new Map<TaskId, RunControl>();
  private saveChain: Promise<void> = Promise.resolve();
  private registrations: EchoPluginRegistration[] = [];
  private startupTimer: EchoPluginRegistration | null = null;
  private timerSequence = 0;
  private disposed = false;
  private accountChangedHandler: () => void;
  private sessionInvalidatedHandler: () => void;
  private playerTrackRegistration: EchoPluginRegistration | null = null;
  private playerEndedRegistration: EchoPluginRegistration | null = null;
  private gateway: KugouGateway;

  constructor(context: EchoPluginContext) {
    this.context = context;
    this.state = migrateState({});
    this.gateway = new KugouGateway(this);
    this.accountChangedHandler = () => this.onAccountChanged();
    this.sessionInvalidatedHandler = () => this.onAccountChanged();
  }

  async start(): Promise<void> {
    const stored = await awaitOperation(this.context.io.readValue(STORAGE_KEY));
    if (!this.context.active) return;
    this.state = migrateState(stored);
    this.currentAccountId = text(this.context.kugou.account.userId);
    this.currentTrack = normalizeTrack(this.context.player.snapshot);
    this.registerCommands();
    const settings = this.context.ui.registerSettings('Settings.qml');
    if (!settings) throw new Error('无法注册酷狗奖励助手设置页面');
    this.registrations.push(settings);
    this.playerTrackRegistration = this.context.player.on(
      'kugou-reward-track',
      'trackchange',
      (snapshot) => this.onTrackChange(snapshot),
      true,
    );
    this.playerEndedRegistration = this.context.player.on(
      'kugou-reward-ended',
      'ended',
      (snapshot) => this.onTrackEnded(snapshot),
    );
    if (this.playerTrackRegistration) this.registrations.push(this.playerTrackRegistration);
    if (this.playerEndedRegistration) this.registrations.push(this.playerEndedRegistration);
    this.context.kugou.accountChanged.connect(this.accountChangedHandler);
    this.context.sessionInvalidated.connect(this.sessionInvalidatedHandler);
    this.publish();
    await this.log('info', '酷狗奖励助手 ' + VERSION + ' 已启动；授权后即可执行任务');
    this.scheduleStartup(600);
  }

  private registerCommands(): void {
    const add = (id: string, callback: (args: Record<string, JsonValue>) => JsonValue | void | Promise<JsonValue | void>) => {
      const registration = this.context.registerCommand(id, callback);
      if (registration) this.registrations.push(registration);
      else throw new Error('无法注册插件命令：' + id);
    };
    add('state.refresh', () => { this.publish(); return this.snapshot() as unknown as JsonValue; });
    add('settings.patch', (args) => this.updateSettings(args));
    add('task.run', async (args) => {
      const id = text(args.id) as TaskId;
      if (!TASK_IDS.includes(id)) throw new Error('未知任务');
      const trackId = firstValidMixsongId(args.trackId, this.state.settings.manualMixsongId, this.currentTrack.id);
      const result = await this.runTask(id, { trackId }, { force: args.force === true });
      return result as unknown as JsonValue;
    });
    add('task.runMissing', async () => (await this.runMissing()) as unknown as JsonValue);
    add('task.cancelAll', () => ({ cancelled: this.cancelAll() }));
  }

  private updateSettings(args: Record<string, JsonValue>): JsonValue {
    const settings = this.state.settings;
    if (typeof args.autoDailyClaim === 'boolean') settings.autoDailyClaim = args.autoDailyClaim;
    if (typeof args.autoAd === 'boolean') settings.autoAd = args.autoAd;
    if (typeof args.autoListenReward === 'boolean') settings.autoListenReward = args.autoListenReward;
    if (args.manualMixsongId !== undefined) settings.manualMixsongId = validMixsongId(args.manualMixsongId);
    if (args.adMaxTimes !== undefined) {
      settings.adMaxTimes = clampInt(args.adMaxTimes, 8, 1, 8);
      const task = this.state.ledger.tasks.adReward;
      task.total = settings.adMaxTimes;
      task.completed = Math.min(task.completed, settings.adMaxTimes);
      if (task.completed >= settings.adMaxTimes) task.status = 'success';
      else if (task.status === 'success') task.status = 'pending';
    }
    if (args.adDelaySeconds !== undefined) settings.adDelaySeconds = clampInt(args.adDelaySeconds, 30, 5, 120);
    if (args.requestTimeoutSeconds !== undefined) settings.requestTimeoutSeconds = clampInt(args.requestTimeoutSeconds, 20, 5, 120);
    this.publish();
    void this.saveState();
    return { ...settings } as unknown as JsonValue;
  }

  private scheduleStartup(delayMs: number): void {
    this.startupTimer?.dispose();
    this.startupTimer = this.context.setTimer('kugou-reward-startup', delayMs, false, () => {
      this.startupTimer?.dispose();
      this.startupTimer = null;
      void this.runStartup();
    });
  }

  private async runStartup(): Promise<void> {
    if (this.disposed || (!this.state.settings.autoDailyClaim && !this.state.settings.autoAd)) return;
    const pendingDaily = this.state.settings.autoDailyClaim && !taskIsDone(this.state.ledger.tasks.dailyClaim);
    const pendingAd = this.state.settings.autoAd && !taskIsDone(this.state.ledger.tasks.adReward);
    if (!pendingDaily && !pendingAd) return;
    this.setStatus('正在检查今日未完成任务…');
    try {
      await this.getAuth();
      this.state.diagnostics.lastStartupAt = Date.now();
      await this.saveState();
      const results = await this.runMissing();
      const failed = results.filter((result) => result.kind === 'failure').length;
      this.setStatus(failed ? '部分任务失败，可重试' : '今日自动任务检查完成');
      await this.log(failed ? 'warn' : 'info', '启动任务检查完成：' + results.length + ' 项已处理');
    } catch (error) {
      this.setStatus(text((error as Error)?.message) || '请登录酷狗并授权后重试');
      await this.log('warn', '自动任务暂未执行：' + this.statusText);
    }
  }

  async getAuth(control?: RunControl): Promise<AuthInfo> {
    const account = this.context.kugou.account;
    if (!account.loggedIn) {
      this.authState = { status: 'missing', message: '请先在 EchoMusicNext 登录酷狗账号' };
      this.publish();
      throw new GatewayError(this.authState.message, false, 'AUTH_REQUIRED');
    }
    if (this.authCache && this.authCache.revision === account.revision) return this.authCache;
    const operation = this.context.kugou.authSnapshot();
    if (control) {
      if (control.cancelled) { operation.cancel(); throw cancelledError(); }
      control.pending.add(operation);
    }
    try {
      const snapshot = await awaitOperation(operation);
      if (!this.context.active || this.disposed || control?.cancelled) throw cancelledError();
      if (snapshot.revision !== this.context.kugou.account.revision) throw new GatewayError('账号状态已变化，请重新执行任务', true, 'ACCOUNT_CHANGED');
      const auth = parseAuth(snapshot);
      if (!auth.token || !auth.userid) throw new GatewayError('授权快照缺少酷狗登录凭证，请重新登录', false, 'AUTH_REQUIRED');
      this.authCache = auth;
      this.authState = { status: 'ready', message: '已授权当前酷狗账号（凭证仅保留在内存）' };
      this.publish();
      return auth;
    } finally {
      if (control) control.pending.delete(operation);
    }
  }

  private onAccountChanged(): void {
    if (this.disposed) return;
    const nextId = text(this.context.kugou.account.userId);
    const changedUser = nextId !== this.currentAccountId;
    this.currentAccountId = nextId;
    this.authCache = null;
    this.cancelAll();
    if (changedUser) this.state.ledger = createEmptyLedger(todayKey(), this.state.settings);
    this.authState = {
      status: this.context.kugou.account.loggedIn ? 'unknown' : 'missing',
      message: this.context.kugou.account.loggedIn ? '账号已切换，需要重新获取授权' : '当前未登录酷狗',
    };
    this.setStatus(changedUser ? '账号已切换，已重置新账号的今日任务记录' : '账号会话已更新');
    void this.log('info', changedUser ? '检测到账号切换，已清空旧账号的当日任务状态' : '酷狗账号会话已更新');
    if (this.context.kugou.account.loggedIn) this.scheduleStartup(1200);
  }

  private onTrackChange(snapshot: PlaybackSnapshot): void {
    this.currentTrack = normalizeTrack(snapshot);
    this.trackSequence += 1;
    if (this.currentTrack.id) {
      void this.log('info', '当前歌曲：' + (this.currentTrack.title || '未命名歌曲') +
        (this.currentTrack.artist ? ' · ' + this.currentTrack.artist : '') + '（' + this.currentTrack.id + '）', 'listenReward');
    }
    this.publish();
  }

  private onTrackEnded(snapshot: PlaybackSnapshot): void {
    if (!this.state.settings.autoListenReward || this.disposed) return;
    const track = normalizeTrack(snapshot);
    const id = this.state.settings.manualMixsongId || track.id || this.currentTrack.id;
    if (!id) {
      void this.log('warn', '歌曲已结束，但没有可信 MixSongID；请在高级设置中手动填写', 'listenReward');
      return;
    }
    const sequence = text(snapshot.clock.trackSeq || snapshot.clock.generation || this.trackSequence);
    const key = trackEventKey(id, sequence);
    if (key && this.handledTrackEvents.has(key)) return;
    if (key) {
      this.handledTrackEvents.add(key);
      if (this.handledTrackEvents.size > 50) this.handledTrackEvents.clear();
    }
    if (taskIsDone(this.state.ledger.tasks.listenReward)) {
      void this.log('info', '今日听歌奖励已处理，跳过重复上报', 'listenReward');
      return;
    }
    void this.log('info', '检测到歌曲自然结束，准备上报听歌奖励（' + id + '）', 'listenReward');
    void this.runTask('listenReward', { trackId: id }, {});
  }

  private async runTask(id: TaskId, input: { trackId?: string }, options: { force?: boolean }): Promise<Record<string, unknown>> {
    if (this.running.has(id)) return { kind: 'running', taskId: id };
    const task = this.state.ledger.tasks[id];
    if (!options.force && taskIsDone(task) && id !== 'vipStatus') return { kind: task.status, taskId: id, skipped: true };
    this.setStatus(TASK_LABELS[id] + '：准备执行…');
    const control = createControl();
    this.running.set(id, control);
    this.updateTask(id, {
      status: 'running',
      attempts: task.attempts + 1,
      lastAttemptAt: Date.now(),
      error: '',
      detail: '正在执行',
    });
    this.state.ledger.lastRunAt = Date.now();
    await this.saveState();
    try {
      let result: GatewayResult;
      if (id === 'dailyClaim') result = await this.gateway.dailyClaim(control);
      else if (id === 'listenReward') {
        const trackId = firstValidMixsongId(input.trackId, this.state.settings.manualMixsongId, this.currentTrack.id);
        if (!trackId) throw new GatewayError('没有识别到当前歌曲，请播放一首歌或在高级设置中指定 MixSongID');
        this.updateTask(id, { trackId, detail: '上报歌曲 ' + trackId });
        result = await this.gateway.listenReport(trackId, control);
      } else if (id === 'adReward') result = await this.runAds(control);
      else result = await this.gateway.vipStatus(control);
      this.applyResult(id, result, input);
      const message = result.kind === 'already'
        ? TASK_LABELS[id] + '：今日已完成'
        : result.kind === 'exhausted'
          ? TASK_LABELS[id] + '：今日次数已用尽'
          : TASK_LABELS[id] + '：执行成功';
      await this.log('success', message, id);
      this.notify('success', message);
      return { ...result, taskId: id };
    } catch (error) {
      const cancelled = Boolean((error as GatewayError)?.cancelled || control.cancelled);
      const message = cancelled ? '任务已停止' : (text((error as Error)?.message) || '任务失败');
      this.updateTask(id, {
        status: cancelled ? 'cancelled' : 'failed',
        error: cancelled ? '' : message,
        detail: cancelled ? '已停止，可继续执行' : '失败，可重试',
      });
      this.state.diagnostics.lastError = cancelled ? '' : message;
      await this.log(cancelled ? 'info' : 'error', TASK_LABELS[id] + '：' + message, id);
      if (!cancelled) this.notify('danger', message);
      return { kind: cancelled ? 'cancelled' : 'failure', taskId: id, error: message };
    } finally {
      if (this.running.get(id) === control) this.running.delete(id);
      this.publish();
      await this.saveState();
    }
  }

  private async runAds(control: RunControl): Promise<GatewayResult> {
    const task = this.state.ledger.tasks.adReward;
    const total = clampInt(this.state.settings.adMaxTimes, 8, 1, 8);
    const delaySeconds = clampInt(this.state.settings.adDelaySeconds, 30, 5, 120);
    let completed = Math.min(task.completed, total);
    if (completed >= total) return { kind: 'success', errorCode: 0, message: '已达到设置次数', payload: {}, completed, total };
    for (let index = completed + 1; index <= total; index += 1) {
      if (control.cancelled) throw cancelledError();
      this.updateTask('adReward', {
        status: 'running', total, completed, progress: completed / total,
        detail: '正在提交第 ' + index + '/' + total + ' 次广告奖励',
      });
      const result = await this.gateway.adReport(control);
      if (result.kind === 'exhausted') {
        this.updateTask('adReward', {
          status: 'exhausted', total, completed, progress: completed / total, detail: '今日次数已用尽',
        });
        return { ...result, completed, total, attempted: index };
      }
      completed += 1;
      this.updateTask('adReward', {
        status: 'running', total, completed, progress: completed / total,
        detail: completed + '/' + total + ' 次已完成',
      });
      if (index < total) {
        this.updateTask('adReward', {
          status: 'waiting', detail: completed + '/' + total + ' 次 · 等待 ' + delaySeconds + ' 秒',
        });
        if (!(await this.delay(delaySeconds * 1000, control))) throw cancelledError();
      }
    }
    return { kind: 'success', errorCode: 0, message: '广告奖励执行完成', payload: {}, completed, total, attempted: total };
  }

  private applyResult(id: TaskId, result: GatewayResult, input: { trackId?: string }): void {
    const status: TaskStatus = result.kind === 'already' ? 'already' : result.kind === 'exhausted' ? 'exhausted' : 'success';
    const patch: Partial<TaskRecord> = {
      status, completedAt: Date.now(), error: '',
      detail: result.kind === 'already' ? '今日已领取' : result.kind === 'exhausted' ? '今日次数已用尽' : '已完成',
    };
    if (id === 'adReward') {
      const total = result.total || this.state.settings.adMaxTimes;
      patch.total = total;
      patch.completed = result.completed === undefined ? total : result.completed;
      patch.progress = total ? patch.completed / total : 1;
      patch.detail = patch.completed + '/' + total + ' 次';
    }
    if (id === 'listenReward') patch.trackId = validMixsongId(input.trackId || this.state.settings.manualMixsongId || this.currentTrack.id);
    if (id === 'vipStatus') patch.expiry = result.expiry || '未返回到期时间';
    this.updateTask(id, patch, false);
    this.state.diagnostics.lastSuccessAt = Date.now();
  }

  private async runMissing(): Promise<Record<string, unknown>[]> {
    const results: Record<string, unknown>[] = [];
    if (this.state.settings.autoDailyClaim && !taskIsDone(this.state.ledger.tasks.dailyClaim)) {
      results.push(await this.runTask('dailyClaim', {}, {}));
    }
    if (this.state.settings.autoAd && !taskIsDone(this.state.ledger.tasks.adReward)) {
      results.push(await this.runTask('adReward', {}, {}));
    }
    return results;
  }

  cancelAll(): number {
    let count = 0;
    for (const control of this.running.values()) {
      control.cancelled = true;
      control.pending.forEach((operation) => operation.cancel());
      control.waiters.forEach((cancel) => cancel());
      count += 1;
    }
    this.publish();
    return count;
  }

  delay(milliseconds: number, control: RunControl): Promise<boolean> {
    if (control.cancelled || this.disposed) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      let registration: EchoPluginRegistration | null = null;
      let cancel: () => void = () => undefined;
      const finish = (completed: boolean) => {
        if (settled) return;
        settled = true;
        registration?.dispose();
        control.waiters.delete(cancel);
        resolve(completed);
      };
      cancel = () => finish(false);
      control.waiters.add(cancel);
      this.timerSequence += 1;
      registration = this.context.setTimer('kugou-reward-wait-' + this.timerSequence, milliseconds, false, () => finish(true));
      if (!registration) finish(false);
    });
  }

  private updateTask(id: TaskId, patch: Partial<TaskRecord>, persist = true): void {
    Object.assign(this.state.ledger.tasks[id], patch);
    this.publish();
    if (persist) void this.saveState();
  }

  async log(level: LogLevel, message: string, task = ''): Promise<void> {
    if (!this.state) return;
    this.state.logs.push({ at: Date.now(), level, message: String(message), task });
    while (this.state.logs.length > MAX_LOGS) this.state.logs.shift();
    this.publish();
    await this.saveState();
  }

  private notify(level: 'info' | 'success' | 'danger', message: string): void {
    try {
      const op = level === 'danger' ? this.context.toast.danger(message) : this.context.toast[level](message);
      void awaitOperation(op).catch(() => undefined);
    } catch { /* Toast 不应影响任务结果 */ }
  }

  private saveState(): Promise<void> {
    if (!this.state || !this.context.active) return Promise.resolve();
    const payload = serializeState(this.state);
    const next = this.saveChain.catch(() => undefined).then(() =>
      awaitOperation(this.context.io.writeValue(STORAGE_KEY, payload)),
    );
    this.saveChain = next.catch(() => undefined);
    return next;
  }

  private setStatus(value: string): void {
    this.statusText = value;
    this.publish();
  }

  private publish(): void {
    if (!this.context.active || this.disposed) return;
    const settings = { ...this.state.settings };
    const tasks = TASK_IDS.map((id) => {
      const task = this.state.ledger.tasks[id];
      const enabled = id === 'dailyClaim' ? settings.autoDailyClaim
        : id === 'adReward' ? settings.autoAd
          : id === 'listenReward' ? settings.autoListenReward : true;
      const statusText = task.status === 'success' ? '已完成'
        : task.status === 'already' ? '今日已领取'
          : task.status === 'exhausted' ? '今日次数已用尽'
            : task.status === 'running' ? '执行中'
              : task.status === 'waiting' ? '等待下一次'
                : task.status === 'failed' ? '待重试'
                  : task.status === 'cancelled' ? '已停止'
                    : enabled ? '待执行' : '已关闭';
      let detail = enabled ? task.detail : '自动任务已关闭';
      if (id === 'adReward') detail = task.completed + '/' + (task.total || settings.adMaxTimes) + ' 次';
      if (id === 'adReward' && (task.status === 'running' || task.status === 'waiting')) {
        detail = task.completed + '/' + (task.total || settings.adMaxTimes) + ' 次 · 间隔 ' + settings.adDelaySeconds + ' 秒';
      }
      if (task.status === 'failed' && task.error) detail = task.error;
      if (id === 'vipStatus' && task.expiry) detail = '有效至 ' + task.expiry;
      if (id === 'listenReward' && task.trackId) detail = task.trackId + (task.detail ? ' · ' + task.detail : '');
      return {
        id, label: TASK_LABELS[id], enabled, status: enabled ? task.status : 'disabled',
        statusText: enabled ? statusText : '已关闭', detail,
        progress: task.progress, completed: task.completed, total: task.total,
        expiry: task.expiry, trackId: task.trackId, error: task.error,
      };
    });
    const countable = tasks.filter((task) => task.enabled && task.id !== 'vipStatus');
    const running = Array.from(this.running.keys());
    const logs = this.state.logs.slice(-MAX_LOGS).map((entry) => ({
      at: entry.at, level: entry.level, message: entry.message, task: entry.task,
    }));
    this.context.ui.setState({
      schemaVersion: this.state.schemaVersion,
      statusText: this.statusText,
      settings,
      date: this.state.ledger.date,
      dashboard: {
        completed: countable.filter((task) => DONE_STATES.has(task.status as TaskStatus)).length,
        total: countable.length,
      },
      tasks,
      currentTrack: { ...this.currentTrack },
      running,
      auth: { ...this.authState },
      logs,
    } as unknown as Record<string, JsonValue>);
  }

  private snapshot(): Record<string, unknown> {
    return {
      statusText: this.statusText,
      settings: { ...this.state.settings },
      date: this.state.ledger.date,
      tasks: TASK_IDS.map((id) => ({ ...this.state.ledger.tasks[id] })),
      currentTrack: { ...this.currentTrack },
      running: Array.from(this.running.keys()),
      auth: { ...this.authState },
      logs: this.state.logs.slice(-MAX_LOGS),
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.startupTimer?.dispose();
    this.startupTimer = null;
    this.cancelAll();
    this.playerTrackRegistration?.dispose();
    this.playerEndedRegistration?.dispose();
    this.context.kugou.accountChanged.disconnect(this.accountChangedHandler);
    this.context.sessionInvalidated.disconnect(this.sessionInvalidatedHandler);
    this.registrations.splice(0).reverse().forEach((registration) => registration.dispose());
    await this.saveChain.catch(() => undefined);
  }
}

const instances = new Set<PluginRuntime>();
export async function activate(context: EchoPluginContext): Promise<void> {
  const runtime = new PluginRuntime(context);
  instances.add(runtime);
  context.onDispose(() => {
    void runtime.dispose().then(() => instances.delete(runtime), () => instances.delete(runtime));
  });
  try {
    await runtime.start();
  } catch (error) {
    await runtime.dispose();
    instances.delete(runtime);
    throw error;
  }
}
export async function deactivate(): Promise<void> {
  await Promise.all(Array.from(instances).map((instance) => instance.dispose()));
  instances.clear();
}
export {
  md5,
  signature,
  migrateState,
  normalizeTrack,
  normalizeApiOutcome,
  trackEventKey,
};
export default activate;
