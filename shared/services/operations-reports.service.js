import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { summarizeDelivery } from './order-fulfillment.service.js';
import { getSettlement,settlementStatuses } from './settlement.service.js';
import { dateOnly,formatDate } from '../utils/dates.js';
import { forbidden,HttpError } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { parse,text,uuid } from '../utils/validation.js';
import { fulfillmentQuantity } from '../utils/fulfillment-quantity.js';

export const reportRoles=['MANAGER','ACCOUNTANT','WAREHOUSE','DISPATCHER'];
const zero=new Prisma.Decimal(0);
const asDate=text(10).optional().transform(value=>value?dateOnly(value):undefined);
const optionalId=z.union([uuid,z.literal('')]).optional().transform(value=>value||undefined);
const creditOrder={lines:true,deliveryStops:{select:{result:{select:{lines:true}}}}};
const commitmentFields={balance:true,finalAmount:true,receipts:{select:{amount:true}},submission:{select:{order:{select:creditOrder}}}};

export async function operationsReport(db,actor,query) {
  const {branchId,warehouseId,saleId,driverId,route,from,to}=parse(z.object({
    branchId:optionalId,warehouseId:optionalId,saleId:optionalId,driverId:optionalId,route:text(120).optional(),
    from:asDate,to:asDate
  }),query);
  if (from&&to&&from>to) throw new HttpError(400,'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  const grants=await operationsGrants(db,actor,reportRoles);
  if ((!grants.length&&actor.roleCode!=='ADMIN')||branchId&&!grants.some(grant=>grant.branchId===branchId)) throw forbidden();
  const scoped=grants.filter(grant=>!branchId||grant.branchId===branchId);
  const scope={OR:scoped.map(grant=>({branchId:grant.branchId,teamId:grant.teamId||undefined,warehouseId:grant.warehouseId||undefined}))};
  const branchFinance=[...new Set(scoped.filter(grant=>grant.role==='ACCOUNTANT').map(grant=>grant.branchId))];
  const period=from||to?{gte:from,lte:to}:undefined;
  const tripFilters={driverId,routeName:route?{contains:route}:undefined};
  const orderScope={...scope,warehouseId,ownerId:saleId};
  const orderPeriod={...orderScope,deliveryOn:period,
    ...(driverId||route?{deliveryStops:{some:{trip:tripFilters}}}:{})};
  const placed={order:orderScope,trip:{...tripFilters,day:period}};
  const allowedTrip={stops:{some:{order:scope},every:{order:scope}}};
  const tripScope={status:'HANDED_OFF',day:period,...tripFilters,warehouseId,settlement:{is:null},
    stops:{some:{order:{...orderScope,payment:'COD'}},every:{order:scope}}};
  const page=pagination(query);
  const admin=actor.roleCode==='ADMIN';
  const allStaff=admin?db.user.findMany({select:{id:true,name:true},orderBy:[{name:'asc'},{id:'asc'}]}):null;
  const [branches,warehouses,sales,drivers,stockOrders,waitingApproval,waitingTrip,outcomes,unchecked,unsettled,credit]=await Promise.all([
    db.branch.findMany({where:{id:{in:grants.map(grant=>grant.branchId)}},orderBy:{name:'asc'}}),
    db.warehouse.findMany({where:{OR:scoped.map(grant=>({id:grant.warehouseId||undefined,branchId:grant.branchId}))},
      include:{branch:{select:{name:true}}},orderBy:{name:'asc'}}),
    allStaff??db.user.findMany({where:{salesOrders:{some:{...scope,warehouseId}}},select:{id:true,name:true},orderBy:{name:'asc'},take:150}),
    admin?[]:db.deliveryTrip.findMany({where:{...allowedTrip,warehouseId},distinct:['driverId'],
      select:{driver:{select:{id:true,name:true}}},orderBy:{driverId:'asc'},take:150}),
    db.salesOrder.findMany({where:{...orderPeriod,status:'APPROVED',holdStatus:{in:['NONE','PARTIAL']},
      lines:{some:{OR:[{issuedQuantity:{lt:db.salesOrderLine.fields.baseQuantity}},{retryQuantity:{gt:0}}]}}},
      select:{lines:{select:{baseQuantity:true,retryQuantity:true,issuedQuantity:true,heldQuantity:true}}}}),
    db.salesOrder.count({where:{...orderPeriod,status:'SUBMITTED'}}),
    db.salesOrder.count({where:{...orderPeriod,status:'APPROVED',
      lines:{some:{pickedQuantity:{gt:db.salesOrderLine.fields.allocatedQuantity}}}}}),
    db.deliveryConfirmation.groupBy({by:['outcome'],where:{stop:placed},_count:{_all:true}}),
    db.deliveryTrip.count({where:tripScope}),
    db.deliveryConfirmation.aggregate({where:{stop:{trip:tripScope,order:{...scope,payment:'COD'}}},_sum:{declaredCod:true}}),
    branchFinance.length?db.creditAccount.findMany({where:{branchId:{in:branchFinance}},skip:page.skip,take:page.take,
      orderBy:[{customer:{name:'asc'}},{id:'asc'}],include:{branch:{select:{name:true}},customer:{select:{name:true}},
        opening:{select:{balance:true}},
        commitments:{where:{releasedAt:null},select:commitmentFields}}}):[]
  ]);
  if (warehouseId&&!warehouses.some(warehouse=>warehouse.id===warehouseId)) throw forbidden();
  const shortStock=stockOrders.filter(order=>order.lines.some(line=>line.issuedQuantity.plus(line.heldQuantity).lt(fulfillmentQuantity(line)))).length;
  const failures=outcomes.find(row=>row.outcome==='FAILED')?._count._all??0;
  const delivered=outcomes.find(row=>row.outcome==='DELIVERED')?._count._all??0;
  const confirmed=outcomes.reduce((count,row)=>count+row._count._all,0);
  const accounts=credit.slice(0,pageSize).map(({commitments,...row})=>{
    let occupied=row.opening?.balance??zero;
    let receivable=occupied;
    for (const entry of commitments) {
      const order=entry.submission.order;
      const delivered=entry.finalAmount??summarizeDelivery(order,order.deliveryStops.flatMap(stop=>stop.result?.lines??[])).delivered;
      const paid=entry.receipts.reduce((sum,receipt)=>sum.plus(receipt.amount),zero);
      occupied=occupied.plus(entry.balance);
      receivable=receivable.plus(delivered.minus(paid));
    }
    return {...row,occupied,receivable};
  });
  return {branches,warehouses,sales,drivers:admin?sales:drivers.map(row=>row.driver),branchId:branchId||'',warehouseId:warehouseId||'',
    saleId:saleId||'',driverId:driverId||'',route:route||'',from:query.from||'',to:query.to||'',shortStock,failedStops:failures,
    waitingApproval,waitingTrip,delivered,confirmed,unchecked,
    unsettledTotal:(unsettled._sum.declaredCod??zero).toString(),
    accounts,showCredit:branchFinance.length>0,page:page.page,hasNext:credit.length>pageSize};
}

export async function settlementWorkbook(db,actor,id) {
  const {trip,complete,expected,declared}=await getSettlement(db,actor,id);
  const row=trip.settlement;
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('Đối soát chuyến');
  sheet.columns=[{header:'Nội dung',width:41},{header:'Giá trị',width:56}];
  sheet.getRow(1).font={bold:true};
  sheet.views=[{state:'frozen',ySplit:1}];
  const money=value=>value==null?'':value.abs().lte(Number.MAX_SAFE_INTEGER)?value.toNumber():value.toString();
  const fields=[
    ['Mã chuyến',trip.id],['Tuyến giao',trip.routeName],['Kho',trip.warehouse.name],
    ['Ngày giao',trip.day.toISOString().slice(0,10)],['Đã có đủ kết quả giao',complete?'Có':'Chưa'],
    ['Tiền phải thu',money(row?.expected??expected)],['Tài xế khai thu',money(row?.declared??declared)],
    ['Kế toán thực nhận',money(row?.received)],['Chênh lệch thực nhận so với phải thu',row?money(row.received.minus(row.expected)):''],
    ['Trạng thái',row?settlementStatuses[row.status]:trip.status==='HANDED_OFF'?'Chờ đối soát':'Chờ bàn giao'],
    ['Kế toán',row?.accountant.name??''],
    ['Ghi lúc',row?formatDate(row.createdAt):''],['Ghi chú',row?.note??''],['Xử lý chênh lệch',row?.resolution??''],
    ['Người xử lý',row?.resolvedBy?.name??'']
  ];
  sheet.addRows(fields);
  for (const index of [7,8,9,10]) sheet.getCell(index,2).numFmt='#,##0';
  await audit(db,actor,'NPP_TRIP_SETTLEMENT_EXPORT',id);
  return Buffer.from(await book.xlsx.writeBuffer());
}
