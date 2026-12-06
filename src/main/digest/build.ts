// Сборка письма-дайджеста кодом из карточек (DLV-01..04, docs/05 §8). Чистая логика: ни сети, ни модели.
// Модель письмо только переводит (если выбран русский): короткие английские фрагменты (тема акта, строки 🔴,
// «для сведения») приходят переведёнными через opts.translate; структура, числа и ссылки — здесь.
// Язык письма (CFG-08): 'ru' (по умолчанию) — подписи по-русски, английские фрагменты через translate;
// 'en' — всё по-английски, перевод не нужен.

import type { Card } from '../../shared/schema-types.ts'
import type { CountryResult, ForInfoItem, ResultItem, UnverifiedItem } from '../../shared/pipeline-types.ts'
import { translateMsg } from '../runner/messages-en.ts'
import type { DigestLang } from './contracts.ts'

export interface DigestCountry {
  code: string
  nameRu: string
  /** Название по-английски (для письма на английском); запасной вариант — встроенный список, затем nameRu. */
  nameEn?: string
  flag?: string
  result: CountryResult
  cards: Record<string, Card>
}

export interface DigestInput {
  runId: string
  /** Дата прогона (ISO или ДД.ММ.ГГГГ) — для заголовка письма. */
  date: string
  countries: DigestCountry[]
  checked: { ok: number; total: number }
  failures: Array<{ code: string; nameRu: string; nameEn?: string; reason: string }>
  /** «Проверка за период»: даты периода — в заголовке и теме письма. */
  period?: { from: string; to: string }
  /** Пользователь задал свою «точку зрения» (не PE-инвестора по умолчанию): заголовок колонки «почему важно» общий. */
  customPerspective?: boolean
}

export interface DigestOutput {
  subject: string
  html: string
  text: string
  hasContent: boolean
}

export interface DigestOptions {
  /** Язык письма; по умолчанию 'ru'. */
  lang?: DigestLang
  /**
   * Только для 'ru': перевод английского фрагмента (результат createTranslator, уже сверенный по числам).
   * Вернул тот же текст (нет перевода или он отвергнут) — в письме остаётся английский.
   */
  translate?: (s: string) => string
}

// ---------- строки с гиперссылками ----------

type Part = string | { t: string; href: string }
type Style = 'country' | 'title' | 'body' | 'bullet' | 'heading' | 'muted' | 'warn'
interface Line {
  parts: Part[]
  style: Style
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Ссылки пускаем в href только http(s): остальное (javascript: и т. п.) выводится текстом. */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : null
}

// ---------- подписи на двух языках ----------

function plural(n: number, one: string, few: string, many: string): string {
  const a = n % 100
  const b = n % 10
  if (a >= 11 && a <= 14) return many
  if (b === 1) return one
  if (b >= 2 && b <= 4) return few
  return many
}

interface Labels {
  notFound: string
  heading: (date: string) => string
  material: (n: number) => string
  forInfo: (n: number) => string
  unverified: (n: number) => string
  noChanges: string
  noCard: string
  update: (date: string) => string
  unconfirmed: (fields: string[]) => string
  act: string
  no: string
  of: string
  reg: string
  effective: (date: string) => string
  effectiveUnknown: string
  tpYes: string
  tpNo: string
  tpUnknown: string
  amends: (n: string) => string
  newAct: string
  changes: (total: number) => string
  hard: string
  read: string
  linkAmending: string
  linkCurrent: string
  linkNew: string
  forInfoHeading: string
  unverifiedHeading: string
  headingPeriod: (from: string, to: string) => string
  subjectPeriod: (from: string, to: string) => string
  noChangesPeriod: (from: string, to: string) => string
  nothingFound: string
  colAct: string
  colChanges: string
  colDates: string
  colLink: string
  /** Колонка «почему важно»: custom — пользователь задал свою точку зрения вместо PE-инвестора. */
  colWhy: (custom: boolean) => string
  /** Подпись строки текстовой версии письма. */
  whyLine: string
  impHigh: string
  impMedium: string
  impUnverified: string
  keyChanges: string
  /** total — изменённых пунктов по счётчику акта; analysed — разобрано в карточке; sig/less/minor — по важности. */
  totalChanges: (total: number, analysed: number, sig: number, less: number, minor: number) => string
  published: (d: string) => string
  dated: (d: string) => string
  effectiveCell: (d: string) => string
  linkAct: string
  linkCurrentShort: string
  linkNewShort: string
  checked: (ok: number, total: number) => string
  failed: string
  disclaimer: string
  unofficial: string
  details: string
}

