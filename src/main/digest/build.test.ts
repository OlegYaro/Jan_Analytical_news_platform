// Тесты сборки письма. Фикстуры — реальные карточки прогона ~/RegWatch/runs/2026-11-18_1517/UZ/acts/
// lexuz-8530799/card.json (24/2, эталон) и lexuz-8554315/card.json (22/4), скопированы целиком.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildDigest, collectTranslatable, firstSentence, headlineRu, isRussianText, requisites, whyFragments, type DigestInput } from './build.ts'
import type { Card } from '../../shared/schema-types.ts'
import type { CountryResult, ResultItem } from '../../shared/pipeline-types.ts'

const load = (n: string): Card => JSON.parse(readFileSync(new URL(`./fixtures/${n}.card.json`, import.meta.url), 'utf8')) as Card
const c24 = load('uz-24-2')
const c22 = load('uz-22-4')

function item(card: Card, extra: Partial<ResultItem> = {}): ResultItem {
  return {
    candidate_id: card.candidate_id, key: `reg:${card.candidate_id}`, channel: 'B', kind: 'new', confirmed: true,
    disputed_fields: [], rounds: 1, title_en: card.act.title_en, card_file: `acts/${card.candidate_id}/card.json`, ...extra,
  }
}

function result(over: Partial<CountryResult>): CountryResult {
  return { country: 'UZ', status: 'ok' as CountryResult['status'], items: [], duplicates: [], warnings: [], to_commit: [], ...over }
}

function input(over: Partial<DigestInput> = {}): DigestInput {
  return {
    runId: '2026-11-18_1517', date: '2026-11-18',
    countries: [{
      code: 'UZ', nameRu: 'Узбекистан', flag: '🇺🇿',
      result: result({
        items: [item(c24), item(c22)],
        for_information: [{ candidate_id: 'x1', key: 'k', title_original: 'Hisoblar', issuer: 'ЦБ', date: '2026-10-01', url: 'https://lex.uz/docs/1', reason: 'minor', points: [] }],
        unverified: [{ candidate_id: 'x2', title_original: 'PDF-акт 3976', issuer: 'Президент', date: '2026-11-01', url: 'https://lex.uz/pdfs/3976', reason: 'текста акта нет' }],
      }),
      cards: { [c24.candidate_id]: c24, [c22.candidate_id]: c22 },
    }],
    checked: { ok: 9, total: 9 }, failures: [], ...over,
  }
}

test('эталон 24/2: реквизиты, вступление, три 🔴, три ссылки', () => {
  const d = buildDigest(input())
  assert.equal(d.hasContent, true)
  assert.match(d.text, /№ 24\/2 от 17\.09\.2026/)
  assert.match(d.text, /рег\. МЮ № 3254-2 от 09\.10\.2026/)
  assert.match(d.text, /Вступает 13\.01\.2027, переходного периода нет/)
  assert.match(d.text, /Изменяет Положение рег\. № 3254\. Изменений: 10 — 🔴 3 · 🟠 4 · ⚪ 1/)
  const block = d.text.split('\n').filter((l) => l.startsWith('🔴'))
  assert.equal(block.filter((l) => /Audit committee/.test(l) || /п\. (16|19|8)/.test(l)).length, 3)
  assert.match(d.text, /Читать: изменения https:\/\/lex\.uz\/docs\/8530799 · действующая редакция https:\/\/www\.lex\.uz\/docs\/-4888804 · новая редакция https:\/\/www\.lex\.uz\/docs\/-4888804\?ONDATE=13\.01\.2027/)
  assert.match(d.text, /Корпоративное управление в банках/)
})

test('сводка страны и тема письма', () => {
  const d = buildDigest(input())
  assert.match(d.text, /🇺🇿 Узбекистан — 2 существенных, 1 для сведения, 1 не удалось проверить/)
  assert.equal(d.subject, 'RegWatch: UZ — 2 существенных, 1 для сведения, 1 не удалось проверить')
})

