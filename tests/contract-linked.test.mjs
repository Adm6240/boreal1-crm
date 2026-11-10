import test from 'node:test';
import assert from 'node:assert/strict';
import {nextLinkedReference,linkedCharge,linkedDates} from '../server/contract-linked.mjs';

test('Related backup and addendum references share a suffix sequence without renumbering other orders',()=>{
 assert.equal(nextLinkedReference('5000',['5000','5002','5000-1','5000-3','50000-9','5000-0','5000-1x']), '5000-4');
 assert.throws(()=>nextLinkedReference('',[]),/número/);
});
test('Addendum is effective on signature while equipment warranty starts only on delivery',()=>{
 assert.deepEqual(linkedDates('addendum','2026-11-01',null,12),{effectiveAt:'2026-11-01',warrantyStart:null,warrantyEnd:null});
 assert.deepEqual(linkedDates('addendum','2026-11-01','2026-11-10',12),{effectiveAt:'2026-11-01',warrantyStart:'2026-11-10',warrantyEnd:'2027-11-10'});
 assert.deepEqual(linkedDates('backup',null,'2026-11-10',12),{effectiveAt:null,warrantyStart:'2026-11-10',warrantyEnd:'2027-11-10'});
});

test('Backup is free and addendum adds only its own quantity for the stated months',()=>{
 assert.deepEqual(linkedCharge('backup',25,999,24),{monthly:0,total:0});
 assert.deepEqual(linkedCharge('addendum',10,100,12),{monthly:1000,total:12000});
 assert.throws(()=>linkedCharge('addendum',10,100,0));
 assert.throws(()=>linkedCharge('addendum',10,-1,12));
});
