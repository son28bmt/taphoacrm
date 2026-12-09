import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { deliveryTotals,stopOrderFulfillment } from './order-fulfillment.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { wholeVnd } from '../utils/pricing.js';
import { parse,text,uuid } from '../utils/validation.js';
import { dateOnly,todayInVietnam } from '../utils/dates.js';

const zero=new Prisma.Decimal(0);
const accountKey=({customerId,branchId})=>({customerId_branchId:{customerId,branchId}});
const revisionInput=z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().nonnegative());
const creditDetails={receipts:{orderBy:{createdAt:'asc'},include:{accountant:{select:{name:true}}}}};

export function creditAccount(db,order) {
  return db.creditAccount.findUnique({where:accountKey(order)});
}

async function lockAccount(tx,id) {
  // Every change to exposure locks the same customer and branch row after locking its order.
  const [account]=await tx.$queryRaw`SELECT id,limitAmount FROM CreditAccount WHERE id=${id} FOR UPDATE`;
  if (!account) throw missing();
  return account;
}

async function exposure(db,accountId) {
  const [{_sum},opening]=await Promise.all([
    db.creditCommitment.aggregate({where:{accountId},_sum:{balance:true}}),
    db.creditOpening.findUnique({where:{accountId},select:{balance:true}})
  ]);
  return (_sum.balance??zero).plus(opening?.balance??zero);
}

async function branchAccount(db,actor,accountId,include) {
  const grants=await operationsGrants(db,actor,['ACCOUNTANT']);
  if (!grants.length) throw forbidden();
  const account=await db.creditAccount.findFirst({where:{id:accountId,branchId:{in:grants.map(grant=>grant.branchId)}},include});
  if (!account) throw missing();
  return account;
}

export function openingReceivable(db,actor,rawId) {
  return branchAccount(db,actor,parse(uuid,rawId),{customer:{select:{name:true}},branch:{select:{name:true}},
    opening:{include:{accountant:{select:{name:true}},receipts:{orderBy:{createdAt:'asc'},include:{accountant:{select:{name:true}}}}}}});
}

const openingInput=z.object({
  amount:wholeVnd.refine(value=>value.gt(0)),reference:text(120,1)
});

