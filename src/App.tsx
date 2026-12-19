import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CircleHelp, Search, X } from 'lucide-react';
import Galaxy from './Galaxy';
import type { DatasetSummary, Memorial, SourceReference } from './types';

const ARCHIVE_FILE = `${import.meta.env.BASE_URL}data/iran-massacre.json`;
const emptySummary: DatasetSummary = {
  sourceRecordsDiscovered: null,
  uniquePeople: 0,
  duplicateIds: 0,
  invalidIds: 0,
  recordsWithMissingFields: 0,
  missingFieldValues: 0,
  grades: { A: 0, B: 0, C: 0, D: 0, unknown: 0 },
};

type LoadState = 'loading' | 'ready' | 'missing' | 'invalid';

function recordObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function firstValue(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function nestedText(value: unknown, keys: string[]): string | undefined {
  const direct = text(value);
  if (direct) return direct;
  const object = recordObject(value);
  return object ? text(firstValue(object, keys)) : undefined;
}

function sourceReferences(value: unknown): SourceReference[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === 'string' && /^https?:\/\//i.test(entry)) return [{ url: entry }];
    const object = recordObject(entry);
    const url = object && text(firstValue(object, ['url', 'source_url', 'href']));
    if (!url || !/^https?:\/\//i.test(url)) return [];
    return [{ url, title: text(firstValue(object!, ['title', 'name', 'label'])) }];
  });
}

function hasContent(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some(hasContent);
  return true;
}

function mergeSameId(existing: Memorial, incoming: Memorial): Memorial {
  const merged = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    if (!hasContent(merged[key]) && hasContent(value)) merged[key] = value;
  }
  merged.aliases = [...new Set([...(existing.aliases || []), ...(incoming.aliases || [])])];
  const references = new Map<string, SourceReference>();
  for (const reference of [...(existing.source_references || []), ...(incoming.source_references || [])]) {
    if (!references.has(reference.url)) references.set(reference.url, reference);
  }
  merged.source_references = [...references.values()];
  return merged;
}

function normalizeRecord(value: unknown): Memorial | null {
  const raw = recordObject(value);
  if (!raw) return null;
  const stableId = firstValue(raw, ['source_id', 'sourceId', 'archive_id', 'archiveId', 'record_id', 'recordId', 'id', 'slug']);
  if ((typeof stableId !== 'string' && typeof stableId !== 'number') || !String(stableId).trim()) return null;

  const location = recordObject(raw.location) || {};
  const gradeValue = text(firstValue(raw, ['evidence_grade', 'evidenceGrade', 'grade']));
  const grade = gradeValue?.toUpperCase();
  const referencesValue = firstValue(raw, ['source_references', 'references', 'sources', 'evidence_sources']);
  const aliasValue = firstValue(raw, ['aliases', 'name_variants', 'spellings']);
  const aliases = Array.isArray(aliasValue) ? aliasValue.map(text).filter((item): item is string => Boolean(item)) : [];
  const dateValue = firstValue(raw, ['date_of_death', 'dateOfDeath', 'death_date', 'date']);
  const dateObject = recordObject(dateValue);
  const dateOfDeath = text(dateValue) || (dateObject
    ? text(firstValue(dateObject, ['date', 'min', 'value', 'display']))
    : undefined);
  const statusValue = text(firstValue(raw, ['verification_status', 'verificationStatus', 'record_status', 'status']));
  const verifiedFlag = firstValue(raw, ['verified', 'is_verified', 'isVerified']);
  const verificationStatus = verifiedFlag === true ? 'verified' : statusValue;
  const city = nestedText(firstValue(raw, ['city', 'city_name']) ?? location.city, ['name_fa', 'name', 'fa', 'name_en']);
  const province = nestedText(firstValue(raw, ['province', 'province_name']) ?? location.province, ['name_fa', 'name', 'fa', 'name_en']);
  const profileUrl = text(firstValue(raw, ['source_url', 'original_url', 'profile_url', 'profileUrl', 'record_url', 'memorial_url', 'permalink', 'url']));
  const biography = text(firstValue(raw, ['biography', 'biography_fa', 'story_fa', 'story', 'narrative']));
  const biographyEn = text(firstValue(raw, ['biography_en', 'story_en', 'narrative_en']));
  const description = text(firstValue(raw, ['description', 'textual_description', 'circumstances', 'circumstances_fa']));
  const descriptionEn = text(firstValue(raw, ['description_en', 'textual_description_en', 'circumstances_en']));
  const textOnlyRaw = { ...raw };
  for (const key of Object.keys(textOnlyRaw)) {
    if (/(photo|portrait|avatar|image|gallery)/i.test(key)) delete textOnlyRaw[key];
  }

  return {
    ...textOnlyRaw,
    id: stableId,
    source_id: stableId,
    source_url: profileUrl,
    name_fa: text(firstValue(raw, ['name_fa', 'nameFa', 'full_name_fa', 'persian_name', 'name'])),
    name_en: text(firstValue(raw, ['name_en', 'nameEn', 'full_name_en', 'english_name'])),
    aliases,
    age: text(firstValue(raw, ['age', 'age_at_death', 'ageAtDeath'])),
    city,
    province,
    date_of_death: dateOfDeath,
    evidence_grade: grade && ['A', 'B', 'C', 'D'].includes(grade) ? grade as Memorial['evidence_grade'] : undefined,
    verification_status: verificationStatus,
    biography,
    biography_en: biographyEn,
    description,
    description_en: descriptionEn,
    source_references: sourceReferences(referencesValue),
  };
}

