export type EvidenceGrade = 'A' | 'B' | 'C' | 'D';

export interface SourceReference {
  title?: string;
  url: string;
}

/** Normalized text-only record from The Iran Massacre names archive. */
export interface Memorial {
  id: string | number;
  source_id: string | number;
  source_url?: string;
  name_fa?: string;
  name_en?: string;
  aliases?: string[];
  age?: string | number;
  city?: string;
  province?: string;
  date_of_death?: string;
  evidence_grade?: EvidenceGrade;
  verification_status?: string;
  biography?: string;
  biography_en?: string;
  description?: string;
  description_en?: string;
  source_references?: SourceReference[];
  [key: string]: unknown;
}

export interface Dataset {
  source?: string;
  source_total?: number;
  total_records?: number;
  imported_at?: string;
  records?: unknown[];
  data?: unknown[];
}

export interface DatasetSummary {
  sourceRecordsDiscovered: number | null;
  uniquePeople: number;
  duplicateIds: number;
  invalidIds: number;
  recordsWithMissingFields: number;
  missingFieldValues: number;
  grades: Record<'A' | 'B' | 'C' | 'D' | 'unknown', number>;
}