test('тема с несколькими странами', () => {
  const kz = { code: 'KZ', nameRu: 'Казахстан', result: result({ country: 'KZ', for_information: input().countries[0]!.result.for_information }), cards: {} }
  const uz = { ...input().countries[0]!, result: result({ items: [item(c24)] }), cards: { [c24.candidate_id]: c24 } }
  assert.equal(buildDigest(input({ countries: [uz, kz] })).subject, 'RegWatch: UZ — 1 существенный, KZ — 1 для сведения')
})

test('нет находок — письмо не нужно (DLV-01); страны без находок не расписываются', () => {
  const empty = { code: 'KZ', nameRu: 'Казахстан', result: result({ country: 'KZ' }), cards: {} }
  const d = buildDigest(input({ countries: [empty] }))
  assert.equal(d.hasContent, false)
  const d2 = buildDigest(input({ countries: [empty, input().countries[0]!] }))
  assert.equal(d2.hasContent, true)
  assert.doesNotMatch(d2.text, /Казахстан —/)
})

test('запасной вариант без headline/top_changes: тема по title_en, 🔴 из changes; сложный — пометка', () => {
  assert.equal(c22.headline, undefined)
  assert.equal(headlineRu(c22), 'Платёжный коммутатор')
  const d = buildDigest(input())
  assert.match(d.text, /🔴 п\. 2 прил\. — .*\(внедрить сложно\)/)
  assert.match(d.text, /Новый акт\.\n/)
  const other = { ...c24, headline: 'Fee caps', top_changes: undefined, act: { ...c24.act, title_en: 'Zzz' } }
  assert.equal(headlineRu(other as Card), 'Fee caps')
})

test('top_changes ограничены тремя; headline из карточки используется', () => {
  const tc = [1, 2, 3, 4, 5].map((n) => ({ n, location: `п. ${n}`, summary_en: `s${n}`, implementation_difficulty: 'low' as const }))
  const card = { ...c24, top_changes: tc }
  const d = buildDigest(input({ countries: [{ code: 'UZ', nameRu: 'Узбекистан', result: result({ items: [item(card)] }), cards: { [card.candidate_id]: card } }] }))
  assert.equal(d.text.split('\n').filter((l) => l.startsWith('🔴')).length, 3)
  assert.match(d.text, /🔴 п\. 3 — s3/)
})

test('unknown не скрывается (HAL-08)', () => {
  const card: Card = JSON.parse(JSON.stringify(c24))
  card.act.number.value = 'unknown'
  card.act.registration_number.value = 'unknown'
  card.act.effective_date.value = 'unknown'
  assert.match(requisites(card), /№ не удалось установить/)
  assert.match(requisites(card), /рег\. МЮ № не удалось установить/)
  const d = buildDigest(input({ countries: [{ code: 'UZ', nameRu: 'Узбекистан', result: result({ items: [item(card)] }), cards: { [card.candidate_id]: card } }] }))
  assert.match(d.text, /Дата вступления: не удалось установить/)
})

test('не подтверждено и обновление помечаются', () => {
  const it = item(c24, { confirmed: false, disputed_fields: ['act.effective_date', 'changes[2].location'], kind: 'update', first_reported_at: '2026-10-20' })
  const d = buildDigest(input({ countries: [{ code: 'UZ', nameRu: 'Узбекистан', result: result({ items: [it] }), cards: { [c24.candidate_id]: c24 } }] }))
  assert.match(d.text, /⚠ не подтверждено: поля act\.effective_date, changes\[2\]\.location/)
  assert.match(d.text, /🔄 Обновление, впервые сообщали 20\.10\.2026/)
})

test('подвал: проверено N из N, сбои, оговорки', () => {
  const d = buildDigest(input({ checked: { ok: 8, total: 9 }, failures: [{ code: 'KG', nameRu: 'Киргизия', reason: 'сайт не отвечает' }] }))
  assert.match(d.text, /Проверено 8 из 9 стран/)
  assert.match(d.text, /Киргизия \(сайт не отвечает\)/)
  assert.match(d.text, /Не является юридической консультацией/)
  assert.match(d.text, /перевод неофициальный/)
})