const RU: Labels = {
  notFound: 'не удалось установить',
  heading: (d) => `RegWatch — дайджест ${d}`,
  material: (n) => `${n} ${plural(n, 'существенный', 'существенных', 'существенных')}`,
  forInfo: (n) => `${n} для сведения`,
  unverified: (n) => `${n} не удалось проверить`,
  noChanges: 'RegWatch: изменений нет',
  noCard: 'Карточка акта недоступна — подробности в приложении.',
  update: (d) => `🔄 Обновление, впервые сообщали ${d}`,
  unconfirmed: (f) => `⚠ не подтверждено${f.length > 0 ? `: поля ${f.join(', ')}` : ''}`,
  act: 'Акт',
  no: '№',
  of: 'от',
  reg: 'рег. МЮ №',
  effective: (d) => `Вступает ${d}`,
  effectiveUnknown: 'Дата вступления: не удалось установить',
  tpYes: 'есть переходный период',
  tpNo: 'переходного периода нет',
  tpUnknown: 'переходный период: не удалось установить',
  amends: (n) => `Изменяет Положение рег. № ${n}.`,
  newAct: 'Новый акт.',
  changes: (t) => `Изменений: ${t}`,
  hard: ' (внедрить сложно)',
  read: 'Читать: ',
  linkAmending: 'изменения',
  linkCurrent: 'действующая редакция',
  linkNew: 'новая редакция',
  forInfoHeading: 'Для сведения',
  unverifiedHeading: '⚠ Не удалось проверить',
  headingPeriod: (f, t) => `RegWatch — проверка за период ${f}–${t}`,
  subjectPeriod: (f, t) => `RegWatch, период ${f}–${t}`,
  noChangesPeriod: (f, t) => `RegWatch, период ${f}–${t}: изменений нет`,
  nothingFound: 'За период изменений не найдено.',
  colAct: '№ и название акта',
  colChanges: 'Что меняется',
  colDates: 'Опубликован / вступает',
  colLink: 'Ссылка',
  colWhy: (custom) => (custom ? 'Почему это важно для вас' : 'Почему это важно для PE-инвестора в местные банки'),
  whyLine: 'Почему важно:',
  impHigh: 'Высокая важность',
  impMedium: 'Средняя важность',
  impUnverified: 'Не удалось проверить',
  keyChanges: 'Главное:',
  totalChanges: (t, a, s, l, m) =>
    t === a
      ? `Всего изменений: ${t} — важных ${s}, менее важных ${l}, технических ${m}`
      : `Изменённых пунктов: ${t}; из ${a} разобранных важных ${s}, менее важных ${l}, технических ${m}`,
  published: (d) => `Опубл.: ${d}`,
  dated: (d) => `Дата: ${d}`,
  effectiveCell: (d) => `Вступает: ${d}`,
  linkAct: 'Текст акта',
  linkCurrentShort: 'Действующая ред.',
  linkNewShort: 'Новая ред.',
  checked: (ok, total) => `Проверено ${ok} из ${total} стран`,
  failed: 'со сбоем: ',
  disclaimer: 'Не является юридической консультацией',
  unofficial: 'официального русского текста нет — перевод неофициальный',
  details: 'Подробно в приложении',
}

const EN: Labels = {
  notFound: 'unknown',
  heading: (d) => `RegWatch — digest ${d}`,
  material: (n) => `${n} material`,
  forInfo: (n) => `${n} for information`,
  unverified: (n) => `${n} could not be verified`,
  noChanges: 'RegWatch: no changes',
  noCard: 'Act card unavailable — details in the attachment.',
  update: (d) => `🔄 Update, first reported ${d}`,
  unconfirmed: (f) => `⚠ unconfirmed${f.length > 0 ? `: fields ${f.join(', ')}` : ''}`,
  act: 'Act',
  no: 'No.',
  of: 'of',
  reg: 'MoJ reg. No.',
  effective: (d) => `Effective ${d}`,
  effectiveUnknown: 'Effective date: unknown',
  tpYes: 'with a transition period',
  tpNo: 'no transition period',
  tpUnknown: 'transition period: unknown',
  amends: (n) => `Amends Regulation reg. No. ${n}.`,
  newAct: 'New act.',
  changes: (t) => `Changes: ${t}`,
  hard: ' (hard to implement)',
  read: 'Read: ',
  linkAmending: 'amending act',
  linkCurrent: 'current version',
  linkNew: 'new version',
  forInfoHeading: 'For information',
  unverifiedHeading: '⚠ Could not be verified',
  headingPeriod: (f, t) => `RegWatch — period check ${f}–${t}`,
  subjectPeriod: (f, t) => `RegWatch, period ${f}–${t}`,
  noChangesPeriod: (f, t) => `RegWatch, period ${f}–${t}: no changes`,
  nothingFound: 'No changes found in the period.',
  colAct: 'No. and title of the act',
  colChanges: 'What changes',
  colDates: 'Published / effective',
  colLink: 'Link',
  colWhy: (custom) => (custom ? 'Why it matters for you' : 'Why it matters for a PE investor in local banks'),
  whyLine: 'Why it matters:',
  impHigh: 'High importance',
  impMedium: 'Medium importance',
  impUnverified: 'Could not be verified',
  keyChanges: 'Key changes:',
  totalChanges: (t, a, s, l, m) =>
    t === a
      ? `Changes in total: ${t} — ${s} important, ${l} less important, ${m} technical`
      : `Amended points: ${t}; of ${a} analysed, ${s} important, ${l} less important, ${m} technical`,
  published: (d) => `Published: ${d}`,
  dated: (d) => `Date: ${d}`,
  effectiveCell: (d) => `Effective: ${d}`,
  linkAct: 'Act text',
  linkCurrentShort: 'Current version',
  linkNewShort: 'New version',
  checked: (ok, total) => `Checked ${ok} of ${total} countries`,
  failed: 'failed: ',
  disclaimer: 'Not legal advice',
  unofficial: '',
  details: 'Details in the attachment',
}

