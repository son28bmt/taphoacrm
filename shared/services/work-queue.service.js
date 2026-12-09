import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { operationsGrants } from './operations.service.js';
import { stockWork } from './stock.service.js';
import { dateOnly,todayInVietnam } from '../utils/dates.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { activeStatuses } from '../utils/request-status.js';
import { parse } from '../utils/validation.js';

export const workGroups={
  requests:'Yêu cầu khách hàng',orders:'Đơn bán',prices:'Duyệt giá ngoại lệ',stock:'Đơn kho cần xử lý',
  dispatch:'Đơn chờ xếp chuyến',trips:'Chuyến giao',returns:'Hàng chờ nhập hoàn',
  transfers:'Chênh lệch chuyển kho',settlements:'Đối soát thu hộ',field:'Bàn giao hàng Sale'
};
const ops='/quan-tri/van-hanh';
const roles=['SALES','MANAGER','ACCOUNTANT','PRICE_APPROVER','WAREHOUSE','DISPATCHER','DRIVER','FIELD_SALES'];
const handoffLabels={NPP_ORDER_APPROVE:'Đơn đã được duyệt',NPP_ORDER_RETURN:'Đơn được trả sửa',
  NPP_STOCK_PICK:'Kho đã cập nhật số soạn',NPP_STOCK_ISSUE:'Kho đã ghi phiếu xuất',NPP_DELIVERY_CONFIRM:'Tài xế đã lưu kết quả giao'};

async function recentHandoffs(db,actor) {
  const admin=actor.roleCode==='ADMIN';
  const scopes=admin?[]:await operationsGrants(db,actor,['SALES']);
  if (!admin&&!scopes.length) return [];
  const visible=admin?Prisma.empty:Prisma.sql`AND o.ownerId=${actor.id} AND (${Prisma.join(scopes.map(scope=>{
    const team=scope.teamId?Prisma.sql`AND o.teamId=${scope.teamId}`:Prisma.empty;
    return Prisma.sql`(o.branchId=${scope.branchId} ${team})`;
  }),' OR ')})`;
  const since=new Date(Date.now()-7*86_400_000);
  const rows=await db.$queryRaw(Prisma.sql`
    SELECT a.id, a.action, a.createdAt, o.id AS orderId, c.name AS customerName, u.name AS actorName
    FROM AuditLog a
    LEFT JOIN StockIssue i ON a.action='NPP_STOCK_ISSUE' AND a.target=i.id
    LEFT JOIN DeliveryConfirmation d ON a.action='NPP_DELIVERY_CONFIRM' AND a.target=d.id
    LEFT JOIN DeliveryStop s ON s.id=d.stopId
    JOIN SalesOrder o ON o.id=COALESCE(i.orderId,s.orderId,a.target)
    JOIN Customer c ON c.id=o.customerId
    LEFT JOIN User u ON u.id=a.actorId
    WHERE a.createdAt>=${since} AND a.action IN (${Prisma.join(Object.keys(handoffLabels))}) ${visible}
    ORDER BY a.createdAt DESC,a.id DESC LIMIT 8`);
  return rows.map(row=>({...row,label:handoffLabels[row.action],
    href:ops+'/don-ban/'+row.orderId+(row.action==='NPP_ORDER_RETURN'?'#xu-ly-don':'#tien-do')}));
}