test('HTML: экранирование, кликабельные ссылки, широкое письмо, опасные ссылки не href', () => {
  const evil = { candidate_id: 'e', key: 'k', title_original: '<script>alert(1)</script> & "x"', issuer: 'I', date: '2026-10-01', url: 'javascript:alert(1)', reason: 'r', points: [] }
  const ok = { ...evil, candidate_id: 'o', title_original: 'ok', url: 'https://lex.uz/a?b=1&c=2' }
  const d = buildDigest(input({ countries: [{ code: 'UZ', nameRu: 'Узб<>', result: result({ for_information: [evil, ok] }), cards: {} }] }))
  assert.doesNotMatch(d.html, /<script>/)
  assert.match(d.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;/)
  assert.doesNotMatch(d.html, /href="javascript/)
  assert.match(d.html, /<a href="https:\/\/lex\.uz\/a\?b=1&amp;c=2"/)
  assert.match(d.html, /max-width:1100px;width:100%/)
  assert.doesNotMatch(d.html, /max-width:640px|background:#f4f4f4/)
  assert.match(d.html, /Узб&lt;&gt;/)
})

// ---------- язык письма и перевод (фаза 7, CFG-08, LNG-02/03) ----------

const SNAPSHOT_RU = readFileSync(new URL('./fixtures/uz-digest.ru.txt', import.meta.url), 'utf8')

test('неизменность старого вывода: по умолчанию, lang ru и перевод «как есть» дают тот же текст', () => {
  // Снимок — вывод прежней сборки на тех же фикстурах; единственное отличие — тема в строке «Для сведения» (minor).
  const base = buildDigest(input())
  assert.equal(base.text, SNAPSHOT_RU)
  assert.equal(buildDigest(input(), { lang: 'ru' }).text, SNAPSHOT_RU)
  assert.equal(buildDigest(input(), { lang: 'ru', translate: (s) => s }).text, SNAPSHOT_RU)
  assert.equal(buildDigest(input(), { lang: 'ru', translate: () => '' }).text, SNAPSHOT_RU)
  assert.equal(buildDigest(input(), { lang: 'ru', translate: (s) => s }).html, base.html)
  assert.match(base.html, /<html lang="ru">/)
})

test('en: служебные подписи, страна и тема по-английски, без «перевод неофициальный»', () => {
  const d = buildDigest(input({ failures: [{ code: 'KG', nameRu: 'Киргизия', reason: 'Сайт не отвечает за 30 секунд' }], checked: { ok: 8, total: 9 } }), { lang: 'en' })
  assert.equal(d.subject, 'RegWatch: UZ — 2 material, 1 for information, 1 could not be verified')
  assert.match(d.text, /^RegWatch — digest 18\.11\.2026\n/)
  assert.match(d.text, /🇺🇿 Uzbekistan — 2 material, 1 for information, 1 could not be verified/)
  assert.match(d.text, /CB Board resolution No\. 24\/2 of 17\.09\.2026, MoJ reg\. No\. 3254-2 of 09\.10\.2026/)
  assert.match(d.text, /Effective 13\.01\.2027, no transition period/)
  assert.match(d.text, /Amends Regulation reg\. No\. 3254\. Changes: 10 — 🔴 3 · 🟠 4 · ⚪ 1/)
  assert.match(d.text, /🔴 Annex item 7 \(para 16\) — Audit committee/)
  assert.match(d.text, /\(hard to implement\)/)
  assert.match(d.text, /Read: amending act https:\/\/lex\.uz\/docs\/8530799 · current version https:\/\/www\.lex\.uz\/docs\/-4888804 · new version https:\/\/www\.lex\.uz\/docs\/-4888804\?ONDATE=13\.01\.2027/)
  assert.match(d.text, /\nFor information\n· minor — Hisoblar — ЦБ, 01\.10\.2026 — https:\/\/lex\.uz\/docs\/1/)
  assert.match(d.text, /\n⚠ Could not be verified\n/)
  assert.match(d.text, /Checked 8 of 9 countries · failed: Kyrgyzstan \(The site did not respond within 30 seconds\) · Not legal advice · Details in the attachment/)
  // Русских служебных подписей нет (кириллица только в данных сайта: «ЦБ», «PDF-акт», «Президент»).
  assert.doesNotMatch(d.text, /Вступает|Проверено|Читать|сведения|неофициальный|Узбекистан|Изменений|существенн/)
  assert.match(d.html, /<html lang="en">/)
  assert.equal(buildDigest(input({ countries: [] }), { lang: 'en' }).subject, 'RegWatch: no changes')
})

test('en: тема с несколькими странами; nameEn важнее встроенного списка', () => {
  const kz = { code: 'KZ', nameRu: 'Казахстан', result: result({ country: 'KZ', for_information: input().countries[0]!.result.for_information }), cards: {} }
  const uz = { ...input().countries[0]!, nameEn: 'Republic of Uzbekistan', result: result({ items: [item(c24), item(c22)] }) }
  const d = buildDigest(input({ countries: [uz, kz] }), { lang: 'en' })
  assert.equal(d.subject, 'RegWatch: UZ — 2 material, KZ — 1 for information')
  assert.match(d.text, /🇺🇿 Republic of Uzbekistan — 2 material/)
  assert.match(d.text, /\nKazakhstan — 1 for information/)
})

test('ru с переводом: строки 🔴 и «для сведения» по-русски; оригинальное название и ссылка сохраняются', () => {
  const info = [{ candidate_id: 'x1', key: 'k', title_original: 'Hisob raqamlari toʻgʻrisida', issuer: 'ЦБ', date: '2026-10-01', url: 'https://lex.uz/docs/1', reason: 'Minor change to account opening forms.', points: ['Point 3: new form'] }]
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ items: [item(c24)], for_information: info }) }] })
  const dict: Record<string, string> = {
    'Risk committee is mandatory for systemically important banks (optional for others). If set up, a majority of members must not be related persons and the chair must be an independent board member other than the board chair.':
      'Комитет по рискам обязателен для системно значимых банков (для остальных — по желанию).',
    'Minor change to account opening forms.': 'Мелкая правка форм открытия счетов.',
  }
  const d = buildDigest(inp, { lang: 'ru', translate: (s) => dict[s] ?? s })
  assert.match(d.text, /🔴 п\. 19 — Комитет по рискам обязателен/)
  // Без перевода фрагмент остаётся английским.
  assert.match(d.text, /🔴 п\. 16 — Audit committee/)
  assert.match(d.text, /· Мелкая правка форм открытия счетов — Hisob raqamlari toʻgʻrisida — ЦБ, 01\.10\.2026 — https:\/\/lex\.uz\/docs\/1/)
  assert.match(d.text, /Корпоративное управление в банках/)
})

