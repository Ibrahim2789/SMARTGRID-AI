import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import ExcelJS from 'exceljs';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Columns3,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileWarning,
  History,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
  X
} from 'lucide-react';
import { institutionalStore } from '../data/store';
import { getStoredUser, fetchInstitutionWorkspace } from '../services/votingApi';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  FormField,
  IconButton,
  ProgressBar,
  Select,
  Textarea
} from './ui';
import {
  commitImportBackendApi,
  fetchImportHistoryBackendApi,
  fetchImportTemplateApi,
  ImportApiError,
  ImportHistoryEntry,
  validateImportBackendApi
} from '../services/importApi';
import {
  buildErrorReportCsv,
  CATEGORY_SCHEMAS,
  ColumnMappingDetail,
  CsvFormatError,
  detectImportColumnMappings,
  DuplicateHandlingMode,
  generateTemplateCsv,
  ImportCategory,
  MAX_CSV_FILE_BYTES,
  parseCsvTextStrict,
  ValidatedRow,
  ValidationReport
} from '../utils/csvImport';

export type { ImportCategory };

interface DataImportWizardProps {
  onClose?: () => void;
  onSuccess?: (summary: string) => void;
  defaultCategory?: ImportCategory;
}

type WizardStep = 'category' | 'upload' | 'mapping' | 'preview' | 'results';
type RowFilter = 'all' | 'error' | 'warning' | 'duplicate' | 'ready';

const CALM_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const CATEGORY_ORDER: ImportCategory[] = [
  'departments',
  'rooms',
  'laboratories',
  'instructors',
  'courses',
  'cohorts',
  'enrollments',
  'course_assignments',
  'all'
];

interface StepMeta {
  id: WizardStep;
  num: number;
  label: string;
  eyebrow: string;
  heading: string;
}

const STEP_LABELS: StepMeta[] = [
  {
    id: 'category',
    num: 1,
    label: 'Dataset Category',
    eyebrow: 'Schema Selection',
    heading: 'Select Dataset'
  },
  {
    id: 'upload',
    num: 2,
    label: 'Upload File',
    eyebrow: 'Source File',
    heading: 'Upload CSV or Excel File'
  },
  {
    id: 'mapping',
    num: 3,
    label: 'Map Columns',
    eyebrow: 'Field Mapping',
    heading: 'Map Columns'
  },
  {
    id: 'preview',
    num: 4,
    label: 'Validate & Duplicates',
    eyebrow: 'Validation',
    heading: 'Validate & Preview'
  },
  {
    id: 'results',
    num: 5,
    label: 'Import Summary',
    eyebrow: 'Completed',
    heading: 'Import Summary'
  }
];

const stepperContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.06
    }
  }
};

const stepperItemVariants = {
  hidden: { opacity: 0, x: -10 },
  visible: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.28, ease: CALM_EASE }
  }
};

function triggerCsvDownload(fileName: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function excelCellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map(part =>
          typeof part === 'object' && part && 'text' in part
            ? String((part as { text: unknown }).text ?? '')
            : ''
        )
        .join('')
        .trim();
    }
    if ('text' in obj) return String(obj.text ?? '').trim();
    if ('result' in obj) return String(obj.result ?? '').trim();
  }
  return String(value).trim();
}

function extractSheetTable(worksheet: ExcelJS.Worksheet): { headers: string[]; rows: string[][] } {
  const matrix: string[][] = [];
  let maxCols = 0;

  worksheet.eachRow({ includeEmpty: false }, row => {
    const rawValues = row.values;
    const cells: string[] = [];
    if (Array.isArray(rawValues)) {
      for (let c = 1; c < rawValues.length; c++) {
        cells.push(excelCellToString(rawValues[c]));
      }
    }
    if (cells.some(cell => cell !== '')) {
      maxCols = Math.max(maxCols, cells.length);
      matrix.push(cells);
    }
  });

  if (matrix.length === 0) {
    throw new CsvFormatError(`Worksheet "${worksheet.name}" is empty.`);
  }

  const rawHeaders = matrix[0].slice(0, maxCols).map((h, i) => h.trim() || `Column_${i + 1}`);
  while (rawHeaders.length < maxCols) {
    rawHeaders.push(`Column_${rawHeaders.length + 1}`);
  }
  const seen = new Map<string, number>();
  const uniqueHeaders = rawHeaders.map(h => {
    const cnt = (seen.get(h) || 0) + 1;
    seen.set(h, cnt);
    return cnt === 1 ? h : `${h} (${cnt})`;
  });

  const dataRows = matrix.slice(1).filter(r => r.some(c => c !== ''));
  if (dataRows.length === 0) {
    throw new CsvFormatError(
      `Worksheet "${worksheet.name}" has column headers but 0 data rows.`
    );
  }

  const normalizedRows = dataRows.map(r => {
    const padded = r.slice(0, uniqueHeaders.length);
    while (padded.length < uniqueHeaders.length) padded.push('');
    return padded;
  });

  return { headers: uniqueHeaders, rows: normalizedRows };
}

function makeIdempotencyKey(
  category: string,
  fileName: string,
  rowCount: number
): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `imp-${category}-${rowCount}-${fileName.slice(0, 12).replace(/[^a-zA-Z0-9]/g, '')}-${Date.now()}-${rand}`;
}