async function queues(db,actor) {
  const admin=actor.roleCode==='ADMIN';
  const grants=await operationsGrants(db,actor,roles);
  const scopes=role=>grants.filter(grant=>grant.role===role);
  const ids=(role,key)=>[...new Set(scopes(role).map(grant=>grant[key]))];
  const warehouseScopes=scopes('WAREHOUSE');
  const warehouseIds=ids('WAREHOUSE','warehouseId');
  const dispatchIds=ids('DISPATCHER','warehouseId');
  const accountantBranches=ids('ACCOUNTANT','branchId');
  const driverBranches=ids('DRIVER','branchId');
  const today=dateOnly(todayInVietnam());
  const orderScope=role=>scopes(role).map(grant=>({branchId:grant.branchId,
    ...(grant.teamId?{teamId:grant.teamId}:{}),...(!admin&&role==='SALES'?{ownerId:actor.id}:{})}));
  const notOwn=admin?{}:{ownerId:{not:actor.id}};
  const submitted={status:'SUBMITTED',...(admin?{}:{submittedById:{not:actor.id}})};
  const approvedPrice={OR:[{priceReview:null},{priceReview:{is:{approved:true}}}]};
  const readyReview={...submitted,...approvedPrice};
  if (!admin) readyReview.AND=[
    {OR:[{priceReview:null},{priceReview:{is:{decidedById:{not:actor.id}}}}]}
  ];
  const orderView={id:true,status:true,payment:true,deliveryOn:true,customer:{select:{name:true}},
    submissions:{where:{status:'SUBMITTED'},select:{prepayment:{select:{id:true}}},take:1}};
  const datedOrder=[{deliveryOn:'asc'},{id:'asc'}];
  const tripView={id:true,day:true,shift:true,status:true,routeName:true,driver:{select:{name:true}},settlement:{select:{status:true}}};
  const datedTrip=[{day:'asc'},{shift:'asc'},{id:'asc'}];
  const work=(model,where,select,orderBy,render)=>({
    count:()=>model.count({where}),
    rows:async({skip,take})=>(await model.findMany({where,select,orderBy,skip,take})).map(render)
  });
  const define={};
  define.requests=work(db.request,{
    ...(admin?{}:{ownerId:actor.id}),status:{in:activeStatuses},
    OR:[{status:'NEW'},{followUpOn:{lte:today}},...(admin?[{ownerId:null}]:[])]
  },{id:true,followUpOn:true,ownerId:true,customer:{select:{name:true}}},[{followUpOn:'asc'},{createdAt:'asc'},{id:'asc'}],
  row=>({title:row.customer.name,label:row.ownerId?(row.followUpOn&&row.followUpOn<=today?'Đến hẹn liên hệ':'Yêu cầu mới'):'Chưa phân công',
    day:row.followUpOn,href:'/quan-tri/yeu-cau/'+row.id}));
  const orderConditions=[];
  if (scopes('SALES').length) orderConditions.push({status:'RETURNED',OR:orderScope('SALES')});
  if (scopes('ACCOUNTANT').length) orderConditions.push({status:'SUBMITTED',payment:'PREPAID',...notOwn,OR:orderScope('ACCOUNTANT'),
    submissions:{some:{...submitted,...approvedPrice,prepayment:null}}});
  if (scopes('MANAGER').length) orderConditions.push({status:'SUBMITTED',...notOwn,OR:orderScope('MANAGER'),AND:[{OR:[
    {payment:{not:'PREPAID'},submissions:{some:readyReview}},
    {payment:'PREPAID',submissions:{some:{...readyReview,prepayment:{is:{reversedAt:null,...(admin?{}:{accountantId:{not:actor.id}})}}}}}
  ]}]});
  if (orderConditions.length) define.orders=work(db.salesOrder,{OR:orderConditions},orderView,datedOrder,row=>({
    title:row.customer.name,label:row.status==='RETURNED'?'Đơn bị trả sửa':
      row.payment==='PREPAID'&&!row.submissions[0]?.prepayment?'Chờ xác nhận tiền trả trước':'Chờ duyệt đơn',
    day:row.deliveryOn,href:ops+'/don-ban/'+row.id+'#xu-ly-don'
  }));
  if (scopes('PRICE_APPROVER').length) define.prices=work(db.salesOrder,{status:'SUBMITTED',...notOwn,OR:orderScope('PRICE_APPROVER'),
    submissions:{some:{...submitted,priceReview:{is:{approved:null}},prepayment:null}}},orderView,datedOrder,
  row=>({title:row.customer.name,label:'Chờ duyệt giá ngoại lệ',day:row.deliveryOn,href:ops+'/don-ban/'+row.id+'#duyet-gia'}));
  if (warehouseIds.length) {
    define.stock={
      count:()=>stockWork(db,warehouseScopes,'action'),
      rows:async page=>(await stockWork(db,warehouseScopes,'action',{page})).map(row=>({
        title:row.customerName,label:[row.needsHold&&'Chờ giữ',row.needsPick&&'Cần soạn',row.needsIssue&&'Chờ xuất'].filter(Boolean).join(' · '),
        day:row.deliveryOn,href:ops+'/kho/don/'+row.id
      }))
    };
    define.returns=work(db.deliveryConfirmation,{stop:{trip:{warehouseId:{in:warehouseIds}}},
      lines:{some:{pendingReturn:{gt:db.deliveryConfirmationLine.fields.received}}}},
    {id:true,stop:{select:{trip:{select:{routeName:true,day:true}}}}},[{createdAt:'asc'},{id:'asc'}],
    row=>({title:row.stop.trip.routeName,label:'Cần nhập hoàn',day:row.stop.trip.day,href:ops+'/hang-hoan/'+row.id}));
    define.transfers=work(db.stockTransfer,{sourceId:{in:warehouseIds},status:'DISCREPANCY'},
      {id:true,reference:true},[{createdAt:'asc'},{id:'asc'}],
      row=>({title:row.reference,label:'Cần đối chiếu lệch kho',href:ops+'/kho/chuyen-kho/'+row.id}));
  }
  if (dispatchIds.length) define.dispatch=work(db.salesOrder,{warehouseId:{in:dispatchIds},status:'APPROVED',
    lines:{some:{pickedQuantity:{gt:db.salesOrderLine.fields.allocatedQuantity}}}},orderView,datedOrder,
  row=>({title:row.customer.name,label:'Có hàng đã soạn',day:row.deliveryOn,href:ops+'/chuyen?orderId='+row.id}));
  if (dispatchIds.length||driverBranches.length) define.trips=work(db.deliveryTrip,{OR:[
    {warehouseId:{in:dispatchIds},status:'DRAFT'},
    {warehouseId:{in:dispatchIds},status:'READY',stops:{some:{},none:{lines:{some:{issued:{lt:db.deliveryStopLine.fields.quantity}}}}}},
    {status:'HANDED_OFF',...(admin?{}:{driverId:actor.id,warehouse:{branchId:{in:driverBranches}}}),stops:{some:{result:null}}}
  ]},tripView,datedTrip,row=>({title:row.routeName,detail:row.driver.name,day:row.day,
    label:{DRAFT:'Chờ xếp điểm hoặc chốt chuyến',READY:'Chờ bàn giao',HANDED_OFF:'Cần xác nhận giao'}[row.status],href:ops+'/chuyen/'+row.id}));
  if (accountantBranches.length) define.settlements=work(db.deliveryTrip,{warehouse:{branchId:{in:accountantBranches}},status:'HANDED_OFF',
    stops:{some:{order:{payment:'COD'}},none:{result:null}},OR:[{settlement:null},{settlement:{is:{status:'DISPUTED'}}}]},
  tripView,datedTrip,row=>({title:row.routeName,detail:row.driver.name,day:row.day,
    label:row.settlement?'Cần xử lý chênh lệch':'Chờ ghi nhận tiền thực nhận',href:ops+'/doi-soat/'+row.id}));
  const fieldBranches=ids('FIELD_SALES','branchId'),priceBranches=ids('PRICE_APPROVER','branchId'),managers=ids('MANAGER','branchId');
  if (accountantBranches.length||fieldBranches.length||priceBranches.length||managers.length) {
    define.field=work(db.saleHandover,{OR:[
      {status:'PENDING',warehouse:{branchId:{in:accountantBranches}},...(admin?{}:{createdById:{not:actor.id},saleId:{not:actor.id}})},
      {status:'ACTIVE',endsOn:{lt:today},OR:[
        {warehouse:{branchId:{in:accountantBranches}}},
        ...scopes('MANAGER').map(grant=>({warehouse:{branchId:grant.branchId},...(grant.teamId?{teamId:grant.teamId}:{})}))
      ]},
      {status:'ACTIVE',warehouse:{branchId:{in:priceBranches}},sales:{some:{status:'PENDING_PRICE'}},...(admin?{}:{saleId:{not:actor.id}})},
      {status:'ACTIVE',endsOn:{gte:today},warehouse:{branchId:{in:fieldBranches}},saleId:actor.id,sales:{some:{status:'APPROVED_PRICE'}}}
    ]},{id:true,reference:true,endsOn:true,status:true,sale:{select:{name:true}}},[{endsOn:'asc'},{id:'asc'}],
    row=>({title:row.reference,detail:row.sale.name,day:row.endsOn,
      label:row.status==='PENDING'?'Chờ duyệt cấp hàng':row.endsOn<today?'Quá hạn · Cần đối soát':'Cần xử lý đơn ngoại lệ',
      href:ops+'/sale/giao-hang/'+row.id}));
  }
  return define;
}

async function countsFor(define) {
  const entries=await Promise.all(Object.entries(define).map(async([key,group])=>[key,await group.count()]));
  return {...Object.fromEntries(entries),total:entries.reduce((sum,[,count])=>sum+count,0)};
}

export async function workCounts(db,actor) {
  return countsFor(await queues(db,actor));
}

export async function workQueue(db,actor,query) {
  const {group}=parse(z.object({group:z.enum(['',...Object.keys(workGroups)]).default('')}),query);
  const define=await queues(db,actor);
  const [counts,handoffs]=await Promise.all([countsFor(define),group?[]:recentHandoffs(db,actor)]);
  const page=pagination(query);
  const sections=await Promise.all(Object.keys(workGroups)
    .filter(key=>define[key]&&(group===key||(!group&&counts[key])))
    .map(async key=>({key,title:workGroups[key],rows:(await define[key].rows(group?page:{skip:0,take:3})).slice(0,pageSize)})));
  return {counts,group,sections,handoffs,page:page.page,hasNext:Boolean(group&&page.skip+pageSize<counts[group])};
}
