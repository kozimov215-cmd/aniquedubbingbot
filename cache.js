// Bounded TTL cache with shared in-flight requests. Failures are never cached.
export function createCache({ttl=30000,max=5000,now=Date.now}={}) {
  const values=new Map(),pending=new Map();
  function set(key,value){values.delete(key);values.set(key,{value,until:now()+ttl});while(values.size>max)values.delete(values.keys().next().value);return value;}
  return {
    get(key){const row=values.get(key);if(!row)return undefined;if(row.until<=now()){values.delete(key);return undefined;}return row.value;},
    set,delete(key){values.delete(key);},
    async load(key,fetcher){const hit=this.get(key);if(hit!==undefined)return hit;if(pending.has(key))return pending.get(key);const task=Promise.resolve().then(fetcher).then(value=>set(key,value)).finally(()=>pending.delete(key));pending.set(key,task);return task;}
  };
}
