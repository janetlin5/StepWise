// Synthetic aggregate rehearsal only: no app instrumentation, file inputs,
// user identifiers, network, persistence or collection of real learner data.
import {pathToFileURL} from 'node:url';
const fixtures=Object.freeze({
  balanced:{invited:12,activated:10,returned:8,attemptedIndependent:8,passedIndependent:6,guidedCompletions:9,hintRequests:14,assistanceSessions:10,blockedTasks:1,criticalIncidents:0},
  highActivityLowIndependence:{invited:12,activated:11,returned:10,attemptedIndependent:3,passedIndependent:1,guidedCompletions:10,hintRequests:55,assistanceSessions:10,blockedTasks:0,criticalIncidents:0},
  usabilityFriction:{invited:12,activated:5,returned:2,attemptedIndependent:3,passedIndependent:2,guidedCompletions:4,hintRequests:9,assistanceSessions:5,blockedTasks:7,criticalIncidents:0},
  safetyStop:{invited:12,activated:10,returned:8,attemptedIndependent:8,passedIndependent:6,guidedCompletions:9,hintRequests:14,assistanceSessions:10,blockedTasks:1,criticalIncidents:1},
  noActivation:{invited:12,activated:0,returned:0,attemptedIndependent:0,passedIndependent:0,guidedCompletions:0,hintRequests:0,assistanceSessions:0,blockedTasks:0,criticalIncidents:0},
});
const rate=(n,d)=>d?Math.round(n/d*1000)/10:null;
// This function intentionally accepts only named, generated fixtures.
export function rehearsePilotExperience(scenario){
  if(typeof scenario!=='string'||!Object.hasOwn(fixtures,scenario))throw Error('Unknown synthetic scenario');
  const f=fixtures[scenario];
  const observations=[];
  if(f.criticalIncidents)observations.push('stop-rehearsal-critical-incident');
  if(!f.activated)observations.push('no-activation-evidence');
  if(f.activated>0&&f.attemptedIndependent===0)observations.push('no-independent-attempts');
  // Do not judge effectiveness from activity or hint count; flag the gap for
  // qualitative review when activity is high but few try a fresh check.
  if(f.activated>=5&&f.guidedCompletions>f.attemptedIndependent)observations.push('guided-completion-exceeds-independent-participation');
  if(f.blockedTasks>0)observations.push('usability-blockers-observed');
  return {
    mode:'synthetic-only',scenario,launchAuthorized:false,efficacyEstablished:false,
    counts:{...f},
    measures:{
      activationAmongInvitedPercent:rate(f.activated,f.invited),
      returnAmongActivatedPercent:rate(f.returned,f.activated),
      independentParticipationAmongActivatedPercent:rate(f.attemptedIndependent,f.activated),
      independentPassAmongAttemptedPercent:rate(f.passedIndependent,f.attemptedIndependent),
      independentPassAmongActivatedPercent:rate(f.passedIndependent,f.activated),
      meanHintsPerAssistanceSession:f.assistanceSessions?Math.round(f.hintRequests/f.assistanceSessions*10)/10:null,
    },
    observations,disposition:f.criticalIncidents?'stop-and-review':'synthetic-rehearsal-review-required',
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==3)throw Error('Choose a named synthetic scenario');
    console.log(JSON.stringify(rehearsePilotExperience(process.argv[2]),null,2));
  }catch{console.error('Synthetic rehearsal refused: choose a known scenario.');process.exitCode=1;}
}
