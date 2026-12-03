/**
 * Rich WebUntis integration for OneHome:
 * - Full timetable sync across configurable past & future weeks (default: 6w back, 3w ahead)
 * - Persistent rolling history cache (data/webuntis-cache.json) so previous days are NEVER deleted
 * - Structured fetching for Homeworks, Exams/Klassenarbeiten, Teacher Messages (with date-ref extraction),
 *   Student Absences / Tardiness (Verspätungen), and Classbook entries (Klassenbucheinträge)
 * - Fault-tolerant per-endpoint handling (403/404 on optional endpoints never break the sync)
 * - Combined RFC 5545 .ics export (inspired by WebUntisKalenderExport)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CalendarEvent,
  CalendarSource,
  WebUntisAbsenceItem,
  WebUntisClassbookEntry,
  WebUntisClassServiceItem,
  WebUntisEndpointStatus,
  WebUntisExamItem,
  WebUntisExemptionItem,
  WebUntisHolidayItem,
  WebUntisHomeworkItem,
  WebUntisMessageItem,
  WebUntisNewsItem,
  WebUntisSourceExtras,
} from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CACHE_FILE = path.join(DATA_DIR, 'webuntis-cache.json');
const MAX_HISTORY_DAYS = 365; // Full school-year retention in local cache
const DEFAULT_WEEKS_BACK = 6;
const DEFAULT_WEEKS_AHEAD = 3;

const COLOR_CANCELLED = '#f43f5e'; // Rose/Red
const COLOR_EXAM = '#a855f7';      // Violet/Fuchsia
const COLOR_SUBST = '#f59e0b';     // Amber/Orange

interface UntisNameItem {
  id?: number;
  name?: string;
  longname?: string;
  orgid?: number;
  orgname?: string;
}

interface UntisPeriod {
  id: number;
  date: number;
  startTime: number;
  endTime: number;
  code?: 'cancelled' | 'irregular' | string;
  activityType?: string;
  substText?: string;
  lstext?: string;
  info?: string;
  kl?: UntisNameItem[];
  te?: UntisNameItem[];
  su?: UntisNameItem[];
  ro?: UntisNameItem[];
  sg?: string;
  exam?: unknown;
}

interface CookieJar {
  cookies: Map<string, string>;
  tenantId?: string;
}

interface CachedSourceRecord {
  events: CalendarEvent[];
  extras: WebUntisSourceExtras;
}

type WebUntisCacheFile = Record<string, CachedSourceRecord>;

// ─── Date & Formatting Helpers ──────────────────────────────────────────────

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatUntisDateNum(d: Date): number {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`);
}

function untisNumToDateStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && val >= 19000101 && val <= 29991231) {
    const s = String(Math.trunc(val));
    if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{8}$/.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
    }
    const iso = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
  }
  return null;
}

function untisNumToTimeStr(val: unknown): string | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  if (typeof val === 'string' && /^\d{1,2}:\d{2}/.test(val.trim())) {
    const [h, m] = val.trim().split(':');
    return `${h.padStart(2, '0')}:${m.slice(0, 2)}`;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const s = String(Math.trunc(num)).padStart(4, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
}

function dateStrAndTimeToIso(dateStr: string, timeStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0).toISOString();
}

function untisDateTimeToIso(dateNum: number, timeNum: number): string {
  const ds = String(dateNum);
  const ts = String(timeNum).padStart(4, '0');
  const y = Number(ds.slice(0, 4));
  const m = Number(ds.slice(4, 6)) - 1;
  const d = Number(ds.slice(6, 8));
  const hh = Number(ts.slice(0, 2));
  const mm = Number(ts.slice(2, 4));
  return new Date(y, m, d, hh, mm, 0).toISOString();
}

function mondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay(); // 0 = Sun, 1 = Mon
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function addDaysLocal(d: Date, days: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function stripHtml(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extract German date references (e.g. "12.12.", "05.03.2026", "5.3.26") mentioned inside
 * a teacher message subject or body so the message also surfaces in that target week.
 */
function extractTargetDates(text: string, fallbackYear: number): string[] {
  const found = new Set<string>();
  const re = /\b(\d{1,2})\.(\d{1,2})\.(?:(\d{2,4}))?\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    let year = match[3] ? Number(match[3]) : fallbackYear;
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const candidate = new Date(year, month - 1, day);
    if (
      candidate.getFullYear() === year &&
      candidate.getMonth() === month - 1 &&
      candidate.getDate() === day
    ) {
      found.add(toDateStr(candidate));
    }
  }
  return Array.from(found).sort();
}

function extractNames(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const val =
        (typeof obj.longname === 'string' && obj.longname.trim()) ||
        (typeof obj.longName === 'string' && obj.longName.trim()) ||
        (typeof obj.name === 'string' && obj.name.trim()) ||
        (typeof obj.displayName === 'string' && obj.displayName.trim()) ||
        '';
      if (val) out.push(val);
    }
  }
  return Array.from(new Set(out));
}

function formatNameWithOrig(items?: UntisNameItem[], preferLong = true): { current?: string; original?: string } {
  if (!items || items.length === 0) return {};
  const curr: string[] = [];
  const orig: string[] = [];
  for (const it of items) {
    const name = (preferLong ? it.longname || it.name : it.name || it.longname)?.trim();
    if (name) curr.push(name);
    if (it.orgname && it.orgname.trim() && it.orgname.trim() !== it.name?.trim()) {
      orig.push(it.orgname.trim());
    }
  }
  return {
    current: curr.length > 0 ? Array.from(new Set(curr)).join(', ') : undefined,
    original: orig.length > 0 ? Array.from(new Set(orig)).join(', ') : undefined,
  };
}

// ─── Cookie Jar & RPC / REST Transport ──────────────────────────────────────

function createCookieJar(): CookieJar {
  return { cookies: new Map<string, string>() };
}

function absorbCookies(jar: CookieJar, res: Response): void {
  const headerList =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];
  for (const raw of headerList) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (!val) continue;
    jar.cookies.set(key, val);
    if (key.toLowerCase() === 'tenant-id') {
      jar.tenantId = val;
    }
  }
}

function cookieHeader(jar: CookieJar): string {
  return Array.from(jar.cookies.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function untisRpc<T>(
  endpoint: string,
  method: string,
  params: Record<string, unknown>,
  jar: CookieJar
): Promise<{ result?: T; error?: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'OneHome/2.0',
  };
  const cookie = cookieHeader(jar);
  if (cookie) headers['Cookie'] = cookie;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: `oh-${Date.now()}`,
        method,
        params,
        jsonrpc: '2.0',
      }),
      signal: controller.signal,
    });
    absorbCookies(jar, res);
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) {
      return { error: json.error.message || 'WebUntis RPC error' };
    }
    return { result: json.result };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBearerToken(base: string, jar: CookieJar): Promise<string | undefined> {
  try {
    const headers: Record<string, string> = {
      Cookie: cookieHeader(jar),
      'User-Agent': 'OneHome/2.0',
      Accept: 'text/plain, application/json, */*',
    };
    if (jar.tenantId) headers['Tenant-Id'] = jar.tenantId;
    const res = await fetch(`${base}/WebUntis/api/token/new`, { headers });
    absorbCookies(jar, res);
    if (!res.ok) return undefined;
    const raw = (await res.text()).trim().replace(/^"|"$/g, '');
    return raw.length > 20 ? raw : undefined;
  } catch {
    return undefined;
  }
}

