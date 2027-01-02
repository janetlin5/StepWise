import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { assessStagingSnapshot } from '../ops/assess-staging-snapshot.mjs';
const now=Date.parse('2026-12-26T12:00:00Z');
const report=()=>({budget_configured:false,event_count:0,receipts:0,stale_pending:0,recoverable:0,legacy_unreceipted_holds:0,missing_provider_request_ids:0,legacy_receipts:0,uncertain_count:0,receipt_inconsistencies:0,measured_overruns:0,stale_evidence_required:0,
 signals:{budget_missing:true,budget_overrun:false,reservation_mismatch:false,receipt_inconsistency:false,measured_overrun:false,retained_spend_exceeds_budget:false,stale_evidence_required:false,uncertain_usage:false,budget_exhausted:false,budget_at_80_percent:false,unattributed_spend_requires_review:false}});
const fixture=()=>({observed_at:new Date(now).toISOString(),month_utc:'2026-12-01',global:report(),guest:report(),
 current_gate:{present:true,enabled:false,guest_enabled:false,policy_registered:false,enabled_without_registered_policy:false},prior_month_backlog:{prior_month_pending:0}});
const check=(change,status,code)=>{
 const data=fixture();change(data);const out=assessStagingSnapshot(data,now);
 assert.equal(out.status,status); assert.ok(out.findings.includes(code),JSON.stringify(out));
};
test('disabled empty staging is clear; no budget funding required',()=>check(()=>{},'clear','global:budget_not_configured_expected_while_disabled'));
test('unexpected staging paid enablement is critical',()=>check(x=>{x.current_gate.enabled=true},'critical','staging_paid_gate_enabled'));
test('unexpected guest enablement is critical',()=>check(x=>{x.current_gate.guest_enabled=true},'critical','staging_paid_gate_enabled'));
test('absent gate is critical',()=>check(x=>{x.current_gate.present=false},'critical','dispatch_gate_missing'));
test('missing or malformed report fails closed',()=>check(x=>{delete x.guest.signals.receipt_inconsistency},'critical','invalid_or_incomplete_snapshot'));
test('inconsistent aggregate fails closed',()=>check(x=>{x.guest.uncertain_count=1},'critical','invalid_or_incomplete_snapshot'));
test('stale snapshot is critical',()=>check(x=>{x.observed_at=new Date(now-16*60000).toISOString()},'critical','snapshot_stale'));
test('future snapshot is invalid',()=>check(x=>{x.observed_at=new Date(now+61000).toISOString()},'critical','invalid_or_incomplete_snapshot'));
test('prior month is not the current snapshot',()=>check(x=>{x.month_utc='2026-11-01'},'critical','snapshot_wrong_utc_month'));
test('80% threshold produces warning',()=>check(x=>{x.global.budget_configured=true;x.global.signals.budget_missing=false;x.global.signals.budget_at_80_percent=true},'warning','global:budget_at_80_percent'));
test('overrun takes precedence over warnings',()=>check(x=>{x.global.budget_configured=true;x.global.signals.budget_missing=false;x.global.signals.budget_at_80_percent=true;x.global.signals.budget_overrun=true},'critical','global:budget_overrun'));
test('receipt inconsistency is critical',()=>check(x=>{x.global.receipt_inconsistencies=1;x.global.signals.receipt_inconsistency=true},'critical','global:receipt_inconsistency'));
test('uncertain usage warns absent stale evidence',()=>check(x=>{x.global.uncertain_count=1;x.global.signals.uncertain_usage=true},'warning','global:uncertain_usage'));
test('stale unmeasured hold is critical',()=>check(x=>{x.global.stale_pending=1;x.global.stale_evidence_required=1;x.global.signals.stale_evidence_required=true},'critical','global:stale_evidence_required'));
test('recoverable work warns without automatic recovery',()=>check(x=>{x.guest.stale_pending=1;x.guest.recoverable=1},'warning','guest:recoverable_stale_work'));
test('prior-month hold warns across cutoff',()=>check(x=>{x.prior_month_backlog.prior_month_pending=1},'warning','prior_month_pending'));
test('raw input never leaks through the CLI error path',()=>{
 const out=spawnSync(process.execPath,['ops/assess-staging-snapshot.mjs'],{input:'private-example-invalid-json',encoding:'utf8'});
 assert.equal(out.status,2); assert.doesNotMatch(out.stdout+out.stderr,/private-example/);
});
