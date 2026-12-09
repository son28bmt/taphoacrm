import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { calculateSalesAmount,wholeVnd } from '../utils/pricing.js';
import { dateOnly,dateRange,todayInVietnam } from '../utils/dates.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { optionalText,parse,text,uuid } from '../utils/validation.js';

export const financialReports={ 'doanh-thu':'Doanh thu','loi-nhuan':'Lợi nhuận gộp','lai-lo':'Lãi/lỗ vận hành'};
export const expenseCategories={TRANSPORT:'Vận chuyển',WAREHOUSE:'Kho bãi',PAYROLL:'Nhân sự',OTHER:'Chi phí khác'};
const paymentLabels={COD:'Thu hộ',PREPAID:'Trả trước',CREDIT:'Công nợ'};
const zero=new Prisma.Decimal(0);
const dayInput=text(10,10).transform(dateOnly);
const optionalDay=text(10,10).or(z.literal('')).optional();
const branchInput=z.union([uuid,z.literal('')]).optional();

async function financeBranches(db,actor) {
  if (actor.roleCode==='ADMIN') return db.branch.findMany({select:{id:true,name:true},orderBy:{name:'asc'}});
  const grants=await operationsGrants(db,actor,['ACCOUNTANT']);
  if (!grants.length) throw forbidden();
  return db.branch.findMany({where:{id:{in:grants.map(grant=>grant.branchId)}},select:{id:true,name:true},orderBy:{name:'asc'}});
}

function totals() {
  return {revenue:zero,cost:zero,expenses:zero,missing:0,missingRevenue:zero};
}

function summarize(bucket) {
  const gross=bucket.missing?null:bucket.revenue.minus(bucket.cost);
  return {...bucket,gross,net:gross?.minus(bucket.expenses)??null};
}

export async function financialReport(db,actor,query,mode) {
  const branches=await financeBranches(db,actor);
  const filters=parse(z.object({branchId:branchInput,from:optionalDay,to:optionalDay}),query);
  const today=todayInVietnam();
  const from=filters.from||(filters.to||today).slice(0,8)+'01';
  const to=filters.to||today;
  const fromDate=dateOnly(from),toDate=dateOnly(to);
  const range=dateRange(from,to);
  const days=(+toDate- +fromDate)/86400000+1;
  if (days>366) throw new HttpError(400,'Chọn kỳ báo cáo tối đa 366 ngày.');
  if (filters.branchId&&!branches.some(branch=>branch.id===filters.branchId)) throw forbidden();
  const branchScope={in:filters.branchId?[filters.branchId]:branches.map(branch=>branch.id)};
  const [lines,expenses]=await Promise.all([
    db.deliveryConfirmationLine.findMany({where:{delivered:{gt:0},
      confirmation:{createdAt:range,stop:{order:{branchId:branchScope}}}},select:{
      delivered:true,baseCost:true,orderLine:{select:{factor:true,unitPrice:true,discountPercent:true}},
      confirmation:{select:{createdAt:true,stop:{select:{order:{select:{payment:true}}}}}}
    }}),
    db.operatingExpense.findMany({where:{branchId:branchScope,bookedOn:{gte:fromDate,lte:toDate}},
      include:{branch:{select:{name:true}},actor:{select:{name:true}}},orderBy:[{bookedOn:'desc'},{id:'desc'}]})
  ]);
  const data=totals(), periods=new Map(), payments=new Map();
  const periodKey=day=>days>31?day.slice(0,7):day;
  for (let i=0;i<days;i++) {
    const day=new Date(+fromDate+i*86400000).toISOString().slice(0,10);
    const key=periodKey(day);
    if (!periods.has(key)) periods.set(key,totals());
  }
  for (const {delivered,baseCost,orderLine,confirmation} of lines) {
    const {factor,unitPrice,discountPercent}=orderLine;
    const revenue=calculateSalesAmount(delivered.div(factor),unitPrice,discountPercent);
    const day=todayInVietnam(confirmation.createdAt);
    const payment=confirmation.stop.order.payment;
    payments.set(payment,(payments.get(payment)??zero).plus(revenue));
    const cost=baseCost?.mul(delivered).toDecimalPlaces(0,Prisma.Decimal.ROUND_HALF_UP);
    for (const bucket of [data,periods.get(periodKey(day))]) {
      bucket.revenue=bucket.revenue.plus(revenue);
      if (cost===undefined) {
        bucket.missing++;
        bucket.missingRevenue=bucket.missingRevenue.plus(revenue);
      } else bucket.cost=bucket.cost.plus(cost);
    }
  }
  for (const expense of expenses) {
    if (expense.voidedAt) continue;
    const bucket=periods.get(periodKey(expense.bookedOn.toISOString().slice(0,10)));
    bucket.expenses=bucket.expenses.plus(expense.amount);
    data.expenses=data.expenses.plus(expense.amount);
  }
  const {page,skip}=pagination(query);
  return {mode,branches,filter:{from,to,branchId:filters.branchId||''},summary:summarize(data),lineCount:lines.length,
    periods:[...periods].map(([key,bucket])=>({label:key.length===7?key.slice(5)+'/'+key.slice(0,4):
      key.slice(8)+'/'+key.slice(5,7),...summarize(bucket)})),
    breakdown:[...payments].map(([key,amount])=>({label:paymentLabels[key],amount})),
    expenses:expenses.slice(skip,skip+pageSize),page,hasNext:expenses.length>skip+pageSize};
}