test('collectTranslatable: уникальные английские фрагменты в порядке письма; русское и словарное — не просит', () => {
  const kz = { code: 'KZ', nameRu: 'Казахстан', result: result({ country: 'KZ', items: [item(c24)] }), cards: { [c24.candidate_id]: c24 } }
  const other = { ...c24, candidate_id: 'z', headline: 'Fee caps for card payments' }
  const uz = {
    ...input().countries[0]!,
    result: result({
      items: [item(c24), item(other as Card)],
      for_information: [{ candidate_id: 'x1', key: 'k', title_original: 'T', issuer: 'I', date: '', url: 'https://x', reason: '', points: ['Point 2: deposit forms'] }],
      unverified: [{ candidate_id: 'x2', title_original: 'U', issuer: 'I', date: '', url: 'https://y', reason: 'страница акта не открылась' }],
    }),
    cards: { [c24.candidate_id]: c24, z: other as Card },
  }
  const list = collectTranslatable(input({ countries: [uz, kz] }))
  const tops = c24.changes.filter((c) => c.significance === 'significant').map((c) => c.summary_en)
  assert.deepEqual(list, [...tops, ...whyFragments(c24), 'Fee caps for card payments', 'Point 2: deposit forms'])
  assert.equal(new Set(list).size, list.length)
  assert.ok(!list.some((s) => /[А-Яа-я]/.test(s)))
  // Ровно то, что спрашивает сборка.
  const asked: string[] = []
  buildDigest(input({ countries: [uz, kz] }), { lang: 'ru', translate: (s) => (asked.push(s), s) })
  assert.deepEqual([...new Set(asked)], list)
  // Английскому письму перевод не нужен.
  const none: string[] = []
  buildDigest(input({ countries: [uz] }), { lang: 'en', translate: (s) => (none.push(s), s) })
  assert.deepEqual(none, [])
})

