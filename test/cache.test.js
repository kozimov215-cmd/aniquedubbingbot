import test from 'node:test';
import assert from 'node:assert/strict';
import {createCache} from '../cache.js';
test('Cache: TTL, hajm chegarasi, parallel so‘rov va xatodan tiklanish',async()=>{
  let time=0,calls=0;
  const cache=createCache({ttl:10,max:2,now:()=>time});
  const load=async()=>{calls++;await Promise.resolve();return 42;};
  assert.deepEqual(await Promise.all([cache.load('a',load),cache.load('a',load)]),[42,42]);
  assert.equal(calls,1);
  assert.equal(await cache.load('a',load),42);assert.equal(calls,1);
  time=11;await cache.load('a',load);assert.equal(calls,2);
  cache.set('b',null);cache.set('c',3);assert.equal(cache.get('a'),undefined);assert.equal(cache.get('b'),null);
  await assert.rejects(cache.load('error',async()=>{throw new Error('offline');}));
  assert.equal(await cache.load('error',async()=>99),99);
});