export async function recordExpense(db,actor,body) {
  const values=parse(z.object({branchId:uuid,bookedOn:dayInput,category:z.enum(Object.keys(expenseCategories)),
    amount:wholeVnd.refine(amount=>amount.gt(0)),reference:text(120,1),note:optionalText(300)}),body);
  if (!(await financeBranches(db,actor)).some(branch=>branch.id===values.branchId)) throw forbidden();
  if (values.bookedOn>dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày chi phí không được sau hôm nay.');
  const prior=()=>db.operatingExpense.findUnique({where:{branchId_reference:{branchId:values.branchId,reference:values.reference}}});
  const replay=entry=>{
    if (!entry) return null;
    if (entry.actorId===actor.id&&!entry.voidedAt&&+entry.bookedOn===+values.bookedOn&&
      entry.category===values.category&&entry.amount.eq(values.amount)&&entry.note===values.note) return entry;
    throw new HttpError(409,'Mã chứng từ chi phí đã được dùng tại chi nhánh này.');
  };
  const existing=replay(await prior());
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const entry=await tx.operatingExpense.create({data:{...values,actorId:actor.id}});
      await audit(tx,actor,'NPP_EXPENSE_RECORD',entry.id,{branchId:entry.branchId,reference:entry.reference,amount:entry.amount.toString()});
      return entry;
    });
  } catch(error) {
    if (error.code==='P2002') {
      const existing=replay(await prior());
      if (existing) return existing;
    }
    throw error;
  }
}

export async function voidExpense(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const reason=parse(text(300,3),body.reason);
  const branches=await financeBranches(db,actor);
  return db.$transaction(async tx=>{
    const entry=await tx.operatingExpense.findFirst({where:{id,branchId:{in:branches.map(branch=>branch.id)}}});
    if (!entry) throw missing();
    if (entry.voidedAt&&entry.voidedById===actor.id&&entry.voidReason===reason) return;
    const changed=await tx.operatingExpense.updateMany({where:{id,voidedAt:null},
      data:{voidedAt:new Date(),voidedById:actor.id,voidReason:reason}});
    if (!changed.count) throw new HttpError(409,'Chứng từ này đã được hủy.');
    await audit(tx,actor,'NPP_EXPENSE_VOID',id,{reason});
  });
}

export async function listSkuCosts(db,query) {
  const {q}=parse(z.object({q:text(100).optional()}),query);
  const {page,skip,take}=pagination(query);
  const skus=await db.inventorySku.findMany({where:q?{OR:[{code:{contains:q}},{name:{contains:q}}]}:undefined,
    select:{id:true,code:true,name:true,baseUnit:true,active:true,standardCost:{select:{baseCost:true}}},
    orderBy:[{code:'asc'},{id:'asc'}],skip,take});
  return {q:q||'',page,hasNext:skus.length>pageSize,skus:skus.slice(0,pageSize)};
}

export async function saveSkuCost(db,actor,rawId,value) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const id=parse(uuid,rawId);
  const input=parse(text(18),value).replace(',','.');
  if (input&&!/^\d{1,14}(\.\d{1,2})?$/.test(input)) throw new HttpError(400,'Giá vốn phải là số không âm, tối đa 2 số lẻ.');
  const baseCost=input?new Prisma.Decimal(input):null;
  await db.$transaction(async tx=>{
    if (!await tx.inventorySku.findUnique({where:{id},select:{id:true}})) throw missing();
    const previous=await tx.skuStandardCost.findUnique({where:{skuId:id}});
    if (baseCost) await tx.skuStandardCost.upsert({where:{skuId:id},create:{skuId:id,baseCost},update:{baseCost}});
    else await tx.skuStandardCost.deleteMany({where:{skuId:id}});
    await audit(tx,actor,'NPP_SKU_STANDARD_COST',id,{before:previous?.baseCost.toString()??null,after:baseCost?.toString()??null});
  });
}
