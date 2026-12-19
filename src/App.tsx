import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, RotateCcw, Search, X } from 'lucide-react';
import Galaxy from './Galaxy';
import type { Memorial, SourceReference } from './types';

const ARCHIVE_FILE = `${import.meta.env.BASE_URL}data/iran-massacre.json`;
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

function Profile({ person, onClose }: { person: Memorial; onClose: () => void }) {
  const displayName = person.name_fa || person.name_en || '';
  return <section className="profile-card name-only-profile" aria-label={displayName ? `یادمان ${displayName}` : 'یادمان'}>
    <button className="close-profile" aria-label="بستن یادمان" onClick={onClose}><X size={18} /></button>
    <div className="profile-content">
      {displayName && <h2>{displayName}</h2>}
    </div>
  </section>;
}

export default function App() {
  const [people, setPeople] = useState<Memorial[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [isZoomed, setIsZoomed] = useState(false);
  const [mobileQuiet, setMobileQuiet] = useState(false);
  const [cameraResetSignal, setCameraResetSignal] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Memorial | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 760px)');
    let timer: number | undefined;
    const scheduleQuietMode = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (mobile.matches) {
        setMobileQuiet(false);
        timer = window.setTimeout(() => setMobileQuiet(true), 2700);
      } else setMobileQuiet(false);
    };
    scheduleQuietMode();
    mobile.addEventListener('change', scheduleQuietMode);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      mobile.removeEventListener('change', scheduleQuietMode);
    };
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput.current?.focus();
      }
      if (event.key === 'Escape') { setQuery(''); setSelected(null); }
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
      for (const row of rows) {
        const person = normalizeRecord(row);
        if (!person) continue;
        const identity = String(person.source_id);
        const prior = unique.get(identity);
        if (prior) {
          unique.set(identity, mergeSameId(prior, person));
          continue;
        }
        unique.set(identity, person);
      }
      if (!active) return;
      setPeople([...unique.values()]);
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
  const resetCamera = () => {
    setSelected(null);
    setQuery('');
    setCameraResetSignal((signal) => signal + 1);
  };

  return <main className={`experience${isZoomed ? ' zoomed-in' : ''}${mobileQuiet ? ' mobile-quiet' : ''}`} dir="rtl">
    <Galaxy people={people} selected={selected} onSelect={openPerson} onZoomChange={setIsZoomed} resetSignal={cameraResetSignal} />
    <div className="vignette" aria-hidden="true" />
    <header className="topbar">
      <a className="brand" href="#top" aria-label="نور، آغاز"><span className="brand-mark"><i /><i /><i /></span><span>نور</span><small>جاویدنام‌های ابدی</small></a>
      <button className="view-reset-button" onClick={resetCamera} aria-label="بازگشت دوربین به نمای آغازین" title="بازگشت دوربین به نمای آغازین"><RotateCcw size={15} /></button>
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
        <input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="جست‌وجوی نام" aria-label="جست‌وجو در نام‌ها" disabled={!people.length} />
        {query && <button className="clear-search" onClick={() => setQuery('')} aria-label="پاک کردن"><X size={15} /></button>}
        <kbd>⌘ K</kbd>
      </label>
      {query && <div className="search-results">
        {results.length ? results.map((person) => <button className="search-result" key={String(person.source_id)} onClick={() => openPerson(person)}>
          <span className="result-name">{person.name_fa || person.name_en || '—'}</span><ArrowDownLeft size={15} />
        </button>) : <div className="no-results">{people.length ? 'نام یا شناسه‌ای با این عبارت پیدا نشد' : 'فایل محلی آرشیو هنوز در دسترس نیست'}</div>}
      </div>}
    </section>

    {people.length === 0 && <div className="empty-state"><span className="empty-orbit"><i /></span><div><b>{loadState === 'loading' ? 'در حال خواندن آرشیو اسامی' : 'فایل محلی آرشیو در دسترس نیست'}</b><p>تا زمان بارگذاری آرشیو، نام یا ستاره‌ای نمایش داده نمی‌شود.</p></div></div>}

    {selected && <div className="profile-transition"><Profile person={selected} onClose={() => setSelected(null)} /></div>}

    <footer className="bottom-bar">
      <div className="gesture-hint"><span className="drag-symbol">↔</span><span>برای چرخاندن، بکشید</span><i /><span>برای نزدیک‌شدن، پیمایش کنید</span></div>
    </footer>

  </main>;
}
