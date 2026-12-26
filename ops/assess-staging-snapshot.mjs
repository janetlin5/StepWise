// Owner-collected, aggregate staging snapshot only. No credentials, network, or writes.
// Input: JSON object returned by stepwise_usage.ai_operations_snapshot().
import { pathToFileURL } from 'node:url';
const criticalSignals = ['budget_overrun','reservation_mismatch','receipt_inconsistency','measured_overrun','retained_spend_exceeds_budget','stale_evidence_required'];
const warningSignals = ['uncertain_usage','budget_exhausted','budget_at_80_percent','unattributed_spend_requires_review'];
const scopes = ['global','guest'];
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const isBool = x => typeof x === 'boolean';
const isCount = x => Number.isSafeInteger(x) && x >= 0;
const counts = ['event_count','receipts','stale_pending','recoverable','legacy_unreceipted_holds','missing_provider_request_ids','legacy_receipts','uncertain_count','receipt_inconsistencies','measured_overruns','stale_evidence_required'];
const result = (severity, findings) => ({ environment:'staging', status:severity, findings });
export function assessStagingSnapshot(snapshot, now = Date.now()) {
  const invalid = () => result('critical',['invalid_or_incomplete_snapshot']);
  if (!isObject(snapshot) || !Number.isFinite(now)) return invalid();
  const timestamp = typeof snapshot.observed_at === 'string' ? Date.parse(snapshot.observed_at) : NaN;
  if (!Number.isFinite(timestamp) || timestamp > now + 60_000) return invalid();
  if (now - timestamp > 15 * 60_000) return result('critical',['snapshot_stale']);
  const month = new Date(now).toISOString().slice(0,7)+'-01';
  if (snapshot.month_utc !== month) return result('critical',['snapshot_wrong_utc_month']);
  const gate = snapshot.current_gate, backlog = snapshot.prior_month_backlog;
  if (!isObject(gate) || !['present','enabled','guest_enabled','policy_registered'].every(k=>isBool(gate[k])) ||
      (gate.present && !isBool(gate.enabled_without_registered_policy)) ||
      !isObject(backlog) || !isCount(backlog.prior_month_pending)) return invalid();
  const critical = [], warning = [], info = [];
  if (!gate.present) critical.push('dispatch_gate_missing');
  if (gate.enabled || gate.guest_enabled) critical.push('staging_paid_gate_enabled');
  if (gate.enabled_without_registered_policy || (gate.enabled && !gate.policy_registered)) critical.push('enabled_without_registered_policy');
  if (backlog.prior_month_pending > 0) warning.push('prior_month_pending');
  for (const scope of scopes) {
    const report = snapshot[scope];
    if (!isObject(report) || !isBool(report.budget_configured) || !isObject(report.signals) ||
        !counts.every(k=>isCount(report[k])) ||
        ![...criticalSignals,...warningSignals,'budget_missing'].every(k=>isBool(report.signals[k]))) return invalid();
    if (report.signals.budget_missing === report.budget_configured ||
        report.recoverable > report.stale_pending ||
        report.stale_evidence_required !== report.stale_pending - report.recoverable ||
        report.signals.stale_evidence_required !== (report.stale_evidence_required>0) ||
        report.signals.uncertain_usage !== (report.uncertain_count>0) ||
        report.signals.measured_overrun !== (report.measured_overruns>0) ||
        report.signals.receipt_inconsistency !== (report.receipt_inconsistencies>0)) return invalid();
    for (const signal of criticalSignals) if (report.signals[signal]) critical.push(scope+':'+signal);
    for (const signal of warningSignals) if (report.signals[signal]) warning.push(scope+':'+signal);
    if (report.signals.budget_missing) {
      if (gate.enabled || gate.guest_enabled) critical.push(scope+':budget_missing_with_gate_enabled');
      else if (report.event_count > 0 || report.receipts > 0) warning.push(scope+':budget_missing_with_activity');
      else info.push(scope+':budget_not_configured_expected_while_disabled');
    }
    if (report.recoverable > 0) warning.push(scope+':recoverable_stale_work');
    if (report.legacy_unreceipted_holds > 0) critical.push(scope+':legacy_unreceipted_holds');
    if (report.missing_provider_request_ids > 0) warning.push(scope+':missing_provider_request_ids');
    if (report.legacy_receipts > 0) warning.push(scope+':legacy_receipts');
  }
  return result(critical.length?'critical':warning.length?'warning':'clear',[...critical,...warning,...info]);
}
async function main() {
  // Limit memory; never echo raw input or errors (which could contain unexpected identifiers).
  let bytes=0; const chunks=[];
  try {
    for await (const chunk of process.stdin) {
      bytes+=chunk.length;
      if (bytes>131072) throw new Error('too_large');
      chunks.push(Buffer.from(chunk));
    }
    const assessment=assessStagingSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    console.log(JSON.stringify(assessment));
    process.exitCode=assessment.status==='critical'?2:assessment.status==='warning'?1:0;
  } catch {
    console.log(JSON.stringify(result('critical',['invalid_or_incomplete_snapshot'])));
    process.exitCode=2;
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