export async function changeOpeningReceivable(db,actor,rawId,receiving,body) {
  const accountId=parse(uuid,rawId);
  const {amount,reference,asOf}=parse(receiving?openingInput:openingInput.extend({
    asOf:text(10,10).transform(dateOnly)
  }),body);
  if (asOf&&asOf>dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày chốt số dư đầu kỳ không được sau hôm nay.');
  return db.$transaction(async tx=>{
    await branchAccount(tx,actor,accountId);
    await lockAccount(tx,accountId);
    const opening=await tx.creditOpening.findUnique({where:{accountId}});
    if (receiving) {
      if (!opening) throw new HttpError(409,'Chưa có số dư phải thu đầu kỳ.');
      const previous=await tx.creditOpeningReceipt.findUnique({where:{accountId_reference:{accountId,reference}}});
      if (previous) {
        if (previous.accountantId===actor.id&&previous.amount.eq(amount)) return;
        throw new HttpError(409,'Mã phiếu thu đầu kỳ đã được sử dụng.');
      }
      if (amount.gt(opening.balance)) throw new HttpError(400,'Số tiền thu vượt số dư đầu kỳ còn phải thu.');
      await tx.creditOpeningReceipt.create({data:{accountId,accountantId:actor.id,amount,reference}});
      await tx.creditOpening.update({where:{accountId},data:{balance:{decrement:amount}}});
    } else {
      if (opening) {
        if (+opening.asOf===+asOf&&opening.amount.eq(amount)&&opening.reference===reference&&opening.accountantId===actor.id) return;
        throw new HttpError(409,'Đã ghi số dư đầu kỳ cho khách tại chi nhánh này.');
      }
      await tx.creditOpening.create({data:{accountId,accountantId:actor.id,amount,balance:amount,reference,asOf}});
    }
    await audit(tx,actor,receiving?'NPP_CREDIT_OPENING_RECEIPT':'NPP_CREDIT_OPENING',accountId,
      {amount:amount.toString(),reference,...(asOf&&{asOf:asOf.toISOString().slice(0,10)})});
  },{isolationLevel:'ReadCommitted'});
}

export async function reserveCredit(tx,order,submissionId) {
  const account=await creditAccount(tx,order);
  if (!account||!order.total.gt(0)) throw new HttpError(409,'Cần hạn mức công nợ và tổng tiền hợp lệ.');
  const locked=await lockAccount(tx,account.id);
  const used=await exposure(tx,account.id);
  if (used.plus(order.total).gt(locked.limitAmount)) throw new HttpError(409,'Đơn vượt hạn mức công nợ còn lại của khách tại chi nhánh.');
  await tx.creditCommitment.create({data:{accountId:account.id,submissionId,amount:order.total,balance:order.total}});
}

export async function releaseCredit(tx,order) {
  const commitment=await tx.creditCommitment.findFirst({where:{submission:{orderId:order.id},releasedAt:null}});
  if (!commitment) return;
  await lockAccount(tx,commitment.accountId);
  await tx.creditCommitment.update({where:{id:commitment.id},data:{balance:0,releasedAt:new Date()}});
}

export async function reopenCreditForRetry(tx,actor,order) {
  const commitment=await tx.creditCommitment.findFirst({where:{submission:{orderId:order.id},releasedAt:null,reconciledAt:{not:null}},
    include:{receipts:{select:{amount:true}}}});
  if (!commitment) return;
  const account=await lockAccount(tx,commitment.accountId);
  const paid=commitment.receipts.reduce((sum,receipt)=>sum.plus(receipt.amount),zero);
  const balance=commitment.amount.minus(paid);
  const used=await exposure(tx,account.id);
  if (used.minus(commitment.balance).plus(balance).gt(account.limitAmount)) {
    throw new HttpError(409,'Hạn mức hiện tại không đủ để mở lại công nợ cho lượt giao lại.');
  }
  await tx.creditCommitment.update({where:{id:commitment.id},data:{balance,reconciledAt:null,finalAmount:null}});
  await audit(tx,actor,'NPP_CREDIT_REOPEN_RETRY',order.id,{before:commitment.finalAmount.toString(),balance:balance.toString()});
}

export async function creditOrderSummary(db,order,submissionId) {
  const account=await creditAccount(db,order);
  if (!account) return null;
  const [used,commitment]=await Promise.all([exposure(db,account.id),submissionId
    ?db.creditCommitment.findUnique({where:{submissionId},include:creditDetails}):null]);
  const {delivered,fullyIssued,ready}=commitment&&!commitment.releasedAt
    ?await deliveryTotals(db,order):{delivered:zero,fullyIssued:false,ready:false};
  const paid=commitment?.receipts.reduce((sum,receipt)=>sum.plus(receipt.amount),zero)??zero;
  return {limit:account.limitAmount,available:Prisma.Decimal.max(0,account.limitAmount.minus(used)),commitment,paid,
    delivered,receivable:delivered.minus(paid),canReconcile:ready&&(fullyIssued||order.status==='CLOSED')&&!commitment.reconciledAt,
    canClose:ready&&!fullyIssued};
}

export async function changeCredit(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const receiving=action==='receipt';
  const closing=action==='close';
  const {revision,reference,amount,reason}=parse(receiving
    ?z.object({revision:revisionInput,reference:text(120,1),amount:wholeVnd.refine(value=>value.gt(0))})
    :closing?z.object({revision:revisionInput,reason:text(500,3)}):z.object({revision:revisionInput}),body);
  try {
    return await db.$transaction(async tx=>{
      const grants=await operationsGrants(tx,actor,[closing?'MANAGER':'ACCOUNTANT']);
      if (!grants.length) throw forbidden();
      const order=await tx.salesOrder.findFirst({where:{id,OR:grants.map(grant=>({branchId:grant.branchId,teamId:grant.teamId||undefined}))},
        include:{lines:true,submissions:{orderBy:{version:'desc'},take:1,include:{credit:{include:creditDetails}}}}});
      if (!order) throw missing();
      if (order.ownerId===actor.id||order.submissions[0]?.submittedById===actor.id) throw forbidden();
      const latest=order.submissions[0];
      const commitment=latest?.credit;
      if (!['APPROVED','CLOSED'].includes(order.status)||order.payment!=='CREDIT'||!commitment||commitment.releasedAt) {
        throw new HttpError(409,'Đơn chưa có công nợ được duyệt.');
      }
      if (closing&&order.status==='CLOSED'&&order.fulfillmentCloseReason===reason) return;
      if (receiving&&commitment.receipts.some(receipt=>receipt.reference===reference&&receipt.accountantId===actor.id&&receipt.amount.eq(amount))) return;
      if (!receiving&&!closing&&commitment.reconciledAt) return;
      if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      if (closing) {
        const {fullyIssued,ready}=await deliveryTotals(tx,order);
        if (order.status!=='APPROVED'||fullyIssued||!ready) {
          throw new HttpError(409,'Chỉ dừng giao phần còn lại khi đã xác nhận số hàng đã xuất và nhận hết hàng hoàn.');
        }
        const trips=await stopOrderFulfillment(tx,actor,order,reason,
          {status:'CLOSED',fulfillmentClosedAt:new Date(),fulfillmentCloseReason:reason},{keepIssued:true});
        await audit(tx,actor,'NPP_CREDIT_CLOSE_FULFILLMENT',id,{version:latest.version,reason,trips});
        return;
      }
      const locked=await tx.salesOrder.updateMany({where:{id,revision,status:order.status},data:{revision:{increment:1}}});
      if (!locked.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      await lockAccount(tx,commitment.accountId);
      const {delivered,fullyIssued,ready}=await deliveryTotals(tx,order);
      const paid=commitment.receipts.reduce((sum,receipt)=>sum.plus(receipt.amount),zero);
      if (receiving) {
        if (amount.gt(delivered.minus(paid))||amount.gt(commitment.balance)) throw new HttpError(400,'Số tiền thu vượt công nợ của hàng đã giao.');
        await tx.creditReceipt.create({data:{commitmentId:commitment.id,branchId:order.branchId,accountantId:actor.id,amount,reference}});
        await tx.creditCommitment.update({where:{id:commitment.id},data:{balance:{decrement:amount}}});
      } else {
        if (!ready||(!fullyIssued&&order.status!=='CLOSED')) {
          throw new HttpError(409,'Cần xác nhận giao, nhận hết hàng hoàn và xuất đủ hoặc dừng giao phần còn lại trước khi chốt.');
        }
        await tx.creditCommitment.update({where:{id:commitment.id},data:{
          reconciledAt:new Date(),finalAmount:delivered,balance:delivered.minus(paid)}});
      }
      await audit(tx,actor,receiving?'NPP_CREDIT_RECEIPT':'NPP_CREDIT_RECONCILE',id,
        {version:latest.version,...(receiving?{reference,amount:amount.toString()}:{delivered:delivered.toString(),paid:paid.toString()})});
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (error.code==='P2002') throw new HttpError(409,'Mã chứng từ công nợ đã được sử dụng trong chi nhánh.');
    if (error.code==='P2034') throw new HttpError(409,'Công nợ vừa thay đổi. Hãy tải lại trang.');
    throw error;
  }
}
