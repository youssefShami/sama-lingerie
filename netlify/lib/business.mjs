import { change, commerce, MAX_STOCK, moveStock } from './commerce.mjs';
import { beirutDay } from './register.mjs';
import { id, text, integer } from './validation.mjs';
const fail = (error, status = 400) => ({ error, status });

export function businessReport(state, period) {
  const sales = Object.values(state.posSales || {}).filter(sale => sale.day.startsWith(period));
  const returns = Object.values(state.posReturns || {}).filter(row => row.day.startsWith(period));
  const expenses = Object.values(state.expenses || {}).filter(row => row.day.startsWith(period));
  const purchases = Object.values(state.purchases || {}).filter(row => row.day.startsWith(period));
  let cost = 0, unknown = 0;
  for (const sale of sales) for (const line of sale.lines) {
    if (line.costCents == null) unknown += line.qty;
    else cost += line.costCents * line.qty;
  }
  for (const entry of returns) for (const line of entry.lines) {
    const original = state.posSales?.[entry.saleId]?.lines[line.index];
    if (line.restocked && original?.costCents != null) cost -= original.costCents * line.qty;
    else if (line.restocked) unknown += line.qty;
  }
  const posNetCents = sales.reduce((n,row) => n + row.totalCents, 0) - returns.reduce((n,row) => n + row.refundCents, 0);
  const expenseCents = expenses.reduce((n,row) => n + row.amountCents, 0);
  return { posNetCents, knownCostCents:cost, unknownCostUnits:unknown, expenseCents,
    estimatedProfitCents:unknown ? null : posNetCents - cost - expenseCents,
    purchaseCents:purchases.reduce((n,row) => n + row.quantity*row.unitCostCents,0),
    expenses:expenses.sort((a,b)=> b.at.localeCompare(a.at)), purchases:purchases.sort((a,b)=> b.at.localeCompare(a.at)) };
}
export async function businessData(period, page, catalog) {
  const state = await commerce();
  const movements = (state.stockMovements || []).filter(row => beirutDay(new Date(row.at)).startsWith(period)).slice().reverse();
  return { ...businessReport(state, period), movements:movements.slice((page-1)*50,page*50), movementCount:movements.length,
    products:(catalog?.products || []).map(p=>({id:p.id,name:p.en,variants:state.inventory[p.id]?.variants ? Object.keys(state.inventory[p.id].variants) : null})) };
}
export async function saveBusiness(actor, input, catalog) {
  if (!['expense','purchase'].includes(input.action) || !/^[a-f0-9-]{36}$/.test(input.requestId || '')) return fail('Invalid record');
  const now = new Date(), day = beirutDay(now), at = now.toISOString();
  if (input.action === 'expense') {
    if (!text(input.description, 160, 2) || !integer(input.amountCents, 1, 999999999)) return fail('Enter a description and valid USD expense');
    return change(state => {
      state.expenses ||= {};
      if (Object.hasOwn(state.expenses,input.requestId)) return { result:{ok:true} };
      state.expenses[input.requestId] = {id:input.requestId, description:input.description.trim(), amountCents:input.amountCents, day, at, by:actor.username};
      return {value:state,result:{ok:true}};
    });
  }
  const product = id(input.productId) && catalog?.products?.find(p=>p.id===input.productId);
  if (!product || !text(input.supplier,120,2) || !text(input.reference ?? '',100) || !integer(input.quantity,1,MAX_STOCK) || !integer(input.unitCostCents,0,999999999) || !text(input.variant ?? '',62) || !Number.isSafeInteger(input.quantity*input.unitCostCents)) return fail('Review supplier, item, quantity and unit cost');
  return change(state => {
    state.purchases ||= {};
    if (Object.hasOwn(state.purchases,input.requestId)) return {result:{ok:true}};
    const record = state.inventory[product.id];
    if (record?.quantity == null) return {result:fail('Set the starting stock before recording a purchase',409)};
    if (record.quantity+input.quantity>MAX_STOCK) return {result:fail('Stock exceeds the supported limit')};
    let line = {id:product.id};
    if (record.variants) {
      if (typeof input.variant !== 'string' || !Object.hasOwn(record.variants,input.variant)) return {result:fail('Choose a counted size and color',409)};
      const index = input.variant.lastIndexOf('|'); line = {...line,size:input.variant.slice(0,index),color:input.variant.slice(index+1)};
    } else if (input.variant) return {result:fail('This item is counted by total stock',409)};
    moveStock(record,line,input.quantity);
    state.purchases[input.requestId] = {id:input.requestId,productId:product.id,name:product.en,variant:input.variant || '',supplier:input.supplier.trim(),reference:(input.reference||'').trim(),quantity:input.quantity,unitCostCents:input.unitCostCents,day,at,by:actor.username};
    return {value:state,result:{ok:true}};
  }, {type:'supplier purchase',by:actor.username,reference:input.requestId});
}