function normalizeSearch(value: string) {
  return value.normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u200c\s]+/g, ' ')
    .toLocaleLowerCase()
    .trim();
}

function formatDate(value?: string) {
  if (!value) return undefined;
  const parsed = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  }).format(parsed);
}

function gradeLabel(grade?: Memorial['evidence_grade']) {
  return grade ? `درجهٔ شواهد ${grade}` : undefined;
}

function verificationLabel(person: Memorial) {
  const status = person.verification_status?.toLocaleLowerCase();
  if (status && /government-list inclusion only|not independent verification/.test(status)) {
    return 'فقط درج در فهرست دولتی؛ تأیید مستقل هویت نیست';
  }
  if (person.evidence_grade === 'D') return 'سرنخ درجهٔ D · تأییدنشده';
  if (status && /verified|confirmed|تأیید/.test(status) && !/unverified|not verified|تأییدنشده|pending/.test(status)) {
    return 'تأییدشده در منبع';
  }
  if (status) return 'در انتظار تأیید';
  return 'وضعیت تأیید در منبع مشخص نشده';
}

function Profile({ person, onClose }: { person: Memorial; onClose: () => void }) {
  const place = [person.city, person.province].filter(Boolean).join('، ');
  const date = formatDate(person.date_of_death);
  const references = person.source_references || [];
  const displayName = person.name_fa || person.name_en;
  return <section className="profile-card text-profile" aria-label={displayName ? `یادمان ${displayName}` : `یادمان ${person.source_id}`}>
    <button className="close-profile" aria-label="بستن یادمان" onClick={onClose}><X size={18} /></button>
    <div className="profile-content">
      <div className="profile-eyebrow"><span className="tiny-star" /> نام درج‌شده در فهرست یادبود دولتی</div>
      {person.name_fa && <h2>{person.name_fa}</h2>}
      {person.name_en && <div className="latin-name" dir="ltr">{person.name_en}</div>}
      {!displayName && <div className="profile-id" dir="ltr">{person.source_id}</div>}
      <div className="verification-state" data-grade={person.evidence_grade || 'unknown'}>{verificationLabel(person)}</div>
      <div className="profile-facts">
        {person.age !== undefined && <div><span>سن</span><b>{person.age}</b></div>}
        {place && <div><span>شهر و استان</span><b>{place}</b></div>}
        {date && <div><span>تاریخ درگذشت</span><b dir="ltr">{date}</b></div>}
        {gradeLabel(person.evidence_grade) && <div><span>ارزیابی شواهد</span><b>{gradeLabel(person.evidence_grade)}</b></div>}
        <div><span>شناسهٔ ردیف منبع (موقت)</span><b dir="ltr">{person.source_id}</b></div>
      </div>
      {person.biography && <div className="story" dir="rtl">{person.biography}</div>}
      {person.biography_en && <div className="story" dir="ltr">{person.biography_en}</div>}
      {person.description && person.description !== person.biography && <div className="story" dir="rtl">{person.description}</div>}
      {person.description_en && <div className="story" dir="ltr">{person.description_en}</div>}
      {references.length > 0 && <div className="source-references">
        <h3>ارجاع‌های منبع</h3>
        {references.map((reference, index) => <a key={`${reference.url}-${index}`} href={reference.url} target="_blank" rel="noreferrer">
          {reference.title || reference.url} <ArrowUpRight size={13} />
        </a>)}
      </div>}
      {person.source_url && /^https?:\/\//i.test(person.source_url) && <a className="source-link" href={person.source_url} target="_blank" rel="noreferrer">
        مشاهدهٔ فهرست یادبود دولتی <ArrowUpRight size={14} />
      </a>}
    </div>
  </section>;
}

