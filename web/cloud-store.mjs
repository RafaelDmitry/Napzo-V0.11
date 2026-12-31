// Keep the browser and account lists independent. Never include the live GPS fix.
function validRow(row, history) {
  if (!row || typeof row.entry !== 'string' || !/^[a-zA-Z0-9.,-]{1,80}$/.test(row.entry)) return false;
  const p = row.place;
  return Array.isArray(p) && p.length === 4 &&
    typeof p[0] === 'string' && p[0].length <= 180 &&
    typeof p[1] === 'string' && p[1].length <= 300 &&
    Number.isFinite(p[2]) && Math.abs(p[2]) <= 90 && Number.isFinite(p[3]) && Math.abs(p[3]) <= 180 &&
    Number.isSafeInteger(row.time) && row.time > 0 && row.time <= 8640000000000000 &&
    (!history || (typeof row.demo === 'boolean' && Number.isInteger(row.transport) &&
      row.transport >= 0 && row.transport <= 6 && Number.isInteger(row.trigger) && row.trigger >= 0 && row.trigger <= 5));
}
export function readLists(snapshot) {
  if (!snapshot.exists()) return {saved:[],history:[]};
  const {saved,history}=snapshot.data();
  if (![saved,history].every((rows,i)=>Array.isArray(rows) && rows.length<=100 &&
      rows.every(row=>validRow(row,i===1)))) throw new Error('Invalid notebook format');
  return {saved,history};
}
export function applyChange(data,{category,op,value,entry}) {
  if (!['saved','history'].includes(category) || !['put','delete','clear'].includes(op)) throw Error('Invalid action');
  let rows=data[category].filter(row=>row.entry!==entry);
  if (op==='put') {
    const row={...value,entry};
    if (!validRow(row,category==='history')) throw Error('Invalid entry');
    rows.unshift(row);
  }
  if (op==='clear' && category!=='history') throw Error('Invalid clear');
  return {...data,[category]:op==='clear'?[]:rows.slice(0,100)};
}
export function createStore({db,doc,getDocFromServer,runTransaction,uid,onHistory}) {
  const ref=doc(db,'notebooks',uid);
  return async command=>{
    if (!command) return readLists(await getDocFromServer(ref));
    return runTransaction(db, async tx=>{
      const snapshot=await tx.get(ref);
      const book=applyChange(readLists(snapshot),command);
      if (!book.saved.length && !book.history.length) tx.delete(ref);
      else tx.set(ref,book);
      if(command.category==='history')onHistory?.(tx,book.history);
      return book;
    });
  };
}