/** Английские названия стартовых стран — на случай, если nameEn не передан. */
const COUNTRY_EN: Record<string, string> = {
  UZ: 'Uzbekistan', KZ: 'Kazakhstan', KG: 'Kyrgyzstan', TJ: 'Tajikistan', TM: 'Turkmenistan',
  GE: 'Georgia', AM: 'Armenia', AZ: 'Azerbaijan', MN: 'Mongolia',
}

/** Контекст сборки: язык, подписи и перевод фрагментов. */
interface Ctx {
  lang: DigestLang
  L: Labels
  /** Английский фрагмент → текст для письма (ru: перевод, если есть; en: как есть). */
  tr: (s: string) => string
}

/** Похоже на английский текст: есть латиница и нет кириллицы (русские сообщения кода не переводятся). */
function isEnglish(s: string): boolean {
  return /[A-Za-z]{2}/.test(s) && !/[А-Яа-яЁё]/.test(s)
}

function makeCtx(opts: DigestOptions | undefined): Ctx {
  const lang: DigestLang = opts?.lang ?? 'ru'
  const translate = opts?.translate
  const tr = (s: string): string => {
    if (lang !== 'ru' || !translate || !isEnglish(s)) return s
    const out = translate(s)
    return typeof out === 'string' && out.trim() !== '' ? out : s
  }
  return { lang, L: lang === 'en' ? EN : RU, tr }
}

function countryName(c: { code: string; nameRu: string; nameEn?: string }, lang: DigestLang): string {
  return lang === 'en' ? (c.nameEn ?? COUNTRY_EN[c.code] ?? c.nameRu) : c.nameRu
}

// ---------- форматирование ----------

function fmtDate(iso: string | undefined, L: Labels): string {
  if (!iso) return L.notFound
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}

function factValue(f: { value: string } | undefined): string | null {
  if (!f || f.value === 'unknown' || f.value.trim() === '') return null
  return f.value
}

/** Вид акта по-русски; неизвестное → null (английское значение карточки уйдёт на перевод). */
function actTypeRu(type: string): string | null {
  const t = type.toLowerCase()
  if (/board of the central bank|central bank.*board|board.*central bank/.test(t)) return 'Пост. Правления ЦБ'
  if (/president/.test(t) && /decree/.test(t)) return 'Указ Президента'
  if (/president/.test(t)) return 'Пост. Президента'
  if (/cabinet|council of ministers|government/.test(t)) return 'Пост. Кабмина'
  if (/^law\b|\blaw\b/.test(t)) return 'Закон'
  if (/\border\b/.test(t)) return 'Приказ'
  if (/\bresolution\b/.test(t)) return 'Постановление'
  return null
}

/** Вид акта коротко по-английски; неизвестное — как в карточке. */
function actTypeEn(type: string): string {
  const t = type.toLowerCase()
  if (/board of the central bank|central bank.*board|board.*central bank/.test(t)) return 'CB Board resolution'
  if (/president/.test(t) && /decree/.test(t)) return 'Presidential decree'
  if (/president/.test(t)) return 'Presidential resolution'
  if (/cabinet|council of ministers|government/.test(t)) return 'Cabinet resolution'
  if (/^law\b|\blaw\b/.test(t)) return 'Law'
  if (/\border\b/.test(t)) return 'Order'
  if (/\bresolution\b/.test(t)) return 'Resolution'
  return type
}

/** Простые соответствия для частых тем; запасной вариант — английская тема как есть. */
const HEADLINE_RU: Array<[RegExp, string]> = [
  [/corporate governance/i, 'Корпоративное управление в банках'],
  [/payment switch|retail payments/i, 'Платёжный коммутатор'],
  [/capital adequacy|capital requirement/i, 'Достаточность капитала банков'],
  [/liquidity/i, 'Ликвидность банков'],
  [/anti-money laundering|money laundering|aml\b/i, 'Противодействие отмыванию денег'],
  [/bank resolution|financial recovery|rehabilitation/i, 'Оздоровление банков'],
  [/deposit insurance|deposit guarantee/i, 'Страхование вкладов'],
  [/licens/i, 'Лицензирование'],
  [/sandbox/i, 'Регуляторная песочница'],
  [/disclosure/i, 'Раскрытие информации'],
  [/dividend/i, 'Дивиденды'],
  [/shareholder|ownership|significant participation/i, 'Акционеры и владение долями'],
  [/credit risk|loan|lending|credit/i, 'Кредитование'],
]

/** Английская тема акта: headline карточки, иначе title_en. */
export function headlineEn(card: Card): string {
  return ((card.headline ?? '').trim() || card.act.title_en || '').trim()
}

