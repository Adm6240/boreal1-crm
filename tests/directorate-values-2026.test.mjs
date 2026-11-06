import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

test('Imports only Danielle monthly values into executive actuals and protects existing rows',async()=>{
 const env=environment(),token='fixture-directorate-token';
 env.BOREAL_DIRECTORATE_VALUES_TOKEN_SHA256=createHash('sha256').update(token).digest('hex');
 env.BOREAL_DIRECTORATE_VALUES_EXPIRES_AT=String(Date.now()+60000);
 env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,consultant_name,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)').run('director-test','director@example.test','Dani','executive-director','Danielle','fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,consultant_name,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)').run('ceo-test','ceo@example.test','Rodrigo','ceo','Rodrigo','fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO sales_history VALUES (2026,?,?,1,?,?,?,?)').run('danielle','Danielle',12345,'old','fixture','2026');
 const url='/api/maintenance/directorate-values-20261106',headers={'Content-Type':'application/json','x-boreal-maintenance-token':token};
 const call=async body=>worker.fetch(request(url,{method:'POST',headers,body:JSON.stringify(body)}),env);
 assert.equal((await worker.fetch(request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"preview"}'}),env)).status,403);
 const preview=await (await call({action:'preview'})).json();assert.equal(preview.linkedDirector,1);assert.equal(preview.ceoOverlap,false);assert.equal(preview.existing.length,1);
 const months=[12000,...Array(10).fill(0)];const body={action:'apply',year:2026,consultant:'Danielle',months,expected:preview.existing};
 assert.equal((await call({...body,expected:[{...preview.existing[0],amount_cents:1}]})).status,409);
 const applied=await call(body);assert.equal(applied.status,200);assert.equal((await applied.json()).totalCents,12000);
 const result=await (await worker.fetch(request('/api/goals/executive?year=2026'),env)).json();
 assert.equal(result.monthly['Diretora executiva'][0],120);assert.equal(result.monthly.CEO[0],0);
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM sales_history WHERE consultant_key=?').get('rodrigo').n,0);
});