function ReportSheet({ summary, loadState, onClose }: {
  summary: DatasetSummary;
  loadState: LoadState;
  onClose: () => void;
}) {
  return <div className="sheet-backdrop" onClick={onClose}>
    <section className="report-sheet" onClick={(event) => event.stopPropagation()}>
      <button className="sheet-close" onClick={onClose} aria-label="بستن"><X size={17} /></button>
      <div className="profile-eyebrow"><span className="tiny-star" /> شفافیت داده‌ها</div>
      <h2>فهرست یادبود دولتی و وضعیت داده‌ها</h2>
      <p className="report-intro">این رکوردها از فهرست یادبود منتشرشده از سوی دولت ایران آمده‌اند؛ درج در فهرست، تأیید مستقل هویت نیست. هر ستاره از یک رکورد و شناسهٔ ردیف منبع آن ساخته می‌شود؛ شناسه اثبات هویت یکتا نیست و دادهٔ نمایشی یا نامِ حدسی اضافه نمی‌شود.</p>
      <div className="report-grid">
        <div><b>{summary.sourceRecordsDiscovered ?? '—'}</b><span>رکوردهای منبع کشف‌شده</span></div>
        <div><b>{summary.uniquePeople}</b><span>رکوردهای یکتای بارگذاری‌شده</span></div>
        <div><b>{summary.uniquePeople}</b><span>ستاره‌های داده‌محور</span></div>
        <div><b>{summary.recordsWithMissingFields}</b><span>رکورد با فیلدهای ناقص</span></div>
        <div><b>{summary.missingFieldValues}</b><span>مقدارِ فیلدِ در دسترس نیست</span></div>
        <div><b>{summary.duplicateIds}</b><span>شناسهٔ تکراری کنارگذاشته‌شده</span></div>
        <div><b>{summary.invalidIds}</b><span>رکورد بدون شناسه</span></div>
        <div><b>{summary.grades.A}</b><span>درجهٔ شواهد A</span></div>
        <div><b>{summary.grades.B}</b><span>درجهٔ شواهد B</span></div>
        <div><b>{summary.grades.C}</b><span>درجهٔ شواهد C</span></div>
        <div><b>{summary.grades.D}</b><span>درجهٔ D · سرنخ تأییدنشده</span></div>
        <div><b>{summary.grades.unknown}</b><span>بدون درجهٔ ثبت‌شده</span></div>
      </div>
      {loadState !== 'ready' && <div className="access-note"><CircleHelp size={17} /><span>
        {loadState === 'loading' ? 'در حال خواندن فایل محلی آرشیو…' : loadState === 'invalid'
          ? 'فایل آرشیو محلی قابل‌خواندن نیست؛ هیچ ستاره‌ای برای آن ساخته نشده است.'
          : 'فایل دادهٔ واقعی آرشیو در مسیر محلی موجود نیست. برای همین هیچ رکورد یا ستارهٔ ساختگی نمایش داده نمی‌شود.'}
      </span></div>}
      <a className="api-link" href="https://fa.wikisource.org/wiki/فهرست_دولتی_کشته‌شدگان_خیزش_۱۴۰۴_ایران" target="_blank" rel="noreferrer">
        فهرست یادبود دولتی (رونوشت ویکی‌سورس) <ArrowUpRight size={14} />
      </a>
    </section>
  </div>;
}