/** Тема по словарю; нет совпадения — английская тема как есть (её переводит модель, см. collectTranslatable). */
export function headlineRu(card: Card): string {
  const src = headlineEn(card)
  for (const [re, ru] of HEADLINE_RU) if (re.test(src)) return ru
  return src || RU.notFound
}

function dictHeadlineRu(card: Card): string | null {
  const src = headlineEn(card)
  for (const [re, ru] of HEADLINE_RU) if (re.test(src)) return ru
  return null
}

function requisitesFor(card: Card, x: Ctx): string {
  const { L } = x
  const a = card.act
  const type = factValue(a.type)
  const typeText = type ? (x.lang === 'en' ? actTypeEn(type) : (actTypeRu(type) ?? x.tr(type))) : L.act
  const number = factValue(a.number)
  const adopt = factValue(a.adoption_date)
  const first = [typeText, `${L.no} ${number ?? L.notFound}`, `${L.of} ${adopt ? fmtDate(adopt, L) : L.notFound}`].join(' ')
  const regNum = factValue(a.registration_number)
  const regDate = factValue(a.registration_date)
  if (!regNum && !regDate) return first
  return `${first}, ${L.reg} ${regNum ?? L.notFound} ${L.of} ${regDate ? fmtDate(regDate, L) : L.notFound}`
}

/** «Пост. Правления ЦБ № 24/2 от 17.09.2026, рег. МЮ № 3254-2 от 09.10.2026»; unknown → «не удалось установить» (HAL-08). */
export function requisites(card: Card, lang: DigestLang = 'ru'): string {
  return requisitesFor(card, makeCtx({ lang }))
}

function effectiveLine(card: Card, L: Labels): string {
  const a = card.act
  const eff = factValue(a.effective_date)
  const tp = factValue(a.transition_period.exists)
  const effText = eff ? L.effective(fmtDate(eff, L)) : L.effectiveUnknown
  const tpText = tp === 'yes' ? L.tpYes : tp === 'no' ? L.tpNo : L.tpUnknown
  return `${effText}, ${tpText}`
}

/** Счётчик значимости по changes[] (🔴 · 🟠 · ⚪). */
export function significanceCounts(card: Card): { n: number; l: number; z: number } {
  return {
    n: card.changes.filter((c) => c.significance === 'significant').length,
    l: card.changes.filter((c) => c.significance === 'less_significant').length,
    z: card.changes.filter((c) => c.significance === 'not_significant').length,
  }
}

function countsLine(card: Card, L: Labels): string {
  const parts: string[] = []
  const base = factValue(card.amends.base_act_number)
  parts.push(base ? L.amends(base) : L.newAct)
  // У нового акта «изменений» нет: пункты приложения — это его собственный текст.
  if (base && card.changes.length > 0) {
    const { n, l, z } = significanceCounts(card)
    const total = typeof card.change_count?.annex_items?.value === 'number' ? card.change_count.annex_items.value : card.changes.length
    parts.push(`${L.changes(total)} — 🔴 ${n} · 🟠 ${l} · ⚪ ${z}`)
  }
  return parts.join(' ')
}

/** «Annex item 4 (para 8)» → «п. 8»; «п. 8» остаётся; иначе — как есть. */
function locationRu(loc: string): string {
  const para = /para(?:graph)?s?\s+(\d+[\d\-, a-z]*)/i.exec(loc)
  if (para) return `п. ${para[1]!.trim().replace(/\)$/, '')}`
  const item = /(?:annex\s+)?(?:item|point)s?\s+(\d+)/i.exec(loc)
  if (item) return `п. ${item[1]} прил.`
  return loc
}

interface TopLine {
  location: string
  summary: string
  high: boolean
}

function topLines(card: Card): TopLine[] {
  if (card.top_changes && card.top_changes.length > 0) {
    return card.top_changes.slice(0, 3).map((c) => ({ location: c.location, summary: c.summary_en, high: c.implementation_difficulty === 'high' }))
  }
  return card.changes
    .filter((c) => c.significance === 'significant')
    .slice(0, 3)
    .map((c) => ({ location: c.location, summary: c.summary_en, high: c.implementation_difficulty === 'high' }))
}

/**
 * Почему акт важен для инвестора — английские фрагменты для колонки письма: why_it_matters карточки; в старых
 * карточках поля нет — до двух разных причин значимости (significance_reason) значимых изменений, иначе одна
 * причина менее значимого. Ничего нет — пустой список.
 */
export function whyFragments(card: Card): string[] {
  const own = (card.why_it_matters ?? '').trim()
  if (own) return [own]
  const reasons = (sig: string, n: number): string[] =>
    [...new Set(card.changes.filter((c) => c.significance === sig).map((c) => firstSentence(c.significance_reason ?? '')).filter(Boolean))].slice(0, n)
  const sig = reasons('significant', 2)
  return sig.length > 0 ? sig : reasons('less_significant', 1)
}

/**
 * «Высокая важность»: есть важные изменения (top_changes или significant). Карточки нет — тоже высокая: акт признан
 * существенным, а разобрать его не удалось — пусть стоит наверху.
 */
export function isHighImportance(card: Card | undefined): boolean {
  if (!card) return true
  return topLines(card).length > 0 || significanceCounts(card).n > 0
}