async function untisRestGet(
  url: string,
  jar: CookieJar,
  bearerToken?: string
): Promise<{ ok: boolean; status: number; json?: unknown }> {
  const headers: Record<string, string> = {
    Cookie: cookieHeader(jar),
    Accept: 'application/json',
    'User-Agent': 'OneHome/2.0',
  };
  if (jar.tenantId) headers['Tenant-Id'] = jar.tenantId;
  if (bearerToken) headers['Authorization'] = `Bearer ${bearerToken}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    absorbCookies(jar, res);
    if (!res.ok) return { ok: false, status: res.status };
    const text = await res.text();
    if (!text.trim() || text.trim().startsWith('<')) {
      return { ok: false, status: res.status };
    }
    try {
      return { ok: true, status: res.status, json: JSON.parse(text) };
    } catch {
      return { ok: false, status: res.status };
    }
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeWebUntisUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function deriveWebUntisSchoolId(normalizedUrl: string, explicitSchool: string): string {
  if (explicitSchool.trim()) return explicitSchool.trim();
  try {
    const hostname = new URL(normalizedUrl).hostname;
    return hostname.replace(/\.webuntis\.com$/i, '');
  } catch {
    return '';
  }
}

// ─── Optional REST Endpoint Fetchers ────────────────────────────────────────

async function fetchHomeworks(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  source: CalendarSource
): Promise<{ items: WebUntisHomeworkItem[]; status: WebUntisEndpointStatus }> {
  const res = await untisRestGet(
    `${base}/WebUntis/api/homeworks/lessons?startDate=${startNum}&endDate=${endNum}`,
    jar,
    bearerToken
  );
  if (!res.ok) {
    return { items: [], status: res.status === 401 || res.status === 403 ? 'forbidden' : 'unavailable' };
  }
  const root = (res.json as Record<string, unknown>)?.data as Record<string, unknown> | undefined;
  if (!root || typeof root !== 'object') return { items: [], status: 'ok' };

  const homeworks = Array.isArray(root.homeworks) ? (root.homeworks as Array<Record<string, unknown>>) : [];
  const lessonsArr = Array.isArray(root.lessons) ? (root.lessons as Array<Record<string, unknown>>) : [];
  const teachersArr = Array.isArray(root.teachers) ? (root.teachers as Array<Record<string, unknown>>) : [];
  const recordsArr = Array.isArray(root.records) ? (root.records as Array<Record<string, unknown>>) : [];

  const lessonById = new Map<number, string>();
  for (const l of lessonsArr) {
    const id = Number(l.id);
    const subj = typeof l.subject === 'string' ? l.subject : '';
    if (Number.isFinite(id) && subj) lessonById.set(id, subj);
  }

  const teacherById = new Map<number, string>();
  for (const t of teachersArr) {
    const id = Number(t.id);
    const name = (typeof t.name === 'string' && t.name) || (typeof t.longName === 'string' && t.longName) || '';
    if (Number.isFinite(id) && name) teacherById.set(id, name);
  }

  const teachersByHwId = new Map<number, Set<string>>();
  for (const rec of recordsArr) {
    const hwId = Number(rec.homeworkId);
    const tId = Number(rec.teacherId);
    const tName = teacherById.get(tId);
    if (Number.isFinite(hwId) && tName) {
      const set = teachersByHwId.get(hwId) ?? new Set<string>();
      set.add(tName);
      teachersByHwId.set(hwId, set);
    }
  }

  const items: WebUntisHomeworkItem[] = [];
  for (const hw of homeworks) {
    const hwId = Number(hw.id);
    const dueDate = untisNumToDateStr(hw.dueDate) ?? untisNumToDateStr(hw.date);
    if (!dueDate) continue;
    const assignedDate = untisNumToDateStr(hw.date) ?? undefined;
    const lessonId = Number(hw.lessonId);
    const subject = lessonById.get(lessonId) || (typeof hw.subject === 'string' ? hw.subject : 'Hausaufgabe');
    const text = stripHtml(String(hw.text ?? '')).trim();
    const remark = stripHtml(String(hw.remark ?? '')).trim() || undefined;
    const teachers = Array.from(teachersByHwId.get(hwId) ?? []);
    const numericHwId = Number(hw.id);
    const hasRealHwId = Number.isFinite(numericHwId) && numericHwId > 0;
    const hwKey = hasRealHwId
      ? String(numericHwId)
      : `${dueDate}-${subject.toLowerCase().replace(/[^a-z0-9]+/gi, '_')}-${text.slice(0, 24).toLowerCase().replace(/[^a-z0-9]+/gi, '_')}`;
    items.push({
      id: `${source.id}-hw-${hwKey}`,
      sourceId: source.id,
      sourceName: source.name,
      subject,
      text: text || remark || subject,
      remark: remark && remark !== text ? remark : undefined,
      teachers,
      date: assignedDate,
      dueDate,
      completed: Boolean(hw.completed),
    });
  }

  return { items, status: 'ok' };
}

async function fetchExams(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  source: CalendarSource
): Promise<{ items: WebUntisExamItem[]; status: WebUntisEndpointStatus }> {
  // Important: Do NOT pass studentId here — WebUntis returns [] for many accounts when studentId is sent!
  const res = await untisRestGet(
    `${base}/WebUntis/api/exams?startDate=${startNum}&endDate=${endNum}&withGrades=true&klasseId=-1`,
    jar,
    bearerToken
  );
  if (!res.ok) {
    return { items: [], status: res.status === 401 || res.status === 403 ? 'forbidden' : 'unavailable' };
  }
  const payload = res.json as Record<string, unknown> | undefined;
  const dataObj = (payload?.data as Record<string, unknown> | undefined) ?? payload;
  const rawList = Array.isArray(dataObj?.exams)
    ? (dataObj!.exams as Array<Record<string, unknown>>)
    : Array.isArray(dataObj)
      ? (dataObj as Array<Record<string, unknown>>)
      : [];

  const items: WebUntisExamItem[] = [];
  for (const ex of rawList) {
    const examDate =
      untisNumToDateStr(ex.examDate) ??
      untisNumToDateStr(ex.startDate) ??
      untisNumToDateStr(ex.date);
    if (!examDate) continue;

    const subject =
      (typeof ex.subject === 'string' && ex.subject.trim()) ||
      (typeof ex.subjectName === 'string' && ex.subjectName.trim()) ||
      (typeof ex.name === 'string' && ex.name.trim()) ||
      'Prüfung';
    const examType =
      (typeof ex.examType === 'string' && ex.examType.trim()) ||
      (typeof ex.type === 'string' && ex.type.trim()) ||
      undefined;
    const name =
      (typeof ex.name === 'string' && ex.name.trim()) ||
      (typeof ex.title === 'string' && ex.title.trim()) ||
      undefined;
    const text = stripHtml(String(ex.text ?? ex.notes ?? '')).trim() || undefined;
    const rooms = extractNames(ex.rooms);
    const teachers = extractNames(ex.teachers);
    const classes = extractNames(ex.studentClass ?? ex.klassen);
    const rawGrade = ex.grade ?? ex.mark;
    const grade =
      rawGrade !== null && rawGrade !== undefined && String(rawGrade).trim() !== ''
        ? String(rawGrade).trim()
        : undefined;
    const startTime = untisNumToTimeStr(ex.startTime);
    const endTime = untisNumToTimeStr(ex.endTime);

    // WebUntis returns id: 0 for ALL exams on many student accounts — only trust positive numeric IDs!
    const numericExId = Number(ex.id);
    const hasRealExId = Number.isFinite(numericExId) && numericExId > 0;
    const slugPart = (v?: string) => (v ?? '').toLowerCase().replace(/[^a-z0-9äöüß]+/gi, '_').slice(0, 32);
    const exId = hasRealExId
      ? String(numericExId)
      : `${examDate}-${startTime ?? 'all'}-${slugPart(subject)}-${slugPart(examType)}-${slugPart(name)}`;
    items.push({
      id: `${source.id}-exam-${exId}`,
      sourceId: source.id,
      sourceName: source.name,
      examDate,
      startTime,
      endTime,
      subject,
      examType,
      name: name && name !== subject ? name : undefined,
      text,
      rooms,
      teachers,
      classes,
      grade,
    });
  }

  return { items, status: 'ok' };
}

function parseRawMessageList(
  rawList: Array<Record<string, unknown>>,
  source: CalendarSource,
  todayStr: string,
  direction: 'incoming' | 'sent',
  isReadConfirmation = false
): WebUntisMessageItem[] {
  const nowYear = new Date().getFullYear();
  const items: WebUntisMessageItem[] = [];
  for (const m of rawList) {
    const sentDateTime =
      (typeof m.sentDateTime === 'string' && m.sentDateTime) ||
      (typeof m.creationDateTime === 'string' && m.creationDateTime) ||
      (typeof m.date === 'string' && m.date) ||
      undefined;
    const date = untisNumToDateStr(sentDateTime) ?? untisNumToDateStr(m.date) ?? todayStr;
    const subject = stripHtml(String(m.subject ?? m.title ?? 'Mitteilung')).trim() || 'Mitteilung';
    const body = stripHtml(String(m.content ?? m.body ?? m.text ?? m.contentPreview ?? '')).trim();

    let sender: string | undefined;
    if (typeof m.sender === 'string' && m.sender.trim()) {
      sender = m.sender.trim();
    } else if (m.sender && typeof m.sender === 'object') {
      const sObj = m.sender as Record<string, unknown>;
      sender =
        (typeof sObj.displayName === 'string' && sObj.displayName.trim()) ||
        (typeof sObj.name === 'string' && sObj.name.trim()) ||
        undefined;
    } else if (typeof m.senderName === 'string' && m.senderName.trim()) {
      sender = m.senderName.trim();
    }

    const recipients = extractNames(m.recipients ?? m.recipientGroups);

    const unread =
      direction === 'incoming' &&
      (m.isMessageRead === false || m.isRead === false || m.unread === true);

    const refYear = Number(date.slice(0, 4)) || nowYear;
    const targetDates = extractTargetDates(`${subject}\n${body}`, refYear);
    const numId = Number(m.id);
    const msgId =
      Number.isFinite(numId) && numId > 0
        ? String(numId)
        : `${date}-${subject.slice(0, 24).replace(/[^a-z0-9]+/gi, '_')}`;

    items.push({
      id: `${source.id}-${direction === 'sent' ? 'sent' : isReadConfirmation ? 'rcmsg' : 'msg'}-${msgId}`,
      sourceId: source.id,
      sourceName: source.name,
      date,
      sentDateTime,
      subject,
      body,
      sender,
      recipients: recipients.length > 0 ? recipients : undefined,
      unread,
      isReadConfirmation: isReadConfirmation || undefined,
      direction,
      targetDates,
    });
  }
  return items;
}

async function fetchMessages(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  source: CalendarSource
): Promise<{ items: WebUntisMessageItem[]; status: WebUntisEndpointStatus }> {
  const todayStr = toDateStr(new Date());
  const todayNum = formatUntisDateNum(new Date());
  const endpoints = [
    `${base}/WebUntis/api/rest/view/v1/messages`,
    `${base}/WebUntis/api/messages/received?date=${todayStr}`,
    `${base}/WebUntis/api/messages/received?date=${todayNum}`,
    `${base}/WebUntis/api/messages/received`,
    `${base}/WebUntis/api/messages`,
  ];

  let lastStatus = 0;
  let rawMessages: Array<Record<string, unknown>> | null = null;
  let rawReadConfirmations: Array<Record<string, unknown>> = [];

  for (const url of endpoints) {
    const res = await untisRestGet(url, jar, bearerToken);
    lastStatus = res.status;
    if (!res.ok || !res.json) continue;
    const payload = res.json as Record<string, unknown>;
    if (Array.isArray(payload.readConfirmationMessages)) {
      rawReadConfirmations = payload.readConfirmationMessages as Array<Record<string, unknown>>;
    }
    const candidate =
      (Array.isArray(payload.incomingMessages) && payload.incomingMessages) ||
      (Array.isArray(payload.messages) && payload.messages) ||
      (Array.isArray(payload.items) && payload.items) ||
      (Array.isArray(payload.list) && payload.list) ||
      (Array.isArray(payload.data) && payload.data) ||
      (payload.data && typeof payload.data === 'object' && Array.isArray((payload.data as Record<string, unknown>).incomingMessages)
        ? ((payload.data as Record<string, unknown>).incomingMessages as unknown[])
        : null) ||
      (payload.data && typeof payload.data === 'object' && Array.isArray((payload.data as Record<string, unknown>).messages)
        ? ((payload.data as Record<string, unknown>).messages as unknown[])
        : null) ||
      (Array.isArray(payload) ? payload : null);

    if (candidate) {
      rawMessages = candidate as Array<Record<string, unknown>>;
      break;
    }
  }

  if (!rawMessages) {
    return {
      items: [],
      status: lastStatus === 401 || lastStatus === 403 ? 'forbidden' : 'unavailable',
    };
  }

  const incoming = parseRawMessageList(rawMessages, source, todayStr, 'incoming', false);
  const rcItems = parseRawMessageList(rawReadConfirmations, source, todayStr, 'incoming', true);
  return { items: [...rcItems, ...incoming], status: 'ok' };
}

async function fetchSentMessages(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  source: CalendarSource
): Promise<WebUntisMessageItem[]> {
  const res = await untisRestGet(`${base}/WebUntis/api/rest/view/v1/messages/sent`, jar, bearerToken);
  if (!res.ok || !res.json || typeof res.json !== 'object') return [];
  const payload = res.json as Record<string, unknown>;
  const list = Array.isArray(payload.sentMessages)
    ? (payload.sentMessages as Array<Record<string, unknown>>)
    : Array.isArray(payload.messages)
      ? (payload.messages as Array<Record<string, unknown>>)
      : [];
  return parseRawMessageList(list, source, toDateStr(new Date()), 'sent', false);
}

async function fetchClassServices(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  studentId: number,
  source: CalendarSource
): Promise<WebUntisClassServiceItem[]> {
  const res = await untisRestGet(
    `${base}/WebUntis/api/classreg/classservices?startDate=${startNum}&endDate=${endNum}`,
    jar,
    bearerToken
  );
  if (!res.ok || !res.json || typeof res.json !== 'object') return [];
  const dataObj = ((res.json as Record<string, unknown>).data as Record<string, unknown> | undefined) ?? (res.json as Record<string, unknown>);
  const roles = Array.isArray(dataObj?.classRoles) ? (dataObj.classRoles as Array<Record<string, unknown>>) : [];

  const items: WebUntisClassServiceItem[] = [];
  for (const r of roles) {
    const startDate = untisNumToDateStr(r.startDate);
    if (!startDate) continue;
    const endDate = untisNumToDateStr(r.endDate) ?? startDate;
    const dutyObj = r.duty && typeof r.duty === 'object' ? (r.duty as Record<string, unknown>) : undefined;
    const duty = (typeof dutyObj?.label === 'string' && dutyObj.label.trim()) || 'Klassendienst';
    const klasseObj = r.klasse && typeof r.klasse === 'object' ? (r.klasse as Record<string, unknown>) : undefined;
    const className = (typeof klasseObj?.name === 'string' && klasseObj.name.trim()) || undefined;
    const fore = typeof r.foreName === 'string' ? r.foreName.trim() : '';
    const last = typeof r.longName === 'string' ? r.longName.trim() : '';
    const studentName = [fore, last].filter(Boolean).join(' ') || 'Schüler';
    const personId = Number(r.personId);
    const isOwnStudent = studentId > 0 && personId === studentId;
    const text = stripHtml(String(r.text ?? '')).trim() || undefined;
    const numId = Number(r.id);
    const idKey = Number.isFinite(numId) && numId > 0 ? String(numId) : `${startDate}-${personId}-${duty}`;

    items.push({
      id: `${source.id}-svc-${idKey}`,
      sourceId: source.id,
      sourceName: source.name,
      duty,
      studentName,
      isOwnStudent,
      className,
      startDate,
      endDate,
      text,
    });
  }
  return items.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

async function fetchExemptions(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  studentId: number,
  source: CalendarSource
): Promise<WebUntisExemptionItem[]> {
  if (studentId <= 0) return [];
  const res = await untisRestGet(
    `${base}/WebUntis/api/classreg/exemptions?startDate=${startNum}&endDate=${endNum}&studentId=${studentId}`,
    jar,
    bearerToken
  );
  if (!res.ok || !res.json || typeof res.json !== 'object') return [];
  const dataObj = ((res.json as Record<string, unknown>).data as Record<string, unknown> | undefined) ?? (res.json as Record<string, unknown>);
  const rows = Array.isArray(dataObj?.rows) ? (dataObj.rows as Array<Record<string, unknown>>) : [];

  const items: WebUntisExemptionItem[] = [];
  for (const row of rows) {
    const startDate = untisNumToDateStr(row.startDate ?? row.date);
    if (!startDate) continue;
    const endDate = untisNumToDateStr(row.endDate) ?? startDate;
    const numId = Number(row.id);
    const idKey = Number.isFinite(numId) && numId > 0 ? String(numId) : `${startDate}-${String(row.subjectName ?? '')}`;
    items.push({
      id: `${source.id}-exm-${idKey}`,
      sourceId: source.id,
      sourceName: source.name,
      startDate,
      endDate,
      startTime: untisNumToTimeStr(row.startTime),
      endTime: untisNumToTimeStr(row.endTime),
      subject: (typeof row.subjectName === 'string' && row.subjectName.trim()) || (typeof row.subject === 'string' && row.subject.trim()) || undefined,
      reason: (typeof row.exemptionReasonName === 'string' && row.exemptionReasonName.trim()) || (typeof row.reason === 'string' && row.reason.trim()) || undefined,
      text: stripHtml(String(row.text ?? '')).trim() || undefined,
    });
  }
  return items;
}

async function fetchNewsOfDay(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  todayNum: number
): Promise<{ items: WebUntisNewsItem[]; systemMessage?: string }> {
  const res = await untisRestGet(
    `${base}/WebUntis/api/public/news/newsWidgetData?date=${todayNum}`,
    jar,
    bearerToken
  );
  if (!res.ok || !res.json || typeof res.json !== 'object') return { items: [] };
  const dataObj = ((res.json as Record<string, unknown>).data as Record<string, unknown> | undefined) ?? (res.json as Record<string, unknown>);
  const rawList = Array.isArray(dataObj?.messagesOfDay) ? (dataObj.messagesOfDay as Array<Record<string, unknown>>) : [];
  const systemMessage =
    typeof dataObj?.systemMessage === 'string' && dataObj.systemMessage.trim()
      ? stripHtml(dataObj.systemMessage).trim()
      : undefined;

  const items: WebUntisNewsItem[] = [];
  for (const m of rawList) {
    const subject = stripHtml(String(m.subject ?? m.title ?? '')).trim();
    const text = stripHtml(String(m.text ?? m.body ?? '')).trim();
    if (!subject && !text) continue;
    items.push({
      id: String(m.id ?? `${subject.slice(0, 24)}`),
      subject: subject || 'Nachricht zum Tag',
      text,
    });
  }
  return { items, systemMessage };
}

async function fetchAbsences(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  studentId: number,
  source: CalendarSource
): Promise<{ items: WebUntisAbsenceItem[]; status: WebUntisEndpointStatus }> {
  const endpoints = [
    `${base}/WebUntis/api/classreg/absences/students?startDate=${startNum}&endDate=${endNum}&studentId=${studentId}&excuseStatusId=-1`,
    `${base}/WebUntis/api/classreg/absences/students?startDate=${startNum}&endDate=${endNum}&studentId=-1&excuseStatusId=-1`,
    `${base}/WebUntis/api/rest/view/v1/absences?startDate=${startNum}&endDate=${endNum}`,
  ];

  let lastStatus = 0;
  let rawAbsences: Array<Record<string, unknown>> | null = null;

  for (const url of endpoints) {
    const res = await untisRestGet(url, jar, bearerToken);
    lastStatus = res.status;
    if (!res.ok || !res.json) continue;
    const payload = res.json as Record<string, unknown>;
    const dataObj = (payload.data as Record<string, unknown> | undefined) ?? payload;
    const list =
      (Array.isArray(dataObj?.absences) && dataObj!.absences) ||
      (Array.isArray(payload.absences) && payload.absences) ||
      (Array.isArray(dataObj) && dataObj) ||
      null;
    if (list) {
      rawAbsences = list as Array<Record<string, unknown>>;
      break;
    }
  }

  if (!rawAbsences) {
    return {
      items: [],
      status: lastStatus === 401 || lastStatus === 403 ? 'forbidden' : 'unavailable',
    };
  }

  const items: WebUntisAbsenceItem[] = [];
  for (const ab of rawAbsences) {
    const startDate = untisNumToDateStr(ab.startDate ?? ab.date);
    if (!startDate) continue;
    const endDate = untisNumToDateStr(ab.endDate) ?? startDate;
    const startTime = untisNumToTimeStr(ab.startTime);
    const endTime = untisNumToTimeStr(ab.endTime);
    const reason = (typeof ab.reason === 'string' && ab.reason.trim()) || undefined;
    const text = stripHtml(String(ab.text ?? '')).trim() || undefined;
    const excuseObj =
      ab.excuse && typeof ab.excuse === 'object' ? (ab.excuse as Record<string, unknown>) : undefined;
    const excuseStatus =
      (typeof ab.excuseStatus === 'string' && ab.excuseStatus.trim()) ||
      (typeof excuseObj?.excuseStatus === 'string' && excuseObj.excuseStatus.trim()) ||
      undefined;
    const excuseText =
      (typeof excuseObj?.text === 'string' && stripHtml(excuseObj.text).trim()) || undefined;
    const isExcused =
      typeof ab.isExcused === 'boolean'
        ? ab.isExcused
        : excuseStatus
          ? /entschuldigt|excused/i.test(excuseStatus) && !/unentschuldigt|unexcused|nicht/i.test(excuseStatus)
          : undefined;
    const studentName =
      (typeof ab.studentName === 'string' && ab.studentName.trim()) || undefined;
    const createdBy =
      (typeof ab.createdUser === 'string' && ab.createdUser.trim()) ||
      (typeof ab.updatedUser === 'string' && ab.updatedUser.trim()) ||
      undefined;

    // Detect tardiness (Verspätung) by keyword or very short same-day duration (<= 25 min, unless explicitly excused/leave)
    let shortDuration = false;
    if (startDate === endDate && startTime && endTime) {
      const [sh, sm] = startTime.split(':').map(Number);
      const [eh, em] = endTime.split(':').map(Number);
      const diff = eh * 60 + em - (sh * 60 + sm);
      if (diff > 0 && diff <= 25) shortDuration = true;
    }
    const reasonAndText = `${reason ?? ''} ${text ?? ''}`;
    const explicitNonLate = /beurlaub|krank|arzt|befreit|exkursion|projekt/i.test(reasonAndText);
    const isLate =
      /verspät|zu spät|late|tardy|unpünkt/i.test(reasonAndText) ||
      (shortDuration && !explicitNonLate);

    const abId = ab.id !== undefined ? String(ab.id) : `${startDate}-${startTime ?? 'all'}-${reason ?? ''}`;
    items.push({
      id: `${source.id}-abs-${abId}`,
      sourceId: source.id,
      sourceName: source.name,
      startDate,
      endDate,
      startTime,
      endTime,
      reason,
      text,
      excuseStatus,
      excuseText,
      isExcused,
      isLate,
      studentName,
      createdBy,
    });
  }

  return { items, status: 'ok' };
}

async function fetchClassbookEntries(
  base: string,
  jar: CookieJar,
  bearerToken: string | undefined,
  startNum: number,
  endNum: number,
  studentId: number,
  targetId: number,
  targetType: number,
  source: CalendarSource
): Promise<{ items: WebUntisClassbookEntry[]; status: WebUntisEndpointStatus }> {
  // Primary WebUntis endpoint verified against live WebUntis 2027:
  // GET /WebUntis/api/classreg/classregevents?startDate=YYYYMMDD&endDate=YYYYMMDD&studentId=<id> -> { data: { rows: [...] } }
  const endpoints = [
    ...(studentId > 0
      ? [`${base}/WebUntis/api/classreg/classregevents?startDate=${startNum}&endDate=${endNum}&studentId=${studentId}`]
      : []),
    `${base}/WebUntis/api/classreg/classregevents?startDate=${startNum}&endDate=${endNum}&studentId=-1`,
    `${base}/WebUntis/api/classreg/events?startDate=${startNum}&endDate=${endNum}&elementId=${targetId}&elementType=${targetType}`,
  ];

  let lastStatus = 0;
  let rawEvents: Array<Record<string, unknown>> | null = null;

  for (const url of endpoints) {
    const res = await untisRestGet(url, jar, bearerToken);
    lastStatus = res.status;
    if (!res.ok || !res.json) continue;
    const payload = res.json as Record<string, unknown>;
    const dataObj = (payload.data as Record<string, unknown> | undefined) ?? payload;
    const list =
      (Array.isArray(dataObj?.rows) && dataObj!.rows) ||
      (Array.isArray(dataObj?.events) && dataObj!.events) ||
      (Array.isArray(payload.rows) && payload.rows) ||
      (Array.isArray(payload.events) && payload.events) ||
      (Array.isArray(dataObj) && dataObj) ||
      null;
    if (list) {
      rawEvents = list as Array<Record<string, unknown>>;
      break;
    }
  }

  if (!rawEvents) {
    return {
      items: [],
      status: lastStatus === 401 || lastStatus === 403 ? 'forbidden' : 'unavailable',
    };
  }

  const items: WebUntisClassbookEntry[] = [];
  for (const ev of rawEvents) {
    const date = untisNumToDateStr(ev.createDate ?? ev.date ?? ev.startDate);
    if (!date) continue;
    const time = untisNumToTimeStr(ev.createTime ?? ev.time ?? ev.startTime);
    const category =
      (typeof ev.categoryName === 'string' && ev.categoryName.trim()) ||
      (typeof ev.category === 'string' && ev.category.trim()) ||
      (ev.category && typeof ev.category === 'object' && typeof (ev.category as Record<string, unknown>).name === 'string'
        ? String((ev.category as Record<string, unknown>).name).trim()
        : undefined);
    const reason =
      (typeof ev.eventReasonName === 'string' && ev.eventReasonName.trim()) ||
      (typeof ev.reason === 'string' && ev.reason.trim()) ||
      (ev.reason && typeof ev.reason === 'object' && typeof (ev.reason as Record<string, unknown>).name === 'string'
        ? String((ev.reason as Record<string, unknown>).name).trim()
        : undefined);
    const text = stripHtml(String(ev.text ?? ev.remark ?? reason ?? category ?? '')).trim();
    if (!text) continue;
    const subject =
      (typeof ev.subjectName === 'string' && ev.subjectName.trim()) ||
      (typeof ev.subject === 'string' && ev.subject.trim()) ||
      undefined;
    const teacher =
      (typeof ev.creatorName === 'string' && ev.creatorName.trim()) ||
      (typeof ev.teacher === 'string' && ev.teacher.trim()) ||
      undefined;
    const studentName =
      (typeof ev.elementName === 'string' && ev.elementName.trim()) ||
      (typeof ev.studentName === 'string' && ev.studentName.trim()) ||
      undefined;
    const evId = ev.id !== undefined ? String(ev.id) : `${date}-${time ?? ''}-${text.slice(0, 24)}`;

    items.push({
      id: `${source.id}-cb-${evId}`,
      sourceId: source.id,
      sourceName: source.name,
      date,
      time,
      category,
      reason,
      text,
      subject,
      teacher,
      studentName,
    });
  }

  return { items, status: 'ok' };
}

// ─── Persistent Rolling History Cache ───────────────────────────────────────

async function readCacheFile(): Promise<WebUntisCacheFile> {
  try {
    const raw = await fs.readFile(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as WebUntisCacheFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeCacheFile(cache: WebUntisCacheFile): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${CACHE_FILE}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(cache, null, 2), 'utf8');
    await fs.rename(tmp, CACHE_FILE);
  } catch {
    // Non-fatal: disk persistence failure must not break sync
  }
}

function eventDateKey(ev: CalendarEvent): string {
  const d = new Date(ev.start);
  return toDateStr(d);
}

/**
 * Merge strategy that NEVER deletes entries from previous days (< todayKey):
 * - Past items (< todayKey, within retention cutoff) from cache are preserved;
 *   if fresh sync also returns the same ID, the fresh version updates it.
 * - Today & future items (>= todayKey) are replaced by fresh sync data so
 *   cancellations, substitutions, and rescheduled exams stay completely accurate.
 */
function mergeEventsPreservingHistory(
  cached: CalendarEvent[],
  fresh: CalendarEvent[],
  todayKey: string,
  cutoffKey: string
): CalendarEvent[] {
  const byId = new Map<string, CalendarEvent>();
  for (const ev of cached) {
    const dk = eventDateKey(ev);
    if (dk < todayKey && dk >= cutoffKey) {
      byId.set(ev.id, ev);
    }
  }
  for (const ev of fresh) {
    const dk = eventDateKey(ev);
    if (dk >= cutoffKey) {
      byId.set(ev.id, ev);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()
  );
}

function mergeByDatePreservingHistory<T extends { id: string }>(
  cached: T[],
  fresh: T[],
  getDate: (item: T) => string,
  todayKey: string,
  cutoffKey: string,
  keepCachedFutureIfFreshEmpty = false
): T[] {
  const byId = new Map<string, T>();
  for (const item of cached) {
    const dk = getDate(item);
    if (dk >= cutoffKey && (dk < todayKey || (keepCachedFutureIfFreshEmpty && fresh.length === 0))) {
      byId.set(item.id, item);
    }
  }
  for (const item of fresh) {
    const dk = getDate(item);
    if (dk >= cutoffKey) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => getDate(a).localeCompare(getDate(b)));
}

/** Load previously persisted WebUntis events & extras on server startup. */
export async function loadCachedWebUntisData(sources: CalendarSource[]): Promise<{
  events: CalendarEvent[];
  extras: WebUntisSourceExtras[];
}> {
  const cache = await readCacheFile();
  const enabledUntis = sources.filter((s) => s.type === 'webuntis' && s.enabled);
  const events: CalendarEvent[] = [];
  const extras: WebUntisSourceExtras[] = [];
  for (const src of enabledUntis) {
    const rec = cache[src.id];
    if (!rec) continue;
    events.push(...(rec.events ?? []));
    if (rec.extras) extras.push(rec.extras);
  }
  events.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  return { events, extras };
}

// ─── Main WebUntis Sync Entry Point ─────────────────────────────────────────

export async function fetchWebUntisSource(source: CalendarSource): Promise<{
  events: CalendarEvent[];
  extras?: WebUntisSourceExtras;
  error?: string;
}> {
  const cache = await readCacheFile();
  const prevRecord = cache[source.id];

  if (!source.url) {
    return { events: prevRecord?.events ?? [], extras: prevRecord?.extras, error: 'WebUntis server URL is required.' };
  }

  const baseUrl = normalizeWebUntisUrl(source.url);
  const schoolId = deriveWebUntisSchoolId(baseUrl, source.school ?? '');
  if (!schoolId) {
    return {
      events: prevRecord?.events ?? [],
      extras: prevRecord?.extras,
      error: 'WebUntis school identifier is required. Enter the short school name (e.g. "thalia-grundschule"), not the full domain.',
    };
  }

  const base = baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/WebUntis/jsonrpc.do?school=${encodeURIComponent(schoolId)}`;
  const jar = createCookieJar();

  try {
    if (!source.username || !source.password) {
      return {
        events: prevRecord?.events ?? [],
        extras: prevRecord?.extras,
        error: 'WebUntis username and password are required for live timetable sync.',
      };
    }

    const auth = await untisRpc<{
      sessionId: string;
      personType: number;
      personId: number;
      klasseId?: number;
    }>(
      endpoint,
      'authenticate',
      {
        user: source.username,
        password: source.password,
        client: 'OneHome',
      },
      jar
    );

    if (auth.error || !auth.result) {
      return {
        events: prevRecord?.events ?? [],
        extras: prevRecord?.extras,
        error: auth.error || 'WebUntis authentication failed',
      };
    }

    if (!jar.cookies.has('JSESSIONID') && auth.result.sessionId) {
      jar.cookies.set('JSESSIONID', auth.result.sessionId);
    }

    // Fetch JWT Bearer token for modern WebUntis v1 REST endpoints (messages, absences, etc.)
    const bearerToken = await fetchBearerToken(base, jar);

    // Determine timetable element (explicit override -> valid auth personType 1..5 -> parent/klasseId fallback)
    const validElementType = (t?: number): t is number =>
      typeof t === 'number' && Number.isInteger(t) && t >= 1 && t <= 5;

    let targetType: number | undefined;
    let targetId: number | undefined;
    let resolvedStudentId = -1;

    if (auth.result.personType === 5 && auth.result.personId > 0) {
      resolvedStudentId = auth.result.personId;
    }

    if (validElementType(source.elementType) && typeof source.elementId === 'number' && source.elementId > 0) {
      targetType = source.elementType;
      targetId = source.elementId;
      if (targetType === 5) resolvedStudentId = targetId;
    } else if (validElementType(auth.result.personType) && auth.result.personId > 0) {
      targetType = auth.result.personType;
      targetId = auth.result.personId;
    } else if (typeof auth.result.klasseId === 'number' && auth.result.klasseId > 0) {
      targetType = 1;
      targetId = auth.result.klasseId;
    } else {
      // Parent / legal guardian accounts (personType 12): probe mobile/data for linked children
      const cfg = await untisRestGet(`${base}/WebUntis/api/rest/view/v1/mobile/data`, jar, bearerToken);
      if (cfg.ok && cfg.json && typeof cfg.json === 'object') {
        const userData = (cfg.json as Record<string, unknown>).userData as
          | { children?: Array<{ id?: number; klasseId?: number }> }
          | undefined;
        const firstChild = userData?.children?.[0];
        if (firstChild?.id && firstChild.id > 0) {
          targetType = 5;
          targetId = firstChild.id;
          resolvedStudentId = firstChild.id;
        } else if (firstChild?.klasseId && firstChild.klasseId > 0) {
          targetType = 1;
          targetId = firstChild.klasseId;
        }
      }

      if (!targetType && source.className?.trim()) {
        const kl = await untisRpc<Array<{ id: number; name: string; longname?: string }>>(
          endpoint,
          'getKlassen',
          {},
          jar
        );
        const wanted = source.className.trim().toLowerCase();
        const found = (kl.result ?? []).find(
          (k) => k.name.toLowerCase() === wanted || (k.longname ?? '').toLowerCase() === wanted
        );
        if (found) {
          targetType = 1;
          targetId = found.id;
        }
      }
    }

    if (!targetType || !targetId) {
      await untisRpc(endpoint, 'logout', {}, jar).catch(() => {});
      return {
        events: prevRecord?.events ?? [],
        extras: prevRecord?.extras,
        error: `WebUntis account returned personType ${auth.result.personType} (e.g. parent/guardian account). Please set Element Type (1 = Class or 5 = Student) and Element ID in the WebUntis dialog.`,
      };
    }

    // Compute sync window matching WebUntisKalenderExport:
    // Monday (includeWeeksBack weeks ago) .. Sunday (weeksAhead weeks ahead)
    const weeksBack =
      typeof source.includeWeeksBack === 'number' && source.includeWeeksBack >= 0
        ? Math.min(24, Math.floor(source.includeWeeksBack))
        : DEFAULT_WEEKS_BACK;
    const weeksAhead =
      typeof source.weeksAhead === 'number' && source.weeksAhead >= 1
        ? Math.min(16, Math.floor(source.weeksAhead))
        : DEFAULT_WEEKS_AHEAD;
    const markCancelled = source.markCancelled !== false; // default true
    const skipCancelled = source.skipCancelled === true;  // default false

    const today = new Date();
    const thisMonday = mondayOfWeek(today);
    const rangeStartDate = addDaysLocal(thisMonday, -weeksBack * 7);
    const rangeEndDate = addDaysLocal(thisMonday, weeksAhead * 7 + 6);
    const startNum = formatUntisDateNum(rangeStartDate);
    const endNum = formatUntisDateNum(rangeEndDate);
    // Wider semester/school-year window for classbook, absences & exams so full term history + upcoming exams are visible
    const classregStartDate = addDaysLocal(thisMonday, -Math.max(weeksBack, 24) * 7);
    const classregStartNum = formatUntisDateNum(classregStartDate);
    const examEndDate = addDaysLocal(thisMonday, Math.max(weeksAhead, 8) * 7 + 6);
    const examEndNum = formatUntisDateNum(examEndDate);

    // 1) Timetable via JSON-RPC
    const tt = await untisRpc<UntisPeriod[]>(
      endpoint,
      'getTimetable',
      {
        options: {
          element: { id: targetId, type: targetType },
          startDate: startNum,
          endDate: endNum,
          showInfo: true,
          showSubstText: true,
          showLsText: true,
          showStudentgroup: true,
          klasseFields: ['id', 'name', 'longname'],
          roomFields: ['id', 'name', 'longname'],
          subjectFields: ['id', 'name', 'longname'],
          teacherFields: ['id', 'name', 'longname'],
        },
      },
      jar
    );

    const todayNum = formatUntisDateNum(today);
    const schoolYearEndNum = formatUntisDateNum(addDaysLocal(today, 220));

    // 2) Parallel fault-tolerant fetches for Homeworks, Exams, Messages, Sent, Absences, Classbook,
    //    Class Services, Exemptions, News of Day, plus Master Data (Teachers, Klassen, Holidays, LatestImportTime)
    const [
      hwRes,
      examRes,
      msgRes,
      sentMessages,
      absRes,
      cbRes,
      classServices,
      exemptions,
      newsRes,
      teachersRpc,
      klassenRpc,
      holidaysRpc,
      latestImportRpc,
    ] = await Promise.all([
      fetchHomeworks(base, jar, bearerToken, startNum, endNum, source),
      fetchExams(base, jar, bearerToken, classregStartNum, examEndNum, source),
      fetchMessages(base, jar, bearerToken, source),
      fetchSentMessages(base, jar, bearerToken, source),
      fetchAbsences(base, jar, bearerToken, classregStartNum, endNum, resolvedStudentId, source),
      fetchClassbookEntries(base, jar, bearerToken, classregStartNum, endNum, resolvedStudentId, targetId, targetType, source),
      fetchClassServices(base, jar, bearerToken, classregStartNum, schoolYearEndNum, resolvedStudentId, source),
      fetchExemptions(base, jar, bearerToken, classregStartNum, schoolYearEndNum, resolvedStudentId, source),
      fetchNewsOfDay(base, jar, bearerToken, todayNum),
      untisRpc<Array<{ id: number; name: string; foreName?: string; longName?: string }>>(endpoint, 'getTeachers', {}, jar).catch(() => ({ result: undefined })),
      untisRpc<Array<{ id: number; name: string; longName?: string; teacher1?: number; teacher2?: number }>>(endpoint, 'getKlassen', {}, jar).catch(() => ({ result: undefined })),
      untisRpc<Array<{ id: number; name: string; longName?: string; startDate: number; endDate: number }>>(endpoint, 'getHolidays', {}, jar).catch(() => ({ result: undefined })),
      untisRpc<number>(endpoint, 'getLatestImportTime', {}, jar).catch(() => ({ result: undefined })),
    ]);

    await untisRpc(endpoint, 'logout', {}, jar).catch(() => {});

    // Build Teacher abbreviation & ID resolvers (e.g. "Keß" -> "Keßler" / "M. Keßler")
    const teacherByShort = new Map<string, string>();
    const teacherById = new Map<number, string>();
    for (const t of teachersRpc.result ?? []) {
      const full = [t.foreName?.trim(), t.longName?.trim()].filter(Boolean).join(' ') || t.longName?.trim() || t.name?.trim();
      if (!full) continue;
      teacherById.set(t.id, full);
      if (t.name?.trim()) {
        teacherByShort.set(t.name.trim().toLowerCase(), full);
      }
    }
    const resolveTeacherName = (raw?: string): string | undefined => {
      if (!raw) return undefined;
      const trimmed = raw.trim();
      const mapped = teacherByShort.get(trimmed.toLowerCase());
      return mapped && mapped.toLowerCase() !== trimmed.toLowerCase() ? `${mapped} (${trimmed})` : trimmed;
    };

    // Resolve student's class & Klassenlehrer (teacher1 / teacher2)
    const ownKlasseId = auth.result.klasseId ?? (targetType === 1 ? targetId : undefined);
    const ownKlasse = (klassenRpc.result ?? []).find((k) => k.id === ownKlasseId);
    const resolvedClassName = ownKlasse?.name || source.className || undefined;
    const classTeachers = [
      ownKlasse?.teacher1 ? teacherById.get(ownKlasse.teacher1) : undefined,
      ownKlasse?.teacher2 ? teacherById.get(ownKlasse.teacher2) : undefined,
    ].filter((v): v is string => Boolean(v));

    // Resolve teacher abbreviations inside classbook, absences, exams & homeworks
    for (const cb of cbRes.items) {
      if (cb.teacher) cb.teacher = resolveTeacherName(cb.teacher);
    }
    for (const ab of absRes.items) {
      if (ab.createdBy) ab.createdBy = resolveTeacherName(ab.createdBy);
    }
    for (const ex of examRes.items) {
      ex.teachers = ex.teachers.map((t) => resolveTeacherName(t) ?? t);
    }
    for (const hw of hwRes.items) {
      hw.teachers = hw.teachers.map((t) => resolveTeacherName(t) ?? t);
    }

    const holidays: WebUntisHolidayItem[] = (holidaysRpc.result ?? [])
      .map((h): WebUntisHolidayItem | null => {
        const sDate = untisNumToDateStr(h.startDate);
        const eDate = untisNumToDateStr(h.endDate) ?? sDate;
        if (!sDate || !eDate) return null;
        return {
          id: String(h.id),
          name: h.name || h.longName || 'Ferien',
          longName: h.longName && h.longName !== h.name ? h.longName : undefined,
          startDate: sDate,
          endDate: eDate,
        };
      })
      .filter((x): x is WebUntisHolidayItem => x !== null)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    const latestImportTime =
      typeof latestImportRpc.result === 'number' && latestImportRpc.result > 1_000_000_000_000
        ? new Date(latestImportRpc.result).toISOString()
        : undefined;

    if (tt.error || !tt.result) {
      return {
        events: prevRecord?.events ?? [],
        extras: prevRecord?.extras,
        error: tt.error || 'Could not fetch WebUntis timetable',
      };
    }

    // Match /api/exams records to timetable lessons so exams upgrade matching cells cleanly without duplicates
    const matchedExamIds = new Set<string>();
    const findMatchingExam = (dateStr: string, subj: string, startTimeStr?: string): WebUntisExamItem | undefined => {
      const sLow = subj.toLowerCase();
      return examRes.items.find((ex) => {
        if (ex.examDate !== dateStr) return false;
        const eLow = ex.subject.toLowerCase();
        const subjMatch = eLow === sLow || sLow.includes(eLow) || eLow.includes(sLow);
        if (!subjMatch) return false;
        if (ex.startTime && startTimeStr && ex.startTime !== startTimeStr) return false;
        return true;
      });
    };

    const freshEvents: CalendarEvent[] = [];

    for (const p of tt.result) {
      const isCancelled = p.code === 'cancelled';
      if (isCancelled && skipCancelled) continue;

      const subject =
        p.su?.map((s) => s.longname || s.name).filter(Boolean).join(', ') ||
        p.lstext?.trim() ||
        p.activityType?.trim() ||
        'Unterricht';
      const teacherInfo = formatNameWithOrig(p.te, true);
      const roomInfo = formatNameWithOrig(p.ro, false);
      const className = p.kl?.map((k) => k.name || k.longname).filter(Boolean).join(', ') || undefined;
      const substText = p.substText?.trim() || undefined;
      const lsText = p.lstext?.trim() || undefined;
      const info = p.info?.trim() || undefined;
      const activityType = p.activityType?.trim() || undefined;

      const isAllDay = !p.startTime || p.startTime === 0;
      const periodDateStr = untisNumToDateStr(p.date) ?? toDateStr(today);
      const periodStartStr = isAllDay ? undefined : untisNumToTimeStr(p.startTime);
      const matchedExam = !isCancelled ? findMatchingExam(periodDateStr, subject, periodStartStr) : undefined;
      if (matchedExam) matchedExamIds.add(matchedExam.id);

      const isExamPeriod =
        Boolean(matchedExam) ||
        Boolean(p.exam) ||
        (activityType ? /exam|klausur|prüfung|klassenarbeit|arbeit|test/i.test(activityType) : false) ||
        (substText ? /klausur|klassenarbeit|prüfung|schularbeit/i.test(substText) : false);

      const isIrregular =
        !isCancelled &&
        (p.code === 'irregular' ||
          Boolean(substText) ||
          Boolean(teacherInfo.original) ||
          Boolean(roomInfo.original));

      const teacherLabel = teacherInfo.current
        ? teacherInfo.original
          ? `${teacherInfo.current} (statt ${teacherInfo.original})`
          : teacherInfo.current
        : undefined;
      const roomLabel = roomInfo.current
        ? roomInfo.original
          ? `${roomInfo.current} (statt ${roomInfo.original})`
          : roomInfo.current
        : undefined;

      const examTypeLabel = matchedExam?.examType || (isExamPeriod ? 'Prüfung' : undefined);
      const mergedInfo = [info, matchedExam?.name, matchedExam?.text].filter(Boolean).join(' · ') || undefined;

      // Rich title including subject + teacher/room hints for calendar views
      const baseTitleParts = [subject];
      if (roomInfo.current) baseTitleParts.push(`(${roomInfo.current})`);
      if (matchedExam?.grade) baseTitleParts.push(`[Note: ${matchedExam.grade}]`);
      let title = baseTitleParts.join(' ');
      if (isCancelled && markCancelled) {
        title = `[ENTFALL] ${title}`;
      } else if (isExamPeriod) {
        title = `[${(examTypeLabel ?? 'PRÜFUNG').toUpperCase()}] ${title}`;
      } else if (isIrregular) {
        title = `[VERTRETUNG] ${title}`;
      }

      const descLines = [
        `Fach: ${subject}`,
        examTypeLabel ? `Prüfungstyp: ${examTypeLabel}` : '',
        matchedExam?.name ? `Thema: ${matchedExam.name}` : '',
        matchedExam?.grade ? `Note: ${matchedExam.grade}` : '',
        teacherLabel ? `Lehrkraft: ${teacherLabel}` : '',
        roomLabel ? `Raum: ${roomLabel}` : '',
        className ? `Klasse: ${className}` : '',
        substText ? `Vertretung / Hinweis: ${substText}` : '',
        lsText && lsText !== subject ? `Unterrichtstext: ${lsText}` : '',
        mergedInfo ? `Info: ${mergedInfo}` : '',
      ].filter(Boolean);

      const color = isCancelled
        ? COLOR_CANCELLED
        : isExamPeriod
          ? COLOR_EXAM
          : isIrregular
            ? COLOR_SUBST
            : source.color;

      const startIso = isAllDay
        ? dateStrAndTimeToIso(periodDateStr, '00:00')
        : untisDateTimeToIso(p.date, p.startTime);
      const endIso = isAllDay
        ? dateStrAndTimeToIso(periodDateStr, '23:59')
        : untisDateTimeToIso(p.date, p.endTime || p.startTime);

      freshEvents.push({
        id: `${source.id}-${p.id}-${p.date}-${p.startTime}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType: 'webuntis',
        title,
        start: startIso,
        end: endIso,
        allDay: isAllDay || undefined,
        location: roomInfo.current ? `Raum ${roomInfo.current}` : undefined,
        description: descLines.join('\n'),
        color,
        meta: {
          entryType: isExamPeriod ? 'exam' : 'lesson',
          subject,
          teacher: teacherInfo.current,
          room: roomInfo.current,
          className,
          code: isCancelled ? 'cancelled' : isIrregular ? 'irregular' : 'regular',
          substText,
          info: mergedInfo,
          lsText,
          activityType,
          examType: examTypeLabel,
          grade: matchedExam?.grade,
          originalTeacher: teacherInfo.original,
          originalRoom: roomInfo.original,
        },
      });
    }

    // Add standalone Exam events from /api/exams that didn't already upgrade a timetable lesson
    for (const ex of examRes.items) {
      if (matchedExamIds.has(ex.id)) continue;
      const isAllDay = !ex.startTime;
      const startIso = dateStrAndTimeToIso(ex.examDate, ex.startTime ?? '00:00');
      const endIso = dateStrAndTimeToIso(ex.examDate, ex.endTime ?? (ex.startTime ?? '23:59'));
      const typeLabel = ex.examType || 'Prüfung';
      const titleParts = [`[${typeLabel.toUpperCase()}] ${ex.subject}`];
      if (ex.name) titleParts.push(`– ${ex.name}`);
      if (ex.grade) titleParts.push(`(Note: ${ex.grade})`);

      const descLines = [
        `Typ: ${typeLabel}`,
        `Fach: ${ex.subject}`,
        ex.name ? `Thema: ${ex.name}` : '',
        ex.teachers.length > 0 ? `Lehrkraft: ${ex.teachers.join(', ')}` : '',
        ex.rooms.length > 0 ? `Raum: ${ex.rooms.join(', ')}` : '',
        ex.classes.length > 0 ? `Klasse: ${ex.classes.join(', ')}` : '',
        ex.grade ? `Note: ${ex.grade}` : '',
        ex.text ? `Hinweis: ${ex.text}` : '',
      ].filter(Boolean);

      freshEvents.push({
        id: ex.id,
        sourceId: source.id,
        sourceName: source.name,
        sourceType: 'webuntis',
        title: titleParts.join(' '),
        start: startIso,
        end: endIso,
        allDay: isAllDay || undefined,
        location: ex.rooms.length > 0 ? `Raum ${ex.rooms.join(', ')}` : undefined,
        description: descLines.join('\n'),
        color: COLOR_EXAM,
        meta: {
          entryType: 'exam',
          subject: ex.subject,
          teacher: ex.teachers.join(', ') || undefined,
          room: ex.rooms.join(', ') || undefined,
          className: ex.classes.join(', ') || undefined,
          code: 'regular',
          examType: typeLabel,
          grade: ex.grade,
          info: ex.text || ex.name,
        },
      });
    }

    // Merge with persistent cache so previous days are NEVER lost!
    const todayKey = toDateStr(today);
    const cutoffKey = toDateStr(addDaysLocal(today, -MAX_HISTORY_DAYS));

    const mergedEvents = mergeEventsPreservingHistory(
      (prevRecord?.events ?? []).filter((ev) => !/-exam-0$/.test(ev.id)),
      freshEvents,
      todayKey,
      cutoffKey
    );

    const prevExtras = prevRecord?.extras;
    const mergedExtras: WebUntisSourceExtras = {
      sourceId: source.id,
      sourceName: source.name,
      syncedAt: new Date().toISOString(),
      rangeStart: toDateStr(rangeStartDate),
      rangeEnd: toDateStr(rangeEndDate),
      className: resolvedClassName ?? prevExtras?.className,
      classTeachers: classTeachers.length > 0 ? classTeachers : prevExtras?.classTeachers,
      latestImportTime: latestImportTime ?? prevExtras?.latestImportTime,
      homeworks: mergeByDatePreservingHistory(
        prevExtras?.homeworks ?? [],
        hwRes.items,
        (h) => h.dueDate,
        todayKey,
        cutoffKey,
        hwRes.status !== 'ok'
      ),
      exams: mergeByDatePreservingHistory(
        (prevExtras?.exams ?? []).filter((e) => !/-exam-0$/.test(e.id)),
        examRes.items,
        (e) => e.examDate,
        todayKey,
        cutoffKey,
        examRes.status !== 'ok'
      ),
      messages: mergeByDatePreservingHistory(
        prevExtras?.messages ?? [],
        msgRes.items,
        (m) => m.date,
        todayKey,
        cutoffKey,
        msgRes.status !== 'ok'
      ).sort((a, b) => (b.sentDateTime ?? b.date).localeCompare(a.sentDateTime ?? a.date)),
      sentMessages: mergeByDatePreservingHistory(
        prevExtras?.sentMessages ?? [],
        sentMessages,
        (m) => m.date,
        todayKey,
        cutoffKey,
        sentMessages.length === 0
      ).sort((a, b) => (b.sentDateTime ?? b.date).localeCompare(a.sentDateTime ?? a.date)),
      absences: mergeByDatePreservingHistory(
        prevExtras?.absences ?? [],
        absRes.items,
        (a) => a.startDate,
        todayKey,
        cutoffKey,
        absRes.status !== 'ok'
      ).sort((a, b) => b.startDate.localeCompare(a.startDate)),
      classbookEntries: mergeByDatePreservingHistory(
        prevExtras?.classbookEntries ?? [],
        cbRes.items,
        (c) => c.date,
        todayKey,
        cutoffKey,
        cbRes.status !== 'ok'
      ).sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`)),
      holidays: holidays.length > 0 ? holidays : prevExtras?.holidays,
      classServices: classServices.length > 0 ? classServices : prevExtras?.classServices,
      exemptions: exemptions.length > 0 ? exemptions : prevExtras?.exemptions,
      newsOfDay: newsRes.items,
      systemMessage: newsRes.systemMessage,
      capabilities: {
        homeworks: hwRes.status,
        exams: examRes.status,
        messages: msgRes.status,
        absences: absRes.status,
        classbook: cbRes.status,
      },
    };

    cache[source.id] = { events: mergedEvents, extras: mergedExtras };
    await writeCacheFile(cache);

    return { events: mergedEvents, extras: mergedExtras };
  } catch (err) {
    return {
      events: prevRecord?.events ?? [],
      extras: prevRecord?.extras,
      error: `WebUntis sync failed: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

// ─── Combined ICS Exporter (inspired by WebUntisKalenderExport) ─────────────

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const parts: string[] = [];
  let rest = line;
  parts.push(rest.slice(0, 74));
  rest = rest.slice(74);
  while (rest.length > 0) {
    parts.push(` ${rest.slice(0, 73)}`);
    rest = rest.slice(73);
  }
  return parts.join('\r\n');
}

function toIcsLocalStamp(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}${m}${day}T${hh}${mm}${ss}`;
}

function toIcsUtcStamp(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${day}T${hh}${mm}${ss}Z`;
}

function dateStrToIcsDay(dateStr: string): string {
  return dateStr.replace(/-/g, '');
}

function nextIcsDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return dateStrToIcsDay(toDateStr(addDaysLocal(new Date(y, m - 1, d), 1)));
}

export function buildWebUntisIcs(
  calendarName: string,
  events: CalendarEvent[],
  extras?: WebUntisSourceExtras
): string {
  const dtstamp = toIcsUtcStamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OneHome//WebUntis Export//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:Europe/Berlin',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Berlin',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'TZNAME:CEST',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  // Timetable + Exam events
  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@onehome.local`);
    lines.push(`DTSTAMP:${dtstamp}`);
    if (ev.allDay) {
      const ds = eventDateKey(ev);
      lines.push(`DTSTART;VALUE=DATE:${dateStrToIcsDay(ds)}`);
      lines.push(`DTEND;VALUE=DATE:${nextIcsDay(ds)}`);
    } else {
      lines.push(`DTSTART;TZID=Europe/Berlin:${toIcsLocalStamp(ev.start)}`);
      lines.push(`DTEND;TZID=Europe/Berlin:${toIcsLocalStamp(ev.end)}`);
    }
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(ev.title)}`));
    if (ev.location) {
      lines.push(foldIcsLine(`LOCATION:${escapeIcsText(ev.location)}`));
    }
    if (ev.description) {
      lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(ev.description)}`));
    }
    if (ev.meta?.code === 'cancelled') {
      lines.push('STATUS:CANCELLED');
      lines.push('CATEGORIES:ENTFALL');
    } else if (ev.meta?.entryType === 'exam') {
      lines.push('CATEGORIES:PRUEFUNG');
    } else if (ev.meta?.code === 'irregular') {
      lines.push('CATEGORIES:VERTRETUNG');
    }
    lines.push('END:VEVENT');
  }

  // Homeworks as all-day reminders on dueDate
  for (const hw of extras?.homeworks ?? []) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${hw.id}@onehome.local`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dateStrToIcsDay(hw.dueDate)}`);
    lines.push(`DTEND;VALUE=DATE:${nextIcsDay(hw.dueDate)}`);
    const statusPrefix = hw.completed ? '[HA ✓]' : '[HA]';
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(`${statusPrefix} ${hw.subject}: ${hw.text.slice(0, 80)}`)}`));
    const desc = [
      `Fach: ${hw.subject}`,
      hw.teachers.length > 0 ? `Lehrkraft: ${hw.teachers.join(', ')}` : '',
      `Aufgabe: ${hw.text}`,
      hw.remark ? `Hinweis: ${hw.remark}` : '',
      hw.date ? `Aufgegeben am: ${hw.date}` : '',
      `Fällig am: ${hw.dueDate}`,
    ]
      .filter(Boolean)
      .join('\n');
    lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(desc)}`));
    lines.push('CATEGORIES:HAUSAUFGABE');
    lines.push('END:VEVENT');
  }

  // Teacher messages as all-day notes
  for (const msg of extras?.messages ?? []) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${msg.id}@onehome.local`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dateStrToIcsDay(msg.date)}`);
    lines.push(`DTEND;VALUE=DATE:${nextIcsDay(msg.date)}`);
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(`[MITTEILUNG] ${msg.subject}`)}`));
    const desc = [
      msg.sender ? `Von: ${msg.sender}` : '',
      msg.body,
    ]
      .filter(Boolean)
      .join('\n\n');
    if (desc) lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(desc)}`));
    lines.push('CATEGORIES:MITTEILUNG');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
