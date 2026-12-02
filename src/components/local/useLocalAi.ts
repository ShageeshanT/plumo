import { useEffect, useRef, useState } from 'react';
import { chooseModelFile, command, onEvent } from '../../api';
import type { LocalInstall, LocalStatus } from '../../types';

/** How fast the download is going, worked out from the last few progress events. */
export interface InstallRate {
  bytesPerSecond: number;
  /** For everything still to download, the engine and the model. */
  secondsLeft: number;
}

/** The private AI's install, shared by the setup page, Settings and the composer. */
export interface LocalAi {
  /** The latest progress, or null when nothing has been installed in this session. */
  install: LocalInstall | null;
  /** From the click on "Download and set up" until done, an error or a cancel. */
  installing: boolean;
  /**
   * This install takes the model from a file on this computer (found or picked) and is still on
   * that part: checking the file, then copying it if it can't be linked. False once the engine's
   * download starts, and after a reload mid-install (the source is not known then).
   */
  usingFile: boolean;
  /** Cancel was clicked and the backend has not confirmed it yet. */
  cancelling: boolean;
  /** Known once a stage has run for a second or more. */
  rate: InstallRate | null;
  /** The whole download done so far, 0 to 1, or null when its size is unknown. */
  fraction: number | null;
  /** Starts the install; `modelPath` is a file the user picked, otherwise a found copy or the download. */
  start: (modelPath?: string | null) => Promise<void>;
  /** Opens a file picker for a model file and starts the install with it (nothing if cancelled). */
  startFromFile: () => Promise<void>;
  cancel: () => Promise<void>;
  remove: () => Promise<void>;
}

const FINISHED: ReadonlySet<LocalInstall['stage']> = new Set(['done', 'error', 'cancelled']);
const DOWNLOADING: ReadonlySet<LocalInstall['stage']> = new Set(['engine', 'model']);
/** Speed is measured over this much recent time, so it follows changes without jumping about. */
const WINDOW_MS = 6000;

interface Sample {
  at: number;
  received: number;
}

export function useLocalAi({
  status,
  onStatus,
  onFinished,
}: {
  /** The private AI's status from connection_status; null until it is known. */
  status: LocalStatus | null;
  /** A fresh status, read after the install ends or the AI is removed. */
  onStatus: (status: LocalStatus) => void;
  /** Runs once when an install ends. */
  onFinished: (stage: 'done' | 'error' | 'cancelled') => void;
}): LocalAi {
  const [install, setInstall] = useState<LocalInstall | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [rate, setRate] = useState<InstallRate | null>(null);
  const [fraction, setFraction] = useState<number | null>(null);
  const [usingFile, setUsingFile] = useState(false);
  const fromFile = useRef(false);
  const samples = useRef<{ stage: string; points: Sample[] }>({ stage: '', points: [] });
  /** The download's size when it started (what local_status said was still to fetch). */
  const planned = useRef(0);
  const callbacks = useRef({ onStatus, onFinished });
  useEffect(() => {
    callbacks.current = { onStatus, onFinished };
  });

  // An install already running when the window opened (after a reload) is measured against what was left then.
  const statusInstall = status?.install ?? null;
  useEffect(() => {
    if (status && planned.current === 0) planned.current = status.download_bytes;
  }, [status]);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;

    function measure(next: LocalInstall) {
      if (!DOWNLOADING.has(next.stage)) return;
      const now = performance.now();
      const track = samples.current;
      if (track.stage !== next.stage) {
        samples.current = { stage: next.stage, points: [] };
        setRate(null);
      }
      const points = samples.current.points;
      points.push({ at: now, received: next.received });
      while (points.length > 2 && now - points[0].at > WINDOW_MS) points.shift();
      const first = points[0];
      const span = now - first.at;
      const gained = next.received - first.received;
      // The engine comes before the model, so time left during it counts the model too.
      const after = next.stage === 'engine' ? Math.max(0, planned.current - next.total) : 0;
      if (span >= 1000 && gained > 0) {
        const bytesPerSecond = (gained / span) * 1000;
        setRate({ bytesPerSecond, secondsLeft: (next.total - next.received + after) / bytesPerSecond });
      }
      const whole = planned.current;
      // Copying a model file is not part of the download that `planned` measures.
      if (whole > 0 && !(fromFile.current && next.stage === 'model')) {
        const before = next.stage === 'model' ? Math.max(0, whole - next.total) : 0;
        setFraction(Math.min(1, (before + next.received) / whole));
      }
    }

    function handle(text: string) {
      let next: LocalInstall;
      try {
        next = JSON.parse(text) as LocalInstall;
      } catch {
        return;
      }
      setInstall(next);
      setStarting(false);
      if (next.stage === 'engine' || next.stage === 'extracting') {
        fromFile.current = false;
        setUsingFile(false);
      }
      measure(next);
      if (!FINISHED.has(next.stage)) return;
      setCancelling(false);
      setRate(null);
      samples.current = { stage: '', points: [] };
      void command('local_status')
        .then((fresh) => {
          if (disposed) return;
          planned.current = fresh.download_bytes;
          callbacks.current.onStatus(fresh);
        })
        .catch(() => {})
        .finally(() => {
          if (!disposed) callbacks.current.onFinished(next.stage as 'done' | 'error' | 'cancelled');
        });
    }

    void onEvent('local-install', (text) => {
      if (!disposed) handle(text);
    }).then((fn) => {
      if (disposed) fn();
      else stop = fn;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const latest = install ?? statusInstall;
  const installing = starting || (!!latest && !FINISHED.has(latest.stage));
  // Between the click and the first event, an earlier error or cancel is no longer news.
  const current = starting && latest && FINISHED.has(latest.stage) ? null : latest;

  async function start(modelPath: string | null = null) {
    if (installing) return;
    const file = modelPath ?? (status && !status.model_installed ? status.found_model : null);
    fromFile.current = !!file;
    setUsingFile(!!file);
    planned.current = status?.download_bytes ?? 0;
    samples.current = { stage: '', points: [] };
    setRate(null);
    // While a model file is checked the download has not started: no percentage yet.
    setFraction(planned.current > 0 && !file ? 0 : null);
    setInstall(null);
    setStarting(true);
    try {
      await command('install_local', { modelPath });
    } catch (e) {
      setStarting(false);
      setInstall({ stage: 'error', received: 0, total: 0, message: String(e) });
    }
  }

  async function startFromFile() {
    if (installing) return;
    const path = await chooseModelFile();
    if (path) await start(path);
  }

  async function cancel() {
    if (!installing) return;
    setCancelling(true);
    try {
      await command('cancel_local_install');
    } catch (e) {
      setCancelling(false);
      throw e;
    }
  }

  async function remove() {
    const fresh = await command('remove_local');
    setInstall(null);
    setFraction(null);
    planned.current = fresh.download_bytes;
    callbacks.current.onStatus(fresh);
  }

  return {
    install: current,
    installing,
    usingFile,
    cancelling,
    rate,
    fraction: installing ? fraction : null,
    start,
    startFromFile,
    cancel,
    remove,
  };
}