test('T-7: перевод с подменённым числом отвергнут — в письме остаётся английский', async () => {
  const { compareNumbers } = await import('../checks/numbers.ts')
  const en = collectTranslatable(input())
  // Как createTranslator: перевод попадает в словарь только после сверки чисел.
  const bad: Record<string, string> = {}
  for (const s of en) bad[s] = s.includes('P2P') ? 'Запросы авторизации по 3 видам платежей направляются через коммутатор ЦБ.' : s
  const translations: Record<string, string> = {}
  for (const [k, v] of Object.entries(bad)) if (compareNumbers(k, v).ok) translations[k] = v
  const p2p = en.find((s) => s.includes('P2P'))!
  assert.equal(compareNumbers(p2p, bad[p2p]!).ok, false)
  assert.equal(translations[p2p], undefined)
  const d = buildDigest(input(), { lang: 'ru', translate: (s) => translations[s] ?? s })
  assert.match(d.text, /🔴 п\. 2 прил\. — Authorization requests and payment messages/)
  assert.doesNotMatch(d.text, /3 видам/)
})

// «Для сведения» на языке отчёта: название и орган — английские от экрана (en) или их перевод (ru); ссылка остаётся.
const infoEn = {
  candidate_id: 'x1', key: 'k', title_original: 'Naqd pul muomalasiga doir yoʻriqnomani tasdiqlash haqida',
  issuer: 'Oʻzbekiston Respublikasi Markaziy banki boshqaruvining', date: '2026-11-17', url: 'https://lex.uz/docs/8602667',
  reason: 'Operational cash-handling rules for banks.', points: [],
  title_en: 'On approval of the instruction on cash circulation', issuer_en: 'Central Bank Board',
}

test('en: «для сведения» — английские название и орган вместо оригинала, ссылка на оригинал', () => {
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ for_information: [infoEn] }) }] })
  const d = buildDigest(inp, { lang: 'en' })
  assert.match(d.text, /· Operational cash-handling rules for banks — On approval of the instruction on cash circulation — Central Bank Board, 17\.11\.2026 — https:\/\/lex\.uz\/docs\/8602667/)
  assert.doesNotMatch(d.text, /Naqd pul|Markaziy banki/)
})

test('ru: «для сведения» — нерусский оригинал заменяется переводом, русский оригинал остаётся; без перевода — английский', () => {
  const ruIssuer = { ...infoEn, candidate_id: 'x2', issuer: 'Правления Центрального банка Республики Узбекистан' }
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ for_information: [infoEn, ruIssuer] }) }] })
  assert.deepEqual(collectTranslatable(inp), ['Operational cash-handling rules for banks.', 'On approval of the instruction on cash circulation', 'Central Bank Board'])
  const dict: Record<string, string> = {
    'Operational cash-handling rules for banks.': 'Операционные правила работы банков с наличными.',
    'On approval of the instruction on cash circulation': 'Об утверждении инструкции о налично-денежном обращении',
    'Central Bank Board': 'Правление ЦБ',
  }
  const d = buildDigest(inp, { lang: 'ru', translate: (s) => dict[s] ?? s })
  assert.match(d.text, /· Операционные правила работы банков с наличными — Об утверждении инструкции о налично-денежном обращении — Правление ЦБ, 17\.11\.2026 — https:\/\/lex\.uz\/docs\/8602667/)
  assert.match(d.text, /— Правления Центрального банка Республики Узбекистан, 17\.11\.2026/)
  assert.doesNotMatch(d.text, /Naqd pul|Markaziy banki/)
  const noTr = buildDigest(inp, { lang: 'ru' })
  assert.match(noTr.text, /On approval of the instruction on cash circulation — Central Bank Board/)
})

