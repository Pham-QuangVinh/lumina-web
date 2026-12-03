// Manual maintenance only; default is dry-run. Never invoked by the application.
import { pathToFileURL } from 'node:url';
import type { MonitoringClient } from '../src/models/securityMonitoringModel.js';

export async function retentionPlan(client: MonitoringClient, now = new Date()) {
  const eventCutoff = new Date(now.getTime()-90*86400000).toISOString(), alertCutoff=new Date(now.getTime()-180*86400000).toISOString();
  const result=await client.query("SELECT (SELECT count(*)::integer FROM security_events WHERE occurred_at<$1) events,(SELECT count(*)::integer FROM security_alerts WHERE status IN ('RESOLVED','FALSE_POSITIVE') AND closed_at<$2) alerts,(SELECT count(*)::integer FROM security_alerts WHERE status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING')) active_alerts_retained",[eventCutoff,alertCutoff]);
  return {...result.rows[0],eventCutoff,alertCutoff};
}
export async function applyRetentionBatch(client: MonitoringClient, now = new Date()) {
  const plan=await retentionPlan(client,now);
  const events=await client.query('WITH expired AS (SELECT id FROM security_events WHERE occurred_at<$1 ORDER BY occurred_at,id LIMIT 1000) DELETE FROM security_events WHERE id IN (SELECT id FROM expired)',[plan.eventCutoff]);
  const alerts=await client.query("SELECT id FROM security_alerts WHERE status IN ('RESOLVED','FALSE_POSITIVE') AND closed_at<$1 ORDER BY closed_at,id LIMIT 1000 FOR UPDATE",[plan.alertCutoff]);
  const ids=alerts.rows.map(row=>row.id);
  if(ids.length){await client.query('DELETE FROM security_alert_history WHERE alert_id=ANY($1::uuid[])',[ids]);await client.query('DELETE FROM security_alerts WHERE id=ANY($1::uuid[])',[ids]);}
  return {deletedEvents:events.rowCount,deletedTerminalAlerts:ids.length,activeAlertsRetained:plan.active_alerts_retained};
}
async function main(){
  const args=process.argv.slice(2);
  if(args.includes('--help')){console.log('Dry-run: security:retention -- --dry-run. Apply one batch: --apply --confirm-schema SCHEMA --confirm-host HOST --confirm-database DATABASE. Use a separately authorized maintenance connection.');return;}
  const allowed=new Set(['--dry-run','--apply','--confirm-schema','--confirm-host','--confirm-database']);
  const options:Record<string,string|boolean>={};
  for(let i=0;i<args.length;i++){const arg=args[i];if(!allowed.has(arg)||options[arg]!==undefined)throw new Error('Invalid retention arguments');if(arg.startsWith('--confirm-')){const value=args[++i];if(!value||value.startsWith('--'))throw new Error('Missing confirmation value');options[arg]=value;}else options[arg]=true;}
  if(options['--apply']&&options['--dry-run'])throw new Error('Choose dry-run or apply');
  if(options['--apply']&&!['--confirm-schema','--confirm-host','--confirm-database'].every(key=>typeof options[key]==='string'))throw new Error('Explicit schema, host and database confirmations are required before apply');
  const {pool,transaction,requestDatabase}=await import('../src/models/database.js');
  const {config}=await import('../src/config/runtime.js');
  try{
    const url=new URL(config.databaseUrl);
    if(options['--apply']&&(options['--confirm-schema']!==config.schema||options['--confirm-host']!==url.hostname||options['--confirm-database']!==decodeURIComponent(url.pathname.slice(1))))throw new Error('Maintenance target confirmation does not match configuration');
    const result=await transaction(()=>options['--apply']?applyRetentionBatch(requestDatabase()):retentionPlan(requestDatabase()));
    console.log(JSON.stringify({mode:options['--apply']?'APPLY_ONE_BATCH':'DRY_RUN',schema:config.schema,...result}));
  }finally{await pool.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Retention failed. Check arguments, target and maintenance privileges; no credentials printed.');process.exitCode=1;});