export const DataImportWizard: React.FC<DataImportWizardProps> = ({
  onClose,
  onSuccess,
  defaultCategory = 'courses'
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const currentUser = getStoredUser();

  const [activeTab, setActiveTab] = useState<'wizard' | 'history'>('wizard');
  const [step, setStep] = useState<WizardStep>('category');
  const [category, setCategory] = useState<ImportCategory>(
    CATEGORY_SCHEMAS[defaultCategory] ? defaultCategory : 'courses'
  );

  // Source data state
  const [fileName, setFileName] = useState<string>('');
  const [rawCsvText, setRawCsvText] = useState<string>('');
  const [pasteInput, setPasteInput] = useState<string>('');
  const [showPasteBox, setShowPasteBox] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    active: boolean;
    fileName: string;
    readPct: number | null;
    stage: string;
  } | null>(null);

  // Workbook multi-sheet state (.xlsx)
  const [sheetTables, setSheetTables] = useState<
    Record<string, { headers: string[]; rows: string[][] }>
  >({});
  const [activeSheetName, setActiveSheetName] = useState<string>('');

  // Parsed tabular data & mapping state
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [columnMappings, setColumnMappings] = useState<Record<string, string>>({});

  // Validation & Duplicate handling state
  const [duplicateMode, setDuplicateMode] = useState<DuplicateHandlingMode>('skip');
  const [atomicMode, setAtomicMode] = useState<boolean>(false);
  const [confirmUpdates, setConfirmUpdates] = useState<boolean>(false);
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);
  const [backendErrorCsv, setBackendErrorCsv] = useState<string>('');
  const [validationModeNote, setValidationModeNote] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');

  // Commit & Result state
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [isCommitting, setIsCommitting] = useState<boolean>(false);
  const isCommittingRef = useRef<boolean>(false);
  const [commitStage, setCommitStage] = useState<'importing' | 'confirming' | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [commitResult, setCommitResult] = useState<{
    status: 'completed' | 'partial' | 'failed' | 'rolled_back';
    message: string;
    persistenceMode: 'supabase' | 'local_fallback';
    idempotentReplay: boolean;
    durationMs: number;
    counts: {
      totalRows: number;
      created: number;
      matched?: number;
      updated: number;
      skipped: number;
      failed: number;
    };
    errorCsv: string;
  } | null>(null);

  // History state
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyEntries, setHistoryEntries] = useState<ImportHistoryEntry[]>([]);

  useEffect(() => {
    bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step, activeTab]);

  const mappingResult = useMemo(
    () =>
      headers.length > 0
        ? detectImportColumnMappings(headers, category, columnMappings)
        : null,
    [headers, category, columnMappings]
  );

  const handleSelectCategory = (nextCat: ImportCategory) => {
    setCategory(nextCat);
    setParseError(null);
    setCommitError(null);
    if (headers.length > 0) {
      const detected = detectImportColumnMappings(headers, nextCat);
      setColumnMappings(detected.mapping);
      setValidationReport(null);
    }
  };

  const handleDownloadTemplate = async (targetCat: ImportCategory) => {
    setParseError(null);
    const fallbackCsv = generateTemplateCsv(targetCat);
    const fallbackName = `smartgrid_${targetCat}_template.csv`;
    if (currentUser?.token) {
      try {
        const res = await fetchImportTemplateApi(currentUser, targetCat);
        triggerCsvDownload(res.fileName || fallbackName, res.csvText || fallbackCsv);
        return;
      } catch {
        // Fallback safely to identical local template generator
      }
    }
    triggerCsvDownload(fallbackName, fallbackCsv);
  };

  const applyParsedTable = (
    name: string,
    parsedHeaders: string[],
    parsedRows: string[][],
    rawCsv: string
  ) => {
    const detected = detectImportColumnMappings(parsedHeaders, category);
    setFileName(name);
    setRawCsvText(rawCsv);
    setHeaders(parsedHeaders);
    setRows(parsedRows);
    setColumnMappings(detected.mapping);
    setValidationReport(null);
    setBackendErrorCsv('');
    setConfirmUpdates(false);
    setCommitError(null);
    setParseError(null);
    setIdempotencyKey(makeIdempotencyKey(category, name, parsedRows.length));
    setStep('mapping');
  };

  const readFileWithProgress = (
    file: File,
    asArrayBuffer: boolean,
    onProgress: (pct: number) => void
  ): Promise<string | ArrayBuffer> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onprogress = evt => {
        if (evt.lengthComputable && evt.total > 0) {
          const ratio = Math.min(1, evt.loaded / evt.total);
          onProgress(Math.round(ratio * 100));
        }
      };
      reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
      reader.onload = () => {
        if (reader.result === null) {
          reject(new Error(`"${file.name}" could not be read.`));
          return;
        }
        onProgress(100);
        resolve(reader.result);
      };
      if (asArrayBuffer) {
        reader.readAsArrayBuffer(file);
      } else {
        reader.readAsText(file, 'utf-8');
      }
    });
  };

  const handleFileUpload = async (file: File) => {
    setParseError(null);
    setCommitError(null);
    setSheetTables({});
    setActiveSheetName('');

    const lowerName = file.name.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx');
    const isDelimited =
      lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt');

    if (!isExcel && !isDelimited) {
      setParseError(
        `Unsupported file format "${file.name}". Please upload a .csv, .tsv, or .xlsx file.`
      );
      return;
    }

    if (file.size === 0) {
      setParseError(`"${file.name}" is empty (0 bytes).`);
      return;
    }

    if (file.size > MAX_CSV_FILE_BYTES) {
      setParseError(
        `"${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 5 MB upload limit.`
      );
      return;
    }

    setUploadProgress({
      active: true,
      fileName: file.name,
      readPct: 0,
      stage: 'Reading file...'
    });

    if (isExcel) {
      try {
        const buffer = (await readFileWithProgress(file, true, pct => {
          setUploadProgress({
            active: true,
            fileName: file.name,
            readPct: pct,
            stage: 'Reading file...'
          });
        })) as ArrayBuffer;

        setUploadProgress({
          active: true,
          fileName: file.name,
          readPct: null,
          stage: 'Parsing workbook & detecting columns...'
        });

        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer);
        if (workbook.worksheets.length === 0) {
          setUploadProgress(null);
          setParseError('Excel workbook contains no readable worksheets.');
          return;
        }
        const tables: Record<string, { headers: string[]; rows: string[][] }> = {};
        const errors: string[] = [];
        for (const ws of workbook.worksheets) {
          try {
            tables[ws.name] = extractSheetTable(ws);
          } catch (err) {
            errors.push((err as Error).message);
          }
        }
        const validSheetNames = Object.keys(tables);
        if (validSheetNames.length === 0) {
          setUploadProgress(null);
          setParseError(errors[0] || 'No valid data rows found in any worksheet.');
          return;
        }
        const preferred =
          validSheetNames.find(n => n.toLowerCase().includes(category.replace('_', ''))) ||
          validSheetNames[0];

        setUploadProgress({
          active: true,
          fileName: file.name,
          readPct: null,
          stage: 'Mapping fields & preparing preview...'
        });

        setSheetTables(tables);
        setActiveSheetName(preferred);
        applyParsedTable(
          `${file.name} (${preferred})`,
          tables[preferred].headers,
          tables[preferred].rows,
          ''
        );
        setUploadProgress(null);
      } catch (err) {
        setUploadProgress(null);
        setParseError(
          `Could not parse Excel workbook: ${(err as Error).message || 'corrupted .xlsx file'}.`
        );
      }
      return;
    }

    try {
      const text = (await readFileWithProgress(file, false, pct => {
        setUploadProgress({
          active: true,
          fileName: file.name,
          readPct: pct,
          stage: 'Reading file...'
        });
      })) as string;

      setUploadProgress({
        active: true,
        fileName: file.name,
        readPct: null,
        stage: 'Parsing rows & detecting columns...'
      });
      const parsed = parseCsvTextStrict(text);
      applyParsedTable(file.name, parsed.headers, parsed.rows, text);
      setUploadProgress(null);
    } catch (err) {
      setUploadProgress(null);
      setParseError((err as Error).message || 'Unable to parse CSV file.');
    }
  };

  const handleParsePastedText = async () => {
    setParseError(null);
    setSheetTables({});
    setActiveSheetName('');
    setUploadProgress({
      active: true,
      fileName: 'pasted_data.csv',
      readPct: null,
      stage: 'Parsing rows & detecting columns...'
    });
    try {
      const parsed = parseCsvTextStrict(pasteInput);
      applyParsedTable('pasted_data.csv', parsed.headers, parsed.rows, pasteInput);
      setUploadProgress(null);
      setShowPasteBox(false);
    } catch (err) {
      setUploadProgress(null);
      setParseError((err as Error).message || 'Unable to parse pasted data.');
    }
  };

  const handleSwitchExcelSheet = (sheetName: string) => {
    const tbl = sheetTables[sheetName];
    if (!tbl) return;
    setActiveSheetName(sheetName);
    const baseName = fileName.replace(/\s+\([^)]+\)$/, '');
    const detected = detectImportColumnMappings(tbl.headers, category);
    setFileName(`${baseName} (${sheetName})`);
    setHeaders(tbl.headers);
    setRows(tbl.rows);
    setColumnMappings(detected.mapping);
    setValidationReport(null);
    setIdempotencyKey(makeIdempotencyKey(category, `${baseName}_${sheetName}`, tbl.rows.length));
  };

  const handleManualColumnChange = (csvHeader: string, newTarget: string) => {
    setColumnMappings(prev => ({
      ...prev,
      [csvHeader]: newTarget
    }));
  };

  const runValidation = async (targetMode: DuplicateHandlingMode = duplicateMode) => {
    if (headers.length === 0 || rows.length === 0) return;
    setIsValidating(true);
    setCommitError(null);
    setValidationModeNote(null);

    const activeMap = mappingResult?.mapping || columnMappings;

    if (!currentUser?.token) {
      setCommitError(
        'Sign in with an institutional administrator account to validate CSV rows against live Supabase constraints.'
      );
      setIsValidating(false);
      return;
    }

    try {
      const remote = await validateImportBackendApi(currentUser, {
        category,
        duplicateMode: targetMode,
        institutionId: institutionalStore.getCurrentInstitutionId(),
        csvText: rawCsvText || undefined,
        headers: rawCsvText ? undefined : headers,
        rows: rawCsvText ? undefined : rows,
        columnMappings: activeMap
      });
      setValidationReport(remote);
      setBackendErrorCsv(remote.errorCsv || '');
      setValidationModeNote('Validated against live Supabase PostgreSQL database and foreign keys.');
    } catch (err) {
      setCommitError(
        err instanceof Error
          ? err.message
          : 'Live Supabase validation failed. Check database connection and retry.'
      );
      setValidationReport(null);
      setValidationModeNote(null);
    } finally {
      setIsValidating(false);
    }
  };

  const handleProceedToValidation = async () => {
    if (!mappingResult) return;
    if (
      mappingResult.missingRequiredFields.length > 0 ||
      mappingResult.conflictingMappings.length > 0
    ) {
      return;
    }
    setStep('preview');
    await runValidation(duplicateMode);
  };

  const handleChangeDuplicateMode = async (nextMode: DuplicateHandlingMode) => {
    setDuplicateMode(nextMode);
    setConfirmUpdates(false);
    setCommitError(null);
    await runValidation(nextMode);
  };

  const filteredRows: ValidatedRow[] = useMemo(() => {
    if (!validationReport) return [];
    const list = validationReport.rows;
    if (rowFilter === 'all') return list;
    if (rowFilter === 'error') return list.filter(r => r.status === 'error');
    if (rowFilter === 'warning') {
      return list.filter(r => r.status === 'warning' || r.warnings.length > 0);
    }
    if (rowFilter === 'duplicate') {
      return list.filter(
        r =>
          r.status === 'duplicate_skip' ||
          r.status === 'duplicate_update' ||
          r.errors.some(e => e.kind === 'duplicate')
      );
    }
    return list.filter(r => r.status === 'ready');
  }, [validationReport, rowFilter]);

  const handleDownloadErrors = () => {
    if (!validationReport) return;
    const csv =
      backendErrorCsv || buildErrorReportCsv(validationReport.headers, validationReport.rows);
    const cleanBase = (fileName || category).replace(/\.[^.]+$/, '');
    triggerCsvDownload(`${cleanBase}_errors.csv`, csv);
  };

  const handleCommitImport = async () => {
    if (!validationReport || isCommitting || isCommittingRef.current) return;
    if (!validationReport.canProceed) return;
    if (atomicMode && validationReport.summary.errorRows > 0) return;
    if (
      duplicateMode === 'update' &&
      validationReport.summary.updateCount > 0 &&
      !confirmUpdates
    ) {
      return;
    }

    if (!currentUser?.token) {
      setCommitError(
        'Sign in with an institutional administrator account to import data into Supabase.'
      );
      return;
    }

    isCommittingRef.current = true;
    setIsCommitting(true);
    setCommitError(null);
    setCommitStage('importing');

    const activeMap = mappingResult?.mapping || columnMappings;
    const effectiveKey =
      idempotencyKey || makeIdempotencyKey(category, fileName || category, rows.length);
    setIdempotencyKey(effectiveKey);

    const instId = institutionalStore.getCurrentInstitutionId();

    try {
      const res = await commitImportBackendApi(currentUser, {
        category,
        duplicateMode,
        institutionId: instId,
        fileName: fileName || `${category}.csv`,
        confirmUpdates,
        atomic: atomicMode,
        idempotencyKey: effectiveKey,
        csvText: rawCsvText || undefined,
        headers: rawCsvText ? undefined : headers,
        rows: rawCsvText ? undefined : rows,
        columnMappings: activeMap
      });

      setCommitStage('confirming');
      const freshWorkspace = await fetchInstitutionWorkspace(currentUser, instId);
      institutionalStore.hydrateFromWorkspacePayload(instId, freshWorkspace, currentUser.id);

      const statusVal: 'completed' | 'partial' =
        res.counts.failed > 0 ? 'partial' : 'completed';

      setCommitResult({
        status: statusVal,
        message:
          res.message ||
          `Imported ${res.counts.created} new, matched ${res.counts.matched ?? 0}, updated ${res.counts.updated}, skipped ${res.counts.skipped}, rejected ${res.counts.failed} rows.`,
        persistenceMode: 'supabase',
        idempotentReplay: Boolean(res.idempotentReplay),
        durationMs: res.durationMs,
        counts: {
          ...res.counts,
          matched: res.counts.matched ?? 0
        },
        errorCsv: res.errorCsv || ''
      });
      setStep('results');
      onSuccess?.(res.message);
    } catch (err) {
      setCommitError(
        (err as Error).message ||
          'Backend import rejected or rolled back cleanly. No partial records were stored.'
      );
    } finally {
      isCommittingRef.current = false;
      setIsCommitting(false);
      setCommitStage(null);
    }
  };

  const loadImportHistory = async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    const localRecords: ImportHistoryEntry[] = (institutionalStore.get().importHistory || []).map(
      rec => ({
        id: rec.id,
        institutionId: rec.institutionId,
        userId: null,
        userName: rec.userName,
        userEmail: rec.userEmail,
        category: rec.category,
        fileName: rec.fileName,
        duplicateMode: rec.duplicateMode,
        status: rec.status,
        totalRows: rec.totalRows,
        createdCount: rec.createdCount,
        updatedCount: rec.updatedCount,
        skippedCount: rec.skippedCount,
        failedCount: rec.failedCount,
        durationMs: rec.durationMs,
        errorSummary: [],
        createdAt: rec.createdAt
      })
    );

    if (!currentUser?.token) {
      setHistoryEntries(localRecords);
      setHistoryLoading(false);
      return;
    }

    try {
      const remote = await fetchImportHistoryBackendApi(
        currentUser,
        institutionalStore.getCurrentInstitutionId(),
        30
      );
      const seenIds = new Set(remote.map(r => r.id));
      const merged = [...remote, ...localRecords.filter(l => !seenIds.has(l.id))];
      setHistoryEntries(merged);
    } catch (err) {
      setHistoryEntries(localRecords);
      if (!(err instanceof ImportApiError && err.status === 503)) {
        setHistoryError((err as Error).message);
      }
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'history') {
      void loadImportHistory();
    }
  }, [activeTab]);

  const resetForAnotherImport = () => {
    setStep('category');
    setFileName('');
    setRawCsvText('');
    setHeaders([]);
    setRows([]);
    setColumnMappings({});
    setValidationReport(null);
    setCommitResult(null);
    setCommitError(null);
    setParseError(null);
    setConfirmUpdates(false);
    setSheetTables({});
    setActiveSheetName('');
  };

  const canAdvanceFromMapping =
    Boolean(mappingResult) &&
    mappingResult!.missingRequiredFields.length === 0 &&
    mappingResult!.conflictingMappings.length === 0 &&
    rows.length > 0;

  const canExecuteCommit =
    Boolean(validationReport) &&
    validationReport!.canProceed &&
    !(atomicMode && validationReport!.summary.errorRows > 0) &&
    !(
      duplicateMode === 'update' &&
      validationReport!.summary.updateCount > 0 &&
      !confirmUpdates
    ) &&
    !isValidating &&
    !isCommitting;

  const currentSchema = CATEGORY_SCHEMAS[category];
  const activeStepIdx = STEP_LABELS.findIndex(s => s.id === step);
  const currentStepMeta = STEP_LABELS[activeStepIdx] || STEP_LABELS[0];
  const progressFraction = (activeStepIdx + 1) / STEP_LABELS.length;
  const institutionName =
    institutionalStore.get().institutionProfile?.name || 'SmartGrid University';

  const stepIcons = [Layers, Upload, Columns3, FileCheck2, CheckCircle2];

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5 bg-[#062b42]/45 backdrop-blur-[3px]"
        role="dialog"
        aria-modal="true"
        aria-label="Academic CSV Data Import System"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.28, ease: CALM_EASE }}
          className="w-full max-w-6xl h-[min(90vh,780px)] flex flex-col lg:flex-row bg-white border border-[#062b42]/14 rounded-[26px] shadow-[0_32px_80px_-24px_rgba(6,43,66,0.42)] overflow-hidden text-[#062b42]"
        >
          {/* =========================================================
              LEFT CALM GUIDED STEP RAIL (Desktop, matches Academic Setup Dialog)
             ========================================================= */}
          <aside className="hidden lg:flex lg:w-[272px] shrink-0 flex-col justify-between bg-[#fcf7f1] border-r border-[#062b42]/10 p-6">
            <div className="space-y-6">
              {/* Workspace Header */}
              <div className="space-y-1.5 pb-5 border-b border-[#062b42]/10">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[#062b42] text-[#f9f0e5] flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-mono-tabular uppercase tracking-[0.08em] text-[#ff4a22] font-semibold">
                      Bulk CSV Import
                    </div>
                    <div className="text-sm font-semibold text-[#062b42] truncate">
                      {institutionName}
                    </div>
                  </div>
                </div>
              </div>

              {/* Vertical Stepper */}
              <motion.nav
                aria-label="Import Wizard Steps"
                variants={stepperContainerVariants}
                initial="hidden"
                animate="visible"
                className="space-y-1.5"
              >
                {STEP_LABELS.map((item, idx) => {
                  const Icon = stepIcons[idx];
                  const isCurrent = activeTab === 'wizard' && item.id === step;
                  const isDone =
                    idx < activeStepIdx || (step === 'results' && item.id === 'results');
                  const canJumpBack =
                    activeTab === 'history'
                      ? idx <= activeStepIdx && !(idx > 1 && headers.length === 0)
                      : idx < activeStepIdx && step !== 'results';

                  return (
                    <motion.button
                      key={item.id}
                      type="button"
                      variants={stepperItemVariants}
                      disabled={!canJumpBack && !isCurrent}
                      onClick={() => {
                        if (activeTab === 'history') {
                          setActiveTab('wizard');
                        }
                        if (canJumpBack) {
                          setStep(item.id);
                        }
                      }}
                      className={`relative w-full text-left px-3 py-2.5 rounded-2xl flex items-center gap-3 transition-colors group ${
                        canJumpBack || isCurrent ? 'cursor-pointer' : 'cursor-default opacity-75'
                      }`}
                    >
                      {isCurrent && (
                        <motion.div
                          layoutId="csv-import-rail-active"
                          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                          className="absolute inset-0 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_4px_14px_-6px_rgba(6,43,66,0.12)]"
                        />
                      )}

                      <div
                        className={`relative z-10 w-7 h-7 rounded-xl flex items-center justify-center text-xs font-mono-tabular transition-colors shrink-0 ${
                          isCurrent
                            ? 'bg-[#062b42] text-[#f9f0e5]'
                            : isDone
                            ? 'bg-[#c9fcff] text-[#062b42]'
                            : 'bg-[#f3e6d6] text-[#062b42]/68'
                        }`}
                      >
                        {isDone && !isCurrent ? (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        ) : (
                          <Icon className="w-3.5 h-3.5" />
                        )}
                      </div>

                      <div className="relative z-10 min-w-0">
                        <div
                          className={`text-xs font-semibold truncate ${
                            isCurrent || isDone ? 'text-[#062b42]' : 'text-[#062b42]/65'
                          }`}
                        >
                          {item.label}
                        </div>
                      </div>
                    </motion.button>
                  );
                })}
              </motion.nav>

              {/* History Quick Access */}
              <div className="pt-4 border-t border-[#062b42]/10">
                <button
                  type="button"
                  onClick={() =>
                    setActiveTab(prev => (prev === 'history' ? 'wizard' : 'history'))
                  }
                  className={`w-full px-3 py-2.5 rounded-2xl flex items-center justify-between text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'history'
                      ? 'bg-white text-[#062b42] border border-[#062b42]/14 shadow-[0_4px_14px_-6px_rgba(6,43,66,0.12)]'
                      : 'text-[#062b42]/72 hover:text-[#062b42] hover:bg-white/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <History className="w-4 h-4 shrink-0" />
                    <span>Import History</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#062b42]/50" />
                </button>
              </div>
            </div>

            {/* Bottom Progress & Selection Status */}
            <div className="pt-5 border-t border-[#062b42]/10 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#062b42]/68">
                <span>
                  {activeTab === 'history'
                    ? 'Audit History'
                    : step === 'results'
                    ? 'Completed'
                    : `Step ${activeStepIdx + 1} of ${STEP_LABELS.length}`}
                </span>
                <span>
                  {activeTab === 'history'
                    ? 'Logs'
                    : `${Math.round(progressFraction * 100)}%`}
                </span>
              </div>
              <ProgressBar
                value={activeTab === 'history' ? 100 : progressFraction * 100}
                size="sm"
                tone="navy"
              />
              <p className="text-[11px] text-[#062b42]/68 leading-relaxed truncate">
                Dataset: <span className="font-semibold text-[#062b42]">{currentSchema.title}</span>
              </p>
            </div>
          </aside>

          {/* =========================================================
              MOBILE TOP STEP STRIP (Below lg)
             ========================================================= */}
          <div className="lg:hidden bg-[#fcf7f1] border-b border-[#062b42]/12 px-4 py-3 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-[#062b42] text-[#f9f0e5] flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#062b42] truncate">
                    {institutionName} · Bulk Import
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#062b42]/65">
                    {activeTab === 'history'
                      ? 'Import Audit History'
                      : `Step ${activeStepIdx + 1} of ${STEP_LABELS.length} · ${currentStepMeta.label}`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() =>
                    setActiveTab(prev => (prev === 'history' ? 'wizard' : 'history'))
                  }
                >
                  {activeTab === 'history' ? 'Wizard' : 'History'}
                </Button>
                {onClose && (
                  <IconButton
                    aria-label="Close import modal"
                    variant="outline"
                    size="sm"
                    onClick={onClose}
                    icon={<X className="w-4 h-4" />}
                  />
                )}
              </div>
            </div>

            {activeTab === 'wizard' && (
              <div className="grid grid-cols-5 gap-1.5">
                {STEP_LABELS.map((item, idx) => {
                  const isCurrent = item.id === step;
                  const isDone = idx < activeStepIdx || step === 'results';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={idx >= activeStepIdx || step === 'results'}
                      onClick={() => {
                        if (idx < activeStepIdx && step !== 'results') setStep(item.id);
                      }}
                      className={`h-7 rounded-xl text-[11px] font-mono-tabular font-semibold transition-colors ${
                        isCurrent
                          ? 'bg-[#062b42] text-[#f9f0e5]'
                          : isDone
                          ? 'bg-[#c9fcff] text-[#062b42] cursor-pointer'
                          : 'bg-white text-[#062b42]/55 border border-[#062b42]/12'
                      }`}
                    >
                      {isDone && !isCurrent ? '✓' : item.num}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* =========================================================
              RIGHT WORKSPACE PANE
             ========================================================= */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
            {/* Desktop Step Header */}
            <header className="hidden lg:flex items-start justify-between gap-4 px-8 pt-6 pb-4 border-b border-[#062b42]/10 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-mono-tabular uppercase tracking-[0.08em] text-[#ff4a22] font-semibold">
                  {activeTab === 'history'
                    ? 'Audit Trail'
                    : `Step ${activeStepIdx + 1} of ${STEP_LABELS.length} · ${currentStepMeta.eyebrow}`}
                </div>
                <h2 className="font-serif-editorial text-2xl text-[#062b42] font-normal mt-0.5">
                  {activeTab === 'history'
                    ? 'Import History'
                    : currentStepMeta.heading}
                </h2>
              </div>
              {onClose && (
                <IconButton
                  aria-label="Close import modal"
                  variant="outline"
                  size="sm"
                  onClick={onClose}
                  icon={<X className="w-4 h-4" />}
                />
              )}
            </header>

            {/* Scrollable Body */}
            <div
              ref={bodyScrollRef}
              className="flex-1 overflow-y-auto overflow-x-hidden px-5 sm:px-8 py-6 bg-white"
            >
              <AnimatePresence mode="wait">
                {activeTab === 'history' ? (
                  <motion.div
                    key="tab-history"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: CALM_EASE }}
                    className="space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-mono-tabular text-[#062b42]/68">
                        {historyEntries.length} recorded import batch
                        {historyEntries.length === 1 ? '' : 'es'}
                      </span>
                      <Button
                        variant="secondary"
                        size="xs"
                        loading={historyLoading}
                        loadingText="Refreshing..."
                        leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                        onClick={() => void loadImportHistory()}
                      >
                        Refresh
                      </Button>
                    </div>

                    {historyError && <Alert variant="warning">{historyError}</Alert>}

                    {historyLoading ? (
                      <TableSkeleton rows={5} columns={5} showToolbar={false} />
                    ) : historyEntries.length === 0 ? (
                      <div className="border border-dashed border-[#062b42]/20 rounded-2xl p-10 text-center space-y-2 bg-[#fcf7f1]">
                        <History className="w-7 h-7 text-[#ff4a22] mx-auto" />
                        <p className="text-sm font-semibold text-[#062b42]">
                          No imports recorded yet
                        </p>
                      </div>
                    ) : (
                      <div className="border border-[#062b42]/12 rounded-2xl overflow-x-auto bg-white">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#062b42]/12 bg-[#f9f0e5]/85 text-[#062b42]/72 text-[11px] uppercase tracking-[0.05em]">
                              <th className="py-2.5 px-3.5 font-semibold">Timestamp</th>
                              <th className="py-2.5 px-3.5 font-semibold">File</th>
                              <th className="py-2.5 px-3.5 font-semibold">Category</th>
                              <th className="py-2.5 px-3.5 font-semibold">Admin</th>
                              <th className="py-2.5 px-3.5 font-semibold">Mode</th>
                              <th className="py-2.5 px-3.5 font-semibold">Status</th>
                              <th className="py-2.5 px-3.5 font-semibold text-right">Created</th>
                              <th className="py-2.5 px-3.5 font-semibold text-right">Updated</th>
                              <th className="py-2.5 px-3.5 font-semibold text-right">Skipped</th>
                              <th className="py-2.5 px-3.5 font-semibold text-right">Failed</th>
                              <th className="py-2.5 px-3.5 font-semibold text-right">Duration</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#062b42]/8">
                            {historyEntries.map(item => (
                              <tr key={item.id} className="hover:bg-[#fcf7f1] transition-colors">
                                <td className="py-2.5 px-3.5 font-mono-tabular whitespace-nowrap text-[#062b42]/68">
                                  {new Date(item.createdAt).toLocaleString()}
                                </td>
                                <td className="py-2.5 px-3.5 font-medium text-[#062b42]">
                                  {item.fileName}
                                </td>
                                <td className="py-2.5 px-3.5 text-[#062b42]">
                                  {CATEGORY_SCHEMAS[item.category as ImportCategory]?.shortLabel ||
                                    item.category}
                                </td>
                                <td className="py-2.5 px-3.5 text-[#062b42]/70">{item.userName}</td>
                                <td className="py-2.5 px-3.5 capitalize text-[#062b42]/70">
                                  {item.duplicateMode}
                                </td>
                                <td className="py-2.5 px-3.5 font-medium">
                                  <Badge
                                    tone={
                                      item.status === 'completed'
                                        ? 'success'
                                        : item.status === 'partial'
                                        ? 'warning'
                                        : 'error'
                                    }
                                  >
                                    {item.status}
                                  </Badge>
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono-tabular text-[#14532d] font-semibold">
                                  {item.createdCount}
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono-tabular text-[#062b42]">
                                  {item.updatedCount}
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono-tabular text-[#062b42]/68">
                                  {item.skippedCount}
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono-tabular text-[#991b1b]">
                                  {item.failedCount}
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono-tabular text-[#062b42]/68">
                                  {item.durationMs}ms
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </motion.div>
                ) : step === 'category' ? (
                  <motion.div
                    key="step-category"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: CALM_EASE }}
                    className="space-y-5"
                  >
                    {/* Toolbar above clean list */}
                    <div className="flex flex-wrap items-center justify-end gap-3">
                      <Button
                        variant="secondary"
                        size="xs"
                        leftIcon={<Download className="w-3.5 h-3.5" />}
                        onClick={() => void handleDownloadTemplate(category)}
                      >
                        Download {currentSchema.shortLabel} Template
                      </Button>
                    </div>

                    {/* Clean Single-Column Hairline Radio List */}
                    <div
                      role="radiogroup"
                      aria-label="Academic Data Category"
                      className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 bg-white overflow-hidden"
                    >
                      {CATEGORY_ORDER.map(catId => {
                        const schema = CATEGORY_SCHEMAS[catId];
                        const selected = category === catId;
                        const reqFields = schema.fields.filter(f => f.required);
                        return (
                          <button
                            key={catId}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => handleSelectCategory(catId)}
                            className={`w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                              selected ? 'bg-[#fcf7f1]' : 'bg-white hover:bg-[#fcf7f1]/60'
                            }`}
                          >
                            <div className="flex items-center gap-3.5 min-w-0 flex-1">
                              {/* Accessible Radio Dot */}
                              <span
                                aria-hidden="true"
                                className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                  selected
                                    ? 'border-[#ff4a22] bg-white'
                                    : 'border-[#062b42]/28 bg-white'
                                }`}
                              >
                                {selected && (
                                  <span className="w-2 h-2 rounded-full bg-[#ff4a22]" />
                                )}
                              </span>

                              <span className="text-sm font-semibold text-[#062b42] truncate">
                                {schema.title}
                              </span>
                            </div>

                            <div className="hidden sm:flex items-center gap-6 shrink-0 text-xs font-mono-tabular text-right">
                              <div className="text-[#062b42]/68">
                                Key:{' '}
                                <span className="text-[#062b42] font-medium">
                                  {schema.stableKeyLabel}
                                </span>
                              </div>
                              <div className="w-24 text-[#062b42]/68">
                                {reqFields.length > 0
                                  ? `${reqFields.length} required`
                                  : 'Multi-entity'}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                ) : step === 'upload' ? (
                  <motion.div
                    key="step-upload"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: CALM_EASE }}
                    className="space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-[#062b42]/70">
                        Required fields:{' '}
                        <span className="font-semibold text-[#062b42]">
                          {currentSchema.fields
                            .filter(f => f.required)
                            .map(f => f.label)
                            .join(', ') || 'At least one entity identifier per row'}
                        </span>
                      </p>
                      <Button
                        variant="secondary"
                        size="xs"
                        leftIcon={<Download className="w-3.5 h-3.5" />}
                        onClick={() => void handleDownloadTemplate(category)}
                      >
                        Download CSV Template
                      </Button>
                    </div>

                    {parseError && (
                      <Alert variant="error" title="File Could Not Be Parsed">
                        {parseError}
                      </Alert>
                    )}

                    {/* File Reading & Parsing Status */}
                    {uploadProgress?.active ? (
                      <div
                        role="status"
                        aria-live="polite"
                        className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-8 sm:p-10 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-2xl bg-[#062b42] text-[#f9f0e5] flex items-center justify-center shrink-0">
                              <Upload className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#062b42] truncate">
                                {uploadProgress.stage}
                              </div>
                              <div className="text-xs font-mono-tabular text-[#062b42]/68 truncate">
                                {uploadProgress.fileName}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-mono-tabular font-semibold text-[#062b42] shrink-0">
                            {uploadProgress.readPct !== null ? `${uploadProgress.readPct}%` : 'Processing'}
                          </span>
                        </div>
                        <ProgressBar
                          value={uploadProgress.readPct ?? 0}
                          indeterminate={uploadProgress.readPct === null}
                          size="md"
                          tone="navy"
                        />
                      </div>
                    ) : (
                      /* Clean Dropzone */
                      <div
                        onDragOver={e => {
                          e.preventDefault();
                          setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={e => {
                          e.preventDefault();
                          setIsDragging(false);
                          const file = e.dataTransfer.files?.[0];
                          if (file) void handleFileUpload(file);
                        }}
                        className={`rounded-2xl p-8 text-center border-2 border-dashed transition-colors ${
                          isDragging
                            ? 'border-[#ff4a22] bg-[#fcf7f1]'
                            : 'border-[#062b42]/22 bg-[#fcf7f1]/55 hover:border-[#062b42]/45'
                        }`}
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".csv,.tsv,.txt,.xlsx"
                          className="hidden"
                          onChange={e => {
                            const f = e.target.files?.[0];
                            if (f) void handleFileUpload(f);
                            e.target.value = '';
                          }}
                        />
                        <div className="w-11 h-11 rounded-2xl bg-white border border-[#062b42]/12 flex items-center justify-center mx-auto mb-3 text-[#ff4a22]">
                          <Upload className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-semibold text-[#062b42]">
                          {fileName
                            ? `Loaded "${fileName}" (${rows.length} rows, ${headers.length} columns)`
                            : 'Drop CSV or Excel (.xlsx) file here'}
                        </p>
                        <p className="text-xs font-mono-tabular text-[#062b42]/65 mt-1">
                          .csv · .tsv · .xlsx · Max 5 MB
                        </p>
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                          <Button
                            variant="primary"
                            size="sm"
                            fillStyle="filled"
                            leftIcon={<Upload className="w-3.5 h-3.5" />}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            {fileName ? 'Replace File' : 'Select File'}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setShowPasteBox(prev => !prev)}
                          >
                            {showPasteBox ? 'Hide Paste Box' : 'Paste CSV'}
                          </Button>
                        </div>
                      </div>
                    )}

                    {showPasteBox && !uploadProgress?.active && (
                      <div className="border border-[#062b42]/12 rounded-2xl p-4 space-y-3 bg-[#fcf7f1]">
                        <FormField label="Paste CSV Content">
                          <Textarea
                            value={pasteInput}
                            onChange={e => setPasteInput(e.target.value)}
                            rows={6}
                            placeholder={generateTemplateCsv(category)}
                            className="font-mono-tabular text-xs"
                          />
                        </FormField>
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="primary"
                            size="xs"
                            fillStyle="filled"
                            disabled={!pasteInput.trim()}
                            onClick={() => void handleParsePastedText()}
                          >
                            Upload Pasted Rows
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Expected Columns Structured Table */}
                    <div className="border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
                      <div className="px-4 py-3 bg-[#f9f0e5]/85 border-b border-[#062b42]/12 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#062b42]">
                          Expected Columns · {currentSchema.shortLabel}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 bg-white">
                        {currentSchema.fields.map((field, idx) => (
                          <div
                            key={field.key}
                            className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs border-[#062b42]/10 ${
                              idx > 0 ? 'border-t' : ''
                            } ${idx === 1 ? 'md:border-t-0' : ''} ${
                              idx % 2 === 0 ? 'md:border-r' : ''
                            }`}
                          >
                            <span className="font-medium text-[#062b42] truncate">
                              {field.label}
                              {field.required && <span className="text-[#dc2626] ml-1">*</span>}
                            </span>
                            <span className="font-mono-tabular text-[#062b42]/65 shrink-0">
                              {field.sample}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                ) : step === 'mapping' ? (
                  <motion.div
                    key="step-mapping"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: CALM_EASE }}
                    className="space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-[#062b42]/72">
                        Source file:{' '}
                        <span className="font-semibold text-[#062b42]">{fileName}</span> ·{' '}
                        <span className="font-mono-tabular">{rows.length} data rows</span>
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                          onClick={() => {
                            const redetected = detectImportColumnMappings(headers, category);
                            setColumnMappings(redetected.mapping);
                          }}
                        >
                          Re-Detect Columns
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Replace File
                        </Button>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".csv,.tsv,.txt,.xlsx"
                          className="hidden"
                          onChange={e => {
                            const f = e.target.files?.[0];
                            if (f) void handleFileUpload(f);
                            e.target.value = '';
                          }}
                        />
                      </div>
                    </div>

                    {Object.keys(sheetTables).length > 1 && (
                      <div className="flex flex-wrap items-center gap-2 text-xs pb-1">
                        <span className="font-semibold text-[#062b42]/72">Excel Worksheet:</span>
                        <div className="inline-flex flex-wrap p-1 rounded-2xl bg-[#f3e6d6]/85 border border-[#062b42]/12 gap-1">
                          {Object.keys(sheetTables).map(sName => (
                            <button
                              key={sName}
                              type="button"
                              onClick={() => handleSwitchExcelSheet(sName)}
                              className={`px-3 py-1 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                                activeSheetName === sName
                                  ? 'bg-[#062b42] text-[#f9f0e5]'
                                  : 'text-[#062b42]/70 hover:text-[#062b42]'
                              }`}
                            >
                              {sName} ({sheetTables[sName].rows.length})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {mappingResult && mappingResult.conflictingMappings.length > 0 && (
                      <Alert variant="error" title="Conflicting Target Field Mapping Detected">
                        Multiple CSV columns map to the same field:{' '}
                        {mappingResult.conflictingMappings
                          .map(c => `${c.targetField} (${c.headers.join(', ')})`)
                          .join('; ')}
                        . Assign each column to a distinct SmartGrid field or ignore duplicates.
                      </Alert>
                    )}

                    {mappingResult && mappingResult.missingRequiredFields.length > 0 && (
                      <Alert variant="error" title="Missing Required Column Mappings">
                        Map the following required fields before running validation:{' '}
                        <span className="font-semibold">
                          {mappingResult.missingRequiredFields.map(f => f.label).join(', ')}
                        </span>
                      </Alert>
                    )}

                    <div className="border border-[#062b42]/12 rounded-2xl overflow-x-auto bg-white">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#062b42]/12 bg-[#f9f0e5]/85 text-[#062b42]/72 text-[11px] uppercase tracking-[0.05em]">
                            <th className="py-2.5 px-3.5 font-semibold">Uploaded Header</th>
                            <th className="py-2.5 px-3.5 font-semibold">Sample Values</th>
                            <th className="py-2.5 px-3.5 font-semibold">Detection</th>
                            <th className="py-2.5 px-3.5 font-semibold">Target SmartGrid Field</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#062b42]/8">
                          {(mappingResult?.details || []).map((detail: ColumnMappingDetail, colIdx) => {
                            const sampleVals = rows
                              .slice(0, 2)
                              .map(r => r[colIdx])
                              .filter(Boolean)
                              .join(' · ');
                            const isConflict = mappingResult?.conflictingMappings.some(c =>
                              c.headers.includes(detail.header)
                            );
                            const statusLabel = isConflict
                              ? 'Conflict'
                              : detail.confidence === 'exact'
                              ? 'Exact Match'
                              : detail.confidence === 'synonym'
                              ? 'Synonym Auto'
                              : detail.confidence === 'manual'
                              ? 'Manual Override'
                              : detail.confidence === 'uncertain'
                              ? 'Needs Review'
                              : 'Unmapped';
                            const statusTone = isConflict
                              ? 'error'
                              : detail.confidence === 'exact' ||
                                detail.confidence === 'synonym' ||
                                detail.confidence === 'manual'
                              ? 'success'
                              : detail.confidence === 'uncertain'
                              ? 'warning'
                              : 'neutral';

                            return (
                              <tr key={detail.header} className="hover:bg-[#fcf7f1]/75">
                                <td className="py-2.5 px-3.5 font-mono-tabular font-medium text-[#062b42]">
                                  {detail.header}
                                </td>
                                <td className="py-2.5 px-3.5 text-[#062b42]/68 max-w-[220px] truncate">
                                  {sampleVals || <span className="italic">empty</span>}
                                </td>
                                <td className="py-2.5 px-3.5 whitespace-nowrap" title={detail.reason}>
                                  <Badge tone={statusTone}>{statusLabel}</Badge>
                                </td>
                                <td className="py-2 px-3.5">
                                  <Select
                                    size="sm"
                                    aria-label={`Map column ${detail.header}`}
                                    value={detail.targetField}
                                    onChange={e =>
                                      handleManualColumnChange(detail.header, e.target.value)
                                    }
                                    className={isConflict ? 'border-[#dc2626]' : ''}
                                  >
                                    <option value="">-- Ignore / Do Not Import --</option>
                                    {(() => {
                                      const groupNames = Array.from(
                                        new Set(currentSchema.fields.map(f => f.group))
                                      );
                                      if (groupNames.length <= 1) {
                                        return currentSchema.fields.map(field => (
                                          <option key={field.key} value={field.key}>
                                            {field.label}
                                            {field.required ? ' * (Required)' : ''}
                                          </option>
                                        ));
                                      }
                                      return groupNames.map(group => (
                                        <optgroup key={group} label={group}>
                                          {currentSchema.fields
                                            .filter(f => f.group === group)
                                            .map(field => (
                                              <option key={field.key} value={field.key}>
                                                {field.label}
                                                {field.required ? ' * (Required)' : ''}
                                              </option>
                                            ))}
                                        </optgroup>
                                      ));
                                    })()}
                                  </Select>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </motion.div>
                ) : step === 'preview' ? (
                  <motion.div
                    key="step-preview"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: CALM_EASE }}
                    className="space-y-6"
                  >
                    {(validationModeNote ||
                      (validationReport && validationReport.summary.errorRows > 0)) && (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {validationModeNote && (
                          <p className="text-xs text-[#062b42]/70">{validationModeNote}</p>
                        )}
                        {validationReport && validationReport.summary.errorRows > 0 && (
                          <Button
                            variant="destructive"
                            size="xs"
                            leftIcon={<Download className="w-3.5 h-3.5" />}
                            onClick={handleDownloadErrors}
                            className="ml-auto"
                          >
                            Download Error CSV ({validationReport.summary.errorRows})
                          </Button>
                        )}
                      </div>
                    )}

                    {isValidating && (
                      <div
                        role="status"
                        aria-live="polite"
                        className="border border-[#062b42]/12 rounded-2xl p-6 space-y-3 bg-[#fcf7f1]"
                      >
                        <div className="flex items-center justify-between text-xs font-semibold text-[#062b42]">
                          <span>Validating {rows.length} rows &amp; database references...</span>
                          <span className="font-mono-tabular text-[#062b42]/68">Validating</span>
                        </div>
                        <ProgressBar indeterminate size="sm" tone="navy" />
                      </div>
                    )}

                    {!isValidating && validationReport && (
                      <>
                        {/* Unified Hairline Summary Metrics Strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-[#062b42]/12 rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 bg-white overflow-hidden">
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#062b42]/65">Total Rows</p>
                            <p className="text-xl font-semibold font-mono-tabular text-[#062b42] mt-0.5">
                              {validationReport.summary.totalRows}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#14532d]">Ready</p>
                            <p className="text-xl font-semibold font-mono-tabular text-[#14532d] mt-0.5">
                              {validationReport.summary.validRows}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#92400e]">Warnings</p>
                            <p className="text-xl font-semibold font-mono-tabular text-[#92400e] mt-0.5">
                              {validationReport.summary.warningRows}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#991b1b]">Errors</p>
                            <p className="text-xl font-semibold font-mono-tabular text-[#991b1b] mt-0.5">
                              {validationReport.summary.errorRows}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#062b42]/65">Duplicates</p>
                            <p className="text-xl font-semibold font-mono-tabular text-[#062b42] mt-0.5">
                              {validationReport.summary.duplicateRows}
                            </p>
                          </div>
                          <div className="px-4 py-3">
                            <p className="text-[11px] font-medium text-[#062b42]/65">Breakdown</p>
                            <p className="text-[11px] font-mono-tabular text-[#062b42] mt-1.5">
                              Req {validationReport.summary.missingRequiredCount} · Type{' '}
                              {validationReport.summary.invalidTypeCount} · FK{' '}
                              {validationReport.summary.invalidFkCount}
                            </p>
                          </div>
                        </div>

                        {/* Staff & Offering Insights (when applicable) */}
                        {validationReport.previewInsights &&
                          (validationReport.previewInsights.offerings.length > 0 ||
                            validationReport.previewInsights.staffSummary.newFacultyCount > 0 ||
                            validationReport.previewInsights.staffSummary.matchedFacultyCount > 0 ||
                            validationReport.previewInsights.staffSummary.newLabEngineerCount > 0 ||
                            validationReport.previewInsights.staffSummary.matchedLabEngineerCount > 0 ||
                            validationReport.previewInsights.courseSummary.newCatalogCoursesCount > 0 ||
                            validationReport.previewInsights.courseSummary.matchedCatalogCoursesCount > 0) && (() => {
                            const ins = validationReport.previewInsights!;
                            const staffTotNew =
                              ins.staffSummary.newFacultyCount + ins.staffSummary.newLabEngineerCount;
                            const staffTotMatched =
                              ins.staffSummary.matchedFacultyCount +
                              ins.staffSummary.matchedLabEngineerCount;
                            return (
                              <div className="space-y-4">
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  {/* Staff Resolution Card */}
                                  <div className="border border-[#062b42]/12 rounded-2xl bg-white p-4 space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#062b42]/75">
                                        Staff Resolution Preview
                                      </h3>
                                      <div className="flex items-center gap-1.5">
                                        {staffTotNew > 0 && (
                                          <Badge tone="violet">+{staffTotNew} Auto-Create</Badge>
                                        )}
                                        {staffTotMatched > 0 && (
                                          <Badge tone="cyan">{staffTotMatched} Matched</Badge>
                                        )}
                                      </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                                      <div className="rounded-xl bg-[#fcf7f1] border border-[#062b42]/10 p-2.5">
                                        <p className="text-[11px] font-medium text-[#062b42]/65">
                                          Theory Faculty
                                        </p>
                                        <p className="font-mono-tabular font-semibold text-[#062b42] mt-0.5">
                                          {ins.staffSummary.newFacultyCount} new ·{' '}
                                          {ins.staffSummary.matchedFacultyCount} matched
                                        </p>
                                      </div>
                                      <div className="rounded-xl bg-[#fcf7f1] border border-[#062b42]/10 p-2.5">
                                        <p className="text-[11px] font-medium text-[#062b42]/65">
                                          Lab Engineers
                                        </p>
                                        <p className="font-mono-tabular font-semibold text-[#062b42] mt-0.5">
                                          {ins.staffSummary.newLabEngineerCount} new ·{' '}
                                          {ins.staffSummary.matchedLabEngineerCount} matched
                                        </p>
                                      </div>
                                    </div>
                                    {(ins.staffSummary.newFaculty.length > 0 ||
                                      ins.staffSummary.newLabEngineers.length > 0) && (
                                      <p className="text-[11px] text-[#062b42]/68 leading-relaxed">
                                        Missing faculty and lab engineer records will be added to the
                                        directory (matched by name, no login accounts created):{' '}
                                        <span className="font-mono-tabular text-[#062b42]">
                                          {[
                                            ...ins.staffSummary.newFaculty.map(
                                              s => (s.email ? `${s.name} (${s.email})` : s.name)
                                            ),
                                            ...ins.staffSummary.newLabEngineers.map(
                                              s => (s.email ? `${s.name} [Lab] (${s.email})` : `${s.name} [Lab]`)
                                            )
                                          ]
                                            .slice(0, 4)
                                            .join(', ')}
                                          {staffTotNew > 4 ? ` +${staffTotNew - 4} more` : ''}
                                        </span>
                                      </p>
                                    )}
                                  </div>

                                  {/* Courses & Offerings Card */}
                                  <div className="border border-[#062b42]/12 rounded-2xl bg-white p-4 space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#062b42]/75">
                                        Courses &amp; Offerings Preview
                                      </h3>
                                      {ins.conflictCount > 0 ? (
                                        <Badge tone="error">
                                          {ins.conflictCount} Conflict{ins.conflictCount === 1 ? '' : 's'}
                                        </Badge>
                                      ) : (
                                        <Badge tone="success">No Conflicts</Badge>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                                      <div className="rounded-xl bg-[#fcf7f1] border border-[#062b42]/10 p-2.5">
                                        <p className="text-[11px] font-medium text-[#062b42]/65">
                                          Catalog Courses
                                        </p>
                                        <p className="font-mono-tabular font-semibold text-[#062b42] mt-0.5">
                                          {ins.courseSummary.newCatalogCoursesCount} new ·{' '}
                                          {ins.courseSummary.matchedCatalogCoursesCount} matched
                                        </p>
                                      </div>
                                      <div className="rounded-xl bg-[#fcf7f1] border border-[#062b42]/10 p-2.5">
                                        <p className="text-[11px] font-medium text-[#062b42]/65">
                                          Section Offerings
                                        </p>
                                        <p className="font-mono-tabular font-semibold text-[#062b42] mt-0.5">
                                          {ins.courseSummary.newOfferingsCount} new ·{' '}
                                          {ins.courseSummary.matchedOfferingsCount} matched
                                          {ins.courseSummary.updatedOfferingsCount > 0
                                            ? ` · ${ins.courseSummary.updatedOfferingsCount} updated`
                                            : ''}
                                        </p>
                                      </div>
                                    </div>
                                    <p className="text-[11px] font-mono-tabular text-[#062b42]/68">
                                      Auto-staged structure: {ins.courseSummary.newProgramsCount} program(s) ·{' '}
                                      {ins.courseSummary.newTermsCount} term(s) ·{' '}
                                      {ins.courseSummary.newSectionsCount} section(s)
                                    </p>
                                  </div>
                                </div>

                                {ins.offerings.length > 0 && (
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#062b42]/75">
                                        Course &amp; Section Assignment Matrix
                                      </h3>
                                      <span className="text-[11px] font-mono-tabular text-[#062b42]/65">
                                        Showing {Math.min(ins.offerings.length, 100)} of{' '}
                                        {ins.offerings.length} offerings
                                      </span>
                                    </div>
                                    <div className="border border-[#062b42]/12 rounded-2xl overflow-x-auto max-h-60 overflow-y-auto bg-white">
                                      <table className="w-full text-left border-collapse text-xs">
                                        <thead className="sticky top-0 bg-[#f9f0e5] border-b border-[#062b42]/12 text-[#062b42]/72 text-[11px] uppercase tracking-[0.05em]">
                                          <tr>
                                            <th className="py-2 px-3 font-semibold">Row</th>
                                            <th className="py-2 px-3 font-semibold">Course</th>
                                            <th className="py-2 px-3 font-semibold">Offering Context</th>
                                            <th className="py-2 px-3 font-semibold">Theory Instructor</th>
                                            <th className="py-2 px-3 font-semibold">Lab Engineer</th>
                                            <th className="py-2 px-3 font-semibold">Status</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-[#062b42]/8">
                                          {ins.offerings.slice(0, 100).map((off, oIdx) => {
                                            const ctxParts = [
                                              off.programCode || off.departmentCode,
                                              off.termLabel,
                                              off.semesterNumber ? `Sem ${off.semesterNumber}` : '',
                                              off.batchCode,
                                              off.section ? `Sec ${off.section}` : ''
                                            ].filter(Boolean);
                                            const staffTone = (st: string) =>
                                              st === 'new'
                                                ? 'violet'
                                                : st === 'matched'
                                                ? 'cyan'
                                                : st === 'conflict' || st === 'error'
                                                ? 'error'
                                                : 'neutral';
                                            return (
                                              <tr
                                                key={`${off.rowNumber}-${off.courseCode}-${oIdx}`}
                                                className={
                                                  off.offeringStatus === 'error' || off.issues.length > 0
                                                    ? 'bg-[#fee2e2]/30'
                                                    : 'hover:bg-[#fcf7f1]'
                                                }
                                              >
                                                <td className="py-2 px-3 font-mono-tabular text-[#062b42]/68">
                                                  {off.rowNumber}
                                                </td>
                                                <td className="py-2 px-3">
                                                  <div className="flex items-center gap-1.5">
                                                    <span className="font-mono-tabular font-semibold text-[#062b42]">
                                                      {off.courseCode || '—'}
                                                    </span>
                                                    {off.courseStatus !== 'none' && (
                                                      <Badge
                                                        tone={
                                                          off.courseStatus === 'new'
                                                            ? 'success'
                                                            : off.courseStatus === 'matched'
                                                            ? 'cyan'
                                                            : 'error'
                                                        }
                                                      >
                                                        {off.courseStatus}
                                                      </Badge>
                                                    )}
                                                  </div>
                                                  {off.courseTitle && (
                                                    <p className="text-[11px] text-[#062b42]/68 truncate max-w-[180px]">
                                                      {off.courseTitle}
                                                    </p>
                                                  )}
                                                </td>
                                                <td className="py-2 px-3 font-mono-tabular text-[11px] text-[#062b42]">
                                                  {ctxParts.length > 0 ? ctxParts.join(' · ') : 'Catalog Only'}
                                                </td>
                                                <td className="py-2 px-3">
                                                  {off.instructorName ? (
                                                    <div className="space-y-0.5">
                                                      <div className="flex flex-wrap items-center gap-1">
                                                        <span className="text-[#062b42] font-medium">
                                                          {off.instructorName}
                                                        </span>
                                                        <Badge tone={staffTone(off.instructorStatus)}>
                                                          {off.instructorStatus}
                                                        </Badge>
                                                      </div>
                                                      {off.instructorEmail && !off.instructorEmail.endsWith('@smartgrid.edu') && (
                                                        <div className="text-[10.5px] font-mono-tabular text-[#062b42]/55">
                                                          {off.instructorEmail}
                                                        </div>
                                                      )}
                                                    </div>
                                                  ) : (
                                                    <span className="text-[#062b42]/50">Unassigned</span>
                                                  )}
                                                </td>
                                                <td className="py-2 px-3">
                                                  {off.labEngineerName ? (
                                                    <div className="space-y-0.5">
                                                      <div className="flex flex-wrap items-center gap-1">
                                                        <span className="text-[#062b42] font-medium">
                                                          {off.labEngineerName}
                                                        </span>
                                                        <Badge tone={staffTone(off.labEngineerStatus)}>
                                                          {off.labEngineerStatus}
                                                        </Badge>
                                                      </div>
                                                      {off.labEngineerEmail && !off.labEngineerEmail.endsWith('@smartgrid.edu') && (
                                                        <div className="text-[10.5px] font-mono-tabular text-[#062b42]/55">
                                                          {off.labEngineerEmail}
                                                        </div>
                                                      )}
                                                    </div>
                                                  ) : (
                                                    <span className="text-[#062b42]/50">—</span>
                                                  )}
                                                </td>
                                                <td className="py-2 px-3 space-y-1">
                                                  <Badge
                                                    tone={
                                                      off.offeringStatus === 'create'
                                                        ? 'success'
                                                        : off.offeringStatus === 'update'
                                                        ? 'warning'
                                                        : off.offeringStatus === 'match'
                                                        ? 'cyan'
                                                        : off.offeringStatus === 'error'
                                                        ? 'error'
                                                        : 'neutral'
                                                    }
                                                  >
                                                    {off.offeringStatus === 'none'
                                                      ? 'catalog'
                                                      : off.offeringStatus}
                                                  </Badge>
                                                  {off.issues.length > 0 && (
                                                    <p className="text-[11px] text-[#991b1b]">
                                                      {off.issues[0]}
                                                    </p>
                                                  )}
                                                </td>
                                              </tr>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                        {/* Duplicate Strategy — Clean Radio List */}
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-[#062b42]">
                              Duplicate Record Handling
                            </h3>
                            <Checkbox
                              checked={atomicMode}
                              onChange={setAtomicMode}
                              label="Strict Atomic Import"
                            />
                          </div>

                          <div
                            role="radiogroup"
                            aria-label="Duplicate Record Handling Strategy"
                            className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 bg-white overflow-hidden"
                          >
                            {[
                              {
                                mode: 'skip' as DuplicateHandlingMode,
                                title: 'Skip Duplicates'
                              },
                              {
                                mode: 'update' as DuplicateHandlingMode,
                                title: 'Update Matching Records'
                              },
                              {
                                mode: 'stop' as DuplicateHandlingMode,
                                title: 'Stop on Duplicates'
                              }
                            ].map(opt => {
                              const selected = duplicateMode === opt.mode;
                              return (
                                <button
                                  key={opt.mode}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  disabled={isValidating || isCommitting}
                                  onClick={() => void handleChangeDuplicateMode(opt.mode)}
                                  className={`w-full px-4 sm:px-5 py-3 flex items-center gap-3.5 text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                    selected ? 'bg-[#fcf7f1]' : 'bg-white hover:bg-[#fcf7f1]/60'
                                  }`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                      selected
                                        ? 'border-[#ff4a22] bg-white'
                                        : 'border-[#062b42]/28 bg-white'
                                    }`}
                                  >
                                    {selected && (
                                      <span className="w-2 h-2 rounded-full bg-[#ff4a22]" />
                                    )}
                                  </span>
                                  <span className="text-[13px] font-semibold text-[#062b42]">
                                    {opt.title}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {/* Field-Level Diff Confirmation for Update Mode */}
                          {duplicateMode === 'update' && validationReport.summary.updateCount > 0 && (
                            <div className="p-4 rounded-2xl bg-[#fef3c7]/65 border border-[#d97706]/35 space-y-2.5">
                              <p className="text-xs font-semibold text-[#92400e]">
                                Field-Level Diff Preview ({validationReport.summary.updateCount}{' '}
                                record{validationReport.summary.updateCount === 1 ? '' : 's'} will be
                                updated)
                              </p>
                              {validationReport.fieldDiffs.length > 0 && (
                                <div className="max-h-36 overflow-y-auto bg-white rounded-xl border border-[#d97706]/25 divide-y divide-[#062b42]/8 text-xs">
                                  {validationReport.fieldDiffs.slice(0, 25).map(entry => (
                                    <div
                                      key={`${entry.row}-${entry.identifier}`}
                                      className="px-3 py-2 flex flex-wrap items-center gap-2"
                                    >
                                      <span className="font-mono-tabular font-semibold text-[#062b42]">
                                        Row {entry.row} ({entry.identifier})
                                      </span>
                                      {entry.diffs.length === 0 ? (
                                        <span className="text-[#062b42]/68">
                                          Matching record values unchanged
                                        </span>
                                      ) : (
                                        entry.diffs.map(d => (
                                          <span
                                            key={d.field}
                                            className="px-1.5 py-0.5 rounded bg-[#fcf7f1] border border-[#062b42]/12 font-mono-tabular text-[11px]"
                                          >
                                            {d.label}: &ldquo;{String(d.before ?? '')}&rdquo; &rarr;
                                            &ldquo;{String(d.after ?? '')}&rdquo;
                                          </span>
                                        ))
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                              <Checkbox
                                checked={confirmUpdates}
                                onChange={setConfirmUpdates}
                                label={`I confirm overwriting ${validationReport.summary.updateCount} existing university record(s) with these updated CSV values.`}
                              />
                            </div>
                          )}
                        </div>

                        {/* Blocking Banners */}
                        {validationReport.blockingReason && (
                          <Alert variant="error" title="Import Blocked Before Execution">
                            {validationReport.blockingReason}
                          </Alert>
                        )}

                        {atomicMode && validationReport.summary.errorRows > 0 && (
                          <Alert variant="error" title="Strict Atomic Mode Active">
                            Resolve all {validationReport.summary.errorRows} failing row(s) or
                            uncheck Strict Atomic Import to import only the{' '}
                            {validationReport.summary.validRows} valid row(s).
                          </Alert>
                        )}

                        {commitError && (
                          <Alert variant="error" title="Commit Aborted">
                            {commitError}
                          </Alert>
                        )}

                        {/* Row Filter Segmented Control + Detailed Row Table */}
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex flex-wrap p-1 rounded-2xl bg-[#f3e6d6]/85 border border-[#062b42]/12 gap-1">
                              {[
                                {
                                  id: 'all' as RowFilter,
                                  label: `All (${validationReport.rows.length})`
                                },
                                {
                                  id: 'error' as RowFilter,
                                  label: `Errors (${validationReport.summary.errorRows})`
                                },
                                {
                                  id: 'warning' as RowFilter,
                                  label: `Warnings (${validationReport.summary.warningRows})`
                                },
                                {
                                  id: 'duplicate' as RowFilter,
                                  label: `Duplicates (${validationReport.summary.duplicateRows})`
                                },
                                {
                                  id: 'ready' as RowFilter,
                                  label: `Ready (${validationReport.summary.createCount})`
                                }
                              ].map(tab => (
                                <button
                                  key={tab.id}
                                  type="button"
                                  onClick={() => setRowFilter(tab.id)}
                                  className={`px-3 py-1 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                    rowFilter === tab.id
                                      ? 'bg-[#062b42] text-[#f9f0e5]'
                                      : 'text-[#062b42]/70 hover:text-[#062b42]'
                                  }`}
                                >
                                  {tab.label}
                                </button>
                              ))}
                            </div>
                            <span className="text-xs font-mono-tabular text-[#062b42]/68">
                              Showing {Math.min(filteredRows.length, 150)} of {filteredRows.length}{' '}
                              rows
                            </span>
                          </div>

                          <div className="border border-[#062b42]/12 rounded-2xl overflow-x-auto max-h-72 overflow-y-auto bg-white">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead className="sticky top-0 bg-[#f9f0e5] border-b border-[#062b42]/12 text-[#062b42]/72 text-[11px] uppercase tracking-[0.05em]">
                                <tr>
                                  <th className="py-2.5 px-3 font-semibold">Row</th>
                                  <th className="py-2.5 px-3 font-semibold">Identifier</th>
                                  <th className="py-2.5 px-3 font-semibold">Status</th>
                                  <th className="py-2.5 px-3 font-semibold">Action</th>
                                  <th className="py-2.5 px-3 font-semibold">
                                    Validation Details &amp; Suggested Fix
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#062b42]/8">
                                {filteredRows.slice(0, 150).map(r => (
                                  <tr
                                    key={r.rowNumber}
                                    className={
                                      r.status === 'error'
                                        ? 'bg-[#fee2e2]/35'
                                        : r.status === 'warning' || r.status === 'duplicate_skip'
                                        ? 'bg-[#fef3c7]/35'
                                        : 'hover:bg-[#fcf7f1]'
                                    }
                                  >
                                    <td className="py-2 px-3 font-mono-tabular text-[#062b42]/68">
                                      {r.rowNumber}
                                    </td>
                                    <td className="py-2 px-3 font-mono-tabular font-medium text-[#062b42]">
                                      {r.identifier}
                                    </td>
                                    <td className="py-2 px-3 font-medium whitespace-nowrap">
                                      <Badge
                                        tone={
                                          r.status === 'ready'
                                            ? 'success'
                                            : r.status === 'duplicate_update'
                                            ? 'cyan'
                                            : r.status === 'duplicate_skip' ||
                                              r.status === 'warning'
                                            ? 'warning'
                                            : 'error'
                                        }
                                      >
                                        {r.status}
                                      </Badge>
                                    </td>
                                    <td className="py-2 px-3 capitalize text-[#062b42]/70">
                                      {r.action}
                                    </td>
                                    <td className="py-2 px-3 space-y-1">
                                      {r.errors.map((err, eIdx) => (
                                        <div key={eIdx} className="text-[#991b1b]">
                                          <span className="font-mono-tabular font-semibold">
                                            [{err.column}]
                                          </span>{' '}
                                          {err.message}{' '}
                                          <span className="text-[#062b42]/68">
                                            — Fix: {err.suggestion}
                                          </span>
                                        </div>
                                      ))}
                                      {r.warnings.map((w, wIdx) => (
                                        <div key={wIdx} className="text-[#92400e]">
                                          <span className="font-mono-tabular font-semibold">
                                            [{w.column}]
                                          </span>{' '}
                                          {w.message}
                                        </div>
                                      ))}
                                      {r.errors.length === 0 && r.warnings.length === 0 && (
                                        <span className="text-[#062b42]/65">
                                          Passed all validation checks
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {isCommitting && (
                          <div
                            role="status"
                            aria-live="polite"
                            className="border border-[#062b42]/12 rounded-2xl p-4 space-y-3 bg-[#fcf7f1]"
                          >
                            <div className="flex items-center justify-between text-xs font-semibold text-[#062b42]">
                              <span>
                                {commitStage === 'confirming'
                                  ? 'Confirming import & synchronizing workspace...'
                                  : `Importing ${validationReport.summary.validRows} verified row(s)...`}
                              </span>
                              <span className="font-mono-tabular text-[#062b42]/68">
                                {commitStage === 'confirming' ? 'Syncing' : 'Writing'}
                              </span>
                            </div>
                            <ProgressBar indeterminate size="sm" tone="navy" />
                            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono-tabular text-[#062b42]/68">
                              <span className="text-[#14532d] font-semibold">✓ Validation</span>
                              <span
                                className={
                                  commitStage === 'confirming'
                                    ? 'text-[#14532d] font-semibold'
                                    : 'text-[#062b42] font-semibold'
                                }
                              >
                                {commitStage === 'confirming' ? '✓ Import execution' : '• Import execution'}
                              </span>
                              <span
                                className={
                                  commitStage === 'confirming' ? 'text-[#062b42] font-semibold' : ''
                                }
                              >
                                {commitStage === 'confirming'
                                  ? '• Database confirmation'
                                  : '○ Database confirmation'}
                              </span>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </motion.div>
                ) : (
                  /* Step 5: Import Results */
                  commitResult && (
                    <motion.div
                      key="step-results"
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.25, ease: CALM_EASE }}
                      className="space-y-6"
                    >
                      <div
                        className={`p-6 rounded-2xl border flex flex-wrap items-start justify-between gap-4 ${
                          commitResult.status === 'completed'
                            ? 'bg-[#dcfce7]/55 border-[#16a34a]/35'
                            : 'bg-[#fef3c7]/75 border-[#d97706]/35'
                        }`}
                      >
                        <div className="flex items-start gap-3.5">
                          <div
                            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                              commitResult.status === 'completed'
                                ? 'bg-[#16a34a] text-white'
                                : 'bg-[#d97706] text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-serif-editorial text-xl font-normal text-[#062b42]">
                                Import{' '}
                                {commitResult.status === 'completed'
                                  ? 'Completed'
                                  : 'Finished with Skipped Errors'}
                              </h3>
                              {commitResult.idempotentReplay && (
                                <span className="text-xs font-mono-tabular text-[#062b42]/68">
                                  · Idempotent Replay
                                </span>
                              )}
                            </div>
                            <p className="text-[13px] text-[#062b42] mt-1">{commitResult.message}</p>
                            <p className="text-xs text-[#062b42]/68 mt-1.5 flex items-center gap-1.5 font-mono-tabular">
                              <Clock className="w-3.5 h-3.5" />
                              <span>
                                Processed in {commitResult.durationMs}ms · Persistence: Supabase
                                PostgreSQL (Verified)
                              </span>
                            </p>
                          </div>
                        </div>

                        {commitResult.counts.failed > 0 && commitResult.errorCsv && (
                          <Button
                            variant="destructive"
                            size="sm"
                            leftIcon={<Download className="w-3.5 h-3.5" />}
                            onClick={() => {
                              const cleanBase = (fileName || category).replace(/\.[^.]+$/, '');
                              triggerCsvDownload(
                                `${cleanBase}_errors.csv`,
                                commitResult.errorCsv
                              );
                            }}
                          >
                            Download Error CSV ({commitResult.counts.failed} rows)
                          </Button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-[#062b42]/12 rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 bg-white overflow-hidden">
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#062b42]/65">Total Processed</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#062b42] mt-1">
                            {commitResult.counts.totalRows}
                          </p>
                        </div>
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#14532d]">Created</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#14532d] mt-1">
                            {commitResult.counts.created}
                          </p>
                        </div>
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#5300ff]">Matched</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#5300ff] mt-1">
                            {commitResult.counts.matched ?? 0}
                          </p>
                        </div>
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#062b42]">Updated</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#062b42] mt-1">
                            {commitResult.counts.updated}
                          </p>
                        </div>
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#92400e]">Skipped</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#92400e] mt-1">
                            {commitResult.counts.skipped}
                          </p>
                        </div>
                        <div className="px-4 py-4">
                          <p className="text-xs text-[#991b1b]">Failed</p>
                          <p className="text-2xl font-semibold font-mono-tabular text-[#991b1b] mt-1">
                            {commitResult.counts.failed}
                          </p>
                        </div>
                      </div>
                    </motion.div>
                  )
                )}
              </AnimatePresence>
            </div>

            {/* Sticky Footer */}
            <footer className="flex flex-wrap items-center justify-between gap-3 px-6 sm:px-8 py-4 border-t border-[#062b42]/10 bg-[#fcf7f1] shrink-0">
              {activeTab === 'history' ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setActiveTab('wizard')}
                  >
                    Back to Import Wizard
                  </Button>
                  {onClose && (
                    <Button variant="primary" size="sm" fillStyle="filled" onClick={onClose}>
                      Close
                    </Button>
                  )}
                </>
              ) : step === 'category' ? (
                <>
                  <div className="text-xs text-[#062b42]/70 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#ff4a22]" />
                    <span>
                      Selected: <strong className="text-[#062b42]">{currentSchema.title}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    {onClose && (
                      <Button variant="secondary" size="sm" onClick={onClose}>
                        Cancel
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      fillStyle="filled"
                      rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                      onClick={() => setStep('upload')}
                    >
                      Next: Upload CSV / Excel
                    </Button>
                  </div>
                </>
              ) : step === 'upload' ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep('category')}
                  >
                    Back
                  </Button>
                  <div className="flex items-center gap-2.5">
                    {headers.length > 0 && rows.length > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        fillStyle="filled"
                        rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                        onClick={() => setStep('mapping')}
                      >
                        Continue to Column Mapping ({rows.length} rows)
                      </Button>
                    )}
                  </div>
                </>
              ) : step === 'mapping' ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep('upload')}
                  >
                    Back to Upload
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    fillStyle="filled"
                    disabled={!canAdvanceFromMapping}
                    loading={isValidating}
                    loadingText="Validating..."
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    onClick={() => void handleProceedToValidation()}
                  >
                    Next: Validate &amp; Preview
                  </Button>
                </>
              ) : step === 'preview' ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isCommitting || isValidating}
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep('mapping')}
                  >
                    Adjust Column Mapping
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    fillStyle="filled"
                    disabled={!canExecuteCommit}
                    loading={isCommitting}
                    loadingText="Importing..."
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => void handleCommitImport()}
                  >
                    {validationReport
                      ? `Import ${validationReport.summary.validRows} Verified Row${
                          validationReport.summary.validRows === 1 ? '' : 's'
                        }`
                      : 'Run Import'}
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Upload className="w-3.5 h-3.5" />}
                      onClick={resetForAnotherImport}
                    >
                      Import Another File
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<History className="w-3.5 h-3.5" />}
                      onClick={() => setActiveTab('history')}
                    >
                      View Import History
                    </Button>
                  </div>
                  {onClose && (
                    <Button variant="primary" size="sm" fillStyle="filled" onClick={onClose}>
                      Done
                    </Button>
                  )}
                </>
              )}
            </footer>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
};