test('ru: русское название оригинала не переводится туда-обратно; старый прогон без title_en — оригинал', () => {
  const ru = { ...infoEn, title_original: 'Об утверждении Инструкции об организации налично-денежного обращения' }
  const old = { ...infoEn, candidate_id: 'x3', title_en: undefined, issuer_en: undefined }
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ for_information: [ru, old] }) }] })
  const d = buildDigest(inp, { lang: 'ru', translate: (s) => `RU(${s})` })
  assert.match(d.text, /— Об утверждении Инструкции об организации налично-денежного обращения — RU\(Central Bank Board\)/)
  assert.match(d.text, /— Naqd pul muomalasiga doir yoʻriqnomani tasdiqlash haqida — Oʻzbekiston Respublikasi Markaziy banki boshqaruvining/)
})

test('isRussianText: русский — да; узбекский, казахский, монгольский, латиница — нет', () => {
  assert.equal(isRussianText('Правления Центрального банка'), true)
  assert.equal(isRussianText('Ўзбекистон Республикаси Марказий банки'), false)
  assert.equal(isRussianText('Қазақстан Республикасының Ұлттық Банкі'), false)
  assert.equal(isRussianText('Монгол банкны Ерөнхийлөгч'), false)
  assert.equal(isRussianText('Markaziy bank'), false)
})

test('«не удалось проверить» на языке письма: en — английское название, ru — перевод; причина — как раньше', () => {
  const unv = [{ candidate_id: 'u1', title_original: 'Hukumat qarorlariga oʻzgartirish kiritish toʻgʻrisida', issuer: '', date: '', url: 'https://lex.uz/docs/9', reason: 'текста акта на сайте нет (возможно, только PDF-скан)', title_en: 'On amendments to government resolutions' }]
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ for_information: [], unverified: unv }) }] })
  assert.match(buildDigest(inp, { lang: 'en' }).text, /· On amendments to government resolutions — .+ — https:\/\/lex\.uz\/docs\/9/)
  const ru = buildDigest(inp, { lang: 'ru', translate: (s) => (s === 'On amendments to government resolutions' ? 'О внесении изменений в постановления правительства' : s) })
  assert.match(ru.text, /· О внесении изменений в постановления правительства — текста акта на сайте нет/)
  assert.doesNotMatch(ru.text, /Hukumat/)
})

// ---------- HTML-таблица: № и название · суть и значимость · опубликован / вступает · ссылка ----------

/** Ячейки строк таблицы как текст (теги сняты), чтобы проверять колонки по порядку. */
function tableRows(html: string): string[][] {
  return [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1]!.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => c[1]!.replace(/<\/div>/g, ' | ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()),
  )
}

