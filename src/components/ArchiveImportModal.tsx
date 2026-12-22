import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { apiFetch, triggerBlobDownload } from '../lib/api.ts';
import {
  DEFAULT_IMPORT_BATCH_SIZE,
  ImportBatchResult,
  ImportRowIssue,
  ImportRuntimeConfig,
  buildImportIssuesCsv,
  orderAndChunkImportRows,
} from '../lib/archiveImport.ts';
import { ParsedExcelImportPlan, parseAndValidateExcelFile } from '../lib/excelClientParser.ts';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface BatchTrackState {
  batchIndex: number;
  rowCount: number;
  status: 'pending' | 'processing' | 'completed' | 'partial' | 'failed';
  attempts: number;
  insertedCount: number;
  skippedCount: number;
  failedCount: number;
  autoCreatedSuCount: number;
  linkedRelationCount: number;
  errorMessage?: string;
}

interface ArchiveImportModalProps {
  open: boolean;
  validCategoryCodes: string[];
  onClose: () => void;
  onDownloadTemplate: () => void;
  onImported: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const MAX_TRANSIENT_RETRIES = 3;
const BATCH_TIMEOUT_MS = 25_000;
const RETRY_DELAYS_MS = [800, 1800, 3200];

function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { status?: number; name?: string; message?: string };
  if (anyErr.name === 'AbortError') return false; // user canceled or explicit timeout handled separately
  if (anyErr.status === 429 || anyErr.status === 502 || anyErr.status === 503 || anyErr.status === 504) {
    return true;
  }
  if (typeof anyErr.status === 'number' && anyErr.status >= 400 && anyErr.status < 500) {
    return false;
  }
  const msg = (anyErr.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('load failed') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `imp-${crypto.randomUUID().slice(0, 16)}`;
    }
  } catch {
    // fallback below
  }
  return `imp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ArchiveImportModal({
  open,
  validCategoryCodes,
  onClose,
  onDownloadTemplate,
  onImported,
  onNotify,
}: ArchiveImportModalProps) {
  const [batchSize, setBatchSize] = useState<number>(DEFAULT_IMPORT_BATCH_SIZE);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [plan, setPlan] = useState<ParsedExcelImportPlan | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [currentBatchIdx, setCurrentBatchIdx] = useState<number | null>(null);
  const [batchStates, setBatchStates] = useState<BatchTrackState[]>([]);
  const [batchIssuesMap, setBatchIssuesMap] = useState<Record<number, ImportRowIssue[]>>({});
  const [importFinished, setImportFinished] = useState(false);
  const [wasCancelled, setWasCancelled] = useState(false);
  const [sessionId, setSessionId] = useState<string>('');

  const cancelRequestedRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    apiFetch<ImportRuntimeConfig>('/api/archives/import/config')
      .then((cfg) => {
        if (!active) return;
        if (cfg?.recommendedBatchSize) {
          setBatchSize(cfg.recommendedBatchSize);
        }
      })
      .catch(() => {
        // default batch size stays active
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  function resetAll() {
    cancelRequestedRef.current = false;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    setSelectedFile(null);
    setParsing(false);
    setParseError(null);
    setPlan(null);
    setIsRunning(false);
    setCurrentBatchIdx(null);
    setBatchStates([]);
    setBatchIssuesMap({});
    setImportFinished(false);
    setWasCancelled(false);
    setSessionId('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleModalClose() {
    if (isRunning) return;
    const hadInserts = batchStates.some((b) => b.insertedCount > 0);
    resetAll();
    if (hadInserts) onImported();
    onClose();
  }

  async function parseSelectedFile(file: File, targetBatchSize = batchSize) {
    setParsing(true);
    setParseError(null);
    setPlan(null);
    setBatchStates([]);
    setBatchIssuesMap({});
    setImportFinished(false);
    setWasCancelled(false);

    try {
      const parsed = await parseAndValidateExcelFile(file, validCategoryCodes, targetBatchSize);
      setPlan(parsed);
      setSessionId(createSessionId());
      setBatchStates(
        parsed.batches.map((rows, idx) => ({
          batchIndex: idx,
          rowCount: rows.length,
          status: 'pending',
          attempts: 0,
          insertedCount: 0,
          skippedCount: 0,
          failedCount: 0,
          autoCreatedSuCount: 0,
          linkedRelationCount: 0,
        }))
      );
    } catch (err: any) {
      setParseError(err?.message || 'Gagal membaca dan memvalidasi file Excel.');
    } finally {
      setParsing(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    setSelectedFile(file);
    if (!file) {
      setPlan(null);
      setParseError(null);
      setBatchStates([]);
      return;
    }
    await parseSelectedFile(file, batchSize);
  }

  function handleBatchSizeChange(nextSize: number) {
    setBatchSize(nextSize);
    if (!plan || isRunning || importFinished) return;
    const rechunked = orderAndChunkImportRows(plan.validRows, nextSize);
    setPlan({
      ...plan,
      batchSize: nextSize,
      batches: rechunked,
    });
    setBatchStates(
      rechunked.map((rows, idx) => ({
        batchIndex: idx,
        rowCount: rows.length,
        status: 'pending',
        attempts: 0,
        insertedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        autoCreatedSuCount: 0,
        linkedRelationCount: 0,
      }))
    );
  }

  async function sendBatchWithRetry(
    activeSessionId: string,
    batchIdx: number,
    totalBatches: number,
    rows: ParsedExcelImportPlan['batches'][number],
    onAttempt: (attempt: number) => void
  ): Promise<ImportBatchResult> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
      if (cancelRequestedRef.current) {
        const cancelErr = new Error('Proses impor dihentikan oleh pengguna.');
        cancelErr.name = 'UserCancelled';
        throw cancelErr;
      }

      onAttempt(attempt);
      const controller = new AbortController();
      activeAbortRef.current = controller;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, BATCH_TIMEOUT_MS);

      try {
        const res = await apiFetch<ImportBatchResult>('/api/archives/import/batch', {
          method: 'POST',
          body: JSON.stringify({
            importSessionId: activeSessionId,
            batchIndex: batchIdx,
            totalBatches,
            rows,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        activeAbortRef.current = null;
        return res;
      } catch (err: any) {
        clearTimeout(timer);
        activeAbortRef.current = null;

        if (cancelRequestedRef.current) {
          const cancelErr = new Error('Proses impor dihentikan oleh pengguna.');
          cancelErr.name = 'UserCancelled';
          throw cancelErr;
        }

        const retryable = timedOut || isTransientError(err);
        lastError = timedOut
          ? new Error('Koneksi batch timeout. Server sedang sibuk.')
          : err;

        if (!retryable || attempt >= MAX_TRANSIENT_RETRIES) {
          throw lastError;
        }

        await sleep(RETRY_DELAYS_MS[attempt - 1] || 2000);
      }
    }

    throw lastError || new Error('Batch gagal diproses.');
  }

  async function executeBatches(targetIndices: number[]) {
    if (!plan || isRunning) return;
    if (targetIndices.length === 0) return;

    const activeSessionId = sessionId || createSessionId();
    if (!sessionId) setSessionId(activeSessionId);

    cancelRequestedRef.current = false;
    setIsRunning(true);
    setWasCancelled(false);
    setImportFinished(false);

    const nextStates = [...batchStates];
    const nextIssuesMap: Record<number, ImportRowIssue[]> = { ...batchIssuesMap };
    let stoppedEarly = false;

    for (const idx of targetIndices) {
      if (cancelRequestedRef.current) {
        stoppedEarly = true;
        break;
      }

      const rows = plan.batches[idx];
      setCurrentBatchIdx(idx);
      nextStates[idx] = {
        ...nextStates[idx],
        status: 'processing',
        errorMessage: undefined,
      };
      setBatchStates([...nextStates]);

      try {
        const result = await sendBatchWithRetry(
          activeSessionId,
          idx,
          plan.batches.length,
          rows,
          (attempt) => {
            nextStates[idx] = { ...nextStates[idx], attempts: attempt };
            setBatchStates([...nextStates]);
          }
        );

        nextStates[idx] = {
          ...nextStates[idx],
          status: result.status,
          insertedCount: result.insertedCount,
          skippedCount: result.skippedCount,
          failedCount: result.failedCount,
          autoCreatedSuCount: result.autoCreatedSuCount,
          linkedRelationCount: result.linkedRelationCount,
          errorMessage: undefined,
        };
        nextIssuesMap[idx] = result.issues || [];
        setBatchStates([...nextStates]);
        setBatchIssuesMap({ ...nextIssuesMap });
      } catch (err: any) {
        if (err?.name === 'UserCancelled' || cancelRequestedRef.current) {
          nextStates[idx] = {
            ...nextStates[idx],
            status: 'pending',
            errorMessage: undefined,
          };
          setBatchStates([...nextStates]);
          stoppedEarly = true;
          break;
        }

        const errMsg = err?.message || 'Batch gagal karena gangguan jaringan atau timeout.';
        nextStates[idx] = {
          ...nextStates[idx],
          status: 'failed',
          insertedCount: 0,
          skippedCount: 0,
          failedCount: rows.length,
          errorMessage: errMsg,
        };
        nextIssuesMap[idx] = rows.map((r) => ({
          rowNumber: r.rowNumber,
          kodeArsip: r.kodeArsip,
          status: 'failed' as const,
          reason: `Batch ${idx + 1}: ${errMsg}`,
        }));
        setBatchStates([...nextStates]);
        setBatchIssuesMap({ ...nextIssuesMap });
      }
    }

    setCurrentBatchIdx(null);
    setIsRunning(false);
    setWasCancelled(stoppedEarly);
    setImportFinished(true);

    const insertedTotal = nextStates.reduce((acc, b) => acc + b.insertedCount, 0);
    const skippedTotal =
      plan.preSkippedCount + nextStates.reduce((acc, b) => acc + b.skippedCount, 0);
    const failedTotal =
      plan.preFailedCount + nextStates.reduce((acc, b) => acc + b.failedCount, 0);
    const autoSuTotal = nextStates.reduce((acc, b) => acc + b.autoCreatedSuCount, 0);
    const relTotal = nextStates.reduce((acc, b) => acc + b.linkedRelationCount, 0);
    const completedBatches = nextStates.filter(
      (b) => b.status === 'completed' || b.status === 'partial'
    ).length;
    const failedBatches = nextStates.filter((b) => b.status === 'failed').length;

    // Record summary in Audit Trail (non-blocking)
    apiFetch('/api/archives/import/finalize', {
      method: 'POST',
      body: JSON.stringify({
        importSessionId: activeSessionId,
        fileName: plan.fileName,
        totalRows: plan.totalRows,
        totalBatches: plan.batches.length,
        completedBatches,
        failedBatches,
        insertedCount: insertedTotal,
        skippedCount: skippedTotal,
        failedCount: failedTotal,
        autoCreatedSuCount: autoSuTotal,
        linkedRelationCount: relTotal,
      }),
    }).catch(() => {
      // non-blocking audit call
    });

    if (insertedTotal > 0) {
      onImported();
    }

    if (stoppedEarly) {
      onNotify(
        'info',
        `Impor dihentikan. ${insertedTotal} arsip dari batch sebelumnya tetap tersimpan.`
      );
    } else if (failedBatches === 0 && failedTotal === 0) {
      const extraSu = autoSuTotal > 0 ? ` (${autoSuTotal} SU otomatis & ${relTotal} relasi BT–SU)` : '';
      onNotify(
        'success',
        `Impor selesai: ${insertedTotal} berhasil, ${skippedTotal} dilewati${extraSu}.`
      );
    } else {
      onNotify(
        insertedTotal > 0 ? 'info' : 'error',
        `Impor selesai dengan catatan: ${insertedTotal} berhasil, ${skippedTotal} dilewati, ${failedTotal} gagal.`
      );
    }
  }

  function handleStartImport(e: React.FormEvent) {
    e.preventDefault();
    if (!plan || isRunning) return;
    if (plan.batches.length === 0) {
      setImportFinished(true);
      return;
    }
    const pendingIndices = batchStates
      .filter((b) => b.status === 'pending')
      .map((b) => b.batchIndex);
    executeBatches(pendingIndices);
  }

  function handleRetryFailedBatches() {
    if (!plan || isRunning) return;
    const retryIndices = batchStates
      .filter((b) => b.status === 'failed' || b.status === 'pending')
      .map((b) => b.batchIndex);
    executeBatches(retryIndices);
  }

  function handleStopImport() {
    cancelRequestedRef.current = true;
    activeAbortRef.current?.abort();
  }

  // Aggregated real-time stats
  const insertedCount = batchStates.reduce((acc, b) => acc + b.insertedCount, 0);
  const autoCreatedSuCount = batchStates.reduce((acc, b) => acc + b.autoCreatedSuCount, 0);
  const linkedRelationCount = batchStates.reduce((acc, b) => acc + b.linkedRelationCount, 0);
  const skippedCount =
    (plan?.preSkippedCount || 0) + batchStates.reduce((acc, b) => acc + b.skippedCount, 0);
  const failedCount =
    (plan?.preFailedCount || 0) + batchStates.reduce((acc, b) => acc + b.failedCount, 0);
  const finishedBatchCount = batchStates.filter(
    (b) => b.status === 'completed' || b.status === 'partial' || b.status === 'failed'
  ).length;
  const totalBatches = batchStates.length;
  const processedRowsCount =
    (plan?.preSkippedCount || 0) +
    (plan?.preFailedCount || 0) +
    batchStates.reduce(
      (acc, b) => acc + b.insertedCount + b.skippedCount + b.failedCount,
      0
    );
  const progressPercent =
    plan && plan.totalRows > 0
      ? Math.min(100, Math.round((processedRowsCount / plan.totalRows) * 100))
      : 0;

  const failedBatchCount = batchStates.filter((b) => b.status === 'failed').length;
  const pendingBatchCount = batchStates.filter((b) => b.status === 'pending').length;
  const hasRetryableBatches = importFinished && (failedBatchCount > 0 || pendingBatchCount > 0);
  const allIssues: ImportRowIssue[] = [
    ...(plan?.preIssues || []),
    ...Object.values(batchIssuesMap).flat(),
  ].sort((a, b) => a.rowNumber - b.rowNumber);

  const processingRowsCount =
    currentBatchIdx !== null && plan?.batches[currentBatchIdx]
      ? plan.batches[currentBatchIdx].length
      : 0;

  function handleDownloadIssuesCsv() {
    if (allIssues.length === 0) return;
    const csv = buildImportIssuesCsv(allIssues);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, 'laporan_hasil_import_arsip.csv');
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
      <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-2xl w-full overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#2B4358]">
              Import Database Arsip (Excel)
            </h3>
            <p className="text-[11px] text-[#5F6F7F]">
              Impor bertahap per batch agar stabil pada data besar &amp; relasi BT–SU tetap terjaga
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={handleModalClose}
            className="text-[#5F6F7F] hover:text-[#2B4358] disabled:opacity-40 cursor-pointer"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-[#5F6F7F]">
            Unduh template Excel terlebih dahulu agar format kolom sesuai, lalu unggah file
            <code className="mx-1">.xlsx</code> untuk menambahkan data arsip secara massal.
          </p>

          <SecondaryButton
            type="button"
            onClick={onDownloadTemplate}
            disabled={isRunning}
            className="w-full py-2"
          >
            <Download className="w-4 h-4" />
            Unduh Template Import Excel
          </SecondaryButton>

          <form onSubmit={handleStartImport} className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                disabled={isRunning}
                onChange={handleFileChange}
                className="block w-full text-xs text-[#5F6F7F] file:mr-3 file:py-1.5 file:px-3 file:rounded-[4px] file:border file:border-[#DCE1E5] file:bg-[#F5F6F7] file:text-[#2B4358] file:font-bold disabled:opacity-60"
              />
              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[11px] font-bold text-[#5F6F7F] whitespace-nowrap">
                  Ukuran Batch
                </label>
                <select
                  value={batchSize}
                  disabled={isRunning || importFinished}
                  onChange={(e) => handleBatchSizeChange(Number(e.target.value))}
                  className="sipar-input py-1.5 text-xs w-28"
                >
                  <option value={20}>20 baris</option>
                  <option value={30}>30 baris</option>
                  <option value={40}>40 baris</option>
                  <option value={50}>50 baris</option>
                </select>
              </div>
            </div>

            {/* Parsing Indicator */}
            {parsing && (
              <div className="flex items-center gap-2 px-3 py-2.5 bg-[#F5F6F7] border border-[#DCE1E5] rounded-[4px] text-xs text-[#2B4358]">
                <Loader2 className="w-4 h-4 animate-spin text-[#2196A6]" />
                Membaca &amp; memvalidasi isi file Excel sebelum dikirim ke database...
              </div>
            )}

            {/* Parse Error */}
            {parseError && (
              <div className="flex items-start gap-2 px-3 py-2.5 bg-[#FBEAE9] border border-[#E6B8B8] rounded-[4px] text-xs text-[#A62828]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {/* Pre-Import Summary & Real-time Progress */}
            {plan && (
              <div className="space-y-3 border border-[#DCE1E5] rounded-[4px] p-3.5 bg-[#FAFBFB]">
                {/* Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="bg-white border border-[#DCE1E5] rounded-[4px] p-2">
                    <div className="text-[10px] font-bold uppercase text-[#5F6F7F]">Total Baris</div>
                    <div className="text-base font-bold text-[#2B4358] tabular-nums">
                      {plan.totalRows}
                    </div>
                  </div>
                  <div className="bg-white border border-[#DCE1E5] rounded-[4px] p-2">
                    <div className="text-[10px] font-bold uppercase text-[#5F6F7F]">
                      Sedang Diproses
                    </div>
                    <div className="text-base font-bold text-[#2196A6] tabular-nums">
                      {processingRowsCount}
                    </div>
                  </div>
                  <div className="bg-white border border-[#DCE1E5] rounded-[4px] p-2">
                    <div className="text-[10px] font-bold uppercase text-[#1E7A4D]">Berhasil</div>
                    <div className="text-base font-bold text-[#1E7A4D] tabular-nums">
                      {insertedCount}
                    </div>
                  </div>
                  <div className="bg-white border border-[#DCE1E5] rounded-[4px] p-2">
                    <div className="text-[10px] font-bold uppercase text-[#A06B14]">Dilewati</div>
                    <div className="text-base font-bold text-[#A06B14] tabular-nums">
                      {skippedCount}
                    </div>
                  </div>
                  <div className="bg-white border border-[#DCE1E5] rounded-[4px] p-2 col-span-2 sm:col-span-1">
                    <div className="text-[10px] font-bold uppercase text-[#A62828]">Gagal</div>
                    <div className="text-base font-bold text-[#A62828] tabular-nums">
                      {failedCount}
                    </div>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#5F6F7F]">
                    <span className="font-semibold text-[#2B4358]">
                      {isRunning && currentBatchIdx !== null
                        ? `Memproses Batch ${currentBatchIdx + 1} dari ${totalBatches}${
                            (batchStates[currentBatchIdx]?.attempts || 0) > 1
                              ? ` (percobaan ${batchStates[currentBatchIdx].attempts}/${MAX_TRANSIENT_RETRIES})`
                              : ''
                          }...`
                        : importFinished
                          ? wasCancelled
                            ? `Dihentikan (${finishedBatchCount}/${totalBatches} batch diproses)`
                            : `Selesai (${finishedBatchCount}/${totalBatches} batch diproses)`
                          : `Siap mengirim ${plan.validRows.length} baris valid dalam ${totalBatches} batch (maks. ${plan.batchSize} baris/batch)`}
                    </span>
                    <span className="font-bold tabular-nums text-[#2B4358]">{progressPercent}%</span>
                  </div>
                  <div className="w-full h-2 bg-[#DCE1E5] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        failedCount > 0 && insertedCount === 0
                          ? 'bg-[#A62828]'
                          : 'bg-[#2196A6]'
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  {(autoCreatedSuCount > 0 || linkedRelationCount > 0) && (
                    <p className="text-[11px] text-[#1E7A4D] flex items-center gap-1 pt-0.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {autoCreatedSuCount} arsip SU otomatis dibuat · {linkedRelationCount} relasi BT–SU terhubung
                    </p>
                  )}
                </div>

                {/* Compact Batch Status Indicators */}
                {totalBatches > 0 && (isRunning || importFinished) && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {batchStates.map((b) => {
                      const cls =
                        b.status === 'completed'
                          ? 'bg-[#E6F4EC] text-[#1E7A4D] border-[#B6DEC6]'
                          : b.status === 'partial'
                            ? 'bg-[#FDF4E3] text-[#A06B14] border-[#ECD2A0]'
                            : b.status === 'failed'
                              ? 'bg-[#FBEAE9] text-[#A62828] border-[#E6B8B8]'
                              : b.status === 'processing'
                                ? 'bg-[#E6F4F6] text-[#2196A6] border-[#9CD2DB]'
                                : 'bg-white text-[#5F6F7F] border-[#DCE1E5]';
                      return (
                        <span
                          key={b.batchIndex}
                          title={`Batch ${b.batchIndex + 1}: ${b.rowCount} baris (${b.insertedCount} masuk, ${b.skippedCount} dilewati, ${b.failedCount} gagal)${b.errorMessage ? ` - ${b.errorMessage}` : ''}`}
                          className={`px-1.5 py-0.5 text-[10px] font-bold tabular-nums border rounded-[3px] ${cls}`}
                        >
                          B{b.batchIndex + 1}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Error & Skip Report Table */}
                {allIssues.length > 0 && (
                  <div className="border border-[#DCE1E5] rounded-[4px] bg-white overflow-hidden">
                    <div className="px-3 py-2 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#2B4358]">
                        Laporan Baris Dilewati / Gagal ({allIssues.length})
                      </span>
                      <button
                        type="button"
                        onClick={handleDownloadIssuesCsv}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2196A6] hover:underline cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Unduh CSV
                      </button>
                    </div>
                    <div className="max-h-44 overflow-y-auto">
                      <table className="w-full text-[11px]">
                        <thead className="bg-[#FAFBFB] text-[#5F6F7F] sticky top-0 border-b border-[#DCE1E5]">
                          <tr>
                            <th className="py-1.5 px-2.5 text-left font-bold whitespace-nowrap">
                              Baris
                            </th>
                            <th className="py-1.5 px-2.5 text-left font-bold whitespace-nowrap">
                              Kode Arsip
                            </th>
                            <th className="py-1.5 px-2.5 text-left font-bold whitespace-nowrap">
                              Status
                            </th>
                            <th className="py-1.5 px-2.5 text-left font-bold">Alasan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF1F4]">
                          {allIssues.slice(0, 200).map((issue, i) => (
                            <tr key={`${issue.rowNumber}-${i}`}>
                              <td className="py-1.5 px-2.5 tabular-nums font-bold text-[#2B4358] whitespace-nowrap">
                                {issue.rowNumber}
                              </td>
                              <td className="py-1.5 px-2.5 tabular-nums text-[#344454] whitespace-nowrap">
                                {issue.kodeArsip || '-'}
                              </td>
                              <td className="py-1.5 px-2.5 whitespace-nowrap">
                                <span
                                  className={`font-bold ${
                                    issue.status === 'skipped'
                                      ? 'text-[#A06B14]'
                                      : 'text-[#A62828]'
                                  }`}
                                >
                                  {issue.status === 'skipped' ? 'Dilewati' : 'Gagal'}
                                </span>
                              </td>
                              <td className="py-1.5 px-2.5 text-[#5F6F7F]">{issue.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {allIssues.length > 200 && (
                        <div className="px-3 py-1.5 text-[10px] text-[#5F6F7F] bg-[#FAFBFB] border-t border-[#DCE1E5]">
                          Menampilkan 200 dari {allIssues.length} baris bermasalah. Unduh CSV untuk melihat daftar lengkap.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Footer Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE1E5]">
              <div className="text-[11px] text-[#5F6F7F]">
                {importFinished && insertedCount > 0
                  ? 'Data batch yang berhasil tidak akan dihapus meski ada batch gagal.'
                  : selectedFile
                    ? selectedFile.name
                    : 'Format didukung: .xlsx (maks. 5.000 baris)'}
              </div>
              <div className="flex items-center gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStopImport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Hentikan
                  </button>
                ) : (
                  <>
                    <OutlineButton type="button" onClick={handleModalClose}>
                      {importFinished ? 'Tutup' : 'Batal'}
                    </OutlineButton>
                    {hasRetryableBatches && (
                      <SecondaryButton type="button" onClick={handleRetryFailedBatches}>
                        <RotateCcw className="w-3.5 h-3.5" />
                        Coba Ulang Batch Gagal ({failedBatchCount + pendingBatchCount})
                      </SecondaryButton>
                    )}
                    {!importFinished && (
                      <PrimaryButton
                        type="submit"
                        disabled={!plan || parsing || plan.validRows.length === 0}
                      >
                        Proses Import
                      </PrimaryButton>
                    )}
                  </>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
