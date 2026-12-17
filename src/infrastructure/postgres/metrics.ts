import { Pool } from 'pg';


export function createMetricsReader(pool: Pool): () => Promise<string> {
  return async () => {
    const result = await pool.query('SELECT status, count(*)::int AS total FROM notification GROUP BY status');

    const totals: Record<string, number> = { PENDING: 0, DELIVERED: 0, FAILED: 0 };
    for (const row of result.rows) {
      totals[row.status] = row.total;
    }

    const lines = [
      '# HELP tracking_notifier_notifications Webhook notifications by status.',
      '# TYPE tracking_notifier_notifications gauge',
    ];
    for (const [status, total] of Object.entries(totals)) {
      lines.push(`tracking_notifier_notifications{status="${status}"} ${total}`);
    }
    return lines.join('\n') + '\n';
  };
}