// ---------- блоки ----------

function countsPhrase(c: DigestCountry, L: Labels): string {
  const items = c.result.items.length
  const info = c.result.for_information?.length ?? 0
  const unv = c.result.unverified?.length ?? 0
  const parts: string[] = []
  if (items > 0) parts.push(L.material(items))
  if (info > 0) parts.push(L.forInfo(info))
  if (unv > 0) parts.push(L.unverified(unv))
  return parts.join(', ')
}

function summaryLine(c: DigestCountry, x: Ctx): string {
  return `${c.flag ? c.flag + ' ' : ''}${countryName(c, x.lang)} — ${countsPhrase(c, x.L)}`
}

function itemLines(item: ResultItem, card: Card | undefined, x: Ctx): Line[] {
  const { L } = x
  const lines: Line[] = []
  if (!card) {
    lines.push({ parts: [x.tr(item.title_en || item.key)], style: 'title' })
    lines.push({ parts: [L.noCard], style: 'warn' })
    return lines
  }
  if (item.kind === 'update') {
    lines.push({ parts: [L.update(fmtDate(item.first_reported_at, L))], style: 'warn' })
  }
  const title = x.lang === 'en' ? headlineEn(card) || L.notFound : (dictHeadlineRu(card) ?? x.tr(headlineEn(card) || RU.notFound))
  lines.push({ parts: [title], style: 'title' })
  if (!item.confirmed) lines.push({ parts: [L.unconfirmed(item.disputed_fields)], style: 'warn' })
  lines.push({ parts: [requisitesFor(card, x)], style: 'body' })
  lines.push({ parts: [effectiveLine(card, L)], style: 'body' })
  lines.push({ parts: [countsLine(card, L)], style: 'body' })
  for (const t of topLines(card)) {
    const loc = x.lang === 'en' ? t.location : locationRu(t.location)
    lines.push({ parts: [`🔴 ${loc} — ${x.tr(t.summary)}${t.high ? L.hard : ''}`], style: 'body' })
  }
  const why = whyFragments(card).map((w) => x.tr(w))
  if (why.length > 0) lines.push({ parts: [`${L.whyLine} ${why.join(' ')}`], style: 'body' })
  const l = card.links
  const links: Part[] = [L.read]
  const add = (label: string, url: string | undefined) => {
    if (!url) return
    if (links.length > 1) links.push(' · ')
    const href = safeHref(url)
    if (href) {
      links.push(`${label} `, { t: href, href })
    } else {
      links.push(`${label} ${url}`)
    }
  }
  add(L.linkAmending, l?.amending_act)
  add(L.linkCurrent, l?.current_version)
  add(L.linkNew, l?.version_on_effective_date)
  if (links.length > 1) lines.push({ parts: links, style: 'body' })
  return lines
}

/** Краткая тема акта «для сведения» по-английски: строка экрана (reason), иначе первый пункт. */
export function forInfoTopic(f: ForInfoItem): string {
  return (f.reason ?? '').trim() || (f.points?.[0] ?? '').trim()
}

/**
 * Русский текст (кириллица без латиницы и без букв казахского, киргизского, таджикского, узбекского, монгольского
 * алфавитов): в русском письме такой оригинал остаётся как есть — это официальное название.
 */
export function isRussianText(s: string): boolean {
  return /[А-Яа-яЁё]/.test(s) && !/[A-Za-z]/.test(s) && !/[ӘәҒғҚқҢңӨөҰұҮүҺһІіӢӣӮӯҲҳҶҷЎў]/.test(s)
}

/**
 * Название или орган «для сведения» на языке письма (ссылка на оригинал остаётся в строке):
 * en — английский вариант экрана; ru — русский оригинал как есть, иначе перевод английского варианта.
 * Нет английского варианта (старый прогон) — оригинал.
 */
function inLetterLang(original: string, en: string | undefined, x: Ctx): string {
  const e = (en ?? '').trim()
  if (!e) return original
  if (x.lang === 'en') return e
  return isRussianText(original) ? original : x.tr(e)
}

function infoLine(f: ForInfoItem, x: Ctx): Line {
  const topic = forInfoTopic(f)
  // Точка в конце предложения перед « — » лишняя; переводится фрагмент целиком (как в collectTranslatable).
  const head = topic ? `${x.tr(topic).replace(/[.\s]+$/u, '')} — ` : ''
  // Порядок вызовов = порядок в строке (collectTranslatable отдаёт фрагменты в порядке письма).
  const title = inLetterLang(f.title_original, f.title_en, x)
  const meta = [inLetterLang(f.issuer, f.issuer_en, x), f.date ? fmtDate(f.date, x.L) : ''].filter(Boolean).join(', ')
  const parts: Part[] = [`· ${head}${title} — ${meta} — `]
  const href = safeHref(f.url)
  parts.push(href ? { t: href, href } : f.url || x.L.notFound)
  return { parts, style: 'bullet' }
}

/** Причина «не удалось проверить»: код пишет её по-русски → для en — словарь сообщений; английская — на перевод для ru. */
function unverifiedReason(u: UnverifiedItem, x: Ctx): string {
  const r = (u.reason ?? '').trim()
  if (!r) return x.L.notFound
  return x.lang === 'en' ? translateMsg(r, 'en') : x.tr(r)
}

