globalThis.raceInbox = (() => {
  const db = () => new Promise((resolve,reject) => {
    const request = indexedDB.open("dust-bowl-race-inbox", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pending");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function run(mode, make) {
    const conn = await db();
    try {
      return await new Promise((resolve,reject) => {
        const tx = conn.transaction("pending", mode);
        const result = make(tx.objectStore("pending"));
        tx.oncomplete = () => resolve(result.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { conn.close(); }
  }
  const cutoff = () => Date.now();
  const save = (id, file) => run("readwrite", store => store.put({file,expires:Date.now()+2*60*60*1000}, id));
  const read = async id => {
    const v = await run("readonly", store => store.get(id));
    return v && v.expires>=Date.now() ? v.file : null;
  };
  const remove = id => run("readwrite", store => store.delete(id));
  const prune = () => run("readwrite", store => {
    const req = store.openCursor();
    req.onsuccess = () => { const cursor = req.result; if (!cursor) return;
      if (!cursor.value.expires || cursor.value.expires < cutoff()) cursor.delete();
      cursor.continue();
    };
    return req;
  });
  return {save,read,remove,prune};
})();