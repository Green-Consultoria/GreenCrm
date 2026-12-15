/**
 * G40 · saúde da fila da Meta. O web saudável não prova que o consumidor está vivo: aqui o sinal do worker, a
 * idade do que já podia ter sido processado, as falhas definitivas e a latência viram um estado e uma lista de
 * alertas. Só números e códigos: nada de dado de lead, token ou URL.
 *
 * Idade da fila conta a partir de `available_at`, e não da criação: um evento que espera a próxima tentativa
 * (1 min a 12 h depois, ver RETRY_DELAYS) não está atrasado, está agendado.
 */
import type { Db } from "../db";
import { MAX_ATTEMPTS, STALE_LOCK_MINUTES } from "./meta";

export interface Thresholds {
  /** Sem sinal do worker por mais que isto, ele é considerado parado. O padrão é três vezes o intervalo normal. */
  workerStaleSeconds: number;
  /** Evento pronto para processar há mais que isto, com o worker vivo, é fila atrasada. */
  queueStaleSeconds: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { workerStaleSeconds: 180, queueStaleSeconds: 300 };

export type AlertCode = "worker_never_started" | "worker_stopped" | "queue_stale" | "stuck_processing" | "failed_events" | "sync_waiting";
export type Severity = "critical" | "warning";

export interface QueueAlert {
  code: AlertCode;
  severity: Severity;
  message: string;
}

export interface QueueHealth {
  status: "ok" | "warning" | "critical";
  alerts: QueueAlert[];
  worker: { beat_at: string | null; seconds_ago: number | null; started_at: string | null; processed: number; errors: number };
  events: {
    pending_ready: number;
    scheduled_retry: number;
    processing: number;
    stuck_processing: number;
    failed: number;
    failed_24h: number;
    completed_24h: number;
    retried_24h: number;
    oldest_ready_seconds: number;
    oldest_scheduled_seconds: number | null;
  };
  /** Do recebimento do evento até estar concluído, nas últimas 24 horas. Sem concluídos, nulo (indisponível). */
  latency_seconds: { p50: number | null; p95: number | null; max: number | null };
  sync: { queued: number; oldest_queued_seconds: number };
  thresholds: Thresholds;
}

const minutes = (seconds: number) => (seconds >= 120 ? `${Math.round(seconds / 60)} min` : `${seconds} s`);

/** Regras dos alertas, separadas da leitura do banco para poderem ser testadas com números. */
export function evaluate(health: Omit<QueueHealth, "status" | "alerts">): Pick<QueueHealth, "status" | "alerts"> {
  const alerts: QueueAlert[] = [];
  const { worker, events, sync, thresholds } = health;
  if (worker.seconds_ago === null) {
    alerts.push({ code: "worker_never_started", severity: "critical", message: "O processador da fila nunca deu sinal neste ambiente. Eventos e sincronizações ficam parados até ele iniciar." });
  } else if (worker.seconds_ago > thresholds.workerStaleSeconds) {
    alerts.push({ code: "worker_stopped", severity: "critical", message: `O processador da fila está parado: o último sinal foi há ${minutes(worker.seconds_ago)}.` });
  }
  // Com o worker vivo e a fila pronta há muito tempo, o consumidor está lento ou falhando: o web saudável não diz isso.
  if (worker.seconds_ago !== null && worker.seconds_ago <= thresholds.workerStaleSeconds && events.oldest_ready_seconds > thresholds.queueStaleSeconds) {
    alerts.push({ code: "queue_stale", severity: "critical", message: `Há evento pronto para processar há ${minutes(events.oldest_ready_seconds)}, com o processador ativo.` });
  }
  if (events.stuck_processing > 0) {
    alerts.push({ code: "stuck_processing", severity: "warning", message: `${events.stuck_processing} evento(s) em processamento há mais de ${STALE_LOCK_MINUTES} min; a próxima rodada os devolve à fila.` });
  }
  if (events.failed > 0) {
    alerts.push({ code: "failed_events", severity: "warning", message: `${events.failed} evento(s) com falha definitiva (${MAX_ATTEMPTS} tentativas). É preciso reenfileirar depois de corrigir a causa.` });
  }
  if (sync.queued > 0 && sync.oldest_queued_seconds > thresholds.queueStaleSeconds) {
    alerts.push({ code: "sync_waiting", severity: "warning", message: `Há pedido de sincronização esperando há ${minutes(sync.oldest_queued_seconds)}.` });
  }
  const status = alerts.some((a) => a.severity === "critical") ? "critical" : alerts.length ? "warning" : "ok";
  return { status, alerts };
}

const num = (value: unknown) => Number(value ?? 0);
const orNull = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export async function queueHealth(db: Db, thresholds: Thresholds = DEFAULT_THRESHOLDS): Promise<QueueHealth> {
  const worker = await db.one(
    `select beat_at, started_at, processed, errors, extract(epoch from now() - beat_at)::int as seconds_ago
       from green.worker_heartbeats where worker_name='meta-leads'`,
  );
  const events = (await db.one(
    `select count(*) filter (where status='pending' and available_at <= now())::int as pending_ready,
            count(*) filter (where status='pending' and available_at > now())::int as scheduled_retry,
            count(*) filter (where status='processing')::int as processing,
            count(*) filter (where status='processing' and locked_at < now() - make_interval(mins => $1::int))::int as stuck_processing,
            count(*) filter (where status='failed')::int as failed,
            count(*) filter (where status='failed' and updated_at > now() - interval '24 hours')::int as failed_24h,
            count(*) filter (where status='completed' and processed_at > now() - interval '24 hours')::int as completed_24h,
            count(*) filter (where status='completed' and processed_at > now() - interval '24 hours' and attempts > 1)::int as retried_24h,
            coalesce(extract(epoch from now() - min(available_at) filter (where status='pending' and available_at <= now())), 0)::int as oldest_ready_seconds,
            extract(epoch from now() - min(created_at) filter (where status='pending' and available_at > now()))::int as oldest_scheduled_seconds
       from green.meta_webhook_events`,
    [STALE_LOCK_MINUTES],
  ))!;
  const latency = (await db.one(
    `select percentile_cont(0.5) within group (order by extract(epoch from processed_at - created_at)) as p50,
            percentile_cont(0.95) within group (order by extract(epoch from processed_at - created_at)) as p95,
            max(extract(epoch from processed_at - created_at)) as max
       from green.meta_webhook_events where status='completed' and processed_at > now() - interval '24 hours'`,
  ))!;
  const sync = (await db.one(
    `select count(*)::int as queued, coalesce(extract(epoch from now() - min(started_at)), 0)::int as oldest_queued_seconds
       from green.meta_sync_runs where status='queued'`,
  ))!;

  const base: Omit<QueueHealth, "status" | "alerts"> = {
    worker: {
      beat_at: (worker?.beat_at as string | undefined) ?? null,
      seconds_ago: orNull(worker?.seconds_ago),
      started_at: (worker?.started_at as string | undefined) ?? null,
      processed: num(worker?.processed),
      errors: num(worker?.errors),
    },
    events: {
      pending_ready: num(events.pending_ready), scheduled_retry: num(events.scheduled_retry), processing: num(events.processing),
      stuck_processing: num(events.stuck_processing), failed: num(events.failed), failed_24h: num(events.failed_24h),
      completed_24h: num(events.completed_24h), retried_24h: num(events.retried_24h), oldest_ready_seconds: num(events.oldest_ready_seconds),
      oldest_scheduled_seconds: orNull(events.oldest_scheduled_seconds),
    },
    latency_seconds: { p50: orNull(latency.p50), p95: orNull(latency.p95), max: orNull(latency.max) },
    sync: { queued: num(sync.queued), oldest_queued_seconds: num(sync.oldest_queued_seconds) },
    thresholds,
  };
  return { ...evaluate(base), ...base };
}

/** O que a rota pública do monitor devolve: estado e códigos, sem contagem de registros e sem mensagem livre. */
export const publicView = (health: QueueHealth) => ({
  status: health.status,
  alerts: health.alerts.map((a) => ({ code: a.code, severity: a.severity })),
  worker_seconds_ago: health.worker.seconds_ago,
  oldest_ready_seconds: health.events.oldest_ready_seconds,
});