test('таблица en: заголовки колонок и строка эталона 24/2 по колонкам', () => {
  const d = buildDigest(input(), { lang: 'en' })
  const rows = tableRows(d.html)
  assert.deepEqual(rows[0], ['No. and title of the act', 'What changes', 'Why it matters for a PE investor in local banks', 'Published / effective', 'Link'])
  const [act, changes, why, dates, link] = rows[1]!
  assert.match(act!, /^On amendments and additions to the Regulation on Corporate Governance in Commercial Banks \| CB Board resolution No\. 24\/2 of 17\.09\.2026, MoJ reg\. No\. 3254-2 of 09\.10\.2026 \| Amends Regulation reg\. No\. 3254\. \|/)
  // Главное списком с пунктом в скобках, итог по важности словами — без значков 🔴🟠⚪.
  assert.match(changes!, /^Key changes: \| • Audit committee[^|]*\(Annex item 7 \(para 16\)\)/)
  assert.match(changes!, /\| Amended points: 10; of 8 analysed, 3 important, 4 less important, 1 technical \|$/)
  assert.doesNotMatch(changes!, /[🔴🟠⚪]/u)
  // Важность словом и почему важно для инвестора (старая карточка без why_it_matters — причины значимости).
  assert.equal(why, 'High importance | Constrains board committee composition and control rights. | Affects board structure and control at systemically important banks. |')
  assert.match(dates!, /^Published: 12\.10\.2026 \| Effective: 13\.01\.2027 \| no transition period/)
  assert.match(link!, /^Act text \| Current version \| New version/)
  assert.match(d.html, /<a href="https:\/\/www\.lex\.uz\/docs\/-4888804\?ONDATE=13\.01\.2027" style="color:#1a56b0;">New version<\/a>/)
  // Строки «для сведения» и «не удалось проверить» — в той же таблице, уровень — в колонке «почему важно».
  assert.deepEqual(rows[3], ['Hisoblar | ЦБ |', 'minor |', 'For information |', 'Date: 01.10.2026 |', 'Act text |'])
  assert.match(rows[4]![2]!, /^Could not be verified \|$/)
  assert.equal(rows.length, 5, 'заголовок + 2 существенных + 1 для сведения + 1 не проверено')
})

test('таблица ru: подписи колонок по-русски, тема и строки 🔴 через перевод; текстовая версия — прежний список', () => {
  const d = buildDigest(input(), { lang: 'ru', translate: (s) => (s.startsWith('Audit committee') ? 'Комитет по аудиту: …' : s) })
  const rows = tableRows(d.html)
  assert.deepEqual(rows[0], ['№ и название акта', 'Что меняется', 'Почему это важно для PE-инвестора в местные банки', 'Опубликован / вступает', 'Ссылка'])
  assert.match(rows[1]![0]!, /^Корпоративное управление в банках \| Пост\. Правления ЦБ № 24\/2/)
  assert.match(rows[1]![1]!, /^Главное: \| • Комитет по аудиту: … \(п\. 16\)/)
  assert.match(rows[1]![1]!, /Изменённых пунктов: 10; из 8 разобранных важных 3, менее важных 4, технических 1/)
  assert.match(rows[1]![2]!, /^Высокая важность \| /)
  assert.match(rows[1]![3]!, /^Опубл\.: 12\.10\.2026 \| Вступает: 13\.01\.2027 \| переходного периода нет/)
  assert.match(d.text, /\nДля сведения\n· minor — Hisoblar/)
})

test('таблица: без важных изменений — «Средняя важность» и до двух менее важных, первым предложением', () => {
  const mid: Card = { ...c24, top_changes: [], changes: c24.changes.map((ch) => ({ ...ch, significance: ch.significance === 'significant' ? 'less_significant' : ch.significance })) }
  const d = buildDigest(input({ countries: [{ ...input().countries[0]!, result: result({ items: [item(mid)] }), cards: { [mid.candidate_id]: mid } }] }), { lang: 'en' })
  const cell = tableRows(d.html)[1]![1]!
  assert.match(cell, /^Key changes: \| • /)
  assert.equal((cell.match(/• /g) ?? []).length, 2)
  // Значимых нет — важность «средняя», объяснение из одной причины менее значимого изменения.
  assert.match(tableRows(d.html)[1]![2]!, /^Medium importance \| [^|]+ \|$/)
})

test('порядок: сначала «Высокая важность», затем «Средняя», затем «для сведения» и «не удалось проверить»', () => {
  const mid: Card = { ...c24, candidate_id: 'mid', top_changes: [], headline: 'Mid act', changes: c24.changes.map((ch) => ({ ...ch, significance: ch.significance === 'significant' ? 'less_significant' : ch.significance })) }
  const base = input().countries[0]!
  // Средний акт найден первым — в письме он всё равно ниже обоих важных.
  const inp = input({ countries: [{ ...base, result: { ...base.result, items: [item(mid), item(c24), item(c22)] }, cards: { ...base.cards, mid } }] })
  const rows = tableRows(buildDigest(inp, { lang: 'en' }).html).slice(1)
  assert.deepEqual(rows.map((r) => r[2]!.split(' |')[0]), ['High importance', 'High importance', 'Medium importance', 'For information', 'Could not be verified'])
  assert.match(rows[0]![0]!, /^On amendments and additions to the Regulation on Corporate Governance/)
  assert.match(rows[2]![0]!, /^Mid act/)
  // Текстовая версия — в том же порядке.
  const text = buildDigest(inp, { lang: 'en' }).text
  assert.ok(text.indexOf('No. 24/2') < text.indexOf('No. 22/4'))
  assert.ok(text.indexOf('No. 22/4') < text.indexOf('Mid act'))
})