function unverifiedLine(u: UnverifiedItem, x: Ctx): Line {
  const title = inLetterLang(u.title_original, u.title_en, x)
  const parts: Part[] = [`· ${title} — ${unverifiedReason(u, x)} — `]
  const href = safeHref(u.url)
  parts.push(href ? { t: href, href } : u.url || x.L.notFound)
  return { parts, style: 'bullet' }
}

export function hasFindings(c: DigestCountry): boolean {
  return c.result.items.length > 0 || (c.result.for_information?.length ?? 0) > 0 || (c.result.unverified?.length ?? 0) > 0
}

function subjectFor(countries: DigestCountry[], L: Labels): string {
  return `RegWatch: ${countries.map((c) => `${c.code} — ${countsPhrase(c, L)}`).join(', ')}`
}

// ---------- рендер ----------

function renderText(lines: Line[]): string {
  const out: string[] = []
  for (const ln of lines) {
    const s = ln.parts.map((p) => (typeof p === 'string' ? p : p.t)).join('')
    if (ln.style === 'country' && out.length > 0) out.push('')
    if (ln.style === 'heading') out.push('')
    out.push(s)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n'
}

// ---------- HTML: таблица на страну ----------
// Колонки: № и название акта · что меняется · почему важно для инвестора · опубликован / вступает · ссылка.
// Письмо во всю ширину окна почты (до LETTER_MAX_WIDTH): узкая колонка оставляла широкие поля по бокам.

/** Наибольшая ширина письма; уже — на телефоне (width:100%). */
export const LETTER_MAX_WIDTH = 1100

type Tone = 'strong' | 'warn' | 'muted' | 'plain' | 'pillHigh' | 'pillMid' | 'pillInfo' | 'pillWarn'
interface CellLine {
  parts: Part[]
  tone?: Tone
}
/** Колонки: акт · что меняется · почему важно (плашка важности + объяснение) · даты · ссылки. */
type Row = [CellLine[], CellLine[], CellLine[], CellLine[], CellLine[]]

const PILL = 'display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;'
const TONE: Record<Tone, string> = {
  strong: 'font-weight:600;',
  warn: 'color:#b45309;',
  muted: 'color:#555;font-size:12px;',
  plain: '',
  // Плашки важности: слово на цветном фоне вместо значков.
  pillHigh: `${PILL}background:#fde2e1;color:#991b1b;`,
  pillMid: `${PILL}background:#fdecc8;color:#92400e;`,
  pillInfo: `${PILL}background:#e8eaed;color:#374151;`,
  pillWarn: `${PILL}background:#fef3c7;color:#92400e;`,
}

function partsHtml(parts: Part[]): string {
  return parts
    .map((p) => (typeof p === 'string' ? esc(p) : `<a href="${esc(p.href)}" style="color:#1a56b0;">${esc(p.t)}</a>`))
    .join('')
}

/** Ссылка с короткой подписью; не http(s) — адрес текстом (без href). */
function linkLine(label: string, url: string | undefined): CellLine | null {
  const u = (url ?? '').trim()
  if (!u || u === 'unknown') return null
  const href = safeHref(u)
  return { parts: [href ? { t: label, href } : `${label}: ${u}`] }
}

/** Первое предложение (до 220 знаков, по границе слова с «…»): длинное описание изменения → строка письма. */
export function firstSentence(s: string, max = 220): string {
  const t = s.replace(/\s+/g, ' ').trim()
  const m = /^.+?[.;](?=\s+[A-ZА-ЯЁ(])/u.exec(t)
  const first = (m ? m[0] : t).replace(/;$/, '.')
  if (first.length <= max) return first
  const cut = first.slice(0, max)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).replace(/[,;:\s]+$/, '') + '…'
}

function materialRow(item: ResultItem, card: Card | undefined, x: Ctx): Row {
  const { L } = x
  if (!card) {
    return [
      [{ parts: [x.tr(item.title_en || item.key)], tone: 'strong' }],
      [{ parts: [L.noCard], tone: 'warn' }],
      [{ parts: [L.impHigh], tone: 'pillHigh' }],
      [{ parts: ['—'] }],
      [{ parts: ['—'] }],
    ]
  }
  const title = x.lang === 'en' ? headlineEn(card) || L.notFound : (dictHeadlineRu(card) ?? x.tr(headlineEn(card) || RU.notFound))
  // «Что за акт»: изменяемое положение или «новый акт» — к реквизитам, а не к сути изменений.
  const base = factValue(card.amends.base_act_number)
  const act: CellLine[] = [
    { parts: [title], tone: 'strong' },
    { parts: [requisitesFor(card, x)], tone: 'muted' },
    { parts: [base ? L.amends(base) : L.newAct], tone: 'muted' },
  ]
  if (item.kind === 'update') act.push({ parts: [L.update(fmtDate(item.first_reported_at, L))], tone: 'warn' })
  if (!item.confirmed) act.push({ parts: [L.unconfirmed(item.disputed_fields)], tone: 'warn' })

  // Суть словами, без значков: главное списком, внизу — сколько всего изменений. Важность — в колонке «почему важно».
  const top = topLines(card)
  const sig = significanceCounts(card)
  const high = isHighImportance(card)
  const why: CellLine[] = [{ parts: [high ? L.impHigh : L.impMedium], tone: high ? 'pillHigh' : 'pillMid' }]
  for (const w of whyFragments(card)) why.push({ parts: [x.tr(w)] })
  const changes: CellLine[] = []
  const bullet = (location: string, summary: string, hard: boolean): CellLine => {
    const loc = x.lang === 'en' ? location : locationRu(location)
    return { parts: [`• ${x.tr(summary)} (${loc})${hard ? L.hard : ''}`] }
  }
  const key = top.length > 0
    ? top.map((t) => bullet(t.location, t.summary, t.high))
    : // Важных нет — суть всё равно нужна: до двух менее важных изменений. Их описания полные (не краткие
      // top_changes), поэтому в письме — первое предложение; целиком — в подробном отчёте.
      card.changes
        .filter((ch) => ch.significance === 'less_significant')
        .slice(0, 2)
        .map((c) => bullet(c.location, firstSentence(c.summary_en), c.implementation_difficulty === 'high'))
  if (key.length > 0) changes.push({ parts: [L.keyChanges], tone: 'strong' }, ...key)
  if (base && card.changes.length > 0) {
    const total = typeof card.change_count?.annex_items?.value === 'number' ? card.change_count.annex_items.value : card.changes.length
    changes.push({ parts: [L.totalChanges(total, card.changes.length, sig.n, sig.l, sig.z)], tone: 'muted' })
  }

  const a = card.act
  const pub = factValue(a.publication_date)
  const eff = factValue(a.effective_date)
  const tp = factValue(a.transition_period.exists)
  const dates: CellLine[] = [
    { parts: [L.published(pub ? fmtDate(pub, L) : L.notFound)] },
    { parts: [L.effectiveCell(eff ? fmtDate(eff, L) : L.notFound)], tone: 'strong' },
    { parts: [tp === 'yes' ? L.tpYes : tp === 'no' ? L.tpNo : L.tpUnknown], tone: 'muted' },
  ]

  const links = [
    linkLine(L.linkAct, card.links?.amending_act),
    linkLine(L.linkCurrentShort, card.links?.current_version),
    linkLine(L.linkNewShort, card.links?.version_on_effective_date),
  ].filter((l): l is CellLine => l !== null)
  return [act, changes.length ? changes : [{ parts: ['—'] }], why, dates, links.length ? links : [{ parts: [L.notFound], tone: 'muted' }]]
}

function infoRow(f: ForInfoItem, x: Ctx): Row {
  const { L } = x
  const topic = forInfoTopic(f)
  const issuer = inLetterLang(f.issuer, f.issuer_en, x)
  const act: CellLine[] = [{ parts: [inLetterLang(f.title_original, f.title_en, x)], tone: 'strong' }]
  if (issuer) act.push({ parts: [issuer], tone: 'muted' })
  const link = linkLine(L.linkAct, f.url)
  return [
    act,
    [{ parts: [topic ? x.tr(topic) : '—'] }],
    [{ parts: [L.forInfoHeading], tone: 'pillInfo' }],
    [{ parts: [f.date ? L.dated(fmtDate(f.date, L)) : '—'] }],
    [link ?? { parts: [L.notFound], tone: 'muted' }],
  ]
}

function unverifiedRow(u: UnverifiedItem, x: Ctx): Row {
  const { L } = x
  const issuer = inLetterLang(u.issuer, u.issuer_en, x)
  const act: CellLine[] = [{ parts: [inLetterLang(u.title_original, u.title_en, x)], tone: 'strong' }]
  if (issuer) act.push({ parts: [issuer], tone: 'muted' })
  const link = linkLine(L.linkAct, u.url)
  return [
    act,
    [{ parts: [unverifiedReason(u, x)] }],
    [{ parts: [L.impUnverified], tone: 'pillWarn' }],
    [{ parts: [u.date ? L.dated(fmtDate(u.date, L)) : '—'] }],
    [link ?? { parts: [L.notFound], tone: 'muted' }],
  ]
}

const CELL = 'padding:8px 10px;border:1px solid #e3e5e8;vertical-align:top;text-align:left;font-size:13px;line-height:1.45;'
const COL_WIDTHS = ['21%', '33%', '24%', '11%', '11%']

function tableHtml(rows: Row[], L: Labels, customPerspective: boolean): string {
  const head = [L.colAct, L.colChanges, L.colWhy(customPerspective), L.colDates, L.colLink]
    .map((h, i) => `<th style="${CELL}width:${COL_WIDTHS[i]};background:#f3f4f6;font-weight:600;">${esc(h)}</th>`)
    .join('')
  const body = rows
    .map((r) => {
      const tds = r.map((cell) => `<td style="${CELL}">${cell.map((l) => `<div style="margin:0 0 4px;${TONE[l.tone ?? 'plain']}">${partsHtml(l.parts)}</div>`).join('')}</td>`)
      return `<tr>${tds.join('')}</tr>`
    })
    .join('\n')
  return (
    '<table cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;margin:6px 0 20px;">\n' +
    `<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody></table>`
  )
}

/** Обёртка письма: во всю ширину окна почты, без серого фона. */
export function letterShell(heading: string, lang: DigestLang, inner: string): string {
  return (
    `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${esc(heading)}</title></head>\n` +
    '<body style="margin:0;padding:0;background:#ffffff;">' +
    `<div style="max-width:${LETTER_MAX_WIDTH}px;width:100%;margin:0;padding:8px 4px;box-sizing:border-box;font-family:-apple-system,Helvetica,Arial,sans-serif;color:#111;">\n` +
    `<h1 style="margin:0 0 10px;font-size:20px;">${esc(heading)}</h1>\n${inner}\n</div></body></html>`
  )
}

export function buildDigest(input: DigestInput, opts?: DigestOptions): DigestOutput {
  const x = makeCtx(opts)
  const { L } = x
  const shown = input.countries.filter(hasFindings)
  const hasContent = shown.length > 0
  const lines: Line[] = []
  const blocks: string[] = []
  let unofficial = false

  for (const c of shown) {
    // Текстовая версия — список (таблица в простом тексте не читается); HTML — таблица. Строки текста строятся
    // первыми: collectTranslatable отдаёт фрагменты в порядке текста письма.
    const rows: Row[] = []
    lines.push({ parts: [summaryLine(c, x)], style: 'country' })
    // Сначала «Высокая важность», затем «Средняя»; внутри уровня — прежний порядок (сортировка устойчивая).
    const items = [...c.result.items].sort((a, b) => Number(isHighImportance(c.cards[b.candidate_id])) - Number(isHighImportance(c.cards[a.candidate_id])))
    for (const item of items) {
      const card = c.cards[item.candidate_id]
      if (card && card.act.official_russian_text !== 'yes') unofficial = true
      lines.push(...itemLines(item, card, x))
      rows.push(materialRow(item, card, x))
    }
    const info = c.result.for_information ?? []
    if (info.length > 0) {
      lines.push({ parts: [L.forInfoHeading], style: 'heading' })
      for (const f of info) {
        lines.push(infoLine(f, x))
        rows.push(infoRow(f, x))
      }
    }
    const unv = c.result.unverified ?? []
    if (unv.length > 0) {
      lines.push({ parts: [L.unverifiedHeading], style: 'heading' })
      for (const u of unv) {
        lines.push(unverifiedLine(u, x))
        rows.push(unverifiedRow(u, x))
      }
    }
    blocks.push(`<h2 style="margin:18px 0 4px;font-size:17px;">${esc(summaryLine(c, x))}</h2>\n${tableHtml(rows, L, input.customPerspective === true)}`)
  }
  const period = input.period ? { from: fmtDate(input.period.from, L), to: fmtDate(input.period.to, L) } : null
  if (!hasContent && period) {
    lines.push({ parts: [L.nothingFound], style: 'body' })
    blocks.push(`<p style="margin:8px 0;font-size:14px;">${esc(L.nothingFound)}</p>`)
  }

  const foot: string[] = [L.checked(input.checked.ok, input.checked.total)]
  if (input.failures.length > 0) {
    const reason = (r: string): string => (x.lang === 'en' ? translateMsg(r, 'en') : r)
    foot.push(L.failed + input.failures.map((f) => `${countryName(f, x.lang)} (${reason(f.reason)})`).join('; '))
  }
  foot.push(L.disclaimer)
  // «Перевод неофициальный» (ANA-08) — только в русском письме: английское письмо — исходный отчёт.
  if (unofficial && x.lang === 'ru') foot.push(L.unofficial)
  foot.push(L.details)
  lines.push({ parts: [foot.join(' · ')], style: 'muted' })
  blocks.push(`<p style="margin:12px 0 4px;font-size:12px;color:#666;line-height:1.4;">${esc(foot.join(' · '))}</p>`)

  const heading = period ? L.headingPeriod(period.from, period.to) : L.heading(fmtDate(input.date, L))
  const subject = hasContent
    ? period
      ? `${L.subjectPeriod(period.from, period.to)}: ${shown.map((c) => `${c.code} — ${countsPhrase(c, L)}`).join(', ')}`
      : subjectFor(shown, L)
    : period
      ? L.noChangesPeriod(period.from, period.to)
      : L.noChanges
  const text = `${heading}\n\n` + renderText(lines)
  return { subject, html: letterShell(heading, x.lang, blocks.join('\n')), text, hasContent }
}

/**
 * Уникальные английские фрагменты, которые русское письмо пропускает через перевод (в порядке появления в письме).
 * Считается тем же кодом, что строит письмо, — поэтому список всегда совпадает с тем, что спросит buildDigest.
 */
export function collectTranslatable(input: DigestInput): string[] {
  const seen = new Set<string>()
  buildDigest(input, {
    lang: 'ru',
    translate: (s) => {
      seen.add(s)
      return s
    },
  })
  return [...seen]
}