export default function App() {
  const [people, setPeople] = useState<Memorial[]>([]);
  const [summary, setSummary] = useState<DatasetSummary>(emptySummary);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Memorial | null>(null);
  const [showReport, setShowReport] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput.current?.focus();
      }
      if (event.key === 'Escape') { setQuery(''); setSelected(null); setShowReport(false); }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    let active = true;
    fetch(ARCHIVE_FILE).then(async (response) => {
      if (!response.ok) throw new Error('missing');
      const payload = await response.json() as unknown;
      const dataset = recordObject(payload);
      const rows = Array.isArray(payload) ? payload
        : Array.isArray(dataset?.records) ? dataset.records
          : Array.isArray(dataset?.data) ? dataset.data : null;
      if (!rows) throw new Error('invalid');

      const unique = new Map<string, Memorial>();
      let duplicateIds = 0;
      let invalidIds = 0;
      for (const row of rows) {
        const person = normalizeRecord(row);
        if (!person) { invalidIds++; continue; }
        const identity = String(person.source_id);
        const prior = unique.get(identity);
        if (prior) {
          duplicateIds++;
          unique.set(identity, mergeSameId(prior, person));
          continue;
        }
        unique.set(identity, person);
      }
      const loaded = [...unique.values()];
      const grades: DatasetSummary['grades'] = { A: 0, B: 0, C: 0, D: 0, unknown: 0 };
      let recordsWithMissingFields = 0;
      let missingFieldValues = 0;
      for (const person of loaded) {
        if (person.evidence_grade) grades[person.evidence_grade]++;
        else grades.unknown++;
        const requiredValues = [
          Boolean(person.name_fa || person.name_en), Boolean(person.age), Boolean(person.city || person.province),
          Boolean(person.date_of_death), Boolean(person.evidence_grade), Boolean(person.biography || person.biography_en || person.description || person.description_en),
        ];
        const missing = requiredValues.filter((value) => !value).length;
        if (missing) recordsWithMissingFields++;
        missingFieldValues += missing;
      }
      const declaredValue = dataset?.source_total ?? dataset?.total_records;
      const declaredTotal = Number(declaredValue);
      const discovered = declaredValue !== undefined && declaredValue !== null &&
        Number.isSafeInteger(declaredTotal) && declaredTotal >= 0 ? declaredTotal : rows.length;
      if (!active) return;
      setPeople(loaded);
      setSummary({
        sourceRecordsDiscovered: discovered,
        uniquePeople: loaded.length,
        duplicateIds,
        invalidIds,
        recordsWithMissingFields,
        missingFieldValues,
        grades,
      });
      setLoadState('ready');
    }).catch((error: unknown) => {
      if (!active) return;
      setLoadState(error instanceof Error && error.message === 'invalid' ? 'invalid' : 'missing');
    });
    return () => { active = false; };
  }, []);

  const results = useMemo(() => {
    const needle = normalizeSearch(query);
    if (!needle) return [];
    return people.filter((person) => {
      const searchable = [person.name_fa, person.name_en, ...(person.aliases || []), person.city, person.province, person.source_id]
        .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
        .map(String).map(normalizeSearch);
      return searchable.some((value) => value.includes(needle));
    }).slice(0, 8);
  }, [people, query]);

  const openPerson = (person: Memorial) => {
    setSelected(person);
    setQuery('');
  };

  return <main className="experience" dir="rtl">
    <Galaxy people={people} selected={selected} onSelect={openPerson} />
    <div className="vignette" aria-hidden="true" />
    <header className="topbar">
      <a className="brand" href="#top" aria-label="نور، آغاز"><span className="brand-mark"><i /><i /><i /></span><span>نور</span><small>کهکشان یادبود</small></a>
      <div className="top-meta"><span className="live-dot" />{loadState === 'loading' ? 'در حال گشودن آسمان' : `${people.length.toLocaleString('fa-IR')} ستارهٔ ثبت‌شده`}<span className="meta-divider" /><button className="report-button" onClick={() => setShowReport(true)}>گزارش داده‌ها <ArrowUpRight size={14} /></button></div>
    </header>

    <section className="opening-copy" id="top">
      <div className="overline"><span /> یادبودِ زندگی‌های به‌یادماندنی <span /></div>
      <h1>هر ستاره، یک نام؛<br /><em>هر نام، یک زندگی</em></h1>
      <p>در وسعت این آسمان، هر نور به یک انسان واقعی تعلق دارد.</p>
    </section>

    <div className="galaxy-caption"><span className="caption-line" /> کهکشانِ یادِ ما <span className="caption-line" /></div>

    <section className="explore-tools" aria-label="جست‌وجوی نام‌ها">
      <label className="search-box">
        <Search size={17} strokeWidth={1.5} />
        <input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="جست‌وجو: فارسی، انگلیسی یا شناسه" aria-label="جست‌وجو در نام‌ها و شناسهٔ آرشیو" disabled={!people.length} />
        {query && <button className="clear-search" onClick={() => setQuery('')} aria-label="پاک کردن"><X size={15} /></button>}
        <kbd>⌘ K</kbd>
      </label>
      {query && <div className="search-results">
        {results.length ? results.map((person) => <button className="search-result" key={String(person.source_id)} onClick={() => openPerson(person)}>
          <span className="result-name">{person.name_fa || person.name_en || String(person.source_id)}<small>{person.name_fa && person.name_en ? person.name_en : person.source_id}</small></span><ArrowDownLeft size={15} />
        </button>) : <div className="no-results">{people.length ? 'نام یا شناسه‌ای با این عبارت پیدا نشد' : 'فایل محلی آرشیو هنوز در دسترس نیست'}</div>}
      </div>}
    </section>

    {people.length === 0 && <div className="empty-state"><span className="empty-orbit"><i /></span><div><b>{loadState === 'loading' ? 'در حال خواندن آرشیو اسامی' : 'فایل محلی آرشیو در دسترس نیست'}</b><p>تا زمان بارگذاری رکوردهای واقعی، هیچ نام یا ستارهٔ نمایشی ساخته نمی‌شود.</p></div><button onClick={() => setShowReport(true)}>وضعیت داده‌ها <ArrowUpRight size={14} /></button></div>}

    {selected && <div className="profile-transition"><Profile person={selected} onClose={() => setSelected(null)} /></div>}

    <footer className="bottom-bar">
      <div className="gesture-hint"><span className="drag-symbol">↔</span><span>برای چرخاندن، بکشید</span><i /><span>برای نزدیک‌شدن، پیمایش کنید</span></div>
      <div className="star-count"><span className="count-glow" />{people.length.toLocaleString('fa-IR')} <span>نام در این آسمان</span></div>
      <button className="scroll-cue" onClick={() => setShowReport(true)} aria-label="اطلاعات دربارهٔ یادمان"><CircleHelp size={17} /></button>
    </footer>

    {!selected && <div className="side-note"><span className="side-rule" /> GOVERNMENT-PUBLISHED MEMORIAL LIST</div>}
    {showReport && <ReportSheet summary={summary} loadState={loadState} onClose={() => setShowReport(false)} />}
  </main>;
}