test('почему важно: why_it_matters карточки — в колонку и в текст (с переводом); своя точка зрения — общий заголовок', () => {
  const own: Card = { ...c24, why_it_matters: 'Independent board seats limit how much control a majority investor keeps.' }
  const inp = input({ countries: [{ ...input().countries[0]!, result: result({ items: [item(own)] }), cards: { [own.candidate_id]: own } }] })
  assert.deepEqual(whyFragments(own), ['Independent board seats limit how much control a majority investor keeps.'])
  const en = buildDigest(inp, { lang: 'en' })
  assert.equal(tableRows(en.html)[1]![2], 'High importance | Independent board seats limit how much control a majority investor keeps. |')
  assert.match(en.text, /\nWhy it matters: Independent board seats limit/)
  assert.ok(collectTranslatable(inp).includes('Independent board seats limit how much control a majority investor keeps.'))
  const ru = buildDigest(inp, { lang: 'ru', translate: (s) => (s.startsWith('Independent board') ? 'Независимые члены совета ограничивают контроль мажоритарного инвестора.' : s) })
  assert.match(ru.text, /\nПочему важно: Независимые члены совета ограничивают контроль/)
  assert.match(tableRows(ru.html)[1]![2]!, /^Высокая важность \| Независимые члены совета/)
  const custom = buildDigest({ ...inp, customPerspective: true }, { lang: 'en' })
  assert.equal(tableRows(custom.html)[0]![2], 'Why it matters for you')
  assert.equal(tableRows(buildDigest({ ...inp, customPerspective: true }, { lang: 'ru' }).html)[0]![2], 'Почему это важно для вас')
  // Нет ни поля, ни причин значимости — объяснения нет (только плашка).
  const bare: Card = { ...c24, why_it_matters: undefined, changes: c24.changes.map((ch) => ({ ...ch, significance: 'not_significant' as const })) }
  assert.deepEqual(whyFragments(bare), [])
})

test('firstSentence: первое предложение; длинное — по слову с «…»', () => {
  assert.equal(firstSentence('Issuer disclosure is rewritten. Deadlines: 2 weeks.'), 'Issuer disclosure is rewritten.')
  assert.equal(firstSentence('Rows 2.2-2.9 are restated; Account 22414 is added.'), 'Rows 2.2-2.9 are restated.')
  assert.equal(firstSentence('Point 3.2 changes nothing'), 'Point 3.2 changes nothing')
  const long = firstSentence('word '.repeat(80))
  assert.ok(long.length <= 221 && long.endsWith('…'))
})

test('за период: заголовок и тема с датами; без находок — «изменений не найдено»', () => {
  const d = buildDigest(input({ period: { from: '2026-10-01', to: '2026-10-31' } }), { lang: 'ru' })
  assert.match(d.subject, /^RegWatch, период 01\.10\.2026–31\.10\.2026: UZ — 2 существенных/)
  assert.match(d.text, /^RegWatch — проверка за период 01\.10\.2026–31\.10\.2026\n/)
  const empty = buildDigest(input({ countries: [], period: { from: '2026-10-01', to: '2026-10-31' } }), { lang: 'en' })
  assert.equal(empty.subject, 'RegWatch, period 01.10.2026–31.10.2026: no changes')
  assert.match(empty.html, /No changes found in the period\./)
  assert.equal(empty.hasContent, false)
})
